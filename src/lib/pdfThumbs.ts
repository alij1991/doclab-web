// pdf.js rendering for the editor: small rail thumbnails + the large main page
// view. Runs on the MAIN thread (pdf.js spawns its own worker for parsing;
// canvas 2D rendering must be on-thread).
//
// Privacy + CSP: pdf.js fetches its worker, standard fonts, CMaps, image
// decoders (WebAssembly) and colour profile from the SAME ORIGIN only (assets
// staged into public/pdfjs by scripts/copy-pdfjs-assets.mjs). pdf.js 6 has no
// eval path at all, so the CSP needs only 'wasm-unsafe-eval'. Nothing is uploaded.
//
// `wasmUrl` is not optional: without it, pages whose images are CCITT fax,
// JBIG2 or JPEG 2000 (typical office scans) render as BLANK white pages while
// render() still resolves successfully.
//
// The LEGACY build is used on purpose: the modern build calls 2026-era
// built-ins (e.g. Map.prototype.getOrInsertComputed) without polyfills, so
// previews would fail on browsers older than about Chrome 145 / Safari 26.2.
// The legacy build polyfills them for about 37 KB more (gzipped).
//
// Rendering is best-effort: a failed page leaves a placeholder; the actual page
// edits are done by pdf-lib (full fidelity), so a missing render never affects
// output. NOTE: pdf.js paints via requestAnimationFrame, so renders only
// complete in a VISIBLE tab (see memory: gotcha-pdfjs-raf-hidden-tab).
//
// Memory: pdf.js keeps what it read for every page it has drawn (fonts,
// pictures, drawing instructions) until told to let go. Drawing the previews
// of a 1,000-page file used to hold about 1.4 GB that way. Every document is
// now tidied (pdf.js's cleanup()) once it has drawn a few dozen pages and
// nothing is being drawn; nothing starts drawing while it is tidied. The page
// canvas and the pictures pdf.js decodes are capped by memoryBudget.
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { engineText } from './engineText';
import { pageText } from './textExtract';
import { wordsOf, type Word } from './pageWords';
import { wholePixels } from './editor/pageZoom';
import { darkAt, greyPgm, ocrScale } from './ocrImage';
import { bookmarksOf, labelsOf, type Label } from './pageLabels';
import type { Box } from './redactText';
import { canvasPixelCap, cappedScale, pictureAreaCap, readDevice } from './memoryBudget';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export interface ThumbDoc {
  pageCount: number;
  /** Rail thumbnail: render page `pageIndex` (0-based) into `canvas`, fit to
   *  `maxPx` on the long edge, with `extraRotation` added to intrinsic rotation. */
  render(pageIndex: number, canvas: HTMLCanvasElement, maxPx: number, extraRotation: number): Promise<void>;
  /** Big main view: the page at the scale `how` gives, drawn at the screen's own
   *  resolution and sized via canvas.style. Returns the displayed size plus
   *  screen<->PDF coordinate converters (CSS px in the displayed page <-> PDF
   *  user-space points), which account for rotation and zoom — used by the
   *  annotation layer. */
  renderPage(pageIndex: number, canvas: HTMLCanvasElement, how: PageDrawing): Promise<PageView>;
  /** Visible box (crop ∩ media, user space) and intrinsic /Rotate of a page. */
  frame(pageIndex: number): Promise<{ view: [number, number, number, number]; rotate: number }>;
  /** The page's text, as plain lines (see textExtract.pageText). */
  text(pageIndex: number): Promise<string>;
  /** The page's words with their places on the page, for Compare (see pageWords.wordsOf). */
  words(pageIndex: number): Promise<Word[]>;
  /** What the comments, form fields and links on a page say, for Redact (see pageLabels). */
  labels(pageIndex: number): Promise<Label[]>;
  /** The same for the bookmarks. */
  bookmarks(): Promise<string[]>;
  /** The page as shown, drawn at print resolution (see ocrImage) as a greyscale
   *  PGM image for OCR, with the resolution it was drawn at. Annotations are left out. */
  pageImage(pageIndex: number): Promise<{ image: Uint8Array; dpi: number }>;
  /** Redact: the page as shown at print resolution, annotations included, with
   *  `boxes` (PDF user space) painted solid black: a JPEG that replaces the
   *  page, and the same picture as a greyscale PGM for OCR. */
  redactedImage(pageIndex: number, boxes: readonly Box[]): Promise<{ jpeg: Uint8Array; image: Uint8Array; dpi: number }>;
  /** Redact's look at its own result: whether the page as shown is black all over `boxes` (PDF user space). */
  isBlack(pageIndex: number, boxes: readonly Box[]): Promise<boolean>;
  destroy(): void;
}

