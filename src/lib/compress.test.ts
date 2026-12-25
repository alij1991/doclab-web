// Stage 3: Compress. Pictures shrink to the detail their largest appearance
// needs and only when clearly smaller; pictures compress can't handle safely
// are left byte for byte; leftovers and copies go; the file still opens with
// its text and form; and the original comes back when nothing smaller results.
// The browser's JPEG codec is replaced by a stand-in that records its calls.
import { describe, expect, it } from 'vitest';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  concatTransformationMatrix,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
  type PDFPage,
} from '@cantoo/pdf-lib';
import { zlibSync } from 'fflate';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  FIT_STEPS,
  colourStats,
  compressPdf,
  dedupeStreams,
  describePicture,
  fitPdf,
  removeUnreachable,
  targetSize,
  unpredictPng,
  type ImageCodec,
  type Pixels,
} from './pdfCompress';
import { jpegOrientation, withoutOrientation } from './exif';
import { api } from './pdfOps';
import es from '../i18n/es/editor.json';
import { useWords } from '../i18n/text';
import { LIMITS, limitText, progressText, resultText, sizeText, typedLimit } from './compressText';
import * as F from '../test/pdfFixtures';

type Call = { kind: 'jpeg' | 'pixels' | 'resize' | 'decode'; w?: number; h?: number; tw: number; th: number; q?: number; jpeg?: Uint8Array; px?: Pixels };

/** Lines of print on greyish paper, RGBA: a row of black bars every 40 rows, with a margin round them. */
function printed(w: number, h: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  const px = new Uint32Array(data.buffer);
  px.fill(0xffd7dee1); // 225, 222, 215
  const line = new Uint32Array(w).map((_, x) => (x > w * 0.1 && x < w * 0.9 && x % 60 < 40 ? 0xff2d2828 : 0xffd7dee1));
  for (let y = 0; y < h; y++) if (y % 40 < 12) px.set(line, y * w);
  return data;
}

/** Stands in for the browser: "encodes" a JPEG of about w×h/20 bytes and records every call. */
function fakeCodec(calls: Call[] = [], size: (w: number, h: number, q: number) => number = (w, h) => Math.max(64, Math.round((w * h) / 20))): ImageCodec {
  const out = (w: number, h: number, q: number) => {
    const b = new Uint8Array(size(w, h, q));
    b[0] = 0xff; b[1] = 0xd8;
    return b;
  };
  return {
    async pixelsFromJpeg(jpeg, w, h, tw, th) {
      calls.push({ kind: 'decode', jpeg, w, h, tw, th });
      return { width: tw, height: th, data: printed(tw, th) };
    },
    async jpegFromJpeg(jpeg, w, h, tw, th, q) { calls.push({ kind: 'jpeg', jpeg, w, h, tw, th, q }); return out(tw, th, q); },
    async jpegFromPixels(px, tw, th, q) { calls.push({ kind: 'pixels', px, tw, th, q }); return out(tw, th, q); },
    async resize(px, tw, th) {
      calls.push({ kind: 'resize', px, tw, th });
      // A real resize of noise keeps it noisy: fill with a repeating ramp that compresses a little.
      const data = new Uint8ClampedArray(tw * th * 4);
      for (let i = 0; i < data.length; i++) data[i] = (i * 7 + (i >> 5)) & 255;
      return { width: tw, height: th, data };
    },
  };
}

/** A JPEG-looking stream of `bytes` bytes for a w×h picture: its picture data fills it up to its end mark. */
function jpegBytes(w: number, h: number, bytes: number, orientation?: number): Uint8Array {
  const b = new Uint8Array(bytes);
  b.set(F.fakeJpeg(w, h, orientation).subarray(0, -2));
  b.set([0xff, 0xd9], bytes - 2);
  return b;
}

/** Pseudo-random bytes (deterministic): noise compresses to about its own size, like a photo. */
function noise(n: number, seed = 7): Uint8Array {
  const b = new Uint8Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; b[i] = x >>> 24; }
  return b;
}

function addPicture(doc: PDFDocument, dict: Record<string, unknown>, contents: Uint8Array): PDFRef {
  return doc.context.register(doc.context.stream(contents, { Type: 'XObject', Subtype: 'Image', BitsPerComponent: 8, ...dict } as never));
}

function draw(page: PDFPage, ref: PDFRef, w: number, h: number) {
  const name = page.node.newXObject('Im', ref);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(w, 0, 0, h, 36, 36), drawObject(name), popGraphicsState());
}

