// Where stamped text goes on a page AS SHOWN: page numbers, headers and
// footers, and watermarks. The PDF worker draws these placements (pdfOps) and
// the editor draws the very same ones over the open page as a preview, so what
// is previewed is what is saved. Pure, with no PDF engine: positions are
// "display" points, measured from the top-left corner of the page as shown
// with y growing downward (as in pageGeometry), and every angle is
// counter-clockwise as seen. Text widths come from the caller (the PDF font in
// the worker, the browser's metric-compatible Helvetica or Arial in the editor).

import { stamps as en } from '../i18n/en/editor.json';
import { section } from '../i18n/text';
import { parsePageRange } from './pageRange';
import { STAMP_SPOTS, batesNumber, fillTokens, type HeaderFooterOpts } from './stampText';

const t = section('stamps', en);

/** Width of `text` at font size `size`, in points. */
export type Measure = (text: string, size: number) => number;

/** One line of text: where its baseline starts, its size, and its angle. */
export interface Placed {
  text: string;
  x: number;
  y: number;
  size: number;
  angle: number;
}

/** Margin between a stamped line and the edge of the page as shown, in points. */
export const STAMP_MARGIN = 28;

/** Ink for page numbers, headers and footers. */
export const STAMP_INK: [number, number, number] = [0.1, 0.1, 0.12];

/**
 * One line at a spot of the page as shown (top or bottom, then left, center
 * or right). A line wider than the room between the margins is made smaller
 * so it fits.
 */
export function lineAt(spot: string, text: string, size: number, width: number, height: number, measure: Measure): Placed {
  const room = Math.max(10, width - 2 * STAMP_MARGIN);
  let s = size;
  let tw = measure(text, s);
  if (tw > room) { s = Math.max(4, (s * room) / tw); tw = measure(text, s); }
  let x = (width - tw) / 2;
  if (spot.includes('right')) x = width - tw - STAMP_MARGIN;
  else if (spot.includes('left')) x = STAMP_MARGIN;
  const y = spot.includes('top') ? STAMP_MARGIN + s : height - STAMP_MARGIN;
  return { text, x, y, size: s, angle: 0 };
}

// ---- which pages ----

/** Every page, every page but the first (a cover), or the pages typed in. */
export type PageChoice = 'all' | 'notFirst' | 'some';

/**
 * The 0-based pages of a `count`-page document that a choice names, in order.
 * `range` is what was typed for 'some', such as "2-5, 8". Throws a message
 * for the visitor when the range can't be read or names no page.
 */
export function choosePages(choice: PageChoice, range: string, count: number): number[] {
  if (choice === 'notFirst') {
    if (count < 2) throw new Error(t('onlyOnePage'));
    return Array.from({ length: count - 1 }, (_, i) => i + 1);
  }
  if (choice === 'some') {
    if (!range.trim()) throw new Error(t('typePages'));
    return parsePageRange(range, count);
  }
  return Array.from({ length: count }, (_, i) => i);
}

// ---- page numbers ----

/** "3", "3 / 10", "Page 3" or "Page 3 of 10". */
export type NumberFormat = 'plain' | 'withTotal' | 'page' | 'pageOf';

export interface PageNumberOpts {
  /** "top|bottom" + "-left|-center|-right", e.g. "bottom-center". */
  position: string;
  /** The number on the first numbered page. */
  start: number;
  size: number;
  format: NumberFormat;
  /** 0-based pages to number, in order; every page when left out. */
  pages?: number[];
}

/** The number as written on the page, in the page's language ("Página 3 de 10"). */
export function pageNumberText(format: NumberFormat, n: number, last: number): string {
  switch (format) {
    case 'withTotal': return `${n} / ${last}`;
    case 'page': return t('page', { page: n });
    case 'pageOf': return t('pageOf', { page: n, last });
    default: return String(n);
  }
}

/**
 * The page number of page `index` of `count`, or nothing if that page isn't
 * numbered. Numbered pages count up from `start` in order, and the total
 * shown is the last number used (starting at 5 on ten pages ends "14 / 14").
 */
export function numberLines(o: PageNumberOpts, index: number, count: number, width: number, height: number, measure: Measure): Placed[] {
  const k = o.pages ? o.pages.indexOf(index) : index;
  if (k < 0 || k >= count) return [];
  const numbered = o.pages ? o.pages.length : count;
  const first = Number.isFinite(o.start) ? Math.trunc(o.start) : 1;
  const size = o.size > 0 ? o.size : 11;
  return [lineAt(o.position, pageNumberText(o.format, first + k, first + numbered - 1), size, width, height, measure)];
}

// ---- headers and footers ----

/** The header, footer and Bates lines of page `index` of `count`. */
export function headerFooterLines(o: HeaderFooterOpts, index: number, count: number, width: number, height: number, measure: Measure): Placed[] {
  const size = o.size > 0 ? Math.min(o.size, 72) : 10;
  const first = Number.isFinite(o.start) ? Math.trunc(o.start) : 1;
  const last = first + count - 1;
  const out: Placed[] = [];
  for (const spot of STAMP_SPOTS) {
    const template = o.spots[spot]?.trim();
    if (template) out.push(lineAt(spot, fillTokens(template, first + index, last, o.date), size, width, height, measure));
  }
  if (o.bates) out.push(lineAt(o.bates.spot, batesNumber(o.bates, index), size, width, height, measure));
  return out;
}

