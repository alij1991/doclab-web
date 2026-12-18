// Stage 3: Crop. The margins typed or drawn are taken off the page AS SHOWN,
// so a turned or already-cropped page loses the same edges the visitor saw;
// only the chosen pages change; "show the whole page" brings everything back;
// and a crop that would leave almost nothing is refused with the page number.
import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { api } from './pdfOps';
import * as F from '../test/pdfFixtures';

/** How pdf.js shows each page: its size, and where the word "TL" (drawn at the shown top-left) lands. */
async function shown(bytes: Uint8Array) {
  const pdf = await getDocument({ data: bytes.slice(), useWorkerFetch: false, verbosity: 0 }).promise;
  const out: { width: number; height: number; tl: [number, number] | null }[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const p = await pdf.getPage(n);
    const vp = p.getViewport({ scale: 1 });
    const items = (await p.getTextContent()).items as { str: string; transform: number[] }[];
    const tl = items.find((i) => i.str === 'TL');
    const at = tl ? (vp.convertToViewportPoint(tl.transform[4]!, tl.transform[5]!) as [number, number]) : null;
    out.push({ width: Math.round(vp.width), height: Math.round(vp.height), tl: at ? [Math.round(at[0]), Math.round(at[1])] : null });
  }
  return out;
}

/** Pages with "TL" written 100 pt right of and 100 pt below the top-left corner as shown. */
async function marked(setup: (doc: PDFDocument) => void): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 3; i++) doc.addPage([612, 792]);
  setup(doc);
  for (const p of doc.getPages()) {
    const rot = p.getRotation().angle;
    const c = p.getCropBox();
    // The shown top-left corner in user space, and a point 100 pt in from it along the shown axes.
    const at: Record<number, [number, number]> = {
      0: [c.x + 100, c.y + c.height - 100],
      90: [c.x + 100, c.y + 100],
      180: [c.x + c.width - 100, c.y + 100],
      270: [c.x + c.width - 100, c.y + c.height - 100],
    };
    const [x, y] = at[rot]!;
    p.drawText('TL', { x, y, size: 10, font, rotate: degrees(rot) });
  }
  return F.save(doc);
}

const trim = { top: 72, right: 36, bottom: 18, left: 54 };

describe('cropPages', () => {
  it('takes the margins off the page as shown, on upright, turned and cropped pages', async () => {
    const input = await marked((doc) => {
      doc.getPage(1).setRotation(degrees(90));
      doc.getPage(2).setCropBox(50, 60, 500, 700);
    });
    const before = await shown(new Uint8Array(input));
    const out = await api.cropPages(input, { pages: [0, 1, 2], trim });
    const after = await shown(out);
    for (let i = 0; i < 3; i++) {
      expect(after[i]!.width).toBe(before[i]!.width - trim.left - trim.right);
      expect(after[i]!.height).toBe(before[i]!.height - trim.top - trim.bottom);
      // Content moves up and left by exactly the trimmed top and left margins.
      expect(after[i]!.tl![0]).toBeCloseTo(before[i]!.tl![0] - trim.left, 0);
      expect(after[i]!.tl![1]).toBeCloseTo(before[i]!.tl![1] - trim.top, 0);
    }
  });

  it('changes only the pages asked for', async () => {
    const input = await marked(() => {});
    const after = await shown(await api.cropPages(input, { pages: [1], trim }));
    expect(after.map((p) => [p.width, p.height])).toEqual([[612, 792], [522, 702], [612, 792]]);
  });

  it('shows the whole page again', async () => {
    const input = await marked((doc) => doc.getPage(0).setCropBox(100, 100, 300, 300));
    const after = await shown(await api.cropPages(input, { pages: [0] }));
    expect([after[0]!.width, after[0]!.height]).toEqual([612, 792]);
  });

  it('refuses a crop that would leave almost nothing, naming the page', async () => {
    const input = await marked((doc) => doc.getPage(2).setCropBox(0, 0, 200, 200));
    // 200 pt wide: trimming 95 + 95 leaves 10 pt, under the 18 pt minimum. The Letter pages would be fine.
    await expect(api.cropPages(input, { pages: [0, 1, 2], trim: { top: 20, right: 95, bottom: 20, left: 95 } })).rejects.toThrow(/Page 3/);
    await expect(api.cropPages(input, { pages: [0], trim: { ...trim, top: -5 } })).rejects.toThrow(/zero or more/);
  });

  it('keeps a form and its fields', async () => {
    const input = await F.save(await F.fullForm());
    const out = await api.cropPages(input, { pages: [0], trim });
    const info = await api.formInfo(F.ab(out));
    expect(info.fields.length).toBe((await api.formInfo(input.slice(0))).fields.length);
  });
});
