// Generates dist/sw.js after `astro build`: a small, dependency-free service
// worker that precaches everything the tools need, so a page that has
// finished loading once keeps working with no connection (the claim the copy
// makes). Called from the `doclab-service-worker` integration in
// astro.config.mjs; can also be run by hand: `node scripts/build-sw.mjs dist`.
//
// Precached (one consistent set per build): every page in English, all of
// /_astro (CSS, page scripts, both workers), the pdf.js image decoders
// (WebAssembly), CMYK profile, standard fonts and CMaps (about 2 MB together,
// so a file that needs them, such as one in Chinese or Japanese, also opens
// offline), the icon and the manifest. A translation's pages join them when a
// visitor first opens one of them, and later versions then save that language
// as they install; nobody downloads a language they don't use.
// Cached on first use instead: the OCR engine and
// languages (about 30 MB, and only for those who use OCR), and the fonts for
// text in other scripts (/fonts/, 0.4 to 8 MB each, fetched one by one when
// text needs them). Each set goes in a cache named after its own contents, so
// it outlives deploys that leave it unchanged. Never cached: anything
// cross-origin, and non-GET requests.
// scripts/offline-check.mjs runs this worker against the build with the
// network off, so the claim is tested on every build.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const I18N = fileURLToPath(new URL('../src/i18n/', import.meta.url));
/** The translations: each has a folder of words named like the folder its pages are in (/es/). */
export const TRANSLATIONS = readdirSync(I18N, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== 'en').map((d) => d.name).sort();
/** The language a built file belongs to; everything outside a translation's folder counts as English. */
export const languageOf = (url) => TRANSLATIONS.find((code) => url.startsWith(`/${code}/`)) ?? 'en';

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

/** Map a built file to the URL it is served at, or null if it is not precached. */
export function precacheUrlFor(relPath) {
  const p = '/' + relPath.split(sep).join('/');
  if (p === '/sw.js') return null;
  if (p === '/licenses/index.html') return null; // long licence texts, not needed offline
  if (p.endsWith('/index.html')) return p.slice(0, -'index.html'.length); // pages, slash form
  if (p.startsWith('/_astro/')) return p;
  if (/^\/pdfjs\/wasm\/[^/]+\.wasm$/.test(p)) return p; // decoders; the no-wasm JS fallbacks are skipped
  if (/^\/pdfjs\/iccs\/[^/]+\.icc$/.test(p)) return p;
  if (/^\/pdfjs\/cmaps\/[^/]+\.bcmap$/.test(p)) return p;
  if (/^\/pdfjs\/standard_fonts\/[^/]+\.(pfb|ttf)$/.test(p)) return p; // not the licence texts beside them
  // What every page shows or the install prompt needs; never the large originals.
  if (['/logo-28.png', '/logo-56.png', '/favicon.ico', '/icon-192.png', '/manifest.webmanifest'].includes(p)) return p;
  if (languageOf(p) !== 'en' && p.endsWith('/manifest.webmanifest')) return p;
  return null;
}

/** What each language says when a page was never saved (site.json, "offline"). */
function offlineWords() {
  return Object.fromEntries(['en', ...TRANSLATIONS].map((code) => [code, JSON.parse(readFileSync(join(I18N, code, 'site.json'), 'utf8')).offline]));
}

export function buildServiceWorker(distDir) {
  const files = walk(distDir)
    .map((abs) => ({ abs, url: precacheUrlFor(relative(distDir, abs)) }))
    .filter((f) => f.url)
    .sort((a, b) => (a.url < b.url ? -1 : 1));
  const words = offlineWords();
  // The version covers the translations too: a new wording is a new version.
  const hash = createHash('sha256').update(JSON.stringify(words));
  const sizes = { en: 0 };
  for (const f of files) {
    const data = readFileSync(f.abs);
    const lang = languageOf(f.url);
    sizes[lang] = (sizes[lang] ?? 0) + data.length;
    hash.update(f.url).update('\0').update(data);
  }
  const version = hash.digest('hex').slice(0, 12);
  const urls = files.map((f) => f.url).filter((url) => languageOf(url) === 'en');
  const languages = {};
  for (const { url } of files) if (languageOf(url) !== 'en') (languages[languageOf(url)] ??= []).push(url);
  const ocr = folderVersion(distDir, 'ocr');
  const fonts = folderVersion(distDir, 'fonts');
  const values = { VERSION: version, OCR: ocr, FONTS: fonts, URLS: JSON.stringify(urls), LANGUAGES: JSON.stringify(languages), OFFLINE: JSON.stringify(words) };
  writeFileSync(join(distDir, 'sw.js'), TEMPLATE.replace(/__([A-Z]+)__/g, (_, name) => values[name]));
  const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
  const translated = Object.entries(languages).map(([code, own]) => `; ${code}, when used: ${own.length} files, ${kb(sizes[code])}`).join('');
  console.log(`[service-worker] dist/sw.js: ${urls.length} files precached (${kb(sizes.en)} before compression${translated}), version ${version}, OCR files ${ocr}, fonts ${fonts}`);
  return { version, urls, languages, bytes: sizes.en, ocr, fonts };
}

/** A short hash of every file under dist/<folder>, names included ('none' when there are none). */
export function folderVersion(distDir, folder) {
  const dir = join(distDir, folder);
  let files;
  try { files = walk(dir); } catch { return 'none'; }
  const hash = createHash('sha256');
  for (const abs of files.sort()) hash.update(relative(dir, abs).split(sep).join('/')).update('\0').update(readFileSync(abs));
  return hash.digest('hex').slice(0, 12);
}

