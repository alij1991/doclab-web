// The words of the site's own pages, looked up while the site is built. Only
// .astro files import this: it holds every language, and none of it goes into
// a script. The words tools use while they work come from text.ts instead.
//
// Each language is a folder of the same files: common.json (what several
// tools say), one file for each tool with a script of its own (merge, split,
// compare, images, editor), tools.json (each tool page's text) and site.json
// (the header and footer, the home page, and what all tool pages share).
import enCommon from './en/common.json';
import enCompare from './en/compare.json';
import enEditor from './en/editor.json';
import enImages from './en/images.json';
import enMerge from './en/merge.json';
import enSite from './en/site.json';
import enSplit from './en/split.json';
import enTools from './en/tools.json';
import { fill, type Section, type Values } from './text';
import { LANGUAGES, languageFor, type LangCode, type ToolId } from './languages';

/** What a tool's page says, in one language. */
export interface ToolCopy {
  /** The tool's name, such as "Merge PDF". */
  name: string;
  /** The name in lists of tools, such as the footer's. */
  short: string;
  /** What the editor calls the task when it is opened from this page (the editor's pages only). */
  task?: string;
  /** What a link to the page from another tool says. */
  link: string;
  title: string;
  description: string;
  h1: string;
  lead: string;
  steps: { name: string; text: string }[];
  why: string[];
  privacy: string;
  faqs: { q: string; a: string }[];
}

interface Words {
  ui: Record<string, Section>;
  site: Record<string, Section>;
  tools: Record<ToolId, ToolCopy>;
}

const enUi = { ...enCommon, ...enMerge, ...enSplit, ...enCompare, ...enImages, ...enEditor };
const UI_FILES = ['common', 'merge', 'split', 'compare', 'images', 'editor'];
/** Every translation's files, by path. A word one of them lacks falls back to English. */
const translations = import.meta.glob<object>(['./*/*.json', '!./en/*.json'], { eager: true, import: 'default' });
const file = (code: LangCode, name: string): object => translations[`./${code}/${name}.json`] ?? {};

const ENGLISH: Words = { ui: enUi, site: enSite as unknown as Words['site'], tools: enTools };
const load = (code: LangCode): Words => ({
  ui: Object.assign({}, ...UI_FILES.map((name) => file(code, name))) as Words['ui'],
  site: file(code, 'site') as Words['site'],
  tools: file(code, 'tools') as Words['tools'],
});
const WORDS = Object.fromEntries(LANGUAGES.map(({ code }) => [code, code === 'en' ? ENGLISH : load(code)])) as Record<LangCode, Words>;

type Lookup<S> = (key: keyof S & string, values?: Values) => string;

function lookup<S>(lang: LangCode, sections: 'ui' | 'site', name: string): Lookup<S> {
  const own = WORDS[lang][sections][name];
  const english = WORDS.en[sections][name]!;
  return (key, values) => (own?.[key] === undefined ? fill(english[key]!, values, 'en') : fill(own[key], values, languageFor(lang).tag));
}

/** The words of a tool, by section. Names ending in "Page" are the sections only the HTML uses. */
export const uiWords = <N extends keyof typeof enUi>(lang: LangCode, name: N): Lookup<(typeof enUi)[N]> => lookup(lang, 'ui', name);

/** The words of the layout, the home page and the parts all tool pages share, from site.json. */
export const siteWords = <N extends Exclude<keyof typeof enSite, 'cards'>>(lang: LangCode, name: N): Lookup<(typeof enSite)[N]> => lookup(lang, 'site', name);

/** What the home page says about each tool. */
export const homeCards = (lang: LangCode): typeof enSite.cards => ({ ...enSite.cards, ...(WORDS[lang].site.cards as unknown as typeof enSite.cards) });

/** What a tool's page says. */
export const toolCopy = (lang: LangCode, id: ToolId): ToolCopy => WORDS[lang].tools[id] ?? WORDS.en.tools[id];

/** The sections a translated page carries for its scripts (PageWords.astro). */
export function pageSections(lang: LangCode, names: readonly string[]): Record<string, Section> {
  const w = WORDS[lang];
  return Object.fromEntries(names.map((name) => [name, w.ui[name] ?? w.site[name] ?? {}]));
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * A message with simple tags in it, as HTML. Everything is escaped, and then
 * only the named tags come back, as the HTML given here: "Read the
 * <a>guide</a>." with { a: '<a href="/guide/">' }. So a translation can move
 * a link to where its sentence needs it, but can't add any other markup.
 */
export function rich(text: string, tags: Record<string, string>): string {
  let html = escapeHtml(text);
  for (const [name, open] of Object.entries(tags)) {
    const element = open.match(/^<(\w+)/)![1]!;
    html = html.replaceAll(`&lt;${name}&gt;`, open).replaceAll(`&lt;/${name}&gt;`, `</${element}>`);
  }
  return html;
}
