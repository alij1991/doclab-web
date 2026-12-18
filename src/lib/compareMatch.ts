import { diffArrays } from 'diff';
import type { Change } from './compareText';

// Compare: two lists of words matched in reading order, with jsdiff's Myers
// algorithm. Runs in the PDF worker, so the library stays out of the pages'
// own scripts. Pure; unit-tested (compare.test.ts).

/** How two words are matched: same letters, whatever the quote marks, dashes or ligatures. */
export function wordKey(w: string): string {
  return w.normalize('NFKC').replace(/[‘’‛′]/g, "'").replace(/[“”„″]/g, '"').replace(/[‐‑‒–—]/g, '-');
}

const SENTENCE_END = /^[.!?:;]$/;
const CAPITAL = /^\p{Lu}/u;

/**
 * An added or removed run next to equal words can often sit a few words
 * earlier or later at the same cost: "notice. [Schedule B … 4pm.] Schedule A"
 * is also "notice. Schedule [B … 4pm. Schedule] A". Move each such run to the
 * place where it reads best: after a sentence end, starting with a capital,
 * ending with a full stop. Ties keep the matcher's choice.
 */
function slideToSentences(changes: Change[], ka: readonly string[], kb: readonly string[]): void {
  changes.forEach((c, n) => {
    if (c.kind === 'replaced') return;
    const own = c.kind === 'added' ? 'new' : 'old';
    const other = own === 'new' ? 'old' : 'new';
    const words = own === 'new' ? kb : ka;
    const [s, e] = c[own];
    const lo = n > 0 ? changes[n - 1]![own][1] : 0;
    const hi = n + 1 < changes.length ? changes[n + 1]![own][0] : words.length;
    const score = (d: number) => {
      const before = words[s + d - 1];
      return (before === undefined || SENTENCE_END.test(before) ? 1 : 0) + (CAPITAL.test(words[s + d]!) ? 1 : 0) + (SENTENCE_END.test(words[e + d - 1]!) ? 1 : 0);
    };
    let best = 0;
    let bestScore = score(0);
    for (let d = -1; s + d >= lo && words[s + d] === words[e + d]; d--) {
      if (score(d) > bestScore) { best = d; bestScore = score(d); }
    }
    for (let d = 1; e + d - 1 < hi && words[s + d - 1] === words[e + d - 1]; d++) {
      if (score(d) > bestScore) { best = d; bestScore = score(d); }
    }
    if (best) {
      c[own] = [s + best, e + best];
      c[other] = [c[other][0] + best, c[other][1] + best];
    }
  });
}

/** The differences between two lists of words, or null when they are too different to match in time. */
export function compareWords(a: readonly string[], b: readonly string[], timeoutMs = 10_000): Change[] | null {
  const ka = a.map(wordKey);
  const kb = b.map(wordKey);
  const parts = diffArrays(ka, kb, { timeout: timeoutMs });
  if (!parts) return null;
  const changes: Change[] = [];
  let i = 0;
  let j = 0;
  const add = (kind: Change['kind'], o: [number, number], n: [number, number]) => {
    const last = changes.at(-1);
    // A removal and an addition at the same place are one replacement.
    if (last && last.old[1] === o[0] && last.new[1] === n[0]) {
      last.old = [last.old[0], o[1]];
      last.new = [last.new[0], n[1]];
      last.kind = last.old[0] === last.old[1] ? 'added' : last.new[0] === last.new[1] ? 'removed' : 'replaced';
      return;
    }
    changes.push({ kind, old: o, new: n });
  };
  for (const p of parts) {
    const n = p.count ?? p.value.length;
    if (p.added) { add('added', [i, i], [j, j + n]); j += n; }
    else if (p.removed) { add('removed', [i, i + n], [j, j]); i += n; }
    else { i += n; j += n; }
  }
  slideToSentences(changes, ka, kb);
  return changes;
}
