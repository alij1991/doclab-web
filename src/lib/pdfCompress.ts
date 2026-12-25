import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFHeader,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
  type PDFObject,
} from '@cantoo/pdf-lib';
import { unzlibSync, zlibSync } from 'fflate';
import { imagesShown, type Shown } from './contentScan';
import { engineText } from './engineText';
import { withoutOrientation } from './exif';
import { faxG4 } from './faxG4';
import { dropStaleXrefs } from './pdfInspect';
import { loadPdf } from './pdfLoad';
import { dropPictureNotes } from './pdfPictures';
import { cleanPage } from './scanClean';

// Compress: make a PDF smaller without changing what it shows.
//
// 1. Private data only the app that made the file reads (Illustrator's and
//    Photoshop's editing data, page thumbnails) is removed, then everything
//    nothing points at any more, and streams that are byte-for-byte copies of
//    another are merged into one. Photos that stay as they are lose the notes
//    beside the picture, which can be large: a phone adds a small copy of it,
//    and sometimes a second picture.
// 2. Pictures are reduced to the detail the largest place they appear needs
//    (contentScan) and saved again as JPEG; flat graphics such as diagrams and
//    screenshots stay lossless unless the level allows otherwise. Only plain
//    8-bit RGB and grey pictures are touched: 1-bit scans, CMYK, palette,
//    masked and inverted pictures are left exactly as they are.
// 3. Uncompressed streams are compressed, weakly compressed ones are
//    compressed harder, and small objects are packed into compressed object
//    streams.
// A picture is replaced only when the new one is clearly smaller, and the
// whole file is returned untouched when the result isn't smaller.
//
// Asked for, scanned pages become black and white, one bit a pixel: print
// stays sharp at a third of the size a colour picture needs to be readable.
// And instead of a level there can be a limit (fitPdf): then pictures lose
// only as much as it takes to stay under it, and nothing at all when packing
// the file better is enough.
//
// The picture work (decoding, scaling, encoding JPEG) needs a browser; it
// comes in as an ImageCodec so the rest runs in Node tests.

export type CompressLevel = 'light' | 'recommended' | 'strong';

interface LevelPlan {
  /** Pictures keep this many pixels per inch at the largest size they're shown. */
  dpi: number;
  /** JPEG quality, 0–1. */
  quality: number;
  /** Which lossless pictures may become JPEG: none, photographs, or all but flat graphics. */
  toJpeg: 'never' | 'photos' | 'most';
  /** Pixels per inch for scanned pages in black and white. With no greys to soften an edge, print needs more of them. */
  bwDpi: number;
}

export const LEVELS: Record<CompressLevel, LevelPlan> = {
  light: { dpi: 220, quality: 0.85, toJpeg: 'never', bwDpi: 300 },
  recommended: { dpi: 150, quality: 0.72, toJpeg: 'photos', bwDpi: 300 },
  strong: { dpi: 100, quality: 0.55, toJpeg: 'most', bwDpi: 200 },
};

// The way down to a limit, gentlest first; each step makes a scanned page
// about 12% smaller. Quality goes before pixels: of three scanned pages at 60
// to 100 KB each, OCR read more words with many rough pixels than with few
// fine ones (120 dpi at 0.3: 99% in 96 KB; 72 dpi at 0.72: 87% in 62 KB). At
// the last step it still read 9 words in 10, and in small print 8. Past that,
// a page would only look as if it had been sent.
const step = (dpi: number, quality: number, bwDpi: number, toJpeg: LevelPlan['toJpeg'] = 'most'): LevelPlan => ({ dpi, quality, toJpeg, bwDpi });
export const FIT_STEPS: readonly LevelPlan[] = [
  LEVELS.light,
  step(200, 0.8, 300, 'photos'),
  step(175, 0.76, 300, 'photos'),
  LEVELS.recommended,
  step(150, 0.62, 300),
  step(150, 0.52, 250),
  step(140, 0.46, 250),
  step(130, 0.42, 220),
  step(120, 0.38, 200),
  step(120, 0.32, 200),
  step(110, 0.3, 180),
  step(100, 0.3, 170),
  step(92, 0.28, 160),
  step(85, 0.28, 150),
];
/** From this step on, small print may be hard to read. In black and white it still isn't at the last one. */
const ROUGH = 11;

/** RGBA pixels, rows from the top. */
export interface Pixels { width: number; height: number; data: Uint8ClampedArray }

