import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { MAX_IMAGE_PIXELS, crc32, exportSize, jpegWithDpi, pngWithDpi } from './imageDpi';
import { zipBuilder } from './zipStream';

describe('export size', () => {
  it('gives a Letter page a long edge of 3300 px at 300 dpi', () => {
    expect(exportSize(612, 792, 300)).toEqual({ longPx: 3300, dpi: 300, capped: false });
  });
  it('lowers the resolution of a page too big to draw, and says so', () => {
    const a0 = exportSize(2384, 3370, 300); // A0
    expect(a0.capped).toBe(true);
    const shortPx = (a0.longPx * 2384) / 3370;
    expect(a0.longPx * shortPx).toBeLessThanOrEqual(MAX_IMAGE_PIXELS);
    expect(a0.dpi).toBeLessThan(300);
  });
});

describe('resolution tags', () => {
  it('computes PNG checksums', () => {
    expect(crc32(new TextEncoder().encode('IEND')).toString(16)).toBe('ae426082');
  });

  // Signature, a 1 x 1 IHDR, and IEND (checksums aren't checked by the code under test).
  const png = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89,
    0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
  const chunks = (b: Uint8Array) => {
    const out: string[] = [];
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    for (let at = 8; at < b.length; at += 12 + v.getUint32(at)) out.push(String.fromCharCode(...b.subarray(at + 4, at + 8)));
    return out;
  };

  it('puts a pHYs chunk right after the PNG header, once', () => {
    const tagged = pngWithDpi(png, 300);
    expect(chunks(tagged)).toEqual(['IHDR', 'pHYs', 'IEND']);
    const v = new DataView(tagged.buffer);
    expect(v.getUint32(8 + 25 + 8)).toBe(11811); // 300 dpi in dots per metre
    expect(tagged[8 + 25 + 16]).toBe(1);
    expect(v.getUint32(8 + 25 + 17)).toBe(crc32(tagged.subarray(8 + 25 + 4, 8 + 25 + 17)));
    expect(chunks(pngWithDpi(tagged, 150))).toEqual(['IHDR', 'pHYs', 'IEND']);
  });

  it('sets the JFIF density of a JPEG, adding the header if it is missing', () => {
    const jfif = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
    const tagged = jpegWithDpi(jfif, 200);
    expect([...tagged.subarray(13, 18)]).toEqual([1, 0, 200, 0, 200]);
    expect(tagged).toHaveLength(jfif.length);
    const bare = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const added = jpegWithDpi(bare, 300);
    expect(added).toHaveLength(bare.length + 18);
    expect(String.fromCharCode(...added.subarray(6, 10))).toBe('JFIF');
    expect([...added.subarray(13, 18)]).toEqual([1, 1, 44, 1, 44]);
  });

  it('leaves other files alone', () => {
    const other = new Uint8Array([1, 2, 3, 4, 5]);
    expect(pngWithDpi(other, 300)).toBe(other);
    expect(jpegWithDpi(other, 300)).toBe(other);
  });
});

describe('zip built as it goes', () => {
  it('holds every file, unchanged', async () => {
    const z = zipBuilder();
    const a = new Uint8Array(5000).map((_, i) => i % 251);
    z.add('page-1.png', a);
    z.add('page-2.png', new Uint8Array([7, 8, 9]));
    const blob = z.finish();
    expect(blob.type).toBe('application/zip');
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(files)).toEqual(['page-1.png', 'page-2.png']);
    expect(Buffer.compare(Buffer.from(files['page-1.png']!), Buffer.from(a))).toBe(0);
    expect([...files['page-2.png']!]).toEqual([7, 8, 9]);
  });
});
