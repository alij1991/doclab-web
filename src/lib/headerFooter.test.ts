// Stage 3: headers, footers and Bates numbers. Text must land at the chosen
// spot of the page as shown (also on rotated pages), tokens must be filled per
// page, and Bates numbers must count up with their padding.
import { describe, expect, it } from 'vitest';
import { PDFDocument, degrees } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { api, batesNumber, fillTokens } from './pdfOps';
import * as F from '../test/pdfFixtures';

/** Text items of a page as pdf.js sees them, with their position in the page as shown (top-left origin). */
async function shownItems(bytes: Uint8Array, page: number) {
  const pdf = await getDocument({ data: bytes.slice(), useWorkerFetch: false, verbosity: 0 }).promise;
  const p = await pdf.getPage(page);
  const vp = p.getViewport({ scale: 1 });
  const items = (await p.getTextContent()).items as { str: string; transform: number[] }[];
  return { width: vp.width, height: vp.height, items: items.filter((t) => t.str.trim()).map((t) => {
    const [x, y] = vp.convertToViewportPoint(t.transform[4]!, t.transform[5]!);
    return { str: t.str, x: x!, y: y! };
  }) };
}

describe('tokens and Bates numbers', () => {
  it('fills {page}, {pages} and {date}', () => {
    expect(fillTokens('Page {page} of {pages} · {date} · {other}', 3, 12, '17 Dec 2026')).toBe('Page 3 of 12 · 17 Dec 2026 · {other}');
  });
  it('pads Bates numbers and adds prefix and suffix', () => {
    const b = { prefix: 'SMITH', start: 98, digits: 6, suffix: '-C', spot: 'bottom-right' as const };
    expect(batesNumber(b, 0)).toBe('SMITH000098-C');
    expect(batesNumber(b, 3)).toBe('SMITH000101-C');
    expect(batesNumber({ ...b, digits: 2, start: 123 }, 0)).toBe('SMITH123-C'); // never cut
  });
});

describe('addHeaderFooter', () => {
  it('stamps header, footer and Bates on every page at their spots', async () => {
    const out = await api.addHeaderFooter(await F.save(await F.plain(3)), {
      spots: { 'top-center': 'Confidential', 'bottom-left': 'Page {page} of {pages}' },
      start: 1, size: 10, date: '2026-12-17',
      bates: { prefix: 'ABC', start: 1, digits: 6, suffix: '', spot: 'bottom-right' },
    });
    for (const n of [1, 2, 3]) {
      const { width, height, items } = await shownItems(out, n);
      const head = items.find((t) => t.str === 'Confidential')!;
      const foot = items.find((t) => t.str === `Page ${n} of 3`)!;
      const bates = items.find((t) => t.str === `ABC00000${n}`)!;
      expect(head.y).toBeLessThan(60);
      expect(Math.abs(head.x - width / 2)).toBeLessThan(60);
      expect(foot.y).toBeGreaterThan(height - 40);
      expect(foot.x).toBeLessThan(40);
      expect(bates.y).toBeGreaterThan(height - 40);
      expect(bates.x).toBeGreaterThan(width - 120);
    }
  });

  it('keeps the footer at the bottom of a rotated page as shown', async () => {
    const doc = await F.plain(1);
    doc.getPage(0).setRotation(degrees(90));
    const out = await api.addHeaderFooter(await F.save(doc), { spots: { 'bottom-center': 'Footer here' }, start: 1, size: 10, date: '' });
    const { height, items } = await shownItems(out, 1);
    const foot = items.find((t) => t.str === 'Footer here')!;
    expect(foot.y).toBeGreaterThan(height - 40);
  });

  it('keeps the form fields of the file it stamps', async () => {
    const out = await api.addHeaderFooter(await F.save(await F.withForm()), { spots: { 'top-right': 'Draft' }, start: 1, size: 10, date: '' });
    expect((await PDFDocument.load(out)).getForm().getFields().length).toBe(1);
  });

  it('refuses two lines in one spot, nothing to stamp, and text no font here can write', async () => {
    const bytes = await F.save(await F.plain(1));
    const bates = { prefix: '', start: 1, digits: 6, suffix: '', spot: 'bottom-right' as const };
    await expect(api.addHeaderFooter(bytes.slice(0), { spots: { 'bottom-right': 'x' }, start: 1, size: 10, date: '', bates })).rejects.toThrow(/same place/);
    await expect(api.addHeaderFooter(bytes.slice(0), { spots: { 'top-left': '  ' }, start: 1, size: 10, date: '' })).rejects.toThrow(/header or footer/);
    await expect(api.addHeaderFooter(bytes.slice(0), { spots: { 'top-left': 'مرحبا' }, start: 1, size: 10, date: '' })).rejects.toThrow(/can't write/);
  });

  it('writes Greek, Cyrillic and Japanese headers in a font that has them, and numbers every page', async () => {
    const out = await api.addHeaderFooter(await F.save(await F.plain(2)), {
      spots: { 'top-left': 'Εμπιστευτικό', 'top-right': 'Страница {page}', 'bottom-center': '社外秘 {page}/{pages}' },
      start: 1, size: 10, date: '',
    });
    const second = (await shownItems(out, 2)).items.map((t) => t.str).join(' | ');
    expect(second).toContain('Εμπιστευτικό');
    expect(second).toContain('Страница 2');
    expect(second).toContain('社外秘 2/2');
  });

  it('shrinks a line that is wider than the page so it fits', async () => {
    const long = 'A very long confidential notice that keeps going far past the edges of the page it sits on';
    const out = await api.addHeaderFooter(await F.save(await F.plain(1)), { spots: { 'top-center': long }, start: 1, size: 14, date: '' });
    const { width, items } = await shownItems(out, 1);
    const head = items.find((t) => t.str === long)!;
    expect(head.x).toBeGreaterThan(20);
    expect(head.x).toBeLessThan(width / 2);
  });
});