const TEMPLATE = `/* DocLab offline support. Generated by scripts/build-sw.mjs at build time;
   do not edit dist/sw.js by hand. Nothing here talks to any other site. */
const VERSION = '__VERSION__';
const PRECACHE = 'doclab-precache-' + VERSION;
const OCR = 'doclab-ocr-__OCR__'; // the OCR engine and languages, cached on first use, kept while unchanged
const FONTS = 'doclab-fonts-__FONTS__'; // fonts for text in other scripts, the same way
// Everything here is same-origin and identical for every requester, so cache
// lookups ignore Vary: module scripts are requested with an Origin header the
// stored requests lack, and "Vary: Origin" would otherwise turn every lookup
// into a miss (and offline into a failure).
const MATCH = { ignoreVary: true };
const PRECACHE_URLS = __URLS__;
// The pages of each translation, saved when one of them is first opened.
const LANGUAGES = __LANGUAGES__;
const OFFLINE = __OFFLINE__;
const NETWORK_TIMEOUT_MS = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const languages = await savedLanguages();
    const cache = await caches.open(PRECACHE);
    await cache.addAll([...PRECACHE_URLS, ...languages.flatMap((code) => LANGUAGES[code])]);
  })());
});

self.addEventListener('message', (event) => {
  const { type, language } = event.data || {};
  // A visitor who chose to reload into a new version: take over now.
  if (type === 'skipWaiting') self.skipWaiting();
  // A translated page asks for its language to be saved, and hears whether it is.
  if (type === 'saveLanguage') {
    event.waitUntil(saveLanguage(language).catch(() => false).then((saved) => event.ports[0].postMessage(saved)));
  }
});

// The translations an earlier version saved on this device: the new one saves them too.
async function savedLanguages() {
  const saved = [];
  for (const key of await caches.keys()) {
    if (!key.startsWith('doclab-precache-') || key === PRECACHE) continue;
    const cache = await caches.open(key);
    for (const code of Object.keys(LANGUAGES)) {
      if (!saved.includes(code) && (await cache.match('/' + code + '/', MATCH))) saved.push(code);
    }
  }
  return saved;
}

// Saves a translation's pages; true once all of them are on the device. A page
// that names a script or a style this version doesn't have comes from a newer
// one: it would not work with the files saved here, so nothing is saved and
// the newer version, once it has taken over, does it.
async function saveLanguage(code, get = fetch) {
  const urls = Object.keys(LANGUAGES).includes(code) ? LANGUAGES[code] : [];
  if (!urls.length) return false;
  const cache = await caches.open(PRECACHE);
  const have = await Promise.all(urls.map((url) => cache.match(url, MATCH)));
  if (have.every(Boolean)) return true;
  const pages = await Promise.all(urls.map((url) => get(url)));
  const texts = await Promise.all(pages.map((res) => (res.ok ? res.clone().text() : null)));
  const known = new Set(PRECACHE_URLS);
  if (!texts.every((text) => text !== null && (text.match(/\\/_astro\\/[^"'\\s)]+/g) || []).every((path) => known.has(path)))) return false;
  await Promise.all(urls.map((url, i) => cache.put(url, pages[i])));
  return true;
}

// A page as an earlier version saved it, or else from the network.
async function savedBefore(url) {
  for (const key of await caches.keys()) {
    if (!key.startsWith('doclab-precache-') || key === PRECACHE) continue;
    const hit = await (await caches.open(key)).match(url, MATCH);
    if (hit) return hit;
  }
  return fetch(url);
}

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // A translation the version before this one saved after this one had
    // installed is only in the old copy: bring it over before that goes.
    for (const code of await savedLanguages()) await saveLanguage(code, savedBefore).catch(() => false);
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('doclab-') && k !== PRECACHE && k !== OCR && k !== FONTS).map((k) => caches.delete(k)));
    // Take over the page that installed us, so it keeps working offline right away.
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') event.respondWith(page(req, url));
  else if (url.pathname.startsWith('/ocr/')) event.respondWith(onDemand(req, OCR));
  else if (url.pathname.startsWith('/fonts/')) event.respondWith(onDemand(req, FONTS));
  else event.respondWith(asset(req));
});

// Pages: the network first, so a new deploy shows up at once; the saved copy
// when offline (or when the network is too slow). Saved pages are never
// overwritten mid-version, so a page and the scripts it names stay in step.
// A page that was never saved says so, rather than showing another page.
async function page(req, url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), NETWORK_TIMEOUT_MS);
  try {
    return await fetch(req, { signal: ctrl.signal });
  } catch {
    const cache = await caches.open(PRECACHE);
    const path = url.pathname.endsWith('/') ? url.pathname : url.pathname + '/';
    return (await cache.match(path, MATCH)) || offlinePage(url.pathname);
  } finally {
    clearTimeout(timer);
  }
}

// Scripts, styles, workers, decoders, fonts and CMaps: from the precache, else the network.
async function asset(req) {
  return (await caches.match(req, MATCH)) || fetch(req);
}

// The OCR files and the fonts: saved the first time they are needed.
async function onDemand(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req, MATCH);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

// In the language of the address asked for. Its link goes to the English
// editor, which is always saved.
function offlinePage(path) {
  const code = Object.keys(LANGUAGES).find((c) => path.startsWith('/' + c + '/')) || 'en';
  const { title, heading, text } = OFFLINE[code];
  return new Response(
    '<!doctype html><html lang="' + code + '"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + title + ' | DocLab</title><body style="font:16px system-ui;margin:3rem auto;max-width:34rem;padding:0 1rem">' +
    '<h1>' + heading + '</h1><p>' + text.replace('<a>', '<a href="/edit-pdf/">') + '</p>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );
}
`;

// CLI: node scripts/build-sw.mjs [distDir]
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  buildServiceWorker(process.argv[2] ?? 'dist');
}
