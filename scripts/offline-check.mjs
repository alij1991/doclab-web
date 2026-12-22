// The offline claim, tested. Runs the real dist/sw.js in a stand-in for a
// browser (an in-memory Cache API and a network that can be switched off):
// installs it from the built files, switches the network off, then asks it for
// every page and for every file those pages load, following scripts into the
// files they import, the workers they start and the folders pdf.js reads from.
// Each answer must be the built file itself. The OCR files and the fonts,
// which are saved on first use, must be served offline after one use online;
// so must every page of a translation once one of them has been opened, and
// still after the next version has taken over. Called after every
// build (astro.config.mjs), so a build that would break offline use fails;
// also runs by hand: `node scripts/offline-check.mjs dist`.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { TRANSLATIONS, languageOf } from './build-sw.mjs';

const ORIGIN = 'https://doc-lab.net';
// Folders pdf.js, the OCR engine and the PDF worker's fonts come from by name at run time: the
// code holds only the folder, so every file in it counts as needed. The JS
// stand-ins for the WebAssembly decoders are left out: browsers that run the
// site have WebAssembly, so pdf.js never asks for them.
const FOLDER = /^\/(pdfjs\/(?:wasm|cmaps|standard_fonts|iccs)|ocr|fonts)\/$/;
const usedFromFolder = (path) => !/LICENSE|fallback/i.test(path);
// Saved the first time they are used, not when DocLab is first opened.
const ON_FIRST_USE = (path) => path.startsWith('/ocr/') || path.startsWith('/fonts/');
// Pages deliberately not saved for offline use (see precacheUrlFor in build-sw.mjs).
const NOT_OFFLINE = new Set(['/licenses/']);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
  '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.otf': 'font/otf',
};

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}
const toUrlPath = (distDir, abs) => '/' + relative(distDir, abs).split(sep).join('/');

/** The built file a same-origin path is served from, or null. */
function fileFor(distDir, path) {
  let file = join(distDir, ...decodeURIComponent(path).split('/').filter(Boolean));
  if (path.endsWith('/')) file = join(file, 'index.html');
  return existsSync(file) && statSync(file).isFile() ? file : null;
}

/** Same-origin files an HTML page loads by itself: scripts, styles, preloads, icons and the manifest. */
export function htmlRefs(html) {
  const out = new Set();
  for (const m of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) out.add(m[1]);
  for (const m of html.matchAll(/<link\b[^>]*>/g)) {
    const tag = m[0];
    const rel = tag.match(/\brel="([^"]+)"/)?.[1] ?? '';
    const href = tag.match(/\bhref="([^"]+)"/)?.[1];
    // apple-touch-icon is read when a page is added to the home screen, which needs the network anyway.
    if (href && /\b(stylesheet|modulepreload|preload|icon|manifest)\b/.test(rel) && !/apple-touch-icon/.test(rel)) out.add(href);
  }
  for (const m of html.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)) out.add(m[1]);
  return [...out].filter((u) => !/^(https?:)?\/\//.test(u) && !u.startsWith('data:'));
}

/**
 * Same-origin files a script asks for: what it imports (statically or not),
 * the workers it starts, the files Vite preloads for it and the asset paths
 * it names, such as pdf.js's worker and folders. Relative paths are resolved
 * against `from`, the script's own path.
 */
