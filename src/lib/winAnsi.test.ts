import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { isWinAnsi, unsupportedChars, winAnsiCodePoints } from './winAnsi';

describe('WinAnsi check', () => {
  it('accepts exactly the characters pdf-lib’s Helvetica can write', async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const pdfLib = [...font.getCharacterSet()].sort((a, b) => a - b);
    expect(winAnsiCodePoints()).toEqual(pdfLib);
    for (let cp = 0; cp < 0x3000; cp++) expect(isWinAnsi(cp)).toBe(pdfLib.includes(cp));
  });

  it('lists each unwritable character once, in order', () => {
    expect(unsupportedChars('Привет мир')).toEqual(['П', 'р', 'и', 'в', 'е', 'т', 'м']);
    expect(unsupportedChars('naïve café – €5 “ok”')).toEqual([]);
    expect(unsupportedChars('hi 😀')).toEqual(['😀']);
  });
});
