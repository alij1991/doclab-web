// Black and white scans go into the PDF as Group 4 fax data. A wrong bit in
// one code would garble the rest of a page, so pictures that use every code
// are unpacked again by pdf.js, whose decoder is the one in Chrome.
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFRawStream, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState, type PDFRef } from '@cantoo/pdf-lib';
import { OPS, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { bwPicture } from './bwPicture';
import { faxG4 } from './faxG4';

const wasmUrl = fileURLToPath(new URL('../../node_modules/pdfjs-dist/wasm/', import.meta.url)).replaceAll('\\', '/');

interface Picture { w: number; h: number; bw: Uint8Array }

/** A picture, black where `ink` says so. */
function picture(w: number, h: number, ink: (x: number, y: number) => boolean): Picture {
  const bw = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) bw[y * w + x] = ink(x, y) ? 0 : 255;
  return { w, h, bw };
}

type Store = (doc: PDFDocument, bw: Uint8Array, w: number, h: number) => PDFRef;
const asFax: Store = (doc, bw, w, h) => doc.context.register(doc.context.stream(faxG4(bw, w, h), {
  Type: 'XObject', Subtype: 'Image', Width: w, Height: h, BitsPerComponent: 1, ColorSpace: 'DeviceGray',
  Filter: 'CCITTFaxDecode', DecodeParms: { K: -1, Columns: w, Rows: h },
}));

/** The pictures packed, put into a PDF, and read back by pdf.js, one byte a pixel as they went in. */
async function throughPdf(pictures: Picture[], store: Store): Promise<Uint8Array[]> {
  const doc = await PDFDocument.create();
  for (const { w, h, bw } of pictures) {
    const page = doc.addPage([100, 100]);
    const ref = store(doc, bw, w, h);
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(100, 0, 0, 100, 0, 0), drawObject(page.node.newXObject('Im', ref)), popGraphicsState());
  }
  const pdf = await getDocument({ data: await doc.save(), wasmUrl, verbosity: 0 }).promise;
  const out: Uint8Array[] = [];
  for (let i = 0; i < pictures.length; i++) {
    const page = await pdf.getPage(i + 1);
    const ops = await page.getOperatorList();
    const arg = ops.argsArray[ops.fnArray.findIndex((f) => f === OPS.paintImageXObject || f === OPS.paintInlineImageXObject)]![0] as string | object;
    const img = (typeof arg === 'string' ? await new Promise((done) => page.objs.get(arg, done)) : arg) as { width: number; height: number; data: Uint8Array };
    const { w, h } = pictures[i]!;
    expect([img.width, img.height]).toEqual([w, h]);
    const stride = (w + 7) >> 3;
    out.push(picture(w, h, (x, y) => !((img.data[y * stride + (x >> 3)]! >> (7 - (x & 7))) & 1)).bw);
  }
  return out;
}

async function comesBack(pictures: Picture[], store = asFax) {
  const back = await throughPdf(pictures, store);
  pictures.forEach((p, i) => expect(Buffer.compare(back[i]!, p.bw), `picture ${i}, ${p.w} by ${p.h}`).toBe(0));
}

/** The same numbers from 0 to 1 every time. */
function numbers(seed: number) {
  let s = seed;
  return () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 8) / 0x1000000;
}

describe('faxG4', () => {
  it('writes runs of every length, in both colours', async () => {
    const most = 2700; // beyond the longest single code, 2560
    const steps = [...Array(130).keys(), ...Array.from({ length: 41 }, (_, k) => k * 64 + 63), ...Array.from({ length: 41 }, (_, k) => k * 64 + 64), most];
    // Every other row is blank, so nothing above gives a run away.
    const runs = (first: boolean) => picture(2 * most, 2 * steps.length, (x, y) => {
      const k = steps[y >> 1]!;
      return (y & 1 ? false : x >= k && x < 2 * k) !== first;
    });
    await comesBack([runs(false), runs(true)]);
  });

  it('writes edges that lean, wobble, begin and end', async () => {
    const next = numbers(3);
    const edges = Array.from({ length: 24 }, (_, i) => i * 40 + 20);
    const rows = Array.from({ length: 300 }, () => {
      const row = new Uint8Array(1000);
      for (let i = 0; i < 24; i++) edges[i]! += Math.round((next() - 0.5) * 9);
      for (let i = 0; i < 24; i += 2) if (next() > 0.05) row.fill(1, Math.max(0, Math.min(edges[i]!, edges[i + 1]!)), Math.max(0, edges[i]!, edges[i + 1]!));
      return row;
    });
    await comesBack([picture(1000, 300, (x, y) => rows[y]![x] === 1)]);
  });

  it('writes noise, stripes, and pictures of any width', async () => {
    const next = numbers(11);
    const noise = (w: number, h: number, share: number) => picture(w, h, () => next() < share);
    await comesBack([
      noise(400, 200, 0.02), noise(400, 200, 0.5), noise(400, 200, 0.95),
      picture(301, 40, (x) => x % 2 === 1), picture(301, 40, (x, y) => (x + y) % 2 === 0),
      ...[1, 2, 7, 8, 9, 17].flatMap((w) => [noise(w, 1, 0.5), noise(w, 5, 0.5)]),
      picture(1728, 3, () => false), picture(1728, 3, () => true),
    ]);
  });

  it('takes next to nothing for an empty page', () => {
    expect(faxG4(new Uint8Array(2480 * 3508).fill(255), 2480, 3508).length).toBeLessThan(450); // one bit a row
  });
});

describe('a black and white picture in a PDF', () => {
  it('is packed as a fax for print, and the usual way for speckles, and comes back either way', async () => {
    const next = numbers(5);
    // Letters of three strokes, no two rows alike: each stroke starts and ends anywhere in its letter.
    const strokes = Array.from({ length: 32 * 15 * 6 }, () => next() * 20);
    const print = picture(900, 600, (x, y) => {
      const [u, v, k] = [x % 28, y % 40, (Math.floor(y / 40) * 32 + Math.floor(x / 28)) * 6];
      const [a, b, c, d, e, f] = strokes.slice(k, k + 6) as [number, number, number, number, number, number];
      return u < 22 && v < 28 && (Math.abs(u - a) < 2 || Math.abs(v - b) < 2 || Math.abs(u - c - ((v - d) * (e - f)) / 20) < 2);
    });
    const speckles = picture(900, 600, () => next() < 0.5);
    const doc = await PDFDocument.create();
    const packed = ({ bw, w, h }: Picture) => (doc.context.lookup(bwPicture(doc, bw, w, h)) as PDFRawStream).dict.get(PDFName.of('Filter'));
    expect(packed(print)).toBe(PDFName.of('CCITTFaxDecode'));
    expect(packed(speckles)).toBe(PDFName.of('FlateDecode'));
    await comesBack([print, speckles], bwPicture);
  });
});
