// OCR: the page images handed to the text reader, the languages offered, which
// pages get read, what the tool says, and above all where the text lands: a
// text layer made for the page as shown must sit over the same spot on turned
// and cropped pages, without touching what the page already has.
import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { greyPgm, ocrScale, OCR_MAX_PIXELS } from './ocrImage';
import { defaultOcrLanguage, OCR_LANGUAGES } from './ocrLanguages';
import { needsReading, resultText, TEXT_ALREADY } from './ocrText';
import { ocrWorkerCount } from './ocr';
import { addTextLayersTo } from './ocrLayer';
import { api } from './pdfOps';
import { ab, fakeJpeg } from '../test/pdfFixtures';

describe('page images', () => {
  it('turns RGBA into a greyscale PGM, see-through counting as white paper', () => {
    const rgba = new Uint8ClampedArray([
      255, 255, 255, 255, // white
      0, 0, 0, 255, // black
      255, 0, 0, 255, // red
      0, 0, 0, 0, // transparent
    ]);
    const pgm = greyPgm(rgba, 2, 2);
    const head = 'P5\n2 2\n255\n';
    expect(new TextDecoder().decode(pgm.subarray(0, head.length))).toBe(head);
    expect([...pgm.subarray(head.length)]).toEqual([255, 0, 76, 255]);
  });

  it('reads at 300 dpi, and less on pages too big for a canvas', () => {
    expect(ocrScale(612, 792)).toBeCloseTo(300 / 72);
    const a2 = ocrScale(1191, 1684); // A2 at 300 dpi would be 35 million pixels
    expect(a2).toBeLessThan(300 / 72);
    expect(1191 * a2 * 1684 * a2).toBeLessThanOrEqual(OCR_MAX_PIXELS + 1);
  });
});

describe('languages', () => {
  it('preselects the first of the visitor\'s languages that it offers', () => {
    expect(defaultOcrLanguage(['es-MX', 'en-US'])).toBe('spa');
    expect(defaultOcrLanguage(['nl-NL', 'de-DE'])).toBe('deu');
    expect(defaultOcrLanguage(['zh-CN'])).toBe('chi_sim');
    expect(defaultOcrLanguage(['zh-TW', 'en'])).toBe('eng'); // Traditional: not the Simplified model
    expect(defaultOcrLanguage(['zh-Hant-HK'])).toBe('eng');
    expect(defaultOcrLanguage(['xx'])).toBe('eng');
    expect(defaultOcrLanguage([])).toBe('eng');
  });

  it('has unique codes and names', () => {
    expect(new Set(OCR_LANGUAGES.map((l) => l.code)).size).toBe(OCR_LANGUAGES.length);
    expect(new Set(OCR_LANGUAGES.map((l) => l.name)).size).toBe(OCR_LANGUAGES.length);
  });
});

describe('which pages get read', () => {
  it('reads scans, and pages with only a stamp or a page number on them', () => {
    expect(needsReading('')).toBe(true);
    expect(needsReading('Page 3 of 12')).toBe(true);
    expect(needsReading('SMITH000123  CONFIDENTIAL')).toBe(true);
    expect(needsReading('word '.repeat(TEXT_ALREADY))).toBe(false);
    expect(needsReading('文'.repeat(TEXT_ALREADY))).toBe(false);
  });

  it('uses spare cores, up to three workers, and one on small devices', () => {
    expect(ocrWorkerCount(8, 8)).toBe(3);
    expect(ocrWorkerCount(2, 8)).toBe(1);
    expect(ocrWorkerCount(1, undefined)).toBe(1);
    expect(ocrWorkerCount(4, undefined)).toBe(3);
    expect(ocrWorkerCount(16, 2)).toBe(1);
  });
});

describe('what OCR says', () => {
  it('reports what it did', () => {
    expect(resultText({ read: 0, withText: 0, hadText: 4 })).toBe('Every page already has text, so there was nothing to read.');
    expect(resultText({ read: 3, withText: 3, hadText: 0 })).toBe('Made 3 pages searchable — your download should start automatically.');
    expect(resultText({ read: 3, withText: 3, hadText: 0 }, 'saved as “scan-searchable.pdf”')).toBe('Made 3 pages searchable — saved as “scan-searchable.pdf”.');
    expect(resultText({ read: 3, withText: 2, hadText: 1 })).toBe(
      'Made 2 pages searchable — your download should start automatically. No text was found on 1 page. 1 page already had text and was left as it was.',
    );
    expect(resultText({ read: 1, withText: 0, hadText: 0 })).toMatch(/^No text was found on the page\. OCR reads printed text/);
  });
});

// ---------- Placing the text ----------

/** A one-page text layer like the text reader's: `w` × `h` points, one word at a time. */
async function layer(w: number, h: number, words: { text: string; x: number; y: number }[]) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([w, h]);
  for (const t of words) page.drawText(t.text, { x: t.x, y: t.y, size: 10, font });
  return doc.save();
}

