import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import words from '../src/i18n/en/site.json' with { type: 'json' };
import { pack } from './pack.mjs';

const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const made = Number(execFileSync('git', ['show', '-s', '--format=%ct', commit], { encoding: 'utf8' })) * 1000;
const footer = (line) => `<!doctype html>${line.replace('<a>', `<a href="https://github.com/alij1991/doclab-web/commit/${commit}">`)}`;

let dir;
/** A build whose footer says `line`. */
function build(name, line) {
  const dist = join(dir, name);
  mkdirSync(join(dist, '.well-known'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), footer(line));
  writeFileSync(join(dist, '_headers'), readFileSync('public/_headers'));
  writeFileSync(join(dist, '.well-known', 'security.txt'), 'Contact: us');
  return dist;
}
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'doclab-pack-')); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('the archive for hosting the site yourself', () => {
  it('has the whole build, its commit and time, and what a server needs', () => {
    const { folder, archive } = pack(build('clean', words.layout.builtFrom), join(dir, 'out'), '2026.12.23');
    const files = unzipSync(readFileSync(archive));
    expect(Object.keys(files).sort()).toEqual([
      'Caddyfile', 'Dockerfile', 'LICENSE', 'README.md', 'compose.yaml', 'nginx.conf', 'site/.well-known/security.txt', 'site/_headers', 'site/index.html', 'static-web-server-LICENSE.txt', 'sws.toml',
    ].map((f) => `doclab-web/${f}`));
    expect(strFromU8(files['doclab-web/site/index.html'])).toBe(footer(words.layout.builtFrom));
    for (const file of ['README.md', 'Dockerfile']) {
      const text = strFromU8(files[`doclab-web/${file}`]);
      expect(text).toContain('2026.12.23');
      expect(text).toContain(commit);
      expect(text).not.toMatch(/\{(?:version|commit)\}/);
    }
    // Every file has the commit's time: web servers tell browsers by it whether a saved page is still good.
    expect(statSync(join(folder, 'site', 'index.html')).mtimeMs).toBe(made);
  });

  it('is the same archive every time', () => {
    const dist = build('again', words.layout.builtFrom);
    const [a, b] = ['a', 'b'].map((out) => readFileSync(pack(dist, join(dir, out), '2026.12.23.2').archive));
    expect(a.equals(b)).toBe(true);
  });

  it('is never released from something that is in no commit, or under a name that is no date', () => {
    const changed = build('changed', words.layout.builtFromDirty);
    expect(() => pack(changed, join(dir, 'no'), '2026.12.23')).toThrow(/in no commit/);
    expect(pack(changed, join(dir, 'try')).commit).toBe(commit); // to try it out
    for (const version of ['1.0', 'v2026.12.23', '2026.12.23.1', '2026.12.23;id']) expect(() => pack(changed, join(dir, 'no'), version)).toThrow(/is not a version/);
  });
});
