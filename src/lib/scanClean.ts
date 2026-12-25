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

/** A picture made small enough to search quickly. */
interface Small { grey: Uint8Array; w: number; h: number }

/** Shrink a grey picture by an integer factor, averaging each block. */
function shrink(grey: Uint8Array, w: number, h: number, f: number): Small {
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

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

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

/** The four corners of the largest region brighter than `t`: the quadrilateral of largest area that fits its outline. Null when no region is large enough. */
function brightRegion(s: Small, t: number): Quad | null {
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
  return best && orderCorners(best);
}

// A lamp on one side, or the shadow of a hand, makes part of the page as dark
// as the table elsewhere, so brightness alone would leave that part out. The
// page's edge still shows there: whatever the light, the paper is brighter
// than the table right next to it. So the page is also looked for as four
// straight edges, each getting brighter towards the page.

/** A straight edge: it gets brighter in direction `a`, and lies `r` from the picture's top-left corner in that direction. */
interface Edge { a: number; r: number }
/** Directions told apart in the search for edges, 2 degrees from one to the next. */
const TURNS = 180;
/** The smallest step in brightness that counts as an edge: about 13% within 4 pixels. */
const STEP = 0.12;
/** The step beyond which an edge is as clear as it gets: about three times as bright. */
const MOST = 1.2;
/** What a side along the photo's border counts for: the page may well go on there, but nothing shows it. */
const AT_BORDER = 0.08;
/** Points looked at along each side. */
const POINTS = 24;
/** A side is as clear as the step that all but this share of its points reach: a thumb or a pen may lie across the rest. */
const COVERED = 0.3;

/** The logarithm of brightness, a little smoothed: the same step then means the same contrast in light and in shadow. */
function lightLevels({ grey, w, h }: Small): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let k = 0;
      for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) { sum += grey[j * w + i]!; k++; }
      out[y * w + x] = Math.log(sum / k + 8);
    }
  }
  return out;
}

/** The clearest straight edges that could be the page's left, top, right and bottom side: up to six for each (a Hough transform). */
function sideEdges(light: Float32Array, w: number, h: number): Edge[][] {
  const reach = Math.ceil(Math.hypot(w, h));
  const votes = new Float32Array(TURNS * (reach + 1)); // by direction and distance, 2 pixels a step from -reach
  const angle = (k: number) => (k * 2 * Math.PI) / TURNS;
  const cos = Float64Array.from({ length: TURNS }, (_, k) => Math.cos(angle(k)));
  const sin = Float64Array.from({ length: TURNS }, (_, k) => Math.sin(angle(k)));
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      const gx = light[i + 2]! - light[i - 2]!;
      const gy = light[i + 2 * w]! - light[i - 2 * w]!;
      const step = Math.hypot(gx, gy);
      if (step < STEP) continue;
      const at = Math.round((Math.atan2(gy, gx) / (2 * Math.PI)) * TURNS) + TURNS;
      for (let k = at - 3; k <= at + 3; k++) {
        const d = k % TURNS;
        votes[d * (reach + 1) + Math.round((x * cos[d]! + y * sin[d]! + reach) / 2)]! += Math.min(step, 0.7);
      }
    }
  }
  return [0, 1, 2, 3].map((side) => {
    const found: Edge[] = [];
    while (found.length < 6) {
      let most = 0.1 * Math.min(w, h) * STEP;
      let best: [number, number] | null = null;
      for (let k = side * (TURNS / 4) - 22; k <= side * (TURNS / 4) + 22; k++) {
        const d = (k + TURNS) % TURNS;
        for (let r = 0; r <= reach; r++) { const v = votes[d * (reach + 1) + r]!; if (v > most) { most = v; best = [k, r]; } }
      }
      if (!best) break;
      const [k0, r0] = best;
      found.push({ a: angle(k0), r: r0 * 2 - reach });
      for (let k = k0 - 4; k <= k0 + 4; k++) for (let r = Math.max(0, r0 - 4); r <= Math.min(reach, r0 + 4); r++) votes[((k + TURNS) % TURNS) * (reach + 1) + r] = 0; // the same edge again
    }
    return found;
  });
}

