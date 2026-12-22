// What the site says about the desktop app: only what the published version
// does, with its known problems said where someone decides to use it.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { HINTS } from './appHint';
import { BIG_FILE_TEST, DESKTOP_APP } from './desktopApp';

const SRC = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(SRC, p), 'utf8').replace(/\s+/g, ' ');
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const page = read('pages/desktop.astro');
const guide = read('pages/getting-started.md');

describe('the desktop app', () => {
  it('has a place on its page for every hint a tool gives', () => {
    for (const id of Object.values(HINTS)) expect(page, id).toContain(`id="${id}"`);
    for (const id of ['known-problems', 'other-devices']) expect(page, id).toContain(`id="${id}"`);
  });

  it('is reached through its page, which has the Store button beside its known problems', () => {
    const direct = walk(SRC).filter((p) => /\.(astro|md|ts)$/.test(p) && !p.endsWith('.test.ts'))
      .filter((p) => /storeLink\('|apps\.microsoft\.com\/detail/.test(readFileSync(p, 'utf8')))
      .map((p) => p.slice(SRC.length + 1).replaceAll('\\', '/')).sort();
    expect(direct).toEqual(['layouts/Base.astro', 'lib/links.ts', 'pages/desktop.astro', 'pages/getting-started.md']);
  });

  it('is not recommended for redaction while the published version can leave text behind', () => {
    expect(page).toContain('Redaction can leave text behind.');
    expect(guide).toContain('it can leave text in the file under the box');
    for (const text of [page, guide]) expect(text).not.toMatch(/true redaction|truly deletes|permanently remove/i);
    const features = page.match(/const features = \[(.*?)\];/)![1]! + page.match(/featureList: \[(.*?)\]/)![1]!;
    expect(features).not.toMatch(/redact|password|form|print/i);
  });

  it('says what saving removes, in the guide as well', () => {
    for (const text of [page, guide]) expect(text).toMatch(/bookmarks, form fields(,| and) links between pages/);
  });

  it('has the same version in the guide as on its page', () => {
    expect(guide).toContain(`for version ${DESKTOP_APP.version}`);
    expect([...guide.matchAll(/version (\d+\.\d+\.\d+)/g)].map((m) => m[1]).every((v) => v === DESKTOP_APP.version)).toBe(true);
  });

  it('gives the web editor the number the limits page measured', () => {
    expect(read('pages/limits.astro')).toMatch(new RegExp(`<td>A scan of 1,000 pages, 1\\.09 GB</td><td>2\\.5 s to open, 3 s to save</td><td>${BIG_FILE_TEST.webGB} GB</td>`));
  });
});
