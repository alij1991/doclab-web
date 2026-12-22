// Painting annotations over the page on screen: strokes, lines, boxes,
// highlights, typed text and signatures, and the dashed outline with resize
// handles round the one selected. `ctx` is the overlay canvas, already scaled
// to CSS px; `v` turns PDF user space into CSS px of the page as shown.
// What the saved file gets is drawn by the PDF worker (pdfAnnots.ts) instead.
import type { Annot } from '../pdfOps';
import { HANDLES, type CssBox, type ViewConv } from './annotGeometry';
import { previewFont } from './previewFonts';

/** The canvas calls this uses (a CanvasRenderingContext2D has them all). */
export type Paint = Pick<
  CanvasRenderingContext2D,
  | 'beginPath' | 'moveTo' | 'lineTo' | 'stroke' | 'fill' | 'rect' | 'fillRect' | 'strokeRect' | 'fillText' | 'drawImage'
  | 'save' | 'restore' | 'setLineDash'
  | 'strokeStyle' | 'fillStyle' | 'lineWidth' | 'lineJoin' | 'lineCap' | 'font' | 'textBaseline'
>;

const css = (rgb: [number, number, number], alpha = 1) =>
  `rgba(${Math.round(rgb[0] * 255)},${Math.round(rgb[1] * 255)},${Math.round(rgb[2] * 255)},${alpha})`;

/**
 * Paint one annotation. A signature whose picture is not decoded yet
 * (`image` gives null) shows as a faint box until it is.
 */
export function paintAnnot(ctx: Paint, a: Annot, v: ViewConv, image: (a: Extract<Annot, { kind: 'image' }>) => CanvasImageSource | null) {
  const sc = v.scale;
  const at = (px: number, py: number) => v.toView(px, py);
  if (a.kind === 'ink') {
    ctx.strokeStyle = css(a.rgb);
    ctx.lineWidth = a.width * sc;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i + 1 < a.points.length; i += 2) {
      const [x, y] = at(a.points[i]!, a.points[i + 1]!);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  } else if (a.kind === 'line') {
    ctx.strokeStyle = css(a.rgb);
    ctx.lineWidth = a.width * sc;
    ctx.lineCap = 'round';
    const [x1, y1] = at(a.x1, a.y1);
    const [x2, y2] = at(a.x2, a.y2);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  } else if (a.kind === 'rect' || a.kind === 'highlight') {
    const [x1, y1] = at(a.x, a.y);
    const [x2, y2] = at(a.x + a.w, a.y + a.h);
    const rx = Math.min(x1, x2);
    const ry = Math.min(y1, y2);
    const rw = Math.abs(x2 - x1);
    const rh = Math.abs(y2 - y1);
    if (a.kind === 'highlight') {
      ctx.fillStyle = css(a.rgb, a.opacity);
      ctx.fillRect(rx, ry, rw, rh);
    } else {
      ctx.strokeStyle = css(a.rgb);
      ctx.lineWidth = a.width * sc;
      ctx.strokeRect(rx, ry, rw, rh);
    }
  } else if (a.kind === 'text') {
    const [x, y] = at(a.x, a.y);
    ctx.fillStyle = css(a.rgb);
    ctx.font = previewFont(a.text, a.size * sc); // the font the saved file uses
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(a.text, x, y);
  } else if (a.kind === 'image') {
    const [x1, y1] = at(a.x, a.y);
    const [x2, y2] = at(a.x + a.w, a.y + a.h);
    const rx = Math.min(x1, x2), ry = Math.min(y1, y2);
    const rw = Math.abs(x2 - x1), rh = Math.abs(y2 - y1);
    const img = image(a);
    if (img) ctx.drawImage(img, rx, ry, rw, rh);
    else { ctx.save(); ctx.fillStyle = 'rgba(124,108,255,0.10)'; ctx.fillRect(rx, ry, rw, rh); ctx.restore(); }
  }
}

/** The dashed outline and the eight square handles round a selected annotation's box as shown. */
export function paintSelection(ctx: Paint, box: CssBox) {
  const { l, t, r, b } = box;
  ctx.save();
  ctx.strokeStyle = 'rgba(124,108,255,0.95)';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 4]);
  ctx.strokeRect(l - 2, t - 2, r - l + 4, b - t + 4);
  ctx.setLineDash([]);
  ctx.fillStyle = '#fff';
  for (const [, fx, fy] of HANDLES) {
    const hx = l + (r - l) * fx, hy = t + (b - t) * fy;
    ctx.beginPath();
    ctx.rect(hx - 4, hy - 4, 8, 8);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}
