// Scan clean-up: a synthetic phone photo (a page of "text" lying at an angle
// on a dark table, lit unevenly) must give back the page's corners, a
// straightened page with the text where it was, and paper that comes out
// white in every mode.
import { describe, expect, it } from 'vitest';
import { aspectRatio, cleanPage, findPage, homography, luma, orderCorners, otsu, packBits, pageSize, project, straighten, type Quad } from './scanClean';

const PAGE = { w: 300, h: 400 };
/** Dark text lines on light paper: rows of bars, as on a printed page. */
function pageValue(x: number, y: number): number {
  const line = Math.floor((y - 40) / 24);
  const inLine = y >= 40 && y < 360 && (y - 40) % 24 < 10;
  const inWord = x >= 30 && x < 270 && (Math.floor((x - 30) / 20) + line) % 4 !== 3 && (x - 30) % 20 < 16;
  return inLine && inWord ? 40 : 235;
}

/** A 640×560 "photo": the page seen at an angle on a dark table, brighter on the left. */
function photo(corners: Quad) {
  const w = 640;
  const h = 560;
  const toPage = homography(corners, [{ x: 0, y: 0 }, { x: PAGE.w, y: 0 }, { x: PAGE.w, y: PAGE.h }, { x: 0, y: PAGE.h }]);
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = project(toPage, x + 0.5, y + 0.5);
      const onPage = p.x >= 0 && p.x < PAGE.w && p.y >= 0 && p.y < PAGE.h;
      const light = 1 - 0.35 * (x / w); // shadow towards the right
      const v = (onPage ? pageValue(p.x, p.y) : 55) * light;
      const i = (y * w + x) * 4;
      rgba[i] = v * 1.02; rgba[i + 1] = v; rgba[i + 2] = v * 0.9; rgba[i + 3] = 255; // a warm cast
    }
  }
  return { rgba, w, h };
}

const CORNERS: Quad = [{ x: 150, y: 70 }, { x: 470, y: 95 }, { x: 500, y: 500 }, { x: 120, y: 470 }];

describe('straightening maths', () => {
  it('maps each corner where it should go', () => {
    const to: Quad = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }];
    const H = homography(CORNERS, to);
    CORNERS.forEach((c, i) => {
      const p = project(H, c.x, c.y);
      expect(p.x).toBeCloseTo(to[i]!.x, 6);
      expect(p.y).toBeCloseTo(to[i]!.y, 6);
    });
  });

  it('orders corners from the top-left, clockwise', () => {
    const shuffled = [CORNERS[2], CORNERS[0], CORNERS[3], CORNERS[1]] as Quad;
    expect(orderCorners(shuffled)).toEqual(CORNERS);
  });

  it('works out a tilted page\'s real proportions, which its edge lengths get wrong', () => {
    // A 300 × 400 page, turned 8° and tilted 35° away from a camera centred on (320, 280).
    const [cx, cy, f, d] = [320, 280, 800, 900];
    const t = (35 * Math.PI) / 180;
    const r = (8 * Math.PI) / 180;
    const corners = ([[-150, -200], [150, -200], [150, 200], [-150, 200]] as const).map(([x, y]) => {
      const [xr, yr] = [x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r)];
      const z = d + yr * Math.sin(t);
      return { x: cx + (f * xr) / z, y: cy + (f * yr * Math.cos(t)) / z };
    }) as unknown as Quad;
    expect(aspectRatio(corners, cx, cy)).toBeCloseTo(0.75, 2);
    const s = pageSize(corners, 3300, { x: cx, y: cy });
    expect(s.w / s.h).toBeCloseTo(0.75, 2);
    const edgesOnly = pageSize(corners);
    expect(Math.abs(edgesOnly.w / edgesOnly.h - 0.75)).toBeGreaterThan(0.05);
    // Seen straight on, there is no perspective to work from: edge lengths are used.
    expect(aspectRatio([{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 400 }, { x: 0, y: 400 }], 150, 200)).toBeNull();
  });

  it('sizes the page from its longer opposite edges, within a limit', () => {
    const s = pageSize(CORNERS);
    expect(s.w).toBe(Math.round(Math.hypot(380, 30)));
    expect(s.h).toBe(Math.round(Math.hypot(30, 405)));
    expect(Math.max(...Object.values(pageSize(CORNERS, 100)))).toBe(100);
  });
});

