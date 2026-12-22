// Scan clean-up for photos of paper: find the page in the photo, straighten
// it (a four-corner perspective correction), and even out the light so the
// paper is white and the writing dark, in colour, grey, or black and white.
// Hand-written on plain pixel arrays (OpenCV.js and its kin need
// 'unsafe-eval', which the site's CSP forbids). Pure; unit-tested.
import { engineText } from './engineText';

/** A point in the picture, in pixels from its top-left corner. */
export interface Point { x: number; y: number }
/** The page's corners: top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Point, Point, Point, Point];
export type ScanMode = 'colour' | 'grey' | 'bw';

// ---------- Finding the page ----------

/** Rec. 601 luma of RGBA pixels. */
export function luma(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let i = 0, o = 0; o < out.length; i += 4, o++) out[o] = (rgba[i]! * 77 + rgba[i + 1]! * 150 + rgba[i + 2]! * 29) >> 8;
  return out;
}

/** Shrink a grey picture by an integer factor, averaging each block. */
function shrink(grey: Uint8Array, w: number, h: number, f: number) {
  const sw = Math.max(1, Math.floor(w / f));
  const sh = Math.max(1, Math.floor(h / f));
  const out = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      let sum = 0;
      for (let dy = 0; dy < f; dy++) {
        const row = (y * f + dy) * w + x * f;
        for (let dx = 0; dx < f; dx++) sum += grey[row + dx]!;
      }
      out[y * sw + x] = sum / (f * f);
    }
  }
  return { grey: out, w: sw, h: sh };
}

/** Otsu's threshold: the grey level that best splits the picture into two groups. */
export function otsu(grey: Uint8Array): number {
  const hist = new Float64Array(256);
  for (const v of grey) hist[v]!++;
  let total = 0;
  for (let i = 0; i < 256; i++) total += i * hist[i]!;
  let wB = 0;
  let sumB = 0;
  let best = 0;
  let at = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]!;
    if (!wB) continue;
    const wF = grey.length - wB;
    if (!wF) break;
    sumB += t * hist[t]!;
    const between = wB * wF * (sumB / wB - (total - sumB) / wF) ** 2;
    if (between > best) { best = between; at = t; }
  }
  return at;
}