/** The picture work only a browser can do. Each answers null when it can't. */
export interface ImageCodec {
  /** Decode a `w`×`h` JPEG and scale it to `tw`×`th`. */
  pixelsFromJpeg(jpeg: Uint8Array, w: number, h: number, tw: number, th: number): Promise<Pixels | null>;
  /** Decode a `w`×`h` JPEG, scale it to `tw`×`th` and encode it as JPEG. */
  jpegFromJpeg(jpeg: Uint8Array, w: number, h: number, tw: number, th: number, quality: number): Promise<Uint8Array | null>;
  /** Scale pixels to `tw`×`th` and encode them as JPEG. */
  jpegFromPixels(px: Pixels, tw: number, th: number, quality: number): Promise<Uint8Array | null>;
  /** Scale pixels to `tw`×`th`. */
  resize(px: Pixels, tw: number, th: number): Promise<Pixels | null>;
}

export type CompressStage = 'measuring' | 'images' | 'streams' | 'saving';

export interface CompressResult {
  /** The smaller file, or the input itself when compressing didn't make it smaller. */
  bytes: Uint8Array;
  before: number;
  after: number;
  /** The input came back unchanged. */
  unchanged: boolean;
  /** Pictures made smaller, of all pictures in the file. */
  imagesShrunk: number;
  images: number;
  /** False when this browser can't re-encode pictures, so only the structure was compacted. */
  imagesPossible: boolean;
  /** Scanned pages were to become black and white, and there are none. */
  noScans?: boolean;
  /** What came of a limit (fitPdf only). */
  fit?: Fit;
}

/** How a file came out against a limit. */
export interface Fit {
  /** The most bytes allowed. */
  limit: number;
  /** The file is within it. When it isn't, the bytes are the input's. */
  ok: boolean;
  /** Within it, but small print may be hard to read. */
  rough?: boolean;
  /** Not within it: about the least it could be with its pages still readable. */
  least?: number;
  /** Not within it, but with its scanned pages in black and white it would be. */
  inBw?: boolean;
}

export interface CompressOpts {
  /** Turn scanned pages black and white. */
  bw?: boolean;
  /** Written as the file's Producer. */
  producer?: string;
  onProgress?: (stage: CompressStage, done: number, total: number) => void;
}

/** A new picture must be at least this much smaller than the old one to replace it. */
const MIN_GAIN = 0.08;
/** Pictures below this size are left alone: there is nothing to win. */
const MIN_BYTES = 4096;
/** A page counts as scanned when pictures cover at least this much of it. */
const SCANNED = 0.6;
/** A page this black is no print on paper, but a photo or a drawing: it keeps its colours. */
const MOSTLY_BLACK = 0.4;
/** The most pixels a page gets in black and white: what Safari can draw, which is A3 at nearly 300 dpi. */
const MAX_BW_PIXELS = 4096 * 4096;
/** To find the step that meets a limit, up to this many pictures are tried; then the whole file is made at that step. */
const TRIED = 12;

const N = {
  Type: PDFName.of('Type'),
  Subtype: PDFName.of('Subtype'),
  Image: PDFName.of('Image'),
  Width: PDFName.of('Width'),
  Height: PDFName.of('Height'),
  BitsPerComponent: PDFName.of('BitsPerComponent'),
  ColorSpace: PDFName.of('ColorSpace'),
  Filter: PDFName.of('Filter'),
  DecodeParms: PDFName.of('DecodeParms'),
  Decode: PDFName.of('Decode'),
  ImageMask: PDFName.of('ImageMask'),
  Mask: PDFName.of('Mask'),
  SMask: PDFName.of('SMask'),
  SMaskInData: PDFName.of('SMaskInData'),
  Matte: PDFName.of('Matte'),
  Length: PDFName.of('Length'),
  FlateDecode: PDFName.of('FlateDecode'),
  DCTDecode: PDFName.of('DCTDecode'),
  CCITTFaxDecode: PDFName.of('CCITTFaxDecode'),
  DeviceRGB: PDFName.of('DeviceRGB'),
  DeviceGray: PDFName.of('DeviceGray'),
  ICCBased: PDFName.of('ICCBased'),
  Predictor: PDFName.of('Predictor'),
  Colors: PDFName.of('Colors'),
  Columns: PDFName.of('Columns'),
  Page: PDFName.of('Page'),
  PieceInfo: PDFName.of('PieceInfo'),
  Thumb: PDFName.of('Thumb'),
  Metadata: PDFName.of('Metadata'),
  XRef: PDFName.of('XRef'),
  ObjStm: PDFName.of('ObjStm'),
};

export async function compressPdf(
  input: ArrayBuffer | Uint8Array,
  level: CompressLevel,
  codec: ImageCodec | null,
  opts: CompressOpts = {},
): Promise<CompressResult> {
  const original = input instanceof Uint8Array ? input : new Uint8Array(input);
  const doc = await opened(original);
  const { list, total } = picturesOf(doc, codec !== null);
  let shrunk = 0;
  for (const [k, p] of list.entries()) {
    opts.onProgress?.('images', k, list.length);
    const next = (opts.bw && p.scan ? await shrinkPicture(doc, p, LEVELS[level], codec!, true) : null) ?? (await shrinkPicture(doc, p, LEVELS[level], codec!));
    if (next) { doc.context.assign(p.ref, next); shrunk++; }
  }
  dropPictureNotes(doc);
  deflateStreams(doc, opts.onProgress);
  dedupeStreams(doc); // pictures saved again may now be identical
  removeUnreachable(doc);

  const out = await saved(doc, opts);
  const smaller = out.length < original.length * 0.99;
  return {
    bytes: smaller ? out : original,
    before: original.length,
    after: smaller ? out.length : original.length,
    unchanged: !smaller,
    imagesShrunk: smaller ? shrunk : 0,
    images: total,
    imagesPossible: codec !== null,
    ...noScans(list, opts),
  };
}

