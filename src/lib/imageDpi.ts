// Exporting pages as images: how many pixels a page gets at a resolution, and
// tagging each image with that resolution, so it prints, or goes into a
// document, at the page's real size. Pure, so it runs in Node tests.

/** Most pixels in one exported image: what every browser's canvas can draw, phones included. */
export const MAX_IMAGE_PIXELS = 16_000_000;
/** Longest side of one exported image, in pixels. */
export const MAX_IMAGE_SIDE = 16_000;

/**
 * A page `w` x `h` points drawn at `dpi`: its long edge in pixels, the
 * resolution it really gets, and whether the limits above lowered it.
 */
export function exportSize(w: number, h: number, dpi: number): { longPx: number; dpi: number; capped: boolean } {
  const long = Math.max(w, h, 1e-6);
  const short = Math.max(Math.min(w, h), 1e-6);
  let d = Math.max(1, dpi);
  const area = (long / 72) * d * (short / 72) * d;
  if (area > MAX_IMAGE_PIXELS) d *= Math.sqrt(MAX_IMAGE_PIXELS / area);
  if ((long / 72) * d > MAX_IMAGE_SIDE) d = (MAX_IMAGE_SIDE * 72) / long;
  const longPx = Math.max(1, Math.floor((long / 72) * d));
  const real = (longPx * 72) / long;
  return { longPx, dpi: real, capped: real < dpi - 0.5 };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 as PNG uses it. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A PNG saying it is `dpi` dots per inch (a pHYs chunk after the header, replacing any). Anything else comes back unchanged. */
export function pngWithDpi(png: Uint8Array, dpi: number): Uint8Array {
  if (png.length < 33 || PNG_SIGNATURE.some((b, i) => png[i] !== b)) return png;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const type = (at: number) => String.fromCharCode(png[at + 4]!, png[at + 5]!, png[at + 6]!, png[at + 7]!);
  if (type(8) !== 'IHDR') return png;
  // The chunks, without any pHYs already there.
  const kept: [number, number][] = [];
  for (let at = 8; at + 12 <= png.length;) {
    const end = at + 12 + view.getUint32(at);
    if (end > png.length) return png;
    if (type(at) !== 'pHYs') kept.push([at, end]);
    at = end;
  }
  const perMetre = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21);
  const cv = new DataView(chunk.buffer);
  cv.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // "pHYs"
  cv.setUint32(8, perMetre);
  cv.setUint32(12, perMetre);
  chunk[16] = 1; // the unit is the metre
  cv.setUint32(17, crc32(chunk.subarray(4, 17)));
  const size = 8 + chunk.length + kept.reduce((n, [a, b]) => n + b - a, 0);
  const out = new Uint8Array(size);
  out.set(png.subarray(0, 8));
  let pos = 8;
  kept.forEach(([a, b], i) => {
    out.set(png.subarray(a, b), pos);
    pos += b - a;
    if (i === 0) { out.set(chunk, pos); pos += chunk.length; } // right after IHDR
  });
  return out;
}

/** A JPEG saying it is `dpi` dots per inch, in its JFIF header (added if it has none). Anything else comes back unchanged. */
export function jpegWithDpi(jpg: Uint8Array, dpi: number): Uint8Array {
  if (jpg.length < 4 || jpg[0] !== 0xff || jpg[1] !== 0xd8) return jpg;
  const d = Math.max(1, Math.min(65535, Math.round(dpi)));
  const isJfif = jpg[2] === 0xff && jpg[3] === 0xe0 && jpg.length >= 20 &&
    String.fromCharCode(...jpg.subarray(6, 11)) === 'JFIF\0';
  if (isJfif) {
    const out = jpg.slice();
    out[13] = 1; // dots per inch
    out[14] = d >> 8; out[15] = d & 0xff;
    out[16] = d >> 8; out[17] = d & 0xff;
    return out;
  }
  const app0 = new Uint8Array([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, d >> 8, d & 0xff, d >> 8, d & 0xff, 0x00, 0x00]);
  const out = new Uint8Array(jpg.length + app0.length);
  out.set(jpg.subarray(0, 2));
  out.set(app0, 2);
  out.set(jpg.subarray(2), 2 + app0.length);
  return out;
}
