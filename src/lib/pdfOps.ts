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
  type PDFImage,
  LineCapStyle,
  concatTransformationMatrix,
  degrees,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setGraphicsState,
} from '@cantoo/pdf-lib';
import { zipSync } from 'fflate';
import { dropStaleXrefs, inspect, type PdfInfo } from './pdfInspect';
import { loadPdf } from './pdfLoad';
import { jpegOrientation, orientationMatrix, swapsSides } from './exif';
import { withoutNotes } from './photoNotes';
import { TextFonts } from './embedFonts';
import { canEditInPlace } from './composePlan';
import { placeholderPageLinks, resolvePageLinks, sanitizeForCopy } from './pdfPrune';
import { copyPages } from './pdfLayers';
import { applyFormValues, readForm, type FieldValue, type FormInfo } from './pdfForms';
import { drawMissing } from './formDraw';
import { STAMP_SPOTS, type HeaderFooterOpts } from './stampText';
import {
  STAMP_INK, headerFooterLines, numberLines, watermarkLines, watermarkOpacity, watermarkRgb, watermarkText,
  type PageNumberOpts, type Placed, type WatermarkOpts,
} from './stampLayout';
import { imagePlacement, type ImagePageLayout } from './imagePage';
import { compressPdf, fitPdf, removeUnreachable, type CompressLevel, type CompressResult, type CompressStage } from './pdfCompress';
import { redactInto, type RedactedPage } from './pdfRedact';
import { countLeftovers, describeHidden, earlierVersions, joinHidden, takeOut, type CleanOpts, type HiddenData } from './pdfHidden';
import { addComments, isComment, takeOwnComments } from './pdfAnnots';
import { cleanPhoto, detectPage } from './scanCodec';
import { bwPicture } from './bwPicture';
import type { Quad, ScanMode } from './scanClean';
import { browserCodec } from './imageCodec';
import { compareWords as matchWords } from './compareMatch';
import type { Change } from './compareText';
import { engineText } from './engineText';
import { fileNameFor } from './fileNames';

// Pages that could not be cleaned during the last subset copy (Delete,
// Extract, Split), for the interface to mention. Read with copyWarnings().
let lastCopyWarnings: string[] = [];
// Answers missing from the last file made of copied pages: their form is gone,
// and they couldn't be drawn into the page. Read with lostAnswers().
let lastLostAnswers = 0;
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
// each tool can say so before the user downloads anything. Layers do come
// along (see pdfLayers), since hidden ones would show without their settings.

export type { PdfInfo, Loss, OpenProblem } from './pdfInspect';
export type { FieldValue, FormField, FormInfo, FormWidget } from './pdfForms';
export type { BatesOpts, HeaderFooterOpts, StampSpot } from './stampText';
export { batesNumber, fillTokens } from './stampText';
export type { NumberFormat, PageNumberOpts, WatermarkColor, WatermarkDirection, WatermarkOpts } from './stampLayout';
export type { ImagePageLayout } from './imagePage';
export type { CompressLevel, CompressResult, CompressStage } from './pdfCompress';

/** What Compress aims for: a level, or a size in bytes; with scanned pages in black and white or not. */
export type CompressGoal = ({ level: CompressLevel } | { limit: number }) & { bw?: boolean };
export type { Change, Word } from './compareText';
export type { TextLayer } from './ocrLayer';
export type { RedactedPage } from './pdfRedact';
export type { CleanOpts, HiddenData, HiddenKind } from './pdfHidden';
export type { Quad, ScanMode } from './scanClean';

const PRODUCER = 'DocLab Web — https://doc-lab.net';

