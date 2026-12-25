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
import { dropStaleXrefs } from './pdfInspect';
import { loadPdf } from './pdfLoad';
import { dropPictureNotes } from './pdfPictures';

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
}

export const LEVELS: Record<CompressLevel, LevelPlan> = {
  light: { dpi: 220, quality: 0.85, toJpeg: 'never' },
  recommended: { dpi: 150, quality: 0.72, toJpeg: 'photos' },
  strong: { dpi: 100, quality: 0.55, toJpeg: 'most' },
};

/** RGBA pixels, rows from the top. */
export interface Pixels { width: number; height: number; data: Uint8ClampedArray }

/** The picture work only a browser can do. Each answers null when it can't. */
export interface ImageCodec {
  /** Decode a `w`×`h` JPEG, scale it to `tw`×`th` and encode it as JPEG. */
  jpegFromJpeg(jpeg: Uint8Array, w: number, h: number, tw: number, th: number, quality: number): Promise<Uint8Array | null>;
  /** Scale pixels to `tw`×`th` and encode them as JPEG. */
  jpegFromPixels(px: Pixels, tw: number, th: number, quality: number): Promise<Uint8Array | null>;
  /** Scale pixels to `tw`×`th`. */
  resize(px: Pixels, tw: number, th: number): Promise<Pixels | null>;
}

export type CompressStage = 'images' | 'streams' | 'saving';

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
}

export interface CompressOpts {
  /** Written as the file's Producer. */
  producer?: string;
  onProgress?: (stage: CompressStage, done: number, total: number) => void;
}

/** A new picture must be at least this much smaller than the old one to replace it. */
const MIN_GAIN = 0.08;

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
  const plan = LEVELS[level];
  const doc = await loadPdf(original, { ignoreEncryption: true });
  if (doc.isEncrypted) throw new Error(engineText('unlockFirst'));
  dropStaleXrefs(doc);
  stripPrivateData(doc);
  removeUnreachable(doc);
  dedupeStreams(doc);

  const { shrunk, total } = await shrinkImages(doc, plan, codec, opts.onProgress);
  dropPictureNotes(doc);
  deflateStreams(doc, opts.onProgress);
  dedupeStreams(doc); // pictures saved again may now be identical
  removeUnreachable(doc);

  if (opts.producer) doc.setProducer(opts.producer);
  doc.setModificationDate(new Date());
  // Object streams need PDF 1.5.
  if (!(parseFloat(doc.context.header.getVersionString()) >= 1.5)) doc.context.header = PDFHeader.forVersion(1, 5);
  opts.onProgress?.('saving', 0, 1);
  const out = await doc.save({ useObjectStreams: true, updateFieldAppearances: false, addDefaultPage: false });
  const smaller = out.length < original.length * 0.99;
  return {
    bytes: smaller ? out : original,
    before: original.length,
    after: smaller ? out.length : original.length,
    unchanged: !smaller,
    imagesShrunk: smaller ? shrunk : 0,
    images: total,
    imagesPossible: codec !== null,
  };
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
export function removeUnreachable(doc: PDFDocument): number {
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
  let removed = 0;
  for (const [ref] of ctx.enumerateIndirectObjects()) {
    if (!seen.has(ref.tag)) { ctx.delete(ref); removed++; }
  }
  return removed;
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

interface Picture {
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
export function describePicture(img: PDFRawStream): Picture | null {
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
export function targetSize(w: number, h: number, shown: Shown | undefined, dpi: number): [number, number] {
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

/** The new stream for a picture, or null to keep the old one. */
async function shrinkPicture(
  doc: PDFDocument,
  img: PDFRawStream,
  shown: Shown | undefined,
  plan: LevelPlan,
  codec: ImageCodec,
): Promise<PDFRawStream | null> {
  const pic = describePicture(img);
  if (!pic) return null;
  const old = img.contents.length;
  if (old < 4096) return null; // too small to be worth it
  const [tw, th] = targetSize(pic.w, pic.h, shown, plan.dpi);
  const smaller = (bytes: Uint8Array | null) => bytes !== null && bytes.length <= old * (1 - MIN_GAIN);
  // Canvas encoders write colour JPEGs: a grey picture gets an RGB colour space.
  const asJpeg = (bytes: Uint8Array, w: number, h: number) =>
    rewritten(doc, img, bytes, w, h, N.DCTDecode, pic.rgb ? undefined : N.DeviceRGB);

  if (pic.kind === 'jpeg') {
    const out = await codec.jpegFromJpeg(withoutOrientation(img.contents), pic.w, pic.h, tw, th, plan.quality);
    return out && smaller(out) ? asJpeg(out, tw, th) : null;
  }

  let raw = inflate(img);
  if (pic.png) {
    const plain = unpredictPng(raw, pic.w, pic.h, pic.comps);
    if (!plain) return null;
    raw = plain;
  }
  if (raw.length < pic.w * pic.h * pic.comps) return null;
  const px = toRgba(raw, pic.w, pic.h, pic.comps);
  if (jpegAllowed(plan.toJpeg, pic.comps, colourStats(raw, pic.comps, pic.w * pic.h))) {
    const out = await codec.jpegFromPixels(px, tw, th, plan.quality);
    if (out && smaller(out)) return asJpeg(out, tw, th);
  }
  if (tw === pic.w && th === pic.h) return null;
  // Fewer pixels, same colours, still lossless.
  const scaled = await codec.resize(px, tw, th);
  if (!scaled) return null;
  const z = zlibSync(fromRgba(scaled, pic.comps), { level: 9 });
  return smaller(z) ? rewritten(doc, img, z, tw, th, N.FlateDecode) : null;
}

function rewritten(doc: PDFDocument, img: PDFRawStream, bytes: Uint8Array, w: number, h: number, filter: PDFName, colorSpace?: PDFName): PDFRawStream {
  const d = img.dict.clone(doc.context);
  d.set(N.Width, PDFNumber.of(w));
  d.set(N.Height, PDFNumber.of(h));
  d.set(N.BitsPerComponent, PDFNumber.of(8));
  d.set(N.Filter, filter);
  d.delete(N.DecodeParms);
  d.delete(N.Length);
  if (colorSpace) d.set(N.ColorSpace, colorSpace);
  return PDFRawStream.of(d, bytes);
}

async function shrinkImages(
  doc: PDFDocument,
  plan: LevelPlan,
  codec: ImageCodec | null,
  onProgress?: CompressOpts['onProgress'],
): Promise<{ shrunk: number; total: number }> {
  const ctx = doc.context;
  const pictures: [PDFRef, PDFRawStream][] = [];
  const masks = new Set<string>(); // pictures that are another picture's transparency
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.get(N.Subtype) !== N.Image) continue;
    pictures.push([ref, obj]);
    for (const key of [N.SMask, N.Mask]) {
      const m = obj.dict.get(key);
      if (m instanceof PDFRef) masks.add(m.tag);
    }
  }
  const total = pictures.filter(([ref]) => !masks.has(ref.tag)).length;
  if (!codec || total === 0) return { shrunk: 0, total };
  const shown = imagesShown(doc);
  let shrunk = 0;
  let done = 0;
  for (const [ref, img] of pictures) {
    if (masks.has(ref.tag)) continue;
    onProgress?.('images', done++, total);
    try {
      const next = await shrinkPicture(doc, img, shown.get(ref.tag), plan, codec);
      if (next) { ctx.assign(ref, next); shrunk++; }
    } catch {
      /* this picture stays as it was */
    }
  }
  onProgress?.('images', total, total);
  return { shrunk, total };
}
