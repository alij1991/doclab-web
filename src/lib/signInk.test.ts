import { describe, expect, it } from 'vitest';
import { inkOnly, type Ink } from './signInk';

type Rgb = [number, number, number];
const W = 480;
const H = 300;

/** A photo of a sheet: `at` says what is printed or written at a pixel, or nothing; the light falls off to the right and below. */
function photo(at: (x: number, y: number) => Rgb | null, { paper = [243, 242, 236] as Rgb, dim = 0.45, warm = 0.86, grain = 3, w = W, h = H } = {}): Uint8ClampedArray {
  const px = new Uint8ClampedArray(w * h * 4);
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * grain;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const light = 1 - (dim * (x / w + (0.4 * y) / h)) / 1.4;
      const c = at(x, y) ?? paper;
      px.set([c[0] * light + noise(), c[1] * light * 0.96 + noise(), c[2] * light * warm + noise(), 255], i);
    }
  }
  return px;
}
/** Within `r` of a line of loops, 260 pixels wide, and of a dot above it. */
const pen = (r: number, x0 = 110, y0 = 160) => (x: number, y: number) => {
  if (Math.hypot(x - x0 - 180, y - y0 + 80) < 2 * r) return true;
  for (let t = Math.max(0, x - x0 - 2 * r); t <= Math.min(260, x - x0 + 2 * r); t += 0.5) if (Math.hypot(x0 + t - x, y0 + 45 * Math.sin(t / 14) * (1 - t / 400) - y) < r) return true;
  return false;
};
const BLUE: Rgb = [28, 46, 140];
const written = pen(3);

const alpha = (s: Ink, x: number, y: number) => s.data[(y * s.width + x) * 4 + 3]!;
/** The average colour of the pixels that are fully there, and how much of the picture they are. */
function solid(s: Ink, from = 0, to = s.width): { rgb: Rgb; share: number } {
  const sum: Rgb = [0, 0, 0];
  let n = 0;
  for (let y = 0; y < s.height; y++) for (let x = from; x < to; x++) if (alpha(s, x, y) === 255) { n++; for (let c = 0; c < 3; c++) sum[c]! += s.data[(y * s.width + x) * 4 + c]!; }
  return { rgb: sum.map((v) => Math.round(v / n)) as Rgb, share: n / (s.height * (to - from)) };
}
const clearShare = (s: Ink) => { let n = 0; for (let i = 3; i < s.data.length; i += 4) if (s.data[i] === 0) n++; return n / (s.width * s.height); };

