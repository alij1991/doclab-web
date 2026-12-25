// A page has the same number in pdf.js, which shows the pages, as in pdf-lib,
// which changes them, also when the file's list of pages is slightly damaged.
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFObject } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { ab, fakeJpeg, plain } from '../test/pdfFixtures';
import { loadPdf } from './pdfLoad';
import { api } from './pdfOps';

const N = (s: string) => PDFName.of(s);

/** What the pages say, in the order pdf.js shows them. */
async function shown(bytes: ArrayBuffer | Uint8Array): Promise<string[]> {
  const pdf = await getDocument({ data: new Uint8Array(bytes instanceof Uint8Array ? bytes.slice() : bytes.slice(0)), useWorkerFetch: false, verbosity: 0 }).promise;
  const pages = Array.from({ length: pdf.numPages }, async (_, i) => (await (await pdf.getPage(i + 1)).getTextContent()).items as { str: string }[]);
  return (await Promise.all(pages)).map((items) => items.map((i) => i.str).join(''));
}

type Change = (kids: PDFArray, doc: PDFDocument) => void;
const kid = (kids: PDFArray, i: number) => kids.lookup(i, PDFDict);
/** Move the first two pages into a branch of the tree of their own. */
const branch = (kids: PDFArray, doc: PDFDocument, more: Record<string, PDFObject>) => {
  const ref = doc.context.register(doc.context.obj({ Kids: [kids.get(0), kids.get(1)], Count: 2, Parent: doc.catalog.get(N('Pages'))!, ...more }));
  for (const i of [0, 1]) kid(kids, i).set(N('Parent'), ref);
  kids.remove(1);
  kids.set(0, ref);
};
const DAMAGED: Record<string, Change> = {
  'a page without a label': (kids) => kid(kids, 1).delete(N('Type')),
  'a page with the wrong label': (kids) => kid(kids, 1).set(N('Type'), N('page')),
  'a page whose label is somewhere else in the file': (kids, doc) => kid(kids, 1).set(N('Type'), doc.context.register(N('Page'))),
  'a branch without a label': (kids, doc) => branch(kids, doc, {}),
  'a branch with the wrong label, and in it a page without one': (kids, doc) => { kid(kids, 1).delete(N('Type')); branch(kids, doc, { Type: N('Outlines') }); },
  'the whole tree without a label': (_, doc) => doc.catalog.lookup(N('Pages'), PDFDict).delete(N('Type')),
  'a page in the list itself, not a reference to it': (kids) => kids.set(1, kid(kids, 1)),
};
async function damaged(change: Change): Promise<ArrayBuffer> {
  const doc = await plain(4);
  await doc.flush();
  change(doc.catalog.lookup(N('Pages'), PDFDict).lookup(N('Kids'), PDFArray), doc);
  return ab(await doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false }));
}

describe('opening a file with', () => {
  it.each(Object.entries(DAMAGED))('%s: every tool changes the page that was picked', async (_, change) => {
    const bytes = await damaged(change);
    const all = ['Page 1', 'Page 2', 'Page 3', 'Page 4'];
    expect(await shown(bytes)).toEqual(all);
    expect(await api.analyze(bytes)).toMatchObject({ problem: null, pages: 4 });
    expect(await shown(await api.redact(bytes.slice(0), [{ page: 2, jpeg: fakeJpeg(10, 10) }], []))).toEqual(['Page 1', 'Page 2', '', 'Page 4']);
    const page = (index: number, rotate = 0) => ({ sourceId: 'a', index, rotate });
    const source = [{ id: 'a', bytes }];
    // One page left out, and nothing left out: another way of saving (see composePlan).
    expect(await shown(await api.compose(source, [page(0), page(2), page(3)], 'a'))).toEqual(['Page 1', 'Page 3', 'Page 4']);
    const turned = await PDFDocument.load(await api.compose(source, [page(0), page(1), page(2, 90), page(3)], 'a'));
    expect(turned.getPages().map((p) => p.getRotation().angle)).toEqual([0, 0, 90, 0]);
    expect(await shown(await turned.save())).toEqual(all);
  });

  it('nothing wrong changes nothing', async () => {
    const bytes = await damaged(() => {});
    const [ours, plainly] = [await loadPdf(bytes), await PDFDocument.load(bytes, { updateMetadata: false })];
    const [a, b] = await Promise.all([ours, plainly].map((doc) => doc.save()));
    expect(Buffer.compare(a!, b!)).toBe(0);
  });

  it('a branch of the tree that leads back to itself still ends', async () => {
    const bytes = await damaged((kids, doc) => kids.push(doc.catalog.get(N('Pages'))!));
    expect((await api.analyze(bytes)).problem).toBe('damaged');
  });
});
