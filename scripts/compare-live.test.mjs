import { afterEach, describe, expect, it, vi } from 'vitest';
import { headerRules } from './built-site.mjs';
import { commitIn, differences, get } from './compare-live.mjs';

const rules = headerRules('/*\n  X-Content-Type-Options: nosniff\n');
const live = (body, { status = 200, ...headers } = {}) => ({ status, bytes: Buffer.from(body), headers: new Headers({ 'x-content-type-options': 'nosniff', ...headers }) });

describe('comparing the live site with a build', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks again when the host is in trouble for a moment, and reports trouble that lasts', async () => {
    const answers = (...statuses) => vi.stubGlobal('fetch', vi.fn(async () => {
      const status = statuses.shift();
      if (!status) throw new Error('no connection');
      return new Response('', { status });
    }));
    answers(503, 0, 200);
    expect((await get('/', {}, 0)).status).toBe(200);
    answers(503, 502, 503);
    expect((await get('/', {}, 0)).status).toBe(503);
    answers(404, 200);
    expect((await get('/', {}, 0)).status).toBe(404);
    answers(0, 0, 0);
    await expect(get('/', {}, 0)).rejects.toThrow(/did not answer/);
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
});
