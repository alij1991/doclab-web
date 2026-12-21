import { describe, expect, it } from 'vitest';
import {
  IMAGE_MAX_PIXELS, canvasPixelCap, cappedScale, checkSize, fitPixels, formatBytes, needBytes, pictureAreaCap, readDevice, sizeMessage, sizeThresholds, tabBytes,
  type Device,
} from './memoryBudget';

const MB = 1024 ** 2;
const GB = 1024 ** 3;
const laptop: Device = { memoryGB: 8, touch: false, apple: false }; // older Chrome says 8 for every computer with 8 GB or more
const android4: Device = { memoryGB: 4, touch: true, apple: false };
const android2: Device = { memoryGB: 2, touch: true, apple: false };
const iphone: Device = { touch: true, apple: true };
const firefox: Device = { touch: false, apple: false };

describe('the device', () => {
  const nav = (ua: string, extra: object = {}) => ({ userAgent: ua, maxTouchPoints: 0, ...extra }) as unknown as Navigator;

  it('reads the memory size where the browser gives it', () => {
    expect(readDevice(nav('Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile', { deviceMemory: 4, maxTouchPoints: 5 }), true)).toEqual({ memoryGB: 4, touch: true, apple: false });
    expect(readDevice(nav('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Firefox/133.0'), false)).toEqual({ memoryGB: undefined, touch: false, apple: false });
  });

  it('knows an iPad, which says it is a Mac, by its touch screen', () => {
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15';
    expect(readDevice(nav(mac, { maxTouchPoints: 5 }), true).apple).toBe(true);
    expect(readDevice(nav(mac), false).apple).toBe(false);
    expect(readDevice(nav('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)', { maxTouchPoints: 5 }), true).apple).toBe(true);
  });
});

describe('canvas sizes', () => {
  it('draws pages into at most 8.4 million pixels on phones and 33.5 million on computers', () => {
    expect(canvasPixelCap(android4)).toBe(8_388_608);
    expect(canvasPixelCap(laptop)).toBe(33_554_432);
    expect(pictureAreaCap(iphone)).toBeLessThan(pictureAreaCap(laptop));
  });

  it('fits a 48-megapixel photo inside 16.7 million pixels, keeping its shape', () => {
    const fit = fitPixels(8064, 6048, IMAGE_MAX_PIXELS);
    expect(fit.w * fit.h).toBeLessThanOrEqual(IMAGE_MAX_PIXELS);
    expect(fit.w * fit.h).toBeGreaterThan(IMAGE_MAX_PIXELS * 0.99);
    expect(Math.abs(fit.w / fit.h - 8064 / 6048)).toBeLessThan(0.001);
  });

  it('leaves pictures that already fit as they are', () => {
    expect(fitPixels(4000, 3000, IMAGE_MAX_PIXELS)).toEqual({ w: 4000, h: 3000, scale: 1 });
  });

  it('draws a page zoomed far in at a lower scale, under the cap', () => {
    // An A4 page (595 × 842 points) at 500% on a phone: wanted 10 canvas pixels a point.
    const cap = canvasPixelCap(android4);
    const s = cappedScale(595, 842, 10, cap);
    // Canvas sides are whole pixels, rounded up: the cap holds after rounding, and is nearly reached.
    expect(Math.ceil(595 * s) * Math.ceil(842 * s)).toBeLessThanOrEqual(cap);
    expect(Math.ceil(595 * s) * Math.ceil(842 * s)).toBeGreaterThan(cap * 0.998);
    // Measured in the browser before the rounding was counted: 2436 × 3445, 3,412 pixels over.
    expect(Math.ceil(595.28 * cappedScale(595.28, 841.89, 10, cap)) * Math.ceil(841.89 * cappedScale(595.28, 841.89, 10, cap))).toBeLessThanOrEqual(cap);
    // At an ordinary zoom nothing changes.
    expect(cappedScale(595, 842, 2, cap)).toBe(2);
    // A very long page is held to 16,384 pixels on its long side.
    expect(Math.ceil(20000 * cappedScale(500, 20000, 2, canvasPixelCap(laptop)))).toBeLessThanOrEqual(16384);
  });
});

