import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFNumber,
  PDFPage,
  PDFRef,
  PDFHexString,
  PDFName,
  PDFString,
  StandardFonts,
  type PDFFont,
  LineCapStyle,
  concatTransformationMatrix,
  degrees,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
  rgb,
} from '@cantoo/pdf-lib';
import { zipSync } from 'fflate';
import { dropStaleXrefs, inspect, type PdfInfo } from './pdfInspect';
import { jpegOrientation, orientationMatrix, swapsSides } from './exif';
import { textProblem } from './winAnsi';
import { canEditInPlace } from './composePlan';
import { resolvePageLinks, sanitizeForCopy } from './pdfPrune';
import { applyFormValues, readForm, type FieldValue, type FormInfo } from './pdfForms';
import { STAMP_SPOTS, batesNumber, fillTokens, type HeaderFooterOpts } from './stampText';
import { compressPdf, removeUnreachable, type CompressLevel, type CompressResult, type CompressStage } from './pdfCompress';
import { redactInto, type RedactedPage } from './pdfRedact';
import { addComments, isComment, takeOwnComments } from './pdfAnnots';
import { cleanPhoto, detectPage } from './scanCodec';
import type { Quad, ScanMode } from './scanClean';
import { browserCodec } from './imageCodec';
import { compareWords as matchWords } from './compareMatch';
import type { Change } from './compareText';

// Pages that could not be cleaned during the last subset copy (Delete,
// Extract, Split), for the interface to mention. Read with copyWarnings().
let lastCopyWarnings: string[] = [];
import { displayRectToUser, displaySize, toUser, uprightImageMatrix, userTextAngle } from './pageGeometry';
import { pageFrame } from './pageFrame';
import { addTextLayersTo, type TextLayer } from './ocrLayer';

// The PDF operations behind every tool. They run inside the Web Worker
// (pdf.worker.ts), OFF the main thread, so big jobs never freeze the UI; this
// module has no worker or DOM dependencies so the same code runs in Node tests.
// Privacy: bytes are processed here, in the browser, and never sent anywhere.
//
// Every output except the in-place stamps is assembled from copied pages, so
// document-level structures (forms, bookmarks, attachments, page labels,
// metadata, tags) are NOT carried over. pdfInspect.analyze() detects them so
// each tool can say so before the user downloads anything.

export type { PdfInfo, Loss, OpenProblem } from './pdfInspect';
export type { FieldValue, FormField, FormInfo, FormWidget } from './pdfForms';
export type { BatesOpts, HeaderFooterOpts, StampSpot } from './stampText';
export { batesNumber, fillTokens } from './stampText';
export type { CompressLevel, CompressResult, CompressStage } from './pdfCompress';
export type { Change, Word } from './compareText';
export type { TextLayer } from './ocrLayer';
export type { RedactedPage } from './pdfRedact';
export type { Quad, ScanMode } from './scanClean';

const PRODUCER = 'DocLab Web — https://doc-lab.net';

export interface MergeFile {
  name: string;
  bytes: ArrayBuffer;
  /** Set when analyze() was asked to keep this file parsed (Merge parses each file once). */
  key?: string;
}

// Documents analyze() parsed and was asked to keep, by caller-chosen key.
// Merge reuses them instead of parsing every file a second time; forget()
// releases one when its file leaves the list.
const kept = new Map<string, PDFDocument>();

export interface ImageItem {
  name: string;
  bytes: ArrayBuffer;
  kind: 'jpg' | 'png';
  /** Scan clean-up: cut the page out (corners in the photo's pixels as shown, null for all of it,
   *  'auto' to find them here), straighten it and clean it. */
  clean?: { mode: ScanMode; corners: Quad | null | 'auto' };
}

export interface SplitResult {
  /** 'pdf' when a single group (one file); 'zip' when many. */
  kind: 'pdf' | 'zip';
  filename: string;
  bytes: Uint8Array;
  parts: number;
}

export interface ComposeSource {
  id: string;
  bytes: ArrayBuffer;
}

export interface ComposePage {
  /** Which source the page comes from. */
  sourceId: string;
  /** 0-based page index within that source (may repeat = duplicate). */
  index: number;
  /** Extra clockwise rotation in degrees, added to the page's own rotation. */
  rotate: number;
}

export interface PageNumberOpts {
  /** "top|bottom" + "-left|-center|-right", e.g. "bottom-center". */
  position: string;
  start: number;
  size: number;
  format: 'plain' | 'withTotal';
}

/** Margin between a stamped line and the edge of the page as shown, in points. */
const STAMP_MARGIN = 28;

