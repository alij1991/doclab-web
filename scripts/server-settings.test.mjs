import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { headerRules, headersFor } from './built-site.mjs';
import { copyRules, serverSettings } from './server-settings.mjs';

const text = readFileSync('public/_headers', 'utf8');

describe('the settings for a copy of the site', () => {
  it('are the rules of doc-lab.net, without the one that would bind every other service at the same name', () => {
    const { 'strict-transport-security': bound, ...live } = headersFor('/', headerRules(text));
    expect(bound).toMatch(/^max-age=/);
    expect(headersFor('/', copyRules(text))).toEqual(live);
    expect(headersFor('/_astro/page.js', copyRules(text))).toEqual(live);
    expect(live['content-security-policy']).toContain("connect-src 'self'");
  });

  it('give every server the same headers', () => {
    const settings = serverSettings(text);
    expect(Object.keys(settings)).toEqual(['sws.toml', 'nginx.conf', 'Caddyfile']);
    for (const [file, words] of Object.entries(settings)) {
      for (const [name, value] of Object.entries(headersFor('/', copyRules(text)))) {
        const line = words.split('\n').find((l) => l.toLowerCase().includes(`${name} `));
        expect(line, `${name} in ${file}`).toContain(`"${value}"`);
      }
      expect(words.toLowerCase(), file).not.toContain('strict-transport');
    }
  });

  it('are not written with a value that would mean something else in them', () => {
    expect(() => serverSettings('/*\n  X-Name: $host\n')).toThrow(/x-name/);
  });
});