/** Black and white was asked for, and no page is scanned. */
const noScans = (list: Picture[], opts: CompressOpts) => (opts.bw && !list.some((p) => p.scan) ? { noScans: true } : {});

/**
 * The file made small enough for `limit` bytes, with as little lost as that
 * takes: as it is when it is within the limit already, only packed better
 * when that is enough, and otherwise with its pictures reduced step by step
 * (FIT_STEPS). When even the last step is too large, the input comes back,
 * with the least size the file could have.
 */
export async function fitPdf(
  input: ArrayBuffer | Uint8Array,
  limit: number,
  codec: ImageCodec | null,
  opts: CompressOpts = {},
): Promise<CompressResult> {
  const original = input instanceof Uint8Array ? input : new Uint8Array(input);
  const same = { bytes: original, before: original.length, after: original.length, unchanged: true, imagesShrunk: 0, images: 0, imagesPossible: codec !== null };
  if (original.length <= limit) return { ...same, fit: { limit, ok: true } };

  const doc = await opened(original);
  dropPictureNotes(doc);
  deflateStreams(doc, opts.onProgress);
  dedupeStreams(doc);
  removeUnreachable(doc);
  const { list, total } = picturesOf(doc, codec !== null);
  const about = { images: total, imagesPossible: codec !== null, ...noScans(list, opts) };
  const packed = await saved(doc, opts);
  if (packed.length <= limit) {
    return { ...about, bytes: packed, before: original.length, after: packed.length, unchanged: false, imagesShrunk: 0, fit: { limit, ok: true } };
  }

  // The rest of the file weighs the same at every step, so its size follows
  // from the pictures. In a long scan, a dozen pictures tell which step to
  // take: the largest ones, and some from all over the file for the others.
  const oldSize = (ps: Picture[]) => ps.reduce((sum, p) => sum + p.img.contents.length, 0);
  /** All but the pictures. A colour profile goes with the colours, once nothing else uses it. */
  const restIn = (bw: boolean | undefined): number => {
    const grey = PDFRawStream.of(doc.context.obj({}) as PDFDict, new Uint8Array(0));
    for (const p of list) if (bw && p.scan) doc.context.assign(p.ref, grey);
    const spare = takeUnreachable(doc);
    for (const [ref, obj] of spare) doc.context.assign(ref, obj);
    for (const p of list) doc.context.assign(p.ref, p.img);
    return packed.length - oldSize(list) - spare.reduce((sum, [, obj]) => sum + (obj instanceof PDFRawStream ? obj.contents.length : 0), 0);
  };
  const rests = { bw: restIn(true), colour: restIn(false) };
  const restFor = (bw: boolean | undefined) => (bw ? rests.bw : rests.colour);
  const rest = restFor(opts.bw);
  const bySize = [...list].sort((a, b) => b.img.contents.length - a.img.contents.length);
  const large = bySize.slice(0, TRIED / 2);
  const others = bySize.slice(TRIED / 2);
  const some = others.length <= TRIED / 2 ? others : Array.from({ length: TRIED / 2 }, (_, k) => others[Math.floor(((k + 0.5) * others.length) / (TRIED / 2))]!);
  const last = FIT_STEPS.length - 1;
  const tried = new Map<string, PDFRawStream | null>(); // what came of a picture, and how it was made
  /** A picture at a step: made once if it is one of those that tell. */
  const once = async (p: Picture, step: number, bw: boolean): Promise<PDFRawStream | null> => {
    const plan = FIT_STEPS[step]!;
    const key = `${p.ref.tag} ${bw ? `bw ${plan.bwDpi}` : step}`;
    if (tried.has(key)) return tried.get(key)!;
    const next = await shrinkPicture(doc, p, plan, codec!, bw);
    if (large.includes(p) || some.includes(p)) tried.set(key, next);
    return next;
  };
  const made = async (p: Picture, step: number, bw = opts.bw): Promise<PDFRawStream | null> =>
    (bw && p.scan ? await once(p, step, true) : null) ?? once(p, step, false);
  /** The bytes a picture takes at a step. In black and white, two tries tell: in between, they follow its pixels per inch. */
  const bytesAt = async (p: Picture, step: number, bw: boolean | undefined): Promise<number> => {
    if (bw && p.scan && step > 0 && step < last) {
      const least = (await once(p, last, true))?.contents.length;
      const most = (await once(p, 0, true))?.contents.length;
      const dpi = (s: number) => FIT_STEPS[s]!.bwDpi / FIT_STEPS[last]!.bwDpi;
      if (least && most) return least * dpi(step) ** (Math.log(most / least) / Math.log(dpi(0)));
    }
    return ((await made(p, step, bw)) ?? p.img).contents.length;
  };
  const sizeAt = async (step: number, bw = opts.bw): Promise<number> => {
    const weigh = async (ps: Picture[]) => {
      let sum = 0;
      for (const p of ps) sum += await bytesAt(p, step, bw);
      return sum;
    };
    return restFor(bw) + (await weigh(large)) + (await weigh(some)) * (oldSize(others) / (oldSize(some) || 1));
  };

  /** The file with every picture at a step, how many of them that made smaller, and whether small print may have suffered. */
  const fileAt = async (step: number): Promise<{ bytes: Uint8Array; shrunk: number; rough: boolean }> => {
    let shrunk = 0;
    let rough = false;
    for (const [k, p] of list.entries()) {
      opts.onProgress?.('images', k, list.length);
      const next = await made(p, step);
      doc.context.assign(p.ref, next ?? p.img);
      if (!next) continue;
      shrunk++;
      if (step >= ROUGH && next.dict.get(N.Filter) !== N.CCITTFaxDecode) rough = true;
    }
    const spare = takeUnreachable(doc); // colour profiles only the old pictures used
    const bytes = await saved(doc, opts);
    for (const [ref, obj] of spare) doc.context.assign(ref, obj); // at another step, an old picture may be back
    return { bytes, shrunk, rough };
  };

  opts.onProgress?.('measuring', 0, 1);
  let least = list.length ? await sizeAt(last) : packed.length;
  if (least <= limit) {
    // The gentlest step that fits: each try halves the ones that are left.
    let [from, to] = [0, last];
    while (from < to) {
      const mid = (from + to) >> 1;
      if ((await sizeAt(mid)) <= limit) to = mid;
      else from = mid + 1;
    }
    // The whole file at that step. The pages tried may not have been like the
    // others: then it takes a step more, or there is room for a step less.
    let best: { step: number; bytes: Uint8Array; shrunk: number; rough: boolean } | null = null;
    for (let step = to; step >= 0 && step <= last;) {
      const got = await fileAt(step);
      if (got.bytes.length > limit) {
        if (best) break;
        if (step === last) least = got.bytes.length; // more than the pages tried had promised
        step++;
        continue;
      }
      const tooLarge = best === null && step > to; // the step before was
      best = { step, ...got };
      if (step === 0 || tooLarge) break;
      const pictures = got.bytes.length - rest;
      if (rest + pictures * (((await sizeAt(step - 1)) - rest) / ((await sizeAt(step)) - rest)) > limit * 0.99) break;
      step--;
    }
    if (best) {
      return { ...about, bytes: best.bytes, before: original.length, after: best.bytes.length, unchanged: false, imagesShrunk: best.shrunk, fit: { limit, ok: true, ...(best.rough ? { rough: true } : {}) } };
    }
  }
  const inBw = !opts.bw && list.some((p) => p.scan) && (await sizeAt(last, true)) <= limit;
  return { ...same, ...about, fit: { limit, ok: false, least: Math.min(least, original.length), ...(inBw ? { inBw: true } : {}) } };
}

