// Redact: a search must box the whole of every match, and a redacted file
// must hold nothing of what was redacted: not in the page, not in a stream
// nothing points at any more, not in the properties, metadata, form fields,
// attachments or scripts. Pages without marks, and the form fields on them,
// stay as they were.
import { describe, expect, it } from 'vitest';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFString,
  StandardFonts,
  decodePDFRawStream,
  degrees,
  type PDFObject,
} from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { wordsOf, type Word } from './pageWords';
import { findPhrase, markOnRedactedPage, markedText, normToken, readableUnder, redactProgress, redactResult, stillContains, type Box } from './redactText';
import { api } from './pdfOps';
import { ab, fakeJpeg } from '../test/pdfFixtures';

const w = (text: string, box: Box): Word => ({ text, page: 0, box, gap: true });

describe('finding what to redact', () => {
  it('compares words the way people read them', () => {
    expect(normToken('O’Brien')).toBe(normToken("o'brien"));
    expect(normToken('2020–2021')).toBe(normToken('2020-2021'));
    expect(normToken('ﬁle')).toBe('file');
  });

  it('boxes a phrase on one line, and once per line when it runs onto the next', () => {
    const words = [
      w('Call', [10, 100, 40, 112]), w('John', [45, 100, 75, 112]), w('Smith', [80, 100, 115, 112]),
      w('or', [120, 100, 135, 112]), w('John', [400, 100, 430, 112]), w('Smith', [10, 80, 45, 92]),
    ];
    const boxes = findPhrase(words, 'john SMITH');
    expect(boxes).toHaveLength(3);
    const [one, endOfLine, nextLine] = boxes as [Box, Box, Box];
    expect(one[0]).toBeLessThan(45);
    expect(one[2]).toBeGreaterThan(115);
    expect(one[1]).toBeLessThan(100);
    expect(one[3]).toBeGreaterThan(112);
    expect(endOfLine[0]).toBeLessThan(400);
    expect(nextLine[2]).toBeGreaterThan(45);
    expect(findPhrase(words, 'Jane')).toEqual([]);
    expect(findPhrase(words, '   ')).toEqual([]);
  });

  it('covers every letter of a match on a real page, with room to spare', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    const before = 'Contact: John Smith, phone ';
    const secret = 'MMWW-0100';
    page.drawText(before + secret + ' after hours', { x: 72, y: 500, size: 12, font });
    const pdf = await getDocument({ data: await doc.save(), useWorkerFetch: false, verbosity: 0 }).promise;
    const words = wordsOf((await (await pdf.getPage(1)).getTextContent()).items, 0);
    const [box] = findPhrase(words, secret) as [Box];
    // Where the letters really are, from the font's own widths.
    const x0 = 72 + font.widthOfTextAtSize(before, 12);
    const x1 = x0 + font.widthOfTextAtSize(secret, 12);
    expect(box[0]).toBeLessThanOrEqual(x0);
    expect(box[2]).toBeGreaterThanOrEqual(x1);
    expect(box[1]).toBeLessThanOrEqual(500 - 12 * 0.21); // descenders
    expect(box[3]).toBeGreaterThanOrEqual(500 + 12 * 0.72); // capitals
  });

  it('checks afterwards whether a phrase can still be read', () => {
    expect(stillContains('Call John Smith today', 'john smith')).toBe(true);
    expect(stillContains('Call John Smithers today', 'john smith')).toBe(false);
    expect(stillContains('nothing here', '')).toBe(false);
  });

  it('says what it marked and what it did', () => {
    expect(markedText(3, 2, 'x')).toBe('Marked 3 places on 2 pages. Check them, then click Redact marked pages.');
    expect(markedText(0, 0, 'Jane')).toMatch(/^“Jane” wasn't found\./);
    expect(redactProgress(1, 4)).toBe('Redacting pages… 1 of 4 done');
    expect(redactResult(1, true)).toMatch(/^Redacted 1 page: .* The rest of the page was read back/);
  });
});

// ---------- The redacted file ----------

/** Every text a file holds: decoded streams, and strings anywhere in its objects. */
function everything(doc: PDFDocument): string {
  const parts: string[] = [];
  const walk = (o: PDFObject | undefined) => {
    if (o instanceof PDFString || o instanceof PDFHexString) parts.push(o.decodeText());
    else if (o instanceof PDFDict) for (const [, v] of o.entries()) walk(v);
    else if (o instanceof PDFArray) for (let i = 0; i < o.size(); i++) walk(o.get(i));
  };
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (o instanceof PDFRawStream) {
      walk(o.dict);
      try { parts.push(new TextDecoder('latin1').decode(decodePDFRawStream(o).decode())); } catch { /* a picture */ }
    } else walk(o);
  }
  return parts.join('\n');
}

