// Holds the translations and the code that uses them together: every language
// has every word, with the placeholders the code fills in and the plural forms
// the language has; a changed English word sends its translations back for a
// check; and each translated page carries the words its scripts ask for.
// src/i18n/README.md says what to do when one of these fails.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { LANGUAGES, SLUGS, TOOL_IDS, TRANSLATIONS, homePath, languageAt, pageAt, pathOf } from './languages';
import { SCRIPT_SECTIONS } from './pageWords';

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, '..', '..');
const read = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => { const p = join(dir, name); return statSync(p).isDirectory() ? walk(p) : [p]; });

const FILES = readdirSync(join(HERE, 'en'));
const CHECKED = JSON.parse(read(join(HERE, 'checked.json'))) as Record<string, Record<string, string>>;

type Json = string | Json[] | { [key: string]: Json };
type Words = Record<string, Record<string, Json>>;
/** A language's words by section; each tool's page is a section of its own ("tools.merge"). */
function sectionsOf(code: string): Words {
  const out: Words = {};
  for (const file of FILES) {
    const words = JSON.parse(read(join(HERE, code, file))) as Words;
    for (const [name, section] of Object.entries(words)) out[file === 'tools.json' ? `tools.${name}` : name] = section;
  }
  return out;
}
const ENGLISH = sectionsOf('en');

/** Every text in a value, with where it is: ["steps.0.name", "Add your PDFs"]. */
const texts = (value: Json, at = ''): [string, string][] =>
  typeof value === 'string'
    ? [[at, value]]
    : Object.entries(value).flatMap(([key, v]) => texts(v as Json, at ? `${at}.${key}` : key));

const PLURAL_FORMS = new Set(['zero', 'one', 'two', 'few', 'many', 'other']);
const isPlural = (value: Json): value is Record<string, string> =>
  typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0 && Object.keys(value).every((k) => PLURAL_FORMS.has(k));
/** What a text holds besides words: {placeholders} and <tags>. */
const parts = (text: string) => [...new Set([...text.matchAll(/\{\w+\}|<\/?\w+>/g)].map((m) => m[0]))].sort().join(' ');