export interface MergeFile {
  name: string;
  bytes: ArrayBuffer;
  /** Set when analyze() was asked to keep this file parsed (Merge parses each file once). */
  key?: string;
  /** 0-based pages to take, in this order; every page when left out. */
  pages?: number[];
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

/** The page's width and height as shown (visible box, turned by /Rotate). */
function shownSize(p: PDFPage): { width: number; height: number } {
  const { box, rot } = pageFrame(p);
  return displaySize(box, rot);
}

/**
 * Draw a line placed on the page AS SHOWN (see stampLayout): its place is
 * turned into user space through the visible (crop) box and the text is
 * turned with the page's /Rotate, so it reads as placed on rotated and
 * cropped pages.
 */
function drawPlaced(p: PDFPage, font: PDFFont, l: Placed, ink: [number, number, number]): void {
  const { box, rot } = pageFrame(p);
  const [x, y] = toUser(box, rot, l.x, l.y);
  p.drawText(l.text, { x, y, size: l.size, font, color: rgb(...ink), rotate: degrees(userTextAngle(l.angle, rot)) });
}
const widthsOf = (font: PDFFont) => (text: string, size: number) => font.widthOfTextAtSize(text, size);

// Typed text in its composed form (NFC), as it is measured and written: an
// accent typed as a separate mark then uses the font's own accented letter.
const nfc = (s: string) => s.normalize('NFC');
function nfcHeaderFooter(o: HeaderFooterOpts): HeaderFooterOpts {
  const spots: HeaderFooterOpts['spots'] = {};
  for (const s of STAMP_SPOTS) if (o.spots[s] !== undefined) spots[s] = nfc(o.spots[s]!);
  return { ...o, spots, date: nfc(o.date), bates: o.bates && { ...o.bates, prefix: nfc(o.bates.prefix), suffix: nfc(o.bates.suffix) } };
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
  const doc = await loadPdf(bytes);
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
  if (!(rootRef instanceof PDFRef)) throw new Error(engineText('noPageTree'));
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
    lastLostAnswers += (await drawMissing(docs.get(sid)!, undefined, idxs)).length;
    const list = await copyPages(docs.get(sid)!, main, idxs);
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

  /** Merge PDFs, in order, into one: every page of each, or the pages listed.
   *  Links between a file's pages point at the merged pages, not at stray
   *  copies of them. A whole file only has its page links turned into
   *  placeholders (in place, which can be done again), so it comes through as
   *  it was. A file used in part is cut from a fresh copy and cleaned like a
   *  split part, so nothing of a left-out page comes along; read
   *  copyWarnings() afterwards for its pages that couldn't be fully cleaned. */
  async merge(files: MergeFile[]): Promise<Uint8Array> {
    const out = await newOutput();
    lastCopyWarnings = [];
    lastLostAnswers = 0;
    for (const [i, f] of files.entries()) {
      const first = (f.key && kept.get(f.key)) || (await loadPdf(f.bytes));
      if (i === 0) carryInfo(first, out);
      const total = first.getPageCount();
      const part = f.pages?.filter((p, k, all) => p >= 0 && p < total && all.indexOf(p) === k);
      const whole = !part || (part.length === total && part.every((p, k) => p === k));
      if (!whole && part!.length === 0) continue;
      const src = whole ? first : await loadPdf(f.bytes);
      const pages = whole ? first.getPageIndices() : part!;
      lastLostAnswers += (await drawMissing(src, undefined, pages)).length;
      if (whole) placeholderPageLinks(src);
      else lastCopyWarnings.push(...sanitizeForCopy(src, pages));
      const copied = await copyPages(src, out, pages);
      for (const page of copied) out.addPage(page);
      resolvePageLinks(out, copied, (_from, target) => {
        const k = pages.indexOf(target);
        return k >= 0 ? k : undefined;
      });
    }
    if (out.getPageCount() === 0) throw new Error(engineText('nothingToMerge'));
    return out.save();
  },

  /** Build a PDF from images, one image per page. Without a layout, each page
   *  takes its image's shape with a long edge of 792 pt (US Letter's) and the
   *  image fills it; a layout can add a margin or put the images on A4 or
   *  Letter paper (see imagePage). A JPEG's EXIF orientation is applied, so a
   *  portrait phone photo gives a portrait page. The picture itself is kept
   *  byte for byte: only the placement turns, and the notes beside it (where
   *  and when it was taken, with which device, by whom) stay out of the PDF. */
  async imagesToPdf(images: ImageItem[], layout?: ImagePageLayout): Promise<Uint8Array> {
    if (images.length === 0) throw new Error(engineText('noImages'));
    const out = await newOutput();
    for (const img of images) {
      if (img.clean) {
        // A cleaned-up photo: upright already, sized from the straightened page.
        const corners = img.clean.corners === 'auto' ? (await detectPage(img.bytes)).corners : img.clean.corners;
        const c = await cleanPhoto(img.bytes, img.clean.mode, corners);
        const at = imagePlacement(c.w, c.h, layout);
        const page = out.addPage([at.pageW, at.pageH]);
        const ref = c.kind === 'jpg' ? (await out.embedJpg(c.bytes)).ref : bwPicture(out, c.bw, c.w, c.h);
        const name = page.node.newXObject('Scan', ref);
        page.pushOperators(pushGraphicsState(), concatTransformationMatrix(at.w, 0, 0, at.h, at.x, at.y), drawObject(name), popGraphicsState());
        continue;
      }
      let embedded;
      try {
        embedded = img.kind === 'png' ? await out.embedPng(img.bytes) : await out.embedJpg(withoutNotes(new Uint8Array(img.bytes)));
      } catch {
        throw new Error(engineText('imageUnreadable', { name: img.name, type: img.kind === 'png' ? 'PNG' : 'JPG' }));
      }
      const { width: iw, height: ih } = embedded.scale(1);
      const orientation = img.kind === 'jpg' ? jpegOrientation(new Uint8Array(img.bytes)) : 1;
      // Displayed size: a quarter turn swaps width and height.
      const dw = swapsSides(orientation) ? ih : iw;
      const dh = swapsSides(orientation) ? iw : ih;
      const at = imagePlacement(dw, dh, layout);
      const page = out.addPage([at.pageW, at.pageH]);
      if (orientation === 1) {
        page.drawImage(embedded, { x: at.x, y: at.y, width: at.w, height: at.h });
      } else {
        const name = page.node.newXObject('Image', embedded.ref);
        const [a, b, c, d, e, f] = orientationMatrix(orientation, at.w, at.h);
        page.pushOperators(
          pushGraphicsState(),
          concatTransformationMatrix(a, b, c, d, e + at.x, f + at.y),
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
    const src = await loadPdf(bytes);
    const total = src.getPageCount();
    const valid = groups
      .map((g) => g.filter((i) => i >= 0 && i < total))
      .filter((g) => g.length > 0);
    if (valid.length === 0) throw new Error(engineText('nothingToSplit'));

    const base = baseName || 'document';
    const pad = String(valid.length).length;
    // Cut what would drag other pages' content into a part (links, shared
    // resources, form-field chains); links between pages of a part are kept.
    lastLostAnswers = (await drawMissing(src, undefined, valid.flat())).length;
    lastCopyWarnings = sanitizeForCopy(src, valid.flat());

    const buildPdf = async (indices: number[]): Promise<Uint8Array> => {
      const out = await newOutput();
      carryInfo(src, out);
      const copied = await copyPages(src, out, indices);
      for (const page of copied) out.addPage(page);
      resolvePageLinks(out, copied, (_from, target) => {
        const k = indices.indexOf(target);
        return k >= 0 ? k : undefined;
      });
      return out.save();
    };

    if (valid.length === 1) {
      return { kind: 'pdf', filename: `${fileNameFor('split', { name: base })}.pdf`, bytes: await buildPdf(valid[0]!), parts: 1 };
    }

    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < valid.length; i++) {
      const part = String(i + 1).padStart(pad, '0');
      files[`${fileNameFor('part', { name: base, part })}.pdf`] = await buildPdf(valid[i]!);
    }
    const zipped = zipSync(files, { level: 0 }); // PDFs are already compressed; store-only is fast
    return { kind: 'zip', filename: `${fileNameFor('split', { name: base })}.zip`, bytes: zipped, parts: valid.length };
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
    for (const s of sources) docs.set(s.id, await loadPdf(s.bytes));

    const valid = pages.filter((p) => {
      const d = docs.get(p.sourceId);
      return d != null && p.index >= 0 && p.index < d.getPageCount();
    });
    if (valid.length === 0) throw new Error(engineText('keepOnePage'));

    lastLostAnswers = 0;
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
    for (const [sid, idxs] of keep) {
      lastLostAnswers += (await drawMissing(docs.get(sid)!, undefined, idxs)).length;
      lastCopyWarnings.push(...sanitizeForCopy(docs.get(sid)!, idxs));
    }

    // All pages of a file are copied in one go, so that what they share (a
    // font, a picture, a layer) stays one thing, then added in order.
    const copied = new Map<string, PDFPage[]>();
    for (const [sid, idxs] of keep) copied.set(sid, await copyPages(docs.get(sid)!, out, idxs));
    const outPages = valid.map((p) => {
      const page = copied.get(p.sourceId)!.shift()!;
      const extra = ((p.rotate % 360) + 360) % 360;
      if (extra) page.setRotation(degrees((((page.getRotation().angle + extra) % 360) + 360) % 360));
      return out.addPage(page);
    });
    // Links to pages that are still in the output point at them again.
    resolvePageLinks(out, outPages, (from, target) => {
      const src = valid[from]!.sourceId;
      const k = valid.findIndex((p) => p.sourceId === src && p.index === target);
      return k >= 0 ? k : undefined;
    });
    return out.save();
  },

  /** Stamp page numbers on every page, or on the pages listed. Position is
   *  one of top/bottom + left/center/right OF THE PAGE AS SHOWN, so numbers
   *  read upright on rotated and cropped pages (see stampLayout.numberLines,
   *  which the editor's preview uses too). */
  async addPageNumbers(bytes: ArrayBuffer, opts: PageNumberOpts): Promise<Uint8Array> {
    const doc = await openInPlace(bytes);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const measure = widthsOf(font);
    const pages = doc.getPages();
    pages.forEach((p, i) => {
      const { width, height } = shownSize(p);
      for (const l of numberLines(opts, i, pages.length, width, height, measure)) drawPlaced(p, font, l, STAMP_INK);
    });
    return doc.save();
  },

  /** Stamp headers, footers and Bates numbers on every page (see
   *  HeaderFooterOpts). Two lines may not share a spot. */
  async addHeaderFooter(bytes: ArrayBuffer, opts: HeaderFooterOpts): Promise<Uint8Array> {
    const spots = STAMP_SPOTS.filter((s) => opts.spots[s]?.trim());
    if (opts.bates && spots.includes(opts.bates.spot)) throw new Error(engineText('sameSpot'));
    if (spots.length === 0 && !opts.bates) throw new Error(engineText('typeHeaderFooter'));
    const o = nfcHeaderFooter(opts);
    const doc = await openInPlace(bytes);
    const fonts = new TextFonts(doc);
    const pages = doc.getPages();
    // The fonts the lines need: the first page's lines, which differ from the
    // others only in numbers, which every font has.
    const first = pages[0] ? shownSize(pages[0]) : { width: 0, height: 0 };
    await fonts.prepare(headerFooterLines(o, 0, pages.length, first.width, first.height, () => 0).map((l) => l.text));
    const measure = (text: string, size: number) => fonts.width(text, size);
    pages.forEach((p, i) => {
      const { width, height } = shownSize(p);
      for (const l of headerFooterLines(o, i, pages.length, width, height, measure)) drawPlaced(p, fonts.font(l.text), l, STAMP_INK);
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
    const doc = await openInPlace(bytes);
    await applyFormValues(doc, values, flatten, new TextFonts(doc));
    await doc.flush(); // write the fonts now, so nothing they need looks unused
    removeUnreachable(doc); // the drawings of the answers that were there before
    return doc.save({ updateFieldAppearances: false }); // drawn already, with the right sizes
  },

  /** Stamp a translucent text watermark on every page, or on the pages
   *  listed: once, centred on the page as shown, or repeated across it, along
   *  the page's diagonal or another direction (see stampLayout.watermarkLines,
   *  which the editor's preview uses too). */
  async addWatermark(bytes: ArrayBuffer, opts: WatermarkOpts): Promise<Uint8Array> {
    opts = { ...opts, text: opts.text.normalize('NFC') };
    const doc = await openInPlace(bytes);
    const fonts = new TextFonts(doc);
    await fonts.prepare([watermarkText(opts)], true); // bold where the script has a bold font here
    const font = fonts.font(watermarkText(opts), true);
    const measure = widthsOf(font);
    const ink = watermarkRgb(opts);
    const opacity = watermarkOpacity(opts);
    for (const [i, p] of doc.getPages().entries()) {
      const { width, height } = shownSize(p);
      const lines = watermarkLines(opts, i, width, height, measure);
      if (lines.length === 0) continue;
      // One see-through setting for every copy on the page (drawText would add one per copy).
      const gs = p.node.newExtGState('GS', doc.context.obj({ Type: 'ExtGState', ca: opacity }));
      p.pushOperators(pushGraphicsState(), setGraphicsState(gs));
      for (const l of lines) drawPlaced(p, font, l, ink);
      p.pushOperators(popGraphicsState());
    }
    return doc.save();
  },

  /** Annotations onto pages. `perPage[i]` is the annotation list for output
   *  page i (PDF user-space coords). With `asComments`, drawings, highlights,
   *  boxes, lines and text become standard PDF comments others can edit (see
   *  pdfAnnots); signatures and other pictures are always drawn into the page. */
  async drawAnnotations(bytes: ArrayBuffer, perPage: Annot[][], asComments = false): Promise<Uint8Array> {
    perPage = perPage.map((list) => (list ?? []).map((a) => (a.kind === 'text' ? { ...a, text: a.text.normalize('NFC') } : a)));
    const doc = await openInPlace(bytes);
    const fonts = new TextFonts(doc);
    await fonts.prepare(perPage.flat().flatMap((a) => (a.kind === 'text' ? [a.text] : [])));
    const pages = doc.getPages();
    if (asComments) await addComments(doc, perPage, fonts);
    // A signature on every page is one picture, stored once.
    const pictures: { data: Uint8Array; image: PDFImage }[] = [];
    const picture = async (data: Uint8Array): Promise<PDFImage> => {
      const known = pictures.find((p) => p.data.length === data.length && p.data.every((b, k) => b === data[k]));
      if (known) return known.image;
      const image = await doc.embedPng(data);
      pictures.push({ data, image });
      return image;
    };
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
          page.drawText(a.text, { x: a.x, y: a.y, size: a.size, font: fonts.font(a.text), color: rgb(a.rgb[0], a.rgb[1], a.rgb[2]), rotate: degrees(userTextAngle(0, rot)) });
        } else if (a.kind === 'image') {
          // Always PNG. drawImage uses bottom-left origin with (x,y) = image bottom-left,
          // matching our rect-style storage, so no Y flip is needed.
          const embedded = await picture(a.data);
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
    if (t && [t.top, t.right, t.bottom, t.left].some((v) => !Number.isFinite(v) || v < 0)) throw new Error(engineText('badMargins'));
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
        throw new Error(engineText('pageTooSmall', { page: i + 1 }));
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
    if (!opts.password) throw new Error(engineText('choosePassword'));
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

  /** A smaller copy, at a level or within a limit (see pdfCompress).
   *  Pictures are re-encoded with the browser's own encoder, here in the
   *  worker; where it can't be used, only the file's structure is compacted. */
  async compress(
    bytes: ArrayBuffer,
    goal: CompressGoal,
    onProgress?: (stage: CompressStage, done: number, total: number) => void,
  ): Promise<CompressResult> {
    const opts = { bw: goal.bw, producer: PRODUCER, onProgress };
    return 'limit' in goal ? fitPdf(bytes, goal.limit, browserCodec(), opts) : compressPdf(bytes, goal.level, browserCodec(), opts);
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
    const doc = await loadPdf(bytes);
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
   *  points at any more, so the old page content does not stay in the file.
   *  `phrases` are the words a search marked on the pages. */
  async redact(bytes: ArrayBuffer, pages: RedactedPage[], layers: TextLayer[], phrases: string[] = []): Promise<Uint8Array> {
    const doc = await loadPdf(bytes);
    dropStaleXrefs(doc);
    await redactInto(doc, pages, phrases);
    await addTextLayersTo(doc, layers);
    doc.setProducer(PRODUCER);
    doc.setModificationDate(new Date());
    await doc.flush(); // write the pictures now, so nothing they need looks unused
    removeUnreachable(doc);
    return doc.save();
  },

  /** Hidden data: what the files of a document hold beside their pages (see pdfHidden). */
  async hiddenData(files: ArrayBuffer[]): Promise<HiddenData> {
    const all: HiddenData[] = [];
    for (const bytes of files) {
      const doc = await loadPdf(bytes);
      all.push({ ...describeHidden(doc), versions: earlierVersions(new Uint8Array(bytes)), ...countLeftovers(doc) });
    }
    return joinHidden(all);
  },

  /** Hidden data: a copy without the kinds that were ticked and with the
   *  properties that were typed, or none. Nothing of DocLab's is written into
   *  it, not even the program and the date every other tool adds. */
  async cleanHidden(bytes: ArrayBuffer, opts: CleanOpts): Promise<Uint8Array> {
    const doc = await loadPdf(bytes);
    dropStaleXrefs(doc);
    takeOut(doc, opts);
    return doc.save({ updateFieldAppearances: false });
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

  /** What to say when answers of a form are missing from the file the last
   *  merge(), splitPdf() or compose() made; '' when none are (and forget it). */
  lostAnswers(): string {
    const n = lastLostAnswers;
    lastLostAnswers = 0;
    return n ? engineText('answersLost', { n }) : '';
  },
};

export type PdfApi = typeof api;
