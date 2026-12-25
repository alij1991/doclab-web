// The page images OCR reads. Pages are drawn at print resolution and handed
// to the OCR engine as an uncompressed greyscale PGM: Tesseract works in grey
// anyway, and PGM needs no encoding (a PNG of a 300 dpi page takes the
// browser most of a second to write). Pure; unit-tested.

/** Tesseract reads printed text best at about 300 dots per inch. */
export const OCR_DPI = 300;
/** Largest page image, in pixels. iOS Safari refuses canvases larger than 16.7 million pixels. */
export const OCR_MAX_PIXELS = 16_000_000;

/** Pixels per PDF point for a page shown at `width` × `height` points: OCR_DPI, less for very large pages. */
export function ocrScale(width: number, height: number, dpi = OCR_DPI, maxPixels = OCR_MAX_PIXELS): number {
  const scale = dpi / 72;
  const pixels = width * scale * height * scale;
  return pixels > maxPixels ? Math.sqrt(maxPixels / (width * height)) : scale;
}

/** RGBA pixels (as a canvas gives them) as a binary greyscale PGM image. */
export function greyPgm(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Uint8Array {
  const head = new TextEncoder().encode(`P5\n${width} ${height}\n255\n`);
  const out = new Uint8Array(head.length + width * height);
  out.set(head);
  for (let i = 0, o = head.length; o < out.length; i += 4, o++) {
    // Rec. 601 luma, in integers; anything see-through counts as white paper.
    const a = rgba[i + 3]!;
    const y = (rgba[i]! * 77 + rgba[i + 1]! * 150 + rgba[i + 2]! * 29) >> 8;
    out[o] = a === 255 ? y : 255 - (((255 - y) * a) >> 8);
  }
  return out;
}

/**
 * Redact's look at a finished page: whether the picture (RGBA) is dark all over
 * these places, given in its pixels as [left, top, right, bottom]. An edge can
 * fall in the middle of a pixel, so the outermost ones aren't looked at.
 */
export function darkAt(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, places: readonly [number, number, number, number][]): boolean {
  const inside = (from: number, to: number, size: number): [number, number] => {
    const middle = Math.floor((from + to) / 2);
    const [a, b] = [Math.ceil(from) + 1, Math.floor(to) - 1];
    // Of a very thin mark, the pixel in its middle.
    return [Math.max(1, a < b ? a : middle), Math.min(size - 1, a < b ? b : middle + 1)];
  };
  return places.every(([left, top, right, bottom]) => {
    const [x1, x2] = inside(left, right, width);
    const [y1, y2] = inside(top, bottom, height);
    for (let y = y1; y < y2; y++) {
      for (let i = (y * width + x1) * 4; i < (y * width + x2) * 4; i += 4) if (Math.max(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!) > 127) return false;
    }
    return true;
  });
}
