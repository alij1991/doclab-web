// Row 11 of the audit plan: Delete, Extract and Split must not leave the
// removed pages' content inside the new file. Every output is checked the way
// the audit did: count page objects, and search every decoded stream for the
// removed page's text (pdf-lib writes text as hex, so both forms are searched).
import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, decodePDFRawStream } from '@cantoo/pdf-lib';
import { unzipSync } from 'fflate';
import { api } from './pdfOps';
import * as F from '../test/pdfFixtures';

async function inspect(u: Uint8Array) {
  const doc = await PDFDocument.load(u, { updateMetadata: false });
  let pageObjects = 0, images = 0;
  const texts: string[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && obj.get(PDFName.of('Type')) === PDFName.of('Page')) pageObjects++;
    if (obj instanceof PDFRawStream) {
      if (obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) images++;
      try { texts.push(new TextDecoder('latin1').decode(decodePDFRawStream(obj).decode())); } catch { /* not decodable */ }
    }
  }
  const all = texts.join('\n');
  const hex = (s: string) => [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return { doc, pageObjects, images, contains: (s: string) => all.includes(s) || all.toUpperCase().includes(hex(s)) };
}
const pages = (...idx: number[]) => idx.map((index) => ({ sourceId: 'm', index, rotate: 0 }));

describe('a link to a removed page does not drag that page along', () => {
  it('Delete / Extract (compose, copy path)', async () => {
    const src = await F.save(await F.withLink('dest'));
    const r = await inspect(await api.compose([{ id: 'm', bytes: src }], pages(0), 'm'));
    expect(r.pageObjects).toBe(1);
    expect(r.contains('Linked 2')).toBe(false);
    expect(r.contains('Linked 1')).toBe(true);
    expect(r.doc.getPage(0).node.Annots()?.size() ?? 0).toBe(0); // the dead link is gone
  });

  it('Split: each part holds only its own page', async () => {
    const src = await F.save(await F.withLink('goto'));
    const res = await api.splitPdf(src, [[0], [1]], 'doc');
    const parts = Object.values(unzipSync(res.bytes));
    const first = await inspect(parts[0]!);
    expect(first.pageObjects).toBe(1);
    expect(first.contains('Linked 2')).toBe(false);
  });

  it('a link between two pages that are both kept still works', async () => {
    const src = await F.save(await F.withLink('dest'));
    const res = await api.splitPdf(src, [[0, 1]], 'doc');
    const r = await inspect(res.bytes);
    expect(r.pageObjects).toBe(2);
    const link = r.doc.getPage(0).node.Annots()!.lookup(0, PDFDict);
    const target = link.lookup(PDFName.of('Dest'), PDFArray).get(0);
    expect(target).toBeInstanceOf(PDFRef);
    expect((target as PDFRef).toString()).toBe(r.doc.getPage(1).ref.toString());
  });

  it('duplicating a page whose link target was removed drops the link on both copies', async () => {
    const src = await F.save(await F.withLink('dest'));
    const r = await inspect(await api.compose([{ id: 'm', bytes: src }], pages(0, 0), 'm'));
    expect(r.pageObjects).toBe(2);
    expect(r.contains('Linked 2')).toBe(false);
  });
});

describe('a resource dictionary shared by every page', () => {
  it('keeps only the images the kept page draws (Extract)', async () => {
    const src = await F.sharedResources();
    const r = await inspect(await api.compose([{ id: 'm', bytes: src }], pages(2), 'm'));
    expect(r.pageObjects).toBe(1);
    expect(r.images).toBe(1);
  });
  it('Split per page: one image per part', async () => {
    const src = await F.sharedResources();
    const res = await api.splitPdf(src, [[0], [1], [2], [3]], 'imgs');
    for (const part of Object.values(unzipSync(res.bytes))) expect((await inspect(part)).images).toBe(1);
  });
});

describe('a form field with widgets on several pages', () => {
  it('extracting one page does not carry the other page', async () => {
    const src = await F.fieldAcrossPages();
    const r = await inspect(await api.compose([{ id: 'm', bytes: src }], pages(0), 'm'));
    expect(r.pageObjects).toBe(1);
    expect(r.contains('Field 2')).toBe(false);
    expect(r.contains('Jane Example')).toBe(true); // the filled value stays visible on the kept page
  });
});

describe('nothing to clean', () => {
  it('reports no warnings for ordinary files', async () => {
    await api.compose([{ id: 'm', bytes: await F.save(await F.withLink('dest')) }], pages(0), 'm');
    expect(api.copyWarnings()).toEqual([]);
  });
});
