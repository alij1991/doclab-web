// The panels that make a new file from the document and save it: To images,
// To text, Protect, Compress and OCR. Each asks where to save straight after
// its button is pressed (saveFile.ts; the Save dialog may open only then),
// does its work, and saves; release() in each job's finally takes away the
// empty file the dialog made when nothing was saved into it.
import { compress as enCompress, exporting as en, ocr as enOcr } from '../../i18n/en/editor.json';
import { section, translatedTag } from '../../i18n/text';
import type { CompressGoal, CompressLevel, CompressStage, ProtectOpts, TextLayer } from '../pdfOps';
import type { ThumbDoc } from '../pdfThumbs';
import { reporter, give, giveAll, pdfApi } from '../pdfClient';
import { progressText, resultText, typedLimit } from '../compressText';
import { fileNameFor } from '../fileNames';
import { exportSize, jpegWithDpi, pngWithDpi } from '../imageDpi';
import { ocrWorkerCount, startOcr, type OcrEngine } from '../ocr';
import { defaultOcrLanguage } from '../ocrLanguages';
import { chosenLanguage, loadingText, needsReading, readingText, resultText as ocrResultText, type OcrSummary } from '../ocrText';
import { savedNote } from '../saveFile';
import { joinPages } from '../textExtract';
import { byId, ocrProblem, shortError, toAB, type EditorContext } from './context';

const t = section('exporting', en);
const compressText = section('compress', enCompress);
const ocrText = section('ocr', enOcr);

/** What To images says when it is done: how many, and any pages made at a lower resolution. */
export function imagesDoneText(n: number, lowered: number, dpi: number, saved: string): string {
  const done = t('exported', { n, saved });
  return lowered ? `${done} ${t(lowered === n ? 'loweredAll' : 'loweredSome', { n: lowered, dpi })}` : done;
}

export interface ExportPanels {
  /** Compress the document and save the smaller copy (the Compress page's main button too). */
  compressAndDownload(): Promise<void>;
  /** Make the scanned pages searchable and save the copy (the OCR page's main button too). */
  ocrAndDownload(): Promise<void>;
  /** Stop a read that is running and clear the results shown (a new file). */
  reset(): void;
}

