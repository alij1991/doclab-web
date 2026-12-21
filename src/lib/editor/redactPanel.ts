// The Redact panel. Marks are boxes in their page's PDF user space, kept per
// page, so they follow zoom, turning and page changes. Redacting turns each
// marked page into a picture with the marks painted black
// (pdfThumbs.redactedImage), reads the rest of it back as text if asked
// (OCR), and the PDF worker swaps the pages and cleans the file (pdfRedact).
// The result is checked before it is shown: nothing may be readable under a
// mark, and no phrase found by a search may be left anywhere. If the check
// fails, nothing changes.
import type { RedactedPage, TextLayer } from '../pdfOps';
import type { ThumbDoc } from '../pdfThumbs';
import { give, giveAll, pdfApi } from '../pdfClient';
import { ocrWorkerCount, startOcr, type OcrEngine } from '../ocr';
import { loadingText } from '../ocrText';
import { normRotation } from '../pageGeometry';
import { findPhrase, markOnRedactedPage, markedText, readableUnder, redactProgress, redactResult, stillContains, tokens, type Box as RedactBox } from '../redactText';
import { cssRectOf } from './annotGeometry';
import { byId, ocrProblem, shortError, toAB, type EditorContext } from './context';

export interface Mark { box: RedactBox; phrase?: string }

/** The line under the marks: how many, on how many pages. */
export function marksText(marks: number, pages: number): string {
  return marks ? `${marks} mark${marks === 1 ? '' : 's'} on ${pages} page${pages === 1 ? '' : 's'}.` : 'Nothing marked yet.';
}

export interface RedactPanel {
  /** Show the marks of the page on screen (or hide them when Redact is closed). */
  layout(): void;
  /** Each page's marks, in page order, before a change rebuilds the document. */
  marksByIndex(): (Mark[] | undefined)[];
  /** After a change that rebuilt the document, each page keeps its marks if the pages kept their places. */
  keepMarks(byIndex: (Mark[] | undefined)[]): void;
  /** Drop a box being drawn (a second finger made it a pinch). */
  dropDraft(): void;
  /** Stop a redaction that is running and forget every mark (a new file). */
  reset(): void;
}

