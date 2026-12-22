// Row 12 of the audit plan: stamps go where the page, as SHOWN, says they
// should. Each output is read back with pdf.js (what the editor renders) and
// every text item is mapped to the shown page: it must read left-to-right
// (angle 0, or the watermark's diagonal), sit inside the visible box, and be
// in the requested place.
import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, StandardFonts, decodePDFRawStream, degrees } from '@cantoo/pdf-lib';
import { Util, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { api } from './pdfOps';
import { TextFonts } from './embedFonts';
import { headerFooterLines, numberLines, watermarkLines } from './stampLayout';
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

/** The page's content streams, decoded, as text. */
async function contentText(bytes: Uint8Array, index: number): Promise<string> {
  const doc = await PDFDocument.load(bytes);
  const content = doc.getPage(index).node.Contents();
  const streams = content instanceof PDFArray ? content.asArray().map((r) => doc.context.lookup(r)) : [content];
  return streams
    .filter((s): s is PDFRawStream => s instanceof PDFRawStream)
    .map((s) => new TextDecoder().decode(decodePDFRawStream(s).decode()))
    .join('\n');
}

describe('page numbers: which pages, and the style', () => {
  it('numbers only the chosen pages, counting up from the first number', async () => {
    const six = await save(await plain(6, 'Body'));
    const out = await api.addPageNumbers(six, { position: 'bottom-center', start: 1, size: 11, format: 'pageOf', pages: [1, 2, 4] });
    const numbers = async (p: number) => (await shownText(out, p)).map((t) => t.str).filter((s) => s.startsWith('Page'));
    expect(await numbers(1)).toEqual([]);
    expect(await numbers(2)).toEqual(['Page 1 of 3']);
    expect(await numbers(3)).toEqual(['Page 2 of 3']);
    expect(await numbers(4)).toEqual([]);
    expect(await numbers(5)).toEqual(['Page 3 of 3']);
  });

  it('writes "Page n" and keeps "n / N" counting from the start', async () => {
    const three = await save(await plain(3, 'Body'));
    const page = await api.addPageNumbers(three, { position: 'top-left', start: 2, size: 11, format: 'page' });
    expect((await shownText(page, 3)).map((t) => t.str)).toContain('Page 4');
    const slash = await api.addPageNumbers(three, { position: 'top-left', start: 2, size: 11, format: 'withTotal', pages: [1, 2] });
    expect((await shownText(slash, 3)).map((t) => t.str)).toContain('3 / 3');
  });
});

describe('watermark options', () => {
  it('repeats level copies over the page, in the chosen colour, on the chosen pages only', async () => {
    const out = await api.addWatermark(await save(await plain(3, 'Body')), {
      text: 'COPY', size: 0, opacity: 0.2, direction: 'level', tiled: true, color: 'red', pages: [0, 2],
    });
    const copies = (await shownText(out, 1)).filter((t) => t.str === 'COPY');
    expect(copies.length).toBeGreaterThan(6);
    for (const c of copies) expect(near(c.angle, 0, 0.5)).toBe(true);
    expect((await shownText(out, 2)).filter((t) => t.str === 'COPY')).toHaveLength(0);
    expect((await shownText(out, 3)).filter((t) => t.str === 'COPY').length).toBe(copies.length);
    expect(await contentText(out, 0)).toMatch(/0\.78 0\.13 0\.13 rg/);
    // One see-through setting for all the copies on a page, not one each.
    const doc = await PDFDocument.load(out);
    const gs = doc.getPage(0).node.Resources()!.lookup(PDFName.of('ExtGState'), PDFDict);
    expect(gs.keys()).toHaveLength(1);
  });

  it('runs along the falling diagonal when asked', async () => {
    const out = await api.addWatermark(await awkwardPages(), { text: 'VOID', size: 0, opacity: 0.2, direction: 'falling' });
    for (const p of [1, 2]) {
      const wm = (await shownText(out, p)).find((t) => t.str === 'VOID')!;
      const want = (Math.atan2(wm.H, wm.W) * 180) / Math.PI; // falling: screen angle is positive
      expect(near(wm.angle, want, 0.5), `page ${p} angle ${wm.angle} vs ${want}`).toBe(true);
    }
  });
});

describe('the preview places text exactly where the saved file has it', () => {
  // The editor previews with stampLayout and the browser's Helvetica metrics
  // (or the Noto font a script needs); here the same layout, measured with the PDF font, is compared with what
  // pdf.js reads back from the saved file, on rotated and cropped pages.
  it('page numbers, headers and watermarks', async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const bold = await (await PDFDocument.create()).embedFont(StandardFonts.HelveticaBold);
    const measure = (f: typeof font) => (t: string, s: number) => f.widthOfTextAtSize(t, s);
    const src = await awkwardPages();
    const nums = await api.addPageNumbers(src, { position: 'top-right', start: 1, size: 13, format: 'withTotal' });
    const marks = await api.addWatermark(src, { text: 'SAMPLE', size: 0, opacity: 0.3, tiled: true });
    const heads = await api.addHeaderFooter(src, { spots: { 'bottom-left': 'Report {page}' }, start: 1, size: 10, date: '' });
    for (let p = 1; p <= 5; p++) {
      const read = await shownText(nums, p);
      const [want] = numberLines({ position: 'top-right', start: 1, size: 13, format: 'withTotal' }, p - 1, 5, read[0]!.W, read[0]!.H, measure(font));
      const got = read.find((t) => t.str === want!.text)!;
      expect(near(got.x, want!.x, 0.5) && near(got.y, want!.y, 0.5), `numbers page ${p}`).toBe(true);

      const head = (await shownText(heads, p)).find((t) => t.str === `Report ${p}`)!;
      const [line] = headerFooterLines({ spots: { 'bottom-left': 'Report {page}' }, start: 1, size: 10, date: '' }, p - 1, 5, head.W, head.H, measure(font));
      expect(near(head.x, line!.x, 0.5) && near(head.y, line!.y, 0.5), `header page ${p}`).toBe(true);
    }
    // Watermark copies on a rotated, cropped page. pdf.js leaves out what lies
    // beyond the page's edges, so only the copies wholly on the page are
    // compared: each one saved is one the layout placed, and the other way round.
    const saved = (await shownText(marks, 2)).filter((t) => t.str === 'SAMPLE');
    const { W, H } = saved[0]!;
    const placed = watermarkLines({ text: 'SAMPLE', size: 0, opacity: 0.3, tiled: true }, 1, W, H, measure(bold));
    const onPage = placed.filter((l) => {
      const t = (l.angle * Math.PI) / 180;
      const tw = bold.widthOfTextAtSize(l.text, l.size);
      const ends = [[l.x, l.y], [l.x + Math.cos(t) * tw, l.y - Math.sin(t) * tw]];
      const tops = ends.map(([x, y]) => [x! - Math.sin(t) * l.size * 0.75, y! - Math.cos(t) * l.size * 0.75]);
      return [...ends, ...tops].every(([x, y]) => x! > 2 && x! < W - 2 && y! > 2 && y! < H - 2);
    });
    expect(onPage.length).toBeGreaterThan(4);
    for (const s of saved) expect(placed.some((l) => near(l.x, s.x, 0.5) && near(l.y, s.y, 0.5)), `saved copy at ${s.x},${s.y}`).toBe(true);
    for (const l of onPage) expect(saved.some((s) => near(l.x, s.x, 0.5) && near(l.y, s.y, 0.5)), `placed copy at ${l.x},${l.y}`).toBe(true);
  });

  // The editor measures text in other scripts in the Noto font the file gets (previewFonts.ts).
  it('a Greek header and a Cyrillic watermark, measured in Noto Sans', async () => {
    const fonts = new TextFonts(await PDFDocument.create(), []);
    await fonts.prepare(['Σελίδα 1', 'ЧЕРНОВИК']);
    await fonts.prepare(['ЧЕРНОВИК'], true);
    const src = await awkwardPages();
    const heads = await api.addHeaderFooter(src, { spots: { 'top-center': 'Σελίδα {page}' }, start: 1, size: 12, date: '' });
    for (let p = 1; p <= 5; p++) {
      const head = (await shownText(heads, p)).find((t) => t.str === `Σελίδα ${p}`)!;
      const [line] = headerFooterLines({ spots: { 'top-center': 'Σελίδα {page}' }, start: 1, size: 12, date: '' }, p - 1, 5, head.W, head.H, (t, s) => fonts.width(t, s));
      expect(near(head.x, line!.x, 0.5) && near(head.y, line!.y, 0.5), `header page ${p}`).toBe(true);
    }
    const marks = await api.addWatermark(src, { text: 'ЧЕРНОВИК', size: 0, opacity: 0.3 });
    for (let p = 1; p <= 5; p++) {
      const [saved] = (await shownText(marks, p)).filter((t) => t.str === 'ЧЕРНОВИК');
      const [placed] = watermarkLines({ text: 'ЧЕРНОВИК', size: 0, opacity: 0.3 }, p - 1, saved!.W, saved!.H, (t, s) => fonts.width(t, s, true));
      expect(near(saved!.x, placed!.x, 0.5) && near(saved!.y, placed!.y, 0.5), `watermark page ${p}`).toBe(true);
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
