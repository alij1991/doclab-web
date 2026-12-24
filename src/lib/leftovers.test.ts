// Row 11 of the audit plan: Delete, Extract and Split must not leave the
// removed pages' content inside the new file. Every output is checked the way
// the audit did: count page objects, and search every decoded stream for the
// removed page's text (pdf-lib writes text as hex, so both forms are searched).
import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFString, decodePDFRawStream } from '@cantoo/pdf-lib';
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

describe('Merge with chosen pages', () => {
  // Three pages: page 1 links to page 2; page 3 is blank.
  const linked = async () => { const d = await F.withLink('dest'); d.addPage([612, 792]); return F.save(d); };

  it('takes only the pages listed, and nothing of the others', async () => {
    const other = await F.save(await F.plain(1, 'Other'));
    const r = await inspect(await api.merge([{ name: 'l.pdf', bytes: await linked(), pages: [0] }, { name: 'o.pdf', bytes: other }]));
    expect(r.pageObjects).toBe(2);
    expect(r.contains('Linked 1')).toBe(true);
    expect(r.contains('Linked 2')).toBe(false);
    expect(r.contains('Other 1')).toBe(true);
    expect(r.doc.getPage(0).node.Annots()?.size() ?? 0).toBe(0); // the link to a left-out page is gone
  });

  it('keeps a link between two chosen pages', async () => {
    const r = await inspect(await api.merge([{ name: 'l.pdf', bytes: await linked(), pages: [0, 1] }]));
    expect(r.pageObjects).toBe(2);
    const link = r.doc.getPage(0).node.Annots()!.lookup(0, PDFDict);
    const target = link.lookup(PDFName.of('Dest'), PDFArray).get(0);
    expect((target as PDFRef).toString()).toBe(r.doc.getPage(1).ref.toString());
  });

  it('leaves a kept file whole for the next merge, and refuses a merge of no pages', async () => {
    const src = await linked();
    await api.analyze(src, 'whole');
    await api.merge([{ name: 'l.pdf', bytes: src, key: 'whole', pages: [0] }]);
    const again = await inspect(await api.merge([{ name: 'l.pdf', bytes: src, key: 'whole' }]));
    // Whole files too: the link points at the merged page 2, with no stray copy of it.
    expect(again.pageObjects).toBe(3);
    const link = again.doc.getPage(0).node.Annots()!.lookup(0, PDFDict);
    expect((link.lookup(PDFName.of('Dest'), PDFArray).get(0) as PDFRef).toString()).toBe(again.doc.getPage(1).ref.toString());
    api.forget('whole');
    await expect(api.merge([{ name: 'l.pdf', bytes: src, pages: [] }])).rejects.toThrow(/at least one page/);
  });

  it('copies a whole file as it is: form fields and comment replies stay', async () => {
    const d = await F.plain(2, 'Form');
    d.getForm().createTextField('name').addToPage(d.getPage(0), { x: 50, y: 50, width: 200, height: 24 });
    const ctx = d.context;
    const note = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [10, 10, 30, 30], Contents: PDFString.of('Note') }));
    const reply = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [10, 40, 30, 60], IRT: note, P: d.getPage(1).ref }));
    d.getPage(1).node.set(PDFName.of('Annots'), ctx.obj([note, reply]));
    const other = await F.save(await F.plain(1, 'Other'));
    const r = await inspect(await api.merge([{ name: 'f.pdf', bytes: await F.save(d) }, { name: 'o.pdf', bytes: other }]));
    expect(r.pageObjects).toBe(3); // no stray copy of a page the reply pointed at
    const widget = r.doc.getPage(0).node.Annots()!.lookup(0, PDFDict);
    expect(widget.get(PDFName.of('Subtype'))).toBe(PDFName.of('Widget')); // not flattened
    const back = r.doc.getPage(1).node.Annots()!.lookup(1, PDFDict);
    expect(back.get(PDFName.of('IRT'))?.toString()).toBe(r.doc.getPage(1).node.Annots()!.get(0).toString());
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

describe('what a kept page draws stays, however the page names it', () => {
  it('a name spelled another way than in the resources, and a form that has no resources of its own', async () => {
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    const xobject = (data: string | Uint8Array, more: object) => ctx.register(ctx.stream(data, { Type: 'XObject', ...more }));
    const image = () => xobject(Uint8Array.of(9, 9, 9), { Subtype: 'Image', Width: 1, Height: 1, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 });
    const form = (content: string) => xobject(content, { Subtype: 'Form', BBox: [0, 0, 9, 9] });
    const XObject = { 'A b': image(), '\xC3\x96': image(), Outer: form('/Inner Do'), Inner: form('/Deep Do'), Deep: image(), Unused: image() };
    const page = doc.addPage([300, 300]);
    page.node.set(PDFName.of('Resources'), ctx.obj({ XObject }));
    page.node.set(PDFName.of('Contents'), ctx.register(ctx.stream(Uint8Array.from('/#41#20b Do /\xC3\x96 Do /Outer Do', (c) => c.charCodeAt(0)))));
    doc.addPage([300, 300]);
    const r = await inspect((await api.splitPdf(await F.save(doc), [[0]], 'names')).bytes);
    const kept = r.doc.getPage(0).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict).keys().map((k) => k.decodeText());
    expect(kept.sort()).toEqual(['A b', 'Deep', 'Inner', 'Outer', '\xC3\x96']);
    expect(r.images).toBe(3);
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
