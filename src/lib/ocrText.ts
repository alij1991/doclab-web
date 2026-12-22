// What OCR says while it works and when it's done, and which pages it reads.
// Pure; unit-tested.
import { ocr as en } from '../i18n/en/editor.json';
import { section } from '../i18n/text';
import type { OcrStage } from './ocr';
import { savedNote } from './saveFile';

const t = section('ocr', en);

/**
 * A page needs reading unless it already has real text. A few words, such as
 * a page number or a Bates number stamped on a scan, don't count: below this
 * many letters and digits the page is read.
 */
export const TEXT_ALREADY = 50;

export function needsReading(pageText: string): boolean {
  return (pageText.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < TEXT_ALREADY;
}

/** The language picked in a menu, in the page's own language: "French" of "French · Français". */
export const chosenLanguage = (menu: HTMLSelectElement): string => menu.selectedOptions[0]?.textContent?.split(' · ')[0] ?? t('theLanguage');

export function loadingText(stage: OcrStage, language: string): string {
  if (stage === 'engine') return t('loading');
  if (stage === 'language') return t('loadingLanguage', { language });
  return t('starting');
}

export function readingText(done: number, total: number): string {
  return total === 1 ? t('readingOne') : t('reading', { done, total });
}

export interface OcrSummary {
  /** Pages read. */
  read: number;
  /** Pages in which text was found. */
  withText: number;
  /** Pages skipped because they already had text. */
  hadText: number;
}

/** The outcome. `saved` ends the first sentence once the file is saved (see saveFile's savedNote). */
export function resultText(s: OcrSummary, saved = savedNote({ picked: false, name: '' })): string {
  if (s.read === 0) return t('nothingToRead');
  if (s.withText === 0) return t('noText', { n: s.read });
  const parts = [t('done', { n: s.withText, saved })];
  if (s.withText < s.read) parts.push(t('someEmpty', { n: s.read - s.withText }));
  if (s.hadText) parts.push(t('hadText', { n: s.hadText }));
  return parts.join(' ');
}
