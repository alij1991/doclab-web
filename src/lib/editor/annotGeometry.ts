// Where an annotation sits and how it moves: its box, which one a click
// hits, the resize handles, and moving or resizing it. Pure: annotations are
// in PDF user space, and `v` (a page view's converters, as pdfThumbs'
// PageView has them) turns that into CSS px of the page as shown and back,
// where the page as shown matters (typed text is upright on it whatever the
// page's rotation). The editor draws and wires these (EditorTool.astro);
// annotGeometry.test.ts pins them.
import type { Annot } from '../pdfOps';

export type Box = { x: number; y: number; w: number; h: number };
/** The parts of a page view this uses. */
export interface ViewConv {
  /** CSS px per PDF point. */
  scale: number;
  toView(x: number, y: number): [number, number];
  toPdf(x: number, y: number): [number, number];
}
/** Text width in points at `size`, as the page draws it. */
export type MeasureText = (text: string, size: number) => number;
/** A box in CSS px of the page as shown: left, top, right, bottom. */
export type CssBox = { l: number; t: number; r: number; b: number };

/** A user-space box as shown: the upright rectangle around its corners. */
export function cssRectOf(b: Box, v: ViewConv) {
  const pts = [v.toView(b.x, b.y), v.toView(b.x + b.w, b.y), v.toView(b.x, b.y + b.h), v.toView(b.x + b.w, b.y + b.h)];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { left: Math.min(...xs), top: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

/** A rectangle as shown, in user space. */
export function userBoxOfCss(left: number, top: number, width: number, height: number, v: ViewConv): Box {
  const pts = [v.toPdf(left, top), v.toPdf(left + width, top), v.toPdf(left, top + height), v.toPdf(left + width, top + height)];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/** The box an annotation takes up, in user space. Text is measured as shown when there is a view. */
export function bboxOf(a: Annot, v: ViewConv | null, measure: MeasureText): Box {
  if (a.kind === 'rect' || a.kind === 'highlight' || a.kind === 'image') return { x: a.x, y: a.y, w: a.w, h: a.h };
  if (a.kind === 'line') return { x: Math.min(a.x1, a.x2), y: Math.min(a.y1, a.y2), w: Math.max(Math.abs(a.x2 - a.x1), 1), h: Math.max(Math.abs(a.y2 - a.y1), 1) };
  if (a.kind === 'text') {
    if (!v) return { x: a.x, y: a.y - a.size * 0.22, w: measure(a.text, a.size), h: a.size };
    const [cx, cy] = v.toView(a.x, a.y);
    const sc = v.scale;
    return userBoxOfCss(cx, cy - a.size * 0.78 * sc, measure(a.text, a.size) * sc, a.size * sc, v);
  }
  let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
  for (let i = 0; i < a.points.length; i += 2) { const x = a.points[i]!, y = a.points[i + 1]!; if (x < mnx) mnx = x; if (x > mxx) mxx = x; if (y < mny) mny = y; if (y > mxy) mxy = y; }
  return { x: mnx, y: mny, w: Math.max(mxx - mnx, 1), h: Math.max(mxy - mny, 1) };
}

/**
 * A copy that shares nothing with the original. Image annotations carry a
 * Uint8Array (`data`) that JSON would turn into a plain object, so its bytes
 * are copied explicitly.
 */
export const cloneAnnot = (a: Annot): Annot =>
  a.kind === 'image' ? { ...a, data: a.data.slice() } : JSON.parse(JSON.stringify(a));

/** Move an annotation by (dx, dy) points, in place. */
export function translateAnnot(a: Annot, dx: number, dy: number) {
  if (a.kind === 'rect' || a.kind === 'highlight' || a.kind === 'text' || a.kind === 'image') { a.x += dx; a.y += dy; }
  else if (a.kind === 'line') { a.x1 += dx; a.y1 += dy; a.x2 += dx; a.y2 += dy; }
  else for (let i = 0; i < a.points.length; i += 2) { a.points[i] = a.points[i]! + dx; a.points[i + 1] = a.points[i + 1]! + dy; }
}

/** Fit an annotation whose box was `ob` into the box `nb`, in place. Images keep their shape; text takes its size from the new height. */
export function scaleAnnot(a: Annot, ob: Box, nb: Box, v: ViewConv | null) {
  const sx = ob.w ? nb.w / ob.w : 1, sy = ob.h ? nb.h / ob.h : 1;
  const mapX = (x: number) => nb.x + (x - ob.x) * sx;
  const mapY = (y: number) => nb.y + (y - ob.y) * sy;
  if (a.kind === 'rect' || a.kind === 'highlight') { a.x = nb.x; a.y = nb.y; a.w = nb.w; a.h = nb.h; }
  else if (a.kind === 'image') {
    // Preserve aspect: drive both dims off the dominant scale factor.
    const s = Math.abs(sx) >= Math.abs(sy) ? sx : sy;
    a.w = Math.max(8, a.w * s); a.h = Math.max(8, a.h * s); a.x = nb.x; a.y = nb.y;
  }
  else if (a.kind === 'line') { a.x1 = mapX(a.x1); a.y1 = mapY(a.y1); a.x2 = mapX(a.x2); a.y2 = mapY(a.y2); }
  else if (a.kind === 'text') {
    if (!v) { a.size = Math.max(4, a.size * sy); a.x = nb.x; a.y = nb.y + a.size * 0.22; }
    else {
      // As shown: the box's new height sets the size, its new top-left where the text starts.
      const o = cssRectOf(ob, v), n = cssRectOf(nb, v);
      a.size = Math.max(4, a.size * (o.height ? n.height / o.height : 1));
      [a.x, a.y] = v.toPdf(n.left, n.top + a.size * 0.78 * v.scale);
    }
  }
  else for (let i = 0; i < a.points.length; i += 2) { a.points[i] = mapX(a.points[i]!); a.points[i + 1] = mapY(a.points[i + 1]!); }
}

/** The annotation at (px, py) in user space, the topmost first, within 4 points of its box; null for none. */
export function hitAnnot(list: readonly Annot[], px: number, py: number, v: ViewConv | null, measure: MeasureText): Annot | null {
  for (let i = list.length - 1; i >= 0; i--) {
    const b = bboxOf(list[i]!, v, measure);
    if (px >= b.x - 4 && px <= b.x + b.w + 4 && py >= b.y - 4 && py <= b.y + b.h + 4) return list[i]!;
  }
  return null;
}

/** The eight resize handles: a name (compass point) and where on the box it sits. */
export const HANDLES: readonly [string, number, number][] = [
  ['nw', 0, 0], ['n', 0.5, 0], ['ne', 1, 0], ['e', 1, 0.5], ['se', 1, 1], ['s', 0.5, 1], ['sw', 0, 1], ['w', 0, 0.5],
];

/** An annotation's box as shown, for its selection outline and handles. */
export function cssBoxOf(a: Annot, v: ViewConv, measure: MeasureText): CssBox {
  const b = bboxOf(a, v, measure);
  const pts = [v.toView(b.x, b.y), v.toView(b.x + b.w, b.y), v.toView(b.x, b.y + b.h), v.toView(b.x + b.w, b.y + b.h)];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { l: Math.min(...xs), t: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) };
}

/** The handle within 9 px of (cx, cy) on a box as shown, or null. */
export function handleAt(box: CssBox, cx: number, cy: number): string | null {
  for (const [name, fx, fy] of HANDLES) {
    const hx = box.l + (box.r - box.l) * fx, hy = box.t + (box.b - box.t) * fy;
    if (Math.abs(cx - hx) <= 9 && Math.abs(cy - hy) <= 9) return name;
  }
  return null;
}

/** The pointer to show over a handle. */
export const cursorForHandle = (h: string) =>
  h === 'n' || h === 's' ? 'ns-resize' : h === 'e' || h === 'w' ? 'ew-resize' : h === 'ne' || h === 'sw' ? 'nesw-resize' : 'nwse-resize';

/**
 * The box, in user space, that a resize drag gives: `ob` as it was when the
 * drag began, with the sides `handle` names moved to (cx, cy) as shown. A
 * side never passes within 8 px of the opposite one.
 */
export function resizedBox(ob: Box, handle: string, cx: number, cy: number, v: ViewConv): Box {
  const pts = [v.toView(ob.x, ob.y), v.toView(ob.x + ob.w, ob.y), v.toView(ob.x, ob.y + ob.h), v.toView(ob.x + ob.w, ob.y + ob.h)];
  let l = Math.min(...pts.map((p) => p[0])), t = Math.min(...pts.map((p) => p[1]));
  let r = Math.max(...pts.map((p) => p[0])), b = Math.max(...pts.map((p) => p[1]));
  if (handle.includes('w')) l = Math.min(cx, r - 8);
  if (handle.includes('e')) r = Math.max(cx, l + 8);
  if (handle.includes('n')) t = Math.min(cy, b - 8);
  if (handle.includes('s')) b = Math.max(cy, t + 8);
  const p1 = v.toPdf(l, t), p2 = v.toPdf(r, b);
  return { x: Math.min(p1[0], p2[0]), y: Math.min(p1[1], p2[1]), w: Math.max(Math.abs(p2[0] - p1[0]), 1), h: Math.max(Math.abs(p2[1] - p1[1]), 1) };
}