/** Where each word is on the page as shown: [left, top] of its baseline start, in points. */
async function shownWords(bytes: Uint8Array, pageIndex = 0) {
  const pdf = await getDocument({ data: bytes.slice(), useWorkerFetch: false, verbosity: 0 }).promise;
  const page = await pdf.getPage(pageIndex + 1);
  const vp = page.getViewport({ scale: 1 });
  const items = (await page.getTextContent()).items as { str: string; transform: number[] }[];
  const out = new Map<string, [number, number]>();
  for (const it of items) {
    if (!it.str.trim()) continue;
    const [x, y] = vp.convertToViewportPoint(it.transform[4]!, it.transform[5]!);
    out.set(it.str, [x, y]);
  }
  return { out, width: vp.width, height: vp.height };
}

describe('laying text over pages', () => {
  const cases = [
    { name: 'an upright page', size: [612, 792] as [number, number], rotate: 0 },
    { name: 'a page turned a quarter', size: [792, 612] as [number, number], rotate: 90 },
    { name: 'a page upside down', size: [612, 792] as [number, number], rotate: 180 },
    { name: 'a page turned three quarters', size: [792, 612] as [number, number], rotate: 270 },
    { name: 'a cropped page', size: [612, 792] as [number, number], rotate: 0, crop: [100, 150, 300, 400] as [number, number, number, number] },
    { name: 'a cropped, turned page', size: [612, 792] as [number, number], rotate: 90, crop: [50, 100, 400, 500] as [number, number, number, number] },
  ];
  for (const c of cases) {
    it(`puts each word where the reader saw it, on ${c.name}`, async () => {
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const page = doc.addPage(c.size);
      page.drawText('Original', { x: 20, y: 20, size: 12, font });
      if (c.crop) page.setCropBox(...c.crop);
      page.setRotation(degrees(c.rotate));
      const before = await doc.save();
      const shown = await shownWords(before);
      // The reader saw the page as shown, at twice the size: words a tenth in
      // from the left and top, and near the bottom-right corner.
      const w = shown.width * 2;
      const h = shown.height * 2;
      const text = await layer(w, h, [
        { text: 'TopLeft', x: w * 0.1, y: h * 0.9 },
        { text: 'BottomRight', x: w * 0.7, y: h * 0.05 },
      ]);
      const after = await api.addTextLayers(ab(before), [{ page: 0, pdf: text }]);
      const got = await shownWords(after);
      expect(got.out.get('TopLeft')![0]).toBeCloseTo(shown.width * 0.1, 1);
      expect(got.out.get('TopLeft')![1]).toBeCloseTo(shown.height * 0.1, 1);
      expect(got.out.get('BottomRight')![0]).toBeCloseTo(shown.width * 0.7, 1);
      expect(got.out.get('BottomRight')![1]).toBeCloseTo(shown.height * 0.95, 1);
      expect(got.out.has('Original')).toBe(shown.out.has('Original')); // the page's own text is kept
    });
  }

  it('leaves pages without a layer as they were, and counts the ones it changed', async () => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 3; i++) doc.addPage([612, 792]);
    const loaded = await PDFDocument.load(await doc.save());
    const text = await layer(612, 792, [{ text: 'Second', x: 72, y: 700 }]);
    expect(await addTextLayersTo(loaded, [{ page: 1, pdf: text }, { page: 7, pdf: text }])).toBe(1);
    const bytes = await loaded.save();
    expect((await shownWords(bytes, 0)).out.size).toBe(0);
    expect([...(await shownWords(bytes, 1)).out.keys()]).toEqual(['Second']);
    expect((await shownWords(bytes, 2)).out.size).toBe(0);
  });

  it('refuses a layer that holds a picture, which would cover the page', async () => {
    const pic = await PDFDocument.create();
    const p = pic.addPage([612, 792]);
    const img = pic.context.register(pic.context.stream(fakeJpeg(10, 10), {
      Type: 'XObject', Subtype: 'Image', Width: 10, Height: 10, BitsPerComponent: 8, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode',
    }));
    p.node.newXObject('Im', img);
    const target = await PDFDocument.create();
    target.addPage([612, 792]);
    await expect(api.addTextLayers(ab(await target.save()), [{ page: 0, pdf: await pic.save() }])).rejects.toThrow(/wasn't a text layer/);
  });

  it('keeps one copy of a font file that every layer brings', async () => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 3; i++) doc.addPage([612, 792]);
    // Each layer carries its own copy of the same font file, as the text reader's do.
    const withFont = async (word: string) => {
      const l = await PDFDocument.create();
      const page = l.addPage([612, 792]);
      const bytes = Uint8Array.from({ length: 600 }, (_, k) => (k * 151 + (k >> 3) * 7) & 255); // compresses little, like a font
      const file = l.context.register(l.context.flateStream(bytes, { Marker: 'GlyphLess' }));
      page.node.newFontDictionary('G', l.context.register(l.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'GlyphLess', FontDescriptor: { FontFile: file } })));
      page.drawText(word, { x: 72, y: 700, size: 10, font: await l.embedFont(StandardFonts.Helvetica) });
      return l.save();
    };
    const layers = await Promise.all(['A', 'B', 'C'].map(async (w, i) => ({ page: i, pdf: await withFont(w) })));
    const out = await PDFDocument.load(await api.addTextLayers(ab(await doc.save()), layers));
    const copies = out.context
      .enumerateIndirectObjects()
      .filter(([, o]) => (o as { dict?: { get(k: PDFName): unknown } }).dict?.get(PDFName.of('Marker')) === PDFName.of('GlyphLess'));
    expect(copies.length).toBe(1);
  });
});