describe.each(TRANSLATIONS)('$name', ({ code, tag }) => {
  const own = sectionsOf(code);
  const keys = (words: Words) => Object.entries(words).flatMap(([name, section]) => Object.entries(section).flatMap(([key, value]) => (
    isPlural(value) || typeof value === 'string' ? [`${name}.${key}`] : texts(value).map(([at]) => `${name}.${key}.${at}`)))).sort();

  it('has the same words as the English, no more and no fewer', () => {
    const [english, translated] = [new Set(keys(ENGLISH)), new Set(keys(own))];
    expect({ missing: [...english].filter((k) => !translated.has(k)), unknown: [...translated].filter((k) => !english.has(k)) }).toEqual({ missing: [], unknown: [] });
  });

  it('keeps every placeholder and tag, in every plural form', () => {
    const wrong: string[] = [];
    for (const [name, section] of Object.entries(own)) {
      for (const [key, value] of Object.entries(section)) {
        const english = ENGLISH[name]?.[key];
        if (english === undefined) continue; // reported above
        for (const [at, text] of texts(value)) {
          const model = isPlural(value) ? (typeof english === 'string' ? english : ((english as Record<string, string>)[at] ?? (english as Record<string, string>).other)!) : (texts(english).find(([where]) => where === at)?.[1] ?? '');
          if (parts(text) !== parts(model)) wrong.push(`${name}.${key}${at && `.${at}`}: has [${parts(text)}], the English has [${parts(model)}]`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('uses only the plural forms its language has, and always "other"', () => {
    const forms = new Set<string>(new Intl.PluralRules(tag).resolvedOptions().pluralCategories);
    const wrong = Object.entries(own).flatMap(([name, section]) => Object.entries(section)
      .filter(([, value]) => isPlural(value) && (!('other' in value) || Object.keys(value).some((form) => !forms.has(form))))
      .map(([key]) => `${name}.${key}`));
    expect(wrong).toEqual([]);
  });

  it('ends file names in plain letters, digits and hyphens', () => {
    const odd = texts(own.names as Json).filter(([, name]) => !/^[a-z0-9-]+$/.test(name.replace(/\{\w+\}/g, 'x')));
    expect(odd).toEqual([]);
  });

  it('calls buttons and options by their own labels', () => {
    // A label is a short text with a capital. In the middle of an English
    // sentence ("then use Rotate left") a capital means the label is named, so
    // the translated sentence has to hold the translated label.
    const flat = (words: Words) => new Map<string, string>(Object.entries(words).flatMap(([name, section]) => texts(section as Json)
      .map(([at, text]) => [`${name}.${at}`, text.replace(/<\/?\w+>/g, '')] as const)));
    const [english, translated] = [flat(ENGLISH), flat(own)];
    const label = (text: string) => text.replace(/^[^\p{L}]+/u, '').trim();
    const labels = new Map<string, string[]>();
    for (const [key, text] of english) {
      const name = label(text);
      if (!/^(?:tools|ocrLanguagesPage)\./.test(key) && /^\p{Lu}\p{Ll}/u.test(name) && name.length <= 48 && !/[{}.:?!…]/.test(name)) labels.set(name, [...(labels.get(name) ?? []), label(translated.get(key) ?? '')]);
    }
    const longestFirst = [...labels.keys()].sort((a, b) => b.length - a.length);
    let named = 0;
    const wrong: string[] = [];
    for (const [key, text] of english) {
      if (/\.(?:title|h1|name)$/.test(key)) continue; // headings have capitals of their own
      if (key.startsWith('installHelp.')) continue; // names the browsers' menus, not the site's
      for (const { index } of text.matchAll(/(?<=\p{Ll}[,:]? (?:[^\p{L}\p{N}\s]+ )?)\p{Lu}\p{Ll}/gu)) {
        const name = longestFirst.find((l) => text.startsWith(l, index) && !/[\p{L}\p{N}]/u.test(text[index + l.length] ?? ''));
        if (!name) continue;
        named++;
        const heading = key.endsWith('.text') ? translated.get(key.replace(/text$/, 'name')) : ''; // a step's name may say it instead
        if (!labels.get(name)!.some((own) => own && `${heading}\n${translated.get(key)}`.includes(own))) wrong.push(`${key}: “${name}” is “${[...new Set(labels.get(name))].join('” or “')}”`);
      }
    }
    expect(named).toBeGreaterThan(100);
    expect(wrong).toEqual([]);
  });

  it('has no sentence still in English', () => {
    const same = Object.entries(own).flatMap(([name, section]) => texts(section as Json)
      .filter(([at, text]) => texts(ENGLISH[name] as Json).some(([where, english]) => where === at && english === text))
      .filter(([, text]) => (text.replace(/\{\w+\}|<\/?\w+>/g, ' ').match(/\p{L}{2,}/gu) ?? []).length > 2)
      .map(([at]) => `${name}.${at}`));
    expect(same).toEqual([]);
  });

  it('was checked against the English as it is now', () => {
    const hash = (section: Json) => createHash('sha256').update(JSON.stringify(section)).digest('hex').slice(0, 8);
    const changed = Object.entries(ENGLISH).filter(([name, section]) => CHECKED[code]?.[name] !== hash(section as Json)).map(([name]) => name);
    expect(changed, `The English of these sections changed after the ${code} translation was checked. Update the translation, then run: npm run translated ${code}`).toEqual([]);
  });
});

describe('addresses', () => {
  it('gives every page one address in each language, and finds the page and language from it', () => {
    const all = LANGUAGES.flatMap(({ code }) => (['home', ...TOOL_IDS] as const).map((page) => ({ code, page, path: pathOf(page, code) })));
    expect(new Set(all.map((a) => a.path)).size).toBe(all.length);
    for (const { code, page, path } of all) {
      expect(path).toMatch(/^\/(?:[a-z0-9-]+\/)*$/);
      expect([languageAt(path), pageAt(path)], path).toEqual([code, page]);
    }
  });

  it('counts everything outside a translation\'s folder as English', () => {
    expect(['/', '/guides/', '/limits/', '/estimates/', '/404.html'].map(languageAt)).toEqual(['en', 'en', 'en', 'en', 'en']);
    expect(['/guides/', '/es/no-such-page/'].map(pageAt)).toEqual([null, null]);
    expect(homePath('pt-br')).toBe('/pt-br/');
  });

  it('has a folder of words for every language, and no other', () => {
    const folders = readdirSync(HERE).filter((name) => statSync(join(HERE, name)).isDirectory());
    expect(folders.sort()).toEqual(LANGUAGES.map((l) => l.code).sort());
    for (const code of folders) expect(readdirSync(join(HERE, code)), code).toEqual(FILES);
  });

  it('keeps every English page at the address it has always had', () => {
    for (const id of TOOL_IDS) expect(existsSync(join(ROOT, 'src/pages', `${SLUGS[id].en}.astro`)), id).toBe(true);
  });
});

/** An .astro file's own code, its page and its script; a .ts file is all script. */
function split(path: string): { code: string; page: string; script: string } {
  const text = read(path);
  if (!path.endsWith('.astro')) return { code: '', page: '', script: text };
  const [, code = '', rest = ''] = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) ?? [];
  const script = [...rest.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  return { code, page: rest.replace(/<script>[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!doctype html>/g, ''), script };
}
const parse = (text: string, name: string) => ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
/** The module an import in `file` names, when it is one of the site's own. */
function importedFrom(file: string, spec: string): string | null {
  if (!spec.startsWith('.') || /\.(json|css|astro|mjs|md)$|\?raw$/.test(spec)) return null; // a build script (.mjs) says nothing to visitors, and long pages (.md) are in English
  const base = resolve(dirname(file), spec);
  const hit = [base, `${base}.ts`, join(base, 'index.ts')].find((p) => p.endsWith('.ts') && existsSync(p));
  if (!hit) throw new Error(`${relative(ROOT, file)} imports ${spec}, which this test could not find`);
  return hit;
}

describe('the code', () => {
  const sources = walk(join(ROOT, 'src')).filter((p) => /\.(ts|astro)$/.test(p) && !p.endsWith('.test.ts') && !p.includes(join('src', 'test')));

  /** The sections a file looks words up in, by the name it gives each lookup, and every lookup with a key written out. */
  function lookups(path: string) {
    const { code, page, script } = split(path);
    const names = new Map<string, string>();
    const calls: { section: string; key: string; values: string[] | null; at: string }[] = [];
    const strings = new Set<string>();
    const imports = new Set<string>();
    /** `section('merge', en)`, `uiWords(lang, 'merge')` or `siteWords(lang, 'home')`: the section's name. */
    const opened = (node: ts.Node | undefined): string | null => {
      if (!node || !ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return null;
      const name = { section: node.arguments[0], uiWords: node.arguments[1], siteWords: node.arguments[1] }[node.expression.text];
      return name && ts.isStringLiteral(name) ? name.text : null;
    };
    const keysIn = (node: ts.Expression | undefined): string[] =>
      !node ? [] : ts.isStringLiteralLike(node) ? [node.text] : ts.isConditionalExpression(node) ? [...keysIn(node.whenTrue), ...keysIn(node.whenFalse)] : ts.isParenthesizedExpression(node) ? keysIn(node.expression) : [];
    for (const [text, name] of [[code, 'code.ts'], [`<>${page}</>`, 'page.tsx'], [script, 'script.ts']] as const) {
      const visit = (node: ts.Node) => {
        if (ts.isStringLiteralLike(node)) strings.add(node.text);
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) imports.add(importedFrom(path, node.moduleSpecifier.text) ?? '');
        if (ts.isPropertyName(node) && ts.isIdentifier(node)) strings.add(node.text);
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && opened(node.initializer)) names.set(node.name.text, opened(node.initializer)!);
        if (ts.isCallExpression(node)) {
          const section = ts.isIdentifier(node.expression) ? names.get(node.expression.text) : opened(node.expression);
          const values = node.arguments[1];
          const given = !values ? [] : ts.isObjectLiteralExpression(values) && !values.properties.some(ts.isSpreadAssignment) ? values.properties.map((p) => p.name!.getText()) : null;
          if (section) for (const key of keysIn(node.arguments[0])) calls.push({ section, key, values: given, at: relative(ROOT, path) });
        }
        ts.forEachChild(node, visit);
      };
      visit(parse(text, name));
    }
    return { path, sections: new Set(names.values()), calls, strings, imports };
  }
  const found = sources.map(lookups);

  // The codes a visitor types in a header or footer, which these words name.
  const CODES = new Set(['stampsPage.tokens', 'stampsPage.footerExample']);

  it('fills in every placeholder of the words it shows', () => {
    const wrong: string[] = [];
    for (const { section, key, values, at } of found.flatMap((f) => f.calls)) {
      const message = ENGLISH[section]?.[key];
      if (message === undefined) { wrong.push(`${at}: ${section}.${key} does not exist`); continue; }
      if (values === null || CODES.has(`${section}.${key}`)) continue;
      const needed = new Set([...texts(message).flatMap(([, text]) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!)), ...(isPlural(message) ? ['n'] : [])]);
      const missing = [...needed].filter((name) => !values.includes(name));
      const extra = values.filter((name) => !needed.has(name));
      if (missing.length || extra.length) wrong.push(`${at}: ${section}.${key}${missing.length ? ` needs ${missing.join(', ')}` : ''}${extra.length ? ` has no ${extra.join(', ')}` : ''}`);
    }
    expect(wrong).toEqual([]);
    expect(found.flatMap((f) => f.calls).length).toBeGreaterThan(400); // the lookups were found at all
  });

  it('uses every word there is to translate', () => {
    const unused: string[] = [];
    for (const [name, section] of Object.entries(ENGLISH)) {
      if (name.startsWith('tools.') || name === 'cards') continue; // looked up whole, by tool
      if (name === 'offline') continue; // scripts/build-sw.mjs puts them in the service worker
      const users = found.filter((f) => f.sections.has(name) || f.calls.some((c) => c.section === name));
      // A lookup can be handed to the files around it, and a key can come from a list in one of them.
      const near = found.filter((f) => users.some((u) => u === f || u.imports.has(f.path) || f.imports.has(u.path)));
      for (const key of Object.keys(section)) if (!near.some((f) => f.strings.has(key))) unused.push(`${name}.${key}`);
    }
    expect(unused).toEqual([]);
  });

  /** The run-time sections a script asks for, itself or through anything it imports or starts. */
  function sectionsUsed(entry: string): string[] {
    const seen = new Set<string>();
    const used = new Set<string>();
    const queue = [resolve(ROOT, entry)];
    for (let path = queue.shift(); path; path = queue.shift()) {
      if (seen.has(path)) continue;
      seen.add(path);
      const file = path;
      const follow = (spec: string) => { const hit = importedFrom(file, spec); if (hit) queue.push(hit); };
      const visit = (node: ts.Node) => {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
          const typesOnly = ts.isImportDeclaration(node) ? node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword : node.isTypeOnly;
          if (!typesOnly) follow(node.moduleSpecifier.text);
        } else if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
          if (node.expression.kind === ts.SyntaxKind.ImportKeyword) follow(node.arguments[0].text);
          if (ts.isIdentifier(node.expression) && node.expression.text === 'section') used.add(node.arguments[0].text);
        } else if (ts.isNewExpression(node) && node.expression.getText() === 'URL' && node.arguments?.[1]?.getText() === 'import.meta.url' && ts.isStringLiteral(node.arguments[0]!)) {
          follow(node.arguments[0].text);
        }
        ts.forEachChild(node, visit);
      };
      visit(parse(split(path).script, 'script.ts'));
    }
    return [...used].sort();
  }

  it.each([
    ['layout', 'src/layouts/Base.astro'], ['merge', 'src/components/MergeTool.astro'], ['split', 'src/components/SplitTool.astro'],
    ['compare', 'src/components/CompareTool.astro'], ['images', 'src/components/ImagesToPdfTool.astro'], ['editor', 'src/components/EditorTool.astro'],
  ] as const)('gives the %s script the words it asks for, and no others', (name, entry) => {
    expect([...SCRIPT_SECTIONS[name]].sort()).toEqual(sectionsUsed(entry));
    expect(split(resolve(ROOT, entry)).page).toContain(`<PageWords for="${name}" />`);
  });

  it('keeps the words only the pages need out of the scripts', () => {
    for (const names of Object.values(SCRIPT_SECTIONS)) expect(names.filter((n) => n.endsWith('Page'))).toEqual([]);
    for (const f of sources.filter((p) => p.endsWith('.ts') && !p.startsWith(HERE))) {
      const text = read(f);
      if (/from '.*i18n\/pages'/.test(text)) expect(['src/lib/toolContent.ts', 'src/pages/[lang]/manifest.webmanifest.ts']).toContain(relative(ROOT, f).replaceAll('\\', '/'));
    }
  });
});

describe('the installed app', () => {
  it('has the same name and description in its English manifest as in the words to translate', () => {
    const manifest = JSON.parse(read(join(ROOT, 'public/manifest.webmanifest'))) as { name: string; description: string };
    expect({ name: manifest.name, description: manifest.description }).toEqual(ENGLISH.app);
  });
});
