import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { getDocument, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  displayRectToUser,
  displaySize,
  normRotation,
  toDisplay,
  toUser,
  uprightImageMatrix,
  visibleBox,
  type Box,
  type Rotation,
} from './pageGeometry';

const ROTS: Rotation[] = [0, 90, 180, 270];
const BOX: Box = [36, 54, 576, 746]; // a crop box that does not start at the origin

describe('pageGeometry agrees with pdf.js (what the editor shows)', () => {
  // A real page with a crop box that does not start at the origin.
  let page: PDFPageProxy;
  beforeAll(async () => {
    const doc = await PDFDocument.create();
    const p = doc.addPage([612, 792]);
    p.setCropBox(BOX[0], BOX[1], BOX[2] - BOX[0], BOX[3] - BOX[1]);
    const pdf = await getDocument({ data: await doc.save(), useWorkerFetch: false, verbosity: 0 }).promise;
    page = await pdf.getPage(1);
  });
  it('reads the same visible box', () => {
    expect(page.view).toEqual(BOX);
  });
  for (const rot of ROTS) {
    it(`maps points like pdf.js viewports at rotation ${rot}`, () => {
      const vp = page.getViewport({ scale: 1, rotation: rot });
      for (const [x, y] of [[36, 54], [576, 746], [100, 700], [300, 60]] as const) {
        const [dx, dy] = toDisplay(BOX, rot, x, y);
        const [ex, ey] = vp.convertToViewportPoint(x, y);
        expect(dx).toBeCloseTo(ex, 6);
        expect(dy).toBeCloseTo(ey, 6);
        const [ux, uy] = toUser(BOX, rot, dx, dy);
        expect(ux).toBeCloseTo(x, 6);
        expect(uy).toBeCloseTo(y, 6);
      }
      expect(displaySize(BOX, rot).width).toBeCloseTo(vp.width, 6);
      expect(displaySize(BOX, rot).height).toBeCloseTo(vp.height, 6);
    });
  }
});

describe('helpers', () => {
  it('normalises rotations', () => {
    expect(normRotation(-90)).toBe(270);
    expect(normRotation(450)).toBe(90);
    expect(normRotation(360)).toBe(0);
  });
  it('clips the crop box to the media box', () => {
    expect(visibleBox([0, 0, 612, 792], [50, 50, 700, 700])).toEqual([50, 50, 612, 700]);
    expect(visibleBox([0, 0, 612, 792], null)).toEqual([0, 0, 612, 792]);
    expect(visibleBox([0, 0, 612, 792], [700, 800, 900, 900])).toEqual([0, 0, 612, 792]); // no overlap
  });
  for (const rot of ROTS) {
    it(`an upright image covers its box and stays upright at rotation ${rot}`, () => {
      const r = displayRectToUser(BOX, rot, 40, 60, 120, 30); // 120 wide, 30 tall as shown
      const m = uprightImageMatrix(BOX, rot, r);
      const at = (u: number, v: number) => toDisplay(BOX, rot, m[0] * u + m[2] * v + m[4], m[1] * u + m[3] * v + m[5]);
      // Unit-square corners land on the shown rectangle, image top at the top.
      expect(at(0, 1).map((n) => +n.toFixed(6))).toEqual([40, 60]); // top-left
      expect(at(1, 1).map((n) => +n.toFixed(6))).toEqual([160, 60]); // top-right
      expect(at(0, 0).map((n) => +n.toFixed(6))).toEqual([40, 90]); // bottom-left
    });
  }
});
