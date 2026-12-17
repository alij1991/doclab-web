// The text DocLab writes into PDFs uses the standard Helvetica fonts, which
// can only encode the WinAnsi (Windows-1252) character set. pdf-lib silently
// writes "?" for anything else ("Привет" became "??????" while the preview
// looked right), so every place that writes text checks first and refuses
// with a clear message instead. Pure; shared by the UI and the worker.

/** Code points WinAnsi can encode beyond ASCII and Latin-1 (its 0x80–0x9F block). */
const EXTRAS = [
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017d, 0x2018,
  0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
];
const EXTRA_SET = new Set(EXTRAS);

export function isWinAnsi(codePoint: number): boolean {
  return (codePoint >= 0x20 && codePoint <= 0x7e) || (codePoint >= 0xa0 && codePoint <= 0xff) || EXTRA_SET.has(codePoint);
}

/** Distinct characters in `text` that cannot be written, in order of appearance. */
export function unsupportedChars(text: string): string[] {
  const seen = new Set<string>();
  for (const ch of text) {
    if (!isWinAnsi(ch.codePointAt(0)!)) seen.add(ch);
  }
  return [...seen];
}

/** null when the text can be written as typed; otherwise a message to show. */
export function textProblem(text: string): string | null {
  const bad = unsupportedChars(text);
  if (bad.length === 0) return null;
  const shown = bad.slice(0, 6).map((c) => (c.trim() ? c : `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`));
  const more = bad.length > 6 ? ` and ${bad.length - 6} more` : '';
  return `DocLab can't write ${bad.length === 1 ? 'this character' : 'these characters'} into a PDF yet: ${shown.join(' ')}${more}. For now, text can use Latin letters, digits and common symbols only.`;
}

/** Every code point isWinAnsi accepts (for the test that pins it to pdf-lib). */
export function winAnsiCodePoints(): number[] {
  const out: number[] = [];
  for (let c = 0x20; c <= 0x7e; c++) out.push(c);
  for (let c = 0xa0; c <= 0xff; c++) out.push(c);
  return [...out, ...EXTRAS].sort((a, b) => a - b);
}
