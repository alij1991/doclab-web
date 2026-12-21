// The worker's fonts: chosen by script, embedded with only the characters
// used, checked against the font itself. The files come from public/fonts on
// disk (src/test/fonts.ts).
import { describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { TextFonts } from './embedFonts';

// Parsing the Chinese, Japanese and Korean fonts takes a moment, more on CI.
const SLOW = 30_000;

describe('fonts for a document', () => {
  it('uses Helvetica, embedding nothing, for Windows-1252 text', async () => {
    const doc = await PDFDocument.create();
    const fonts = new TextFonts(doc, []);
    await fonts.prepare(['Hello', 'café']);
    expect(fonts.font('Hello').name).toBe('Helvetica');
    expect(fonts.standard('café')).toBe(true);
  });

  it('embeds Noto Sans, Regular or Bold, for Cyrillic', async () => {
    const doc = await PDFDocument.create();
    const fonts = new TextFonts(doc, []);
    await fonts.prepare(['Привет'], true);
    await fonts.prepare(['Привет']);
    expect(fonts.font('Привет', true).name).toMatch(/NotoSans-Bold$/);
    expect(fonts.font('Привет').name).toMatch(/NotoSans-Regular$/);
    expect(fonts.width('Привет', 10)).toBeGreaterThan(20);
  });

  it('falls back to Simplified Chinese for an ideograph the first choice lacks', async () => {
    const doc = await PDFDocument.create();
    const fonts = new TextFonts(doc, ['ja']);
    await fonts.prepare(['東京', '专业']); // 专 is only in the Simplified Chinese edition
    expect(fonts.font('東京').name).toMatch(/NotoSansJP/);
    expect(fonts.font('专业').name).toMatch(/NotoSansSC/);
    // A text with characters every prepared font has needs nothing new.
    expect(fonts.font('東京 2').name).toMatch(/NotoSansJP/);
  }, SLOW);

  it('says which characters no font has, even when the page let them through', async () => {
    const doc = await PDFDocument.create();
    const fonts = new TextFonts(doc, []);
    await expect(fonts.prepare(['新字 鿰'])).rejects.toThrow("DocLab's fonts don't have this character: 鿰.");
  }, SLOW);

  it('refuses scripts it has no font for with the page’s own message', async () => {
    const fonts = new TextFonts(await PDFDocument.create(), []);
    await expect(fonts.prepare(['مرحبا'])).rejects.toThrow(/can't write these characters into a PDF yet/);
  });

  it('asks for a text to be prepared before its font is used', async () => {
    const fonts = new TextFonts(await PDFDocument.create(), []);
    expect(() => fonts.font('Привет')).toThrow(/No font was prepared/);
  });

  it('embeds only the characters used', async () => {
    const doc = await PDFDocument.create();
    const fonts = new TextFonts(doc, []);
    await fonts.prepare(['日本語']);
    doc.addPage().drawText('日本語', { x: 10, y: 10, size: 12, font: fonts.font('日本語') });
    const bytes = await doc.save();
    expect(bytes.byteLength).toBeLessThan(60_000); // the whole font is 8 MB
  }, SLOW);
});
