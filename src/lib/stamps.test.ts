// Row 12 of the audit plan: stamps go where the page, as SHOWN, says they
// should. Each output is read back with pdf.js (what the editor renders) and
// every text item is mapped to the shown page: it must read left-to-right
// (angle 0, or the watermark's diagonal), sit inside the visible box, and be
// in the requested place.
import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream, degrees } from '@cantoo/pdf-lib';
import { Util, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { api } from './pdfOps';
import { ab, plain, save } from '../test/pdfFixtures';

/** Pages: plain, rotated 90 + cropped, cropped only, rotated 270, rotated 180. */
async function awkwardPages(): Promise<ArrayBuffer> {
  const doc = await plain(5, 'Body');
  const set = (i: number, rot: number, crop?: [number, number, number, number]) => {
    const p = doc.getPage(i);
    if (rot) p.setRotation(degrees(rot));
    if (crop) p.setCropBox(...crop);
  };
  set(1, 90, [36, 54, 540, 692]);
  set(2, 0, [100, 150, 400, 500]);
  set(3, 270);
  set(4, 180, [20, 20, 500, 700]);
  return save(doc);
}

interface Shown { str: string; x: number; y: number; angle: number; width: number; W: number; H: number }
async function shownText(bytes: Uint8Array, pageNo: number): Promise<Shown[]> {
  const pdf = await getDocument({ data: bytes.slice(), useWorkerFetch: false, verbosity: 0 }).promise;
  const page = await pdf.getPage(pageNo);
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  return tc.items
    .filter((it): it is Extract<typeof it, { str: string }> => 'str' in it && it.str.trim() !== '')
    .map((it) => {
      const m = Util.transform(vp.transform, it.transform);
      return { str: it.str, x: m[4], y: m[5], angle: (Math.atan2(m[1], m[0]) * 180) / Math.PI, width: it.width, W: vp.width, H: vp.height };
    });
}
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

describe('page numbers follow rotation and crop box', () => {
  it('bottom centre: upright, inside the visible area, centred, on every page', async () => {
    const out = await api.addPageNumbers(await awkwardPages(), { position: 'bottom-center', start: 1, size: 11, format: 'plain' });
    for (let p = 1; p <= 5; p++) {
      const num = (await shownText(out, p)).find((t) => t.str === String(p))!;
      expect(num, `page ${p}`).toBeDefined();
      expect(near(num.angle, 0, 0.5), `page ${p} angle ${num.angle}`).toBe(true);
      expect(num.x).toBeGreaterThan(0);
      expect(num.x + num.width).toBeLessThan(num.W);
      expect(near(num.x + num.width / 2, num.W / 2, 1), `page ${p} centred`).toBe(true);
      expect(near(num.y, num.H - 28, 1), `page ${p} baseline 28pt above the bottom`).toBe(true);
    }
  });

  it('top right on a rotated, cropped page', async () => {
    const out = await api.addPageNumbers(await awkwardPages(), { position: 'top-right', start: 1, size: 11, format: 'plain' });
    const num = (await shownText(out, 2)).find((t) => t.str === '2')!;
    expect(near(num.angle, 0, 0.5)).toBe(true);
    expect(near(num.x + num.width, num.W - 28, 1)).toBe(true);
    expect(near(num.y, 28 + 11, 1)).toBe(true);
  });

  it('honours a start of 0 and shows the LAST number as the total', async () => {
    const ten = await save(await plain(10));
    const fromFive = await api.addPageNumbers(ten, { position: 'bottom-center', start: 5, size: 11, format: 'withTotal' });
    expect((await shownText(fromFive, 1)).map((t) => t.str)).toContain('5 / 14');
    expect((await shownText(fromFive, 10)).map((t) => t.str)).toContain('14 / 14');
    const fromZero = await api.addPageNumbers(ten, { position: 'bottom-center', start: 0, size: 11, format: 'plain' });
    expect((await shownText(fromZero, 1)).map((t) => t.str)).toContain('0');
  });
});

describe('watermark is centred on the visible area, along its diagonal', () => {
  it('on plain, rotated and cropped pages', async () => {
    const out = await api.addWatermark(await awkwardPages(), { text: 'CONFIDENTIAL', size: 0, opacity: 0.2 });
    for (let p = 1; p <= 5; p++) {
      const wm = (await shownText(out, p)).find((t) => t.str === 'CONFIDENTIAL')!;
      expect(wm, `page ${p}`).toBeDefined();
      // Rising diagonal of the shown page (screen y grows downward, so negative).
      const want = -(Math.atan2(wm.H, wm.W) * 180) / Math.PI;
      expect(near(wm.angle, want, 0.5), `page ${p} angle ${wm.angle} vs ${want}`).toBe(true);
      // Midpoint of the baseline lies within a fraction of the size of the centre.
      const t = (wm.angle * Math.PI) / 180;
      const midX = wm.x + Math.cos(t) * (wm.width / 2);
      const midY = wm.y + Math.sin(t) * (wm.width / 2);
      const size = Math.hypot(wm.W, wm.H) * 0.8 / 12; // generous bound on the font size used
      expect(Math.hypot(midX - wm.W / 2, midY - wm.H / 2), `page ${p} off-centre`).toBeLessThan(size);
      // And the whole baseline stays inside the visible area.
      for (const k of [0, 1]) {
        const px = wm.x + Math.cos(t) * wm.width * k;
        const py = wm.y + Math.sin(t) * wm.width * k;
        expect(px >= 0 && px <= wm.W && py >= 0 && py <= wm.H, `page ${p} inside`).toBe(true);
      }
    }
  });
});

describe('typed text and signatures are drawn upright on rotated pages', () => {
  it('typed text reads left-to-right on a /Rotate 90 page', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    page.setRotation(degrees(90));
    const bytes = ab(await doc.save());
    const out = await api.drawAnnotations(bytes, [[{ kind: 'text', x: 300, y: 300, text: 'Approved', size: 14, rgb: [0, 0, 0] }]]);
    const t = (await shownText(out, 1)).find((x) => x.str === 'Approved')!;
    expect(near(t.angle, 0, 0.5)).toBe(true);
  });

  it('a signature image on a rotated page is placed with an upright matrix', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    page.setRotation(degrees(90));
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    const out = await api.drawAnnotations(ab(await doc.save()), [[{ kind: 'image', x: 100, y: 200, w: 40, h: 120, data: png, key: 'k' }]]);
    const reread = await PDFDocument.load(out);
    const content = reread.getPage(0).node.Contents();
    expect(content).toBeDefined();
    // pdf-lib writes "0 120 -40 0 140 200 cm": image right = user +y, image up = user −x.
    const streams = content instanceof PDFArray ? content.asArray().map((r) => reread.context.lookup(r)) : [content];
    const text = streams
      .filter((s): s is PDFRawStream => s instanceof PDFRawStream)
      .map((s) => new TextDecoder().decode(decodePDFRawStream(s).decode()))
      .join('\n');
    expect(text).toMatch(/0 120 -40 0 140 200 cm/);
  });
});