/** Convex hull of points (Andrew's monotone chain), counter-clockwise in picture coordinates. */
function hull(points: Point[]): Point[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Point[] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower.at(-2)!, lower.at(-1)!, q) <= 0) lower.pop(); lower.push(q); }
  const upper: Point[] = [];
  for (const q of p.reverse()) { while (upper.length >= 2 && cross(upper.at(-2)!, upper.at(-1)!, q) <= 0) upper.pop(); upper.push(q); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

const area = (q: Point[]) => {
  let s = 0;
  for (let i = 0; i < q.length; i++) { const a = q[i]!; const b = q[(i + 1) % q.length]!; s += a.x * b.y - b.x * a.y; }
  return Math.abs(s) / 2;
};

/** The four corners in reading order: top-left, top-right, bottom-right, bottom-left. */
export function orderCorners(pts: Point[]): Quad {
  const by = (f: (p: Point) => number, max: boolean) => pts.reduce((a, b) => ((max ? f(b) > f(a) : f(b) < f(a)) ? b : a));
  return [by((p) => p.x + p.y, false), by((p) => p.x - p.y, true), by((p) => p.x + p.y, true), by((p) => p.x - p.y, false)];
}

/**
 * Where the page is in a photo, or null when it can't be told apart from what
 * it lies on (or already fills the photo). The page is taken to be the
 * largest bright region; its corners are the quadrilateral of largest area
 * that fits its outline.
 */
export function findPage(grey: Uint8Array, w: number, h: number): Quad | null {
  const f = Math.max(1, Math.round(Math.max(w, h) / 360));
  const s = shrink(grey, w, h, f);
  const t = otsu(s.grey);
  const n = s.w * s.h;
  // Largest 4-connected bright region.
  const label = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  let bestSize = 0;
  let bestLabel = -1;
  let next = 0;
  for (let start = 0; start < n; start++) {
    if (label[start] !== -1 || s.grey[start]! <= t) continue;
    let top = 0;
    let size = 0;
    stack[top++] = start;
    label[start] = next;
    while (top) {
      const i = stack[--top]!;
      size++;
      const x = i % s.w;
      const y = (i - x) / s.w;
      const visit = (j: number) => { if (label[j] === -1 && s.grey[j]! > t) { label[j] = next; stack[top++] = j; } };
      if (x > 0) visit(i - 1);
      if (x < s.w - 1) visit(i + 1);
      if (y > 0) visit(i - s.w);
      if (y < s.h - 1) visit(i + s.w);
    }
    if (size > bestSize) { bestSize = size; bestLabel = next; }
    next++;
  }
  if (bestLabel < 0 || bestSize < n * 0.12) return null; // no clear page
  // Its outline: region pixels with a neighbour outside it.
  const edge: Point[] = [];
  for (let y = 0; y < s.h; y++) {
    for (let x = 0; x < s.w; x++) {
      const i = y * s.w + x;
      if (label[i] !== bestLabel) continue;
      const out = x === 0 || y === 0 || x === s.w - 1 || y === s.h - 1 || label[i - 1] !== bestLabel || label[i + 1] !== bestLabel || label[i - s.w] !== bestLabel || label[i + s.w] !== bestLabel;
      if (out) edge.push({ x: x + 0.5, y: y + 0.5 });
    }
  }
  let ring = hull(edge);
  if (ring.length < 4) return null;
  // Keep the search quick: at most 48 outline points, evenly spread.
  if (ring.length > 48) ring = Array.from({ length: 48 }, (_, k) => ring[Math.floor((k * ring.length) / 48)]!);
  let best: Point[] | null = null;
  let bestArea = 0;
  const m = ring.length;
  for (let a = 0; a < m; a++) {
    for (let c = a + 2; c < m; c++) {
      // For the diagonal a–c, the farthest point on each side makes the largest quadrilateral.
      let b = -1;
      let d = -1;
      let db = -1;
      let dd = -1;
      const A = ring[a]!;
      const C = ring[c]!;
      for (let k = a + 1; k < c; k++) { const v = Math.abs((C.x - A.x) * (ring[k]!.y - A.y) - (C.y - A.y) * (ring[k]!.x - A.x)); if (v > db) { db = v; b = k; } }
      for (let k = c + 1; k < m + a; k++) { const p = ring[k % m]!; const v = Math.abs((C.x - A.x) * (p.y - A.y) - (C.y - A.y) * (p.x - A.x)); if (v > dd) { dd = v; d = k % m; } }
      if (b < 0 || d < 0) continue;
      const q = [A, ring[b]!, C, ring[d]!];
      const ar = area(q);
      if (ar > bestArea) { bestArea = ar; best = q; }
    }
  }
  if (!best) return null;
  if (bestArea > s.w * s.h * 0.95) return null; // the page already fills the photo
  return orderCorners(best.map((p) => ({ x: p.x * f, y: p.y * f })));
}

// ---------- Straightening ----------

/** 3×3 homography mapping `from` onto `to`, as [h0..h7] with h8 = 1. */
export function homography(from: Quad, to: Quad): number[] {
  // Solve the 8×8 linear system by Gaussian elimination with partial pivoting.
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i]!;
    const { x: u, y: v } = to[i]!;
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let col = 0; col < 8; col++) {
    let piv = col;
    for (let r = col + 1; r < 8; r++) if (Math.abs(A[r]![col]!) > Math.abs(A[piv]![col]!)) piv = r;
    [A[col], A[piv]] = [A[piv]!, A[col]!];
    const p = A[col]![col]!;
    if (Math.abs(p) < 1e-12) throw new Error(engineText('badCorners'));
    for (let r = 0; r < 8; r++) {
      if (r === col) continue;
      const k = A[r]![col]! / p;
      if (k) for (let c = col; c < 9; c++) A[r]![c]! -= k * A[col]![c]!;
    }
  }
  return A.map((row, i) => row[8]! / row[i]!);
}

