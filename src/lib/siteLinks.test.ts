// Internal links must use the slash form pages are served at (/merge-pdf/),
// or every click costs a 307 redirect. And the licences page must list what
// ships, without packages that never reach a browser.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { shippedPackages } from './thirdParty';

const ROOT = join(__dirname, '..', '..');
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const PAGES = new Set(['edit-pdf', 'merge-pdf', 'split-pdf', 'rotate-pdf', 'delete-pages', 'extract-pages', 'sign-pdf', 'watermark-pdf',
  'add-page-numbers', 'jpg-to-pdf', 'pdf-to-jpg', 'pdf-to-png', 'desktop', 'privacy', 'getting-started', 'guides', 'licenses',
  'unlock-pdf', 'protect-pdf', 'fill-pdf-form', 'pdf-to-text', 'add-header-footer', 'bates-numbering', 'compress-pdf', 'crop-pdf', 'compare-pdf', 'ocr-pdf', 'redact-pdf']);

describe('internal links', () => {
  it('use the trailing-slash form', () => {
    const bad: string[] = [];
    for (const f of walk(join(ROOT, 'src')).filter((p) => /\.(astro|md|ts)$/.test(p) && !p.endsWith('.test.ts'))) {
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
    for (const n of ['@cantoo/pdf-lib', 'pdfjs-dist', 'comlink', 'fflate']) expect(names).toContain(n);
    expect(names.some((n) => n.startsWith('@napi-rs/'))).toBe(false);
    for (const p of pkgs) expect(p.text.length, p.name).toBeGreaterThan(50);
  });
});
