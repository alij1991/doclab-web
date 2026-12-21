// The Crop panel. The margins to trim are kept in points of the page AS
// SHOWN, so the box follows zoom and page changes, and the worker takes the
// same edges off turned and already-cropped pages. Drag on the page to mark
// the part to keep, or type the margins.
import type { CropTrim } from '../pdfOps';
import { pdfApi } from '../pdfClient';
import { byId, type EditorContext } from './context';

const SIDES = ['top', 'right', 'bottom', 'left'] as const;
export const NO_TRIM: CropTrim = { top: 0, right: 0, bottom: 0, left: 0 };
/** Points in a millimetre and in an inch. */
export const POINTS_PER = { mm: 72 / 25.4, in: 72 } as const;
type View = { cssWidth: number; cssHeight: number; scale: number };

/** The margins that keep the box from (x0, y0) to (x1, y1), CSS px on the page as shown, in points. */
export function trimFromBox(x0: number, y0: number, x1: number, y1: number, v: View): CropTrim {
  return {
    left: Math.min(x0, x1) / v.scale,
    top: Math.min(y0, y1) / v.scale,
    right: (v.cssWidth - Math.max(x0, x1)) / v.scale,
    bottom: (v.cssHeight - Math.max(y0, y1)) / v.scale,
  };
}

/** Where the kept part shows on the page, in CSS px. */
export function keptBox(t: CropTrim, v: View) {
  const s = v.scale;
  return {
    left: t.left * s,
    top: t.top * s,
    width: Math.max(0, v.cssWidth - (t.left + t.right) * s),
    height: Math.max(0, v.cssHeight - (t.top + t.bottom) * s),
  };
}

/** A margin for its box: in the unit chosen, to 0.1 mm or 0.01 inch. */
export function marginText(points: number, unit: 'mm' | 'in'): string {
  const places = unit === 'in' ? 100 : 10;
  return String(Math.round((points / POINTS_PER[unit]) * places) / places);
}

export interface CropPanel {
  /** Show the box over the page on screen (or hide it when Crop is closed). */
  layout(): void;
  /** Drop a drag in progress (a second finger made it a pinch). */
  endDrag(): void;
  /** Forget the margins (a new file). */
  reset(): void;
}

export function setupCrop(ctx: EditorContext): CropPanel {
  const cropLayer = byId('cropLayer');
  const cropBoxEl = byId('cropBox');
  const cropInputs = { top: byId('cropTop'), right: byId('cropRight'), bottom: byId('cropBottom'), left: byId('cropLeft') } as Record<(typeof SIDES)[number], HTMLInputElement>;
  const cropUnit = byId('cropUnit') as HTMLSelectElement;
  const cropScope = byId('cropScope') as HTMLSelectElement;
  const cropApply = byId('cropApply') as HTMLButtonElement;
  let cropTrim: CropTrim = { ...NO_TRIM };
  if (/^en-(US|CA)\b/i.test(navigator.language)) cropUnit.value = 'in';
  const unit = (): 'mm' | 'in' => (cropUnit.value === 'in' ? 'in' : 'mm');
  const trimming = () => SIDES.some((k) => cropTrim[k] > 0);
  function showTrimInInputs() {
    for (const k of SIDES) cropInputs[k].value = marginText(cropTrim[k], unit());
    cropApply.disabled = !trimming();
  }
  function layoutCrop() {
    const on = ctx.curTool === 'crop' && !!ctx.curView;
    cropLayer.hidden = !on;
    if (!on || !ctx.curView) return;
    const v = ctx.curView;
    cropLayer.style.width = v.cssWidth + 'px';
    cropLayer.style.height = v.cssHeight + 'px';
    cropBoxEl.hidden = !trimming();
    const box = keptBox(cropTrim, v);
    cropBoxEl.style.left = box.left + 'px';
    cropBoxEl.style.top = box.top + 'px';
    cropBoxEl.style.width = box.width + 'px';
    cropBoxEl.style.height = box.height + 'px';
  }
  function setTrimFromBox(x0: number, y0: number, x1: number, y1: number) {
    if (!ctx.curView) return;
    cropTrim = trimFromBox(x0, y0, x1, y1, ctx.curView);
    showTrimInInputs();
    layoutCrop();
  }
  let cropFrom: [number, number] | null = null;
  const pointOnPage = (e: PointerEvent): [number, number] => {
    const r = cropLayer.getBoundingClientRect();
    return [Math.min(Math.max(e.clientX - r.left, 0), r.width), Math.min(Math.max(e.clientY - r.top, 0), r.height)];
  };
  cropLayer.addEventListener('pointerdown', (e) => {
    if (!ctx.curView || e.button !== 0) return;
    e.preventDefault();
    try { cropLayer.setPointerCapture(e.pointerId); } catch { /* not a live pointer: the drag still works inside the page */ }
    cropFrom = pointOnPage(e);
  });
  cropLayer.addEventListener('pointermove', (e) => {
    if (!cropFrom) return;
    const [x, y] = pointOnPage(e);
    // A click, or a slip of a few pixels, keeps the box there is.
    if (Math.abs(x - cropFrom[0]) < 4 || Math.abs(y - cropFrom[1]) < 4) return;
    setTrimFromBox(cropFrom[0], cropFrom[1], x, y);
  });
  const endCropDrag = () => { cropFrom = null; };
  cropLayer.addEventListener('pointerup', endCropDrag);
  cropLayer.addEventListener('pointercancel', endCropDrag);
  for (const k of SIDES) {
    cropInputs[k].addEventListener('input', () => {
      const v = parseFloat(cropInputs[k].value);
      cropTrim[k] = Number.isFinite(v) && v > 0 ? v * POINTS_PER[unit()] : 0;
      cropApply.disabled = !trimming();
      layoutCrop();
    });
  }
  cropUnit.addEventListener('change', showTrimInInputs);
  /** The pages the Crop setting points at, in document order. */
  function cropTargets(): string[] {
    if (cropScope.value === 'page') return ctx.activeId ? [ctx.activeId] : [];
    if (cropScope.value === 'selected') return ctx.selectedOrdered();
    return ctx.orderedIds();
  }
  async function runCrop(trim: CropTrim | undefined) {
    const ids = ctx.orderedIds();
    const targets = cropTargets();
    if (targets.length === 0) { ctx.setStatus('Select the pages to crop first.', 'err'); return; }
    const pages = targets.map((id) => ids.indexOf(id));
    const what = pages.length === 1 ? 'the page' : `${pages.length} pages`;
    const ok = await ctx.applyTransform(
      (b) => pdfApi().cropPages(b, { pages, trim }),
      trim ? `Cropped ${what}. Undo brings the edges back.` : `Showing the whole of ${what} again.`,
      trim ? 'crop pages' : 'show whole pages',
      true,
    );
    if (!ok) return;
    cropTrim = { ...NO_TRIM };
    showTrimInInputs();
  }
  cropApply.addEventListener('click', () => {
    if (!trimming()) { ctx.setStatus('Drag on the page to mark the part to keep, or type a margin to trim.', 'err'); return; }
    void runCrop({ ...cropTrim });
  });
  byId('cropReset').addEventListener('click', () => void runCrop(undefined));

  return {
    layout: layoutCrop,
    endDrag: endCropDrag,
    reset() {
      cropTrim = { ...NO_TRIM };
      showTrimInInputs();
    },
  };
}