/** Where two edges cross, or null when they are nearly parallel. */
function crossing(p: Edge, q: Edge): Point | null {
  const det = Math.cos(p.a) * Math.sin(q.a) - Math.cos(q.a) * Math.sin(p.a);
  if (Math.abs(det) < 0.5) return null;
  return { x: (p.r * Math.sin(q.a) - q.r * Math.sin(p.a)) / det, y: (q.r * Math.cos(p.a) - p.r * Math.cos(q.a)) / det };
}

/** Calls `at` for points along a side of a quadrilateral, with the direction into it and how far along the side they are (0 to 1). */
function along(q: Quad, side: number, at: (x: number, y: number, nx: number, ny: number, t: number) => void): void {
  const A = q[side]!;
  const B = q[(side + 1) % 4]!;
  const L = dist(A, B) || 1;
  for (let k = 0; k < POINTS; k++) {
    const t = 0.06 + (0.88 * k) / (POINTS - 1);
    at(A.x + (B.x - A.x) * t, A.y + (B.y - A.y) * t, -(B.y - A.y) / L, (B.x - A.x) / L, t);
  }
}

/** Reads a light level at a point; undefined outside the photo. */
const levels = (light: Float32Array, w: number, h: number) => (x: number, y: number): number | undefined => (x < 0 || y < 0 || x >= w || y >= h ? undefined : light[Math.floor(y) * w + Math.floor(x)]);

/**
 * How sure it is that a quadrilateral is a page: how much brighter the photo
 * is just inside it than just outside, above all on the side where that is
 * least. Outside, the brightest of three distances counts: the table stays
 * dark, but beside a line of text the paper comes back at once. 0 as soon as
 * it can't be more than `beat`.
 */
function edgeScore(light: Float32Array, w: number, h: number, q: Quad, size: number, beat: number): number {
  const level = levels(light, w, h);
  let least = Infinity;
  let sum = 0;
  for (let side = 0; side < 4; side++) {
    const steps: number[] = [];
    along(q, side, (x, y, nx, ny) => {
      const inside = level(x + 3 * nx, y + 3 * ny);
      const outside = [3, 6, 9].map((d) => level(x - d * nx, y - d * ny)).filter((v) => v !== undefined);
      steps.push(inside === undefined || !outside.length ? AT_BORDER : Math.min(MOST, inside - Math.max(...outside)));
    });
    const own = steps.sort((m, n) => m - n)[Math.floor(COVERED * POINTS)]!;
    least = Math.min(least, own);
    sum += own;
    if ((least + 0.1 * (sum + (3 - side) * MOST)) * size <= beat) return 0;
  }
  return (least + 0.1 * sum) * size;
}

/** The quadrilateral with each side moved to where the photo changes most, within a few pixels. A side along the photo's border stays. */
function settle(light: Float32Array, w: number, h: number, q: Quad): Quad {
  const level = levels(light, w, h);
  const edges = [0, 1, 2, 3].map((side): Edge => {
    const seen: { t: number; d: number; step: number }[] = [];
    along(q, side, (x, y, nx, ny, t) => {
      if (level(x - nx, y - ny) === undefined) return;
      let best = { t, d: 0, step: 0 };
      for (let d = -5; d <= 5; d++) {
        const step = (level(x + (d + 2) * nx, y + (d + 2) * ny) ?? NaN) - (level(x + (d - 2) * nx, y + (d - 2) * ny) ?? NaN);
        if (step > best.step) best = { t, d, step };
      }
      if (best.step > STEP) seen.push(best);
    });
    // A straight line through them, twice: the second time without the points that lie off it. Too few, and the side stays.
    let [m, c] = [0, 0];
    for (let round = 0; round < 2 && seen.length >= POINTS / 3; round++) {
      const near = round ? seen.filter((p) => Math.abs(p.d - (m * p.t + c)) <= 1.5) : seen;
      if (near.length < 6) break;
      const mt = near.reduce((a, p) => a + p.t, 0) / near.length;
      const md = near.reduce((a, p) => a + p.d, 0) / near.length;
      const tt = near.reduce((a, p) => a + (p.t - mt) ** 2, 0);
      m = near.reduce((a, p) => a + (p.t - mt) * (p.d - md), 0) / tt;
      c = md - m * mt;
    }
    const A = q[side]!;
    const B = q[(side + 1) % 4]!;
    const L = dist(A, B) || 1;
    const [nx, ny] = [-(B.y - A.y) / L, (B.x - A.x) / L];
    const [P, Q] = [{ x: A.x + c * nx, y: A.y + c * ny }, { x: B.x + (m + c) * nx, y: B.y + (m + c) * ny }];
    const a = Math.atan2(Q.x - P.x, -(Q.y - P.y));
    return { a, r: P.x * Math.cos(a) + P.y * Math.sin(a) };
  });
  return q.map((p, i) => crossing(edges[(i + 3) % 4]!, edges[i]!) ?? p) as Quad;
}

