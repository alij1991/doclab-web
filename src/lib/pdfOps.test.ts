import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString, degrees } from '@cantoo/pdf-lib';
import { unzipSync } from 'fflate';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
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

/** The page's text as pdf.js reads it back. */
async function textOn(bytes: Uint8Array, page = 1): Promise<string> {
  const pdf = await getDocument({ data: bytes.slice(), useWorkerFetch: false, verbosity: 0 }).promise;
  const items = (await (await pdf.getPage(page)).getTextContent()).items as { str: string }[];
  return items.map((t) => t.str).join(' ');
}
/** The names of the fonts a file holds (pdf-lib stores them inside compressed object streams). */
async function fontNames(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes);
  const out: string[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    const base = obj instanceof PDFDict ? obj.get(PDFName.of('BaseFont')) : undefined;
    if (base instanceof PDFName) out.push(base.asString().slice(1));
  }
  return out;
}

describe('text in any script DocLab has a font for is written as typed, never as "?"', () => {
  it('a Cyrillic watermark, in Noto Sans Bold', async () => {
    const out = await api.addWatermark(await F.save(await F.plain(1)), { text: 'ЧЕРНОВИК', size: 0, opacity: 0.2 });
    expect(await textOn(out)).toContain('ЧЕРНОВИК');
    expect((await fontNames(out)).some((n) => n.startsWith('NotoSans-Bold'))).toBe(true);
  });
  it('typed Cyrillic and Chinese text, drawn in or kept as comments', async () => {
    const annots = [[
      { kind: 'text' as const, x: 40, y: 700, text: 'Привет мир', size: 12, rgb: [0, 0, 0] as [number, number, number] },
      { kind: 'text' as const, x: 40, y: 650, text: '你好，世界', size: 12, rgb: [0, 0, 0] as [number, number, number] },
    ]];
    const drawn = await api.drawAnnotations(await F.save(await F.plain(1)), annots);
    expect(await textOn(drawn)).toContain('Привет мир');
    expect(await textOn(drawn)).toContain('你好，世界');
    // Kept as comments, they come back as the same text when the file is opened again.
    const kept = await api.drawAnnotations(await F.save(await F.plain(1)), annots, true);
    const back = await api.takeComments(kept.buffer.slice(kept.byteOffset, kept.byteOffset + kept.byteLength) as ArrayBuffer);
    expect(back.perPage[0]!.map((a) => (a.kind === 'text' ? a.text : ''))).toEqual(['Привет мир', '你好，世界']);
  });
  it('keeps a comment in place when it is reopened, on pages turned any way', async () => {
    for (const turn of [0, 90, 180, 270]) for (const text of ['Hello', 'Привет, мир', '你好，世界']) {
      const doc = await F.plain(1);
      doc.getPage(0).setRotation(degrees(turn));
      const kept = await api.drawAnnotations(await F.save(doc), [[{ kind: 'text', x: 300, y: 400, text, size: 16, rgb: [0, 0, 0] }]], true);
      const [a] = (await api.takeComments(kept.slice().buffer as ArrayBuffer)).perPage[0]!;
      expect(a).toMatchObject({ kind: 'text', text });
      if (a?.kind === 'text') { expect(a.x, `${turn} ${text}`).toBeCloseTo(300, 1); expect(a.y, `${turn} ${text}`).toBeCloseTo(400, 1); }
    }
  }, 30_000);
  it('gives a comment a box tall enough for stacked accents', async () => {
    const kept = await PDFDocument.load(await api.drawAnnotations(await F.save(await F.plain(1)), [[{ kind: 'text', x: 40, y: 400, text: 'TIẾNG VIỆT', size: 16, rgb: [0, 0, 0] }]], true));
    const free = kept.context.enumerateIndirectObjects().map(([, o]) => o).find((o): o is PDFDict => o instanceof PDFDict && o.get(PDFName.of('Subtype')) === PDFName.of('FreeText'))!;
    expect(free.lookup(PDFName.of('Rect'), PDFArray).asRectangle().height).toBeGreaterThan(16 * (0.977 + 0.18)); // Ế above, the dot of Ệ below
  });
  it('Latin text with accents and smart quotes stays in Helvetica, with nothing embedded', async () => {
    const out = await api.addWatermark(await F.save(await F.plain(1)), { text: 'Brouillon – “privé”', size: 0, opacity: 0.2 });
    expect((await fontNames(out)).filter((n) => n.includes('Noto'))).toEqual([]);
    expect(await textOn(out)).toContain('Brouillon');
  });
  it('refuses text no font here has, saying which characters', async () => {
    await expect(api.addWatermark(await F.save(await F.plain(1)), { text: 'مسودة', size: 0, opacity: 0.2 })).rejects.toThrow(/can't write these characters/);
    await expect(
      api.drawAnnotations(await F.save(await F.plain(1)), [[{ kind: 'text', x: 10, y: 10, text: 'ok 😀', size: 12, rgb: [0, 0, 0] }]]),
    ).rejects.toThrow(/can't write this character into a PDF yet: 😀/);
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
