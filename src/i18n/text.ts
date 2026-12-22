// The words the tools show while they work, in the page's language. Each
// module keeps its words in a section of one of the files in
// src/i18n/<language> and asks for them by name:
//
//   import { merge as en } from '../i18n/en/merge.json';
//   const t = section('merge', en);
//   t('total', { n: 3 })
//
// The English words are part of the module's own script, so English pages
// load nothing extra and the words can never be missing. A translated page
// carries its words as data in the page itself (PageWords.astro); a word its
// language doesn't have yet falls back to English. The PDF worker has no page
// to read from, so pdfClient hands it the page's words before anything else.
//
// Words that only the page's HTML needs are looked up while the site is built
// (pages.ts), not here.

/** A sentence that depends on a number: one form for each of the language's plural categories. */
export type Plural = { other: string } & Partial<Record<Intl.LDMLPluralRule, string>>;
export type Message = string | Plural;
export type Section = Record<string, Message>;
/** What goes into a message's {placeholders}. `n` also chooses between plural forms. */
export type Values = Record<string, string | number>;

/** A page's words: its language, and the sections its tools use. */
export interface Words {
  tag: string;
  sections: Record<string, Section>;
}

const ENGLISH: Words = { tag: 'en', sections: {} };
let words: Words | null = null;

function current(): Words {
  if (words) return words;
  words = ENGLISH;
  if (typeof document !== 'undefined') {
    const data = [...document.querySelectorAll('script[data-words]')].map((el) => JSON.parse(el.textContent ?? '{}') as Words['sections']);
    if (data.length) words = { tag: document.documentElement.lang, sections: Object.assign({}, ...data) as Words['sections'] };
  }
  return words;
}

/** Use these words from now on (the PDF worker, and tests); null goes back to the page's own. */
export function useWords(w: Words | null): void {
  words = w;
}

/** The page's words when it is a translated one, for the PDF worker. */
export function translatedWords(): Words | null {
  const w = current();
  return w === ENGLISH ? null : w;
}

/** The language of a translated page, such as "pt-BR"; undefined on English pages. */
export const translatedTag = (): string | undefined => translatedWords()?.tag;

const rules = new Map<string, Intl.PluralRules>();
function pluralCategory(tag: string, n: number): Intl.LDMLPluralRule {
  let r = rules.get(tag);
  if (!r) rules.set(tag, (r = new Intl.PluralRules(tag)));
  return r.select(n);
}

/** A message with its placeholders filled in, in the plural form that goes with `values.n`. */
export function fill(message: Message, values: Values | undefined, tag: string): string {
  const text = typeof message === 'string' ? message : (message[pluralCategory(tag, Number(values?.n))] ?? message.other);
  if (!values) return text;
  // One pass, so a file name that happens to contain "{n}" stays as it is.
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : whole));
}

/** The words of one section, in the page's language. */
export function section<S extends Section>(name: string, english: S): (key: keyof S & string, values?: Values) => string {
  return (key, values) => {
    const w = current();
    const own = w.sections[name]?.[key];
    return own === undefined ? fill(english[key]!, values, 'en') : fill(own, values, w.tag);
  };
}

/**
 * How to write numbers and dates: in the visitor's own variety of the page's
 * language where the browser names one (es-MX writes 1,234.5, es-ES 1234,5).
 * Undefined on English pages: there the browser decides, whatever its language.
 */
export function numberLocale(): string | undefined {
  const tag = translatedTag();
  if (!tag) return undefined;
  const base = tag.split('-')[0]!.toLowerCase();
  const own = (typeof navigator === 'undefined' ? [] : navigator.languages ?? []).find((l) => l.toLowerCase().split('-')[0] === base);
  return own ?? tag;
}

/** A whole number with its thousands marked: "12,345" or "12.345". */
export const number = (n: number): string => n.toLocaleString(numberLocale());

/** A number with this many decimals: "4.2" or "4,2". */
export function decimal(n: number, places: number): string {
  const locale = numberLocale();
  return locale ? n.toLocaleString(locale, { minimumFractionDigits: places, maximumFractionDigits: places, useGrouping: false }) : n.toFixed(places);
}

/** "a", "a and b", "a, b and c", with the page's own word for "and". */
export function joinList(items: readonly string[]): string {
  const w = current();
  // British English, whose lists have no comma before "and".
  return new Intl.ListFormat(w === ENGLISH ? 'en-GB' : w.tag, { type: 'conjunction' }).format(items);
}