export interface PageDrawing {
  /** How large to show the page, which is `width` x `height` points as turned: CSS px to a point. */
  scale(width: number, height: number): number;
  /** Degrees added to the page's own rotation. */
  rotate?: number;
  /** Pixels of the screen to a CSS px. */
  dpr: number;
  /** Leave form fields off the canvas (the Fill form tool draws its own inputs there). */
  forms?: boolean;
  /** The canvas is about to change size, which empties it; `resize` does that.
   *  What lies over the page can follow in the same moment. */
  sized?(view: PageView, resize: () => void): void;
}

export interface PageView {
  cssWidth: number;
  cssHeight: number;
  /** CSS px per PDF point (for converting stroke widths). */
  scale: number;
  /** Canvas pixels per CSS px the page was drawn at: the screen's, or fewer for a page zoomed past the canvas cap. */
  pixelRatio: number;
  /** displayed CSS px (top-left origin) -> PDF user-space point (bottom-left). */
  toPdf(xCss: number, yCss: number): [number, number];
  /** PDF user-space point -> displayed CSS px. */
  toView(px: number, py: number): [number, number];
}

// One pdf.js render may run on a canvas at a time ("Cannot use the same canvas
// during multiple render() operations"). Two quick actions (zoom, rotate, page
// change) used to collide on the big view and leave "Preview unavailable".
// Each render CLAIMS its canvas synchronously, before any await, by taking the
// next generation number; a render whose number is no longer current steps
// aside with a cancellation, and the current one waits for the previous pdf.js
// task to finish cancelling before it touches the canvas.
type InFlight = { cancel(): void; promise: Promise<void> };
const canvasState = new WeakMap<HTMLCanvasElement, { gen: number; task: InFlight | null }>();
const superseded = () => Object.assign(new Error('Rendering superseded by a newer one'), { name: 'RenderingCancelledException' });
function claim(canvas: HTMLCanvasElement): number {
  const s = canvasState.get(canvas) ?? { gen: 0, task: null };
  s.gen++;
  s.task?.cancel();
  canvasState.set(canvas, s);
  return s.gen;
}
async function paint(
  page: pdfjsLib.PDFPageProxy,
  canvas: HTMLCanvasElement,
  viewport: pdfjsLib.PageViewport,
  gen: number,
  size: () => void,
  forms = false,
): Promise<void> {
  const s = canvasState.get(canvas)!;
  while (s.task) {
    const prev = s.task;
    prev.cancel();
    try { await prev.promise; } catch { /* cancellation is expected */ }
    if (s.task === prev) s.task = null;
  }
  if (s.gen !== gen) throw superseded();
  size(); // resize only now: resizing clears the canvas a previous render drew on
  // ENABLE_FORMS paints every annotation except form fields, which the Fill form tool overlays itself.
  const task = page.render({ canvas, viewport, annotationMode: forms ? pdfjsLib.AnnotationMode.ENABLE_FORMS : pdfjsLib.AnnotationMode.ENABLE });
  s.task = task;
  try {
    await task.promise;
  } finally {
    if (s.task === task) s.task = null;
  }
}

/** Tidy a document after this many page operations, once nothing is being drawn. */
const TIDY_AFTER = 24;
/** ...and at once, between two operations, when a long run never pauses. */
const TIDY_LONG_RUN = 96;