/**
 * Where the page is in a photo, or null when it can't be told apart from what
 * it lies on (or already fills the photo). Two searches suggest places for
 * it, the largest bright region and every four straight edges that could be
 * its sides, the photo's own border included, since a page may be partly
 * outside. The one with the clearest edge all the way round is taken.
 */
export function findPage(grey: Uint8Array, w: number, h: number): Quad | null {
  const f = Math.max(1, Math.round(Math.max(w, h) / 360));
  const s = shrink(grey, w, h, f);
  const light = lightLevels(s);
  const places: Quad[] = [];
  const region = brightRegion(s, otsu(s.grey));
  if (region) places.push(region);
  const border = [0, 0, -s.w, -s.h].map((r, side): Edge => ({ a: (side * Math.PI) / 2, r }));
  const [left, top, right, bottom] = sideEdges(light, s.w, s.h).map((edges, side) => [...edges, border[side]!]) as [Edge[], Edge[], Edge[], Edge[]];
  for (const l of left) for (const t of top) {
    const tl = crossing(l, t);
    if (!tl) continue;
    for (const r of right) {
      const tr = crossing(t, r);
      if (!tr || tr.x < tl.x) continue;
      for (const b of bottom) {
        const [br, bl] = [crossing(r, b), crossing(b, l)];
        if (br && bl && br.y > tr.y && bl.y > tl.y && br.x > bl.x) places.push([tl, tr, br, bl]);
      }
    }
  }
  const slack = 0.02 * Math.max(s.w, s.h);
  let best: Quad | null = null;
  let score = 0;
  for (const q of places) {
    const size = area(q) / (s.w * s.h);
    if (size < 0.12 || q.some((p) => p.x < -slack || p.y < -slack || p.x > s.w + slack || p.y > s.h + slack)) continue;
    const v = edgeScore(light, s.w, s.h, q, Math.sqrt(size), score);
    if (v > score) { score = v; best = q; }
  }
  if (!best) return null; // no clear page
  best = settle(light, s.w, s.h, best);
  if (area(best) > s.w * s.h * 0.95) return null; // the page already fills the photo
  return best.map((p) => ({ x: Math.min(Math.max(p.x * f, 0), w), y: Math.min(Math.max(p.y * f, 0), h) })) as Quad;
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

// ---------- Light print on dark areas ----------

/**
 * Where a page is printed in a dark colour with light writing on it, such as
 * the header of a table: a map of square cells, with the level in each that
 * lies between the colour and the writing, and 0 on the rest of the page.
 */
export interface DarkAreas { cell: number; across: number; level: Uint8Array }

/** A cell is dark when it is below this share of the paper near it. */
const DARK = 0.78;
/** Light writing stands out from the area around it by at least this share of the paper's level. */
const STANDS_OUT = 0.15;

/** For every place in a grid, the largest (or smallest) value up to `r` places away. */
function extreme(grid: Uint8Array, w: number, h: number, r: number, largest: boolean): Uint8Array {
  const pass = (from: Uint8Array, length: number, step: number, lines: number, next: number): Uint8Array => {
    const out = new Uint8Array(from.length);
    for (let line = 0; line < lines; line++) {
      for (let k = 0; k < length; k++) {
        let v = largest ? 0 : 255;
        for (let j = Math.max(0, k - r); j <= Math.min(length - 1, k + r); j++) {
          const o = from[line * next + j * step]!;
          if (largest ? o > v : o < v) v = o;
        }
        out[line * next + k * step] = v;
      }
    }
    return out;
  };
  return pass(pass(grid, w, 1, h, w), h, w, w, 1);
}

/** The level that `share` of the values are at or below. */
function levelAt(values: Uint8Array, share: number): number {
  const hist = new Uint32Array(256);
  for (const v of values) hist[v]!++;
  let seen = 0;
  for (let i = 0; i < 256; i++) { seen += hist[i]!; if (seen >= values.length * share) return i; }
  return 255;
}

/**
 * Finds the dark areas that hold light writing. A shadow is dark as well, but
 * nothing in it is as light as the paper outside it. So the page is looked at
 * through the lightest pixel of each cell, where dark writing disappears and
 * light writing stays, and only a dark area with light spots inside counts.
 */
function darkAreas(grey: Uint8Array, w: number, h: number): DarkAreas | null {
  const cell = Math.max(1, Math.round(Math.max(w, h) / 600)); // half a millimetre of an A4 page
  const across = Math.ceil(w / cell);
  const down = Math.ceil(h / cell);
  const top = new Uint8Array(across * down);
  const low = new Uint8Array(across * down).fill(255);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0, c = Math.floor(y / cell) * across, left = cell; x < w; x++, i++) {
      const v = grey[i]!;
      if (v > top[c]!) top[c] = v;
      if (v < low[c]!) low[c] = v;
      if (--left === 0) { c++; left = cell; }
    }
  }

  // The paper near every cell, in blocks of 1/40 of the page. In a dark area it
  // is that of the paper around it, looked for ever further away: nearby first,
  // so that a box in a shadow is held against the shadow's paper.
  const block = 15;
  const gw = Math.ceil(across / block);
  const gh = Math.ceil(down / block);
  const own = new Uint8Array(gw * gh);
  for (let g = 0; g < own.length; g++) {
    const values: number[] = [];
    const [x0, y0] = [(g % gw) * block, Math.floor(g / gw) * block];
    for (let y = y0; y < Math.min(down, y0 + block); y++) for (let x = x0; x < Math.min(across, x0 + block); x++) values.push(top[y * across + x]!);
    own[g] = levelAt(Uint8Array.from(values), 0.75);
  }
  const level = new Uint8Array(top.length);
  const paper = new Uint8Array(top.length);
  const dark = new Uint8Array(top.length);
  let was = 0;
  for (const reach of [7, 14, 0]) {
    const near = reach ? extreme(extreme(own, gw, gh, reach, true), gw, gh, reach, false) : new Uint8Array(own.length).fill(levelAt(top, 0.99));
    let cells = 0;
    for (let y = 0, c = 0; y < down; y++) {
      for (let x = 0; x < across; x++, c++) {
        paper[c] = near[Math.floor(y / block) * gw + Math.floor(x / block)]!;
        dark[c] = top[c]! < paper[c]! * DARK ? 1 : 0;
        cells += dark[c]!;
      }
    }
    if (cells < 12 || cells === was) continue;
    was = cells;
    markPrinted({ top, low, paper, dark, across }, level);
  }
  // Two cells beyond the edges too: with light from outside in them, cells there didn't count as dark.
  return level.some((v) => v > 0) ? { cell, across, level: extreme(level, across, down, 2, true) } : null;
}

