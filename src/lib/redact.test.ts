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
import { bookmarksOf, labelsOf } from './pageLabels';
import { wordsOf, type Word } from './pageWords';
import { blackOut, mentions, normToken, readAddress, stillContains } from './phrase';
import { findPhrase, markOnRedactedPage, markedText, readableUnder, redactProgress, redactResult, type Box } from './redactText';
import { api } from './pdfOps';
import { darkAt } from './ocrImage';
import { ab, fakeJpeg, unlistPage } from '../test/pdfFixtures';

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

  it('blacks words out beside the text of a page, whatever stands between them', () => {
    const out = (text: string, phrase = 'Jane Example') => blackOut(text, phrase);
    expect(out('Contract of Jane  EXAMPLE’s firm, for jane example')).toBe('Contract of ███’s firm, for ███');
    expect(out('https://example.com/people/jane-example?by=jane_example')).toBe('https://example.com/people/███?by=███');
    expect(out('janeexample@example.com')).toBe('███@example.com');
    expect(out('Jane Examples, Mary-Jane, Example')).toBe('Jane Examples, Mary-███');
    expect(out(readAddress('Jane%20Example'))).toBe('███');
    expect(readAddress('50% off')).toBe('50% off');
    // A mark at the end of the words counts.
    expect(out('Appendix C, in C++', 'C++')).toBe('Appendix C, in ███');
    expect([mentions('fee: $100', '$100'), mentions('room 100', '$100'), mentions('anything', ' ')]).toEqual([true, false, false]);
  });

  it('says what it marked and what it did', () => {
    expect(markedText(3, 2, 'x')).toBe('Marked 3 places on 2 pages. Check them, then click Redact marked pages.');
    expect(markedText(0, 0, 'Jane')).toMatch(/^“Jane” wasn't found\./);
    expect(markedText(1, 1, 'Jane', 2)).toMatch(/^Marked 1 place on 1 page\. .* “Jane” is also in 2 comments, links or bookmarks/);
    expect(markedText(0, 0, 'Jane', 1)).toMatch(/^No page shows “Jane”, but 1 comment, link or bookmark has it\./);
    expect(redactResult(0, false)).toMatch(/^What you searched for is gone from comments/);
    expect(redactProgress(1, 4)).toBe('Redacting pages… 1 of 4 done');
    expect(redactResult(1, true)).toMatch(/^Redacted 1 page: .* The rest of the page was read back/);
  });
});