async function pageText(bytes: Uint8Array, index: number): Promise<string> {
  const pdf = await getDocument({ data: bytes.slice(), useWorkerFetch: false, verbosity: 0 }).promise;
  const items = (await (await pdf.getPage(index + 1)).getTextContent()).items as { str: string }[];
  return items.map((i) => i.str).join(' ');
}

/** Two pages full of things to hide on page 1 and to keep on page 2. */
async function sensitive() {
  const doc = await PDFDocument.create();
  const ctx = doc.context;
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage([612, 792]);
  const p2 = doc.addPage([612, 792]);
  p1.drawText('SECRET PLAN 42', { x: 72, y: 700, size: 14, font });
  p2.drawText('Public page', { x: 72, y: 700, size: 14, font });
  // A picture on page 1 whose bytes can be looked for afterwards.
  const marker = new TextEncoder().encode('PICTURE-BYTES-ON-PAGE-ONE'.repeat(40));
  const img = ctx.register(ctx.stream(marker, { Type: 'XObject', Subtype: 'Image', Width: 25, Height: 40, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }));
  p1.node.newXObject('Pic', img);
  // A comment on page 1, form fields on both pages.
  const note = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'FreeText', Rect: [72, 600, 300, 640], Contents: PDFString.of('secret comment'), DA: PDFString.of('/Helv 12 Tf 0 g') }));
  p1.node.set(PDFName.of('Annots'), ctx.obj([note]));
  const form = doc.getForm();
  const ssn = form.createTextField('ssn');
  ssn.setText('123-45-6789');
  ssn.addToPage(p1, { x: 72, y: 500, width: 200, height: 24 });
  const pub = form.createTextField('public_field');
  pub.setText('Public value');
  pub.addToPage(p2, { x: 72, y: 500, width: 200, height: 24 });
  // Document-level data.
  doc.setTitle('Secret title');
  doc.setAuthor('Secret author');
  await doc.attach(new TextEncoder().encode('secret attachment'), 'secret.txt', { mimeType: 'text/plain' });
  doc.catalog.set(PDFName.of('Metadata'), ctx.register(ctx.stream('<x:xmpmeta>secret xmp</x:xmpmeta>', { Type: 'Metadata', Subtype: 'XML' })));
  doc.catalog.set(PDFName.of('StructTreeRoot'), ctx.register(ctx.obj({ Type: 'StructTreeRoot', K: { S: 'P', Alt: PDFString.of('secret alt text') } })));
  doc.catalog.set(PDFName.of('MarkInfo'), ctx.obj({ Marked: true }));
  doc.addJavaScript('hello', 'app.alert("secret script")');
  // Scripts on a kept field and on a bookmark, and XMP on a picture of the kept page.
  pub.acroField.dict.set(PDFName.of('AA'), ctx.obj({ C: { S: 'JavaScript', JS: PDFString.of('secret calc') } }));
  const outlines = ctx.nextRef();
  const mark = ctx.register(ctx.obj({ Title: PDFString.of('Chapter'), Parent: outlines, A: { S: 'JavaScript', JS: PDFString.of('secret bookmark') } }));
  ctx.assign(outlines, ctx.obj({ Type: 'Outlines', First: mark, Last: mark, Count: 1 }));
  doc.catalog.set(PDFName.of('Outlines'), outlines);
  const xmp = ctx.register(ctx.stream('<x:xmpmeta>secret picture xmp</x:xmpmeta>', { Type: 'Metadata', Subtype: 'XML' }));
  const kept = ctx.register(ctx.stream(new Uint8Array(4).fill(200), { Type: 'XObject', Subtype: 'Image', Width: 2, Height: 2, ColorSpace: 'DeviceGray', BitsPerComponent: 8, Metadata: xmp }));
  p2.node.newXObject('Kept', kept);
  doc.catalog.set(PDFName.of('OpenAction'), ctx.obj({ S: 'JavaScript', JS: PDFString.of('app.alert("secret open")') }));
  return doc.save();
}

