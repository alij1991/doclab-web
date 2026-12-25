// Compress shrinks a picture only to the detail its largest appearance needs,
// so how big each picture is shown must be read correctly, and anything it
// can't account for must come back unknown (never shrunk).
import { describe, expect, it } from 'vitest';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
  concatTransformationMatrix,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
  type PDFPage,
} from '@cantoo/pdf-lib';
import { imagesShown, mul, scanOps, type Mat } from './contentScan';
import { fakeJpeg } from '../test/pdfFixtures';

const enc = (s: string) => new TextEncoder().encode(s);

function ops(content: string | Uint8Array) {
  const seen: string[] = [];
  scanOps(typeof content === 'string' ? enc(content) : content, {
    q: () => seen.push('q'),
    Q: () => seen.push('Q'),
    cm: (m) => seen.push(`cm ${m.join(' ')}`),
    Do: (n) => seen.push(`Do ${n}`),
  });
  return seen;
}

describe('scanOps', () => {
  it('reads q, Q, cm and Do with their operands', () => {
    expect(ops('q 200 0 0 100 50 60 cm /Im1 Do Q')).toEqual(['q', 'cm 200 0 0 100 50 60', 'Do Im1', 'Q']);
    expect(ops('q\n.5 -0 0 -.25 -3 4. cm/Im#20A Do Q')).toEqual(['q', 'cm 0.5 0 0 -0.25 -3 4', 'Do Im#20A', 'Q']);
  });
  it('is not fooled by strings, comments, hex strings, arrays or dictionaries', () => {
    const c = 'BT (q 1 0 0 1 0 0 cm /X Do \\) Q) Tj [(Do) 5 (cm)] TJ ET % 1 0 0 1 0 0 cm /Y Do\n<71 51> Tj /P <</MCID 3>> BDC EMC';
    expect(ops(c)).toEqual([]);
  });
  it('needs six numbers right before cm and a name right before Do', () => {
    expect(ops('1 2 3 4 5 cm 1 2 3 4 5 /N cm /Im1 5 Do')).toEqual([]);
  });
  it('steps over an inline image whose data holds operator-like bytes', () => {
    const data = new Uint8Array([0x20, 0x45, 0x49, 0x58, 0x71, 0x20, 0x51, 0x0a, 0x2f, 0x49, 0x6d]); // " EIXq Q\n/Im"
    const head = enc('q 10 0 0 10 0 0 cm BI /W 4 /H 1 /BPC 8 /CS /G ID ');
    const tail = enc(' EI Q /Im2 Do');
    const all = new Uint8Array([...head, ...data, ...tail]);
    expect(ops(all)).toEqual(['q', 'cm 10 0 0 10 0 0', 'Q', 'Do Im2']);
  });
});

describe('mul', () => {
  it('composes the way PDF concatenates matrices', () => {
    const scale: Mat = [2, 0, 0, 3, 0, 0];
    const move: Mat = [1, 0, 0, 1, 10, 20];
    // A point is scaled first, then moved.
    expect(mul(scale, move)).toEqual([2, 0, 0, 3, 10, 20]);
    expect(mul(move, scale)).toEqual([2, 0, 0, 3, 20, 60]);
  });
});

/** A one-page document with a fake JPEG image registered (not drawn). */
async function withImage() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const img = doc.context.register(doc.context.stream(fakeJpeg(1000, 500), {
    Type: 'XObject', Subtype: 'Image', Width: 1000, Height: 500, BitsPerComponent: 8, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode',
  }));
  return { doc, page, img };
}

function draw(page: PDFPage, ref: PDFRef, m: Mat, tag = 'Im') {
  const name = page.node.newXObject(tag, ref);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...m), drawObject(name), popGraphicsState());
  return name;
}

/** A stamp on `page` whose appearance draws `content` with `resources`; nothing reads it. */
function stamp(doc: PDFDocument, page: PDFPage, content: string, resources: PDFRef | Record<string, PDFRef>) {
  const ap = doc.context.register(doc.context.stream(content, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 600, 300], Resources: resources }));
  const annot = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Stamp', Rect: [0, 0, 600, 300], AP: { N: ap } }));
  page.node.set(PDFName.of('Annots'), doc.context.obj([annot]));
}

/** Save and reopen, as a real file would arrive. */
async function reopen(doc: PDFDocument) {
  return PDFDocument.load(await doc.save({ useObjectStreams: false }));
}

