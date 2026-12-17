import { describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { jpegOrientation, orientationMatrix } from './exif';
import { api } from './pdfOps';
import { ab, fakeJpeg } from '../test/pdfFixtures';

describe('jpegOrientation', () => {
  it('reads the tag in both byte orders', () => {
    for (let o = 1; o <= 8; o++) {
      expect(jpegOrientation(fakeJpeg(40, 30, o, 'II'))).toBe(o);
      expect(jpegOrientation(fakeJpeg(40, 30, o, 'MM'))).toBe(o);
    }
  });
  it('falls back to 1 without EXIF, for non-JPEGs and for truncated files', () => {
    expect(jpegOrientation(fakeJpeg(40, 30))).toBe(1);
    expect(jpegOrientation(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(1);
    expect(jpegOrientation(fakeJpeg(40, 30, 6).subarray(0, 20))).toBe(1);
    expect(jpegOrientation(new Uint8Array(0))).toBe(1);
  });
});

describe('orientationMatrix', () => {
  // Where the stored image's top-left and top-right corners must land, read
  // from the EXIF definition of each value ("row 0 is the visual right side …").
  const W = 300, H = 400;
  const TL = [0, H], TR = [W, H], BL = [0, 0], BR = [W, 0];
  const expected: Record<number, [number[], number[]]> = {
    1: [TL, TR], 2: [TR, TL], 3: [BR, BL], 4: [BL, BR], 5: [TL, BL], 6: [TR, BR], 7: [BR, TR], 8: [BL, TL],
  };
  const apply = (m: number[], u: number, v: number) => [m[0]! * u + m[2]! * v + m[4]!, m[1]! * u + m[3]! * v + m[5]!];
  for (let o = 1; o <= 8; o++) {
    it(`orientation ${o} puts the stored corners where EXIF says`, () => {
      const m = orientationMatrix(o, W, H);
      expect(apply(m, 0, 1)).toEqual(expected[o]![0]);
      expect(apply(m, 1, 1)).toEqual(expected[o]![1]);
    });
  }
});

describe('imagesToPdf applies EXIF orientation', () => {
  const pageOf = async (jpeg: Uint8Array) => {
    const doc = await PDFDocument.load(await api.imagesToPdf([{ name: 'p.jpg', kind: 'jpg', bytes: ab(jpeg) }]));
    return doc.getPage(0).getSize();
  };
  it('keeps an unrotated landscape photo landscape', async () => {
    const { width, height } = await pageOf(fakeJpeg(400, 300));
    expect(width).toBeCloseTo(792);
    expect(height).toBeCloseTo(594);
  });
  it('turns an Orientation 6 photo (stored landscape) into a portrait page', async () => {
    const { width, height } = await pageOf(fakeJpeg(400, 300, 6));
    expect(width).toBeCloseTo(594);
    expect(height).toBeCloseTo(792);
  });
  it('keeps Orientation 3 (upside down) landscape', async () => {
    const { width, height } = await pageOf(fakeJpeg(400, 300, 3));
    expect(width).toBeGreaterThan(height);
  });
});