/** The picture streams of a saved file, in object order. */
async function pictures(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  return doc.context
    .enumerateIndirectObjects()
    .filter(([, o]) => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'))
    .map(([ref, o]) => ({ ref, s: o as PDFRawStream, get: (k: string) => (o as PDFRawStream).dict.lookup(PDFName.of(k)) }));
}

const num = (o: unknown) => (o instanceof PDFNumber ? o.asNumber() : undefined);

/** Byte-for-byte equality. toEqual walks big arrays one element at a time and takes seconds. */
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && Buffer.compare(a, b) === 0;

describe('withoutOrientation', () => {
  it('sets the EXIF orientation to 1 in a copy, in both byte orders', () => {
    for (const order of ['II', 'MM'] as const) {
      const src = F.fakeJpeg(40, 30, 6, order);
      const out = withoutOrientation(src);
      expect(jpegOrientation(out)).toBe(1);
      expect(jpegOrientation(src)).toBe(6); // the original is untouched
      expect(out.length).toBe(src.length);
    }
  });
  it('returns the same bytes when there is nothing to change', () => {
    const plain = F.fakeJpeg(40, 30);
    expect(withoutOrientation(plain)).toBe(plain);
  });
});

describe('picture helpers', () => {
  it('undoes every PNG row filter', () => {
    const w = 3, h = 4, comps = 3;
    const pixels = noise(w * h * comps, 3);
    // Encode row by row with filters 0..4 (None, Sub, Up, Average, Paeth), then undo.
    const enc = new Uint8Array((w * comps + 1) * h);
    for (let y = 0; y < h; y++) {
      const type = y % 5;
      enc[y * (w * comps + 1)] = type;
      for (let i = 0; i < w * comps; i++) {
        const cur = pixels[y * w * comps + i]!;
        const a = i >= comps ? pixels[y * w * comps + i - comps]! : 0;
        const b = y > 0 ? pixels[(y - 1) * w * comps + i]! : 0;
        const c = y > 0 && i >= comps ? pixels[(y - 1) * w * comps + i - comps]! : 0;
        const p = a + b - c;
        const pred = [0, a, b, (a + b) >> 1, Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c][type]!;
        enc[y * (w * comps + 1) + 1 + i] = (cur - pred) & 255;
      }
    }
    expect(unpredictPng(enc, w, h, comps)).toEqual(pixels);
    expect(unpredictPng(enc.subarray(0, 10), w, h, comps)).toBeNull();
  });

  it('tells flat graphics from photographs', () => {
    const flat = new Uint8Array(300 * 300 * 3).fill(255);
    expect(colourStats(flat, 3, 300 * 300)).toEqual({ distinct: 1, top: 1 });
    const photo = colourStats(noise(300 * 300 * 3), 3, 300 * 300);
    expect(photo.distinct).toBeGreaterThan(20000);
    expect(photo.top).toBeLessThan(0.01);
  });

  it('sizes a picture for the detail it is shown at', () => {
    // 3000 px across, shown 4 inches wide: 150 ppi needs 600 px.
    expect(targetSize(3000, 1500, { w: 288, h: 144 }, 150)).toEqual([600, 300]);
    // Unknown size, or already close: as it is.
    expect(targetSize(3000, 1500, undefined, 150)).toEqual([3000, 1500]);
    expect(targetSize(700, 350, { w: 288, h: 144 }, 150)).toEqual([700, 350]);
    // Stretched more one way: the needier side decides.
    expect(targetSize(1000, 1000, { w: 72, h: 288 }, 100)).toEqual([400, 400]);
  });

  it('only takes pictures it can re-encode safely', async () => {
    const doc = await PDFDocument.create();
    const pic = (dict: Record<string, unknown>) => doc.context.stream(new Uint8Array(10), {
      Type: 'XObject', Subtype: 'Image', Width: 10, Height: 10, BitsPerComponent: 8, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode', ...dict,
    } as never);
    expect(describePicture(pic({}))).toMatchObject({ kind: 'jpeg', comps: 3 });
    expect(describePicture(pic({ ColorSpace: 'DeviceGray', Filter: 'FlateDecode' }))).toMatchObject({ kind: 'flate', comps: 1, rgb: false });
    expect(describePicture(pic({ ColorSpace: 'DeviceCMYK' }))).toBeNull();
    expect(describePicture(pic({ BitsPerComponent: 1 }))).toBeNull();
    expect(describePicture(pic({ Decode: [1, 0, 1, 0, 1, 0] }))).toBeNull();
    expect(describePicture(pic({ ImageMask: true }))).toBeNull();
    expect(describePicture(pic({ Filter: 'JPXDecode' }))).toBeNull();
    expect(describePicture(pic({ Filter: 'CCITTFaxDecode' }))).toBeNull();
    expect(describePicture(pic({ Filter: ['FlateDecode', 'DCTDecode'] }))).toBeNull();
    expect(describePicture(pic({ ColorSpace: ['Indexed', 'DeviceRGB', 1, PDFNumber.of(0)] }))).toBeNull();
    expect(describePicture(pic({ DecodeParms: { ColorTransform: 0 } }))).toBeNull();
    expect(describePicture(pic({ Mask: [0, 0, 0, 0, 0, 0] }))).toBeNull();
    expect(describePicture(pic({ Filter: 'FlateDecode', DecodeParms: { Predictor: 15, Colors: 3, Columns: 10 } }))).toMatchObject({ png: true });
    expect(describePicture(pic({ Filter: 'FlateDecode', DecodeParms: { Predictor: 15, Columns: 10 } }))).toBeNull(); // Colors would default to 1
    expect(describePicture(pic({ Filter: 'FlateDecode', DecodeParms: { Predictor: 2, Colors: 3, Columns: 10 } }))).toBeNull(); // TIFF
    const matte = doc.context.register(doc.context.stream(new Uint8Array(4), { Subtype: 'Image', Matte: [0, 0, 0] }));
    expect(describePicture(pic({ SMask: matte }))).toBeNull();
  });
});

describe('structure clean-up', () => {
  it('deletes objects nothing reachable points at', async () => {
    const doc = await F.plain(2);
    const orphan = doc.context.register(doc.context.obj({ Unused: true }));
    const orphanStream = doc.context.register(doc.context.stream(new Uint8Array(500)));
    const reopened = await PDFDocument.load(await doc.save());
    const before = reopened.context.enumerateIndirectObjects().length;
    expect(removeUnreachable(reopened)).toBeGreaterThanOrEqual(2);
    expect(reopened.context.lookup(orphan)).toBeUndefined();
    expect(reopened.context.lookup(orphanStream)).toBeUndefined();
    expect(reopened.context.enumerateIndirectObjects().length).toBeLessThan(before);
    expect(reopened.getPageCount()).toBe(2);
  });

  it('merges identical pictures and points every page at the one kept', async () => {
    const doc = await F.plain(2);
    const bytes = jpegBytes(400, 300, 30000);
    const a = addPicture(doc, { Width: 400, Height: 300, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }, bytes);
    const b = addPicture(doc, { Width: 400, Height: 300, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }, bytes.slice());
    draw(doc.getPage(0), a, 100, 75);
    draw(doc.getPage(1), b, 100, 75);
    const reopened = await PDFDocument.load(await doc.save());
    expect(dedupeStreams(reopened)).toBe(1);
    const used = reopened.getPages().map((p) => {
      const x = p.node.Resources()!.lookup(PDFName.of('XObject'), PDFDict);
      return (x.entries()[0]![1] as PDFRef).tag;
    });
    expect(used[0]).toBe(used[1]);
  });
});

describe('compressPdf', () => {
  it('shrinks a JPEG to the detail it is shown at and reports it', async () => {
    const doc = await F.plain(1);
    const big = addPicture(doc, { Width: 3000, Height: 1500, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }, jpegBytes(3000, 1500, 900_000, 6));
    draw(doc.getPage(0), big, 288, 144); // 4 × 2 inches
    const input = await F.save(doc);
    const calls: Call[] = [];
    const r = await compressPdf(input, 'recommended', fakeCodec(calls));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ kind: 'jpeg', w: 3000, h: 1500, tw: 600, th: 300, q: 0.72 });
    expect(jpegOrientation(calls[0]!.jpeg!)).toBe(1); // decoded as stored, the way PDF readers show it
    expect(r).toMatchObject({ unchanged: false, imagesShrunk: 1, images: 1, imagesPossible: true, before: input.byteLength });
    expect(r.after).toBe(r.bytes.length);
    expect(r.after).toBeLessThan(r.before / 10);
    const [p] = await pictures(r.bytes);
    expect([num(p!.get('Width')), num(p!.get('Height'))]).toEqual([600, 300]);
    expect(p!.get('Filter')).toBe(PDFName.of('DCTDecode'));
    expect(p!.get('ColorSpace')).toBe(PDFName.of('DeviceRGB'));
  });

  it('keeps more detail at Light and less at Strong', async () => {
    const doc = await F.plain(1);
    const big = addPicture(doc, { Width: 3000, Height: 1500, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }, jpegBytes(3000, 1500, 900_000));
    draw(doc.getPage(0), big, 288, 144);
    const input = await F.save(doc);
    const light: Call[] = [];
    const strong: Call[] = [];
    await compressPdf(input, 'light', fakeCodec(light));
    await compressPdf(input, 'strong', fakeCodec(strong));
    expect(light[0]).toMatchObject({ tw: 880, th: 440, q: 0.85 });
    expect(strong[0]).toMatchObject({ tw: 400, th: 200, q: 0.55 });
  });

  it('gives a grey JPEG an RGB colour space, since the encoder writes colour', async () => {
    const doc = await F.plain(1);
    const grey = addPicture(doc, { Width: 2000, Height: 1000, ColorSpace: 'DeviceGray', Filter: 'DCTDecode' }, jpegBytes(2000, 1000, 400_000));
    draw(doc.getPage(0), grey, 144, 72);
    const r = await compressPdf(await F.save(doc), 'recommended', fakeCodec());
    const [p] = await pictures(r.bytes);
    expect(p!.get('ColorSpace')).toBe(PDFName.of('DeviceRGB'));
  });

  it('leaves alone what it cannot re-encode safely, and masks', async () => {
    const doc = await F.plain(1);
    const page = doc.getPage(0);
    const keep = [
      addPicture(doc, { Width: 2000, Height: 1000, ColorSpace: 'DeviceCMYK', Filter: 'DCTDecode' }, jpegBytes(2000, 1000, 300_000)),
      addPicture(doc, { Width: 2000, Height: 1000, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode', Decode: [1, 0, 1, 0, 1, 0] }, jpegBytes(2000, 1000, 300_000)),
      addPicture(doc, { Width: 2000, Height: 1000, ImageMask: true, BitsPerComponent: 1, Filter: 'FlateDecode' }, zlibSync(noise(250_000))),
    ];
    for (const k of keep) draw(page, k, 144, 72);
    const mask = addPicture(doc, { Width: 2000, Height: 1000, ColorSpace: 'DeviceGray', Filter: 'FlateDecode' }, zlibSync(noise(2_000_000)));
    const withMask = addPicture(doc, { Width: 2000, Height: 1000, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode', SMask: mask }, jpegBytes(2000, 1000, 300_000));
    draw(page, withMask, 144, 72);
    const input = await F.save(doc);
    const calls: Call[] = [];
    const r = await compressPdf(input, 'strong', fakeCodec(calls));
    // Only the picture with the soft mask was re-encoded; its mask, untouched, still belongs to it.
    expect(calls.map((c) => c.kind)).toEqual(['jpeg']);
    const [was, now] = [await PDFDocument.load(input), await PDFDocument.load(r.bytes)];
    for (const k of [...keep, mask]) {
      expect(sameBytes((now.context.lookup(k) as PDFRawStream).contents, (was.context.lookup(k) as PDFRawStream).contents)).toBe(true);
    }
    const masked = (now.context.lookup(withMask) as PDFRawStream).dict;
    expect(num(masked.lookup(PDFName.of('Width')))).toBe(200);
    expect(masked.get(PDFName.of('SMask'))).toBe(mask);
  });

  it('turns a lossless photograph into JPEG, and shrinks flat graphics losslessly', async () => {
    const doc = await F.plain(1);
    const w = 1200, h = 800;
    const photoPx = noise(w * h * 3, 11);
    const photo = addPicture(doc, { Width: w, Height: h, ColorSpace: 'DeviceRGB', Filter: 'FlateDecode' }, zlibSync(photoPx));
    // Eight colours scattered at random: compresses poorly but is a graphic, not a photo.
    const levels = noise(w * h, 5);
    const flatPx = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) { const c = levels[i]! & 7; flatPx[i * 3] = c * 30; flatPx[i * 3 + 1] = 255 - c * 30; flatPx[i * 3 + 2] = c * 10; }
    const flat = addPicture(doc, { Width: w, Height: h, ColorSpace: 'DeviceRGB', Filter: 'FlateDecode' }, zlibSync(flatPx));
    draw(doc.getPage(0), photo, 144, 96);
    draw(doc.getPage(0), flat, 144, 96);
    const calls: Call[] = [];
    const r = await compressPdf(await F.save(doc), 'recommended', fakeCodec(calls));
    expect(calls.map((c) => c.kind).sort()).toEqual(['pixels', 'resize']);
    const sent = calls.find((c) => c.kind === 'pixels')!.px!;
    expect(sent.data.subarray(0, 8)).toEqual(new Uint8ClampedArray([photoPx[0]!, photoPx[1]!, photoPx[2]!, 255, photoPx[3]!, photoPx[4]!, photoPx[5]!, 255]));
    const pics = await pictures(r.bytes);
    expect(pics.map((p) => p.get('Filter')).sort()).toEqual([PDFName.of('DCTDecode'), PDFName.of('FlateDecode')]);
    const lossless = pics.find((p) => p.get('Filter') === PDFName.of('FlateDecode'))!;
    expect([num(lossless.get('Width')), num(lossless.get('Height'))]).toEqual([300, 200]);
  });

  it('reads pictures saved with a PNG predictor', async () => {
    const doc = await F.plain(1);
    const w = 600, h = 400;
    const px = noise(w * h * 3, 9);
    const rows = new Uint8Array((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) {
      rows[y * (w * 3 + 1)] = 2; // Up
      for (let i = 0; i < w * 3; i++) rows[y * (w * 3 + 1) + 1 + i] = (px[y * w * 3 + i]! - (y ? px[(y - 1) * w * 3 + i]! : 0)) & 255;
    }
    const pic = addPicture(doc, { Width: w, Height: h, ColorSpace: 'DeviceRGB', Filter: 'FlateDecode', DecodeParms: { Predictor: 15, Colors: 3, Columns: w } }, zlibSync(rows));
    draw(doc.getPage(0), pic, 144, 96);
    const calls: Call[] = [];
    await compressPdf(await F.save(doc), 'recommended', fakeCodec(calls));
    const sent = calls[0]!.px!;
    const back = new Uint8Array(w * h * 3);
    for (let p = 0; p < w * h; p++) { back[p * 3] = sent.data[p * 4]!; back[p * 3 + 1] = sent.data[p * 4 + 1]!; back[p * 3 + 2] = sent.data[p * 4 + 2]!; }
    expect(sameBytes(back, px)).toBe(true);
  });

  it('keeps a picture when the new one is not clearly smaller', async () => {
    const doc = await F.plain(1);
    const pic = addPicture(doc, { Width: 1000, Height: 500, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }, jpegBytes(1000, 500, 50_000));
    draw(doc.getPage(0), pic, 500, 250);
    const r = await compressPdf(await F.save(doc), 'recommended', fakeCodec([], () => 48_000));
    expect(r.imagesShrunk).toBe(0);
  });

  it('does not shrink a picture whose size it could not work out', async () => {
    const doc = await F.plain(1);
    const pic = addPicture(doc, { Width: 3000, Height: 1500, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }, jpegBytes(3000, 1500, 900_000));
    doc.getPage(0).node.newXObject('Im', pic); // listed, drawn nowhere it can read
    const ap = doc.context.register(doc.context.stream('q 288 0 0 144 0 0 cm /I Do Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 288, 144], Resources: { XObject: { I: pic } } }));
    const annot = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Stamp', Rect: [0, 0, 288, 144], AP: { N: ap } }));
    doc.getPage(0).node.set(PDFName.of('Annots'), doc.context.obj([annot]));
    const calls: Call[] = [];
    await compressPdf(await F.save(doc), 'strong', fakeCodec(calls));
    expect(calls[0]).toMatchObject({ tw: 3000, th: 1500 }); // re-encoded at full size only
  });

  it('removes editing data and thumbnails, and compresses raw streams', async () => {
    const doc = await F.plain(1);
    const page = doc.getPage(0);
    const editing = doc.context.register(doc.context.stream(noise(200_000)));
    page.node.set(PDFName.of('PieceInfo'), doc.context.obj({ Illustrator: { Private: editing } }));
    const thumb = addPicture(doc, { Width: 100, Height: 100, ColorSpace: 'DeviceRGB' }, noise(30_000));
    page.node.set(PDFName.of('Thumb'), thumb);
    const raw = doc.context.register(doc.context.stream('0 0 m 10 10 l S\n'.repeat(3000)));
    const contents = page.node.get(PDFName.of('Contents'));
    if (contents instanceof PDFArray) contents.push(raw);
    else page.node.set(PDFName.of('Contents'), doc.context.obj([contents!, raw]));
    const input = await F.save(doc);
    const r = await compressPdf(input, 'light', null);
    expect(r.imagesPossible).toBe(false);
    expect(r.after).toBeLessThan(input.byteLength - 270_000);
    const out = await PDFDocument.load(r.bytes);
    expect(out.getPage(0).node.has(PDFName.of('PieceInfo'))).toBe(false);
    expect(out.getPage(0).node.has(PDFName.of('Thumb'))).toBe(false);
    const rawNow = out.context.lookup(raw) as PDFRawStream;
    expect(rawNow.dict.get(PDFName.of('Filter'))).toBe(PDFName.of('FlateDecode'));
    expect(out.context.header.getVersionString()).toBe('1.7');
    // Still reads as text.
    const pdf = await getDocument({ data: r.bytes.slice(), useWorkerFetch: false, verbosity: 0 }).promise;
    const items = (await (await pdf.getPage(1)).getTextContent()).items as { str: string }[];
    expect(items.some((i) => i.str === 'Page 1')).toBe(true);
  });

  it('gives back the original when nothing smaller results', async () => {
    const input = await F.save(await F.plain(2));
    const r = await compressPdf(input, 'strong', fakeCodec());
    expect(r.unchanged).toBe(true);
    expect(r.after).toBe(r.before);
    expect(r.bytes).toEqual(new Uint8Array(input));
  });

  it('keeps a form working', async () => {
    const doc = await F.fullForm();
    const pic = addPicture(doc, { Width: 3000, Height: 1500, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }, jpegBytes(3000, 1500, 900_000));
    draw(doc.getPage(0), pic, 288, 144);
    const input = await F.save(doc);
    const before = await api.formInfo(input.slice(0));
    const r = await compressPdf(input, 'recommended', fakeCodec());
    expect(r.unchanged).toBe(false);
    const after = await api.formInfo(F.ab(r.bytes));
    expect(after.fields.map((f) => [f.name, f.kind])).toEqual(before.fields.map((f) => [f.name, f.kind]));
  });

  it('makes scanned pages black and white when asked, and nothing else', async () => {
    const doc = await F.plain(2); // 612 x 792 points
    const [first, second] = doc.getPages() as [PDFPage, PDFPage];
    const scan = addPicture(doc, { Width: 1700, Height: 2200, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }, jpegBytes(1700, 2200, 900_000, 6)); // 200 dpi
    first.pushOperators(pushGraphicsState(), concatTransformationMatrix(612, 0, 0, 792, 0, 0), drawObject(first.node.newXObject('Im', scan)), popGraphicsState());
    const photo = addPicture(doc, { Width: 1000, Height: 800, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }, jpegBytes(1000, 800, 300_000));
    draw(second, photo, 200, 160);
    const input = await F.save(doc);

    const calls: Call[] = [];
    const r = await compressPdf(input, 'recommended', fakeCodec(calls), { bw: true });
    expect(calls.map((c) => c.kind).sort()).toEqual(['decode', 'jpeg']);
    const read = calls.find((c) => c.kind === 'decode')!;
    expect([read.w, read.h, read.tw, read.th]).toEqual([1700, 2200, 2550, 3300]); // enlarged to 300 dpi
    expect(jpegOrientation(read.jpeg!)).toBe(1);
    const page = (await pictures(r.bytes)).find((p) => p.ref === scan)!;
    expect(['Width', 'Height', 'BitsPerComponent'].map((k) => num(page.get(k)))).toEqual([2550, 3300, 1]);
    expect(page.get('Filter')).toBe(PDFName.of('CCITTFaxDecode'));
    expect(page.get('ColorSpace')).toBe(PDFName.of('DeviceGray'));
    const parms = page.get('DecodeParms') as PDFDict;
    expect(['K', 'Columns', 'Rows'].map((k) => num(parms.lookup(PDFName.of(k))))).toEqual([-1, 2550, 3300]);
    expect(r).toMatchObject({ imagesShrunk: 2, images: 2 });
    expect(r.noScans).toBeUndefined();

    // Fewer pixels at Strong, never more than twice the scan's own, and colour stays unless asked.
    const strong: Call[] = [];
    await compressPdf(input, 'strong', fakeCodec(strong), { bw: true });
    expect(strong.find((c) => c.kind === 'decode')).toMatchObject({ tw: 1700, th: 2200 });
    const colour: Call[] = [];
    await compressPdf(input, 'recommended', fakeCodec(colour));
    expect(colour.map((c) => c.kind)).toEqual(['jpeg', 'jpeg']);
  });

  it('enlarges a coarse scan no more than twice, and says when no page is a scan', async () => {
    const doc = await F.plain(1);
    const page = doc.getPage(0);
    const coarse = addPicture(doc, { Width: 612, Height: 792, ColorSpace: 'DeviceGray', Filter: 'DCTDecode' }, jpegBytes(612, 792, 200_000)); // 72 dpi
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(612, 0, 0, 792, 0, 0), drawObject(page.node.newXObject('Im', coarse)), popGraphicsState());
    const calls: Call[] = [];
    await compressPdf(await F.save(doc), 'light', fakeCodec(calls), { bw: true });
    expect(calls[0]).toMatchObject({ kind: 'decode', tw: 1224, th: 1584 });

    const plain = await F.plain(1);
    draw(plain.getPage(0), addPicture(plain, { Width: 1000, Height: 800, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }, jpegBytes(1000, 800, 300_000)), 200, 160);
    const none = await compressPdf(await F.save(plain), 'light', fakeCodec(), { bw: true });
    expect(none).toMatchObject({ unchanged: false, noScans: true });
  });

  it('keeps the colours of a page that would turn mostly black', async () => {
    const doc = await F.plain(1);
    const page = doc.getPage(0);
    const scan = addPicture(doc, { Width: 1700, Height: 2200, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }, jpegBytes(1700, 2200, 900_000));
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(612, 0, 0, 792, 0, 0), drawObject(page.node.newXObject('Im', scan)), popGraphicsState());
    const calls: Call[] = [];
    const codec = fakeCodec(calls);
    const photo: ImageCodec = { ...codec, pixelsFromJpeg: async (_j, _w, _h, tw, th) => ({ width: tw, height: th, data: new Uint8ClampedArray(tw * th * 4).map((_, i) => ((i >> 2) % 9 < 7 ? 30 : 240)) }) };
    const r = await compressPdf(await F.save(doc), 'strong', photo, { bw: true });
    expect(calls.map((c) => c.kind)).toEqual(['jpeg']);
    expect((await pictures(r.bytes))[0]!.get('Filter')).toBe(PDFName.of('DCTDecode'));
  });

  it('treats a scan that black and white would not make smaller like any other picture', async () => {
    const doc = await F.plain(1);
    const page = doc.getPage(0);
    const scan = addPicture(doc, { Width: 1700, Height: 2200, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }, jpegBytes(1700, 2200, 5_000));
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(612, 0, 0, 792, 0, 0), drawObject(page.node.newXObject('Im', scan)), popGraphicsState());
    const calls: Call[] = [];
    const r = await compressPdf(await F.save(doc), 'strong', fakeCodec(calls, () => 2_000), { bw: true });
    expect(calls.map((c) => c.kind)).toEqual(['decode', 'jpeg']);
    const [made] = await pictures(r.bytes);
    expect(made!.get('Filter')).toBe(PDFName.of('DCTDecode'));
    expect(made!.s.contents.length).toBe(2_000);
  });

  it('says to unlock a protected file first', async () => {
    await expect(compressPdf(await F.userPassword(), 'recommended', fakeCodec())).rejects.toThrow(/Unlock/);
  });
});

describe('fitPdf', () => {
  /** Letter pages with a scan each; `bytes` is how large each picture is. At half the page's width they are photos, not scans. */
  async function scans(count: number, bytes: (k: number) => number = () => 900_000, width = 612) {
    const doc = await F.plain(count);
    doc.getPages().forEach((page, k) => {
      const ref = addPicture(doc, { Width: 1700, Height: 2200, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }, jpegBytes(1700, 2200, bytes(k)).fill(k & 255, 600, 700));
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(width, 0, 0, (width * 792) / 612, 0, 0), drawObject(page.node.newXObject('Im', ref)), popGraphicsState());
    });
    return F.save(doc);
  }
  /** Sizes that go down with quality too, like a real encoder's: at the last step a scanned page takes 19 KB. */
  const size = (w: number, h: number, q: number) => Math.round((w * h * q) / 10);
  const steps = (calls: Call[]) => [...new Set(calls.map((c) => c.q))].sort((a, b) => b! - a!);

  it('hands back a file that is within the limit already', async () => {
    const input = await scans(1);
    const calls: Call[] = [];
    const r = await fitPdf(input, input.byteLength, fakeCodec(calls));
    expect(r).toMatchObject({ unchanged: true, fit: { limit: input.byteLength, ok: true } });
    expect(r.bytes.length).toBe(input.byteLength);
    expect(calls).toEqual([]);
  });

  it('leaves the pictures alone when packing the rest is enough', async () => {
    const doc = await F.plain(1);
    const page = doc.getPage(0);
    draw(page, addPicture(doc, { Width: 1000, Height: 800, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }, jpegBytes(1000, 800, 300_000)), 200, 160);
    page.node.set(PDFName.of('PieceInfo'), doc.context.obj({ Private: doc.context.register(doc.context.stream(noise(200_000))) }));
    const input = await F.save(doc);
    expect(input.byteLength).toBeGreaterThan(500_000);
    const calls: Call[] = [];
    const r = await fitPdf(input, 320_000, fakeCodec(calls));
    expect(r).toMatchObject({ unchanged: false, imagesShrunk: 0, images: 1, fit: { ok: true } });
    expect(r.after).toBeLessThanOrEqual(320_000);
    expect(calls).toEqual([]);
  });

  /** What a scan of these weighs at a step, and how wide it is. */
  const at = ({ dpi, quality }: (typeof FIT_STEPS)[number]) => {
    const [w, h] = targetSize(1700, 2200, { w: 612, h: 792 }, dpi);
    return { w, bytes: size(w, h, quality) };
  };

  it('takes the gentlest step that gets under the limit', async () => {
    const input = await scans(2);
    const taken = new Set<number>();
    for (const limit of [900_000, 500_000, 300_000, 150_000, 90_000]) {
      const r = await fitPdf(input, limit, fakeCodec([], size));
      expect(r).toMatchObject({ unchanged: false, imagesShrunk: 2, fit: { limit, ok: true } });
      expect(r.bytes.length).toBe(r.after);
      expect(r.after).toBeLessThanOrEqual(limit);
      const made = await pictures(r.bytes);
      const rest = r.after - made.reduce((n, p) => n + p.s.contents.length, 0);
      const first = FIT_STEPS.findIndex((s) => rest + 2 * at(s).bytes <= limit);
      expect(made.map((p) => [num(p.get('Width')), p.s.contents.length])).toEqual(Array(2).fill([at(FIT_STEPS[first]!).w, at(FIT_STEPS[first]!).bytes]));
      taken.add(first);
    }
    expect(taken.size).toBe(5);
  });

  it('warns when so little detail is left that small print may suffer', async () => {
    const input = await scans(2);
    expect((await fitPdf(input, 90_000, fakeCodec([], size))).fit!.rough).toBeUndefined();
    expect((await fitPdf(input, 50_000, fakeCodec([], size))).fit).toMatchObject({ ok: true, rough: true });
  });

  it('does the same for scans that stay in colour though black and white was asked for', async () => {
    const input = await scans(2);
    const noBw: ImageCodec = { ...fakeCodec([], size), pixelsFromJpeg: async () => null };
    for (const [limit, step] of [[500_000, 3], [50_000, 12]] as const) {
      const r = await fitPdf(input, limit, noBw, { bw: true });
      const made = (await pictures(r.bytes)).map((p) => [num(p.get('Width')), p.s.contents.length]);
      expect(made).toEqual(Array(2).fill([at(FIT_STEPS[step]!).w, at(FIT_STEPS[step]!).bytes]));
      expect(r.after).toBeLessThanOrEqual(limit);
      expect(r.fit!.rough).toBe(limit === 50_000 ? true : undefined);
    }
  });

  it('keeps the file as it was when the limit is out of reach, and says what is possible', async () => {
    const input = await scans(2);
    const r = await fitPdf(input, 25_000, fakeCodec([], size));
    expect(r).toMatchObject({ unchanged: true, imagesShrunk: 0, images: 2, fit: { limit: 25_000, ok: false } });
    expect(Buffer.compare(r.bytes, new Uint8Array(input))).toBe(0);
    expect(r.fit!.least).toBeGreaterThan(38_000);
    expect(r.fit!.least).toBeLessThan(45_000);
    expect(r.fit!.inBw).toBe(true); // in black and white the two pages would fit
  });

  it('fits in black and white what is too large in colour', async () => {
    const input = await scans(2);
    const bw = await fitPdf(input, 25_000, fakeCodec([], size), { bw: true });
    expect(bw.fit).toMatchObject({ ok: true });
    expect(bw.after).toBeLessThanOrEqual(25_000);
  });

  it('does not offer black and white where that is too large as well', async () => {
    const input = await scans(1);
    const none = await fitPdf(input, 2_000, fakeCodec([], size));
    expect(none.fit).toMatchObject({ ok: false });
    expect(none.fit!.inBw).toBeUndefined();
  });

  it('knows the size of a long scan from a few of its pages', async () => {
    const input = await scans(40, (k) => (k % 10 ? 300_000 : 900_000)); // every tenth page is a larger picture
    const calls: Call[] = [];
    const r = await fitPdf(input, 3_000_000, fakeCodec(calls, size));
    expect(r.fit).toMatchObject({ ok: true });
    expect(r.after).toBeLessThanOrEqual(3_000_000);
    expect(r.after).toBeGreaterThan(2_200_000); // not far below, either
    expect(calls.length).toBeLessThan(40 + 5 * 12); // each page once, and a dozen for each try
    expect(steps(calls).length).toBeGreaterThan(2);
  });

  it('goes a step further when the pages it tried were not like the others', async () => {
    const input = await scans(40, () => 500_000);
    // A page is worth its own size in this file: the ones tried come out smaller than the rest.
    let seen = 0;
    const fickle = (w: number, h: number, q: number) => Math.round(size(w, h, q) * (seen++ < 5 * 12 ? 0.8 : 1.05));
    const r = await fitPdf(input, 3_000_000, fakeCodec([], fickle));
    expect(r.fit).toMatchObject({ ok: true });
    expect(r.after).toBeLessThanOrEqual(3_000_000);
  });

  it('never names a size within the limit, or above the file\'s own, as the least', async () => {
    // The pages tried say it fits, and the whole file does not.
    let seen = 0;
    const fickle = (w: number, h: number, q: number) => Math.round(size(w, h, q) * (seen++ < 12 ? 0.6 : 1.6));
    const input = await scans(20, () => 200_000, 306);
    const r = await fitPdf(input, 90_000, fakeCodec([], fickle));
    expect(r).toMatchObject({ unchanged: true, fit: { ok: false } });
    expect(r.fit!.least).toBeGreaterThan(90_000);
    // A file that only grows when it is packed again.
    const tight = (await compressPdf(await F.save(await F.plain(3)), 'light', null)).bytes;
    const text = await fitPdf(tight, tight.length - 1, null, { producer: 'A name much longer than the one that is in the file now' });
    expect(text.fit).toMatchObject({ ok: false, least: tight.length });
  });

  it('knows that a colour profile goes with the colours', async () => {
    const doc = await F.plain(1);
    const profile = doc.context.register(doc.context.stream(noise(60_000), { N: 3, Alternate: 'DeviceRGB' }));
    const page = doc.getPage(0);
    const ref = addPicture(doc, { Width: 1700, Height: 2200, ColorSpace: ['ICCBased', profile], Filter: 'DCTDecode' }, jpegBytes(1700, 2200, 900_000));
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(612, 0, 0, 792, 0, 0), drawObject(page.node.newXObject('Im', ref)), popGraphicsState());
    const input = await F.save(doc);
    const bw = await fitPdf(input, 40_000, fakeCodec([], size), { bw: true }); // less than the profile alone
    expect(bw.fit).toMatchObject({ ok: true });
    expect(bw.after).toBeLessThanOrEqual(40_000);
    expect((await fitPdf(input, 40_000, fakeCodec([], size))).fit).toMatchObject({ ok: false, inBw: true });
  });

  it('leaves out a colour profile once no picture uses it, and only then', async () => {
    const doc = await F.plain(1);
    const profile = doc.context.register(doc.context.stream(noise(30_000), { N: 3, Alternate: 'DeviceRGB' }));
    const page = doc.getPage(0);
    const ref = addPicture(doc, { Width: 1700, Height: 2200, ColorSpace: ['ICCBased', profile], Filter: 'DCTDecode' }, jpegBytes(1700, 2200, 900_000));
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(612, 0, 0, 792, 0, 0), drawObject(page.node.newXObject('Im', ref)), popGraphicsState());
    const input = await F.save(doc);
    const profiles = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && o.dict.has(PDFName.of('Alternate'))).length;
    const colour = await fitPdf(input, 200_000, fakeCodec([], size));
    expect(colour.fit!.ok).toBe(true);
    expect(await profiles(colour.bytes)).toBe(1);
    const bw = await fitPdf(input, 200_000, fakeCodec([], size), { bw: true });
    expect(bw.fit!.ok).toBe(true);
    expect(await profiles(bw.bytes)).toBe(0);
    expect(bw.after).toBeLessThan(30_000);
  });

  it('goes a step back when the pages it tried were larger than the others', async () => {
    const input = await scans(40, () => 500_000);
    let seen = 0;
    const fickle = (w: number, h: number, q: number) => Math.round(size(w, h, q) * (seen++ < 5 * 12 ? 1.25 : 0.9));
    const r = await fitPdf(input, 3_000_000, fakeCodec([], fickle));
    expect(r.fit).toMatchObject({ ok: true });
    expect(r.after).toBeLessThanOrEqual(3_000_000);
    expect(r.after).toBeGreaterThan(2_400_000);
  });

  it('packs better, at least, where the browser cannot save pictures', async () => {
    const input = await scans(1);
    const r = await fitPdf(input, 100_000, null);
    expect(r).toMatchObject({ unchanged: true, imagesPossible: false, fit: { ok: false } });
    expect(r.fit!.least).toBeGreaterThan(800_000);
  });
});

