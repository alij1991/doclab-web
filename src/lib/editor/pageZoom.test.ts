import { describe, expect, it } from 'vitest';
import { REAL_SIZE, wholePixels, zoomFor, zoomLimits, zoomStep } from './pageZoom';

const LETTER = { width: 612, height: 792 };
const SLIDE = { width: 960, height: 540 };
/** The room a page has in the editor in a browser window of a laptop, a large screen and a phone. */
const LAPTOP = { width: 1066, height: 615 };
const LARGE = { width: 2090, height: 1230 };
const PHONE = { width: 374, height: 440 };

describe('the size a document opens at', () => {
  it('fills the width with a page in portrait, so its text can be read', () => {
    expect(zoomFor('auto', LETTER, LAPTOP)).toBeCloseTo(1066 / 816);
  });
  it('stops at 150% on a wide screen', () => {
    expect(zoomFor('auto', LETTER, LARGE)).toBe(1.5);
  });
  it('shows slides and other pages in landscape whole', () => {
    expect(zoomFor('auto', SLIDE, LAPTOP)).toBeCloseTo(1066 / 1280);
    expect(zoomFor('auto', SLIDE, { width: 1500, height: 615 })).toBeCloseTo(615 / 720);
    expect(zoomFor('auto', SLIDE, LARGE)).toBeCloseTo(2090 / 1280);
  });
  it('shows the whole page where that is nearly as large, as on a phone', () => {
    expect(zoomFor('auto', LETTER, PHONE)).toBeCloseTo(440 / 1056);
    expect(zoomFor('auto', LETTER, { width: 374, height: 380 })).toBeCloseTo(374 / 816); // less room: the width again
  });
  it('fills a screen tall enough for the whole page', () => {
    expect(zoomFor('auto', LETTER, { width: 2000, height: 2112 })).toBeCloseTo(2);
  });
  it('gives a long, narrow receipt its reading size', () => {
    expect(zoomFor('auto', { width: 226, height: 900 }, LAPTOP)).toBe(1.5);
  });
});

describe('the sizes a visitor asks for', () => {
  it('shows the whole page, or fills the width', () => {
    expect(zoomFor('page', LETTER, LAPTOP)).toBeCloseTo(615 / 1056);
    expect(zoomFor('width', LETTER, LARGE)).toBeCloseTo(2090 / 816);
    expect(zoomFor('width', SLIDE, LAPTOP)).toBeCloseTo(1066 / 1280);
  });
  it('keeps a chosen zoom, whatever the page', () => {
    for (const page of [LETTER, SLIDE]) expect(zoomFor(2, page, LAPTOP)).toBe(2);
  });
  it('goes from a quarter to five times the real size', () => {
    expect(zoomLimits(LETTER, LAPTOP)).toEqual([0.25, 5]);
    expect(zoomFor(0.01, LETTER, LAPTOP)).toBe(0.25);
    expect(zoomFor(40, LETTER, LAPTOP)).toBe(5);
  });
  it('goes further for a poster that only then fits, and for a label that only then fills the width', () => {
    const poster = { width: 2384, height: 3370 };
    expect(zoomFor(0.01, poster, LAPTOP)).toBeCloseTo(615 / (3370 * REAL_SIZE));
    const label = { width: 100, height: 50 };
    expect(zoomFor(40, label, LAPTOP)).toBeCloseTo(1066 / (100 * REAL_SIZE));
  });
});

describe('the − and + buttons', () => {
  it('go to the next round number', () => {
    expect(zoomStep(1.306, 1)).toBe(1.5);
    expect(zoomStep(1.306, -1)).toBe(1.25);
    expect(zoomStep(1, 1)).toBe(1.1);
    expect(zoomStep(1, -1)).toBe(0.9);
  });
  it('skip a step that would hardly show', () => {
    expect(zoomStep(1.49, 1)).toBe(1.75);
    expect(zoomStep(1.26, -1)).toBe(1.1);
  });
  it('stay put at the ends', () => {
    expect(zoomStep(20, 1)).toBe(20);
    expect(zoomStep(0.05, -1)).toBe(0.05);
  });
});

describe('sharp pages', () => {
  it('cover whole pixels of the screen, and at most a pixel less than asked for', () => {
    for (const ratio of [1, 1.25, 1.5, 1.75, 2, 3]) {
      for (const width of [612, 595.28, 960, 226]) {
        for (const zoom of [0.33, 0.5823, 1, 1.306, 1.5]) {
          const scale = wholePixels(zoom * REAL_SIZE, width, ratio);
          const pixels = width * scale * ratio;
          expect(Math.abs(pixels - Math.round(pixels))).toBeLessThan(1e-9);
          const short = width * zoom * REAL_SIZE * ratio - pixels;
          expect(short).toBeGreaterThan(-0.011);
          expect(short).toBeLessThan(1);
        }
      }
    }
  });
});