export function jsRefs(code, from) {
  const out = new Set();
  const add = (spec) => {
    // Another site, inline data, or a path built at run time (pdf.js's own `import("${…}")` for a worker it wraps).
    if (/^(https?:)?\/\//.test(spec) || spec.startsWith('data:') || spec.includes('${')) return;
    out.add(new URL(spec, ORIGIN + from).pathname);
  };
  for (const m of code.matchAll(/\b(?:import|export)\s*(?:[\w$*{}\s,]*?\bfrom\s*)?["'](\.{1,2}\/[^"'\n]+|\/[^"'\n]+)["']/g)) add(m[1]);
  // Rolldown (Vite 8) writes these with backticks: import(`./chunk.js`).
  for (const m of code.matchAll(/\bimport\(\s*["'`]([^"'`\n]+)["'`]\s*\)/g)) add(m[1]);
  for (const m of code.matchAll(/new URL\(\s*["'`]([^"'`\n]+)["'`]\s*,\s*import\.meta\.url\s*\)/g)) add(m[1]);
  // Paths written out in full, and Vite's preload lists ("_astro/x.js", relative to the site root).
  for (const m of code.matchAll(/["'`](\/(?:_astro|pdfjs|ocr|fonts)\/[^"'`\s]*)["'`]/g)) out.add(m[1]);
  for (const m of code.matchAll(/["'`](_astro\/[^"'`\s]+)["'`]/g)) out.add('/' + m[1]);
  return [...out];
}

/** Files a stylesheet asks for with url(). */
export function cssRefs(css, from) {
  const out = new Set();
  for (const m of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
    if (/^(data:|https?:|#)/.test(m[1])) continue;
    out.add(new URL(m[1], ORIGIN + from).pathname);
  }
  return [...out];
}

// ---------- A stand-in browser for the service worker ----------

function stub(distDir) {
  let online = true;
  const network = async (input) => {
    if (!online) throw new TypeError('Failed to fetch (offline)');
    const url = new URL(typeof input === 'string' ? input : input.url, ORIGIN);
    if (url.origin !== ORIGIN) throw new TypeError('Failed to fetch (another site)');
    const file = fileFor(distDir, url.pathname);
    if (!file) return new Response('Not found', { status: 404 });
    return new Response(readFileSync(file), { status: 200, headers: { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' } });
  };
  const keyOf = (req) => new URL(typeof req === 'string' ? req : req.url, ORIGIN).href;
  class Cache {
    entries = new Map();
    async match(req) {
      const hit = this.entries.get(keyOf(req));
      return hit ? new Response(hit.body.slice(0), { status: hit.status, headers: hit.headers }) : undefined;
    }
    async put(req, res) {
      this.entries.set(keyOf(req), { body: await res.arrayBuffer(), status: res.status, headers: [...res.headers] });
    }
    async addAll(urls) {
      for (const u of urls) {
        const res = await network(u);
        if (!res.ok) throw new TypeError(`addAll: ${u} answered ${res.status}`);
        await this.put(u, res);
      }
    }
  }
  const stores = new Map();
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Cache());
      return stores.get(name);
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
    async match(req, opts) {
      for (const c of stores.values()) {
        const hit = await c.match(req, opts);
        if (hit) return hit;
      }
      return undefined;
    },
  };
  const listeners = new Map();
  const self = {
    location: new URL('/sw.js', ORIGIN),
    addEventListener: (type, fn) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  const context = vm.createContext({ self, caches, fetch: network, Request, Response, Headers, URL, AbortController, setTimeout, clearTimeout, console });
  vm.runInContext(readFileSync(join(distDir, 'sw.js'), 'utf8'), context, { filename: 'sw.js' });

  async function lifecycle(type, event = {}) {
    const waits = [];
    for (const fn of listeners.get(type) ?? []) fn({ ...event, waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  }
  /** What the service worker answers to a page's message. */
  async function ask(data) {
    let answer;
    await lifecycle('message', { data, ports: [{ postMessage: (a) => { answer = a; } }] });
    return answer;
  }
  /** What the service worker answers for a GET of `path`; null when it lets the request go to the network and that fails. */
  async function get(path, mode = 'cors') {
    const request = { url: ORIGIN + path, method: 'GET', mode, headers: new Headers() };
    let answer = null;
    for (const fn of listeners.get('fetch') ?? []) fn({ request, respondWith: (p) => { answer = p; } });
    if (!answer) answer = network(request);
    try {
      return await answer;
    } catch {
      return null;
    }
  }
  return { lifecycle, ask, get, setOnline: (on) => { online = on; }, caches };
}

async function sameAsBuilt(res, file) {
  if (!res || res.status !== 200) return false;
  return Buffer.from(await res.arrayBuffer()).equals(readFileSync(file));
}

/**
 * Install the built service worker, switch the network off, and check that
 * every page and everything the pages need is served from the device.
 * Returns what was checked and what failed (an empty list when the claim holds).
 */
export async function checkOffline(distDir) {
  const problems = [];
  const sw = stub(distDir);
  await sw.lifecycle('install');
  await sw.lifecycle('activate');

  const allFiles = walk(distDir);
  const pages = allFiles
    .filter((f) => f.endsWith(`${sep}index.html`) || f === join(distDir, 'index.html'))
    .map((f) => toUrlPath(distDir, f).replace(/index\.html$/, ''))
    .filter((p) => !NOT_OFFLINE.has(p))
    .sort();

  // Everything the pages need, followed through scripts and stylesheets.
  const needed = new Set();
  const seen = new Set();
  const queue = [];
  const want = (path) => {
    if (FOLDER.test(path)) {
      const dir = join(distDir, ...path.split('/').filter(Boolean));
      if (!existsSync(dir)) { problems.push(`${path}: a script reads files from this folder, but the build has none`); return; }
      for (const f of walk(dir)) {
        const p = toUrlPath(distDir, f);
        if (usedFromFolder(p)) want(p);
      }
      return;
    }
    if (path.endsWith('/')) return; // a prefix such as "/_astro/", not a file
    if (seen.has(path)) return;
    seen.add(path);
    needed.add(path);
    queue.push(path);
  };
  for (const p of pages) for (const ref of htmlRefs(readFileSync(fileFor(distDir, p), 'utf8'))) want(new URL(ref, ORIGIN + p).pathname);
  want('/manifest.webmanifest');
  while (queue.length) {
    const path = queue.shift();
    const file = fileFor(distDir, path);
    if (!file) { problems.push(`${path}: needed, but not in the build`); continue; }
    if (/\.(m?js)$/.test(path)) for (const r of jsRefs(readFileSync(file, 'utf8'), path)) want(r);
    else if (path.endsWith('.css')) for (const r of cssRefs(readFileSync(file, 'utf8'), path)) want(r);
    else if (path.endsWith('.webmanifest')) {
      for (const icon of JSON.parse(readFileSync(file, 'utf8')).icons ?? []) {
        // The installed app's icons are copied by the system when it installs: only the small one is needed in the page.
        if (/192/.test(icon.sizes ?? '')) want(new URL(icon.src, ORIGIN).pathname);
      }
    }
  }

  // Network off: every page of a language, and every file, from the device.
  const files = [...needed].sort().filter((path) => fileFor(distDir, path));
  const onFirstUse = files.filter(ON_FIRST_USE);
  const languages = Object.fromEntries(TRANSLATIONS.map((code) => [code, pages.filter((p) => languageOf(p) === code)]).filter(([, own]) => own.length));
  const servedOffline = async (language, when = '') => {
    for (const p of pages.filter((path) => languageOf(path) === language)) {
      if (!(await sameAsBuilt(await sw.get(p, 'navigate'), fileFor(distDir, p)))) problems.push(`${p}: the page does not open offline${when}`);
    }
    for (const path of files.filter((f) => !ON_FIRST_USE(f) && languageOf(f) === language)) {
      if (!(await sameAsBuilt(await sw.get(path), fileFor(distDir, path)))) problems.push(`${path}: not served offline${when}`);
    }
  };
  sw.setOnline(false);
  await servedOffline('en');
  // A page that was never saved says so, in its own language: the licences, and a translation nobody has opened.
  for (const [path, language] of [['/licenses/', 'en'], ...Object.entries(languages).map(([code, own]) => [own[0], code])]) {
    const unsaved = await sw.get(path, 'navigate');
    if (!unsaved || unsaved.status !== 503 || !(await unsaved.text()).includes(`<html lang="${language}">`)) problems.push(`${path}: a page that was never saved should say so offline`);
  }

  // A translation: one of its pages, opened online, asks for all of them.
  for (const [code, own] of Object.entries(languages)) {
    sw.setOnline(true);
    if ((await sw.ask({ type: 'saveLanguage', language: code })) !== true) problems.push(`${own[0]}: opening it did not save the pages in its language`);
    sw.setOnline(false);
    await servedOffline(code, ' after its language was opened');
  }

  // The next version saves the languages this device has, and removes the old copy.
  if (Object.keys(languages).length) {
    sw.setOnline(true);
    const older = await sw.caches.open('doclab-precache-older');
    for (const code of Object.keys(languages)) await older.put(`/${code}/`, await sw.get(`/${code}/`, 'navigate'));
    for (const name of await sw.caches.keys()) if (name.startsWith('doclab-precache-') && name !== 'doclab-precache-older') await sw.caches.delete(name);
    await sw.lifecycle('install');
    await sw.lifecycle('activate');
    sw.setOnline(false);
    if ((await sw.caches.keys()).includes('doclab-precache-older')) problems.push('sw.js: an update leaves the old copy on the device');
    for (const language of ['en', ...Object.keys(languages)]) await servedOffline(language, ' after an update');
  }

  // A language saved into the old copy after the next version had installed comes along when that one takes over.
  if (Object.keys(languages).length) {
    sw.setOnline(true);
    for (const name of await sw.caches.keys()) if (name.startsWith('doclab-precache-')) await sw.caches.delete(name);
    await sw.lifecycle('install');
    const late = await sw.caches.open('doclab-precache-older');
    for (const own of Object.values(languages)) for (const p of own) await late.put(p, await sw.get(p, 'navigate'));
    for (const path of files.filter((f) => languageOf(f) !== 'en')) await late.put(path, await sw.get(path));
    sw.setOnline(false);
    await sw.lifecycle('activate');
    for (const language of Object.keys(languages)) await servedOffline(language, ' after an update that had installed before the language was saved');
  }

  // OCR: once used online, served offline.
  sw.setOnline(true);
  for (const path of onFirstUse) await sw.get(path);
  sw.setOnline(false);
  for (const path of onFirstUse) {
    if (!(await sameAsBuilt(await sw.get(path), fileFor(distDir, path)))) problems.push(`${path}: not served offline after first use`);
  }

  const translated = Object.fromEntries(Object.entries(languages).map(([code, own]) => [code, own.length]));
  return { pages: pages.length, files: needed.size - onFirstUse.length, onFirstUse: onFirstUse.length, translated, problems };
}

/** Throws, listing what failed, unless every page and file is served offline. */
export async function assertOffline(distDir) {
  const r = await checkOffline(distDir);
  if (r.problems.length) {
    throw new Error(`Offline check failed:\n  ${r.problems.join('\n  ')}`);
  }
  const translated = Object.entries(r.translated).map(([code, n]) => `, ${n} of them (${code}) once that language is used`).join('');
  console.log(`[offline-check] with the network off: ${r.pages} pages${translated}, and ${r.files} files served from the device; ${r.onFirstUse} OCR files and fonts served after first use`);
  return r;
}

// CLI: node scripts/offline-check.mjs [distDir]
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  assertOffline(process.argv[2] ?? 'dist').catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
