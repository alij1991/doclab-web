import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TOOL_IDS } from '../src/i18n/languages.ts';
import { builtFiles, headerRules, headersFor } from './built-site.mjs';
import { LEAKS, grabbedIn, problemWith, sendersIn } from './network-check.mjs';
import { JOBS } from './tool-jobs.mjs';

const SITE = 'http://localhost:4000';
let dist;
let files;
beforeAll(() => {
  dist = mkdtempSync(join(tmpdir(), 'doclab-built-'));
  for (const dir of ['merge-pdf', '_astro', 'ocr']) mkdirSync(join(dist, dir));
  writeFileSync(join(dist, 'index.html'), '<!doctype html>');
  writeFileSync(join(dist, 'merge-pdf', 'index.html'), '<!doctype html>');
  writeFileSync(join(dist, '_astro', 'page.js'), 'fetch("/ocr/eng.traineddata")');
  writeFileSync(join(dist, 'ocr', 'eng.traineddata'), 'model');
  writeFileSync(join(dist, '_headers'), '');
  files = builtFiles(dist);
});
afterAll(() => rmSync(dist, { recursive: true, force: true }));
const FIRST = { 'user-agent': 'Browser/1.0', 'accept-language': 'en-US,en;q=0.9' };
const wrong = (request) => problemWith({ method: 'GET', ...request }, SITE, files, FIRST);

describe('the network check', () => {
  it('has a job for every tool', () => {
    expect(Object.keys(JOBS).sort()).toEqual([...TOOL_IDS].sort());
  });

  it('tries as many leaks as the site says it does', () => {
    expect(readFileSync('src/pages/verify.astro', 'utf8').replace(/\s+/g, ' ')).toContain(`leaks on purpose, in ${Object.keys(LEAKS).length} ways`);
  });

  it('knows the addresses the host serves', () => {
    expect([...files.keys()].sort()).toEqual(['/', '/_astro/page.js', '/merge-pdf/', '/ocr/eng.traineddata']);
  });

  it('accepts a plain download of one of the site\'s files, and what never leaves the computer', () => {
    expect(wrong({ url: `${SITE}/merge-pdf/`, headers: { ...FIRST, host: 'localhost:4000', accept: 'text/html,application/xhtml+xml,image/avif,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7', referer: '', origin: SITE, 'sec-fetch-mode': 'cors' } })).toBeNull();
    expect(wrong({ url: '/_astro/page.js', headers: { referer: `${SITE}/merge-pdf/` } })).toBeNull();
    expect(wrong({ url: `blob:${SITE}/0a1b` })).toBeNull();
    expect(wrong({ url: 'data:image/png;base64,AAAA' })).toBeNull();
    expect(wrong({ url: 'edge://downloads-hub/hub.js' })).toBeNull(); // Edge's own list of downloads
  });

  it.each([
    ['another site', { url: 'https://example.com/merge-pdf/' }],
    ['another port', { url: 'http://localhost:4001/' }],
    ['a site named like a browser\'s own window', { url: 'https://edge/' }],
    ['another program', { method: 'OPEN', url: 'microsoft-edge:https://example.com/' }],
    ['a page opened elsewhere', { method: 'OPEN', url: 'https://example.com/' }],
    ['a socket', { method: 'CONNECT', url: 'ws://localhost:4000/' }],
    ['a POST', { method: 'POST', url: `${SITE}/` }],
    ['a request with a body', { url: `${SITE}/`, body: true }],
    ['words after a question mark', { url: `${SITE}/?name=contract` }],
    ['a name in the path', { url: `${SITE}/contract` }],
    ['a cookie', { url: `${SITE}/`, headers: { cookie: 'a=b' } }],
    ['a header of its own', { url: `${SITE}/`, headers: { 'x-name': 'contract' } }],
    ['a name in the referrer', { url: `${SITE}/`, headers: { referer: `${SITE}/merge-pdf/?contract` } }],
    ['a name in a usual header', { url: `${SITE}/`, headers: { accept: 'contract' } }],
    ['a name beside a usual value', { url: `${SITE}/`, headers: { accept: '*/*,contract' } }],
    ['a language the browser did not name', { url: `${SITE}/`, headers: { 'accept-language': 'de' } }],
    ['another user agent', { url: `${SITE}/`, headers: { 'user-agent': 'Browser/1.0 contract' } }],
    ['a name like a built-in one', { url: `${SITE}/`, headers: { constructor: 'x' } }],
  ])('reports %s', (_, request) => {
    expect(wrong(request)).toEqual(expect.any(String));
  });

  it('finds code that could send in the background, and names that download managers may grab', () => {
    expect(sendersIn(files)).toEqual([]);
    expect(grabbedIn(files)).toEqual([]);
    writeFileSync(join(dist, '_astro', 'stats.js'), 'navigator.sendBeacon("/", name)');
    writeFileSync(join(dist, 'merge-pdf', 'index.html'), '<link rel="dns-prefetch" href="//example.com">');
    writeFileSync(join(dist, 'ocr', 'eng.traineddata.gz'), 'model');
    const now = builtFiles(dist);
    expect(sendersIn(now).sort()).toEqual(['/_astro/stats.js holds sendBeacon', '/merge-pdf/ holds dns-prefetch']);
    expect(grabbedIn(now)).toEqual(['/ocr/eng.traineddata.gz has a name that download managers may grab']);
  });
});

describe('the headers of a built file', () => {
  it('follow the host\'s rules: byte order, joined values, and "!" to drop one', () => {
    const rules = headerRules('# a note\n/_astro/*\n  ! Cache-Control\n  Cache-Control: immutable\n\n/*\n  Cache-Control: max-age=0\n  X-Frame: a: b\n/_astro/*.js\n  X-Frame: c\n');
    expect(headersFor('/merge-pdf/', rules)).toEqual({ 'cache-control': 'max-age=0', 'x-frame': 'a: b' });
    expect(headersFor('/_astro/page.js', rules)).toEqual({ 'cache-control': 'immutable', 'x-frame': 'a: b, c' });
  });
});
