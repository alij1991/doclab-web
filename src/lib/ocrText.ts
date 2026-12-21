// What OCR says while it works and when it's done, and which pages it reads.
// Pure; unit-tested.
import type { OcrStage } from './ocr';

/**
 * A page needs reading unless it already has real text. A few words, such as
 * a page number or a Bates number stamped on a scan, don't count: below this
 * many letters and digits the page is read.
 */
export const TEXT_ALREADY = 50;

export function needsReading(pageText: string): boolean {
  return (pageText.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < TEXT_ALREADY;
}

export function loadingText(stage: OcrStage, language: string): string {
  if (stage === 'engine') return 'Loading the text reader… The first time, this downloads about 4 MB.';
  if (stage === 'language') return `Loading ${language}…`;
  return 'Starting the text reader…';
}

export function readingText(done: number, total: number): string {
  return total === 1 ? 'Reading the page…' : `Reading pages… ${done} of ${total} done`;
}

export interface OcrSummary {
  /** Pages read. */
  read: number;
  /** Pages in which text was found. */
  withText: number;
  /** Pages skipped because they already had text. */
  hadText: number;
}

const pages = (n: number) => `${n} page${n === 1 ? '' : 's'}`;

/** The outcome. `saved` ends the first sentence once the file is saved (see saveFile's savedNote). */
export function resultText(s: OcrSummary, saved = 'your download should start automatically'): string {
  if (s.read === 0) return 'Every page already has text, so there was nothing to read.';
  if (s.withText === 0) {
    return `No text was found on ${s.read === 1 ? 'the page' : `the ${pages(s.read)}`}. OCR reads printed text: handwriting, drawings and blank pages have none to find.`;
  }
  let msg = `Made ${pages(s.withText)} searchable — ${saved}.`;
  if (s.withText < s.read) msg += ` No text was found on ${pages(s.read - s.withText)}.`;
  if (s.hadText) msg += ` ${pages(s.hadText)} already had text and ${s.hadText === 1 ? 'was' : 'were'} left as ${s.hadText === 1 ? 'it was' : 'they were'}.`;
  return msg;
}
