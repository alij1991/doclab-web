import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { isWinAnsi, textProblem, unsupportedChars, winAnsiCodePoints } from './winAnsi';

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

  it('explains the refusal, and names invisible characters by code', () => {
    expect(textProblem('Signed, A. Writer')).toBeNull();
    expect(textProblem('Привет')).toContain('П р и в е т');
    expect(textProblem('a\tb')).toContain('U+0009');
    expect(textProblem('日本語の文字です')).toMatch(/ and 2 more\. For now/);
  });
});