describe('memory', () => {
  it('counts eight times the file for editing, as measured', () => {
    // Measured: a 1.09 GB scan peaked at 8.4 GB while saving (7.7 times its size).
    expect(needBytes('edit', 1.09 * GB)).toBeGreaterThan(8.4 * GB);
    expect(needBytes('compare', 100 * MB)).toBe(needBytes('edit', 100 * MB) / 2);
  });

  it('gives a tab a smaller share of a phone than of a computer', () => {
    expect(tabBytes({ memoryGB: 8, touch: true, apple: false })).toBeLessThan(tabBytes(laptop));
    expect(tabBytes(iphone)).toBe(1.5 * GB);
    expect(tabBytes(firefox)).toBe(4 * GB);
  });

  it('says nothing about ordinary files', () => {
    expect(checkSize('edit', 20 * MB, android2).level).toBe('ok');
    expect(checkSize('edit', 200 * MB, laptop).level).toBe('ok');
  });

  it('warns about a large file for the device, and refuses one that cannot fit', () => {
    expect(checkSize('edit', 150 * MB, android4).level).toBe('warn');
    expect(checkSize('edit', 450 * MB, android4).level).toBe('stop');
    expect(checkSize('edit', 400 * MB, laptop).level).toBe('warn');
  });

  it('only warns where the memory size is unknown or 8 GB and more', () => {
    expect(checkSize('edit', 2 * GB, laptop).level).toBe('warn');
    expect(checkSize('edit', 2 * GB, iphone).level).toBe('warn');
    expect(checkSize('edit', 2 * GB, firefox).level).toBe('warn');
    // Recent Chrome reports up to 32 GB on computers: more room, still never refused.
    expect(checkSize('edit', 1 * GB, { memoryGB: 32, touch: false, apple: false }).level).toBe('ok');
    expect(checkSize('edit', 4 * GB, { memoryGB: 32, touch: false, apple: false }).level).toBe('warn');
  });

  it('prints thresholds that match the checks', () => {
    for (const d of [laptop, android4, android2, iphone, firefox]) {
      const t = sizeThresholds('edit', d);
      expect(checkSize('edit', t.warnAbove * 0.99, d).level).toBe('ok');
      expect(checkSize('edit', t.warnAbove * 1.01, d).level).toBe('warn');
      if (t.stopAbove === null) expect(checkSize('edit', 100 * GB, d).level).toBe('warn');
      else expect(checkSize('edit', t.stopAbove * 1.01, d).level).toBe('stop');
    }
  });
});

describe('what the visitor is told', () => {
  it('writes sizes as people read them', () => {
    expect(formatBytes(650 * MB)).toBe('650 MB');
    expect(formatBytes(1.24 * GB)).toBe('1.2 GB');
    expect(formatBytes(12 * GB)).toBe('12 GB');
    expect(formatBytes(3000)).toBe('3 KB');
  });

  it('says nothing when the file fits', () => {
    expect(sizeMessage('edit', 10 * MB, checkSize('edit', 10 * MB, laptop), '“a.pdf”')).toBeNull();
  });

  it('warns with the size and the memory it may need', () => {
    const bytes = 150 * MB;
    expect(sizeMessage('edit', bytes, checkSize('edit', bytes, android4), '“scan.pdf”')).toBe(
      '“scan.pdf” is large for this device (150 MB). Working on it may need about 1.2 GB of memory: it may be slow, and if the device runs out, the page stops and unsaved changes are lost.',
    );
  });

  it('says where else to open a file it refuses, with the desktop app on Windows', () => {
    const bytes = 700 * MB;
    const check = checkSize('merge', bytes, { memoryGB: 4, touch: false, apple: false });
    expect(check.level).toBe('stop');
    expect(sizeMessage('merge', bytes, check, 'These files', { plural: true, windows: true })).toBe(
      'These files are too large for this device (700 MB): they would need about 5.5 GB of memory, more than a browser tab gets here. Try it on a computer with more memory, or in the DocLab desktop app.',
    );
    expect(sizeMessage('merge', bytes, check, 'These files', { plural: true })).not.toMatch(/desktop app/);
  });
});
