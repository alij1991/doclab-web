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
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { pageText } from './textExtract';
import { wordsOf, type Word } from './pageWords';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export interface ThumbDoc {
  pageCount: number;
  /** Rail thumbnail: render page `pageIndex` (0-based) into `canvas`, fit to
   *  `maxPx` on the long edge, with `extraRotation` added to intrinsic rotation. */
  render(pageIndex: number, canvas: HTMLCanvasElement, maxPx: number, extraRotation: number): Promise<void>;
  /** Big main view: fit the WHOLE page inside the available box (availW x availH)
   *  times `zoom`, rendered at device resolution (DPR-aware) and sized via canvas.style.
   *  Returns the displayed size plus screen<->PDF coordinate converters
   *  (CSS px in the displayed page <-> PDF user-space points), which account
   *  for rotation and zoom — used by the annotation layer. */
  renderFit(
    pageIndex: number,
    canvas: HTMLCanvasElement,
    availW: number,
    availH: number,
    zoom: number,
    extraRotation: number,
    dpr: number,
    /** Leave form fields off the canvas (the Fill form tool draws its own inputs there). */
    forms?: boolean,
  ): Promise<PageView>;
  /** Visible box (crop ∩ media, user space) and intrinsic /Rotate of a page. */
  frame(pageIndex: number): Promise<{ view: [number, number, number, number]; rotate: number }>;
  /** The page's text, as plain lines (see textExtract.pageText). */
  text(pageIndex: number): Promise<string>;
  /** The page's words with their places on the page, for Compare (see pageWords.wordsOf). */
  words(pageIndex: number): Promise<Word[]>;
  destroy(): void;
}

export interface PageView {
  cssWidth: number;
  cssHeight: number;
  /** CSS px per PDF point (for converting stroke widths). */
  scale: number;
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

export async function openForThumbs(bytes: ArrayBuffer): Promise<ThumbDoc> {
  const task = pdfjsLib.getDocument({
    data: bytes,
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/',
    iccUrl: '/pdfjs/iccs/',
  });
  const doc = await task.promise;

  const rotationOf = (intrinsic: number, extra: number) => (((intrinsic + extra) % 360) + 360) % 360;

  return {
    pageCount: doc.numPages,

    async render(pageIndex, canvas, maxPx, extraRotation) {
      const gen = claim(canvas);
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
    },

    async renderFit(pageIndex, canvas, availW, availH, zoom, extraRotation, dpr, forms = false) {
      const gen = claim(canvas);
      const page = await doc.getPage(pageIndex + 1);
      try {
        const rotation = rotationOf(page.rotate, extraRotation);
        const unit = page.getViewport({ scale: 1, rotation });
        // Fit the WHOLE page inside the available box (contain), then apply zoom.
        const fit = Math.min(availW / unit.width, availH / unit.height);
        const cssScale = Math.max(0.02, fit * zoom);
        const dispW = unit.width * cssScale;
        const dispH = unit.height * cssScale;
        const renderScale = cssScale * Math.min(Math.max(dpr, 1), 2);
        const viewport = page.getViewport({ scale: renderScale, rotation });
        // CSS-space viewport for screen<->PDF coordinate conversion (annotations).
        const cssViewport = page.getViewport({ scale: cssScale, rotation });
        await paint(page, canvas, viewport, gen, () => {
          canvas.width = Math.max(1, Math.ceil(viewport.width));
          canvas.height = Math.max(1, Math.ceil(viewport.height));
          canvas.style.width = Math.round(dispW) + 'px';
          canvas.style.height = Math.round(dispH) + 'px';
        }, forms);
        return {
          cssWidth: dispW,
          cssHeight: dispH,
          scale: cssScale,
          toPdf: (x: number, y: number) => {
            const [px, py] = cssViewport.convertToPdfPoint(x, y);
            return [px, py] as [number, number];
          },
          toView: (px: number, py: number) => {
            const [x, y] = cssViewport.convertToViewportPoint(px, py);
            return [x, y] as [number, number];
          },
        };
      } finally {
        page.cleanup();
      }
    },

    async text(pageIndex) {
      const page = await doc.getPage(pageIndex + 1);
      try {
        return pageText((await page.getTextContent()).items);
      } finally {
        page.cleanup();
      }
    },

    async words(pageIndex) {
      const page = await doc.getPage(pageIndex + 1);
      try {
        return wordsOf((await page.getTextContent()).items, pageIndex);
      } finally {
        page.cleanup();
      }
    },

    async frame(pageIndex) {
      const page = await doc.getPage(pageIndex + 1);
      const [a, b, c, d] = page.view;
      return { view: [a!, b!, c!, d!], rotate: page.rotate };
    },

    destroy() {
      task.destroy();
    },
  };
}
