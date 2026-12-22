// The characters the standard Helvetica fonts can write: the WinAnsi
// (Windows-1252) set. pdf-lib silently writes "?" for anything else
// ("Привет" once became "??????" while the preview looked right), so text
// outside this set is written with a bundled Noto font instead, or refused
// with a message when no font has it (scriptFonts.ts). Pure; shared by the
// page and the worker.

/** Code points WinAnsi can encode beyond ASCII and Latin-1 (its 0x80–0x9F block). */
const EXTRAS = [
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017d, 0x2018,
  0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
];
const EXTRA_SET = new Set(EXTRAS);

export function isWinAnsi(codePoint: number): boolean {
  return (codePoint >= 0x20 && codePoint <= 0x7e) || (codePoint >= 0xa0 && codePoint <= 0xff) || EXTRA_SET.has(codePoint);
}

/** Distinct characters in `text` that Helvetica cannot write, in order of appearance. */
export function unsupportedChars(text: string): string[] {
  const seen = new Set<string>();
  for (const ch of text) {
    if (!isWinAnsi(ch.codePointAt(0)!)) seen.add(ch);
  }
  return [...seen];
}

/** Every code point isWinAnsi accepts (for the test that pins it to pdf-lib). */
export function winAnsiCodePoints(): number[] {
  const out: number[] = [];
  for (let c = 0x20; c <= 0x7e; c++) out.push(c);
  for (let c = 0xa0; c <= 0xff; c++) out.push(c);
  return [...out, ...EXTRAS].sort((a, b) => a - b);
}