describe('finding and straightening the page', () => {
  const shot = photo(CORNERS);

  it('finds the page corners in the photo', () => {
    const found = findPage(luma(shot.rgba, shot.w, shot.h), shot.w, shot.h)!;
    expect(found).not.toBeNull();
    found.forEach((p, i) => {
      expect(Math.abs(p.x - CORNERS[i]!.x), `corner ${i} x`).toBeLessThan(8);
      expect(Math.abs(p.y - CORNERS[i]!.y), `corner ${i} y`).toBeLessThan(8);
    });
  });

  it('gives no corners for a photo that is all page, or has no page', () => {
    const flat = new Uint8Array(200 * 200).fill(230);
    expect(findPage(flat, 200, 200)).toBeNull();
    const noise = Uint8Array.from({ length: 200 * 200 }, (_, i) => (i * 7919) % 256);
    expect(findPage(noise, 200, 200)).toBeNull();
  });

  it('straightens the page so the text is back in place', () => {
    const out = straighten(shot.rgba, shot.w, shot.h, CORNERS, PAGE);
    const grey = luma(out, PAGE.w, PAGE.h);
    let agree = 0;
    let total = 0;
    // Away from the edges of bars, ink must be dark and paper light.
    for (let y = 2; y < PAGE.h - 2; y += 3) {
      for (let x = 2; x < PAGE.w - 2; x += 3) {
        const v = pageValue(x + 0.5, y + 0.5);
        if (pageValue(x - 2, y) !== v || pageValue(x + 2, y) !== v || pageValue(x, y - 2) !== v || pageValue(x, y + 2) !== v) continue;
        total++;
        if ((v < 100) === (grey[y * PAGE.w + x]! < 110)) agree++;
      }
    }
    expect(agree / total).toBeGreaterThan(0.97);
  });
});

describe('cleaning the page', () => {
  const shot = photo(CORNERS);
  const page = straighten(shot.rgba, shot.w, shot.h, CORNERS, PAGE);
  const paperSpots = [[10, 10], [290, 10], [150, 380], [290, 390], [10, 390]] as const;
  const inkSpots = [[34, 44], [74, 92], [114, 140]] as const;
  it('tests ink where the page really has ink', () => {
    for (const [x, y] of inkSpots) expect(pageValue(x, y)).toBe(40);
  });

  it('turns shadowed, tinted paper white in colour, and keeps the ink dark', () => {
    const { rgba } = cleanPage(page, PAGE.w, PAGE.h, 'colour');
    for (const [x, y] of paperSpots) for (let c = 0; c < 3; c++) expect(rgba![(y * PAGE.w + x) * 4 + c], `paper ${x},${y}`).toBeGreaterThan(235);
    for (const [x, y] of inkSpots) expect(rgba![(y * PAGE.w + x) * 4 + 1], `ink ${x},${y}`).toBeLessThan(90);
  });

  it('gives grey and black-and-white pages with white paper and dark ink', () => {
    const { rgba } = cleanPage(page, PAGE.w, PAGE.h, 'grey');
    for (const [x, y] of paperSpots) expect(rgba![(y * PAGE.w + x) * 4]).toBeGreaterThan(235);
    const { bw } = cleanPage(page, PAGE.w, PAGE.h, 'bw');
    for (const [x, y] of paperSpots) expect(bw![y * PAGE.w + x]).toBe(255);
    for (const [x, y] of inkSpots) expect(bw![y * PAGE.w + x]).toBe(0);
  });

  it('packs black and white into one bit a pixel, white as 1', () => {
    const bw = new Uint8Array([255, 0, 255, 255, 0, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255]);
    expect([...packBits(bw, 10, 2)]).toEqual([0b10110000, 0b10000000, 0b00000000, 0b11000000]);
  });

  it('splits a picture at the grey level between its two groups', () => {
    const grey = Uint8Array.from({ length: 1000 }, (_, i) => (i < 300 ? 40 : 220));
    const t = otsu(grey);
    expect(t).toBeGreaterThanOrEqual(40);
    expect(t).toBeLessThan(220);
  });
});
