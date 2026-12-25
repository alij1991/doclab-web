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

/** How bright it is at a place in the photo, x and y from 0 to 1. */
type Light = (x: number, y: number) => number;

/** A 640×560 "photo": the page seen at an angle on a dark table, brighter on the left. */
function photo(corners: Quad, light: Light = (x) => 1 - 0.35 * x, table = 55) {
  const w = 640;
  const h = 560;
  const toPage = homography(corners, [{ x: 0, y: 0 }, { x: PAGE.w, y: 0 }, { x: PAGE.w, y: PAGE.h }, { x: 0, y: PAGE.h }]);
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = project(toPage, x + 0.5, y + 0.5);
      const onPage = p.x >= 0 && p.x < PAGE.w && p.y >= 0 && p.y < PAGE.h;
      const v = (onPage ? pageValue(p.x, p.y) : table) * light(x / w, y / h);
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

  const LIGHTS: Record<string, Light> = {
    'a soft shadow': (x, y) => 1 - 0.55 / (1 + Math.exp(-30 * (x + y - 1.1))),
    'a sharp shadow': (x, y) => (y - 0.4 * x > 0.45 ? 0.5 : 1),
    'a lamp on the left': (x) => 1.05 - 0.75 * x,
  };
  const corners = (shot: ReturnType<typeof photo>) => findPage(luma(shot.rgba, shot.w, shot.h), shot.w, shot.h);

  it.each(Object.entries(LIGHTS))('finds the page when %s makes part of it as dark as the table', (_, light) => {
    for (const table of [55, 110]) {
      const found = corners(photo(CORNERS, light, table))!;
      found.forEach((p, i) => expect(Math.hypot(p.x - CORNERS[i]!.x, p.y - CORNERS[i]!.y), `corner ${i}, table ${table}`).toBeLessThan(8));
    }
  });

  it('follows the photo\'s edge where the page goes on outside it', () => {
    const page: Quad = [{ x: 120, y: 60 }, { x: 500, y: 80 }, { x: 530, y: 680 }, { x: 100, y: 660 }];
    const found = corners(photo(page))!;
    const seen: Quad = [page[0], page[1], { x: 524, y: 560 }, { x: 103, y: 560 }]; // where its sides leave the photo
    found.forEach((p, i) => expect(Math.hypot(p.x - seen[i]!.x, p.y - seen[i]!.y), `corner ${i}`).toBeLessThan(8));
  });

  it('gives no corners for a page that fills the photo, whatever the light', () => {
    const page: Quad = [{ x: -40, y: -40 }, { x: 680, y: -40 }, { x: 680, y: 600 }, { x: -40, y: 600 }];
    for (const [name, light] of Object.entries(LIGHTS)) expect(corners(photo(page, light)), name).toBeNull();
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

describe('light writing on dark areas', () => {
  const W = 480;
  const H = 640;
  type Colour = [number, number, number];
  const PAPER: Colour = [236, 234, 228];
  const NAVY: Colour = [20, 40, 95];
  /** A page and the ways to draw on it: boxes, and rows of letters as a printed "o" and "l". */
  function sheet(colour: Colour = PAPER) {
    const px = new Uint8ClampedArray(W * H * 4).fill(255);
    const box = (x0: number, y0: number, w: number, h: number, c: Colour) => {
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) px.set(c, (y * W + x) * 4);
    };
    box(0, 0, W, H, colour);
    const write = (x0: number, y0: number, letters: number, ink: Colour, back: Colour) => {
      for (let k = 0; k < letters; k++) {
        const x = x0 + k * 16;
        box(x, y0, k % 2 ? 3 : 11, 12, ink);
        if (!(k % 2)) box(x + 3, y0 + 3, 5, 6, back); // the inside of an "o"
      }
    };
    /** Dims a part of the page, as something in the light does. */
    const shade = (x0: number, y0: number, w: number, h: number, by: number) => {
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) for (let c = 0; c < 3; c++) px[(y * W + x) * 4 + c]! *= by;
    };
    return { px, box, write, shade };
  }
  /** Of a line written at x, y: is every stroke `ink`, and what is in and between the letters `back`? */
  const reads = (bw: Uint8Array, x0: number, y0: number, letters: number, ink: number, back: number) => {
    const at = (x: number, y: number) => bw[y * W + x];
    for (let k = 0; k < letters; k++) {
      const x = x0 + k * 16;
      if (at(x + 1, y0 + 5) !== ink || at(x + 13, y0 + 5) !== back) return `letter ${k + 1}`;
      if (!(k % 2) && (at(x + 5, y0 + 1) !== ink || at(x + 5, y0 + 5) !== back)) return `the inside of letter ${k + 1}`;
    }
    return 'as written';
  };
  const INK: Colour = [30, 30, 34];
  const WHITE: Colour = [250, 250, 248];
  const ORANGE: Colour = [225, 135, 45];

  it('stays white on black, in a banner and in boxes of any colour', () => {
    const { px, box, write } = sheet();
    box(0, 0, W, 110, NAVY);
    write(30, 40, 10, WHITE, NAVY);
    box(30, 200, 420, 110, ORANGE);
    write(60, 250, 12, WHITE, ORANGE);
    write(30, 400, 20, INK, PAPER);
    const bw = cleanPage(px, W, H, 'bw').bw!;
    expect(reads(bw, 30, 40, 10, 255, 0)).toBe('as written');
    expect(reads(bw, 60, 250, 12, 255, 0)).toBe('as written');
    expect(reads(bw, 30, 400, 20, 0, 255)).toBe('as written');
    // The areas are one black each, to their edges, and the paper around them is white.
    for (const [x, y] of [[300, 20], [470, 90], [40, 210], [440, 300]]) expect(bw[y! * W + x!], `${x},${y}`).toBe(0);
    for (const [x, y] of [[20, 150], [15, 250], [240, 340], [470, 600]]) expect(bw[y! * W + x!], `${x},${y}`).toBe(255);
  });

  it('keeps the colour of such an area', () => {
    const { px, box, write } = sheet();
    box(0, 0, W, 110, NAVY);
    write(30, 40, 10, WHITE, NAVY);
    const { rgba } = cleanPage(px, W, H, 'colour');
    const at = (x: number, y: number) => [...rgba!.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)];
    const [r, g, b] = at(400, 50) as Colour;
    expect(Math.max(r, g)).toBeLessThan(60);
    expect(b).toBeGreaterThan(g);
    expect(b).toBeLessThan(130);
    expect(Math.min(...at(31, 45))).toBeGreaterThan(235); // the writing
    expect(Math.min(...at(240, 300))).toBeGreaterThan(235); // the paper
  });

  it('shows on a page that is dark all over', () => {
    const { px, write } = sheet(NAVY);
    for (let k = 0; k < 6; k++) write(40, 60 + k * 40, 20, WHITE, NAVY);
    const bw = cleanPage(px, W, H, 'bw').bw!;
    for (let k = 0; k < 6; k++) expect(reads(bw, 40, 60 + k * 40, 20, 255, 0)).toBe('as written');
    expect(bw[600 * W + 240]).toBe(0);
  });

  it('is not looked for in a shadow, where dark writing stays dark on white', () => {
    const { px, box, write, shade } = sheet();
    for (let k = 0; k < 14; k++) write(20, 20 + k * 40, 26, INK, PAPER);
    box(20, 580, 440, 40, NAVY);
    write(40, 594, 12, WHITE, NAVY);
    shade(0, 200, W, 240, 0.45); // with a hard edge
    const bw = cleanPage(px, W, H, 'bw').bw!;
    for (const k of [0, 2, 3, 6, 7, 8, 9, 12]) expect(reads(bw, 20, 20 + k * 40, 26, 0, 255), `line ${k + 1}`).toBe('as written');
    expect(reads(bw, 40, 594, 12, 255, 0)).toBe('as written');
  });

  it('leaves dark writing readable on a grey or coloured box', () => {
    for (const back of [[130, 130, 130], [150, 150, 150], [110, 140, 190]] as Colour[]) {
      const { px, box, write } = sheet();
      box(30, 60, 420, 22, back);
      write(40, 65, 24, INK, back);
      write(30, 200, 20, INK, PAPER);
      box(30, 300, 420, 14, INK); // a bar without writing stays black
      const bw = cleanPage(px, W, H, 'bw').bw!;
      expect(reads(bw, 40, 65, 24, 0, 255), `on ${back}`).toBe('as written');
      expect(reads(bw, 30, 200, 20, 0, 255)).toBe('as written');
      expect(bw[307 * W + 240]).toBe(0);
    }
  });

  it('keeps faint print on a page with much black', () => {
    const { px, box, write } = sheet();
    for (let k = 0; k < 6; k++) box(30, 300 + k * 50, 420, 14, INK);
    write(30, 100, 24, [135, 135, 135], PAPER);
    expect(reads(cleanPage(px, W, H, 'bw').bw!, 30, 100, 24, 0, 255)).toBe('as written');
  });
});