describe('the look at the finished page', () => {
  /** A white picture of 20 by 10 with one black box, given as left, top, right and bottom. */
  const picture = (left: number, top: number, right: number, bottom: number) => {
    const rgba = new Uint8ClampedArray(20 * 10 * 4).fill(255);
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) rgba.fill(0, (y * 20 + x) * 4, (y * 20 + x) * 4 + 3);
    return rgba;
  };
  const at = (rgba: Uint8ClampedArray, ...marks: Box[]) => darkAt(rgba, 20, 10, marks);

  it('finds a mark that covers everything, and one that does not', () => {
    const rgba = picture(3, 2, 15, 8);
    expect(at(rgba, [3.4, 2.4, 14.6, 7.6])).toBe(true);
    expect(at(rgba, [3.4, 2.4, 14.6, 7.6], [16, 2, 20, 8])).toBe(false);
    expect(at(rgba, [3, 2, 19, 8])).toBe(false);
    rgba[(5 * 20 + 9) * 4 + 1] = 200; // one green pixel in the middle
    expect(at(rgba, [3.4, 2.4, 14.6, 7.6])).toBe(false);
  });

  it('looks at the middle of a thin mark, and at the part of a mark that is on the page', () => {
    expect(at(picture(3, 4, 15, 6), [3, 4.2, 15, 5.8])).toBe(true);
    expect(at(picture(3, 4, 15, 6), [3, 7.2, 15, 8.8])).toBe(false);
    expect(at(picture(15, 5, 20, 10), [14.8, 4.8, 26, 14])).toBe(true);
    expect(at(picture(0, 0, 20, 10), [-40, -40, -20, -20])).toBe(true);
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

describe('whatever else in the file points at a redacted page', () => {
  const N = (s: string) => PDFName.of(s);
  const S = (s: string) => PDFString.of(s);
  type Build = (doc: PDFDocument, one: PDFDict, two: PDFDict) => void;
  const reg = (doc: PDFDocument, o: Record<string, unknown>) => doc.context.register(doc.context.obj(o as never));
  const stream = (doc: PDFDocument, text: string, dict: Record<string, unknown> = {}) => doc.context.register(doc.context.stream(text, dict as never));
  const picture = (doc: PDFDocument, bytes: string) => stream(doc, bytes, { Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8 });
  const drawing = (doc: PDFDocument, content: string, more: Record<string, unknown> = {}) => stream(doc, content, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9], ...more });
  const annot = (doc: PDFDocument, o: Record<string, unknown>) => reg(doc, { Type: 'Annot', Rect: [0, 0, 9, 9], ...o });
  const put = (page: PDFDict, key: string, value: unknown) => page.set(N(key), page.context.obj(value as never));
  /** One list for the whole file: page 1 shows A and B, page 2 shows C and D. */
  const list = (doc: PDFDocument) => reg(doc, { XObject: { A: picture(doc, 'SECRET picture'), B: drawing(doc, '(SECRET drawing) Tj'), C: picture(doc, 'PUBLIC picture'), D: drawing(doc, '(PUBLIC drawing) Tj') } });
  const show = (doc: PDFDocument, page: PDFDict, names: string, resources?: unknown) => {
    put(page, 'Contents', stream(doc, names.replace(/\w/g, 'q /$& Do Q')));
    if (resources) put(page, 'Resources', resources); else page.delete(N('Resources'));
  };
  const field = (doc: PDFDocument, name: string, page: number, text: string) => {
    const f = doc.getForm().createTextField(name);
    f.addToPage(doc.getPage(page), { x: 10, y: 10, width: 100, height: 20 });
    f.setText(text);
    return f.acroField;
  };

  const CASES: Record<string, Build> = {
    'a list of pictures for all pages': (doc, one, two) => {
      const all = list(doc);
      show(doc, one, 'A B', all);
      show(doc, two, 'C D', all);
    },
    'such a list further up the page tree': (doc, one, two) => {
      show(doc, one, 'A B');
      show(doc, two, 'C D');
      doc.catalog.lookup(N('Pages'), PDFDict).set(N('Resources'), list(doc));
    },
    'such a list on a page that can not be read': (doc, one, two) => {
      const all = list(doc);
      show(doc, one, 'A B', all);
      show(doc, two, '', all);
      put(two, 'Contents', stream(doc, 'not packed at all', { Filter: 'FlateDecode' }));
    },
    'such a list in a drawing, a mask and a font of another page': (doc, one, two) => {
      const all = list(doc);
      show(doc, one, 'A B', all);
      const mask = { Type: 'Mask', S: 'Alpha', G: drawing(doc, '/C Do', { Resources: all }) };
      const font = reg(doc, { Type: 'Font', Subtype: 'Type3', CharProcs: { a: stream(doc, '/D Do') }, Resources: all });
      show(doc, two, '', { XObject: { F: drawing(doc, '/C Do', { Resources: all }) }, ExtGState: { G: { SMask: mask } }, Font: { T: font } });
      put(two, 'Contents', stream(doc, '/F Do /G gs BT /T 9 Tf (a) Tj ET'));
    },
    'such a list for the fields of a form': (doc, one) => {
      show(doc, one, 'A B', list(doc));
      field(doc, 'other', 1, 'PUBLIC answer');
      doc.catalog.lookup(N('AcroForm'), PDFDict).set(N('DR'), one.get(N('Resources'))!);
    },
    'the order in which a form adds up': (doc) => {
      const [total, other] = [field(doc, 'total', 0, 'SECRET total'), field(doc, 'other', 1, 'PUBLIC total')];
      put(doc.catalog.lookup(N('AcroForm'), PDFDict), 'CO', [total.ref, other.ref]);
    },
    'a button that empties a form': (doc, _, two) => {
      const fields = [field(doc, 'name', 0, 'SECRET name'), field(doc, 'other', 1, 'PUBLIC name')].map((f) => f.ref);
      two.lookup(N('Annots'), PDFArray).push(annot(doc, { Subtype: 'Link', A: { S: 'ResetForm', Fields: fields } }));
    },
    'a link that shows and hides comments': (doc, one, two) => {
      const [note, other] = ['SECRET', 'PUBLIC'].map((text) => annot(doc, { Subtype: 'Text', Contents: S(`${text} note`) }));
      put(one, 'Annots', [note]);
      put(two, 'Annots', [other, annot(doc, { Subtype: 'Link', A: { S: 'Hide', T: [note, other] } })]);
    },
    'the seal and the certificates of a signature': (doc, one, two) => {
      const seal = reg(doc, { Type: 'Sig', ByteRange: [0, 1, 2, 3], Name: S('SECRET signer') });
      const [box, other] = [annot(doc, { Subtype: 'Widget', FT: 'Sig', T: S('sign'), V: seal }), annot(doc, { Subtype: 'Widget', FT: 'Tx', T: S('other'), V: S('PUBLIC') })];
      put(one, 'Annots', [box]);
      put(two, 'Annots', [other]);
      put(doc.catalog, 'AcroForm', { Fields: [box, other], SigFlags: 3 });
      put(doc.catalog, 'Perms', { DocMDP: seal });
      put(doc.catalog, 'DSS', { Certs: [stream(doc, 'SECRET certificate')] });
    },
    'a form\'s own list, with a pattern in it': (doc, one, two) => {
      const all = reg(doc, { Pattern: { A: stream(doc, '(SECRET) Tj', { Type: 'Pattern', PatternType: 1, BBox: [0, 0, 9, 9] }) } });
      put(one, 'Contents', stream(doc, '/Pattern cs /A scn 0 0 9 9 re f'));
      put(one, 'Resources', all);
      field(doc, 'other', 1, 'PUBLIC answer');
      put(two, 'Contents', stream(doc, '(PUBLIC) Tj'));
      doc.catalog.lookup(N('AcroForm'), PDFDict).set(N('DR'), all);
    },
    'a bookmark that leads to a tag': (doc, one, two) => {
      const root = doc.context.nextRef();
      const note = annot(doc, { Subtype: 'Text', Contents: S('SECRET note') });
      put(one, 'Annots', [note]);
      const [figure, link] = [{ S: 'Figure', Alt: S('SECRET description') }, { S: 'Annot', K: [{ Type: 'OBJR', Obj: note }] }].map((tag) => reg(doc, { P: root, ...tag }));
      doc.context.assign(root, doc.context.obj({ Type: 'StructTreeRoot', K: [figure!, link!] }));
      doc.catalog.set(N('StructTreeRoot'), root);
      const outlines = doc.context.nextRef();
      const item = reg(doc, { Title: S('PUBLIC'), Parent: outlines, Dest: [doc.getPage(1).ref, 'Fit'], SE: figure });
      doc.context.assign(outlines, doc.context.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 }));
      doc.catalog.set(N('Outlines'), outlines);
      show(doc, two, 'C', list(doc));
      show(doc, one, 'A');
    },
    'a box that is on no list, and only says which page it is for': (doc, _, two) => {
      const [box, other] = ['SECRET', 'PUBLIC'].map((text, i) => annot(doc, { Subtype: 'Widget', FT: 'Tx', T: S(`f${i}`), V: S(text), P: doc.getPage(i).ref }));
      put(two, 'Annots', [other]);
      put(doc.catalog, 'AcroForm', { Fields: [box, other] });
    },
    'a field with one more box that no page has': (doc, one, two) => {
      const [parent, name] = [doc.context.nextRef(), doc.context.nextRef()];
      const [box, stray] = [0, 1].map(() => annot(doc, { Subtype: 'Widget', Parent: name }));
      doc.context.assign(name, doc.context.obj({ FT: 'Tx', T: S('name'), V: S('SECRET'), Parent: parent, Kids: [box!, stray!] }));
      const other = annot(doc, { Subtype: 'Widget', FT: 'Tx', T: S('other'), V: S('PUBLIC'), Parent: parent });
      doc.context.assign(parent, doc.context.obj({ T: S('person'), Kids: [name, other] }));
      put(one, 'Annots', [box]);
      put(two, 'Annots', [other]);
      put(doc.catalog, 'AcroForm', { Fields: [parent] });
    },
    'an article that runs over both pages': (doc, one, two) => {
      const thread = reg(doc, { Type: 'Thread', I: { Title: S('SECRET article') } });
      const bead = reg(doc, { Type: 'Bead', T: thread, P: doc.getPage(1).ref });
      put(two, 'B', [bead]);
      put(two, 'Annots', [annot(doc, { Subtype: 'Link', A: { S: 'Thread', D: thread } })]);
      put(doc.catalog, 'Threads', [thread]);
      show(doc, one, 'A');
      show(doc, two, 'C', list(doc));
    },
  };
  it.each(Object.entries(CASES))('%s', async (_, build) => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.addPage();
    build(doc, doc.getPage(0).node, doc.getPage(1).node);
    const bytes = ab(await doc.save());
    expect(everything(await PDFDocument.load(bytes))).toContain('SECRET');
    const all = everything(await PDFDocument.load(await api.redact(bytes, [{ page: 0, jpeg: fakeJpeg(10, 10) }], [])));
    expect(all).not.toContain('SECRET');
    expect(all).toContain('PUBLIC');
  });

  // Things on pages without a mark, which hold more than they show.
  const ELSEWHERE: Record<string, Build> = {
    'a file pinned to a page, with a pop-up window': (doc, _, two) => {
      const file = reg(doc, { Type: 'Filespec', F: S('SECRET.txt'), EF: { F: stream(doc, 'SECRET file', { Type: 'EmbeddedFile' }) } });
      const pin = annot(doc, { Subtype: 'FileAttachment', FS: file, Contents: S('SECRET note') });
      put(two, 'Annots', [pin, annot(doc, { Subtype: 'Popup', Parent: pin }), annot(doc, { Subtype: 'Text', Contents: S('PUBLIC') })]);
    },
    'a sound, which a link plays': (doc, _, two) => {
      const sound = annot(doc, { Subtype: 'Sound', Contents: S('SECRET recording'), Sound: stream(doc, 'SECRET sound') });
      put(two, 'Annots', [sound, annot(doc, { Subtype: 'Popup', Parent: sound, Contents: S('SECRET') }), annot(doc, { Subtype: 'Link', Contents: S('PUBLIC'), A: { S: 'Hide', T: sound } })]);
    },
    'pictures kept for a form by Adobe': (doc, _, two) => {
      put(doc.catalog, 'Names', { XFAImages: { Names: [S('a'), stream(doc, 'SECRET')] }, Dests: { Names: [S('PUBLIC place'), [doc.getPage(1).ref, 'Fit']] } });
      show(doc, two, 'C', list(doc));
      two.delete(N('Resources'));
    },
    'a page that only a script can bring up': (doc, _, two) => {
      put(doc.catalog, 'Names', { Templates: { Names: [S('a'), reg(doc, { Type: 'Template', Contents: stream(doc, '(SECRET) Tj') })] } });
      show(doc, two, 'C', list(doc));
    },
    'a page that was taken out, where a bookmark still leads': (doc, one, two) => {
      show(doc, one, 'C', { XObject: { C: picture(doc, 'PUBLIC') } });
      show(doc, two, 'A', { XObject: { A: picture(doc, 'SECRET') } });
      const item = reg(doc, { Title: S('PUBLIC'), Dest: [doc.getPage(1).ref, 'Fit'] });
      put(doc.catalog, 'Outlines', reg(doc, { Type: 'Outlines', First: item, Last: item, Count: 1 }));
      unlistPage(doc, 1);
    },
  };
  it.each(Object.entries(ELSEWHERE))('%s goes as a whole', async (_, build) => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.addPage();
    build(doc, doc.getPage(0).node, doc.getPage(1).node);
    const bytes = ab(await doc.save());
    expect(everything(await PDFDocument.load(bytes))).toContain('SECRET');
    const all = everything(await PDFDocument.load(await api.redact(bytes, [], [])));
    expect(all).not.toContain('SECRET');
    expect(all).toContain('PUBLIC');
  });

  it('a link that is on both pages stays on the other, also when a page is in the list of comments', async () => {
    const doc = await PDFDocument.create();
    const pages = [doc.addPage(), doc.addPage()];
    const link = annot(doc, { Subtype: 'Link', A: { S: 'URI', URI: S('https://example.com/') }, P: pages[0]!.ref });
    put(pages[0]!.node, 'Annots', [link, pages[1]!.ref, annot(doc, { Subtype: 'Popup', Parent: doc.catalog.get(N('Pages'))! })]);
    put(pages[1]!.node, 'Annots', [link]);
    const out = await PDFDocument.load(await api.redact(ab(await doc.save()), [{ page: 0, jpeg: fakeJpeg(10, 10) }], []));
    expect(out.getPageCount()).toBe(2);
    expect(out.getPages().map((p) => p.node.Annots()?.size() ?? 0)).toEqual([0, 1]);
    expect(out.context.trailerInfo.ID).toBeUndefined();
  });

  it('a comment without a list of its own keeps what it borrows from its page', async () => {
    const doc = await PDFDocument.create();
    const { node } = doc.addPage();
    show(doc, node, 'A', { XObject: { A: picture(doc, 'one'), Lent: picture(doc, 'two'), Unused: picture(doc, 'three') } });
    put(node, 'Annots', [annot(doc, { Subtype: 'Stamp', AP: { N: drawing(doc, '/Lent Do') } })]);
    const out = await PDFDocument.load(await api.redact(ab(await doc.save()), [], []));
    expect(out.getPage(0).node.lookup(N('Resources'), PDFDict).lookup(N('XObject'), PDFDict).keys().map((k) => k.decodeText())).toEqual(['A', 'Lent']);
  });

  it('what a page shows through letters and masks without a list of their own stays', async () => {
    const doc = await PDFDocument.create();
    const { node } = doc.addPage();
    const font = reg(doc, { Type: 'Font', Subtype: 'Type3', CharProcs: { a: stream(doc, '/InLetter Do') } });
    const mask = { Type: 'Mask', S: 'Alpha', G: drawing(doc, '/InMask Do') };
    put(node, 'Contents', stream(doc, '/G gs BT /T 9 Tf (a) Tj ET /Form Do'));
    put(node, 'Resources', {
      XObject: { InLetter: picture(doc, 'one'), InMask: picture(doc, 'two'), InForm: picture(doc, 'three'), Form: drawing(doc, '/InForm Do'), Unused: picture(doc, 'four') },
      Font: { T: font }, ExtGState: { G: { SMask: mask } },
    });
    const out = await PDFDocument.load(await api.redact(ab(await doc.save()), [], []));
    const kept = out.getPage(0).node.lookup(N('Resources'), PDFDict).lookup(N('XObject'), PDFDict).keys().map((k) => k.decodeText());
    expect(kept.sort()).toEqual(['Form', 'InForm', 'InLetter', 'InMask']);
  });
});