export function setupExports(ctx: EditorContext): ExportPanels {
  const downloadBtn = byId('downloadBtn') as HTMLButtonElement;

  // ---------- To images ----------
  // Render the current edited document's pages to PNG/JPG at `dpi` and save
  // them (a zip when there's more than one page). Rendering is pdf.js on the
  // main thread; each image is tagged with its resolution and goes into the
  // zip as soon as it is made: straight into the file chosen in the Save
  // dialog, where there is one. Stop ends it with nothing saved.
  let imgStopped = false;
  async function exportImages(format: 'png' | 'jpg', dpi: number, ids: string[]) {
    if (ids.length === 0) return;
    const pad = String(ids.length).length;
    const imageName = (i: number) => `${ctx.baseName()}-${String(i + 1).padStart(pad, '0')}.${format}`;
    const target = await (ids.length > 1 ? ctx.saveAs(`${fileNameFor('pictures', { name: ctx.baseName() })}.zip`, 'zip') : ctx.saveAs(imageName(0), format));
    if (!target) return;
    const applyBtn = byId('imgApply') as HTMLButtonElement;
    const stopBtn = byId('imgStop') as HTMLButtonElement;
    imgStopped = false;
    applyBtn.disabled = true;
    stopBtn.hidden = false;
    ctx.setStatus(t('rendering'));
    let doc: ThumbDoc | null = null;
    try {
      const composed = await ctx.composeBaked(ids);
      doc = await ctx.openForThumbs(toAB(composed));
      const mime = format === 'png' ? 'image/png' : 'image/jpeg';
      const canvas = document.createElement('canvas');
      const zip = doc.pageCount > 1 ? target.zip() : null;
      let single: Uint8Array | null = null;
      let lowered = 0;
      for (let i = 0; i < doc.pageCount; i++) {
        if (imgStopped) { ctx.setStatus(t('stopped')); return; }
        const { view } = await doc.frame(i);
        const longPt = Math.max(view[2] - view[0], view[3] - view[1]);
        const size = exportSize(view[2] - view[0], view[3] - view[1], dpi);
        if (size.capped) lowered++;
        await doc.render(i, canvas, size.longPx, 0);
        // The tag follows the image as drawn (pdf.js may round a side up by a pixel).
        const drawnDpi = (Math.max(canvas.width, canvas.height) * 72) / longPt;
        const blob: Blob = await new Promise((res, rej) =>
          canvas.toBlob((b) => (b ? res(b) : rej(new Error(t('cantEncode')))), mime, 0.92),
        );
        const raw = new Uint8Array(await blob.arrayBuffer());
        const bytes = format === 'png' ? pngWithDpi(raw, drawnDpi) : jpegWithDpi(raw, drawnDpi);
        if (zip) await zip.add(imageName(i), bytes);
        else single = bytes;
        ctx.setStatus(t('renderingPage', { done: i + 1, total: doc.pageCount }));
      }
      if (imgStopped) { ctx.setStatus(t('stopped')); return; }
      if (zip) {
        const blob = await zip.finish();
        if (blob) ctx.noteSaved(blob, target.name);
      } else if (single) await ctx.saveInto(target, new Blob([single as BlobPart], { type: mime }));
      ctx.reportDone(imagesDoneText(doc.pageCount, lowered, dpi, savedNote(target)));
    } catch (e) {
      console.error(e);
      ctx.setStatus(shortError(e), 'err');
    } finally {
      doc?.destroy();
      await target.release(); // stopped or failed: the empty or part-made file goes
      applyBtn.disabled = false;
      stopBtn.hidden = true;
    }
  }
  byId('imgApply').addEventListener('click', () => {
    const format = (byId('imgFormat') as HTMLSelectElement).value === 'jpg' ? 'jpg' : 'png';
    const dpi = parseInt((byId('imgDpi') as HTMLSelectElement).value, 10) || 200;
    const onlySelected = (byId('imgSelectedOnly') as HTMLInputElement).checked && ctx.selected.size > 0;
    void exportImages(format, dpi, onlySelected ? ctx.selectedOrdered() : ctx.orderedIds());
  });
  byId('imgStop').addEventListener('click', () => { imgStopped = true; });

  // ---------- To text ----------
  async function exportText(ids: string[], markers: boolean) {
    if (ids.length === 0) return;
    const target = await ctx.saveAs(`${ctx.baseName()}.txt`, 'txt');
    if (!target) return;
    ctx.setStatus(t('readingText'));
    try {
      const pages: string[] = [];
      for (let i = 0; i < ids.length; i++) {
        const s = ctx.state.get(ids[i]!)!;
        pages.push(await ctx.docFor(s.sourceId)!.text(s.src));
        if (ids.length > 20 && i % 10 === 9) ctx.setStatus(t('readingTextPage', { done: i + 1, total: ids.length }));
      }
      const empty = pages.filter((text) => !text).length;
      if (empty === pages.length) { ctx.setStatus(t('noText', { n: pages.length }), 'err'); return; }
      await ctx.saveInto(target, new TextEncoder().encode(joinPages(pages, markers ? (page) => t('pageMarker', { page }) : undefined)));
      const ready = t('textReady', { saved: savedNote(target) });
      ctx.setStatus(empty ? `${ready} ${t('someEmpty', { n: empty, total: pages.length })}` : ready, 'ok');
    } catch (e) {
      console.error(e);
      ctx.setStatus(shortError(e), 'err');
    } finally {
      await target.release(); // no text found, or it failed: the empty file goes
    }
  }
  byId('txtApply').addEventListener('click', () => {
    const onlySelected = (byId('txtSelectedOnly') as HTMLInputElement).checked && ctx.selected.size > 0;
    const markers = (byId('txtMarkers') as HTMLInputElement).checked;
    ctx.showPanel('');
    void exportText(onlySelected ? ctx.selectedOrdered() : ctx.orderedIds(), markers);
  });

  // ---------- Protect with a password ----------
  const pwNew = byId('pwNew') as HTMLInputElement;
  const pwNew2 = byId('pwNew2') as HTMLInputElement;
  const pwHint = byId('pwHint');
  const pwApply = byId('pwApply') as HTMLButtonElement;
  pwNew.addEventListener('input', () => {
    const n = pwNew.value.length;
    pwHint.textContent = n > 0 && n < 8 ? t('shortPassword') : '';
  });
  byId('pwShow').addEventListener('change', (e) => {
    const type = (e.target as HTMLInputElement).checked ? 'text' : 'password';
    pwNew.type = type;
    pwNew2.type = type;
  });
  pwApply.addEventListener('click', async () => {
    const password = pwNew.value;
    if (!password) { ctx.setStatus(t('typePassword'), 'err'); pwNew.focus(); return; }
    if (password !== pwNew2.value) { ctx.setStatus(t('passwordsDiffer'), 'err'); pwNew2.focus(); return; }
    const opts: ProtectOpts = {
      password,
      noPrinting: (byId('pwNoPrint') as HTMLInputElement).checked,
      noCopying: (byId('pwNoCopy') as HTMLInputElement).checked,
      noChanges: (byId('pwNoEdit') as HTMLInputElement).checked,
    };
    const target = await ctx.saveAs(`${fileNameFor('protected', { name: ctx.baseName() })}.pdf`);
    if (!target) return;
    pwApply.disabled = true;
    ctx.setStatus(t('protecting'));
    try {
      const composed = await ctx.composeBaked(ctx.orderedIds());
      const out = await pdfApi().protect(give(toAB(composed)), opts);
      await ctx.saveInto(target, out);
      ctx.dirty = false;
      pwNew.value = '';
      pwNew2.value = '';
      pwHint.textContent = '';
      ctx.reportDone(t('protected', { saved: savedNote(target) }));
    } catch (e) {
      console.error(e);
      ctx.setStatus(shortError(e), 'err');
    } finally {
      await target.release();
      pwApply.disabled = false;
    }
  });

  // ---------- Compress ----------
  const czApply = byId('czApply') as HTMLButtonElement;
  const czResult = byId('czResult');
  const toolPanel = byId('toolPanel');
  const czLimit = byId('czLimit') as HTMLSelectElement;
  const czSize = byId('czSize') as HTMLInputElement;
  const czLevel = () => toolPanel.querySelector<HTMLInputElement>('input[name="czLevel"]:checked')?.value ?? 'recommended';
  /** The limit is asked for only when it counts, and a size to type only when none of the list's will do. */
  function showLimit() {
    byId('czFit').hidden = czLevel() !== 'fit';
    byId('czOther').hidden = czLimit.value !== 'other';
  }
  toolPanel.querySelectorAll('input[name="czLevel"]').forEach((b) => b.addEventListener('change', () => {
    showLimit();
    if (czLevel() === 'fit') byId('czFit').scrollIntoView({ block: 'nearest' }); // on a phone it opens below the panel's edge
  }));
  czLimit.addEventListener('change', () => {
    showLimit();
    if (czLimit.value === 'other') czSize.focus();
  });
  showLimit(); // a browser may bring back the choices of the last visit
  /** What the panel asks for, or null when the size typed is none. */
  function compressGoal(): CompressGoal | null {
    const bw = (byId('czBw') as HTMLInputElement).checked;
    const level = czLevel();
    if (level !== 'fit') return { level: level as CompressLevel, bw };
    const limit = czLimit.value === 'other' ? typedLimit(czSize.value, (byId('czUnit') as HTMLSelectElement).value) : Number(czLimit.value);
    return limit ? { limit, bw } : null;
  }
  async function compressAndDownload() {
    if (ctx.tileCount() === 0) return;
    const goal = compressGoal();
    if (!goal) { ctx.setStatus(compressText('typeLimit'), 'err'); czSize.focus(); return; }
    const target = await ctx.saveAs(`${fileNameFor('compressed', { name: ctx.baseName() })}.pdf`);
    if (!target) return;
    czApply.disabled = true;
    downloadBtn.disabled = true;
    czResult.textContent = '';
    ctx.setStatus(compressText('starting'));
    try {
      // Unedited, the file itself is compressed, so the saving is measured against what was opened.
      const untouched = ctx.untouched();
      const input = untouched ? ctx.sources.get(ctx.mainSid!)!.bytes.slice(0) : toAB(await ctx.composeBaked(ctx.orderedIds()));
      const { progress, stop } = reporter((stage: CompressStage, done: number, total: number) => ctx.setStatus(progressText(stage, done, total)));
      const r = await pdfApi().compress(give(input), goal, progress).finally(stop);
      // Changes made here are worth saving even when they left the file small enough as it is.
      const asIs = r.unchanged && r.fit?.ok === true && !untouched;
      const keep = !r.unchanged || asIs;
      if (keep) {
        await ctx.saveInto(target, r.bytes);
        ctx.dirty = false;
      }
      const msg = resultText(r, goal, savedNote(target), asIs);
      if (keep) ctx.reportDone(msg);
      else ctx.setStatus(msg, r.fit?.ok === false ? 'err' : '');
      czResult.textContent = msg;
    } catch (e) {
      console.error(e);
      ctx.setStatus(shortError(e), 'err');
    } finally {
      await target.release(); // already as small as it gets: nothing saved, and the empty file goes
      czApply.disabled = false;
      ctx.updateButtons();
    }
  }
  czApply.addEventListener('click', () => void compressAndDownload());

  // ---------- OCR: make scanned pages searchable ----------
  // pdf.js draws each page at print resolution here, tesseract.js reads it in
  // its own workers (ocr.ts), and the PDF worker lays the invisible text over
  // the pages (ocrLayer.ts). The pages themselves are not changed.
  const ocrLang = byId('ocrLang') as HTMLSelectElement;
  const ocrScope = byId('ocrScope') as HTMLSelectElement;
  const ocrApply = byId('ocrApply') as HTMLButtonElement;
  const ocrStop = byId('ocrStop') as HTMLButtonElement;
  const ocrResult = byId('ocrResult');
  // A translated page's own language first: its visitors' files are most often in it.
  ocrLang.value = defaultOcrLanguage([translatedTag() ?? [], navigator.languages?.length ? navigator.languages : navigator.language].flat());
  let ocrCtl: AbortController | null = null;
  /** True once the searchable copy is being written: from then on Stop can't take it back. */
  let ocrSaving = false;
  /** Stop reading, if a read is running. Nothing is saved. */
  function stopOcr() {
    ocrCtl?.abort();
  }
  async function ocrAndDownload() {
    if (ctx.tileCount() === 0 || ocrCtl) return;
    const all = ctx.orderedIds();
    const ids = ocrScope.value === 'selected' ? ctx.selectedOrdered() : all;
    if (ids.length === 0) { ctx.setStatus(ocrText('selectFirst'), 'err'); return; }
    const target = await ctx.saveAs(`${fileNameFor('searchable', { name: ctx.baseName() })}.pdf`);
    if (!target || ocrCtl) { await target?.release(); return; } // closed, or another read began meanwhile
    const ctl = new AbortController();
    ocrCtl = ctl;
    const live = () => !ctl.signal.aborted;
    const show = (msg: string, kind: '' | 'ok' | 'err' = '') => {
      if (!live()) return;
      if (kind === 'ok') ctx.reportDone(msg);
      else ctx.setStatus(msg, kind);
      ocrResult.textContent = msg;
    };
    const language = chosenLanguage(ocrLang);
    ocrApply.disabled = true;
    downloadBtn.disabled = true;
    ocrStop.hidden = false;
    let doc: ThumbDoc | null = null;
    let engine: OcrEngine | null = null;
    try {
      show(ocrText('preparing'));
      const input = ctx.untouched() ? ctx.sources.get(ctx.mainSid!)!.bytes.slice(0) : toAB(await ctx.composeBaked(all));
      doc = await ctx.openForThumbs(input.slice(0));
      const pages = ids.map((id) => all.indexOf(id));
      const todo: number[] = [];
      for (const i of pages) if (needsReading(await doc.text(i))) todo.push(i);
      const summary: OcrSummary = { read: todo.length, withText: 0, hadText: pages.length - todo.length };
      if (!live()) return;
      if (todo.length === 0) { show(ocrResultText(summary)); return; }
      const nav = navigator as Navigator & { deviceMemory?: number };
      engine = await startOcr(ocrLang.value, ocrWorkerCount(nav.hardwareConcurrency || 2, nav.deviceMemory), (stage) => show(loadingText(stage, language)), ctl.signal);
      const layers: TextLayer[] = [];
      let done = 0;
      show(readingText(0, todo.length));
      const reading = new Set<Promise<void>>();
      for (const i of todo) {
        const { image, dpi } = await doc.pageImage(i);
        if (!live()) return;
        const job: Promise<void> = engine.read(image, dpi).then((r) => {
          if (r.words > 0) layers.push({ page: i, pdf: r.pdf });
          show(readingText(++done, todo.length));
        });
        reading.add(job);
        job.then(() => reading.delete(job), () => {});
        // Draw the next page while the workers read, without running far ahead.
        if (reading.size > engine.workers) await Promise.race(reading);
      }
      await Promise.all(reading);
      void engine.stop();
      summary.withText = layers.length;
      if (layers.length) {
        show(ocrText('adding'));
        layers.sort((a, b) => a.page - b.page);
        const out = await pdfApi().addTextLayers(give(input), giveAll(layers, layers.map((l) => l.pdf.buffer as ArrayBuffer)));
        if (!live()) return;
        // Writing can't be stopped half-way, so Stop goes away rather than claim nothing was saved.
        ocrSaving = true;
        ocrStop.hidden = true;
        await ctx.saveInto(target, out);
        ctx.dirty = false;
      }
      show(ocrResultText(summary, savedNote(target)), layers.length ? 'ok' : '');
    } catch (e) {
      if (!live()) return; // stopped: the workers' errors are expected
      console.error(e);
      show(ocrProblem(e), 'err');
    } finally {
      ocrSaving = false;
      void target.release(); // stopped, nothing to read, or it failed: the empty file goes
      void engine?.stop();
      doc?.destroy();
      if (ocrCtl === ctl) {
        ocrCtl = null;
        ocrApply.disabled = false;
        ocrStop.hidden = true;
        ctx.updateButtons();
      }
    }
  }
  ocrApply.addEventListener('click', () => void ocrAndDownload());
  ocrStop.addEventListener('click', () => {
    if (ocrSaving) return; // already writing the file
    stopOcr();
    ctx.setStatus(ocrText('stopped'));
    ocrResult.textContent = ocrText('stopped');
  });

  return {
    compressAndDownload,
    ocrAndDownload,
    reset() {
      czResult.textContent = '';
      stopOcr();
      ocrResult.textContent = '';
    },
  };
}
