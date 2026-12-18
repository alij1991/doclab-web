import type { Word } from './pageWords';

// Compare: what the differences between two PDFs' words are called, where
// they are, and the report. The words come from pageWords and the matching
// from compareMatch (in the PDF worker). Pure; unit-tested.

export type { Word } from './pageWords';

/** One difference, as ranges [start, end) of word indices in each file. */
export interface Change {
  kind: 'added' | 'removed' | 'replaced';
  old: [number, number];
  new: [number, number];
}

/** "3 changes: 1 replaced, 1 added, 1 removed." */
export function summaryText(changes: readonly Change[]): string {
  if (changes.length === 0) return 'No differences in the text.';
  const count = (k: Change['kind']) => changes.filter((c) => c.kind === k).length;
  const parts = [
    [count('replaced'), 'replaced'],
    [count('added'), 'added'],
    [count('removed'), 'removed'],
  ].filter(([n]) => n).map(([n, w]) => `${n} ${w}`);
  return `${changes.length} change${changes.length === 1 ? '' : 's'}: ${parts.join(', ')}.`;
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
  if (c.kind === 'added') return `Added “${now}”`;
  if (c.kind === 'removed') return `Removed “${was}”`;
  return `“${was}” became “${now}”`;
}

/** The whole comparison as a plain-text report. */
export function reportText(
  files: { old: string; new: string; oldPages: number; newPages: number },
  oldWords: readonly Word[],
  newWords: readonly Word[],
  changes: readonly Change[],
): string {
  const lines = [
    'DocLab comparison',
    `Original: ${files.old} (${files.oldPages} page${files.oldPages === 1 ? '' : 's'})`,
    `Changed:  ${files.new} (${files.newPages} page${files.newPages === 1 ? '' : 's'})`,
    '',
    summaryText(changes),
  ];
  changes.forEach((c, k) => {
    const p = changePages(c, oldWords, newWords);
    lines.push('', `${k + 1}. Page ${p.old} of the original, page ${p.new} of the changed version`);
    if (c.kind !== 'added') lines.push(`   - ${quote(oldWords, c.old, 2000)}`);
    if (c.kind !== 'removed') lines.push(`   + ${quote(newWords, c.new, 2000)}`);
  });
  return lines.join('\n') + '\n';
}
