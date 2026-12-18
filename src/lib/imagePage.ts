// Images to PDF: the page each image goes on, and where on it. Pure, in PDF
// points with the origin at the bottom-left of the page.

export interface ImagePageLayout {
  /** 'image' gives each page its image's shape; the others are paper sizes. */
  size: 'image' | 'a4' | 'letter';
  /** For a paper size: turn it to suit each image, or keep it upright or sideways. */
  orientation: 'auto' | 'portrait' | 'landscape';
  /** White space around each image, in points. */
  margin: number;
}

/** Long edge of a page that takes its image's shape: the long edge of US Letter. */
export const IMAGE_PAGE_LONG_EDGE = 792;

/** Paper sizes, upright, in points. */
export const PAPER: Record<'a4' | 'letter', [number, number]> = {
  a4: [595.28, 841.89],
  letter: [612, 792],
};

/** Margins offered: none, small (a quarter inch) and large (half an inch). */
export const MARGINS = { none: 0, small: 18, large: 36 } as const;

export interface ImagePlacement {
  pageW: number;
  pageH: number;
  /** The image's box on the page. */
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Where an image shown `iw` x `ih` (after any EXIF turn) goes. With its own
 * shape, the page's long edge is 792 pt and the image fills it inside the
 * margin. On paper, the image is made as large as fits inside the margins,
 * keeping its proportions, and centred.
 */
export function imagePlacement(iw: number, ih: number, layout?: ImagePageLayout): ImagePlacement {
  const w0 = Math.max(iw, 1e-6);
  const h0 = Math.max(ih, 1e-6);
  const margin = Math.max(0, Math.min(layout?.margin ?? 0, 144));
  if (!layout || layout.size === 'image') {
    const inner = IMAGE_PAGE_LONG_EDGE - 2 * margin;
    const s = inner / Math.max(w0, h0);
    const w = w0 * s;
    const h = h0 * s;
    return { pageW: w + 2 * margin, pageH: h + 2 * margin, x: margin, y: margin, w, h };
  }
  const [short, long] = PAPER[layout.size] ?? PAPER.a4;
  const landscape = layout.orientation === 'landscape' || (layout.orientation === 'auto' && w0 > h0);
  const pageW = landscape ? long : short;
  const pageH = landscape ? short : long;
  const s = Math.min((pageW - 2 * margin) / w0, (pageH - 2 * margin) / h0);
  const w = w0 * s;
  const h = h0 * s;
  return { pageW, pageH, x: (pageW - w) / 2, y: (pageH - h) / 2, w, h };
}