/**
 * Draw one line of text at a spot of the page AS SHOWN: placement follows the
 * visible (crop) box and the text is turned with the page's /Rotate, so it
 * reads upright on rotated and cropped pages. Text wider than the space
 * between the margins is made smaller to fit.
 */
function stampAt(p: PDFPage, font: PDFFont, spot: string, text: string, size: number): void {
  const { box, rot } = pageFrame(p);
  const { width, height } = displaySize(box, rot);
  const room = Math.max(10, width - 2 * STAMP_MARGIN);
  let s = size;
  let tw = font.widthOfTextAtSize(text, s);
  if (tw > room) { s = Math.max(4, (s * room) / tw); tw = font.widthOfTextAtSize(text, s); }
  let dx = (width - tw) / 2;
  if (spot.includes('right')) dx = width - tw - STAMP_MARGIN;
  else if (spot.includes('left')) dx = STAMP_MARGIN;
  const baseline = spot.includes('top') ? STAMP_MARGIN + s : height - STAMP_MARGIN; // from the top, as shown
  const [x, y] = toUser(box, rot, dx, baseline);
  p.drawText(text, { x, y, size: s, font, color: rgb(0.1, 0.1, 0.12), rotate: degrees(userTextAngle(0, rot)) });
}

/** Password protection for a download. */
export interface ProtectOpts {
  /** Needed to open the file. */
  password: string;
  /** Requests readers honour or not: no printing, no copying, no changes. */
  noPrinting?: boolean;
  noCopying?: boolean;
  noChanges?: boolean;
}

/** A long random owner password nobody needs to know: it only guards the
 *  permission flags, which anyone holding the open password can't then lift
 *  with an ordinary reader. */
function randomOwnerPassword(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Crop: how much to trim from each edge of the page AS SHOWN, in points. */
export interface CropTrim { top: number; right: number; bottom: number; left: number }

export interface CropOpts {
  /** 0-based pages to change. */
  pages: number[];
  /** Trim these margins. Without it, the pages show their whole media box again. */
  trim?: CropTrim;
}

/** The smallest side, in points, a crop may leave (about 6 mm). */
export const MIN_CROP_SIDE = 18;

export interface WatermarkOpts {
  text: string;
  size: number;
  opacity: number;
}

// Annotations — all geometry in PDF user space (points, origin bottom-left),
// rgb channels 0..1. The editor maps screen points via pdf.js convertToPdfPoint.
export type Annot =
  | { kind: 'ink'; points: number[]; rgb: [number, number, number]; width: number } // flat [x0,y0,x1,y1,...]
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; rgb: [number, number, number]; width: number }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; rgb: [number, number, number]; width: number }
  | { kind: 'highlight'; x: number; y: number; w: number; h: number; rgb: [number, number, number]; opacity: number }
  | { kind: 'text'; x: number; y: number; text: string; size: number; rgb: [number, number, number] }
  // Signature / stamped image. `data` = raw PNG bytes (always PNG; the editor
  // normalizes draw/type/JPG to PNG). (x,y) is the box's bottom-left corner in
  // PDF points, identical to the 'rect' convention. `key` identifies the
  // editor's decoded-Image cache and is ignored by the worker.
  | { kind: 'image'; x: number; y: number; w: number; h: number; data: Uint8Array; key: string };

/** Open a document to modify IN PLACE: pdf-lib's default load rewrites Creator
 *  and dates, so metadata updating is off and only Producer + ModDate change. */
async function openInPlace(bytes: ArrayBuffer): Promise<PDFDocument> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  dropStaleXrefs(doc);
  doc.setProducer(PRODUCER);
  doc.setModificationDate(new Date());
  return doc;
}

/** A new, empty output document stamped as made by DocLab. */
async function newOutput(): Promise<PDFDocument> {
  const out = await PDFDocument.create();
  out.setCreator('DocLab Web');
  out.setProducer(PRODUCER);
  return out;
}

/**
 * Carry the document properties a reader shows (title, author, subject,
 * keywords) and the document language into a rebuilt output, so an edit does
 * not silently strip them. Best effort: an unreadable property is skipped.
 */
export function carryInfo(from: PDFDocument, to: PDFDocument): void {
  const copy = (read: () => string | undefined, write: (v: string) => void) => {
    try {
      const v = read();
      if (v && v.trim()) write(v);
    } catch {
      /* unreadable property: skip it */
    }
  };
  copy(() => from.getTitle(), (v) => to.setTitle(v));
  copy(() => from.getAuthor(), (v) => to.setAuthor(v));
  copy(() => from.getSubject(), (v) => to.setSubject(v));
  copy(() => from.getKeywords(), (v) => to.setKeywords([v]));
  try {
    const lang = from.catalog.lookup(PDFName.of('Lang'));
    if (lang instanceof PDFString || lang instanceof PDFHexString) to.catalog.set(PDFName.of('Lang'), lang);
  } catch {
    /* no language */
  }
}

