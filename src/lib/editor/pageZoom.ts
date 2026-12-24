// How large the open page is shown. A document opens at reading size: a page
// in portrait fills the width of the view, up to 150% of its real size, and a
// page in landscape, such as a slide, is shown whole. A zoom of 1 is the
// page's real size, which every PDF reader calls 100%. Sizes of pages are in
// points, as shown (turned); sizes of the view are in CSS px. Pure; the editor
// (EditorTool.astro) applies it, and pageZoom.test.ts pins it.

export interface Size { width: number; height: number }

/** CSS px to a point at 100%. */
export const REAL_SIZE = 96 / 72;

/**
 * auto: the size a document opens at. page: the whole page. width: as wide as
 * the view. A number: the zoom a visitor chose, kept from page to page.
 */
export type Zoom = 'auto' | 'page' | 'width' | number;

/** The largest a page in portrait opens at: small print is easy to read, and a wide screen still shows much of the page. */
const OPENS_AT_MOST = 1.5;
/** A whole page this close to reading size is shown whole instead, with nothing to scroll. */
const NEARLY = 0.85;

const widthZoom = (page: Size, view: Size) => view.width / (page.width * REAL_SIZE);
const wholeZoom = (page: Size, view: Size) => Math.min(widthZoom(page, view), view.height / (page.height * REAL_SIZE));

/** The least and the most a visitor can zoom to: a quarter and five times the real size, or as far as showing the whole page or its full width needs. */
export function zoomLimits(page: Size, view: Size): [number, number] {
  return [Math.min(0.25, wholeZoom(page, view)), Math.max(5, widthZoom(page, view))];
}

/** The zoom that shows `page` in `view` the way `zoom` asks. */
export function zoomFor(zoom: Zoom, page: Size, view: Size): number {
  if (typeof zoom === 'number') {
    const [least, most] = zoomLimits(page, view);
    return Math.min(most, Math.max(least, zoom));
  }
  const width = widthZoom(page, view);
  const whole = wholeZoom(page, view);
  if (zoom === 'width') return width;
  if (zoom === 'page' || page.width >= page.height) return whole;
  const reading = Math.max(whole, Math.min(width, OPENS_AT_MOST));
  return whole >= reading * NEARLY ? whole : reading;
}

const STEPS = [0.05, 0.08, 0.12, 0.17, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6.5, 8, 10, 15, 20];

/** Where the + (1) and − (-1) buttons go from `zoom`: the next round number that way, at least 2% off. */
export function zoomStep(zoom: number, dir: 1 | -1): number {
  const next = dir > 0 ? STEPS.find((s) => s > zoom * 1.02) : STEPS.findLast((s) => s < zoom * 0.98);
  return next ?? zoom;
}

/**
 * `scale` (CSS px to a point), made smaller by less than a pixel, so that a
 * page `width` points wide covers whole pixels of a screen with `ratio`
 * pixels to a CSS px. Its drawing lands on them one to one and stays sharp,
 * and a page that fills its view never sticks out of it.
 */
export function wholePixels(scale: number, width: number, ratio: number): number {
  return Math.max(1, Math.floor(width * scale * ratio + 0.01)) / (width * ratio);
}
