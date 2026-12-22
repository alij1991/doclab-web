// The Page numbers, Watermark, and Header & footer panels (with Bates
// numbers). The same options build the preview drawn over the open page and
// what the button adds, through the same layout (stampLayout) the PDF worker
// uses, so the preview shows what will be saved.
import { pdfApi } from '../pdfClient';
import { batesNumber, fillTokens, type BatesOpts, type HeaderFooterOpts, type StampSpot } from '../stampText';
import {
  STAMP_INK, choosePages, headerFooterLines, numberLines, watermarkLines, watermarkOpacity, watermarkRgb, watermarkText,
  type Measure, type NumberFormat, type PageChoice, type PageNumberOpts, type Placed, type WatermarkColor, type WatermarkDirection, type WatermarkOpts,
} from '../stampLayout';
import { textProblem } from '../scriptFonts';
import { byId, type EditorContext } from './context';
import { previewFont } from './previewFonts';

/** What the Bates box says the numbers will be. */
export function batesPreview(b: BatesOpts, pages: number): string {
  const n = Math.max(1, pages);
  return n > 1 ? `First page ${batesNumber(b, 0)}, last page ${batesNumber(b, n - 1)}.` : `This page gets ${batesNumber(b, 0)}.`;
}

/** "header", "header and footer", "header, footer and Bates numbers". */
export function listAnd(parts: readonly string[]): string {
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/** An option that needs fixing, and the field to put the visitor in. */
class OptionProblem extends Error {
  constructor(message: string, readonly field: HTMLElement) { super(message); }
}

export interface StampPanel {
  /** Paint the stamps being set up over the page on screen; `paint` is the overlay, in CSS px. */
  paintPreview(paint: CanvasRenderingContext2D): void;
  /** Bring the Bates numbers' preview up to date (the page count may have changed). */
  updateBates(): void;
}

/**
 * `measureCtx` is the editor's canvas for measuring text (kerning off, as in
 * a PDF): the preview measures in the font the saved file uses (previewFonts.ts).
 */
export function setupStamps(ctx: EditorContext, measureCtx: CanvasRenderingContext2D | null): StampPanel {
  const tpSections = [...byId('toolPanel').querySelectorAll<HTMLElement>('.tp-section')];
  const inputVal = (id: string) => (byId(id) as HTMLInputElement | HTMLSelectElement).value;

  function chosenPages(tool: 'num' | 'wm'): number[] | undefined {
    const which = byId(`${tool}Which`) as HTMLSelectElement;
    if (which.value === 'all') return undefined;
    const range = byId(`${tool}Range`) as HTMLInputElement;
    try { return choosePages(which.value as PageChoice, range.value, ctx.tileCount()); }
    catch (e) { throw new OptionProblem(e instanceof Error ? e.message : String(e), which.value === 'some' ? range : which); }
  }
  function numOpts(): PageNumberOpts {
    return {
      position: (byId('numPos') as HTMLSelectElement).value,
      start: parseInt((byId('numStart') as HTMLInputElement).value || '1', 10),
      size: parseInt((byId('numSize') as HTMLInputElement).value || '11', 10),
      format: (byId('numFormat') as HTMLSelectElement).value as NumberFormat,
      pages: chosenPages('num'),
    };
  }
  function wmOpts(): WatermarkOpts {
    const opts: WatermarkOpts = {
      text: (byId('wmText') as HTMLInputElement).value || 'DRAFT',
      size: parseInt((byId('wmSize') as HTMLInputElement).value || '0', 10),
      opacity: (parseInt((byId('wmOpacity') as HTMLInputElement).value || '18', 10) || 18) / 100,
      color: (byId('wmColor') as HTMLSelectElement).value as WatermarkColor,
      direction: (byId('wmDirection') as HTMLSelectElement).value as WatermarkDirection,
      tiled: (byId('wmLayout') as HTMLSelectElement).value === 'tiled',
      pages: chosenPages('wm'),
    };
    const problem = textProblem(watermarkText(opts));
    if (problem) throw new OptionProblem(problem, byId('wmText'));
    return opts;
  }
  /** Options read for a button: a problem is shown, with its field focused, and gives null. */
  function optionsOrSay<T>(build: () => T): T | null {
    try { return build(); }
    catch (e) {
      if (!(e instanceof OptionProblem)) throw e;
      ctx.setStatus(e.message, 'err');
      e.field.focus();
      return null;
    }
  }
  byId('numApply').addEventListener('click', () => {
    const opts = optionsOrSay(numOpts);
    if (!opts) return;
    ctx.showPanel('');
    void ctx.applyTransform((b) => pdfApi().addPageNumbers(b, opts), 'Page numbers added. Undo removes them.', 'add page numbers', true);
  });
  byId('wmApply').addEventListener('click', () => {
    const opts = optionsOrSay(wmOpts);
    if (!opts) return;
    ctx.showPanel('');
    void ctx.applyTransform((b) => pdfApi().addWatermark(b, opts), 'Watermark added. Undo removes it.', 'add watermark', true);
  });
  for (const tool of ['num', 'wm'] as const) {
    const which = byId(`${tool}Which`) as HTMLSelectElement;
    which.addEventListener('change', () => { byId(`${tool}RangeField`).hidden = which.value !== 'some'; });
  }

  // ---- Header & footer, Bates numbers ----
  const hfBates = byId('hfBates') as HTMLInputElement;
  function batesOpts(): BatesOpts {
    return {
      prefix: inputVal('batesPrefix').trim(),
      start: Math.max(0, parseInt(inputVal('batesStart') || '1', 10) || 0),
      digits: Math.min(12, Math.max(1, parseInt(inputVal('batesDigits') || '6', 10) || 6)),
      suffix: '',
      spot: inputVal('batesPos') as StampSpot,
    };
  }
  function updateBates() {
    byId('hfBatesBox').hidden = !hfBates.checked;
    byId('batesPreview').textContent = batesPreview(batesOpts(), ctx.tileCount());
  }
  hfBates.addEventListener('change', updateBates);
  for (const id of ['batesPrefix', 'batesStart', 'batesDigits']) byId(id).addEventListener('input', updateBates);
  if (ctx.pageTask === 'bates') hfBates.checked = true;
  updateBates();
  function hfOpts(): HeaderFooterOpts {
    const head = inputVal('hfHead').trim();
    const foot = inputVal('hfFoot').trim();
    const spots: Partial<Record<StampSpot, string>> = {};
    if (head) spots[`top-${inputVal('hfHeadPos')}` as StampSpot] = head;
    if (foot) spots[`bottom-${inputVal('hfFootPos')}` as StampSpot] = foot;
    const bates = hfBates.checked ? batesOpts() : undefined;
    if (!head && !foot && !bates) throw new OptionProblem('Type a header or a footer, or tick Add Bates numbers.', byId('hfHead'));
    if (bates && spots[bates.spot]) {
      throw new OptionProblem(`The Bates number and the ${bates.spot.startsWith('top') ? 'header' : 'footer'} are in the same place. Move one of them.`, byId('batesPos'));
    }
    // {date} in the visitor's own format, unless DocLab can't write it (then as 2026-12-21).
    const local = new Date().toLocaleDateString();
    const date = textProblem(local) ? new Date().toISOString().slice(0, 10) : local;
    for (const [t, field] of [[head, 'hfHead'], [foot, 'hfFoot'], [bates ? batesNumber(bates, 0) : '', 'batesPrefix']] as const) {
      const problem = t ? textProblem(fillTokens(t, 1, 1, date)) : null;
      if (problem) throw new OptionProblem(problem, byId(field));
    }
    return {
      spots, date, bates,
      start: parseInt(inputVal('hfStart') || '1', 10),
      size: parseInt(inputVal('hfSize') || '10', 10),
    };
  }
  byId('hfApply').addEventListener('click', () => {
    const opts = optionsOrSay(hfOpts);
    if (!opts) return;
    ctx.showPanel('');
    const head = Object.keys(opts.spots).some((s) => s.startsWith('top'));
    const foot = Object.keys(opts.spots).some((s) => s.startsWith('bottom'));
    const parts = [head ? 'header' : '', foot ? 'footer' : '', opts.bates ? 'Bates numbers' : ''].filter(Boolean);
    const what = listAnd(parts);
    void ctx.applyTransform(
      (b) => pdfApi().addHeaderFooter(b, opts),
      `Added the ${what}. Undo removes ${parts.length === 1 && !opts.bates ? 'it' : 'them'}.`,
      `add ${what}`,
      true,
    );
  });

  // ---- The preview ----
  // Text widths in the font the saved file uses: a bundled Noto font, or for
  // Windows-1252 text the browser's Helvetica, or Arial, which has the same
  // widths. A system with neither falls back to another sans-serif, and the
  // preview can then sit a few points off, as it can while a Noto font loads.
  const previewMeasure = (bold: boolean): Measure => (text, size) => {
    if (!measureCtx) return text.length * size * 0.5;
    measureCtx.font = previewFont(text, 100, bold);
    return (measureCtx.measureText(text).width * size) / 100;
  };
  function stampPreview(): { lines: Placed[]; bold: boolean; ink: [number, number, number]; opacity: number } | null {
    const v = ctx.curView;
    const tool = ctx.curTool;
    if (!v || !ctx.activeId || (tool !== 'num' && tool !== 'wm' && tool !== 'hf')) return null;
    const ids = ctx.orderedIds();
    const index = ids.indexOf(ctx.activeId);
    if (index < 0) return null;
    // The page as shown, in points: what the worker lays the stamps out on.
    const width = v.cssWidth / v.scale;
    const height = v.cssHeight / v.scale;
    try {
      if (tool === 'num') return { lines: numberLines(numOpts(), index, ids.length, width, height, previewMeasure(false)), bold: false, ink: STAMP_INK, opacity: 1 };
      if (tool === 'wm') {
        const o = wmOpts();
        return { lines: watermarkLines(o, index, width, height, previewMeasure(true)), bold: true, ink: watermarkRgb(o), opacity: watermarkOpacity(o) };
      }
      return { lines: headerFooterLines(hfOpts(), index, ids.length, width, height, previewMeasure(false)), bold: false, ink: STAMP_INK, opacity: 1 };
    } catch {
      return null; // options not usable yet (nothing typed, a range being typed): nothing to show
    }
  }
  function paintPreview(paint: CanvasRenderingContext2D) {
    const p = stampPreview();
    const v = ctx.curView;
    if (!p || !v) return;
    const k = v.scale;
    paint.save();
    paint.fillStyle = `rgba(${p.ink.map((c) => Math.round(c * 255)).join(',')},${p.opacity})`;
    paint.textBaseline = 'alphabetic';
    if ('fontKerning' in paint) paint.fontKerning = 'none';
    for (const l of p.lines) {
      paint.save();
      paint.translate(l.x * k, l.y * k);
      paint.rotate((-l.angle * Math.PI) / 180); // counter-clockwise as seen
      paint.font = previewFont(l.text, l.size * k, p.bold);
      paint.fillText(l.text, 0, 0);
      paint.restore();
    }
    paint.restore();
  }
  for (const s of tpSections) {
    if (s.dataset.tp !== 'num' && s.dataset.tp !== 'wm' && s.dataset.tp !== 'hf') continue;
    s.addEventListener('input', () => ctx.redrawOverlay());
    s.addEventListener('change', () => ctx.redrawOverlay());
  }

  return { paintPreview, updateBates };
}
