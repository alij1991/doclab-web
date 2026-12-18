// Stage 3: Compare. Words are read with their place on the page, matched in
// reading order, and every change is found once, with the pages it is on:
// replaced words, added and removed sentences, a page added in the middle,
// and text running sideways on a turned page.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { PDFDocument, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { changeLine, changePages, quote, reportText, summaryText, type Word } from './compareText';
import { compareWords, wordKey } from './compareMatch';
import { wordsOf } from './pageWords';
import { api } from './pdfOps';
import * as F from '../test/pdfFixtures';

async function wordsOfFile(bytes: Uint8Array): Promise<Word[]> {
  const pdf = await getDocument({ data: bytes.slice(), useWorkerFetch: false, verbosity: 0 }).promise;
  const words: Word[] = [];
  for (let p = 1; p <= pdf.numPages; p++) words.push(...wordsOf((await (await pdf.getPage(p)).getTextContent()).items, p - 1));
  return words;
}

/** A contract in two versions, like the desktop app's QA pair, built in code. */
async function contract(version: 'old' | 'new'): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = (title: string, lines: string[]) => {
    const p = doc.addPage([612, 792]);
    p.drawText(title, { x: 72, y: 720, size: 20, font });
    lines.forEach((l, k) => p.drawText(l, { x: 72, y: 680 - 20 * k, size: 12, font }));
    return p;
  };
  const neu = version === 'new';
  page('Service Agreement', [
    `This agreement starts on ${neu ? 'June' : 'May'} 1, 2026 and runs for twelve months.`,
    "The supplier delivers the goods to the buyer's warehouse in Leeds.",
    `Payment is due within ${neu ? 45 : 30} days of each invoice.`,
    ...(neu ? ['Late payments carry interest at 2% a month.'] : []),
    "Either party may end this agreement with 60 days' notice.",
  ]);
  if (neu) page('Schedule B - Delivery', ['Deliveries arrive on weekdays between 8am and 4pm.']);
  page('Schedule A - Prices', ['Widgets cost 4.50 each.', ...(neu ? [] : ['Gadgets cost 12.00 each.']), 'Prices are fixed for the first year.']);
  const sig = doc.addPage([612, 792]);
  sig.setRotation(degrees(90));
  ['Signatures', 'Signed for the supplier', `Signed for the buyer${neu ? ' and a witness' : ''}`].forEach((l, k) =>
    sig.drawText(l, { x: 100 + 40 * k, y: 72, size: 16, font, rotate: degrees(90) }),
  );
  return doc.save();
}

const EXPECTED = [
  { kind: 'replaced', was: 'May', now: 'June', pages: { old: 1, new: 1 } },
  { kind: 'replaced', was: '30', now: '45', pages: { old: 1, new: 1 } },
  { kind: 'added', was: '', now: 'Late payments carry interest at 2% a month.', pages: { old: 1, new: 1 } },
  { kind: 'added', was: '', now: 'Schedule B - Delivery Deliveries arrive on weekdays between 8am and 4pm.', pages: { old: 1, new: 2 } },
  { kind: 'removed', was: 'Gadgets cost 12.00 each.', now: '', pages: { old: 2, new: 3 } },
  { kind: 'added', was: '', now: 'and a witness', pages: { old: 3, new: 4 } },
];

async function described(oldBytes: Uint8Array, newBytes: Uint8Array) {
  const [a, b] = await Promise.all([wordsOfFile(oldBytes), wordsOfFile(newBytes)]);
  const changes = compareWords(a.map((w) => w.text), b.map((w) => w.text))!;
  return { a, b, changes, list: changes.map((c) => ({ kind: c.kind, was: quote(a, c.old), now: quote(b, c.new), pages: changePages(c, a, b) })) };
}