describe('imagesShown', () => {
  it('gives the size a picture is drawn at, and the largest of several', async () => {
    const { doc, page, img } = await withImage();
    draw(page, img, [300, 0, 0, 150, 72, 500]);
    draw(page, img, [100, 0, 0, 400, 0, 0]);
    const shown = imagesShown(await reopen(doc));
    expect(shown.get(img.tag)).toMatchObject({ w: 300, h: 400 });
  });

  it('measures a turned picture along its own sides', async () => {
    const { doc, page, img } = await withImage();
    draw(page, img, [0, 200, -100, 0, 300, 100]); // a quarter turn
    const s = imagesShown(await reopen(doc)).get(img.tag)!;
    expect(s.w).toBeCloseTo(200);
    expect(s.h).toBeCloseTo(100);
  });

  it('knows a designed page, with text over a picture, from a scan with invisible text', async () => {
    const cover = async (text: string) => {
      const { doc, page, img } = await withImage();
      draw(page, img, [612, 0, 0, 792, 0, 0]);
      const stream = doc.context.register(doc.context.stream(text));
      page.node.addContentStream(stream);
      return imagesShown(await reopen(doc)).get(img.tag)!.cover;
    };
    const words = '(The words of a whole paragraph, as they are written on a slide with a photo behind them, and some more of them.) Tj';
    expect(await cover(`BT /F1 12 Tf ${words} ET`)).toBe(0);
    expect(await cover(`BT /F1 12 Tf [(${'a'.repeat(60)}) -20 <${'0041'.repeat(30)}>] TJ ET`)).toBe(0);
    expect(await cover(`BT 3 Tr /F1 12 Tf ${words} ET`)).toBeCloseTo(1); // OCR
    expect(await cover(`q BT 3 Tr ${words} ET Q BT ${words} ET`)).toBe(0); // and visible again
    expect(await cover('BT /F1 9 Tf (ABC000123  Page 1 of 3) Tj ET')).toBeCloseTo(1); // a number stamped on a scan
  });

  it('tells how much of a page is pictures, a scan in strips included', async () => {
    const { doc, page, img } = await withImage(); // 612 x 792 points
    draw(page, img, [306, 0, 0, 396, 0, 0]);
    expect(imagesShown(await reopen(doc)).get(img.tag)!.cover).toBeCloseTo(0.25);
    // Four strips fill the next page, and one of them is the picture above.
    const next = doc.addPage([612, 792]);
    const strip = img;
    const other = doc.context.register((doc.context.lookup(img) as PDFRawStream).clone());
    for (let k = 0; k < 4; k++) draw(next, k ? other : strip, [612, 0, 0, 198, 0, 198 * k]);
    const shown = imagesShown(await reopen(doc));
    expect(shown.get(strip.tag)!.cover).toBeCloseTo(1);
    expect(shown.get(other.tag)!.cover).toBeCloseTo(1);
    // Only the part of a page that shows counts.
    page.setCropBox(0, 0, 306, 396);
    next.setCropBox(0, 0, 612, 1584);
    expect(imagesShown(await reopen(doc)).get(other.tag)!.cover).toBeCloseTo(0.5);
    expect(imagesShown(await reopen(doc)).get(strip.tag)!.cover).toBeCloseTo(1);
  });

  it('follows forms and their matrices', async () => {
    const { doc, page, img } = await withImage();
    const form = doc.context.register(doc.context.stream('q 100 0 0 50 0 0 cm /Im1 Do Q', {
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 50], Matrix: [2, 0, 0, 2, 0, 0],
      Resources: { XObject: { Im1: img } },
    }));
    draw(page, form, [1.5, 0, 0, 1.5, 0, 0], 'Fm');
    // 100 pt wide in the form, doubled by its matrix, then 1.5 times by the page.
    expect(imagesShown(await reopen(doc)).get(img.tag)).toMatchObject({ w: 300, h: 150 });
  });

  it('leaves out a picture also used somewhere it does not read', async () => {
    const { doc, page, img } = await withImage();
    draw(page, img, [100, 0, 0, 50, 0, 0]);
    const ap = doc.context.register(doc.context.stream('q 600 0 0 300 0 0 cm /I Do Q', {
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 600, 300], Resources: { XObject: { I: img } },
    }));
    const annot = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Stamp', Rect: [0, 0, 600, 300], AP: { N: ap } }));
    page.node.set(PDFName.of('Annots'), doc.context.obj([annot]));
    expect(imagesShown(await reopen(doc)).has(img.tag)).toBe(false);
  });

  it('leaves out pictures in a form also drawn from somewhere it does not read', async () => {
    const { doc, page, img } = await withImage();
    const form = doc.context.register(doc.context.stream('q 100 0 0 50 0 0 cm /Im1 Do Q', {
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 50], Resources: { XObject: { Im1: img } },
    }));
    draw(page, form, [1, 0, 0, 1, 0, 0], 'Fm');
    const annot = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Stamp', Rect: [0, 0, 600, 300], AP: { N: form } }));
    page.node.set(PDFName.of('Annots'), doc.context.obj([annot]));
    expect(imagesShown(await reopen(doc)).has(img.tag)).toBe(false);
  });

  it('leaves out a picture whose list of pictures an annotation shares', async () => {
    const { doc, page, img } = await withImage();
    const name = draw(page, img, [100, 0, 0, 50, 0, 0]);
    // The page's list of pictures becomes one object that the stamp points at too.
    const res = page.node.Resources()!;
    const list = doc.context.register(res.lookup(PDFName.of('XObject'), PDFDict));
    res.set(PDFName.of('XObject'), list);
    stamp(doc, page, `q 600 0 0 300 0 0 cm ${name.toString()} Do Q`, { XObject: list });
    expect(imagesShown(await reopen(doc)).has(img.tag)).toBe(false);
  });

  it('leaves out a picture whose resources an annotation shares', async () => {
    const { doc, page, img } = await withImage();
    const name = draw(page, img, [100, 0, 0, 50, 0, 0]);
    const res = doc.context.register(page.node.Resources()!);
    page.node.set(PDFName.of('Resources'), res);
    stamp(doc, page, `q 600 0 0 300 0 0 cm ${name.toString()} Do Q`, res);
    expect(imagesShown(await reopen(doc)).has(img.tag)).toBe(false);
  });

  it('still measures pictures in resources that pages share or inherit', async () => {
    const { doc, page, img } = await withImage();
    const name = draw(page, img, [300, 0, 0, 150, 0, 0]);
    const second = doc.addPage([612, 792]);
    second.pushOperators(pushGraphicsState(), concatTransformationMatrix(100, 0, 0, 400, 0, 0), drawObject(name), popGraphicsState());
    const res = doc.context.register(page.node.Resources()!);
    for (const p of [page, second]) p.node.set(PDFName.of('Resources'), res);
    expect(imagesShown(await reopen(doc)).get(img.tag)).toMatchObject({ w: 300, h: 400 });
    // The same resources, set once on the page tree for both pages to inherit.
    for (const p of [page, second]) p.node.delete(PDFName.of('Resources'));
    doc.catalog.Pages().set(PDFName.of('Resources'), res);
    expect(imagesShown(await reopen(doc)).get(img.tag)).toMatchObject({ w: 300, h: 400 });
  });

  it('knows nothing about a picture that is listed but never drawn', async () => {
    const { doc, page, img } = await withImage();
    page.node.newXObject('Im', img);
    expect(imagesShown(await reopen(doc)).size).toBe(0);
  });

  it('survives a form that draws itself', async () => {
    const { doc, page, img } = await withImage();
    const form = doc.context.register(doc.context.stream('/Self Do q 10 0 0 10 0 0 cm /Im1 Do Q', {
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10], Resources: { XObject: { Im1: img } },
    }));
    const formObj = doc.context.lookup(form) as PDFRawStream;
    formObj.dict.lookup(PDFName.of('Resources'), PDFDict).lookup(PDFName.of('XObject'), PDFDict).set(PDFName.of('Self'), form);
    draw(page, form, [1, 0, 0, 1, 0, 0], 'Fm');
    expect(imagesShown(await reopen(doc)).get(img.tag)).toMatchObject({ w: 10, h: 10 });
  });

  it('reports nothing when a page cannot be read', async () => {
    const { doc, page, img } = await withImage();
    draw(page, img, [100, 0, 0, 50, 0, 0]);
    const reopened = await reopen(doc);
    expect(imagesShown(reopened).size).toBe(1);
    const bad = reopened.context.register(reopened.context.stream('garbage', { Filter: 'JBIG2Decode' }));
    const node = reopened.getPage(0).node;
    const contents = node.get(PDFName.of('Contents'));
    if (contents instanceof PDFArray) contents.push(bad);
    else node.set(PDFName.of('Contents'), reopened.context.obj([contents!, bad]));
    expect(imagesShown(reopened).size).toBe(0);
  });
});