/** Sets `level` in the dark areas that hold light writing, where it isn't set yet. */
function markPrinted(m: { top: Uint8Array; low: Uint8Array; paper: Uint8Array; dark: Uint8Array; across: number }, level: Uint8Array): void {
  const { top, low, paper, dark, across } = m;
  const count = top.length;
  /** The cells beside `c`, -1 beyond the page. */
  const beside = (c: number, side: number): number => {
    if (side === 0) return c % across > 0 ? c - 1 : -1;
    if (side === 1) return c % across < across - 1 ? c + 1 : -1;
    const o = side === 2 ? c - across : c + across;
    return o >= 0 && o < count ? o : -1;
  };
  // Every dark area and every light one, as a stretch of `order` that lists its cells.
  const part = new Int32Array(count).fill(-1);
  const order = new Int32Array(count);
  const starts = [0];
  for (let from = 0, end = 0; from < count; from++) {
    if (part[from] !== -1) continue;
    const n = starts.length - 1;
    part[from] = n;
    order[end++] = from;
    for (let k = starts[n]!; k < end; k++) {
      for (let side = 0; side < 4; side++) {
        const o = beside(order[k]!, side);
        if (o >= 0 && part[o] === -1 && dark[o] === dark[from]) { part[o] = n; order[end++] = o; }
      }
    }
    starts.push(end);
  }
  const cellsOf = (n: number) => order.subarray(starts[n]!, starts[n + 1]!);

  // What lies around each part: the one other part it touches, OUT when that is
  // more than one or it reaches the end of the page. The insides of an "o" are
  // passed over, as `inside` says: they lie in the letter, not around it.
  const OUT = -2;
  const around = (n: number, inside: (o: number) => boolean): { other: number; ring: number } => {
    let other = -1;
    let ring = 0;
    let sides = 0;
    for (const c of cellsOf(n)) {
      for (let side = 0; side < 4; side++) {
        const o = beside(c, side);
        if (o >= 0 && (part[o] === n || inside(part[o]!))) continue;
        if (o < 0 || (other !== -1 && other !== part[o])) return { other: OUT, ring: 0 };
        other = part[o]!;
        ring += top[o]!;
        sides++;
      }
    }
    return { other, ring: ring / sides };
  };
  const within = new Map<number, number>(); // a dark part -> the light one all around it
  const parts = starts.length - 1;
  for (let n = 0; n < parts; n++) {
    if (!dark[cellsOf(n)[0]!]) continue;
    const { other } = around(n, () => false);
    if (other >= 0) within.set(n, other);
  }
  // A light spot belongs to the one dark area all around it. It must stand out
  // from what is right beside it: along the edge of a soft shadow, cells only flicker.
  const spots = new Map<number, { cells: number; level: number; own: number[] }>();
  for (let n = 0; n < parts; n++) {
    const mine = cellsOf(n);
    if (dark[mine[0]!] || mine.length > count / 100) continue;
    const { other, ring } = around(n, (o) => within.get(o) === n);
    if (other < 0) continue;
    const near = paper[mine[0]!]!;
    let most = 0;
    for (const c of mine) most = Math.max(most, top[c]!);
    if (most - ring < near * STANDS_OUT) continue;
    const s = spots.get(other) ?? { cells: 0, level: 0, own: [] };
    spots.set(other, { cells: s.cells + mine.length, level: s.level + (mine.length * most) / near, own: [...s.own, n] });
  }
  if (!spots.size) return;

  const lowest = extreme(top, across, count / across, 4, false); // 2 mm around: past the writing
  for (const [n, s] of spots) {
    const area = cellsOf(n);
    if (s.cells < 6 || s.cells < area.length * 0.003) continue;
    const mine = [...area];
    for (const [island, spot] of within) if (s.own.includes(spot)) mine.push(...cellsOf(island));
    // The area's colour around every cell, and never much darker than the whole of it: black lines run through a table's header.
    const usual = Float32Array.from(area, (c) => top[c]! / paper[c]!).sort()[area.length >> 1]!;
    const base = mine.map((c) => Math.max(lowest[c]!, 0.7 * usual * paper[c]!));
    // Much darker than that is dark writing. More of it than of the light: this is paper after all, in a shadow.
    const inked = mine.filter((c, k) => low[c]! < base[k]! * 0.55 && base[k]! - low[c]! > paper[c]! * STANDS_OUT);
    if (inked.length >= s.cells) continue;
    const set: number[] = [];
    mine.forEach((c, k) => {
      if (level[c]) return;
      level[c] = Math.max(1, Math.round(base[k]! + 0.4 * Math.max(0, (s.level / s.cells) * paper[c]! - base[k]!)));
      set.push(c);
    });
    // Where a shadow runs into the area, what is written in it is left as it was, with a little room around it.
    if (!inked.length) continue;
    const by = new Uint8Array(count);
    for (const c of inked) by[c] = 1;
    const close = extreme(by, across, count / across, 2, true);
    for (const c of set) if (close[c]) level[c] = 0;
  }
}