describe('wordsOf', () => {
  it('splits a run of text into words, numbers and marks, left to right inside it', () => {
    const words = wordsOf([{ str: "Pay 1,000.50 to the buyer's bank, 2% off.", transform: [12, 0, 0, 12, 72, 640], width: 240, height: 12 }], 4);
    expect(words.map((w) => w.text)).toEqual(['Pay', '1,000.50', 'to', 'the', "buyer's", 'bank', ',', '2%', 'off', '.']);
    expect(words.every((w) => w.page === 4)).toBe(true);
    for (let k = 1; k < words.length; k++) expect(words[k]!.box[0]).toBeGreaterThan(words[k - 1]!.box[0]);
    expect(words[0]!.box[0]).toBeCloseTo(72);
    expect(words.at(-1)!.box[2]).toBeCloseTo(312);
    for (const w of words) {
      expect(w.box[1]).toBeCloseTo(640 - 0.22 * 12);
      expect(w.box[3]).toBeCloseTo(640 + 0.9 * 12);
    }
  });

  it('follows text that runs up the page', () => {
    const [a, b] = wordsOf([{ str: 'Signed for', transform: [0, 16, -16, 0, 100, 72], width: 80, height: 16 }], 0);
    expect(a!.box[1]).toBeCloseTo(72);
    expect(b!.box[3]).toBeCloseTo(152);
    expect(b!.box[1]).toBeGreaterThan(a!.box[3] - 1); // the second word is above the first
    expect(a!.box[0]).toBeLessThan(100);
    expect(a!.box[2]).toBeGreaterThan(100 - 1);
  });

  it('skips empty runs', () => {
    expect(wordsOf([{ str: '', transform: [12, 0, 0, 12, 0, 0] }, { str: '   ' }, { foo: 1 }], 0)).toEqual([]);
  });
});

describe('compareWords', () => {
  it('finds each change in a contract once, with its pages', async () => {
    const { list } = await described(await contract('old'), await contract('new'));
    expect(list).toEqual(EXPECTED);
  });

  it('finds the same changes in the desktop app’s QA pair', async (ctx) => {
    const [oldF, newF] = [F.desktopQa('qa-compare-old.pdf'), F.desktopQa('qa-compare-new.pdf')];
    if (!existsSync(oldF) || !existsSync(newF)) return ctx.skip();
    const { list } = await described(new Uint8Array(readFileSync(oldF)), new Uint8Array(readFileSync(newF)));
    expect(list).toEqual(EXPECTED);
  });

  it('matches words whatever their quote marks, dashes or ligatures', () => {
    expect(wordKey('buyer’s')).toBe(wordKey("buyer's"));
    expect(wordKey('ﬁle')).toBe('file');
    expect(compareWords(['“Hi”', '–', 'ﬁne'], ['"Hi"', '-', 'fine'])).toEqual([]);
  });

  it('reports identical files as having no changes', async () => {
    const bytes = await contract('old');
    const { changes } = await described(bytes, bytes);
    expect(changes).toEqual([]);
    expect(summaryText(changes)).toBe('No differences in the text.');
  });

  it('runs in the PDF worker too', () => {
    expect(api.compareWords(['a', 'b', 'c'], ['a', 'x', 'c'])).toEqual([{ kind: 'replaced', old: [1, 2], new: [1, 2] }]);
  });
});

describe('wording', () => {
  it('summarises, describes and reports the changes', async () => {
    const { a, b, changes } = await described(await contract('old'), await contract('new'));
    expect(summaryText(changes)).toBe('6 changes: 2 replaced, 3 added, 1 removed.');
    expect(changeLine(changes[0]!, a, b)).toBe('“May” became “June”');
    expect(changeLine(changes[4]!, a, b)).toBe('Removed “Gadgets cost 12.00 each.”');
    const report = reportText({ old: 'v1.pdf', new: 'v2.pdf', oldPages: 3, newPages: 4 }, a, b, changes);
    expect(report).toContain('Original: v1.pdf (3 pages)');
    expect(report).toContain('5. Page 2 of the original, page 3 of the changed version\n   - Gadgets cost 12.00 each.');
    expect(report).toContain('   + and a witness');
  });

  it('cuts long quotes', () => {
    const words = Array.from({ length: 100 }, (_, k): Word => ({ text: `word${k}`, page: 0, box: [0, 0, 1, 1], gap: true }));
    const q = quote(words, [0, 100], 40);
    expect(q.length).toBe(40);
    expect(q.endsWith('…')).toBe(true);
  });
});