/** The file open for compressing, without what no reader shows and nothing points at. */
async function opened(original: Uint8Array): Promise<PDFDocument> {
  const doc = await loadPdf(original, { ignoreEncryption: true });
  if (doc.isEncrypted) throw new Error(engineText('unlockFirst'));
  dropStaleXrefs(doc);
  stripPrivateData(doc);
  removeUnreachable(doc);
  dedupeStreams(doc);
  return doc;
}

function saved(doc: PDFDocument, opts: CompressOpts): Promise<Uint8Array> {
  if (opts.producer) doc.setProducer(opts.producer);
  doc.setModificationDate(new Date());
  // Object streams need PDF 1.5.
  if (!(parseFloat(doc.context.header.getVersionString()) >= 1.5)) doc.context.header = PDFHeader.forVersion(1, 5);
  opts.onProgress?.('saving', 0, 1);
  return doc.save({ useObjectStreams: true, updateFieldAppearances: false, addDefaultPage: false });
}

// ---------- Structure ----------

/** Data for the authoring app only: editing data (PieceInfo) and page thumbnails. */
function stripPrivateData(doc: PDFDocument): void {
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    const d = obj instanceof PDFDict ? obj : obj instanceof PDFStream ? obj.dict : null;
    if (!d) continue;
    d.delete(N.PieceInfo);
    if (d.get(N.Type) === N.Page) d.delete(N.Thumb);
  }
}

