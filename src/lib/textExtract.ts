// Plain text from pdf.js text content, for the "To text" export. Pure, so the
// Node tests can feed it what pdf.js returns for real files.

/** The parts of a pdf.js text item this needs (marked-content items have no `str`). */
interface TextBit { str: string; hasEOL?: boolean }

const isBit = (x: unknown): x is TextBit => typeof x === 'object' && x !== null && typeof (x as TextBit).str === 'string';

/** One page's text: pdf.js items in reading order, a line break wherever pdf.js saw a line end. */
export function pageText(items: readonly unknown[]): string {
  let out = '';
  for (const it of items) {
    if (!isBit(it)) continue;
    out += it.str;
    if (it.hasEOL) out += '\n';
  }
  return out
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n') // no trailing spaces
    .replace(/\n{3,}/g, '\n\n') // at most one blank line in a row
    .trim();
}

/** The whole file's text. Pages are separated by a blank line, or by the
 *  line `marker` gives for each ("--- Page 1 ---", numbered as listed). */
export function joinPages(pages: readonly string[], marker?: (page: number) => string): string {
  const parts = marker ? pages.map((t, i) => `${marker(i + 1)}\n${t}`.trimEnd()) : pages.filter((t) => t);
  return parts.length ? parts.join('\n\n') + '\n' : '';
}
