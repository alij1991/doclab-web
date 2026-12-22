import { files as enFiles } from '../i18n/en/common.json';
import { changes as en } from '../i18n/en/compare.json';
import { section } from '../i18n/text';
import type { Word } from './pageWords';

// Compare: what the differences between two PDFs' words are called, where
// they are, and the report. The words come from pageWords and the matching
// from compareMatch (in the PDF worker). Pure; unit-tested.

export type { Word } from './pageWords';

const t = section('changes', en);
const fileText = section('files', enFiles);

/** One difference, as ranges [start, end) of word indices in each file. */
export interface Change {
  kind: 'added' | 'removed' | 'replaced';
  old: [number, number];
  new: [number, number];
}

/** "3 changes: 1 replaced, 1 added, 1 removed." */
export function summaryText(changes: readonly Change[]): string {
  if (changes.length === 0) return t('none');
  const kinds = (['replaced', 'added', 'removed'] as const)
    .map((kind) => ({ kind, n: changes.filter((c) => c.kind === kind).length }))
    .filter(({ n }) => n)
    .map(({ kind, n }) => t(kind, { n }));
  return t('count', { n: changes.length, kinds: kinds.join(', ') });
}

/** The 1-based page each side of a change is on (for an insertion, where it goes). */
export function changePages(c: Change, oldWords: readonly Word[], newWords: readonly Word[]): { old: number; new: number } {
  const at = (words: readonly Word[], [s, e]: [number, number]) => (words[s < e ? s : Math.max(0, s - 1)]?.page ?? 0) + 1;
  return { old: at(oldWords, c.old), new: at(newWords, c.new) };
}

/** The words of a range as readable text, spaced as in the file, cut to `max` characters. */
export function quote(words: readonly Word[], [s, e]: [number, number], max = 140): string {
  let out = '';
  for (let k = s; k < e; k++) {
    const w = words[k]!;
    out += (out && w.gap ? ' ' : '') + w.text;
    if (out.length > max) return out.slice(0, max - 1).trimEnd() + '…';
  }
  return out;
}

/** One line describing a change, for the list and the report. */
export function changeLine(c: Change, oldWords: readonly Word[], newWords: readonly Word[]): string {
  const was = quote(oldWords, c.old);
  const now = quote(newWords, c.new);
  if (c.kind === 'added') return t('lineAdded', { now });
  if (c.kind === 'removed') return t('lineRemoved', { was });
  return t('lineReplaced', { was, now });
}

/** The whole comparison as a plain-text report. */
export function reportText(
  files: { old: string; new: string; oldPages: number; newPages: number },
  oldWords: readonly Word[],
  newWords: readonly Word[],
  changes: readonly Change[],
): string {
  const lines = [
    t('reportTitle'),
    t('reportOriginal', { name: files.old, pages: fileText('pages', { n: files.oldPages }) }),
    t('reportChanged', { name: files.new, pages: fileText('pages', { n: files.newPages }) }),
    '',
    summaryText(changes),
  ];
  changes.forEach((c, k) => {
    const p = changePages(c, oldWords, newWords);
    lines.push('', `${k + 1}. ${t('reportWhere', p)}`);
    if (c.kind !== 'added') lines.push(`   - ${quote(oldWords, c.old, 2000)}`);
    if (c.kind !== 'removed') lines.push(`   + ${quote(newWords, c.new, 2000)}`);
  });
  return lines.join('\n') + '\n';
}