export async function openForThumbs(bytes: ArrayBuffer): Promise<ThumbDoc> {
  const device = readDevice();
  const task = pdfjsLib.getDocument({
    data: bytes,
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/',
    iccUrl: '/pdfjs/iccs/',
    // A picture bigger than this is shown scaled down (in bytes: 4 a pixel).
    canvasMaxAreaInBytes: pictureAreaCap(device) * 4,
  });
  const doc = await task.promise;
  const pixelCap = canvasPixelCap(device);

  // Every page operation runs through `op`, which waits while the document is
  // tidied and tidies it when a run of operations ends (see the top of the file).
  let active = 0;
  let since = 0;
  let idle = 0;
  let tidying: Promise<void> | null = null;
  const tidy = () => {
    if (active || tidying) return;
    since = 0;
    tidying = doc
      .cleanup()
      .catch(() => {}) // a page still drawing: it is tidied next time
      .finally(() => { tidying = null; });
  };
  async function op<T>(fn: () => Promise<T>): Promise<T> {
    while (tidying) await tidying;
    active++;
    clearTimeout(idle);
    try {
      return await fn();
    } finally {
      active--;
      since++;
      if (active === 0) {
        if (since >= TIDY_LONG_RUN) tidy();
        else if (since >= TIDY_AFTER) idle = window.setTimeout(tidy, 800);
      }
    }
  }

  const rotationOf = (intrinsic: number, extra: number) => (((intrinsic + extra) % 360) + 360) % 360;

  return {
    pageCount: doc.numPages,

    render(pageIndex, canvas, maxPx, extraRotation) {
      const gen = claim(canvas); // before anything waits: the newest render of a canvas wins
      return op(async () => {
        const page = await doc.getPage(pageIndex + 1);
        try {
          const rotation = rotationOf(page.rotate, extraRotation);
          const unit = page.getViewport({ scale: 1, rotation });
          const scale = maxPx / Math.max(unit.width, unit.height);
          const viewport = page.getViewport({ scale, rotation });
          await paint(page, canvas, viewport, gen, () => {
            canvas.width = Math.max(1, Math.ceil(viewport.width));
            canvas.height = Math.max(1, Math.ceil(viewport.height));
          });
        } finally {
          page.cleanup();
        }
      });
    },

    renderPage(pageIndex, canvas, { scale, rotate = 0, dpr, forms = false, sized }) {
      const gen = claim(canvas);
      return op(async () => {
        const page = await doc.getPage(pageIndex + 1);
        try {
          const rotation = rotationOf(page.rotate, rotate);
          const unit = page.getViewport({ scale: 1, rotation });
          const screen = Math.min(Math.max(dpr, 1), 3);
          const cssScale = wholePixels(scale(unit.width, unit.height), unit.width, screen);
          // Sharp on the screen, but never past the canvas cap: a page zoomed far is drawn a little softer instead.
          const renderScale = cappedScale(unit.width, unit.height, cssScale * screen, pixelCap);
          const pixelRatio = renderScale / cssScale;
          const viewport = page.getViewport({ scale: renderScale, rotation });
          // CSS-space viewport for screen<->PDF coordinate conversion (annotations).
          const cssViewport = page.getViewport({ scale: cssScale, rotation });
          const view: PageView = {
            cssWidth: unit.width * cssScale,
            cssHeight: unit.height * cssScale,
            scale: cssScale,
            pixelRatio,
            toPdf: (x: number, y: number) => {
              const [px, py] = cssViewport.convertToPdfPoint(x, y);
              return [px, py] as [number, number];
            },
            toView: (px: number, py: number) => {
              const [x, y] = cssViewport.convertToViewportPoint(px, py);
              return [x, y] as [number, number];
            },
          };
          const resize = () => {
            // Whole pixels, each one a pixel of the screen (the hundredth is for rounding errors).
            canvas.width = Math.max(1, Math.floor(viewport.width + 0.01));
            canvas.height = Math.max(1, Math.floor(viewport.height + 0.01));
            canvas.style.width = canvas.width / pixelRatio + 'px';
            canvas.style.height = canvas.height / pixelRatio + 'px';
          };
          await paint(page, canvas, viewport, gen, () => (sized ? sized(view, resize) : resize()), forms);
          return view;
        } finally {
          page.cleanup();
        }
      });
    },

    text(pageIndex) {
      return op(async () => {
        const page = await doc.getPage(pageIndex + 1);
        try {
          return pageText((await page.getTextContent()).items);
        } finally {
          page.cleanup();
        }
      });
    },

    words(pageIndex) {
      return op(async () => {
        const page = await doc.getPage(pageIndex + 1);
        try {
          return wordsOf((await page.getTextContent()).items, pageIndex);
        } finally {
          page.cleanup();
        }
      });
    },

    labels(pageIndex) {
      return op(async () => {
        const page = await doc.getPage(pageIndex + 1);
        try {
          return await labelsOf(page);
        } finally {
          page.cleanup();
        }
      });
    },

    bookmarks() {
      return op(() => bookmarksOf(doc));
    },

    pageImage(pageIndex) {
      return op(() => pageImage(pageIndex));
    },

    redactedImage(pageIndex, boxes) {
      return op(() => redactedImage(pageIndex, boxes));
    },

    isBlack(pageIndex, boxes) {
      return op(() => isBlack(pageIndex, boxes));
    },

    frame(pageIndex) {
      return op(async () => {
        const page = await doc.getPage(pageIndex + 1);
        const [a, b, c, d] = page.view;
        return { view: [a!, b!, c!, d!] as [number, number, number, number], rotate: page.rotate };
      });
    },

    destroy() {
      clearTimeout(idle);
      task.destroy();
    },
  };

  /** Draw a page off the screen for `use`, then let the browser free the pixels at once. */
  async function drawFor<T>(
    pageIndex: number,
    scaleFor: (width: number, height: number) => number,
    annotationMode: number,
    use: (canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, viewport: pdfjsLib.PageViewport) => T | Promise<T>,
  ): Promise<T> {
    const page = await doc.getPage(pageIndex + 1);
    const canvas = document.createElement('canvas');
    try {
      const unit = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: scaleFor(unit.width, unit.height) });
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      // The print intent draws without requestAnimationFrame, so this carries
      // on while the tab is in the background.
      await page.render({ canvas, viewport, intent: 'print', annotationMode }).promise;
      return await use(canvas, canvas.getContext('2d', { willReadFrequently: true })!, viewport);
    } finally {
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
    }
  }

  function pageImage(pageIndex: number): Promise<{ image: Uint8Array; dpi: number }> {
    return drawFor(pageIndex, ocrScale, pdfjsLib.AnnotationMode.DISABLE, ({ width, height }, ctx, viewport) => ({
      image: greyPgm(ctx.getImageData(0, 0, width, height).data, width, height),
      dpi: viewport.scale * 72,
    }));
  }

  function redactedImage(pageIndex: number, boxes: readonly Box[]): Promise<{ jpeg: Uint8Array; image: Uint8Array; dpi: number }> {
    return drawFor(pageIndex, ocrScale, pdfjsLib.AnnotationMode.ENABLE, async (canvas, ctx, viewport) => {
      const paint = (colour: string) => {
        ctx.fillStyle = colour;
        for (const [x1, y1, x2, y2] of boxes.map((b) => pixelsOf(viewport, b))) {
          // Whole pixels, one more on every side: no half-covered edge of a letter.
          const left = Math.floor(x1) - 1;
          const top = Math.floor(y1) - 1;
          ctx.fillRect(left, top, Math.ceil(x2) + 1 - left, Math.ceil(y2) + 1 - top);
        }
      };
      // OCR reads the page with the marks blank: a black box can be read as a
      // letter, which would look like text left under a mark.
      paint('#fff');
      const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const image = greyPgm(rgba, canvas.width, canvas.height);
      paint('#000');
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
      if (!blob) throw new Error(engineText('noPicture'));
      return { jpeg: new Uint8Array(await blob.arrayBuffer()), image, dpi: viewport.scale * 72 };
    });
  }

  function isBlack(pageIndex: number, boxes: readonly Box[]): Promise<boolean> {
    // Large enough for the thinnest mark to be a few pixels wide.
    const thinnest = Math.min(...boxes.map(([x1, y1, x2, y2]) => Math.min(x2 - x1, y2 - y1)));
    const scaleFor = (w: number, h: number) => Math.min(ocrScale(w, h), cappedScale(w, h, Math.max(1, 5 / thinnest), pixelCap));
    return drawFor(pageIndex, scaleFor, pdfjsLib.AnnotationMode.ENABLE, ({ width, height }, ctx, viewport) =>
      darkAt(ctx.getImageData(0, 0, width, height).data, width, height, boxes.map((b) => pixelsOf(viewport, b))));
  }
}

/** A box of the page (PDF user space) in the pixels of a drawing of it, left and top first. */
function pixelsOf(viewport: pdfjsLib.PageViewport, [x1, y1, x2, y2]: Box): Box {
  const [ax, ay] = viewport.convertToViewportPoint(x1, y1) as [number, number];
  const [bx, by] = viewport.convertToViewportPoint(x2, y2) as [number, number];
  return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
}