/**
 * Finds grey or coloured boxes with dark writing on them, on a page whose
 * paper is white already. One split for the whole page would take such a box
 * for ink, words and all: in its cells, the level lies below its own colour.
 */
function tintedBoxes(grey: Uint8Array, w: number, h: number, ink: number): DarkAreas | null {
  const cell = Math.max(1, Math.round(Math.max(w, h) / 600));
  const across = Math.ceil(w / cell);
  const down = Math.ceil(h / cell);
  const top = new Uint8Array(across * down);
  const low = new Uint8Array(across * down).fill(255);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0, c = Math.floor(y / cell) * across, left = cell; x < w; x++, i++) {
      const v = grey[i]!;
      if (v > top[c]!) top[c] = v;
      if (v < low[c]!) low[c] = v;
      if (--left === 0) { c++; left = cell; }
    }
  }
  // The colour behind the writing: strokes up to 2 mm wide are filled in, boxes stay.
  const back = extreme(extreme(top, across, down, 2, true), across, down, 2, false);
  const inBox = (c: number) => back[c]! < ink && back[c]! >= 70; // darker than that, dark writing can't be read on paper either
  const isInk = (c: number) => low[c]! < 0.6 * back[c]!;
  const level = new Uint8Array(top.length);
  const seen = new Uint8Array(top.length);
  let found = false;
  for (let from = 0; from < top.length; from++) {
    if (seen[from] || !inBox(from)) continue;
    const cells = [from];
    seen[from] = 1;
    let inked = 0;
    for (let k = 0; k < cells.length; k++) {
      const c = cells[k]!;
      if (isInk(c)) inked++;
      const x = c % across;
      for (const o of [x > 0 ? c - 1 : -1, x < across - 1 ? c + 1 : -1, c - across, c + across]) {
        if (o >= 0 && o < top.length && !seen[o] && inBox(o)) { seen[o] = 1; cells.push(o); }
      }
    }
    if (cells.length < 40 || inked < 6 || inked < 0.003 * cells.length) continue;
    found = true;
    for (const c of cells) level[c] = Math.round(0.65 * back[c]!);
  }
  return found ? { cell, across, level: extreme(level, across, down, 1, true) } : null; // its blurred edge too
}

