// Pins the copy corrections from the December 2026 audit: statements found
// false or overstated must not come back, and the honest replacements must
// stay. Scans every public text source (tool copy, guides, pages, components,
// README, and the launch kit when present).
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TOOLS } from './toolContent';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const list = (dir: string, ext: string) =>
  readdirSync(join(ROOT, dir)).filter((f) => f.endsWith(ext)).map((f) => `${dir}/${f}`);

const SOURCES = [
  'src/lib/toolContent.ts',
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
  [/no limits|unlimited|no (page|file)[- ]?(count )?(or (file[- ])?size )?(limits|caps)|no (artificial|imposed) (page|size|file)|size caps/i,
    "the device's memory sets a limit, and DocLab refuses files a small device can't hold (see /limits/)"],
];

describe('audited claims stay corrected', () => {
  for (const [re, why] of BANNED) {
    it(`no "${re.source}" (${why})`, () => {
      const hits = TEXT.filter(([, t]) => re.test(t)).map(([p]) => p);
      expect(hits).toEqual([]);
    });
  }

  it('the editor FAQ names what an export does not keep', () => {
    const a = TOOLS.edit!.faqs.find((f) => /keep everything/i.test(f.q))!.a;
    for (const word of ['form fields', 'bookmarks', 'attached files', 'accessibility tags']) expect(a).toContain(word);
  });

  it('Delete warns that it is not a secure way to remove content', () => {
    const f = TOOLS.delete!.faqs.find((x) => /safe way to remove confidential/i.test(x.q));
    expect(f?.a).toMatch(/^Not on its own/);
  });

  it('the PDF to JPG page defaults the export to JPG', () => {
    expect(read('src/pages/pdf-to-jpg.astro')).toContain('imageFormat="jpg"');
  });
});