describe('the signature in a photo', () => {
  it('comes without the paper, down to its margins, in the colour of its ink', () => {
    const s = inkOnly(photo((x, y) => (written(x, y) ? BLUE : null)), W, H)!;
    expect(s.width).toBeGreaterThan(255);
    expect(s.width).toBeLessThan(280);
    expect(s.height).toBeLessThan(145);
    expect(clearShare(s)).toBeGreaterThan(0.75);
    const { rgb, share } = solid(s);
    expect(share).toBeGreaterThan(0.05);
    expect(rgb[2]).toBeGreaterThan(rgb[0] + 60); // still blue, though the light was yellow and weak
    expect(rgb[0]).toBeLessThan(90);
  });

  it('keeps a stamp beside it, each in its own colour', () => {
    const stamp = (x: number, y: number) => Math.abs(Math.hypot(x - 410, y - 150) - 40) < 4;
    const s = inkOnly(photo((x, y) => (stamp(x, y) ? [196, 44, 52] : pen(3, 60)(x, y) ? BLUE : null)), W, H)!;
    expect(s.width).toBeGreaterThan(370);
    const right = solid(s, s.width - 86).rgb;
    expect(right[0]).toBeGreaterThan(right[2] + 90);
    const left = solid(s, 0, 200).rgb;
    expect(left[2]).toBeGreaterThan(left[0] + 60);
  });

  it('keeps the small print of a stamp, down to the dots of its letters', () => {
    // Rows of small letters i: a stem of 3 by 10 pixels with a dot over it.
    const print = (x: number, y: number) => x > 300 && x < 460 && y > 120 && y < 180 && x % 12 < 3 && (y % 20 < 3 || (y % 20 > 5 && y % 20 < 16));
    const s = inkOnly(photo((x, y) => (print(x, y) ? [190, 40, 50] : pen(3, 20)(x, y) ? BLUE : null)), W, H)!;
    let [stems, dots] = [0, 0];
    const [left, top] = [s.width - 1, s.height]; // the print's last column is the picture's
    for (let y = 0; y < top; y++) for (let x = left - 140; x <= left; x++) {
      if (alpha(s, x, y) < 150 || alpha(s, x, y - 1) >= 150) continue;
      let run = 0;
      while (y + run < s.height && alpha(s, x, y + run) >= 150) run++;
      if (run < 5) dots++; else if (run < 14) stems++;
    }
    expect(stems).toBeGreaterThan(70);
    expect(Math.abs(dots - stems) / stems).toBeLessThan(0.1);
  });

  it('leaves out the lines of ruled and squared paper, faint or dark', () => {
    for (const line of [[196, 212, 232], [140, 164, 206]] as Rgb[]) {
      for (const lines of [(_: number, y: number) => y % 30 < 1, (x: number, y: number) => x % 24 < 1 || y % 24 < 1]) {
        const s = inkOnly(photo((x, y) => (written(x, y) ? [20, 20, 30] : lines(x, y) ? line : null)), W, H)!;
        expect(s.width, String(line)).toBeLessThan(285);
        expect(clearShare(s), String(line)).toBeGreaterThan(0.72);
      }
    }
  });

  it('leaves out a table the sheet lies on, and a finger at the edge', () => {
    const table = (x: number, y: number) => x < 50 || y < 40 || x > 440 || y > 262;
    const onTable = inkOnly(photo((x, y) => (table(x, y) ? [96, 66, 44] : written(x, y) ? [20, 20, 30] : null), { dim: 0.2 }), W, H)!;
    const finger = inkOnly(photo((x, y) => (x > 420 && y > 230 ? [150, 100, 85] : written(x, y) ? [20, 20, 30] : null)), W, H)!;
    for (const s of [onTable, finger]) {
      expect(clearShare(s)).toBeGreaterThan(0.7);
      expect(s.width / s.height).toBeGreaterThan(1.7);
      expect(s.width / s.height).toBeLessThan(2.3);
    }
  });

  it('keeps faint pencil and thin lines whole', () => {
    const s = inkOnly(photo((x, y) => (pen(1.2)(x, y) ? [140, 140, 142] : null)), W, H)!;
    expect(s.width).toBeGreaterThan(250);
    // Every column of the line has some of it.
    let empty = 0;
    for (let x = 0; x < s.width; x++) { let any = false; for (let y = 0; y < s.height; y++) any ||= alpha(s, x, y) > 60; if (!any) empty++; }
    expect(empty).toBeLessThan(4);
  });

  it('keeps the solid areas of a logo on white, all in one colour', () => {
    const logo = (x: number, y: number): Rgb | null => (x > 60 && x < 220 && y > 70 && y < 230 && !(x > 130 && x < 150) ? [20, 80, 190] : Math.hypot(x - 330, y - 150) < 40 ? [20, 80, 190] : null);
    const s = inkOnly(photo(logo, { dim: 0, warm: 1, grain: 1, paper: [255, 255, 255] }), W, H)!;
    expect(s.width).toBeGreaterThan(300);
    expect(alpha(s, 40, 80)).toBe(255);
    expect(alpha(s, 80, 80)).toBe(0); // the white stripe
    const [a, b] = [solid(s, 0, 60).rgb, solid(s, 240).rgb];
    for (let c = 0; c < 3; c++) expect(Math.abs(a[c]! - b[c]!)).toBeLessThan(12);
  });

  it('is found on yellow paper and in poor light', () => {
    for (const how of [{ paper: [255, 232, 70] as Rgb }, { dim: 0.8, grain: 9 }]) {
      const s = inkOnly(photo((x, y) => (written(x, y) ? [24, 24, 34] : null), how), W, H)!;
      expect(s.width).toBeGreaterThan(250);
      expect(s.width).toBeLessThan(285);
    }
  });

  it('is not found where there is none', () => {
    expect(inkOnly(photo(() => null), W, H)).toBeNull(); // blank paper
    expect(inkOnly(photo(() => null, { grain: 0 }), W, H)).toBeNull();
    expect(inkOnly(photo((x, y) => (written(x, y) ? [250, 250, 250] : null), { paper: [20, 80, 190] }), W, H)).toBeNull(); // white on blue
    const view = (x: number, y: number): Rgb => (y > 180 + 30 * Math.sin(x / 60) ? [60 + (x % 17), 95 + (y % 23), 50] : [150 + y / 4, 180 + y / 5, 235 - y / 20]);
    expect(inkOnly(photo(view, { dim: 0.1 }), W, H)).toBeNull(); // hills under a sky
    expect(inkOnly(new Uint8ClampedArray(4).fill(255), 1, 1)).toBeNull();
  });
});
