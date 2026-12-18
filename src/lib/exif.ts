// EXIF orientation for JPEG photos. Phones store most photos sideways and add
// an Orientation tag that viewers apply; Images to PDF used to ignore it, so a
// portrait photo became a landscape page. Pure functions; unit-tested.

/** EXIF Orientation (1–8) of a JPEG, or 1 when absent or unreadable. */
export function jpegOrientation(bytes: Uint8Array): number {
  return findOrientation(bytes)?.value ?? 1;
}

/**
 * A copy of the JPEG whose Orientation tag says "as stored" (1), or the same
 * bytes when it has none. PDF readers ignore the tag, but browsers apply it
 * when decoding; neutralising it first gives the picture a reader shows.
 */
export function withoutOrientation(bytes: Uint8Array): Uint8Array {
  const found = findOrientation(bytes);
  if (!found || found.value === 1) return bytes;
  const copy = bytes.slice();
  copy[found.offset] = found.little ? 1 : 0;
  copy[found.offset + 1] = found.little ? 0 : 1;
  return copy;
}

function findOrientation(bytes: Uint8Array): Found | null {
  const n = bytes.length;
  if (n < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let pos = 2;
  while (pos + 4 <= n) {
    if (bytes[pos] !== 0xff) return null;
    const marker = bytes[pos + 1]!;
    if (marker === 0xff) { pos++; continue; } // fill byte
    if (marker === 0xd9 || marker === 0xda) return null; // end of image / start of scan: no EXIF before it
    if (marker >= 0xd0 && marker <= 0xd7) { pos += 2; continue; } // restart markers carry no length
    const len = (bytes[pos + 2]! << 8) | bytes[pos + 3]!;
    if (len < 2 || pos + 2 + len > n) return null;
    if (marker === 0xe1) {
      const o = readExifOrientation(bytes, pos + 4, pos + 2 + len);
      if (o) return o;
    }
    pos += 2 + len;
  }
  return null;
}

/** The tag's value and where its two bytes are, in the file's byte order. */
interface Found { value: number; offset: number; little: boolean }

function readExifOrientation(b: Uint8Array, start: number, end: number): Found | null {
  // "Exif\0\0" then a TIFF header.
  if (end - start < 14) return null;
  if (b[start] !== 0x45 || b[start + 1] !== 0x78 || b[start + 2] !== 0x69 || b[start + 3] !== 0x66 || b[start + 4] !== 0 || b[start + 5] !== 0) return null;
  const tiff = start + 6;
  const little = b[tiff] === 0x49 && b[tiff + 1] === 0x49;
  const big = b[tiff] === 0x4d && b[tiff + 1] === 0x4d;
  if (!little && !big) return null;
  const u16 = (p: number) => (p + 2 > end ? -1 : little ? b[p]! | (b[p + 1]! << 8) : (b[p]! << 8) | b[p + 1]!);
  const u32 = (p: number) =>
    p + 4 > end ? -1 : little ? (b[p]! | (b[p + 1]! << 8) | (b[p + 2]! << 16) | (b[p + 3]! << 24)) >>> 0 : ((b[p]! << 24) | (b[p + 1]! << 16) | (b[p + 2]! << 8) | b[p + 3]!) >>> 0;
  if (u16(tiff + 2) !== 42) return null;
  const ifd = tiff + u32(tiff + 4);
  const count = u16(ifd);
  if (count < 0 || count > 512) return null;
  for (let i = 0; i < count; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > end) return null;
    if (u16(e) === 0x0112 && u16(e + 2) === 3) {
      const v = u16(e + 8);
      return v >= 1 && v <= 8 ? { value: v, offset: e + 8, little } : null;
    }
  }
  return null;
}

/** Orientations 5–8 turn the picture a quarter turn: width and height swap. */
export const swapsSides = (orientation: number) => orientation >= 5 && orientation <= 8;

/**
 * The PDF transformation matrix [a b c d e f] that paints an image XObject
 * (drawn in the unit square, stored row 0 at the top) onto a W × H page so it
 * looks the way the EXIF orientation says it should. W × H are the DISPLAYED
 * page dimensions (already swapped for orientations 5–8).
 */
export function orientationMatrix(orientation: number, W: number, H: number): [number, number, number, number, number, number] {
  switch (orientation) {
    case 2: return [-W, 0, 0, H, W, 0]; // mirrored left-right
    case 3: return [-W, 0, 0, -H, W, H]; // upside down
    case 4: return [W, 0, 0, -H, 0, H]; // mirrored top-bottom
    case 5: return [0, -H, -W, 0, W, H]; // transposed
    case 6: return [0, -H, W, 0, 0, H]; // needs a quarter turn clockwise
    case 7: return [0, H, W, 0, 0, 0]; // transverse
    case 8: return [0, H, -W, 0, W, 0]; // needs a quarter turn anticlockwise
    default: return [W, 0, 0, H, 0, 0];
  }
}
