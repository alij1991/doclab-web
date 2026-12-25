// The writing in a photo of a signature, without the paper: on a page, the
// white box around it would cover the line it is signed on. The paper is
// found by its light, not by its colour, so shadows and lamplight go with it;
// what stays keeps the colour of its ink, so a blue pen stays blue and a red
// stamp red. Pure; unit-tested. The panel draws and saves the picture.
import { findPage, flatten, luma, pageSize, straighten, type Quad } from './scanClean';

export interface Ink { data: Uint8ClampedArray; width: number; height: number }

/** Blocks across the picture in which the paper's light is measured: wide enough for a thick marker's line. */
const BLOCKS = 16;
/** Grain up to this darkness, of 255, is what a photo in good light has. */
const GRAIN = 24;
/** The faintest pencil that counts as writing. */
const FAINT = 60;
/** Ink is at least this many times as dark as the paper's grain. In photos of other things, the darkest parts are 2 or 3 times as dark as the rest. */
const CLEAR = 4;
/** The most of the paper that writing covers. */
const MOST = 0.35;

/**
 * The signature on `rgba`, trimmed, on a transparent background. Null when the
 * picture doesn't look like writing on paper.
 */
export function inkOnly(rgba: Uint8ClampedArray, width: number, height: number): Ink | null {
  const { px, w, h } = sheetIn(rgba, width, height);
  const size = w * h;
  let even = evened(px, w, h, false);
  if (!even) return null;
  let { dark, hist } = darkness(even);
  if (levelBelow(hist, size * 0.8) > GRAIN) { // a grainy photo, taken in poor light
    even = evened(px, w, h, true)!;
    ({ dark, hist } = darkness(even));
  }

  // The ink's darkness: that of the darkest tenth of whatever is no paper. Lines printed on the paper are lighter.
  const grain = levelBelow(hist, size * 0.8);
  let marked = 0;
  for (let v = Math.max(GRAIN, Math.round(1.5 * grain)); v < 256; v++) marked += hist[v]!;
  const ink = levelBelow(hist, size - marked * 0.1);
  if (marked < 20 || ink < FAINT || ink < CLEAR * grain) return null;
  let written = 0;
  for (let v = Math.ceil(0.55 * ink); v < 256; v++) written += hist[v]!;
  if (written > size * MOST) return null;
  // Up to `none` it is paper. Where faint lines are printed on it, what isn't darker than they are counts only right beside ink.
  const lines = pastLines(hist, ink);
  const none = (lines ? 0.35 : 0.2) * ink;
  const full = 0.75 * ink; // from here on it is ink
  const sure = Math.max(none, lines);
  const nearInk = sure > none ? spread(dark, w, h, sure, 3) : null;
  if (nearInk) for (let i = 0; i < size; i++) if (!nearInk[i]) dark[i] = 0;

  const keep = strokes(dark, w, h, none, full);
  if (!keep) return null;
  const { x0, y0, x1, y1 } = keep;
  const out = { data: new Uint8ClampedArray((x1 - x0 + 1) * (y1 - y0 + 1) * 4), width: x1 - x0 + 1, height: y1 - y0 + 1 };
  for (let y = y0, o = 0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++, o += 4) {
      const i = y * w + x;
      if (!keep.mask[i]) continue;
      // Along an edge the paper shines through: what is left without it is the ink's own colour.
      const share = Math.min(1, dark[i]! / full);
      for (let c = 0; c < 3; c++) out.data[o + c] = 255 - (255 - even[c]![i]!) / share;
      out.data[o + 3] = 255 * Math.min(1, (dark[i]! - none) / (full - none));
    }
  }
  return out;
}

/**
 * The darkness past which nothing is a printed line, or 0 on plain paper. The
 * edges of a stroke come in every darkness up to the ink's, much alike in
 * number; printed lines stand out, many pixels of one darkness.
 */
function pastLines(hist: Uint32Array, ink: number): number {
  const around = (v: number) => {
    let n = 0;
    for (let d = -3; d <= 3; d++) n += hist[Math.min(255, Math.max(0, v + d))]!;
    return n;
  };
  const from = Math.round(0.35 * ink);
  let low = from; // the darkness that the fewest pixels have, of those between lines and ink
  for (let v = from; v <= 0.75 * ink; v++) if (around(v) <= around(low)) low = v;
  const few = around(low);
  let most = 0;
  for (let v = Math.round(0.2 * ink); v < low; v++) most = Math.max(most, around(v));
  if (most <= 3 * few) return 0;
  while (low > from && around(low - 1) <= 2 * few) low--;
  return low;
}