describe('words that were searched for, beside the text of the pages', () => {
  const N = (s: string) => PDFName.of(s);
  const S = (s: string) => PDFString.of(s);
  const NAME = 'Jane Example';
  type Kind = Record<string, unknown>;
  const reg = (doc: PDFDocument, o: Kind) => doc.context.register(doc.context.obj(o as never));
  const annot = (doc: PDFDocument, o: Kind) => doc.getPage(0).node.addAnnot(reg(doc, { Type: 'Annot', Rect: [10, 10, 110, 30], ...o }));
  async function look(doc: PDFDocument, text: string) {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    return { N: doc.context.register(doc.context.stream(`BT /F 9 Tf (${text}) Tj ET`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 20], Resources: { Font: { F: font.ref } } } as never)) };
  }
  const bookmark = (doc: PDFDocument, o: Kind) => {
    const outlines = doc.context.nextRef();
    const item = reg(doc, { Parent: outlines, ...o });
    doc.context.assign(outlines, doc.context.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 }));
    doc.catalog.set(N('Outlines'), outlines);
  };
  const open = async (bytes: Uint8Array) => getDocument({ data: bytes.slice(), useWorkerFetch: false, verbosity: 0 }).promise;
  const onePage = async () => {
    const doc = await PDFDocument.create();
    doc.addPage([300, 300]);
    return doc;
  };

  it('are found in what a page shows: answers, typed comments, stamps and buttons, hidden ones too', async () => {
    const doc = await onePage();
    const form = doc.getForm();
    const answer = form.createTextField('a');
    answer.setText(NAME);
    answer.addToPage(doc.getPage(0), { x: 10, y: 200, width: 100, height: 20 });
    form.createButton('b').addToPage(`Write to ${NAME}`, doc.getPage(0), { x: 10, y: 100, width: 150, height: 20 });
    annot(doc, { Subtype: 'FreeText', Contents: S(NAME), DA: S('/Helv 9 Tf 0 g'), AP: await look(doc, NAME) });
    annot(doc, { Subtype: 'Stamp', T: S('jexample'), AP: await look(doc, `Checked by ${NAME}`) });
    annot(doc, { Subtype: 'Stamp', F: 2, AP: await look(doc, `Hidden: ${NAME}`) });
    annot(doc, { Subtype: 'Square', Contents: S(`Ask ${NAME}`) });
    const labels = await labelsOf(await (await open(await doc.save())).getPage(1));
    // The typed comment, the stamps, the square, and then the fields.
    expect(labels.map((label) => mentions(label.shown, NAME))).toEqual([true, true, true, false, true, true]);
    expect(mentions(labels[3]!.said, NAME)).toBe(true);
    expect(Math.abs(labels[4]!.box[1] - 200)).toBeLessThan(2);
  });

  /** The name where no mark can go. */
  const BESIDE: Record<string, (doc: PDFDocument) => unknown> = {
    'the text of a note, its copy with fonts, and its window': (doc) => {
      annot(doc, { Subtype: 'Text', Contents: S(`Ask ${NAME} about the PUBLIC part`), RC: S('<body><p>Ask <b>Jane</b> Example</p></body>'), Subj: S(NAME) });
      annot(doc, { Subtype: 'Popup', Contents: S(NAME) });
    },
    'the name on a comment': async (doc) => annot(doc, { Subtype: 'Square', T: S(NAME), Contents: S('PUBLIC'), NM: S('jane.example-1'), AP: await look(doc, 'PUBLIC') }),
    'the address behind a link': (doc) => {
      annot(doc, { Subtype: 'Link', A: { S: 'URI', URI: S('https://example.com/Jane%20Example') } });
      annot(doc, { Subtype: 'Link', A: { S: 'URI', URI: S('https://example.com/PUBLIC') } });
    },
    'a bookmark, and the address it leads to': (doc) => bookmark(doc, { Title: PDFHexString.fromText(`PUBLIC contract of ${NAME}`), A: { S: 'URI', URI: S('mailto:jane.example@example.com') } }),
    'the hint, the first answer and the choices of a field': async (doc) => {
      const box = annot(doc, { Subtype: 'Widget', FT: 'Ch', Ff: 1 << 17, T: S('who'), TU: S(`Not ${NAME}?`), V: S('PUBLIC'), DV: S(NAME), Opt: [S('PUBLIC'), [S('jane_example'), S(NAME)]], AP: await look(doc, 'PUBLIC') });
      doc.catalog.set(N('AcroForm'), doc.context.obj({ Fields: [doc.getPage(0).node.lookup(N('Annots'), PDFArray).get(0)] }));
      return box;
    },
    'the names of layers and pages': (doc) => {
      const layer = reg(doc, { Type: 'OCG', Name: S(`Notes by ${NAME}`) });
      doc.catalog.set(N('OCProperties'), doc.context.obj({ OCGs: [layer], D: { Order: [[S(`For ${NAME}`), layer]] } }));
      doc.catalog.set(N('PageLabels'), doc.context.obj({ Nums: [0, { S: 'D', P: S('PUBLIC Jane-Example ') }] }));
    },
    'the description of a picture': (doc) => doc.catalog.set(N('StructTreeRoot'), reg(doc, { Type: 'StructTreeRoot', K: { S: 'Figure', Alt: S(`PUBLIC portrait of ${NAME}`) } })),
  };
  it.each(Object.entries(BESIDE))('%s', async (_, build) => {
    const doc = await onePage();
    await build(doc);
    const bytes = await doc.save();
    const SAID = /jane\W*example/i;
    const said = (d: PDFDocument) => everything(d).replace(/<[^>]*>/g, '').replaceAll('%20', ' ');
    expect(said(await PDFDocument.load(bytes))).toMatch(SAID);
    expect(said(await PDFDocument.load(await api.redact(ab(bytes), [], [])))).toMatch(SAID); // it stays unless it was searched for
    const out = await api.redact(ab(bytes), [], [], ['Someone Else', NAME]);
    const all = said(await PDFDocument.load(out));
    expect(all).not.toMatch(SAID);
    expect(all).toContain('PUBLIC');
    const pdf = await open(out);
    expect([...(await bookmarksOf(pdf)), ...(await labelsOf(await pdf.getPage(1))).map((label) => label.said)].filter((text) => mentions(text, NAME))).toEqual([]);
  });

  it('go from the names of places too, and links still lead there', async () => {
    const doc = await onePage();
    const place = [doc.getPage(0).ref, 'Fit'];
    doc.catalog.set(N('Dests'), doc.context.obj({ 'jane-example': place, other: place } as never));
    doc.catalog.set(N('Names'), doc.context.obj({ Dests: { Names: [S('JANE EXAMPLE'), place, S('Jane Example'), place], Limits: [S('JANE EXAMPLE'), S('Jane Example')] } } as never));
    for (const Dest of [N('jane-example'), S('JANE EXAMPLE'), S('Jane Example')]) annot(doc, { Subtype: 'Link', Dest });
    const pdf = await open(await api.redact(ab(await doc.save()), [], [], [NAME]));
    const links = (await (await pdf.getPage(1)).getAnnotations()) as { dest: string }[];
    expect(new Set(links.map((link) => link.dest)).size).toBe(3); // two places never get the same name
    for (const { dest } of links) {
      expect(mentions(dest, NAME)).toBe(false);
      expect(await pdf.getDestination(dest)).toHaveLength(2);
    }
  });

  it('leave the list of places in order, so that readers still find the others', async () => {
    const doc = await onePage();
    const names = ['Alpha', NAME, 'Zeta'].flatMap((name) => [S(name), [doc.getPage(0).ref, 'Fit']]);
    doc.catalog.set(N('Names'), doc.context.obj({ Dests: { Names: names } } as never));
    const out = await PDFDocument.load(await api.redact(ab(await doc.save()), [], [], [NAME]));
    const list = out.catalog.lookup(N('Names'), PDFDict).lookup(N('Dests'), PDFDict).lookup(N('Names'), PDFArray).asArray();
    expect(list.filter((_, i) => i % 2 === 0).map((name) => (name as PDFString).decodeText())).toEqual(['Alpha', 'Zeta', '███']);
  });

  it('stay in what a page shows without a mark, with or without a drawing: the look at the finished file is for that', async () => {
    const doc = await onePage();
    const form = doc.getForm();
    const box = { x: 10, y: 200, width: 100, height: 20 };
    for (const name of ['a', 'group.b']) {
      const answer = form.createTextField(name);
      answer.setText(NAME);
      answer.addToPage(doc.getPage(0), box);
      if (name === 'a') for (const widget of answer.acroField.getWidgets()) widget.dict.delete(N('AP')); // readers draw it themselves
    }
    annot(doc, { Subtype: 'FreeText', Contents: S(NAME), T: S(NAME), DA: S('/Helv 9 Tf 0 g'), AP: await look(doc, NAME) });
    const pdf = await open(await api.redact(ab(await doc.save({ updateFieldAppearances: false })), [], [], [NAME]));
    const labels = await labelsOf(await pdf.getPage(1));
    expect(labels.map((label) => mentions(label.shown, NAME))).toEqual([true, true, true]);
    expect(labels[0]!.said).toBe(`${NAME}\n███`); // but not who typed it
  });

  it('go with answers and comments no page has, searched for or not', async () => {
    const doc = await onePage();
    doc.addPage([300, 300]);
    const form = doc.getForm();
    for (const [i, text] of ['PUBLIC', NAME].entries()) {
      const answer = form.createTextField(`answer ${i}`);
      answer.setText(text);
      answer.addToPage(doc.getPage(i), { x: 10, y: 200, width: 100, height: 20 });
    }
    unlistPage(doc, 1); // as a program does that only takes the page out of the list
    const old = reg(doc, { Type: 'Annot', Rect: [0, 0, 9, 9], Subtype: 'Stamp', AP: await look(doc, NAME) });
    annot(doc, { Subtype: 'Text', Contents: S('PUBLIC'), IRT: old });
    const bytes = await doc.save();
    expect(everything(await PDFDocument.load(bytes))).toContain(NAME);
    for (const phrases of [[], [NAME]]) {
      const out = await PDFDocument.load(await api.redact(ab(bytes), [], [], phrases));
      expect(everything(out)).not.toMatch(/Jane|Example/);
      expect(out.getForm().getFields().map((field) => field.getName())).toEqual(['answer 0']);
    }
  });
});
