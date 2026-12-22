// Stage 3: PDF to text. Lines and pages must come out in order, with the
// clean-up rules of pageText(), for what pdf.js really returns.
import { describe, expect, it } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { StandardFonts } from '@cantoo/pdf-lib';
import { joinPages, pageText } from './textExtract';

const marker = (page: number) => `--- Page ${page} ---`;
import * as F from '../test/pdfFixtures';

describe('pageText', () => {
  it('joins items, breaks lines at hasEOL, trims and squeezes blank lines', () => {
    const items = [
      { str: 'Hello', hasEOL: false }, { str: ' ', hasEOL: false }, { str: 'world  ', hasEOL: true },
      { type: 'beginMarkedContent' }, { str: '', hasEOL: true }, { str: '', hasEOL: true }, { str: '', hasEOL: true },
      { str: 'Next', hasEOL: false },
    ];
    expect(pageText(items)).toBe('Hello world\n\nNext');
  });

  it('reads real pages in order with pdf.js', async () => {
    const doc = await F.plain(2, 'Chapter');
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.getPage(0).drawText('Second line', { x: 72, y: 660, size: 14, font });
    const bytes = await doc.save();
    const pdf = await getDocument({ data: bytes, useWorkerFetch: false, verbosity: 0 }).promise;
    const pages: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) pages.push(pageText((await (await pdf.getPage(i)).getTextContent()).items));
    expect(pages[0]).toBe('Chapter 1\nSecond line');
    expect(joinPages(pages)).toBe('Chapter 1\nSecond line\n\nChapter 2\n');
    expect(joinPages(pages, marker)).toBe('--- Page 1 ---\nChapter 1\nSecond line\n\n--- Page 2 ---\nChapter 2\n');
  });

  it('skips empty pages unless page markers are on, and gives "" for no text at all', () => {
    expect(joinPages(['a', '', 'c'])).toBe('a\n\nc\n');
    expect(joinPages(['a', ''], marker)).toBe('--- Page 1 ---\na\n\n--- Page 2 ---\n');
    expect(joinPages(['', ''])).toBe('');
  });
});
