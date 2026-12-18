import { describe, expect, it } from 'vitest';
import { MAX_TILES, choosePages, numberLines, pageNumberText, watermarkLines, type Measure } from './stampLayout';
import { PAPER, imagePlacement } from './imagePage';

// A plain measure: every character half the size wide.
const half: Measure = (t, s) => t.length * s * 0.5;

describe('which pages get a stamp', () => {
  it('every page, all but the first, or the pages typed', () => {
    expect(choosePages('all', '', 3)).toEqual([0, 1, 2]);
    expect(choosePages('notFirst', '', 4)).toEqual([1, 2, 3]);
    expect(choosePages('some', '2-3, 5', 6)).toEqual([1, 2, 4]);
  });
  it('explains what it cannot use', () => {
    expect(() => choosePages('notFirst', '', 1)).toThrow(/only one page/);
    expect(() => choosePages('some', '  ', 5)).toThrow(/Type the pages/);
    expect(() => choosePages('some', '4-9', 5)).toThrow(/5 pages/);
  });
});

describe('page numbers', () => {
  it('has four styles', () => {
    expect(pageNumberText('plain', 3, 10)).toBe('3');
    expect(pageNumberText('withTotal', 3, 10)).toBe('3 / 10');
    expect(pageNumberText('page', 3, 10)).toBe('Page 3');
    expect(pageNumberText('pageOf', 3, 10)).toBe('Page 3 of 10');
  });
  it('counts the numbered pages only, and skips the others', () => {
    const o = { position: 'bottom-center', start: 1, size: 11, format: 'pageOf' as const, pages: [2, 3, 5] };
    expect(numberLines(o, 0, 6, 612, 792, half)).toEqual([]);
    expect(numberLines(o, 3, 6, 612, 792, half)[0]!.text).toBe('Page 2 of 3');
    expect(numberLines({ ...o, pages: undefined }, 5, 6, 612, 792, half)[0]!.text).toBe('Page 6 of 6');
  });
});

describe('watermark layout', () => {
  it('runs level, upright or along either diagonal', () => {
    const one = (direction: 'level' | 'upright' | 'rising' | 'falling') =>
      watermarkLines({ text: 'DRAFT', size: 40, opacity: 0.2, direction }, 0, 600, 800, half)[0]!.angle;
    const diag = (Math.atan2(800, 600) * 180) / Math.PI;
    expect(one('level')).toBe(0);
    expect(one('upright')).toBe(90);
    expect(one('rising')).toBeCloseTo(diag, 6);
    expect(one('falling')).toBeCloseTo(-diag, 6);
  });

  it('puts the single copy\'s middle on the middle of the page', () => {
    const [l] = watermarkLines({ text: 'DRAFT', size: 40, opacity: 0.2, direction: 'level' }, 0, 600, 800, half);
    expect(l!.x + half('DRAFT', 40) / 2).toBeCloseTo(300, 6);
    expect(l!.y - 40 * 0.35).toBeCloseTo(400, 6);
  });

  it('fits a level copy across the width when no size is given', () => {
    const [l] = watermarkLines({ text: 'CONFIDENTIAL AND PRIVATE', size: 0, opacity: 0.2, direction: 'level' }, 0, 600, 800, half);
    expect(half(l!.text, l!.size)).toBeLessThanOrEqual(600 * 0.8 + 1e-6);
  });

  it('repeats copies that each touch the page, and never more than the cap', () => {
    const tiles = watermarkLines({ text: 'COPY', size: 0, opacity: 0.2, tiled: true }, 0, 612, 792, half);
    expect(tiles.length).toBeGreaterThan(8);
    expect(tiles.length).toBeLessThanOrEqual(MAX_TILES);
    for (const t of tiles) {
      expect(t.x).toBeGreaterThan(-612);
      expect(t.x).toBeLessThan(2 * 612);
    }
    const tiny = watermarkLines({ text: 'X', size: 2, opacity: 0.2, tiled: true }, 0, 2000, 2000, half);
    expect(tiny.length).toBeLessThanOrEqual(MAX_TILES);
    expect(tiny.length).toBeGreaterThan(MAX_TILES / 4);
    // Spread over the whole page, not stopped part way: copies near every edge.
    const xs = tiny.map((t) => t.x);
    const ys = tiny.map((t) => t.y);
    expect(Math.min(...xs)).toBeLessThan(200);
    expect(Math.max(...xs)).toBeGreaterThan(1800);
    expect(Math.min(...ys)).toBeLessThan(200);
    expect(Math.max(...ys)).toBeGreaterThan(1800);
  });

  it('skips pages that were not chosen', () => {
    expect(watermarkLines({ text: 'COPY', size: 0, opacity: 0.2, pages: [1] }, 0, 612, 792, half)).toEqual([]);
    expect(watermarkLines({ text: 'COPY', size: 0, opacity: 0.2, pages: [1] }, 1, 612, 792, half)).toHaveLength(1);
  });
});

describe('image pages', () => {
  it('keeps the image\'s shape with a 792 pt long edge, inside any margin', () => {
    expect(imagePlacement(400, 300)).toEqual({ pageW: 792, pageH: 594, x: 0, y: 0, w: 792, h: 594 });
    const m = imagePlacement(400, 300, { size: 'image', orientation: 'auto', margin: 18 });
    expect(m.pageW).toBeCloseTo(792, 6);
    expect(m.x).toBe(18);
    expect(m.w).toBeCloseTo(792 - 36, 6);
    expect(m.h / m.w).toBeCloseTo(0.75, 6);
  });

  it('turns the paper to suit the image, or as asked, and centres the image in the margins', () => {
    const [aw, ah] = PAPER.a4;
    const wide = imagePlacement(400, 300, { size: 'a4', orientation: 'auto', margin: 36 });
    expect([wide.pageW, wide.pageH]).toEqual([ah, aw]);
    expect(wide.h).toBeCloseTo(aw - 72, 6); // the height is what limits it
    expect(wide.x).toBeCloseTo((ah - wide.w) / 2, 6);
    const tall = imagePlacement(400, 300, { size: 'letter', orientation: 'portrait', margin: 0 });
    expect([tall.pageW, tall.pageH]).toEqual([612, 792]);
    expect(tall.w).toBeCloseTo(612, 6);
    expect(tall.y).toBeCloseTo((792 - 459) / 2, 6);
    const side = imagePlacement(300, 400, { size: 'letter', orientation: 'landscape', margin: 18 });
    expect([side.pageW, side.pageH]).toEqual([792, 612]);
  });
});
