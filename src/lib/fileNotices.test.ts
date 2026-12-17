import { describe, expect, it } from 'vitest';
import { joinList, lossNotice, openProblemMessage, MERGE_WORDING, SPLIT_WORDING } from './fileNotices';

describe('lossNotice', () => {
  it('returns null when nothing is lost', () => {
    expect(lossNotice([])).toBeNull();
  });

  it('names every lost structure, most consequential first', () => {
    expect(lossNotice(['attachments', 'bookmarks', 'forms'])).toBe(
      "Heads up: the file you download won't keep this PDF's fillable form fields, bookmarks and attached files.",
    );
  });

  it('adds a separate sentence for links that jump inside the file', () => {
    expect(lossNotice(['internalLinks', 'bookmarks'])).toBe(
      "Heads up: the file you download won't keep this PDF's bookmarks. Links that jump to another page may stop working.",
    );
    expect(lossNotice(['internalLinks'])).toBe(
      'Heads up: in the file you download, links that jump to another page may stop working.',
    );
  });

  it('uses tool-specific wording for Merge and Split', () => {
    expect(lossNotice(['tags'], MERGE_WORDING)).toBe("Heads up: the merged file won't keep your PDFs' accessibility tags.");
    expect(lossNotice(['openPassword', 'forms'])).toBe(
      "Heads up: the file you download won't keep this PDF's password protection and fillable form fields.",
    );
    expect(lossNotice(['restrictions'], SPLIT_WORDING)).toBe(
      "Heads up: the files you download won't keep this PDF's password restrictions.",
    );
  });

  it('never repeats an item', () => {
    expect(lossNotice(['forms', 'forms'])).toBe("Heads up: the file you download won't keep this PDF's fillable form fields.");
  });
});

describe('openProblemMessage', () => {
  it('names the file and says what to do', () => {
    const m = openProblemMessage('password', 'tax.pdf');
    expect(m).toContain('“tax.pdf”');
    expect(m).toContain('Type it to open the file');
    expect(openProblemMessage('wrongPassword', 'tax.pdf')).toContain("didn't open “tax.pdf”");
    expect(openProblemMessage('certificate')).toContain('digital certificate');
    expect(openProblemMessage('damaged')).toMatch(/^This file looks damaged/);
    expect(openProblemMessage('notPdf')).toContain("isn't a PDF");
    expect(openProblemMessage('empty')).toContain('0 bytes');
  });
  it('never uses the old catch-all wording', () => {
    for (const p of ['password', 'wrongPassword', 'certificate', 'damaged', 'notPdf', 'empty'] as const) {
      expect(openProblemMessage(p)).not.toMatch(/encrypted or damaged/);
    }
  });
});

describe('joinList', () => {
  it('joins with commas and "and"', () => {
    expect(joinList([])).toBe('');
    expect(joinList(['a'])).toBe('a');
    expect(joinList(['a', 'b'])).toBe('a and b');
    expect(joinList(['a', 'b', 'c'])).toBe('a, b and c');
  });
});
