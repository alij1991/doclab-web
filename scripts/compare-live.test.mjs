import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { headerRules } from './built-site.mjs';
import { brief, commitIn, compareSite, differences, get } from './compare-live.mjs';

const rules = headerRules('/*\n  X-Content-Type-Options: nosniff\n');
const live = (body, { status = 200, ...headers } = {}) => ({ status, bytes: Buffer.from(body), headers: new Headers({ 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', ...headers }) });

describe('comparing the live site with a build', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks again when the host is in trouble for a moment, and reports trouble that lasts', async () => {
    const answers = (...statuses) => vi.stubGlobal('fetch', vi.fn(async () => {
      const status = statuses.shift();
      if (!status) throw new Error('no connection');
      return new Response('', { status });
    }));
    answers(503, 0, 200);
    expect((await get('https://doc-lab.net/', {}, 0)).status).toBe(200);
    answers(503, 502, 503);
    expect((await get('https://doc-lab.net/', {}, 0)).status).toBe(503);
    answers(404, 200);
    expect((await get('https://doc-lab.net/', {}, 0)).status).toBe(404);
    answers(0, 0, 0);
    await expect(get('https://doc-lab.net/', {}, 0)).rejects.toThrow(/did not answer/);
    // Nothing runs at the address: that error has a code, and no message.
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed', { cause: Object.assign(new AggregateError([]), { code: 'ECONNREFUSED' }) })));
    await expect(get('http://localhost:7330/', {}, 0)).rejects.toThrow('http://localhost:7330/ did not answer: ECONNREFUSED');
  });

  it('sees what a host changes only in pages someone opens, or only in scripts and saved pages', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'doclab-compare-'));
    const files = { '/': `<a href="/commit/${'a'.repeat(40)}">`, '/sw.js': '1;' };
    writeFileSync(join(dist, 'index.html'), files['/']);
    writeFileSync(join(dist, 'sw.js'), files['/sw.js']);
    writeFileSync(join(dist, '_headers'), '/*\n  X-Content-Type-Options: nosniff\n');
    let added = () => '';
    const server = createServer((req, res) => {
      const type = req.url === '/' ? 'text/html' : 'text/javascript';
      const opened = req.headers.accept.includes('text/html');
      res.writeHead(req.method === 'GET' ? 200 : 405, { 'content-type': type, 'x-content-type-options': 'nosniff' }).end(files[req.url] + added(req.url, opened));
    });
    await new Promise((resolve) => { server.listen(0, 'localhost', resolve); });
    const problems = async () => (await compareSite(dist, `http://localhost:${server.address().port}`)).problems;
    try {
      expect(await problems()).toEqual([]);
      added = (url, opened) => (url === '/' && opened ? '<script src="https://other-site.example/measure.js"></script>' : '');
      expect(await problems()).toEqual([expect.stringMatching(/^\/: not the same/)]);
      added = (_url, opened) => (opened ? '' : ' ');
      expect(await problems()).toEqual([expect.stringMatching(/^\/: not the same/), expect.stringMatching(/^\/sw\.js: not the same/)]);
      added = () => ' ';
      expect(await problems()).toHaveLength(2);
    } finally {
      server.close();
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it('reads the commit from the footer, and nothing that only looks like one', () => {
    const hash = '80cc67b9d2ffc1225c1b1f19909f63263bf14151';
    expect(commitIn(`<a href="https://github.com/alij1991/doclab-web/commit/${hash}">80cc67b</a>`)).toBe(hash);
    expect(commitIn('<a href="/commit/80cc67b">')).toBeNull();
    expect(commitIn(`<a href="/commit/${hash.replace('8', '$')}">`)).toBeNull();
  });

  it('is content only with the same bytes and the same headers', () => {
    const page = Buffer.from('<p>Hello');
    expect(differences('/', live('<p>Hello'), page, rules)).toEqual([]);
    expect(differences('/', live('<p>Hello<script src="/x.js">'), page, rules)[0]).toMatch(/not the same/);
    expect(differences('/', live('<p>Hello', { 'x-content-type-options': 'none' }), page, rules)[0]).toMatch(/x-content-type-options/);
    expect(differences('/', live('<p>Hello', { 'set-cookie': 'id=1' }), page, rules)[0]).toMatch(/set-cookie/);
    expect(differences('/', live('', { status: 503 }), page, rules)).toEqual(['/: the site answered 503']);
  });

  it('tells the same trouble with many files once', () => {
    const many = ['/', '/a/', '/b.js', '/c.js'].map((path) => `${path}: the header x is "", not "y"`);
    expect(brief([...many, '/d.js: the site answered 404', 'the site answered 200 to a POST, not 405 (not allowed)'])).toEqual([
      '4 files, such as /: the header x is "", not "y"', '/d.js: the site answered 404', 'the site answered 200 to a POST, not 405 (not allowed)',
    ]);
    expect(brief(many.slice(1))).toEqual(many.slice(1));
  });

  it('needs scripts, styles and pages to come as what they are', () => {
    const code = Buffer.from('1;');
    const sent = (path, type) => differences(path, live('1;', { 'content-type': type }), code, rules);
    expect([sent('/sw.js', 'text/javascript'), sent('/a.mjs', 'application/javascript; charset=utf-8'), sent('/a.css', 'text/css'), sent('/a.wasm', 'application/wasm'), sent('/a.bcmap', 'application/octet-stream')].flat()).toEqual([]);
    expect(sent('/a.mjs', 'application/octet-stream')).toEqual(["/a.mjs: is sent as application/octet-stream, which browsers don't accept for it"]);
    expect([sent('/', 'text/plain'), sent('/merge-pdf/', 'text/plain'), sent('/a.css', 'text/plain'), sent('/a.wasm', 'text/plain')].flat()).toHaveLength(4);
  });
});
