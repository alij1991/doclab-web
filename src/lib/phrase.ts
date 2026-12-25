// Finding words in a text the way Redact's search does. Used by the page, which
// marks them, and by the PDF worker, which blacks them out where no page shows
// them. Pure; unit-tested (redact.test.ts).
import { TOKEN } from './pageWords';

/** A word as compared: one form for quotes, dashes and compatibility characters, in lower case. */
export function normToken(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’‚‛′`´]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐‑‒–—―−]/g, '-');
}

export function tokens(text: string): string[] {
  return [...text.matchAll(TOKEN)].map((m) => normToken(m[0]));
}

/** Whether `text` still contains `phrase`, compared word by word as the search does. */
export function stillContains(text: string, phrase: string): boolean {
  const want = tokens(phrase);
  if (want.length === 0) return false;
  const have = tokens(text);
  for (let i = 0; i + want.length <= have.length; i++) {
    let k = 0;
    while (k < want.length && have[i + k] === want[k]) k++;
    if (k === want.length) return true;
  }
  return false;
}

/** Letters and digits alone. */
const PLAIN = /[\p{L}\p{N}\p{M}]+/gu;

/**
 * `text` with every mention of `phrase` blacked out. For what is beside the
 * text of a page: answers, comments, addresses. There, "Jane Example" is also
 * jane-example, jane_example and janeexample, so any mark or none may stand
 * between the words.
 */
export function blackOut(text: string, phrase: string): string {
  // Marks count when the phrase begins or ends with one: "C++" is not "C".
  const kind = /^[\p{L}\p{N}](?:.*[\p{L}\p{N}\p{M}])?$/su.test(phrase.trim()) ? PLAIN : TOKEN;
  const want = [...phrase.matchAll(kind)].map((m) => normToken(m[0]));
  const oneWord = want.join('');
  const have = [...text.matchAll(kind)];
  const words = have.map((m) => normToken(m[0]));
  let out = '';
  let end = 0;
  for (let i = 0; want.length && i < have.length; i++) {
    const count = words[i] === oneWord ? 1 : want.every((word, k) => words[i + k] === word) ? want.length : 0;
    if (!count) continue;
    const last = have[i + count - 1]!;
    out += `${text.slice(end, have[i]!.index)}███`;
    end = last.index + last[0].length;
    i += count - 1;
  }
  return out + text.slice(end);
}

export const mentions = (text: string, phrase: string): boolean => blackOut(text, phrase) !== text;

/** An address as people read it: "Jane%20Example" is Jane Example. */
export function readAddress(address: string): string {
  try { return decodeURIComponent(address); } catch { return address; }
}
