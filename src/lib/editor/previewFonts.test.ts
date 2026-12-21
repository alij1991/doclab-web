import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A stand-in for the browser's FontFace and document.fonts.
let faces: { family: string; source: string; settle: (ok: boolean) => void }[] = [];
class FakeFace {
  family: string;
  source: string;
  private done!: Promise<void>;
  private settle!: (ok: boolean) => void;
  constructor(family: string, source: string) {
    this.family = family;
    this.source = source;
    this.done = new Promise<void>((resolve, reject) => { this.settle = (ok) => (ok ? resolve() : reject(new Error('offline'))); });
    faces.push({ family, source, settle: (ok) => this.settle(ok) });
  }
  load() { return this.done; }
}

async function fresh() {
  vi.resetModules();
  return import('./previewFonts');
}

describe('preview fonts', () => {
  beforeEach(() => {
    faces = [];
    vi.stubGlobal('FontFace', FakeFace);
    vi.stubGlobal('document', { fonts: { add: vi.fn(), delete: vi.fn() } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the Helvetica stand-ins for text Helvetica writes, loading nothing', async () => {
    const { previewFont } = await fresh();
    expect(previewFont('Draft – “privé”', 24)).toBe('24px Helvetica, Arial, sans-serif');
    expect(previewFont('Draft', 24, true)).toBe('bold 24px Helvetica, Arial, sans-serif');
    expect(faces).toEqual([]);
  });

  it('loads the Noto font the PDF uses from this site, once, and redraws when it is ready', async () => {
    const { previewFont, onPreviewFont } = await fresh();
    const redraw = vi.fn();
    onPreviewFont(redraw);
    expect(previewFont('Привет', 24)).toBe('24px Helvetica, Arial, sans-serif'); // until it has loaded
    expect(previewFont('Мир', 12)).toBe('12px Helvetica, Arial, sans-serif');
    expect(faces.map((f) => [f.family, f.source])).toEqual([['DocLab NotoSans-Regular', 'url("/fonts/NotoSans-Regular.ttf")']]);
    faces[0]!.settle(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(redraw).toHaveBeenCalledTimes(1);
    expect(previewFont('Привет', 24)).toBe('24px "DocLab NotoSans-Regular", Helvetica, Arial, sans-serif');
  });

  it('uses Noto Sans Bold for bold, and the regular weight for Chinese, Japanese and Korean, never a made-up bold', async () => {
    const { previewFont } = await fresh();
    previewFont('ЧЕРНОВИК', 40, true);
    previewFont('下書き', 40, true);
    expect(faces.map((f) => f.family)).toEqual(['DocLab NotoSans-Bold', 'DocLab NotoSansJP-Regular']);
    for (const f of faces) f.settle(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(previewFont('ЧЕРНОВИК', 40, true)).toBe('40px "DocLab NotoSans-Bold", Helvetica, Arial, sans-serif');
    expect(previewFont('下書き', 40, true)).toBe('40px "DocLab NotoSansJP-Regular", Helvetica, Arial, sans-serif');
  });

  it('keeps the stand-ins when a font cannot load, without asking again', async () => {
    const { previewFont } = await fresh();
    previewFont('Привет', 24);
    faces[0]!.settle(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(previewFont('Привет', 24)).toBe('24px Helvetica, Arial, sans-serif');
    expect(faces).toHaveLength(1);
  });

  it('works where the browser has no FontFace, with the stand-ins', async () => {
    vi.stubGlobal('FontFace', undefined);
    const { previewFont } = await fresh();
    expect(previewFont('Привет', 24)).toBe('24px Helvetica, Arial, sans-serif');
  });
});