/**
 * Make `pages` the document's page list, in this order, as one flat page
 * tree under the existing root. Attributes a page inherited from an
 * intermediate node (Resources, MediaBox, CropBox, Rotate) are copied onto the
 * page first, and the old intermediate nodes are dropped. Page objects keep
 * their identity, so bookmarks, links and form widgets still point at them.
 * (pdf-lib cannot re-add pages once its page tree has been emptied.)
 */
function setPageOrder(doc: PDFDocument, pages: PDFPage[]): void {
  const ctx = doc.context;
  const rootRef = doc.catalog.get(PDFName.of('Pages'));
  if (!(rootRef instanceof PDFRef)) throw new Error('This PDF has no usable page tree.');
  const root = ctx.lookup(rootRef, PDFDict);
  // Intermediate nodes of the old tree, to delete once nothing points at them.
  const old: PDFRef[] = [];
  const walk = (node: PDFDict) => {
    const kids = node.lookup(PDFName.of('Kids'));
    if (!(kids instanceof PDFArray)) return;
    for (let i = 0; i < kids.size(); i++) {
      const ref = kids.get(i);
      const kid = ref instanceof PDFRef ? ctx.lookup(ref) : undefined;
      if (ref instanceof PDFRef && kid instanceof PDFDict && kid.get(PDFName.of('Type')) === PDFName.of('Pages')) {
        old.push(ref);
        walk(kid);
      }
    }
  };
  walk(root);
  for (const page of pages) {
    for (const key of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
      const name = PDFName.of(key);
      if (page.node.has(name)) continue;
      const inherited = page.node.getInheritableAttribute(name);
      if (inherited !== undefined) page.node.set(name, inherited);
    }
    page.node.setParent(rootRef);
  }
  root.set(PDFName.of('Kids'), ctx.obj(pages.map((p) => p.ref)));
  root.set(PDFName.of('Count'), PDFNumber.of(pages.length));
  for (const ref of old) ctx.delete(ref);
  // pdf-lib caches the page list; it must be recomputed from the new tree.
  const internals = doc as unknown as { pageCache?: { invalidate(): void }; pageCount?: number };
  internals.pageCache?.invalidate();
  internals.pageCount = undefined;
}

/** The in-place half of compose(): rotate, reorder and insert pages of `main`
 *  itself. No page of `main` is removed, so nothing it references is lost. */
async function composeInPlace(
  main: PDFDocument,
  mainId: string,
  docs: Map<string, PDFDocument>,
  pages: ComposePage[],
): Promise<Uint8Array> {
  const original = main.getPages();
  // Pages from other files are copied in, one batch per file.
  const wanted = new Map<string, number[]>();
  for (const p of pages) if (p.sourceId !== mainId) (wanted.get(p.sourceId) ?? wanted.set(p.sourceId, []).get(p.sourceId)!).push(p.index);
  const copied = new Map<string, Map<number, PDFPage>>();
  for (const [sid, idxs] of wanted) {
    const list = await main.copyPages(docs.get(sid)!, idxs);
    copied.set(sid, new Map(idxs.map((ix, k) => [ix, list[k]!])));
  }
  const slots = pages.map((p) => (p.sourceId === mainId ? original[p.index]! : copied.get(p.sourceId)!.get(p.index)!));
  pages.forEach((p, k) => {
    const extra = ((p.rotate % 360) + 360) % 360;
    if (extra) slots[k]!.setRotation(degrees((((slots[k]!.getRotation().angle + extra) % 360) + 360) % 360));
  });
  // Rebuild the page order only when it changed or pages were added.
  const unchanged = slots.length === original.length && slots.every((pg, k) => pg === original[k]);
  if (!unchanged) setPageOrder(main, slots);
  dropStaleXrefs(main);
  main.setProducer(PRODUCER);
  main.setModificationDate(new Date());
  return main.save();
}