// ---- watermarks ----

/** Along the page's rising or falling diagonal, level, or upright (reading upward). */
export type WatermarkDirection = 'rising' | 'falling' | 'level' | 'upright';
export type WatermarkColor = 'grey' | 'red' | 'blue' | 'black';

export const WATERMARK_RGB: Record<WatermarkColor, [number, number, number]> = {
  grey: [0.5, 0.5, 0.56],
  red: [0.78, 0.13, 0.13],
  blue: [0.13, 0.32, 0.75],
  black: [0, 0, 0],
};

export interface WatermarkOpts {
  text: string;
  /** Font size; 0 picks one that suits the page. */
  size: number;
  opacity: number;
  /** Which way the text runs; the rising diagonal when left out. */
  direction?: WatermarkDirection;
  /** Repeat the text across the whole page instead of once in the middle. */
  tiled?: boolean;
  color?: WatermarkColor;
  /** 0-based pages to mark; every page when left out. */
  pages?: number[];
}

/** The watermark offered to start with, and used when the box is empty. */
export const defaultWatermark = () => t('draft');
export const watermarkText = (o: WatermarkOpts) => (o.text || defaultWatermark()).slice(0, 80);
export const watermarkOpacity = (o: WatermarkOpts) => Math.min(0.9, Math.max(0.03, o.opacity || 0.18));
export const watermarkRgb = (o: WatermarkOpts) => WATERMARK_RGB[o.color ?? 'grey'] ?? WATERMARK_RGB.grey;

/** Most copies of a repeated watermark on one page, so tiny text can't make huge pages. */
export const MAX_TILES = 300;

/**
 * The watermark of page `index`: once, centred on the page as shown, or
 * repeated in staggered rows over the whole page. Without a size, the text
 * is made as large as fits (once) or a size that repeats well (tiled).
 */
export function watermarkLines(o: WatermarkOpts, index: number, width: number, height: number, measure: Measure): Placed[] {
  if (o.pages && !o.pages.includes(index)) return [];
  const text = watermarkText(o);
  const diagonal = (Math.atan2(height, width) * 180) / Math.PI;
  const dir = o.direction ?? 'rising';
  const angle = dir === 'level' ? 0 : dir === 'upright' ? 90 : dir === 'falling' ? -diagonal : diagonal;
  const radians = (angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const unit = measure(text, 1) || 1;
  // The longest line that crosses the page at this angle, leaving a margin.
  const reach = 0.8 * Math.min(
    Math.abs(cos) > 1e-6 ? width / Math.abs(cos) : Infinity,
    Math.abs(sin) > 1e-6 ? height / Math.abs(sin) : Infinity,
  );
  const short = Math.min(width, height);
  const size = o.size > 0
    ? o.size
    : o.tiled
      ? Math.min(Math.max(12, short * 0.05), (0.45 * reach) / unit)
      : Math.min(Math.max(28, short * 0.16), reach / unit);
  const tw = unit * size;
  const mid = size * 0.35; // about a third of the size above the baseline: the text's visual middle
  // The baseline start that puts the text's visual centre on (cx, cy).
  const at = (cx: number, cy: number): Placed => ({
    text, size, angle,
    x: cx - (tw / 2) * cos + mid * sin,
    y: cy + (tw / 2) * sin + mid * cos,
  });
  const cx = width / 2;
  const cy = height / 2;
  if (!o.tiled) return [at(cx, cy)];

  // Rows along the text's direction, each shifted half a step from the last.
  let along = tw + Math.max(size * 2, tw * 0.5);
  let across = size * 4;
  const diag = Math.hypot(width, height);
  const estimate = (diag / along + 1) * (diag / across + 1);
  if (estimate > MAX_TILES) {
    const k = Math.sqrt(estimate / MAX_TILES);
    along *= k;
    across *= k;
  }
  const ux = cos, uy = -sin; // along the baseline, as shown (y grows downward)
  const vx = -sin, vy = -cos; // towards the top of the letters
  const padX = Math.abs(ux) * tw / 2 + Math.abs(vx) * size;
  const padY = Math.abs(uy) * tw / 2 + Math.abs(vy) * size;
  const grid = (stepAlong: number, stepAcross: number): Placed[] => {
    const rows = Math.ceil(diag / (2 * stepAcross)) + 1;
    const cols = Math.ceil(diag / (2 * stepAlong)) + 1;
    const out: Placed[] = [];
    for (let i = -rows; i <= rows; i++) {
      const shift = (i & 1) * 0.5;
      for (let j = -cols; j <= cols; j++) {
        const px = cx + (j + shift) * stepAlong * ux + i * stepAcross * vx;
        const py = cy + (j + shift) * stepAlong * uy + i * stepAcross * vy;
        // Keep the copies that show at least partly on the page.
        if (px < -padX || px > width + padX || py < -padY || py > height + padY) continue;
        out.push(at(px, py));
      }
    }
    return out;
  };
  // Still too many: spread the grid out evenly rather than leave part of the page bare.
  let out = grid(along, across);
  for (let tries = 0; out.length > MAX_TILES && tries < 6; tries++) {
    const k = Math.sqrt(out.length / MAX_TILES) * 1.05;
    along *= k;
    across *= k;
    out = grid(along, across);
  }
  return out.slice(0, MAX_TILES);
}
