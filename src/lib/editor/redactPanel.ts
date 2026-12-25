// The Redact panel. Marks are boxes in their page's PDF user space, kept per
// page, so they follow zoom, turning and page changes. Redacting turns each
// marked page into a picture with the marks painted black
// (pdfThumbs.redactedImage), reads the rest of it back as text if asked
// (OCR), and the PDF worker swaps the pages and cleans the file (pdfRedact).
// The result is checked before it is shown: every mark must be black with
// nothing readable under it, and words a search marked may not be left on any
// page: not in its text, nor in a comment, form field or link. If the check
// fails, nothing changes. Where no mark can go, as in the title of a bookmark
// or the text of a note, the worker blacks those words out.
import type { RedactedPage, TextLayer } from '../pdfOps';
import type { PageView, ThumbDoc } from '../pdfThumbs';
import { give, giveAll, pdfApi } from '../pdfClient';
import { ocrWorkerCount, startOcr, type OcrEngine } from '../ocr';
import { chosenLanguage, loadingText } from '../ocrText';
import { normRotation } from '../pageGeometry';
import { mentions, stillContains, tokens } from '../phrase';
import { findPhrase, markOnRedactedPage, markedText, marksText, readableUnder, redactProgress, redactResult, redactText as t, type Box as RedactBox } from '../redactText';
import { cssRectOf } from './annotGeometry';
import { byId, ocrProblem, shortError, toAB, type EditorContext } from './context';

