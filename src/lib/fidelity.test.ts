// Row 10 of the audit plan: editing without removing pages must keep the
// document's structures. Each case runs the same worker calls the editor
// makes (compose, then annotations / stamps) and inspects the output.
import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { analyze } from './pdfInspect';
import { canEditInPlace } from './composePlan';
import { api } from './pdfOps';
import * as F from '../test/pdfFixtures';

const ALL = ['forms', 'bookmarks', 'attachments', 'internalLinks', 'pageLabels', 'tags', 'pdfa'];
const ids = (n: number, rotate = 0) => Array.from({ length: n }, (_, i) => ({ sourceId: 'main', index: i, rotate }));
const structures = async (u: Uint8Array) => (await analyze(F.ab(u))).losses;
async function pageTexts(u: Uint8Array): Promise<string[]> {
  const pdf = await getDocument({ data: u.slice(), useWorkerFetch: false, verbosity: 0 }).promise;
  const out: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const tc = await (await pdf.getPage(i)).getTextContent();
    out.push(tc.items.map((t) => ('str' in t ? t.str : '')).join(' ').trim());
  }
  return out;
}
const sig = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

describe('canEditInPlace', () => {
  it('allows rotation, reordering and added pages; refuses deletions and duplicates', () => {
    expect(canEditInPlace('m', 3, [{ sourceId: 'm', index: 2 }, { sourceId: 'm', index: 0 }, { sourceId: 'm', index: 1 }])).toBe(true);
    expect(canEditInPlace('m', 2, [{ sourceId: 'm', index: 0 }, { sourceId: 'x', index: 0 }, { sourceId: 'm', index: 1 }])).toBe(true);
    expect(canEditInPlace('m', 3, [{ sourceId: 'm', index: 0 }, { sourceId: 'm', index: 1 }])).toBe(false);
    expect(canEditInPlace('m', 2, [{ sourceId: 'm', index: 0 }, { sourceId: 'm', index: 1 }, { sourceId: 'm', index: 1 }])).toBe(false);
    expect(canEditInPlace('m', 1, [{ sourceId: 'm', index: 0 }, { sourceId: 'x', index: 0 }, { sourceId: 'x', index: 0 }])).toBe(false);
  });
});

describe('the editor keeps structures when no page is removed', () => {
  it('rotate + sign + page numbers + watermark keeps all of them', async () => {
    const src = await F.save(await F.rich());
    let out = await api.compose([{ id: 'main', bytes: src }], ids(3, 90), 'main');
    out = await api.drawAnnotations(F.ab(out), [[{ kind: 'image', x: 100, y: 100, w: 120, h: 40, data: sig, key: 'k' }], [], []]);
    out = await api.addPageNumbers(F.ab(out), { position: 'bottom-center', start: 1, size: 11, format: 'plain' });
    out = await api.addWatermark(F.ab(out), { text: 'DRAFT', size: 0, opacity: 0.2 });
    expect(await structures(out)).toEqual(expect.arrayContaining(ALL));
    const doc = await PDFDocument.load(out, { updateMetadata: false });
    expect(doc.getForm().getFields().map((f) => f.getName())).toEqual(['full_name']);
    expect(doc.getTitle()).toBe('Rich document');
    expect(doc.getPages().map((p) => p.getRotation().angle)).toEqual([90, 90, 90]);
  });

  it('reordering keeps them, and the bookmark still opens the same page', async () => {
    const src = await F.save(await F.rich());
    const out = await api.compose([{ id: 'main', bytes: src }], [2, 0, 1].map((i) => ({ sourceId: 'main', index: i, rotate: 0 })), 'main');
    expect(await structures(out)).toEqual(expect.arrayContaining(ALL));
    expect(await pageTexts(out)).toEqual(['Rich 3', 'Rich 1', 'Rich 2']);
    const doc = await PDFDocument.load(out, { updateMetadata: false });
    const outline = doc.catalog.lookup(PDFName.of('Outlines'), PDFDict);
    const first = outline.lookup(PDFName.of('First'), PDFDict);
    const target = (first.lookup(PDFName.of('Dest'), PDFArray).get(0) as PDFRef).toString();
    expect(target).toBe(doc.getPage(2).ref.toString()); // "Rich 2" is now the third page
  });

  it('pages added from another file keep the opened file’s structures', async () => {
    const src = await F.save(await F.rich());
    const other = await F.save(await F.plain(1, 'Other'));
    const pages = [{ sourceId: 'main', index: 0, rotate: 0 }, { sourceId: 'x', index: 0, rotate: 0 }, { sourceId: 'main', index: 1, rotate: 0 }, { sourceId: 'main', index: 2, rotate: 0 }];
    const out = await api.compose([{ id: 'main', bytes: src }, { id: 'x', bytes: other }], pages, 'main');
    expect(await structures(out)).toEqual(expect.arrayContaining(ALL));
    expect(await pageTexts(out)).toEqual(['Rich 1', 'Other 1', 'Rich 2', 'Rich 3']);
  });

  it('a nested page tree can be reordered and stays readable', async () => {
    const src = await F.nestedTree();
    const out = await api.compose([{ id: 'main', bytes: src }], [3, 1, 2, 0].map((i) => ({ sourceId: 'main', index: i, rotate: 0 })), 'main');
    expect(await pageTexts(out)).toEqual(['Nested 4', 'Nested 2', 'Nested 3', 'Nested 1']);
    expect((await PDFDocument.load(out)).getPageCount()).toBe(4);
  });

  it('deleting or duplicating a page still rebuilds the document (structures dropped, as the notice says)', async () => {
    const src = await F.save(await F.rich());
    const deleted = await api.compose([{ id: 'main', bytes: src }], [{ sourceId: 'main', index: 0, rotate: 0 }], 'main');
    const dup = await api.compose([{ id: 'main', bytes: src }], [0, 0, 1, 2].map((i) => ({ sourceId: 'main', index: i, rotate: 0 })), 'main');
    for (const out of [deleted, dup]) {
      const lost = await structures(out);
      for (const s of ['forms', 'bookmarks', 'attachments', 'pageLabels', 'tags', 'pdfa']) expect(lost).not.toContain(s);
    }
  });

  it('without `preserve` (Merge, Split, Extract) the copy path is used, as before', async () => {
    const src = await F.save(await F.rich());
    const out = await api.compose([{ id: 'main', bytes: src }], ids(3));
    expect(await structures(out)).not.toContain('forms');
  });
});