/** Delete every object that nothing reachable from the trailer points at. Returns how many. */
export const removeUnreachable = (doc: PDFDocument): number => takeUnreachable(doc).length;

/** Takes out every object that nothing reachable from the trailer points at, and returns them. */
function takeUnreachable(doc: PDFDocument): [PDFRef, PDFObject][] {
  const ctx = doc.context;
  const seen = new Set<string>();
  const t = ctx.trailerInfo;
  const todo: (PDFObject | undefined)[] = [t.Root, t.Info];
  while (todo.length) {
    const o = todo.pop();
    if (o instanceof PDFRef) {
      if (seen.has(o.tag)) continue;
      seen.add(o.tag);
      todo.push(ctx.lookup(o));
    } else if (o instanceof PDFDict) {
      for (const [, v] of o.entries()) todo.push(v);
    } else if (o instanceof PDFArray) {
      for (let i = 0; i < o.size(); i++) todo.push(o.get(i));
    } else if (o instanceof PDFStream) {
      todo.push(o.dict);
    }
  }
  const spare = ctx.enumerateIndirectObjects().filter(([ref]) => !seen.has(ref.tag));
  for (const [ref] of spare) ctx.delete(ref);
  return spare;
}

/** Merge streams that are exact copies (same dictionary, same bytes) into one. Returns how many went. */
export function dedupeStreams(doc: PDFDocument): number {
  const ctx = doc.context;
  let removedAll = 0;
  // Merging pictures can make the forms that draw them identical too.
  for (let round = 0; round < 3; round++) {
    const byKey = new Map<string, { ref: PDFRef; s: PDFRawStream }[]>();
    const remap = new Map<string, PDFRef>(); // copy -> the one kept
    const copies: PDFRef[] = [];
    for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFRawStream) || obj.contents.length < 32) continue;
      const type = obj.dict.get(N.Type);
      if (type === N.XRef || type === N.ObjStm) continue;
      const key = `${dictKey(obj.dict)}|${obj.contents.length}|${fnv(obj.contents)}`;
      const same = byKey.get(key);
      const twin = same?.find((c) => equalBytes(c.s.contents, obj.contents));
      if (twin) { remap.set(ref.tag, twin.ref); copies.push(ref); }
      else if (same) same.push({ ref, s: obj });
      else byKey.set(key, [{ ref, s: obj }]);
    }
    if (remap.size === 0) break;
    const swap = (v: PDFObject | undefined) => (v instanceof PDFRef ? remap.get(v.tag) : undefined);
    const rewrite = (o: PDFObject | undefined) => {
      const todo: (PDFObject | undefined)[] = [o];
      while (todo.length) {
        const x = todo.pop();
        if (x instanceof PDFDict) {
          for (const [k, v] of x.entries()) {
            const to = swap(v);
            if (to) x.set(k, to);
            else todo.push(v);
          }
        } else if (x instanceof PDFArray) {
          for (let i = 0; i < x.size(); i++) {
            const to = swap(x.get(i));
            if (to) x.set(i, to);
            else todo.push(x.get(i));
          }
        } else if (x instanceof PDFStream) {
          todo.push(x.dict);
        }
      }
    };
    for (const [ref, obj] of ctx.enumerateIndirectObjects()) if (!remap.has(ref.tag)) rewrite(obj);
    for (const ref of copies) ctx.delete(ref);
    removedAll += copies.length;
  }
  return removedAll;
}

function dictKey(d: PDFDict): string {
  return d
    .entries()
    .filter(([k]) => k !== N.Length)
    .map(([k, v]) => `${k.toString()} ${v.toString()}`)
    .sort()
    .join(' ');
}

