// Which font writes a piece of text into a PDF. The standard Helvetica, which
// every PDF reader has, writes the Windows-1252 characters (winAnsi.ts), and
// nothing is embedded for it. Anything else is written with a bundled Noto
// font (public/fonts, SIL Open Font License, which DocLab allows for fonts
// only), embedded with just the characters used: Noto Sans for Latin, Greek
// and Cyrillic beyond Windows-1252, and one of four Noto Sans CJK fonts for
// Chinese, Japanese and Korean, picked by the text's own script, then the
// visitor's language. One font writes a whole piece of text.
//
// Arabic, Hebrew and the scripts of South and South-East Asia need right-to-
// left ordering or shaping that DocLab doesn't do yet, so text in them is
// refused with a message, as is anything no font has (emoji).
//
// Pure: the page checks typed text with it before anything is fetched, and
// the PDF worker (embedFonts.ts) chooses with it, checking the exact font.
import { CJK_COMMON, NOTO_SANS } from './fontCoverage';
import { isWinAnsi } from './winAnsi';

/** A font that can write a whole piece of text. */
export type Family = 'helvetica' | 'noto' | CjkFamily;
/** Noto Sans CJK, in its Simplified Chinese, Traditional Chinese, Japanese and Korean editions. */
export type CjkFamily = 'sc' | 'tc' | 'jp' | 'kr';

/** Where the bundled fonts are served from (this site; fetched the first time they are needed). */
export const FONT_DIR = '/fonts/';
/** The bundled font files. Chinese, Japanese and Korean have no bold here: their regular weight is used. */
export const FONT_FILES = {
  noto: 'NotoSans-Regular.ttf',
  notoBold: 'NotoSans-Bold.ttf',
  sc: 'NotoSansSC-Regular.otf',
  tc: 'NotoSansTC-Regular.otf',
  jp: 'NotoSansJP-Regular.otf',
  kr: 'NotoSansKR-Regular.otf',
} as const;
export type FontFile = keyof typeof FONT_FILES;

/** The file a family is drawn from. */
export const fileFor = (family: Exclude<Family, 'helvetica'>, bold: boolean): FontFile =>
  family === 'noto' ? (bold ? 'notoBold' : 'noto') : family;

type Run = number | readonly [number, number];
type Ranges = readonly (readonly [number, number])[];
const ranges = (runs: readonly Run[]): Ranges => runs.map((r) => (typeof r === 'number' ? [r, r] : r) as readonly [number, number]);
function within(rs: Ranges, c: number): boolean {
  let lo = 0, hi = rs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [a, b] = rs[mid]!;
    if (c < a) hi = mid - 1;
    else if (c > b) lo = mid + 1;
    else return true;
  }
  return false;
}

const NOTO = ranges(NOTO_SANS);
const COMMON = ranges(CJK_COMMON);
const HANGUL: Ranges = [[0x1100, 0x11ff], [0x3130, 0x318f], [0xa960, 0xa97f], [0xac00, 0xd7af], [0xd7b0, 0xd7ff]];
const KANA: Ranges = [[0x3040, 0x30ff], [0x31f0, 0x31ff]];
/** Ideographs (with radicals and Bopomofo): the CJK fonts have most of these; the worker checks exactly. */
const HAN: Ranges = [[0x2e80, 0x2fdf], [0x3100, 0x312f], [0x31a0, 0x31bf], [0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xf900, 0xfaff], [0x20000, 0x3ffff]];
const isHangul = (c: number) => within(HANGUL, c);
const isKana = (c: number) => within(KANA, c);
/** Ideographs, kana and hangul: the characters only the CJK fonts have. */
export const isCjk = (c: number) => within(HAN, c) || isKana(c) || isHangul(c);

const codePoints = (text: string) => [...text].map((ch) => ch.codePointAt(0)!);

/**
 * The CJK fonts to try for `text`, best first: Korean for hangul, Japanese
 * for kana, then the visitor's languages, then Simplified Chinese, which has
 * the most ideographs, and the rest.
 */
export function cjkOrder(text: string, languages: readonly string[] = []): CjkFamily[] {
  const cps = codePoints(text);
  if (cps.some(isHangul)) return ['kr']; // only the Korean edition has hangul
  const order: CjkFamily[] = [];
  const add = (f: CjkFamily) => { if (!order.includes(f)) order.push(f); };
  if (cps.some(isKana)) add('jp');
  for (const lang of languages) {
    const l = lang.toLowerCase();
    if (/^ja\b/.test(l)) add('jp');
    else if (/^ko\b/.test(l)) add('kr');
    else if (/^zh-(tw|hk|mo|hant)\b/.test(l)) add('tc');
    else if (/^zh\b/.test(l)) add('sc');
  }
  for (const f of ['sc', 'tc', 'jp', 'kr'] as const) add(f);
  return order;
}

/**
 * The font family that writes all of `text`, as far as can be told without
 * the fonts: Helvetica for Windows-1252 text, Noto Sans for what it has, or
 * the first CJK font to try for text with ideographs, kana, hangul or what
 * all four CJK fonts have besides (symbols such as arrows, full-width
 * digits). Null when no one font can. Text is compared in its composed form (NFC), as it is written.
 */
export function familyFor(text: string, languages: readonly string[] = []): Family | null {
  const cps = codePoints(text.normalize('NFC'));
  if (cps.every(isWinAnsi)) return 'helvetica';
  if (cps.every((c) => within(NOTO, c))) return 'noto';
  if (cps.every((c) => isCjk(c) || within(COMMON, c))) return cjkOrder(text, languages)[0]!;
  return null;
}

/** Characters no bundled font has, each once, in order of appearance. */
export function unwritableChars(text: string): string[] {
  const seen = new Set<string>();
  for (const ch of text.normalize('NFC')) {
    const c = ch.codePointAt(0)!;
    if (!(isWinAnsi(c) || within(NOTO, c) || isCjk(c) || within(COMMON, c))) seen.add(ch);
  }
  return [...seen];
}

/** The characters to name in a message: invisible ones by their code. */
export function showChars(chars: readonly string[]): string {
  const shown = chars.slice(0, 6).map((c) => (c.trim() ? c : `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`));
  return shown.join(' ') + (chars.length > 6 ? ` and ${chars.length - 6} more` : '');
}

/** What DocLab writes, for messages. */
export const WRITES = 'It writes Latin, Greek, Cyrillic, Chinese, Japanese and Korean text; Arabic, Hebrew, the scripts of South and South-East Asia, and emoji are not supported yet.';

/** The visitor's languages, best first (the page's or the worker's navigator). */
export function preferredLanguages(): readonly string[] {
  const nav = (globalThis as { navigator?: { languages?: readonly string[]; language?: string } }).navigator;
  return nav?.languages?.length ? nav.languages : nav?.language ? [nav.language] : [];
}

/** Null when `text` can be written into a PDF; otherwise the message to show. */
export function textProblem(text: string, languages: readonly string[] = preferredLanguages()): string | null {
  if (familyFor(text, languages)) return null;
  const bad = unwritableChars(text);
  if (bad.length) return `DocLab can't write ${bad.length === 1 ? 'this character' : 'these characters'} into a PDF yet: ${showChars(bad)}. ${WRITES}`;
  return "DocLab can't write this mix of scripts in one piece of text yet. Put the Chinese, Japanese or Korean words and symbols in a text of their own.";
}