describe('what Compress says', () => {
  const base = { bytes: new Uint8Array(0), unchanged: false, imagesShrunk: 3, images: 3, imagesPossible: true };
  it('gives sizes the way people read them', () => {
    expect(sizeText(500)).toBe('1 KB');
    expect(sizeText(240 * 1024)).toBe('240 KB');
    expect(sizeText(4.94 * 1024 * 1024)).toBe('4.9 MB');
    expect(sizeText(150 * 1024 * 1024)).toBe('150 MB');
  });
  it('reports the saving, and says when there was none', () => {
    expect(resultText({ ...base, before: 5_000_000, after: 250_000 }, { level: 'recommended' })).toBe(
      'Compressed from 4.8 MB to 244 KB, 95% smaller — your download should start automatically.',
    );
    // Saved through the Save dialog: the chosen file is named.
    expect(resultText({ ...base, before: 5_000_000, after: 250_000 }, { level: 'recommended' }, 'saved as “a-compressed.pdf”')).toBe(
      'Compressed from 4.8 MB to 244 KB, 95% smaller — saved as “a-compressed.pdf”.',
    );
    const none = { ...base, before: 1000, after: 1000, unchanged: true };
    expect(resultText({ ...none, images: 0 }, { level: 'recommended' })).toMatch(/already compact.*so nothing was saved.*mostly text/);
    expect(resultText(none, { level: 'recommended' })).toMatch(/Strong compression may still/);
    expect(resultText(none, { level: 'strong' })).not.toMatch(/Strong/);
    expect(resultText({ ...base, before: 2000, after: 1000, imagesPossible: false }, { level: 'light' })).toMatch(/only the file's structure/);
  });
  it('counts a limit the way forms do, with 1,000 bytes in a KB', () => {
    expect(LIMITS.map((n) => limitText(n))).toEqual(['100 KB', '200 KB', '300 KB', '500 KB', '1 MB', '2 MB', '5 MB', '10 MB', '20 MB']);
    expect(limitText(1_500_000)).toBe('1.5 MB');
    expect(limitText(98_600)).toBe('99 KB');
    expect(limitText(999_600)).toBe('1 MB'); // not "1000 KB"
    expect(limitText(12)).toBe('1 KB');
    // A size that is too large never reads as if it fitted.
    expect(limitText(100_001, true)).toBe('101 KB');
    expect(limitText(1_000_001, true)).toBe('1.1 MB');
    expect(limitText(200_000, true)).toBe('200 KB');
  });
  it('takes any size that is typed, and nothing that is none', () => {
    expect(typedLimit('150', 'KB')).toBe(150_000);
    expect(typedLimit(' 1.5 ', 'MB')).toBe(1_500_000);
    expect(typedLimit('1,5', 'MB')).toBe(1_500_000);
    // Thousands, marked either way, and a unit of its own.
    for (const thousand of ['1000', '1,000', '1.000']) expect(typedLimit(thousand, 'KB'), thousand).toBe(1_000_000);
    // Three decimals are no thousands: not after a 0, and not in MB.
    for (const half of ['0.500', '0,500']) expect(typedLimit(half, 'MB'), half).toBe(500_000);
    expect(typedLimit('1.250', 'MB')).toBe(1_250_000);
    expect(typedLimit('1,000,000', 'KB')).toBe(1_000_000_000);
    expect(typedLimit('2MB', 'KB')).toBe(2_000_000);
    expect(typedLimit('300 kb', 'MB')).toBe(300_000);
    for (const none of ['', ' ', 'abc', '0', '-3', '0.2', '1e999', '1.2.3', '.', 'MB']) expect(typedLimit(none, 'KB'), none).toBeNull();
  });
  it('says how the file came out against a limit', () => {
    const fit = { limit: 200_000, ok: true };
    const goal = { limit: 200_000 };
    const made = { ...base, before: 2_400_000, after: 187_300, fit };
    expect(resultText(made, goal)).toBe('Compressed from 2.4 MB to 187 KB, which fits the limit of 200 KB — your download should start automatically.');
    expect(resultText({ ...made, fit: { ...fit, rough: true } }, goal)).toMatch(/check that small print can still be read\.$/);
    expect(resultText({ ...made, noScans: true }, goal)).toMatch(/None of its pages is a scan/);
    // Small enough from the start: nothing to save, unless it holds changes made here.
    const small = { ...base, before: 90_000, after: 90_000, unchanged: true, fit };
    expect(resultText(small, goal)).toBe('This PDF is 90 KB, which fits the limit of 200 KB already. Nothing was saved.');
    expect(resultText(small, goal, 'saved as “a.pdf”', true)).toBe('This PDF is 90 KB, which fits the limit of 200 KB as it is — saved as “a.pdf”.');
    // Out of reach: the least it could be, and what would help.
    const large = { ...base, before: 900_000, after: 900_000, unchanged: true, fit: { limit: 200_000, ok: false, least: 200_400 } };
    expect(resultText(large, goal)).toBe(
      "DocLab can't get this PDF down to 200 KB and keep it readable: about 201 KB is the least. Nothing was saved. Take out pages you don't need, or split it into parts.",
    );
    expect(resultText({ ...large, fit: { ...large.fit, inBw: true } }, goal)).toMatch(/In black and white it would fit: tick “Scanned pages in black and white”/);
    expect(resultText({ ...large, images: 0 }, goal)).toMatch(/mostly text and fonts.*Take out pages/);
    expect(resultText({ ...large, imagesPossible: false }, goal)).toMatch(/can't re-save pictures/);
  });
  it('says it in Spanish too', () => {
    useWords({ tag: 'es', sections: { compress: es.compress } });
    try {
      expect(resultText({ ...base, before: 2_400_000, after: 187_300, fit: { limit: 200_000, ok: true } }, { limit: 200_000 }, 'guardado')).toBe(
        'Comprimido de 2,4 MB a 187 KB, dentro del límite de 200 KB; guardado.',
      );
    } finally {
      useWords(null);
    }
  });
  it('names its box for black and white as the panel does', async () => {
    for (const lang of ['en', 'es', 'pt-br']) {
      const { compress, exportPage } = (await import(`../i18n/${lang}/editor.json`)) as typeof es;
      expect(compress.tryBw).toContain(`“${exportPage.bw}”`);
    }
  });
  it('counts pictures as it goes', () => {
    expect(progressText('measuring', 0, 1)).toBe('Working out how far the pictures must shrink…');
    expect(progressText('images', 2, 10)).toBe('Compressing pictures… 3 of 10');
    expect(progressText('saving', 0, 1)).toBe('Saving the smaller copy…');
  });
});
