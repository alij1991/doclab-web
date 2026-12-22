// Pins the copy corrections from the December 2026 audit: statements found
// false or overstated must not come back, and the honest replacements must
// stay. Scans every public text source (the words of every language, guides,
// pages, components, README, and the launch kit when present).
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES, type LangCode } from '../i18n/languages';
import { TOOLS, toolContent } from './toolContent';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const list = (dir: string, ext: string) =>
  readdirSync(join(ROOT, dir)).filter((f) => f.endsWith(ext)).map((f) => `${dir}/${f}`);

const SOURCES = [
  ...LANGUAGES.flatMap(({ code }) => list(`src/i18n/${code}`, '.json')),
  'README.md',
  ...list('src/content/guides', '.md'),
  ...list('src/pages', '.astro'),
  ...list('src/pages', '.md'),
  ...list('src/components', '.astro'),
  ...(existsSync(join(ROOT, 'docs/launch-kit.md')) ? ['docs/launch-kit.md'] : []),
];
// Collapse line breaks and quote-prefixes so a phrase split across lines still matches.
const TEXT = SOURCES.map((p) => [p, read(p).replace(/\n>?\s*/g, ' ')] as const);

const BANNED: [RegExp, string][] = [
  [/tiled\/centered/i, 'watermark is one stamp per page, not tiled'],
  [/transparent stamp/i, 'an uploaded JPG keeps its background'],
  [/crisp text and transparency|also supports transparency/i, 'page images are opaque'],
  [/only difference in your downloaded file/i, 'structures are dropped and content can remain'],
  [/marked for deletion|confirm the removal/i, 'deletion is immediate'],
  [/tap pages to select them/i, 'a tap selects one page, unless Select pages is on (copy must name it)'],
  [/high for print/i, 'High is 2,000 px (about 180 dpi on Letter)'],
  [/simply take a (little|moment) longer/i, 'large files can run out of memory'],
  [/won't let us|can't phone home|quietly phoning home|cannot quietly ship|sneaky|blocks the page from (sending|shipping)|blocks any outbound|prevents the page from transmitting/i,
    'the CSP is defence in depth, not a guarantee'],
  [/network cable/i, 'offline claim must match the service worker'],
  [/desktop app for windows and macos|windows \/ macos desktop/i, 'the desktop app is Windows-only'],
  [/text editing|to edit text/i, 'the desktop app offers find and replace, not in-place text editing'],
  [/compression,?\s*and encryption/i, 'encryption has not shipped in the desktop app'],
  [/no permissive(ly)?[- ]licen[sc]ed? engine/i, 'permissive engines exist (Tesseract, PDFium, qpdf)'],
  [/encrypted or damaged/i, 'protected and damaged files now get different messages'],
  [/does it all|no separate pages to hunt through/i, 'some jobs exist only in the dedicated tools'],
  [/no limits|unlimited|no (page|file)[- ]?(count )?(or (file[- ])?size )?(limits?|caps?)\b|no (artificial|imposed|fixed|built-in) ([\w-]+ )*(page|size|file|limit|cap)|no file count, size|size caps/i,
    "the device's memory sets a limit, and DocLab refuses files a small device can't hold (see /limits/)"],
  [/standard \(1,?000|high \(2,?000|two (sizes|resolutions)/i, 'image export offers four resolutions, 96 to 300 dpi'],
];

// What the claims that matter most look like in the translations, where the
// patterns above can't see them. A quota is another matter: there is none.
const BANNED_IN: Record<Exclude<LangCode, 'en'>, [RegExp, string][]> = {
  es: [
    [/ilimitad|sin l[ií]mites?\b(?! de usos?\b)|no hay (un )?l[ií]mites?\b|cualquier tamaño/i, "the device's memory sets a limit (say “sin límite de usos”)"],
    [/garantiza|imposible que|100 ?% segur/i, 'the CSP is defence in depth, not a guarantee'],
    [/app (de|para) (mac|linux)|para windows y mac(os)?\b/i, 'the desktop app is Windows-only'],
    [/firma digital certificada|validez legal garantizada/i, 'signatures are pictures, not certificates'],
  ],
  'pt-br': [
    [/ilimitad|sem limites?\b(?! de uso\b)|não há (um )?limites?\b|qualquer tamanho/i, "the device's memory sets a limit (say “sem limite de uso”)"],
    [/garante|impossível que|100 ?% segur/i, 'the CSP is defence in depth, not a guarantee'],
    [/app (de|para) (mac|linux)|para windows e mac(os)?\b/i, 'the desktop app is Windows-only'],
    [/assinatura digital certificada|validade jurídica garantida/i, 'signatures are pictures, not certificates'],
  ],
};

describe('audited claims stay corrected', () => {
  for (const [re, why] of BANNED) {
    it(`no "${re.source}" (${why})`, () => {
      const hits = TEXT.filter(([, t]) => re.test(t)).map(([p]) => p);
      expect(hits).toEqual([]);
    });
  }

  for (const [code, banned] of Object.entries(BANNED_IN)) {
    for (const [re, why] of banned) {
      it(`no "${re.source}" in ${code} (${why})`, () => {
        expect(TEXT.filter(([p, t]) => p.startsWith(`src/i18n/${code}/`) && re.test(t)).map(([p]) => p)).toEqual([]);
      });
    }
  }

  it('every translation points to what was tested, and says that page is in English', () => {
    for (const { code } of LANGUAGES.filter((l) => l.code !== 'en')) {
      for (const id of ['merge', 'split', 'rotate', 'delete', 'extract', 'edit'] as const) {
        const answers = toolContent(code, id).faqs.map((f) => f.a).join(' ');
        expect(answers, `${code} ${id}`).toMatch(/doc-lab\.net\/limits \((en|em) inglés|doc-lab\.net\/limits \(em inglês/);
      }
    }
  });

  it('the editor FAQ names what an export does not keep', () => {
    const a = TOOLS.edit!.faqs.find((f) => /keep everything/i.test(f.q))!.a;
    for (const word of ['form fields', 'bookmarks', 'attached files', 'accessibility tags']) expect(a).toContain(word);
  });

  it('Delete warns that it is not a secure way to remove content', () => {
    const f = TOOLS.delete!.faqs.find((x) => /safe way to remove confidential/i.test(x.q));
    expect(f?.a).toMatch(/^Not on its own/);
    // The same question, in the same place, in every language.
    const at = TOOLS.delete.faqs.indexOf(f!);
    expect(toolContent('es', 'delete').faqs[at]!.a).toMatch(/^Por sí solo, no\./);
    expect(toolContent('pt-br', 'delete').faqs[at]!.a).toMatch(/^Por si só, não\./);
  });

  it('the PDF to JPG page defaults the export to JPG', () => {
    expect(read('src/pages/pdf-to-jpg.astro')).toContain('imageFormat="jpg"');
  });
});
