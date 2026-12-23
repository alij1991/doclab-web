// Internal links must use the slash form pages are served at (/merge-pdf/),
// or every click costs a 307 redirect. And the licences page must list what
// ships, without packages that never reach a browser.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES, SLUGS, TRANSLATIONS } from '../i18n/languages';
import { fontNotices, shippedPackages } from './thirdParty';

const ROOT = join(__dirname, '..', '..');
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const PAGES = new Set([
  'desktop', 'privacy', 'getting-started', 'guides', 'licenses', 'limits', 'accessibility', 'verify', 'self-host', 'changelog',
  ...TRANSLATIONS.map((l) => l.code),
  ...LANGUAGES.flatMap(({ code }) => Object.values(SLUGS).map((slug) => (code === 'en' ? slug[code] : `${code}/${slug[code]}`))),
]);

describe('internal links', () => {
  it('use the trailing-slash form', () => {
    const bad: string[] = [];
    for (const f of walk(join(ROOT, 'src')).filter((p) => /\.(astro|md|ts|json)$/.test(p) && !p.endsWith('.test.ts'))) {
      const s = readFileSync(f, 'utf8');
      for (const m of s.matchAll(/(["'(])\/((?:[a-z0-9-]+\/)*[a-z0-9-]+)(?=["')#?])/g)) {
        const p = m[2]!;
        if (PAGES.has(p) || /^guides\/[a-z0-9-]+$/.test(p)) bad.push(`${f.slice(ROOT.length + 1)}: /${p}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('third-party licences page', () => {
  it('lists the shipped libraries with licence texts, and no Node-only packages', () => {
    const pkgs = shippedPackages();
    const names = pkgs.map((p) => p.name);
    for (const n of ['@cantoo/pdf-lib', '@cantoo/fontkit', 'pdfjs-dist', 'comlink', 'fflate']) expect(names).toContain(n);
    expect(names.some((n) => n.startsWith('@napi-rs/'))).toBe(false);
    for (const p of pkgs) expect(p.text.length, p.name).toBeGreaterThan(50);
    // A package that declares MIT but ships no licence file gets the MIT text, saying so.
    expect(pkgs.find((p) => p.name === 'brotli')?.text).toMatch(/^\(brotli declares the MIT licence but ships no licence file/);
  });

  it('lists every bundled font with the full text of its licence', () => {
    const notices = fontNotices();
    const names = notices.flatMap((n) => n.name.split(', '));
    expect(names).toHaveLength(6);
    expect(names).toContain('Noto Sans Bold');
    expect(names).toContain('Noto Sans CJK JP Regular (Japanese)');
    for (const n of notices) {
      expect(n.licence).toBe('OFL-1.1');
      expect(n.text).toContain('SIL OPEN FONT LICENSE Version 1.1');
    }
  });
});