function fnv(b: Uint8Array): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < b.length; i++) { h ^= b[i]!; h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Compress streams stored without compression, and compress harder those
 * compressed weakly. Lossless. Metadata stays readable, as PDF/A asks.
 */
function deflateStreams(doc: PDFDocument, onProgress?: CompressOpts['onProgress']): void {
  const ctx = doc.context;
  const all = ctx.enumerateIndirectObjects();
  all.forEach(([ref, obj], k) => {
    if (k % 200 === 0) onProgress?.('streams', k, all.length);
    if (!(obj instanceof PDFRawStream)) return;
    const d = obj.dict;
    const type = d.get(N.Type);
    if (type === N.Metadata || type === N.XRef || type === N.ObjStm || d.has(N.DecodeParms)) return;
    const filter = d.lookup(N.Filter);
    const len = obj.contents.length;
    try {
      if (filter === undefined) {
        if (len < 64) return;
        const z = zlibSync(obj.contents, { level: 9 });
        if (z.length > len * 0.9) return;
        const nd = d.clone(ctx);
        nd.set(N.Filter, N.FlateDecode);
        ctx.assign(ref, PDFRawStream.of(nd, z));
      } else if (filter === N.FlateDecode && len >= 1024) {
        const raw = unzlibSync(obj.contents);
        if (raw.length < len * 1.1) return; // barely compressible: nothing to win
        const z = zlibSync(raw, { level: 9 });
        if (z.length > len * 0.95) return;
        ctx.assign(ref, PDFRawStream.of(d.clone(ctx), z));
      }
    } catch {
      /* unreadable or odd stream: leave it */
    }
  });
}

// ---------- Pictures ----------

/** A picture that can be made smaller. */
interface Picture {
  ref: PDFRef;
  img: PDFRawStream;
  /** How it is stored. */
  is: Kind;
  /** The size it is shown at, if that could be worked out. */
  shown: Shown | undefined;
  /** It is a scanned page, or part of one. */
  scan: boolean;
}

interface Kind {
  w: number;
  h: number;
  /** Colour components: 1 grey, 3 RGB. */
  comps: 1 | 3;
  kind: 'jpeg' | 'flate';
  /** The colour space can stay as it is with 3-component output. */
  rgb: boolean;
  /** PNG predictor in use (Flate only). */
  png: boolean;
}

const numOf = (o: PDFObject | undefined): number | undefined => (o instanceof PDFNumber ? o.asNumber() : undefined);

/** What kind of picture this is, or null when it is one compress leaves alone. */
export function describePicture(img: PDFRawStream): Kind | null {
  const d = img.dict;
  const im = d.lookup(N.ImageMask);
  if (im instanceof PDFBool && im.asBoolean()) return null; // 1-bit stencil
  if (d.has(N.Mask) || d.has(N.Decode) || d.has(N.SMaskInData)) return null; // masked, inverted, JPEG 2000
  const smask = d.lookup(N.SMask);
  if (smask instanceof PDFStream && smask.dict.has(N.Matte)) return null; // the mask must keep the picture's size
  if (numOf(d.lookup(N.BitsPerComponent)) !== 8) return null;
  const w = numOf(d.lookup(N.Width)) ?? 0;
  const h = numOf(d.lookup(N.Height)) ?? 0;
  if (!(Number.isInteger(w) && Number.isInteger(h) && w >= 1 && h >= 1) || w * h > 60_000_000) return null;

  let filter = d.lookup(N.Filter);
  if (filter instanceof PDFArray) filter = filter.size() === 1 ? filter.lookup(0) : undefined;
  const kind = filter === N.DCTDecode ? 'jpeg' : filter === N.FlateDecode ? 'flate' : null;
  if (!kind) return null;

  const cs = d.lookup(N.ColorSpace);
  let comps: 1 | 3;
  if (cs === N.DeviceRGB) comps = 3;
  else if (cs === N.DeviceGray) comps = 1;
  else if (cs instanceof PDFArray && cs.lookup(0) === N.ICCBased) {
    const profile = cs.lookup(1);
    const n = profile instanceof PDFStream ? numOf(profile.dict.lookup(PDFName.of('N'))) : undefined;
    if (n !== 1 && n !== 3) return null;
    comps = n;
  } else return null; // CMYK, palette, Lab, separations: left alone

  let parms = d.lookup(N.DecodeParms);
  if (parms instanceof PDFArray) parms = parms.size() === 1 ? parms.lookup(0) : undefined;
  let png = false;
  if (kind === 'jpeg' && d.has(N.DecodeParms)) return null; // ColorTransform overrides the JPEG's own colour handling
  if (kind === 'flate' && parms instanceof PDFDict) {
    const predictor = numOf(parms.lookup(N.Predictor)) ?? 1;
    if (predictor >= 10) {
      if (numOf(parms.lookup(N.Colors)) !== comps || numOf(parms.lookup(N.Columns)) !== w) return null;
      const bpc = numOf(parms.lookup(N.BitsPerComponent));
      if (bpc !== undefined && bpc !== 8) return null;
      png = true;
    } else if (predictor !== 1) return null; // TIFF predictor
  } else if (kind === 'flate' && d.has(N.DecodeParms)) return null;
  return { w, h, comps, kind, rgb: comps === 3, png };
}

/** The pixel size a picture needs to keep `dpi` at the largest size it is shown. Unknown: as it is. */
export function targetSize(w: number, h: number, shown: Pick<Shown, 'w' | 'h'> | undefined, dpi: number): [number, number] {
  if (!shown) return [w, h];
  const need = Math.max((dpi * shown.w) / 72 / w, (dpi * shown.h) / 72 / h);
  if (!(need < 0.8)) return [w, h]; // already about right: another pass would cost quality for little
  const s = Math.max(need, 16 / Math.min(w, h));
  return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))];
}