/** 1 for every pixel within `reach` pixels, across and down, of one darker than `sure`. */
function spread(dark: Uint8Array, w: number, h: number, sure: number, reach: number): Uint8Array {
  const across = new Uint8Array(dark.length);
  const out = new Uint8Array(dark.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0, last = -Infinity; x < w + reach; x++) {
      if (x < w && dark[y * w + x]! > sure) last = x;
      if (x >= reach && x - last <= 2 * reach) across[y * w + x - reach] = 1;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0, last = -Infinity; y < h + reach; y++) {
      if (y < h && across[y * w + x]) last = y;
      if (y >= reach && y - last <= 2 * reach) out[(y - reach) * w + x] = 1;
    }
  }
  return out;
}

/** The sheet of paper in the photo, seen from straight above and without its edges, or the whole photo if paper fills it. */
function sheetIn(rgba: Uint8ClampedArray, w: number, h: number): { px: Uint8ClampedArray; w: number; h: number } {
  const whole = { px: rgba, w, h };
  const grey = luma(rgba, w, h);
  const paper = findPage(grey, w, h);
  if (!paper) return whole;
  const mid = { x: 0, y: 0 };
  for (const p of paper) { mid.x += p.x / 4; mid.y += p.y / 4; }
  const inner = paper.map((p) => ({ x: mid.x + (p.x - mid.x) * 0.95, y: mid.y + (p.y - mid.y) * 0.95 })) as Quad;
  const size = pageSize(paper, Math.max(w, h), { x: w / 2, y: h / 2 });
  const px = straighten(rgba, w, h, inner, size);
  // Paper lies on something darker. As light around it as inside, it is a frame on the paper, such as a stamp's.
  const light = (levels: Uint8Array) => {
    const hist = new Uint32Array(256);
    for (const v of levels) hist[v]!++;
    return { hist, n: levels.length };
  };
  const [all, sheet] = [light(grey), light(luma(px, size.w, size.h))];
  const around = all.hist.map((n, v) => Math.max(0, n - (sheet.hist[v]! * area(inner)) / sheet.n));
  const paperLight = levelBelow(sheet.hist, sheet.n * 0.5);
  return levelBelow(around, 0.5 * around.reduce((a, b) => a + b, 0)) < 0.8 * paperLight ? { px, w: size.w, h: size.h } : whole;
}

/** The area of a four-cornered shape. */
function area(q: Quad): number {
  let twice = 0;
  for (let k = 0; k < 4; k++) twice += q[k]!.x * q[(k + 1) % 4]!.y - q[(k + 1) % 4]!.x * q[k]!.y;
  return Math.abs(twice) / 2;
}

/** The three colours with the light taken out, so that the paper is white: one light for all of it where the rim is lit evenly, as in a scan or a drawing, or else measured all over. Null when the rim has a strong colour, which paper has not. */
function evened(px: Uint8ClampedArray, w: number, h: number, soft: boolean): Uint8Array[] | null {
  const [aw, ah] = [Math.max(1, Math.round(w / 6)), Math.max(1, Math.round(h / 6))];
  const places = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]].map(([x, y]) => [Math.round(x! * (w - aw)), Math.round(y! * (h - ah))] as const);
  const colours = [0, 1, 2].map((c) => {
    const ch = new Uint8Array(w * h);
    for (let i = 0; i < ch.length; i++) ch[i] = px[i * 4 + c]!;
    const rim = places.map(([x0, y0]) => {
      const hist = new Uint32Array(256);
      for (let y = y0; y < y0 + ah; y++) for (let x = x0; x < x0 + aw; x++) hist[ch[y * w + x]!]!++;
      return levelBelow(hist, aw * ah * 0.6);
    }).sort((a, b) => a - b);
    return { ch, rim };
  });
  const typical = colours.map(({ rim }) => rim[4]!);
  if (Math.min(...typical) < 0.2 * Math.max(...typical)) return null;
  const same = colours.every(({ rim }) => rim[0]! >= 0.94 * rim[7]!);
  return colours.map(({ ch, rim }) => {
    const from = soft ? softened(ch, w, h) : ch;
    return same ? from.map((v) => Math.min(255, (v * 255) / Math.max(1, rim[0]!))) : flatten(from, w, h, null, BLOCKS);
  });
}

/** How much darker than the paper each pixel is, in the colour where it shows most: blue ink is hardly darker in blue. */
function darkness(even: Uint8Array[]): { dark: Uint8Array; hist: Uint32Array } {
  const [r, g, b] = even as [Uint8Array, Uint8Array, Uint8Array];
  const dark = new Uint8Array(r.length);
  const hist = new Uint32Array(256);
  for (let i = 0; i < dark.length; i++) hist[(dark[i] = 255 - Math.min(r[i]!, g[i]!, b[i]!))]!++;
  return { dark, hist };
}

/** Each pixel averaged with the eight around it. */
function softened(ch: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(ch.length);
  for (let y = 0, i = 0; y < h; y++) {
    const [up, down] = [y > 0 ? -w : 0, y < h - 1 ? w : 0];
    for (let x = 0; x < w; x++, i++) {
      const [l, r] = [x > 0 ? -1 : 0, x < w - 1 ? 1 : 0];
      out[i] = (ch[i + up + l]! + ch[i + up]! + ch[i + up + r]! + ch[i + l]! + ch[i]! + ch[i + r]! + ch[i + down + l]! + ch[i + down]! + ch[i + down + r]!) / 9;
    }
  }
  return out;
}

