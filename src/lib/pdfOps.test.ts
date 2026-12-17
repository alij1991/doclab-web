import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib';
import { unzipSync } from 'fflate';
import { api } from './pdfOps';
import * as F from '../test/pdfFixtures';

async function titled(): Promise<ArrayBuffer> {
  const doc = await F.withMetadata(); // title "Quarterly report", author "A. Writer"
  doc.catalog.set(PDFName.of('Lang'), PDFString.of('en-GB'));
  return F.save(doc);
}
// updateMetadata: false, or pdf-lib overwrites the Producer while reading it back.
const open = (u: Uint8Array) => PDFDocument.load(u, { updateMetadata: false });

describe('rebuilt outputs keep the document properties', () => {
  it('merge keeps the first file’s title and author', async () => {
    const out = await open(await api.merge([{ name: 'a.pdf', bytes: await titled() }, { name: 'b.pdf', bytes: await F.save(await F.plain(2)) }]));
    expect(out.getPageCount()).toBe(3);
    expect(out.getTitle()).toBe('Quarterly report');
    expect(out.getAuthor()).toBe('A. Writer');
    expect(out.getProducer()).toContain('DocLab');
  });

  it('every split part keeps the title', async () => {
    const res = await api.splitPdf(await titled(), [[0]], 'report');
    expect(res.kind).toBe('pdf');
    expect((await open(res.bytes)).getTitle()).toBe('Quarterly report');
  });

  it('a zipped split keeps the title in each part', async () => {
    const twoPages = await F.withMetadata();
    twoPages.addPage();
    const res = await api.splitPdf(await F.save(twoPages), [[0], [1]], 'report');
    expect(res.kind).toBe('zip');
    const parts = Object.values(unzipSync(res.bytes));
    expect(parts).toHaveLength(2);
    for (const p of parts) expect((await open(p)).getTitle()).toBe('Quarterly report');
  });

  it('the editor’s compose keeps title and language', async () => {
    const out = await open(await api.compose([{ id: 's', bytes: await titled() }], [{ sourceId: 's', index: 0, rotate: 90 }]));
    expect(out.getTitle()).toBe('Quarterly report');
    expect(String(out.catalog.lookup(PDFName.of('Lang')))).toContain('en-GB');
    expect(out.getPage(0).getRotation().angle).toBe(90);
  });
});

describe('text that WinAnsi cannot encode is refused, never written as "?"', () => {
  it('watermark', async () => {
    await expect(api.addWatermark(await F.save(await F.plain(1)), { text: 'ЧЕРНОВИК', size: 0, opacity: 0.2 })).rejects.toThrow(
      /can't write these characters/,
    );
  });
  it('typed annotation text', async () => {
    await expect(
      api.drawAnnotations(await F.save(await F.plain(1)), [[{ kind: 'text', x: 10, y: 10, text: 'Привет мир', size: 12, rgb: [0, 0, 0] }]]),
    ).rejects.toThrow(/can't write these characters/);
  });
  it('Latin text with accents and smart quotes still works', async () => {
    const out = await api.addWatermark(await F.save(await F.plain(1)), { text: 'Brouillon – “privé”', size: 0, opacity: 0.2 });
    expect(out.byteLength).toBeGreaterThan(0);
  });
});

describe('Merge parses each file once', () => {
  it('merge() uses the document analyze() kept, and forget() releases it', async () => {
    const one = await F.save(await F.plain(2, 'Kept'));
    const info = await api.analyze(one, 'file-1');
    expect(info.pages).toBe(2);
    // Empty bytes: only the kept, already-parsed document can make this work.
    const merged = await PDFDocument.load(await api.merge([{ name: 'a.pdf', bytes: new ArrayBuffer(0), key: 'file-1' }]));
    expect(merged.getPageCount()).toBe(2);
    api.forget('file-1');
    await expect(api.merge([{ name: 'a.pdf', bytes: new ArrayBuffer(0), key: 'file-1' }])).rejects.toThrow();
  });
});