// ---------- Evening out the light ----------

/**
 * The paper's brightness in one channel, for blocks of about 1/`across` of the page:
 * the level 90% of a block's pixels are darker than, smoothed. Writing is too
 * thin to count, and areas printed dark are passed over: the paper there is as
 * light as beside them.
 */
function paperLevels(ch: Uint8Array, w: number, h: number, areas: DarkAreas | null, across: number): { levels: Float32Array; gw: number; gh: number; bs: number } {
  const bs = Math.max(8, Math.round(Math.max(w, h) / across));
  const gw = Math.ceil(w / bs);
  const gh = Math.ceil(h / bs);
  const grid = new Float32Array(gw * gh);
  const hist = new Uint32Array(256);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      hist.fill(0);
      let count = 0;
      for (let y = gy * bs; y < Math.min(h, (gy + 1) * bs); y++) {
        const cells = areas ? Math.floor(y / areas.cell) * areas.across : 0;
        for (let x = gx * bs; x < Math.min(w, (gx + 1) * bs); x++) {
          if (areas && areas.level[cells + ((x / areas.cell) | 0)]) continue;
          hist[ch[y * w + x]!]!++;
          count++;
        }
      }
      if (count < (bs * bs) / 10 && areas) continue; // nearly all of it printed dark: 0 for now
      let seen = 0;
      let v = 255;
      for (let i = 0; i < 256; i++) { seen += hist[i]!; if (seen >= count * 0.9) { v = i; break; } }
      grid[gy * gw + gx] = Math.max(v, 32);
    }
  }
  if (areas) fillGaps(grid, gw, gh);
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
  return { levels: smooth, gw, gh, bs };
}

/** Gives every block without a level (0) that of the blocks around it, from the edges of a gap inwards. */
function fillGaps(grid: Float32Array, gw: number, gh: number): void {
  if (!grid.some((v) => v > 0)) grid.fill(255); // a page dark all over
  while (grid.some((v) => v === 0)) {
    const was = grid.slice();
    for (let i = 0; i < grid.length; i++) {
      if (was[i]) continue;
      const x = i % gw;
      const near = [x > 0 ? was[i - 1]! : 0, x < gw - 1 ? was[i + 1]! : 0, i >= gw ? was[i - gw]! : 0, i + gw < gw * gh ? was[i + gw]! : 0].filter((v) => v > 0);
      if (near.length) grid[i] = near.reduce((a, b) => a + b, 0) / near.length;
    }
  }
}