export function setupRedact(ctx: EditorContext): RedactPanel {
  const redactLayer = byId('redactLayer');
  const redFind = byId('redFind') as HTMLInputElement;
  const redCount = byId('redCount');
  const redApply = byId('redApply') as HTMLButtonElement;
  const redStop = byId('redStop') as HTMLButtonElement;
  const redResult = byId('redResult');
  const redOcr = byId('redOcr') as HTMLInputElement;
  const redLang = byId('redLang') as HTMLSelectElement;
  const downloadBtn = byId('downloadBtn') as HTMLButtonElement;
  redLang.value = (byId('ocrLang') as HTMLSelectElement).value; // the language the OCR panel chose
  const redMarks = new Map<string, Mark[]>();
  /** Phrases a search marked whose marks are all still there: they must be gone afterwards. */
  const redPhrases = new Set<string>();
  let redCtl: AbortController | null = null;

  function showMarkCount() {
    let marks = 0;
    let pages = 0;
    for (const id of ctx.orderedIds()) {
      const n = redMarks.get(id)?.length ?? 0;
      if (n) { marks += n; pages++; }
    }
    redCount.textContent = marksText(marks, pages);
    redApply.disabled = marks === 0 || !!redCtl;
  }
  /** The old pages' marks stay too, so Undo brings them back with the pages. */
  function keepMarks(byIndex: (Mark[] | undefined)[]) {
    const ids = ctx.orderedIds();
    if (ids.length === byIndex.length) ids.forEach((id, i) => { if (byIndex[i]?.length) redMarks.set(id, byIndex[i]!); });
    else redPhrases.clear();
    showMarkCount();
  }
  function layoutRedact() {
    showMarkCount(); // pages may have been deleted, duplicated or brought back since
    const on = ctx.curTool === 'redact' && !!ctx.curView && !!ctx.activeId;
    redactLayer.hidden = !on;
    if (!on || !ctx.curView) return;
    const v = ctx.curView;
    const id = ctx.activeId!;
    redactLayer.style.width = v.cssWidth + 'px';
    redactLayer.style.height = v.cssHeight + 'px';
    redactLayer.replaceChildren(
      ...(redMarks.get(id) ?? []).map((m, k) => {
        const r = cssRectOf({ x: m.box[0], y: m.box[1], w: m.box[2] - m.box[0], h: m.box[3] - m.box[1] }, v);
        const el = document.createElement('div');
        el.className = 'red-mark';
        Object.assign(el.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'red-x';
        x.textContent = '✕';
        x.setAttribute('aria-label', m.phrase ? `Remove this mark on “${m.phrase}”` : `Remove mark ${k + 1}`);
        x.addEventListener('pointerdown', (e) => e.stopPropagation());
        x.addEventListener('click', (e) => { e.stopPropagation(); removeMark(id, k); });
        el.append(x);
        return el;
      }),
    );
  }
  function removeMark(id: string, k: number) {
    const list = redMarks.get(id);
    if (!list || redCtl) return;
    const [m] = list.splice(k, 1);
    if (m?.phrase) redPhrases.delete(m.phrase); // the visitor took that search into their own hands
    if (!list.length) redMarks.delete(id);
    layoutRedact();
    showMarkCount();
  }
  let redFrom: [number, number] | null = null;
  let redDraft: HTMLElement | null = null;
  const pointOnRedact = (e: PointerEvent): [number, number] => {
    const r = redactLayer.getBoundingClientRect();
    return [Math.min(Math.max(e.clientX - r.left, 0), r.width), Math.min(Math.max(e.clientY - r.top, 0), r.height)];
  };
  const dropDraft = () => { redFrom = null; redDraft?.remove(); redDraft = null; };
  redactLayer.addEventListener('pointerdown', (e) => {
    if (!ctx.curView || e.button !== 0 || redCtl) return;
    e.preventDefault();
    try { redactLayer.setPointerCapture(e.pointerId); } catch { /* not a live pointer: the drag still works inside the page */ }
    redFrom = pointOnRedact(e);
    redDraft?.remove(); // a second finger starts over (a pinch drops the box)
    redDraft = document.createElement('div');
    redDraft.className = 'red-mark draft';
    redDraft.hidden = true;
    redactLayer.append(redDraft);
  });
  redactLayer.addEventListener('pointermove', (e) => {
    if (!redFrom || !redDraft) return;
    const [x, y] = pointOnRedact(e);
    Object.assign(redDraft.style, {
      left: Math.min(x, redFrom[0]) + 'px', top: Math.min(y, redFrom[1]) + 'px',
      width: Math.abs(x - redFrom[0]) + 'px', height: Math.abs(y - redFrom[1]) + 'px',
    });
    redDraft.hidden = false;
  });
  redactLayer.addEventListener('pointerup', (e) => {
    const from = redFrom;
    dropDraft();
    const v = ctx.curView;
    const id = ctx.activeId;
    if (!from || !v || !id) return;
    const [x, y] = pointOnRedact(e);
    if (Math.abs(x - from[0]) < 4 || Math.abs(y - from[1]) < 4) return; // a click, not a box
    const a = v.toPdf(from[0], from[1]);
    const b = v.toPdf(x, y);
    const list = redMarks.get(id) ?? [];
    list.push({ box: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])] });
    redMarks.set(id, list);
    layoutRedact();
    showMarkCount();
  });
  redactLayer.addEventListener('pointercancel', dropDraft);

  /** Mark every place the words in the Find box appear, on every page. */
  async function markMatches() {
    const phrase = redFind.value.trim();
    if (!tokens(phrase).length) { ctx.setStatus('Type the words to find first.', 'err'); redFind.focus(); return; }
    if (redCtl) return;
    const ids = ctx.orderedIds();
    // Searching again for the same words replaces their marks.
    for (const [id, list] of redMarks) {
      const keep = list.filter((m) => m.phrase !== phrase);
      if (keep.length) redMarks.set(id, keep);
      else redMarks.delete(id);
    }
    let places = 0;
    let pages = 0;
    ctx.setStatus('Finding…');
    try {
      for (let i = 0; i < ids.length; i++) {
        const s = ctx.state.get(ids[i]!)!;
        const boxes = findPhrase(await ctx.docFor(s.sourceId)!.words(s.src), phrase);
        if (ids.length > 20 && i % 10 === 9) ctx.setStatus(`Finding… page ${i + 1} of ${ids.length}`);
        if (!boxes.length) continue;
        redMarks.set(ids[i]!, [...(redMarks.get(ids[i]!) ?? []), ...boxes.map((box) => ({ box, phrase }))]);
        places += boxes.length;
        pages++;
      }
    } catch (e) {
      console.error(e);
      ctx.setStatus(shortError(e), 'err');
      return;
    }
    if (places) redPhrases.add(phrase);
    else redPhrases.delete(phrase);
    ctx.setStatus(markedText(places, pages, phrase), places ? 'ok' : 'err');
    layoutRedact();
    showMarkCount();
  }

  /** What is wrong with a redacted file, or null: nothing may be readable under a mark, and no searched phrase may be left. */
  async function redactionProblem(
    out: ThumbDoc,
    marked: { page: number; boxes: RedactBox[]; frame: { view: [number, number, number, number]; rotate: number } }[],
    phrases: string[],
  ): Promise<string | null> {
    for (const m of marked) {
      const words = await out.words(m.page);
      const rot = normRotation(m.frame.rotate);
      if (m.boxes.some((b) => readableUnder(words, markOnRedactedPage(b, m.frame.view, rot)))) {
        return `Text could still be read under a mark on page ${m.page + 1}, so nothing was changed.`;
      }
    }
    for (const phrase of phrases) {
      for (let i = 0; i < out.pageCount; i++) {
        if (stillContains(await out.text(i), phrase)) {
          return `“${phrase}” can still be read on page ${i + 1}, so nothing was changed. Mark it there, or remove its marks, and redact again.`;
        }
      }
    }
    return null;
  }

  async function applyRedaction() {
    if (redCtl) return;
    const all = ctx.orderedIds();
    const marked = all.filter((id) => redMarks.get(id)?.length);
    if (!marked.length) { ctx.setStatus('Mark something to redact first: drag on the page, or find words.', 'err'); return; }
    const ctl = new AbortController();
    redCtl = ctl;
    const live = () => !ctl.signal.aborted;
    const show = (msg: string, kind: '' | 'ok' | 'err' = '') => {
      if (!live()) return;
      ctx.setStatus(msg, kind);
      redResult.textContent = msg;
    };
    const language = redLang.selectedOptions[0]?.textContent?.split(' · ')[0] ?? 'the language';
    const phrases = [...redPhrases];
    const searchable = redOcr.checked;
    redApply.disabled = true;
    redStop.hidden = false;
    downloadBtn.disabled = true;
    let doc: ThumbDoc | null = null;
    let check: ThumbDoc | null = null;
    let engine: OcrEngine | null = null;
    try {
      show('Getting the pages ready…');
      const input = toAB(await ctx.composeBaked(all));
      doc = await ctx.openForThumbs(input.slice(0));
      if (searchable) {
        const nav = navigator as Navigator & { deviceMemory?: number };
        engine = await startOcr(redLang.value, ocrWorkerCount(nav.hardwareConcurrency || 2, nav.deviceMemory), (stage) => show(loadingText(stage, language)), ctl.signal);
      }
      const pages: RedactedPage[] = [];
      const layers: TextLayer[] = [];
      const checks: { page: number; boxes: RedactBox[]; frame: { view: [number, number, number, number]; rotate: number } }[] = [];
      const reading = new Set<Promise<void>>();
      let done = 0;
      for (const id of marked) {
        const i = all.indexOf(id);
        const boxes = redMarks.get(id)!.map((m) => m.box);
        checks.push({ page: i, boxes, frame: await doc.frame(i) });
        const pic = await doc.redactedImage(i, boxes);
        if (!live()) return;
        pages.push({ page: i, jpeg: pic.jpeg });
        if (!engine) { show(redactProgress(++done, marked.length)); continue; }
        // Read the picture back while the next page is drawn.
        const job: Promise<void> = engine.read(pic.image, pic.dpi).then((r) => {
          if (r.words > 0) layers.push({ page: i, pdf: r.pdf });
          show(redactProgress(++done, marked.length));
        });
        reading.add(job);
        job.then(() => reading.delete(job), () => {});
        if (reading.size > engine.workers) await Promise.race(reading);
      }
      await Promise.all(reading);
      void engine?.stop();
      show('Removing what was under the marks…');
      const bytes = await pdfApi().redact(
        give(input),
        giveAll(pages, pages.map((p) => p.jpeg.buffer as ArrayBuffer)),
        giveAll(layers, layers.map((l) => l.pdf.buffer as ArrayBuffer)),
      );
      if (!live()) return;
      show('Checking the result…');
      check = await ctx.openForThumbs(toAB(bytes));
      const problem = await redactionProblem(check, checks, phrases);
      if (!live()) return;
      if (problem) { show(problem, 'err'); return; }
      if (await ctx.showTransformed(bytes, redactResult(pages.length, searchable), 'redact pages')) {
        redMarks.clear();
        redPhrases.clear();
        redFind.value = '';
        redResult.textContent = redactResult(pages.length, searchable);
        layoutRedact();
      }
    } catch (e) {
      if (!live()) return;
      console.error(e);
      show(ocrProblem(e), 'err');
    } finally {
      void engine?.stop();
      doc?.destroy();
      check?.destroy();
      if (redCtl === ctl) {
        redCtl = null;
        redStop.hidden = true;
        showMarkCount();
        ctx.updateButtons();
      }
    }
  }
  byId('redFindBtn').addEventListener('click', () => void markMatches());
  redFind.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); void markMatches(); } });
  byId('redClearPage').addEventListener('click', () => {
    const id = ctx.activeId;
    if (!id || redCtl) return;
    for (const m of redMarks.get(id) ?? []) if (m.phrase) redPhrases.delete(m.phrase);
    redMarks.delete(id);
    layoutRedact();
    showMarkCount();
  });
  byId('redClearAll').addEventListener('click', () => {
    if (redCtl) return;
    redMarks.clear();
    redPhrases.clear();
    layoutRedact();
    showMarkCount();
  });
  redApply.addEventListener('click', () => void applyRedaction());
  redStop.addEventListener('click', () => {
    redCtl?.abort();
    ctx.setStatus('Stopped. Nothing was changed.');
    redResult.textContent = 'Stopped. Nothing was changed.';
  });

  return {
    layout: layoutRedact,
    marksByIndex: () => ctx.orderedIds().map((id) => redMarks.get(id)),
    keepMarks,
    dropDraft,
    reset() {
      redCtl?.abort();
      redMarks.clear();
      redPhrases.clear();
      redResult.textContent = '';
      showMarkCount();
    },
  };
}