export interface Mark { box: RedactBox; phrase?: string }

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
  /** Words that were searched for: how many places have them where no mark can go, and whether their marks are all
   *  still there. If so, no page may have them afterwards. */
  const redPhrases = new Map<string, { elsewhere: number; whole: boolean }>();
  let redCtl: AbortController | null = null;
  /** The search going on, by its number: the next one and Redact wait for it. 0 for none. */
  let finding = 0;
  let searches = 0;

  /** What is marked, and which words Redact also takes out where no mark can go. */
  function showMarkCount() {
    let marks = 0;
    let pages = 0;
    const shown = new Set<string | undefined>(); // the words that were found on pages
    for (const id of ctx.orderedIds()) {
      const list = redMarks.get(id) ?? [];
      marks += list.length;
      if (list.length) pages++;
      for (const { phrase } of list) shown.add(phrase);
    }
    const beside = [...redPhrases]
      .filter(([, found]) => found.elsewhere)
      .map(([phrase, { elsewhere: n }]) => t(shown.has(phrase) ? 'elsewhere' : 'onlyElsewhere', { n, phrase }));
    const said = [...(marks || !beside.length ? [marksText(marks, pages)] : []), ...beside].join(' ');
    if (redCount.textContent !== said) redCount.textContent = said; // it is read out when it changes
    redApply.disabled = (!marks && !beside.length) || !!redCtl || finding > 0;
  }
  /** The visitor removed these marks: where a search made them, the words may stay on the pages. */
  function letGo(marks: readonly Mark[]) {
    for (const { phrase } of marks) {
      const found = phrase && redPhrases.get(phrase);
      if (!found) continue;
      found.whole = false;
      if (![...redMarks.values()].flat().some((m) => m.phrase === phrase)) redPhrases.delete(phrase);
    }
  }
  /** The old pages' marks stay too, so Undo brings them back with the pages. */
  function keepMarks(byIndex: (Mark[] | undefined)[]) {
    const ids = ctx.orderedIds();
    if (ids.length === byIndex.length) ids.forEach((id, i) => { if (byIndex[i]?.length) redMarks.set(id, byIndex[i]!); });
    else redPhrases.clear();
    showMarkCount();
  }
  /** Where a mark is on the page shown, in CSS px. */
  const rectOnPage = (m: Mark, v: PageView) => cssRectOf({ x: m.box[0], y: m.box[1], w: m.box[2] - m.box[0], h: m.box[3] - m.box[1] }, v);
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
        const r = rectOnPage(m, v);
        const el = document.createElement('div');
        el.className = 'red-mark';
        Object.assign(el.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'red-x';
        x.textContent = '✕';
        x.setAttribute('aria-label', m.phrase ? t('removeMarkOn', { phrase: m.phrase }) : t('removeMark', { k: k + 1 }));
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
    const removed = list.splice(k, 1);
    if (!list.length) redMarks.delete(id);
    letGo(removed);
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
    if (!tokens(phrase).length) { ctx.setStatus(t('typeWords'), 'err'); redFind.focus(); return; }
    if (redCtl || finding) return;
    const run = (finding = ++searches);
    const ids = ctx.orderedIds();
    // Searching again for the same words replaces their marks.
    for (const [id, list] of redMarks) {
      const keep = list.filter((m) => m.phrase !== phrase);
      if (keep.length) redMarks.set(id, keep);
      else redMarks.delete(id);
    }
    let places = 0;
    let pages = 0;
    let made: ThumbDoc | null = null;
    showMarkCount();
    ctx.setStatus(t('finding'));
    try {
      // The document as it would be saved: what was typed on its pages and in its form counts too.
      if (!ctx.untouched()) made = await ctx.openForThumbs(toAB(await ctx.composeBaked(ids)));
      const doc = made ?? ctx.docFor(ctx.mainSid!)!;
      let elsewhere = (await doc.bookmarks()).filter((said) => mentions(said, phrase)).length;
      for (let i = 0; i < ids.length; i++) {
        const labels = await doc.labels(i);
        const words = await doc.words(i);
        if (finding !== run) return; // another file was opened
        const shown = labels.filter((label) => mentions(label.shown, phrase));
        elsewhere += labels.filter((label) => !shown.includes(label) && mentions(label.said, phrase)).length;
        const boxes = [...findPhrase(words, phrase), ...shown.map((label) => label.box)];
        if (ids.length > 20 && i % 10 === 9) ctx.setStatus(t('findingPage', { page: i + 1, pages: ids.length }));
        if (!boxes.length) continue;
        redMarks.set(ids[i]!, [...(redMarks.get(ids[i]!) ?? []), ...boxes.map((box) => ({ box, phrase }))]);
        places += boxes.length;
        pages++;
      }
      if (places || elsewhere) redPhrases.set(phrase, { elsewhere, whole: true });
      else redPhrases.delete(phrase);
      ctx.setStatus(markedText(places, pages, phrase, elsewhere), places || elsewhere ? 'ok' : 'err');
    } catch (e) {
      console.error(e);
      if (finding === run) ctx.setStatus(shortError(e), 'err');
      return;
    } finally {
      made?.destroy();
      if (finding === run) finding = 0;
      showMarkCount();
    }
    layoutRedact();
    const here = redMarks.get(ctx.activeId ?? '')?.find((m) => m.phrase === phrase);
    if (here && ctx.curView) ctx.reveal(rectOnPage(here, ctx.curView));
  }

  /** What is wrong with a redacted file, or null: every mark must be black with nothing readable under it, and no page may have a searched phrase. */
  async function redactionProblem(
    out: ThumbDoc,
    marked: { page: number; boxes: RedactBox[]; frame: { view: [number, number, number, number]; rotate: number } }[],
    phrases: string[],
  ): Promise<string | null> {
    for (const m of marked) {
      const words = await out.words(m.page);
      const rot = normRotation(m.frame.rotate);
      const boxes = m.boxes.map((b) => markOnRedactedPage(b, m.frame.view, rot));
      if (boxes.some((b) => readableUnder(words, b)) || !(await out.isBlack(m.page, boxes))) return t('stillReadable', { page: m.page + 1 });
    }
    for (const phrase of phrases) {
      for (let i = 0; i < out.pageCount; i++) {
        if (stillContains(await out.text(i), phrase) || (await out.labels(i)).some(({ shown, said }) => mentions(shown, phrase) || mentions(said, phrase))) {
          return t('stillThere', { phrase, page: i + 1 });
        }
      }
    }
    return null;
  }

  async function applyRedaction() {
    if (redCtl || finding) return;
    const all = ctx.orderedIds();
    const marked = all.filter((id) => redMarks.get(id)?.length);
    if (!marked.length && !redPhrases.size) { ctx.setStatus(t('markFirst'), 'err'); return; }
    const ctl = new AbortController();
    redCtl = ctl;
    const live = () => !ctl.signal.aborted;
    const show = (msg: string, kind: '' | 'ok' | 'err' = '') => {
      if (!live()) return;
      ctx.setStatus(msg, kind);
      redResult.textContent = msg;
    };
    const language = chosenLanguage(redLang);
    const phrases = [...redPhrases.keys()];
    const whole = phrases.filter((phrase) => redPhrases.get(phrase)!.whole);
    const searchable = redOcr.checked && marked.length > 0;
    redApply.disabled = true;
    redStop.hidden = false;
    downloadBtn.disabled = true;
    let doc: ThumbDoc | null = null;
    let check: ThumbDoc | null = null;
    let engine: OcrEngine | null = null;
    try {
      show(t('preparing'));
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
      show(t('removing'));
      const bytes = await pdfApi().redact(
        give(input),
        giveAll(pages, pages.map((p) => p.jpeg.buffer as ArrayBuffer)),
        giveAll(layers, layers.map((l) => l.pdf.buffer as ArrayBuffer)),
        phrases,
      );
      if (!live()) return;
      show(t('checking'));
      check = await ctx.openForThumbs(toAB(bytes));
      const problem = await redactionProblem(check, checks, whole);
      if (!live()) return;
      if (problem) { show(problem, 'err'); return; }
      if (await ctx.showTransformed(bytes, redactResult(pages.length, searchable), t('changeRedact'))) {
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
    const removed = redMarks.get(id) ?? [];
    redMarks.delete(id);
    letGo(removed);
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
    ctx.setStatus(t('stopped'));
    redResult.textContent = t('stopped');
  });

  return {
    layout: layoutRedact,
    marksByIndex: () => ctx.orderedIds().map((id) => redMarks.get(id)),
    keepMarks,
    dropDraft,
    reset() {
      redCtl?.abort();
      finding = 0;
      redMarks.clear();
      redPhrases.clear();
      redResult.textContent = '';
      showMarkCount();
    },
  };
}