export function project(H: number[], x: number, y: number): Point {
  const w = H[6]! * x + H[7]! * y + 1;
  return { x: (H[0]! * x + H[1]! * y + H[2]!) / w, y: (H[3]! * x + H[4]! * y + H[5]!) / w };
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * The page's real width-to-height ratio, worked out from where its corners
 * are in a photo taken with the lens centred on (cx, cy): the method of
 * Zhang and He, "Whiteboard scanning and image enhancement" (2004). Edge
 * lengths alone can't give it, because the far end of a page looks shorter.
 * Null when the photo shows no usable perspective.
 */
export function aspectRatio(q: Quad, cx: number, cy: number): number | null {
  const [m1, m2, m4, m3] = q.map((p) => [p.x, p.y, 1] as const); // m1 top-left, m2 top-right, m3 bottom-left, m4 bottom-right
  const cross = (a: readonly number[], b: readonly number[]) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
  const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  const k2 = dot(cross(m1, m4), m3) / dot(cross(m2, m4), m3);
  const k3 = dot(cross(m1, m4), m2) / dot(cross(m3, m4), m2);
  const n2 = m2.map((v, i) => k2 * v - m1[i]!);
  const n3 = m3.map((v, i) => k3 * v - m1[i]!);
  const [n21, n22, n23] = n2 as [number, number, number];
  const [n31, n32, n33] = n3 as [number, number, number];
  if (Math.abs(n23 * n33) < 1e-12) return null; // seen straight on: edge lengths are right
  const f2 = -((n21 * n31 - (n21 * n33 + n23 * n31) * cx + n23 * n33 * cx * cx) + (n22 * n32 - (n22 * n33 + n23 * n32) * cy + n23 * n33 * cy * cy)) / (n23 * n33);
  if (!(f2 > 0)) return null;
  const f = Math.sqrt(f2);
  const unproject = (n: number[]) => [(n[0]! - cx * n[2]!) / f, (n[1]! - cy * n[2]!) / f, n[2]!];
  const a = unproject(n2);
  const b = unproject(n3);
  const r = Math.sqrt(dot(a, a) / dot(b, b));
  return Number.isFinite(r) && r > 0.1 && r < 10 ? r : null;
}

/**
 * The straightened page's size in pixels, at most `maxSide`: as much detail
 * as its edges show, in the page's real proportions when the photo's centre
 * (`centre`) lets them be worked out.
 */
export function pageSize(q: Quad, maxSide = 3300, centre?: Point): { w: number; h: number } {
  const ew = Math.max(dist(q[0], q[1]), dist(q[3], q[2]));
  const eh = Math.max(dist(q[0], q[3]), dist(q[1], q[2]));
  const ratio = (centre && aspectRatio(q, centre.x, centre.y)) || ew / eh;
  let w = Math.max(ew, eh * ratio);
  let h = w / ratio;
  const k = Math.min(1, maxSide / Math.max(w, h));
  w = Math.max(1, Math.round(w * k));
  h = Math.max(1, Math.round(h * k));
  return { w, h };
}

/** Cut the page out of the photo and straighten it: each output pixel is read back from the photo, blending its four neighbours. */
export function straighten(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, q: Quad, out: { w: number; h: number }): Uint8ClampedArray {
  const H = homography([{ x: 0, y: 0 }, { x: out.w, y: 0 }, { x: out.w, y: out.h }, { x: 0, y: out.h }], q);
  const dst = new Uint8ClampedArray(out.w * out.h * 4);
  for (let y = 0; y < out.h; y++) {
    for (let x = 0; x < out.w; x++) {
      const p = project(H, x + 0.5, y + 0.5);
      const fx = Math.min(Math.max(p.x - 0.5, 0), w - 1.001);
      const fy = Math.min(Math.max(p.y - 0.5, 0), h - 1.001);
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const ax = fx - x0;
      const ay = fy - y0;
      const i00 = (y0 * w + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + w * 4;
      const i11 = i01 + 4;
      const o = (y * out.w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const top = rgba[i00 + c]! * (1 - ax) + rgba[i10 + c]! * ax;
        const bottom = rgba[i01 + c]! * (1 - ax) + rgba[i11 + c]! * ax;
        dst[o + c] = top * (1 - ay) + bottom * ay;
      }
      dst[o + 3] = 255;
    }
  }
  return dst;
}

// ---------- Evening out the light ----------

/**
 * The paper's brightness behind every pixel of one channel: in blocks of
 * about 1/40 of the page, the level 90% of pixels are darker than, smoothed
 * and spread back over the page. Writing is too thin to count.
 */
function paperLevel(ch: Uint8Array, w: number, h: number): (x: number, y: number) => number {
  const bs = Math.max(8, Math.round(Math.max(w, h) / 40));
  const gw = Math.ceil(w / bs);
  const gh = Math.ceil(h / bs);
  const grid = new Float32Array(gw * gh);
  const hist = new Uint32Array(256);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      hist.fill(0);
      let count = 0;
      for (let y = gy * bs; y < Math.min(h, (gy + 1) * bs); y++) {
        for (let x = gx * bs; x < Math.min(w, (gx + 1) * bs); x++) { hist[ch[y * w + x]!]!++; count++; }
      }
      let seen = 0;
      let v = 255;
      for (let i = 0; i < 256; i++) { seen += hist[i]!; if (seen >= count * 0.9) { v = i; break; } }
      grid[gy * gw + gx] = Math.max(v, 32);
    }
  }
  // Smooth the grid (3×3), so block edges don't show.
  const smooth = new Float32Array(grid.length);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      let s = 0;
      let k = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = gy + dy;
        const xx = gx + dx;
        if (yy >= 0 && yy < gh && xx >= 0 && xx < gw) { s += grid[yy * gw + xx]!; k++; }
      }
      smooth[gy * gw + gx] = s / k;
    }
  }
  return (x, y) => {
    const fx = Math.min(Math.max(x / bs - 0.5, 0), gw - 1);
    const fy = Math.min(Math.max(y / bs - 0.5, 0), gh - 1);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(x0 + 1, gw - 1);
    const y1 = Math.min(y0 + 1, gh - 1);
    const ax = fx - x0;
    const ay = fy - y0;
    const top = smooth[y0 * gw + x0]! * (1 - ax) + smooth[y0 * gw + x1]! * ax;
    const bottom = smooth[y1 * gw + x0]! * (1 - ax) + smooth[y1 * gw + x1]! * ax;
    return top * (1 - ay) + bottom * ay;
  };
}

