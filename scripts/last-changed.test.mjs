import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { haveHistory, lastChanged, sourcesFor } from './last-changed.mjs';

let folder;
const git = (cwd, args, date) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { stdio: 'ignore', env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } });
const at = (name) => join(folder, name);

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'doclab-dates-'));
  execFileSync('git', ['init', '--quiet', at('source')]);
  const save = (file, date) => {
    writeFileSync(join(at('source'), file), date);
    git(at('source'), ['add', file]);
    git(at('source'), ['commit', '--quiet', '-m', file], date);
  };
  save('old.astro', '2026-03-01T10:00:00Z');
  save('new.astro', '2026-05-01T10:00:00Z');
  // As Cloudflare and GitHub Actions make them: the last commit only.
  for (const copy of ['reachable', 'cut-off']) execFileSync('git', ['clone', '--quiet', '--depth', '1', pathToFileURL(at('source')).href, at(copy)], { stdio: 'ignore' });
});
afterAll(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));

describe('the dates in the sitemap', () => {
  it('are of the last commit that touched the page, in a clone of only the last one too', () => {
    expect(lastChanged(['old.astro'], at('reachable'))).toBe('2026-05-01T10:00:00.000Z'); // what such a clone believes
    expect(haveHistory(at('reachable'), pathToFileURL(at('source')).href)).toBe(true);
    expect(lastChanged(['old.astro'], at('reachable'))).toBe('2026-03-01T10:00:00.000Z');
    expect(lastChanged(['new.astro'], at('reachable'))).toBe('2026-05-01T10:00:00.000Z');
    expect(lastChanged(['missing.astro'], at('reachable'))).toBeUndefined();
    expect(lastChanged([])).toBeUndefined();
  });

  it('are not to be trusted when the history can\'t be had', () => {
    expect(haveHistory(at('cut-off'), pathToFileURL(at('nowhere')).href)).toBe(false);
    expect(haveHistory(folder, '')).toBe(false); // not a repository at all
  });

  it('come from the page\'s own sources', () => {
    const of = (path) => sourcesFor(`https://doc-lab.net${path}`);
    expect(of('/es/')).toEqual(['src/components/HomePage.astro', 'src/i18n/es/site.json']);
    expect(of('/pt-br/juntar-pdf/')).toEqual(['src/components/ToolLanding.astro', 'src/i18n/pt-br/tools.json']);
    expect(of('/merge-pdf/')).toContain('src/i18n/en/tools.json');
    expect(of('/guides/are-online-pdf-tools-safe/')[0]).toBe('src/content/guides/are-online-pdf-tools-safe.md');
    expect(of('/privacy/')).toEqual(['src/pages/privacy.md']);
    expect(of('/no-such-page/')).toEqual([]);
  });
});