/** Divide a channel by the paper behind it, whose level between the blocks changes evenly: shadows and colour casts go, the paper turns white. */
export function flatten(ch: Uint8Array, w: number, h: number, areas: DarkAreas | null = null, across = 40): Uint8Array {
  const { levels, gw, gh, bs } = paperLevels(ch, w, h, areas, across);
  /** Where a row or column lies: past the middle of this block, by this much of the way to the next. */
  const between = (at: number, blocks: number): [number, number] => {
    const f = Math.min(Math.max(at / bs - 0.5, 0), blocks - 1);
    return [Math.floor(f), f - Math.floor(f)];
  };
  const block = new Int32Array(w);
  const part = new Float32Array(w);
  for (let x = 0; x < w; x++) [block[x], part[x]] = between(x, gw) as [number, number];
  const line = new Float32Array(gw + 1);
  const out = new Uint8Array(ch.length);
  for (let y = 0, i = 0; y < h; y++) {
    const [row, ay] = between(y, gh);
    const next = Math.min(row + 1, gh - 1);
    for (let g = 0; g < gw; g++) line[g] = levels[row * gw + g]! * (1 - ay) + levels[next * gw + g]! * ay;
    line[gw] = line[gw - 1]!;
    for (let x = 0; x < w; x++, i++) {
      const b = block[x]!;
      const paper = line[b]! + (line[b + 1]! - line[b]!) * part[x]!;
      out[i] = Math.min(255, Math.round((ch[i]! * 255) / paper));
    }
  }
  return out;
}

/** The page cleaned in the given mode: RGBA for colour and grey; for black and white, one byte per pixel, 0 or 255. */
export function cleanPage(rgba: Uint8ClampedArray, w: number, h: number, mode: ScanMode): { rgba?: Uint8ClampedArray; bw?: Uint8Array } {
  const light = luma(rgba, w, h);
  const areas = darkAreas(light, w, h);
  if (mode === 'colour') {
    const chans = [0, 1, 2].map((c) => {
      const ch = new Uint8Array(w * h);
      for (let i = 0; i < ch.length; i++) ch[i] = rgba[i * 4 + c]!;
      return flatten(ch, w, h, areas);
    });
    const out = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      // A little extra contrast in the mid-tones, so faint writing reads better.
      for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(255 * Math.pow(chans[c]![i]! / 255, 1.3));
      out[i * 4 + 3] = 255;
    }
    return { rgba: out };
  }
  const grey = flatten(light, w, h, areas);
  if (mode === 'grey') {
    const out = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < grey.length; i++) {
      const v = Math.round(255 * Math.pow(grey[i]! / 255, 1.4));
      out[i * 4] = v; out[i * 4 + 1] = v; out[i * 4 + 2] = v; out[i * 4 + 3] = 255;
    }
    return { rgba: out };
  }
  // Paper is now near 255; ink is whatever is clearly darker than it. Where much
  // of a page is black, the best split of its greys would take faint print for paper.
  const t = Math.min(200, Math.max(170, otsu(grey)));
  const boxes = tintedBoxes(grey, w, h, t);
  const bw = new Uint8Array(grey.length);
  for (let y = 0, i = 0; y < h; y++) {
    if (!boxes) { for (let x = 0; x < w; x++, i++) bw[i] = grey[i]! < t ? 0 : 255; continue; }
    const cells = Math.floor(y / boxes.cell) * boxes.across;
    for (let x = 0; x < w; x++, i++) bw[i] = grey[i]! < (boxes.level[cells + ((x / boxes.cell) | 0)] || t) ? 0 : 255;
  }
  // In a dark area, whatever is lighter than its colour is writing: white on black.
  if (areas) {
    for (let y = 0; y < h; y++) {
      const cells = Math.floor(y / areas.cell) * areas.across;
      for (let x = 0, i = y * w; x < w; x++, i++) {
        const level = areas.level[cells + ((x / areas.cell) | 0)]!;
        if (level) bw[i] = light[i]! < level ? 0 : 255;
      }
    }
  }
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