/** Undo the PNG row filters a writer used before compressing. Null when the data is short or odd. */
export function unpredictPng(data: Uint8Array, w: number, h: number, comps: number): Uint8Array | null {
  const rowLen = w * comps;
  if (data.length < (rowLen + 1) * h) return null;
  const out = new Uint8Array(rowLen * h);
  let prev = new Uint8Array(rowLen);
  for (let y = 0; y < h; y++) {
    const at = y * (rowLen + 1);
    const type = data[at];
    const src = data.subarray(at + 1, at + 1 + rowLen);
    const row = out.subarray(y * rowLen, (y + 1) * rowLen);
    for (let i = 0; i < rowLen; i++) {
      const a = i >= comps ? row[i - comps]! : 0;
      const b = prev[i]!;
      const c = i >= comps ? prev[i - comps]! : 0;
      let v: number;
      switch (type) {
        case 0: v = 0; break;
        case 1: v = a; break;
        case 2: v = b; break;
        case 3: v = (a + b) >> 1; break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          v = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          break;
        }
        default: return null;
      }
      row[i] = src[i]! + v;
    }
    prev = row;
  }
  return out;
}

/** How many colours a sample of the picture has, and the share of the commonest. */
export function colourStats(raw: Uint8Array, comps: number, pixels: number): { distinct: number; top: number } {
  const step = Math.max(1, Math.floor(pixels / 65536));
  const counts = new Map<number, number>();
  let n = 0;
  for (let p = 0; p < pixels; p += step) {
    const o = p * comps;
    const key = comps === 3 ? (raw[o]! << 16) | (raw[o + 1]! << 8) | raw[o + 2]! : raw[o]!;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    n++;
  }
  let top = 0;
  for (const c of counts.values()) if (c > top) top = c;
  return { distinct: counts.size, top: n ? top / n : 1 };
}

/** May a lossless picture with these colours be saved as JPEG at this level? */
function jpegAllowed(toJpeg: LevelPlan['toJpeg'], comps: number, s: { distinct: number; top: number }): boolean {
  if (toJpeg === 'photos') return s.distinct >= (comps === 3 ? 2000 : 160) && s.top < 0.2;
  if (toJpeg === 'most') return s.distinct >= (comps === 3 ? 256 : 48) && s.top < 0.6;
  return false;
}

function toRgba(raw: Uint8Array, w: number, h: number, comps: number): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let p = 0, o = 0; p < w * h; p++, o += 4) {
    if (comps === 3) { data[o] = raw[p * 3]!; data[o + 1] = raw[p * 3 + 1]!; data[o + 2] = raw[p * 3 + 2]!; }
    else { const v = raw[p]!; data[o] = v; data[o + 1] = v; data[o + 2] = v; }
    data[o + 3] = 255;
  }
  return { width: w, height: h, data };
}

function fromRgba(px: Pixels, comps: number): Uint8Array {
  const n = px.width * px.height;
  const out = new Uint8Array(n * comps);
  for (let p = 0; p < n; p++) {
    if (comps === 3) { out[p * 3] = px.data[p * 4]!; out[p * 3 + 1] = px.data[p * 4 + 1]!; out[p * 3 + 2] = px.data[p * 4 + 2]!; }
    else out[p] = px.data[p * 4]!;
  }
  return out;
}

function inflate(img: PDFRawStream): Uint8Array {
  try {
    return unzlibSync(img.contents);
  } catch {
    return decodePDFRawStream(img).decode(); // more forgiving of damaged streams
  }
}

/** The new stream for a picture, in black and white or not; null when it can't be made, or isn't clearly smaller. */
async function shrinkPicture(doc: PDFDocument, p: Picture, plan: LevelPlan, codec: ImageCodec, bw = false): Promise<PDFRawStream | null> {
  try {
    return bw ? await inBlackAndWhite(doc, p, plan.bwDpi, codec) : await reduced(doc, p, plan, codec);
  } catch {
    return null; // this picture stays as it was
  }
}

const clearlySmaller = (bytes: Uint8Array | null, p: Picture): bytes is Uint8Array => bytes !== null && bytes.length <= p.img.contents.length * (1 - MIN_GAIN);

/** A picture with the detail `plan` keeps, as JPEG, or lossless when it is a flat graphic. */
async function reduced(doc: PDFDocument, p: Picture, plan: LevelPlan, codec: ImageCodec): Promise<PDFRawStream | null> {
  const { img, is, shown } = p;
  const [tw, th] = targetSize(is.w, is.h, shown, plan.dpi);
  // Canvas encoders write colour JPEGs: a grey picture gets an RGB colour space.
  const asJpeg = (bytes: Uint8Array) => rewritten(doc, img, bytes, tw, th, N.DCTDecode, is.rgb ? {} : { ColorSpace: N.DeviceRGB });

  if (is.kind === 'jpeg') {
    const out = await codec.jpegFromJpeg(withoutOrientation(img.contents), is.w, is.h, tw, th, plan.quality);
    return clearlySmaller(out, p) ? asJpeg(out) : null;
  }

  const raw = rawPixels(img, is);
  if (!raw) return null;
  const px = toRgba(raw, is.w, is.h, is.comps);
  if (jpegAllowed(plan.toJpeg, is.comps, colourStats(raw, is.comps, is.w * is.h))) {
    const out = await codec.jpegFromPixels(px, tw, th, plan.quality);
    if (clearlySmaller(out, p)) return asJpeg(out);
  }
  if (tw === is.w && th === is.h) return null;
  // Fewer pixels, same colours, still lossless.
  const scaled = await codec.resize(px, tw, th);
  if (!scaled) return null;
  const z = zlibSync(fromRgba(scaled, is.comps), { level: 9 });
  return clearlySmaller(z, p) ? rewritten(doc, img, z, tw, th, N.FlateDecode) : null;
}