/** Divide each channel by the paper behind it: shadows and colour casts go, the paper turns white. */
function flatten(ch: Uint8Array, w: number, h: number): Uint8Array {
  const paper = paperLevel(ch, w, h);
  const out = new Uint8Array(ch.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      out[i] = Math.min(255, Math.round((ch[i]! * 255) / paper(x, y)));
    }
  }
  return out;
}

/** The page cleaned in the given mode: RGBA for colour and grey; for black and white, one byte per pixel, 0 or 255. */
export function cleanPage(rgba: Uint8ClampedArray, w: number, h: number, mode: ScanMode): { rgba?: Uint8ClampedArray; bw?: Uint8Array } {
  if (mode === 'colour') {
    const chans = [0, 1, 2].map((c) => {
      const ch = new Uint8Array(w * h);
      for (let i = 0; i < ch.length; i++) ch[i] = rgba[i * 4 + c]!;
      return flatten(ch, w, h);
    });
    const out = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      // A little extra contrast in the mid-tones, so faint writing reads better.
      for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(255 * Math.pow(chans[c]![i]! / 255, 1.3));
      out[i * 4 + 3] = 255;
    }
    return { rgba: out };
  }
  const grey = flatten(luma(rgba, w, h), w, h);
  if (mode === 'grey') {
    const out = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < grey.length; i++) {
      const v = Math.round(255 * Math.pow(grey[i]! / 255, 1.4));
      out[i * 4] = v; out[i * 4 + 1] = v; out[i * 4 + 2] = v; out[i * 4 + 3] = 255;
    }
    return { rgba: out };
  }
  // Paper is now near 255; ink is whatever is clearly darker than it.
  const t = Math.min(200, Math.max(120, otsu(grey)));
  const bw = new Uint8Array(grey.length);
  for (let i = 0; i < grey.length; i++) bw[i] = grey[i]! < t ? 0 : 255;
  return { bw };
}

/** One bit per pixel, rows padded to whole bytes, 1 for white (a PDF DeviceGray 1-bit image). */
export function packBits(bw: Uint8Array, w: number, h: number): Uint8Array {
  const stride = Math.ceil(w / 8);
  const out = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) if (bw[y * w + x]! >= 128) out[y * stride + (x >> 3)]! |= 0x80 >> (x & 7);
  }
  return out;
}
