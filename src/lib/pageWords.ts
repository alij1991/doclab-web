// The words of a PDF page with an estimate of where each sits on it, from
// pdf.js text items, so Compare can highlight a change on the page. Pure;
// unit-tested (compare.test.ts).

/** A word, number or punctuation mark, with its box on its page in PDF user space. */
export interface Word {
  text: string;
  /** 0-based page index. */
  page: number;
  box: [number, number, number, number];
  /** Space (or a new run of text) comes before it, so quotes can put the spaces back. */
  gap: boolean;
}

// Letters and digits stay together with the marks inside them (4.50, 1,000,
// 2026-05-01, buyer's, e-mail, 8am, 2%); other marks stand alone.
export const TOKEN = /[\p{L}\p{N}\p{M}]+(?:[.,:/'’-][\p{L}\p{N}\p{M}]+)*%?|[^\s\p{L}\p{N}\p{M}]/gu;

/** Rough advance of a character, as a share of the font size, to place words inside a run of text. */
function charWidth(ch: string): number {
  if (ch === ' ') return 0.28;
  if ("iljtfr.,;:!|'’()[]".includes(ch)) return 0.3;
  if ('mwMW@'.includes(ch)) return 0.85;
  if (/\p{Lu}/u.test(ch)) return 0.67;
  if (/\p{N}/u.test(ch)) return 0.55;
  return 0.52;
}

interface TextItemLike { str?: string; transform?: number[]; width?: number; height?: number }

/** The words of one page, from pdf.js text items (getTextContent().items). */
export function wordsOf(items: readonly unknown[], page: number): Word[] {
  const out: Word[] = [];
  for (const raw of items) {
    const it = raw as TextItemLike;
    const s = it.str;
    const t = it.transform;
    if (!s || !s.trim() || !t || t.length < 6) continue;
    const [a, b, c, d, e, f] = t as [number, number, number, number, number, number];
    const along = Math.hypot(a, b) || 1;
    const up = Math.hypot(c, d) || 1;
    const fs = Math.hypot(c, d) || it.height || 10;
    const [ux, uy, vx, vy] = [a / along, b / along, c / up, d / up];
    const width = it.width && it.width > 0 ? it.width : fs * 0.5 * s.length;
    const cum = new Float64Array(s.length + 1);
    for (let i = 0; i < s.length; i++) cum[i + 1] = cum[i]! + charWidth(s[i]!);
    const total = cum[s.length]! || 1;
    for (const m of s.matchAll(TOKEN)) {
      const i0 = m.index ?? 0;
      const i1 = i0 + m[0].length;
      const t0 = (cum[i0]! / total) * width;
      const t1 = (cum[i1]! / total) * width;
      const xs: number[] = [];
      const ys: number[] = [];
      for (const [s1, s2] of [[t0, -0.22], [t1, -0.22], [t0, 0.9], [t1, 0.9]] as const) {
        xs.push(e + ux * s1 + vx * s2 * fs);
        ys.push(f + uy * s1 + vy * s2 * fs);
      }
      out.push({
        text: m[0],
        page,
        box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
        gap: i0 === 0 || /\s/.test(s[i0 - 1]!),
      });
    }
  }
  return out;
}
