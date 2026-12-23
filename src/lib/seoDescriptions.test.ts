import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES } from '../i18n/languages';
import { siteWords } from '../i18n/pages';

// Meta descriptions outside toolContent.ts (the home pages, desktop, guides hub,
// guide articles, prose pages) — the ones Bing flagged as over-length.
// SERP limit: Bing/Google show ~150-160 chars; enforce 25-160.
const ROOT = join(__dirname, '..');

function frontmatterDescription(file: string): string {
  const src = readFileSync(file, 'utf8');
  const m = src.match(/^description:\s*"([^"]+)"/m);
  expect(m, `${file}: no frontmatter description found`).toBeTruthy();
  return m![1]!;
}

describe('meta descriptions outside toolContent (SERP length 25-160)', () => {
  it('the home page is within limits in every language', () => {
    for (const { code } of LANGUAGES) {
      const d = siteWords(code, 'home')('description');
      expect([...d].length, `${code} too long: ${[...d].length}`).toBeLessThanOrEqual(160);
      expect([...d].length, `${code} too short`).toBeGreaterThanOrEqual(25);
    }
  });

  it('every page that has a description of its own is within limits', () => {
    const own = readdirSync(join(ROOT, 'pages'), { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.(?:astro|md)$/.test(f))
      .map((f) => [f.replaceAll('\\', '/'), readFileSync(join(ROOT, 'pages', f), 'utf8').match(/(?:\sdescription=|^description: )"([^"]+)"/m)?.[1]] as const)
      .filter((page): page is readonly [string, string] => !!page[1]);
    expect(own.map(([f]) => f)).toEqual(expect.arrayContaining(['changelog.md', 'desktop.astro', 'getting-started.md', 'guides/index.astro', 'limits.astro', 'privacy.md', 'self-host.astro', 'verify.astro']));
    for (const [f, d] of own) {
      expect([...d].length, `${f} too long: ${[...d].length}`).toBeLessThanOrEqual(160);
      expect([...d].length, `${f} too short`).toBeGreaterThanOrEqual(25);
    }
  });

  it('guide article frontmatter descriptions are within limits', () => {
    const dir = join(ROOT, 'content', 'guides');
    const files = readdirSync(dir).filter((f) => f.endsWith('.md'));
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const f of files) {
      const d = frontmatterDescription(join(dir, f));
      expect([...d].length, `guides/${f} too long: ${[...d].length}`).toBeLessThanOrEqual(160);
      expect([...d].length, `guides/${f} too short`).toBeGreaterThanOrEqual(25);
    }
  });
});