describe('the redacted file', () => {
  it('holds nothing of a redacted page, nor the file\'s hidden data', async () => {
    const input = await sensitive();
    const out = await api.redact(ab(input), [{ page: 0, jpeg: fakeJpeg(850, 1100) }], []);
    const doc = await PDFDocument.load(out, { updateMetadata: false }); // pdf-lib's default load rewrites Producer
    const all = everything(doc);
    for (const gone of ['SECRET', 'secret', '123-45-6789', 'PICTURE-BYTES', 'Secret title', 'Secret author']) {
      expect(all.includes(gone), gone).toBe(false);
    }
    expect(await pageText(out, 0)).toBe('');
    expect(await pageText(out, 1)).toContain('Public page');

    const page = doc.getPage(0).node;
    expect(page.lookup(PDFName.of('Annots'))).toBeUndefined();
    expect((page.lookup(PDFName.of('MediaBox')) as PDFArray).asArray().map((n) => (n as PDFNumber).asNumber())).toEqual([0, 0, 612, 792]);
    const xobjects = (page.lookup(PDFName.of('Resources')) as PDFDict).lookup(PDFName.of('XObject')) as PDFDict;
    expect(xobjects.keys().map((k) => k.decodeText())).toEqual(['Im0']);

    expect(doc.getForm().getFields().map((f) => f.getName())).toEqual(['public_field']);
    expect(doc.getForm().getTextField('public_field').getText()).toBe('Public value');
    for (const key of ['Metadata', 'StructTreeRoot', 'MarkInfo', 'OpenAction']) expect(doc.catalog.get(PDFName.of(key)), key).toBeUndefined();
    expect(doc.getTitle()).toBeUndefined();
    expect(doc.getProducer()).toMatch(/DocLab/);
  });

  it('turns a turned, cropped page into an upright page of the size it was shown at', async () => {
    const doc = await PDFDocument.create();
    const p = doc.addPage([612, 792]);
    p.setCropBox(50, 100, 350, 400);
    p.setRotation(degrees(90));
    const out = await PDFDocument.load(await api.redact(ab(await doc.save()), [{ page: 0, jpeg: fakeJpeg(10, 10) }], []));
    const page = out.getPage(0);
    expect(page.getRotation().angle).toBe(0);
    expect([page.getMediaBox().width, page.getMediaBox().height]).toEqual([400, 350]);
    expect([page.getCropBox().width, page.getCropBox().height]).toEqual([400, 350]);
  });

  it('finds text read back under a mark, on a page that was turned and cropped', async () => {
    const doc = await PDFDocument.create();
    const p = doc.addPage([612, 792]);
    p.setCropBox(20, 30, 560, 740); // x, y, width, height: the visible box is [20 30 580 770]
    p.setRotation(degrees(90));
    const mark: Box = [100, 200, 220, 240]; // in the original page's user space
    const view: Box = [20, 30, 580, 770];
    const onPage = markOnRedactedPage(mark, view, 90);
    // The redacted page is the page as shown: 740 wide, 560 tall.
    const textAt = async (word: string, x: number, y: number) => {
      const l = await PDFDocument.create();
      const font = await l.embedFont(StandardFonts.Helvetica);
      l.addPage([740, 560]).drawText(word, { x, y, size: 8, font });
      return l.save();
    };
    const wordsAfter = async (layer: Uint8Array) => {
      const out = await api.redact(ab(await doc.save()), [{ page: 0, jpeg: fakeJpeg(10, 10) }], [{ page: 0, pdf: layer }]);
      const pdf = await getDocument({ data: out, useWorkerFetch: false, verbosity: 0 }).promise;
      return wordsOf((await (await pdf.getPage(1)).getTextContent()).items, 0);
    };
    const cx = (onPage[0] + onPage[2]) / 2;
    const cy = (onPage[1] + onPage[3]) / 2;
    expect(readableUnder(await wordsAfter(await textAt('LEAK', cx - 6, cy - 3)), onPage)).toBe(true);
    expect(readableUnder(await wordsAfter(await textAt('FINE', 20, 20)), onPage)).toBe(false);
    // The mark's size survives the turn: 120 × 40 on the page becomes 40 × 120 as shown.
    expect([onPage[2] - onPage[0], onPage[3] - onPage[1]]).toEqual([40, 120]);
  });

  it('keeps text read back from the redacted picture, fonts and all', async () => {
    const input = await sensitive();
    const layer = await PDFDocument.create();
    const font = await layer.embedFont(StandardFonts.Helvetica);
    layer.addPage([612, 792]).drawText('Read back after redaction', { x: 72, y: 650, size: 12, font });
    const out = await api.redact(ab(input), [{ page: 0, jpeg: fakeJpeg(850, 1100) }], [{ page: 0, pdf: await layer.save() }]);
    expect(await pageText(out, 0)).toContain('Read back after redaction');
    expect(everything(await PDFDocument.load(out)).includes('SECRET')).toBe(false);
  });
});
