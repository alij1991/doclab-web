// Annotations saved as comments: standard annotation objects that every
// reader shows and other apps can edit, which DocLab reads back exactly as it
// wrote them, while comments made by other apps are left alone.
import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFString, degrees } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { addComments, countOwnComments, takeOwnComments } from './pdfAnnots';
import { api, type Annot } from './pdfOps';
import { ab } from '../test/pdfFixtures';

const ALL: Annot[] = [
  { kind: 'ink', points: [100, 100, 150, 140, 200, 120], rgb: [0.9, 0.12, 0.12], width: 3 },
  { kind: 'line', x1: 50, y1: 600, x2: 300, y2: 650, rgb: [0.13, 0.33, 0.9], width: 2 },
  { kind: 'rect', x: 320, y: 400, w: 120, h: 60, rgb: [0, 0, 0], width: 4 },
  { kind: 'highlight', x: 72, y: 500, w: 200, h: 14, rgb: [1, 0.84, 0], opacity: 0.35 },
  { kind: 'text', x: 80, y: 300, text: 'Approved, see note', size: 16, rgb: [0.12, 0.6, 0.22] },
];

async function blank(rotate = 0) {
  const doc = await PDFDocument.create();
  const p = doc.addPage(rotate % 180 ? [792, 612] : [612, 792]);
  p.setRotation(degrees(rotate));
  return doc;
}

const close = (a: unknown, b: unknown): boolean => {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 0.01;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => close(v, b[i]));
  if (a && b && typeof a === 'object') return Object.keys(a).every((k) => close((a as never)[k], (b as never)[k]));
  return a === b;
};

describe('comments', () => {
  for (const rotate of [0, 90]) {
    it(`come back exactly as written, on a page turned ${rotate}°`, async () => {
      const doc = await blank(rotate);
      expect(await addComments(doc, [ALL])).toBe(5);
      const reopened = await PDFDocument.load(await doc.save());
      expect(countOwnComments(reopened)).toBe(5);
      const [back] = takeOwnComments(reopened);
      expect(back).toHaveLength(5);
      for (let i = 0; i < ALL.length; i++) expect(close(back![i], ALL[i]), JSON.stringify(back![i])).toBe(true);
      // Lifted off the page: nothing of DocLab's is left there.
      expect(countOwnComments(reopened)).toBe(0);
    });
  }

  it('are standard annotations with an appearance, that readers list and draw', async () => {
    const doc = await blank();
    await addComments(doc, [ALL]);
    const pdf = await getDocument({ data: await doc.save(), useWorkerFetch: false, verbosity: 0 }).promise;
    const listed = await (await pdf.getPage(1)).getAnnotations();
    expect(listed.map((a: { subtype: string }) => a.subtype)).toEqual(['Ink', 'Line', 'Square', 'Highlight', 'FreeText']);
    expect(listed.every((a: { hasAppearance: boolean }) => a.hasAppearance)).toBe(true);
    expect((listed[4] as { contentsObj: { str: string } }).contentsObj.str).toBe('Approved, see note');
  });

  it('leave comments made by other apps on the page', async () => {
    const doc = await blank();
    const theirs = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [10, 10, 30, 30], Contents: PDFString.of('A reviewer note'), NM: PDFString.of('acrobat-1234') }));
    doc.getPage(0).node.addAnnot(theirs);
    await addComments(doc, [[ALL[0]!]]);
    const reopened = await PDFDocument.load(await doc.save());
    const [back] = takeOwnComments(reopened);
    expect(back).toHaveLength(1);
    const left = reopened.getPage(0).node.lookup(PDFName.of('Annots'), PDFArray);
    expect(left.size()).toBe(1);
    expect((left.lookup(0) as PDFDict).get(PDFName.of('Subtype'))).toBe(PDFName.of('Text'));
  });

  it('follow typed text that another app moved', async () => {
    const doc = await blank();
    await addComments(doc, [[ALL[4]!]]);
    const reopened = await PDFDocument.load(await doc.save());
    const annot = reopened.getPage(0).node.lookup(PDFName.of('Annots'), PDFArray).lookup(0) as PDFDict;
    const rect = annot.lookup(PDFName.of('Rect'), PDFArray).asArray().map((n) => (n as PDFNumber).asNumber());
    annot.set(PDFName.of('Rect'), reopened.context.obj(rect.map((v, i) => v + (i % 2 ? -40 : 25))));
    const [[text]] = takeOwnComments(reopened) as [[Extract<Annot, { kind: 'text' }>]];
    expect(text.x).toBeCloseTo(80 + 25);
    expect(text.y).toBeCloseTo(300 - 40);
  });

  it('are drawn into the page when asked, and pictures always are', async () => {
    const doc = await blank();
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    const list: Annot[] = [ALL[1]!, { kind: 'image', x: 100, y: 100, w: 50, h: 20, data: png, key: 'sig' }];
    const asComments = await PDFDocument.load(await api.drawAnnotations(ab(await doc.save()), [list], true));
    expect(countOwnComments(asComments)).toBe(1); // the line; the signature is in the page
    expect(asComments.getPage(0).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict).keys()).toHaveLength(1);
    const flat = await PDFDocument.load(await api.drawAnnotations(ab(await doc.save()), [list], false));
    expect(countOwnComments(flat)).toBe(0);
    expect((flat.getPage(0).node.lookup(PDFName.of('Annots')) as PDFArray | undefined)?.size() ?? 0).toBe(0);
  });

  it('are lifted off by the worker, which keeps the rest of the file', async () => {
    const doc = await blank();
    await addComments(doc, [[ALL[2]!, ALL[3]!]]);
    const { bytes, perPage } = await api.takeComments(ab(await doc.save()));
    expect(perPage[0]!.map((a) => a.kind)).toEqual(['rect', 'highlight']);
    const left = await PDFDocument.load(bytes);
    expect(left.getPageCount()).toBe(1);
    expect(countOwnComments(left)).toBe(0);
    // Their appearances went with them.
    expect(left.context.enumerateIndirectObjects().some(([, o]) => (o as { dict?: PDFDict }).dict?.get(PDFName.of('Subtype')) === PDFName.of('Form'))).toBe(false);
  });
});