/** The value that `count` pixels are at or below. */
function levelBelow(hist: Uint32Array, count: number): number {
  let seen = 0;
  for (let v = 0; v < 256; v++) { seen += hist[v]!; if (seen >= count) return v; }
  return 255;
}

/** One connected mark: its size, its box, how thick its line is, and how many of its pixels are as dark as ink. */
interface Mark { cells: number; x0: number; y0: number; x1: number; y1: number; thick: number; inked: number }

/**
 * Which pixels belong to the writing: every mark but dust, smudges, and what
 * reaches in from the edge of the photo, such as the table or a finger.
 */
function strokes(dark: Uint8Array, w: number, h: number, none: number, full: number): { mask: Uint8Array; x0: number; y0: number; x1: number; y1: number } | null {
  const part = new Int32Array(w * h).fill(-1);
  const queue = new Int32Array(w * h);
  const marks: Mark[] = [];
  for (let from = 0; from < dark.length; from++) {
    if (dark[from]! <= none || part[from] !== -1) continue;
    const n = marks.length;
    const m: Mark = { cells: 0, x0: w, y0: h, x1: 0, y1: 0, thick: 0, inked: 0 };
    let edge = 0;
    let end = 0;
    queue[end++] = from;
    part[from] = n;
    for (let k = 0; k < end; k++) {
      const i = queue[k]!;
      const x = i % w;
      const y = (i - x) / w;
      m.x0 = Math.min(m.x0, x); m.x1 = Math.max(m.x1, x);
      m.y0 = Math.min(m.y0, y); m.y1 = Math.max(m.y1, y);
      if (dark[i]! >= full) m.inked++;
      let open = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((!dx && !dy) || x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h) continue;
          const o = i + dy * w + dx;
          if (dark[o]! <= none) { if (!dx || !dy) open = 1; continue; }
          if (part[o] === -1) { part[o] = n; queue[end++] = o; }
        }
      }
      edge += open;
    }
    m.cells = end;
    m.thick = (2 * end) / Math.max(1, edge);
    marks.push(m);
  }
  const atEdge = (m: Mark) => m.x0 === 0 || m.y0 === 0 || m.x1 === w - 1 || m.y1 === h - 1;
  const isInk = (m: Mark) => m.inked > 0.05 * m.cells;
  const inked = marks.filter(isInk);
  const inside = inked.filter((m) => !atEdge(m));
  const largest = (list: Mark[]) => list.reduce<Mark | null>((a, b) => (a && a.cells >= b.cells ? a : b), null);
  const main = largest(inside) ?? largest(inked);
  if (!main) return null;
  const rim = 0.03 * Math.max(w, h);
  const pen = Math.min(0.02 * Math.max(w, h), ...inked.filter((m) => m.cells >= 0.1 * main.cells).map((m) => m.thick)); // the thinnest, where there is a stamp too
  const good = marks.map((m) => {
    if (!isInk(m) || m.cells < Math.max(6, (pen * pen) / 12)) return false; // a smudge, or dust
    if (m === main || !atEdge(m)) return true;
    const along = m.x1 < rim || m.y1 < rim || m.x0 > w - rim || m.y0 > h - rim; // a sliver of what the paper lies on
    return !along && m.thick < 3 * main.thick;
  });
  // The dot of an i is close to its letter, or one of a few. Many dots that stand alone are where the lines of squared paper cross.
  const dot = marks.map((m, n) => good[n] && (m.cells < (pen * pen) / 2 || Math.max(m.x1 - m.x0, m.y1 - m.y0) < 0.0075 * Math.max(w, h)));
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) if (part[i]! >= 0 && good[part[i]!] && !dot[part[i]!]) mask[i] = 1;
  const close = spread(mask, w, h, 0, Math.round(0.012 * Math.max(w, h)));
  const near = new Uint8Array(marks.length);
  for (let i = 0; i < mask.length; i++) if (part[i]! >= 0 && close[i]) near[part[i]!] = 1;
  const alone = marks.map((_, n) => n).filter((n) => dot[n] && !near[n]);
  if (alone.length > 8) for (const n of alone) good[n] = false;
  const box = { x0: w, y0: h, x1: -1, y1: -1 };
  marks.forEach((m, n) => {
    if (!good[n]) return;
    box.x0 = Math.min(box.x0, m.x0); box.x1 = Math.max(box.x1, m.x1);
    box.y0 = Math.min(box.y0, m.y0); box.y1 = Math.max(box.y1, m.y1);
  });
  if (box.x1 < box.x0) return null;
  for (let i = 0; i < mask.length; i++) if (part[i]! >= 0 && good[part[i]!]) mask[i] = 1;
  return { mask, ...box };
}