/**
 * A scanned page as black print on white paper, one bit a pixel. A scan with
 * fewer pixels than `dpi` asks for is enlarged first, up to twice: its greys
 * then tell where between two pixels an edge runs, and letters stay smooth.
 */
async function inBlackAndWhite(doc: PDFDocument, p: Picture, dpi: number, codec: ImageCodec): Promise<PDFRawStream | null> {
  const { img, is, shown } = p;
  if (!shown) return null;
  const need = Math.max((dpi * shown.w) / 72 / is.w, (dpi * shown.h) / 72 / is.h);
  const k = Math.min(need, 2, Math.sqrt(MAX_BW_PIXELS / (is.w * is.h)));
  const w = Math.max(1, Math.round(is.w * k));
  const h = Math.max(1, Math.round(is.h * k));
  let px: Pixels | null;
  if (is.kind === 'jpeg') px = await codec.pixelsFromJpeg(withoutOrientation(img.contents), is.w, is.h, w, h);
  else {
    const raw = rawPixels(img, is);
    px = raw && (await codec.resize(toRgba(raw, is.w, is.h, is.comps), w, h));
  }
  if (!px) return null;
  const { bw } = cleanPage(px.data, w, h, 'bw');
  let black = 0;
  for (let i = 0; i < bw!.length; i++) if (!bw![i]) black++;
  if (black > MOSTLY_BLACK * bw!.length) return null;
  const fax = faxG4(bw!, w, h);
  if (!clearlySmaller(fax, p)) return null;
  return rewritten(doc, img, fax, w, h, N.CCITTFaxDecode, {
    BitsPerComponent: PDFNumber.of(1),
    ColorSpace: N.DeviceGray,
    DecodeParms: doc.context.obj({ K: -1, Columns: w, Rows: h }),
  });
}

/** The colour values of a lossless picture, row by row. Null when they are short or odd. */
function rawPixels(img: PDFRawStream, is: Kind): Uint8Array | null {
  const data = inflate(img);
  const raw = is.png ? unpredictPng(data, is.w, is.h, is.comps) : data;
  return raw && raw.length >= is.w * is.h * is.comps ? raw : null;
}

/** `img` with other data: `w`×`h` pixels of 8 bits a colour unless `more` says otherwise. */
function rewritten(doc: PDFDocument, img: PDFRawStream, bytes: Uint8Array, w: number, h: number, filter: PDFName, more: Record<string, PDFObject> = {}): PDFRawStream {
  const d = img.dict.clone(doc.context);
  d.delete(N.DecodeParms);
  d.delete(N.Length);
  const entries = { Width: PDFNumber.of(w), Height: PDFNumber.of(h), BitsPerComponent: PDFNumber.of(8), Filter: filter, ...more };
  for (const [key, value] of Object.entries(entries)) d.set(PDFName.of(key), value);
  return PDFRawStream.of(d, bytes);
}

/** The pictures of a file that can be made smaller (none unless `possible`), and how many it has in all. */
function picturesOf(doc: PDFDocument, possible: boolean): { list: Picture[]; total: number } {
  const found: [PDFRef, PDFRawStream][] = [];
  const masks = new Set<string>(); // pictures that are another picture's transparency
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.get(N.Subtype) !== N.Image) continue;
    found.push([ref, obj]);
    for (const key of [N.SMask, N.Mask]) {
      const m = obj.dict.get(key);
      if (m instanceof PDFRef) masks.add(m.tag);
    }
  }
  const pictures = found.filter(([ref]) => !masks.has(ref.tag));
  if (!possible || !pictures.length) return { list: [], total: pictures.length };
  const sizes = imagesShown(doc);
  const list: Picture[] = [];
  for (const [ref, img] of pictures) {
    const is = img.contents.length < MIN_BYTES ? null : describePicture(img);
    if (!is) continue;
    const shown = sizes.get(ref.tag);
    list.push({ ref, img, is, shown, scan: shown !== undefined && shown.cover >= SCANNED && !img.dict.has(N.SMask) });
  }
  return { list, total: pictures.length };
}