export const api = {
  /** Can the file be opened, and what would an export drop? With `keepAs`, the
   *  parsed document is kept for a later merge() of the same file. */
  async analyze(bytes: ArrayBuffer, keepAs?: string, password?: string): Promise<PdfInfo> {
    const { info, doc } = await inspect(bytes, password);
    if (keepAs && doc && !info.problem) kept.set(keepAs, doc);
    return info;
  },

  /** Release a document kept by analyze(). */
  forget(key: string): void {
    kept.delete(key);
  },

  /** Merge PDFs, in order, into one. */
  async merge(files: MergeFile[]): Promise<Uint8Array> {
    const out = await newOutput();
    for (const [i, f] of files.entries()) {
      const src = (f.key && kept.get(f.key)) || (await PDFDocument.load(f.bytes, { updateMetadata: false }));
      if (i === 0) carryInfo(src, out);
      const copied = await out.copyPages(src, src.getPageIndices());
      for (const page of copied) out.addPage(page);
    }
    return out.save();
  },

  /** Build a PDF from images, one image per page. Each page is sized so its
   *  long edge is `longEdgePt` (default 792pt = US Letter long edge),
   *  preserving the image's aspect ratio; the image fills the page. A JPEG's
   *  EXIF orientation is applied, so a portrait phone photo gives a portrait
   *  page (the original JPEG bytes are kept; only the placement turns). */
  async imagesToPdf(images: ImageItem[], longEdgePt = 792): Promise<Uint8Array> {
    if (images.length === 0) throw new Error('No images to convert.');
    const out = await newOutput();
    for (const img of images) {
      if (img.clean) {
        // A cleaned-up photo: upright already, sized from the straightened page.
        const corners = img.clean.corners === 'auto' ? (await detectPage(img.bytes)).corners : img.clean.corners;
        const c = await cleanPhoto(img.bytes, img.clean.mode, corners);
        const scale = longEdgePt / Math.max(c.w, c.h);
        const page = out.addPage([c.w * scale, c.h * scale]);
        const ref = c.kind === 'jpg'
          ? (await out.embedJpg(c.bytes)).ref
          : out.context.register(out.context.flateStream(c.bits, { Type: 'XObject', Subtype: 'Image', Width: c.w, Height: c.h, ColorSpace: 'DeviceGray', BitsPerComponent: 1 }));
        const name = page.node.newXObject('Scan', ref);
        page.pushOperators(pushGraphicsState(), concatTransformationMatrix(c.w * scale, 0, 0, c.h * scale, 0, 0), drawObject(name), popGraphicsState());
        continue;
      }
      let embedded;
      try {
        embedded = img.kind === 'png' ? await out.embedPng(img.bytes) : await out.embedJpg(img.bytes);
      } catch {
        throw new Error(`“${img.name}” couldn't be added: it isn't a readable ${img.kind === 'png' ? 'PNG' : 'JPG'} image.`);
      }
      const { width: iw, height: ih } = embedded.scale(1);
      const orientation = img.kind === 'jpg' ? jpegOrientation(new Uint8Array(img.bytes)) : 1;
      // Displayed size: a quarter turn swaps width and height.
      const dw = swapsSides(orientation) ? ih : iw;
      const dh = swapsSides(orientation) ? iw : ih;
      const scale = longEdgePt / (Math.max(dw, dh) || 1);
      const w = dw * scale;
      const h = dh * scale;
      const page = out.addPage([w, h]);
      if (orientation === 1) {
        page.drawImage(embedded, { x: 0, y: 0, width: w, height: h });
      } else {
        const name = page.node.newXObject('Image', embedded.ref);
        page.pushOperators(
          pushGraphicsState(),
          concatTransformationMatrix(...orientationMatrix(orientation, w, h)),
          drawObject(name),
          popGraphicsState(),
        );
      }
    }
    return out.save();
  },

  /** Split a PDF into one output file per group of 0-based page indices.
   *  One group -> a single PDF; many groups -> a .zip of PDFs. `baseName` is
   *  the original filename without extension, used to name the outputs. */
  async splitPdf(bytes: ArrayBuffer, groups: number[][], baseName: string): Promise<SplitResult> {
    const src = await PDFDocument.load(bytes);
    const total = src.getPageCount();
    const valid = groups
      .map((g) => g.filter((i) => i >= 0 && i < total))
      .filter((g) => g.length > 0);
    if (valid.length === 0) throw new Error('No valid pages to split.');

    const base = baseName || 'document';
    const pad = String(valid.length).length;
    // Cut what would drag other pages' content into a part (links, shared
    // resources, form-field chains); links between pages of a part are kept.
    lastCopyWarnings = sanitizeForCopy(src, valid.flat());

    const buildPdf = async (indices: number[]): Promise<Uint8Array> => {
      const out = await newOutput();
      carryInfo(src, out);
      const copied = await out.copyPages(src, indices);
      for (const page of copied) out.addPage(page);
      resolvePageLinks(out, copied, (_from, target) => {
        const k = indices.indexOf(target);
        return k >= 0 ? k : undefined;
      });
      return out.save();
    };

    if (valid.length === 1) {
      return { kind: 'pdf', filename: `${base}-split.pdf`, bytes: await buildPdf(valid[0]!), parts: 1 };
    }

    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < valid.length; i++) {
      const part = String(i + 1).padStart(pad, '0');
      files[`${base}-part-${part}.pdf`] = await buildPdf(valid[i]!);
    }
    const zipped = zipSync(files, { level: 0 }); // PDFs are already compressed; store-only is fast
    return { kind: 'zip', filename: `${base}-split.zip`, bytes: zipped, parts: valid.length };
  },

  /** Compose a PDF from an explicit ordered page list drawn from one OR MORE
   *  source PDFs: reorder, per-page rotation, deletions (pages omitted),
   *  duplicates (a page appearing twice), and merge/insert (pages from other
   *  sources). Refuses to produce an empty document.
   *
   *  `preserve` names the opened file. When none of its pages was removed or
   *  duplicated (composePlan.canEditInPlace), that file is edited IN PLACE, so
   *  its forms, bookmarks, attachments, page labels, tags and metadata survive;
   *  otherwise a new document is built from copied pages. */
  async compose(sources: ComposeSource[], pages: ComposePage[], preserve?: string): Promise<Uint8Array> {
    const docs = new Map<string, PDFDocument>();
    for (const s of sources) docs.set(s.id, await PDFDocument.load(s.bytes, { updateMetadata: false }));

    const valid = pages.filter((p) => {
      const d = docs.get(p.sourceId);
      return d != null && p.index >= 0 && p.index < d.getPageCount();
    });
    if (valid.length === 0) throw new Error('Keep at least one page.');

    const main = preserve ? docs.get(preserve) : undefined;
    if (main && canEditInPlace(preserve!, main.getPageCount(), valid)) {
      return composeInPlace(main, preserve!, docs, valid);
    }

    const out = await newOutput();
    carryInfo(docs.get(valid[0]!.sourceId)!, out);

    // Pages are left out or repeated: cut what would drag left-out pages'
    // content along (links, shared resources, form-field chains) first.
    lastCopyWarnings = [];
    const keep = new Map<string, number[]>();
    for (const p of valid) (keep.get(p.sourceId) ?? keep.set(p.sourceId, []).get(p.sourceId)!).push(p.index);
    for (const [sid, idxs] of keep) lastCopyWarnings.push(...sanitizeForCopy(docs.get(sid)!, idxs));

    // Copy in order. Batch consecutive pages from the same source so pdf-lib
    // can share its copy context, while still honoring arbitrary interleaving.
    const outPages: PDFPage[] = [];
    let i = 0;
    while (i < valid.length) {
      const sourceId = valid[i]!.sourceId;
      let j = i;
      while (j < valid.length && valid[j]!.sourceId === sourceId) j++;
      const run = valid.slice(i, j);
      const copied = await out.copyPages(docs.get(sourceId)!, run.map((p) => p.index));
      copied.forEach((page, k) => {
        const extra = (((run[k]!.rotate % 360) + 360) % 360);
        if (extra) page.setRotation(degrees(((page.getRotation().angle + extra) % 360 + 360) % 360));
        out.addPage(page);
        outPages.push(page);
      });
      i = j;
    }
    // Links to pages that are still in the output point at them again.
    resolvePageLinks(out, outPages, (from, target) => {
      const src = valid[from]!.sourceId;
      const k = valid.findIndex((p) => p.sourceId === src && p.index === target);
      return k >= 0 ? k : undefined;
    });
    return out.save();
  },

  /** Stamp a page number on every page. Position is one of
   *  top/bottom + left/center/right OF THE PAGE AS SHOWN: placement follows
   *  the visible (crop) box and the text is turned with the page's /Rotate,
   *  so numbers read upright on rotated and cropped pages. "n / N" shows the
   *  last number as N (start 5 on ten pages ends "14 / 14"). */
  async addPageNumbers(bytes: ArrayBuffer, opts: PageNumberOpts): Promise<Uint8Array> {
    const doc = await openInPlace(bytes);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const pages = doc.getPages();
    const size = opts.size > 0 ? opts.size : 11;
    const first = Number.isFinite(opts.start) ? Math.trunc(opts.start) : 1;
    const last = first + pages.length - 1;
    pages.forEach((p, i) => {
      const n = first + i;
      stampAt(p, font, opts.position, opts.format === 'withTotal' ? `${n} / ${last}` : `${n}`, size);
    });
    return doc.save();
  },

  /** Stamp headers, footers and Bates numbers on every page (see
   *  HeaderFooterOpts). Two lines may not share a spot. */
  async addHeaderFooter(bytes: ArrayBuffer, opts: HeaderFooterOpts): Promise<Uint8Array> {
    const lines = STAMP_SPOTS.filter((s) => opts.spots[s]?.trim()).map((spot) => ({ spot, template: opts.spots[spot]!.trim() }));
    if (opts.bates) {
      if (lines.some((l) => l.spot === opts.bates!.spot)) throw new Error('The Bates number and another line are in the same place. Move one of them.');
    }
    if (lines.length === 0 && !opts.bates) throw new Error('Type a header or footer first.');
    const doc = await openInPlace(bytes);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const pages = doc.getPages();
    const size = opts.size > 0 ? Math.min(opts.size, 72) : 10;
    const first = Number.isFinite(opts.start) ? Math.trunc(opts.start) : 1;
    const last = first + pages.length - 1;
    pages.forEach((p, i) => {
      for (const l of lines) {
        const text = fillTokens(l.template, first + i, last, opts.date);
        const problem = textProblem(text);
        if (problem) throw new Error(problem);
        stampAt(p, font, l.spot, text, size);
      }
      if (opts.bates) stampAt(p, font, opts.bates.spot, batesNumber(opts.bates, i), size);
    });
    return doc.save();
  },

  /** The fillable fields of a form, for the Fill form tool. */
  async formInfo(bytes: ArrayBuffer): Promise<FormInfo> {
    return readForm(bytes);
  },

  /** Fill form fields by name and, if asked, flatten the form into the pages
   *  so the answers can no longer be changed. */
  async fillForm(bytes: ArrayBuffer, values: Record<string, FieldValue>, flatten: boolean): Promise<Uint8Array> {
    for (const v of Object.values(values)) {
      for (const t of Array.isArray(v) ? v : typeof v === 'string' ? [v] : []) {
        // Line breaks are fine in multi-line fields; each line must be writable.
        for (const line of t.split(/\r\n|\r|\n/)) {
          const problem = textProblem(line);
          if (problem) throw new Error(problem);
        }
      }
    }
    const doc = await openInPlace(bytes);
    applyFormValues(doc, values, flatten);
    return doc.save({ updateFieldAppearances: false }); // drawn already, with the right sizes
  },

  /** Stamp a translucent text watermark across the middle of every page, along
   *  the shown page's rising diagonal, centred on its visible (crop) box. With
   *  no size given, the text is sized to fit within the page. */
  async addWatermark(bytes: ArrayBuffer, opts: WatermarkOpts): Promise<Uint8Array> {
    const doc = await openInPlace(bytes);
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    const pages = doc.getPages();
    const text = (opts.text || 'DRAFT').slice(0, 80);
    const problem = textProblem(text);
    if (problem) throw new Error(problem);
    const opacity = Math.min(0.9, Math.max(0.03, opts.opacity || 0.18));
    const unit = font.widthOfTextAtSize(text, 1) || 1;
    for (const p of pages) {
      const { box, rot } = pageFrame(p);
      const { width, height } = displaySize(box, rot);
      const shownAngle = (Math.atan2(height, width) * 180) / Math.PI;
      const size = opts.size > 0 ? opts.size : Math.min(Math.max(28, Math.min(width, height) * 0.16), (0.8 * Math.hypot(width, height)) / unit);
      const tw = unit * size;
      // Put the text's visual centre (half its width along the baseline, about
      // a third of the size above it) on the centre of the visible box.
      const angle = userTextAngle(shownAngle, rot);
      const t = (angle * Math.PI) / 180;
      const mid = size * 0.35;
      const cx = (box[0] + box[2]) / 2;
      const cy = (box[1] + box[3]) / 2;
      const x = cx - (Math.cos(t) * (tw / 2) - Math.sin(t) * mid);
      const y = cy - (Math.sin(t) * (tw / 2) + Math.cos(t) * mid);
      p.drawText(text, { x, y, size, font, color: rgb(0.5, 0.5, 0.56), opacity, rotate: degrees(angle) });
    }
    return doc.save();
  },

  /** Annotations onto pages. `perPage[i]` is the annotation list for output
   *  page i (PDF user-space coords). With `asComments`, drawings, highlights,
   *  boxes, lines and text become standard PDF comments others can edit (see
   *  pdfAnnots); signatures and other pictures are always drawn into the page. */
  async drawAnnotations(bytes: ArrayBuffer, perPage: Annot[][], asComments = false): Promise<Uint8Array> {
    for (const list of perPage) {
      for (const a of list ?? []) {
        if (a.kind !== 'text') continue;
        const problem = textProblem(a.text);
        if (problem) throw new Error(problem);
      }
    }
    const doc = await openInPlace(bytes);
    const pages = doc.getPages();
    if (asComments) await addComments(doc, perPage);
    let font: Awaited<ReturnType<typeof doc.embedFont>> | null = null;
    for (let i = 0; i < pages.length; i++) {
      const annots = asComments ? perPage[i]?.filter((a) => !isComment(a)) : perPage[i];
      if (!annots || annots.length === 0) continue;
      const page = pages[i]!;
      // Text and images are drawn upright as the page is SHOWN (the editor's
      // overlay shows them that way); shapes are plain geometry and need nothing.
      const { box, rot } = pageFrame(page);
      for (const a of annots) {
        if (a.kind === 'ink') {
          const p = a.points;
          for (let j = 0; j + 3 < p.length; j += 2) {
            page.drawLine({
              start: { x: p[j]!, y: p[j + 1]! },
              end: { x: p[j + 2]!, y: p[j + 3]! },
              thickness: a.width,
              color: rgb(a.rgb[0], a.rgb[1], a.rgb[2]),
              lineCap: LineCapStyle.Round,
            });
          }
        } else if (a.kind === 'line') {
          page.drawLine({
            start: { x: a.x1, y: a.y1 },
            end: { x: a.x2, y: a.y2 },
            thickness: a.width,
            color: rgb(a.rgb[0], a.rgb[1], a.rgb[2]),
            lineCap: LineCapStyle.Round,
          });
        } else if (a.kind === 'rect') {
          page.drawRectangle({
            x: a.x, y: a.y, width: a.w, height: a.h,
            borderColor: rgb(a.rgb[0], a.rgb[1], a.rgb[2]),
            borderWidth: a.width,
          });
        } else if (a.kind === 'highlight') {
          page.drawRectangle({
            x: a.x, y: a.y, width: a.w, height: a.h,
            color: rgb(a.rgb[0], a.rgb[1], a.rgb[2]),
            opacity: a.opacity,
          });
        } else if (a.kind === 'text') {
          if (!font) font = await doc.embedFont(StandardFonts.Helvetica);
          page.drawText(a.text, { x: a.x, y: a.y, size: a.size, font, color: rgb(a.rgb[0], a.rgb[1], a.rgb[2]), rotate: degrees(userTextAngle(0, rot)) });
        } else if (a.kind === 'image') {
          // Always PNG. embedPng is a method on the loaded doc (see imagesToPdf);
          // drawImage uses bottom-left origin with (x,y) = image bottom-left,
          // matching our rect-style storage, so no Y flip is needed.
          const embedded = await doc.embedPng(a.data);
          if (rot === 0) {
            page.drawImage(embedded, { x: a.x, y: a.y, width: a.w, height: a.h });
          } else {
            const name = page.node.newXObject('Image', embedded.ref);
            page.pushOperators(
              pushGraphicsState(),
              concatTransformationMatrix(...uprightImageMatrix(box, rot, a)),
              drawObject(name),
              popGraphicsState(),
            );
          }
        }
      }
    }
    return doc.save();
  },

  /** Crop pages by trimming the edges of each page as shown, so the same
   *  margins come off upright, rotated and already-cropped pages alike; or,
   *  without `trim`, show the whole page again. Only the crop box changes:
   *  what is trimmed is hidden, not deleted. */
  async cropPages(bytes: ArrayBuffer, opts: CropOpts): Promise<Uint8Array> {
    const doc = await openInPlace(bytes);
    const pages = doc.getPages();
    const t = opts.trim;
    if (t && [t.top, t.right, t.bottom, t.left].some((v) => !Number.isFinite(v) || v < 0)) throw new Error('Margins to trim must be zero or more.');
    for (const i of opts.pages) {
      const p = pages[i];
      if (!p) continue;
      if (!t) {
        const m = p.getMediaBox();
        p.setCropBox(m.x, m.y, m.width, m.height);
        continue;
      }
      const { box, rot } = pageFrame(p);
      const { width, height } = displaySize(box, rot);
      const w = width - t.left - t.right;
      const h = height - t.top - t.bottom;
      if (w < MIN_CROP_SIDE || h < MIN_CROP_SIDE) {
        throw new Error(`Page ${i + 1} is too small to trim that much. Trim less, or crop that page on its own.`);
      }
      const r = displayRectToUser(box, rot, t.left, t.top, w, h);
      p.setCropBox(r.x, r.y, r.w, r.h);
    }
    return doc.save();
  },

  /** Encrypt with AES-256 (pdf-lib 2.11's default and the strongest the PDF
   *  format defines) under the visitor's password. The permission flags are
   *  advisory: readers may ignore them, and the UI says so. */
  async protect(bytes: ArrayBuffer, opts: ProtectOpts): Promise<Uint8Array> {
    if (!opts.password) throw new Error('Choose a password first.');
    const doc = await openInPlace(bytes);
    const noChanges = opts.noChanges === true;
    doc.encrypt({
      userPassword: opts.password,
      ownerPassword: randomOwnerPassword(),
      permissions: {
        printing: opts.noPrinting ? false : 'highResolution',
        copying: !opts.noCopying,
        contentAccessibility: true, // screen readers may always read the text
        modifying: !noChanges,
        annotating: !noChanges,
        fillingForms: !noChanges,
        documentAssembly: !noChanges,
      },
    });
    return doc.save();
  },

  /** A smaller copy (see pdfCompress). Pictures are re-encoded with the
   *  browser's own encoder, here in the worker; where it can't be used, only
   *  the file's structure is compacted. */
  async compress(
    bytes: ArrayBuffer,
    level: CompressLevel,
    onProgress?: (stage: CompressStage, done: number, total: number) => void,
  ): Promise<CompressResult> {
    return compressPdf(bytes, level, browserCodec(), { producer: PRODUCER, onProgress });
  },

  /** Scan clean-up: where the page is in a photo (see scanClean). */
  async scanCorners(bytes: ArrayBuffer): Promise<{ w: number; h: number; corners: Quad | null }> {
    return detectPage(bytes);
  },

  /** Scan clean-up: a small JPEG of the cleaned page, for the thumbnail. */
  async scanPreview(bytes: ArrayBuffer, mode: ScanMode, corners: Quad | null): Promise<Uint8Array> {
    const c = await cleanPhoto(bytes, mode, corners, 480, true);
    return c.kind === 'jpg' ? c.bytes : new Uint8Array();
  },

  /** Lift DocLab's own comments off the pages (see pdfAnnots) so the editor
   *  can make them editable again; the rest of the file is left as it is. */
  async takeComments(bytes: ArrayBuffer): Promise<{ bytes: Uint8Array; perPage: Annot[][] }> {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    dropStaleXrefs(doc);
    const perPage = takeOwnComments(doc);
    removeUnreachable(doc); // the lifted comments' appearances
    return { bytes: await doc.save(), perPage };
  },

  /** OCR: lay each page's invisible text, read from its picture, over the
   *  page (see ocrLayer). The pages' own content is left as it is. */
  async addTextLayers(bytes: ArrayBuffer, layers: TextLayer[]): Promise<Uint8Array> {
    const doc = await openInPlace(bytes);
    await addTextLayersTo(doc, layers);
    return doc.save();
  },

  /** Redact: replace each marked page by its picture with the marks painted
   *  black, clean the file's hidden data (see pdfRedact), lay any text read
   *  back from those pictures over them, and delete every object nothing
   *  points at any more, so the old page content does not stay in the file. */
  async redact(bytes: ArrayBuffer, pages: RedactedPage[], layers: TextLayer[]): Promise<Uint8Array> {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    dropStaleXrefs(doc);
    await redactInto(doc, pages);
    await addTextLayersTo(doc, layers);
    doc.setProducer(PRODUCER);
    doc.setModificationDate(new Date());
    await doc.flush(); // write the pictures now, so nothing they need looks unused
    removeUnreachable(doc);
    return doc.save();
  },

  /** Compare: the differences between two lists of words (see compareMatch),
   *  worked out here so a long document doesn't freeze the page. Null when
   *  the files are too different to match in reasonable time. */
  compareWords(a: string[], b: string[]): Change[] | null {
    return matchWords(a, b);
  },

  /** Pages the last Delete / Extract / Split could not fully clean (and clear the list). */
  copyWarnings(): string[] {
    const w = lastCopyWarnings;
    lastCopyWarnings = [];
    return w;
  },

  /** Zip already-encoded files (e.g. page images). Store-only — images are
   *  already compressed. */
  zipFiles(entries: { name: string; bytes: Uint8Array }[]): Uint8Array {
    const files: Record<string, Uint8Array> = {};
    for (const e of entries) files[e.name] = e.bytes;
    return zipSync(files, { level: 0 });
  },
};

export type PdfApi = typeof api;
