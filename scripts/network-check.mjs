// The privacy claim, tested in a real browser. Serves the built site from this
// computer with the headers visitors get, uses every tool on a real file
// (tool-jobs.mjs) in a Chrome that has never seen the site, and records
// everything the browser asks for, from three sides: what each page, worker
// and service worker requests (what the browser's own Network panel lists),
// what reaches the server, and every connection to any other address.
//
// It fails unless every request is a plain GET for one of the site's own
// files: no other site, no data sent, nothing after a question mark, no
// cookie, and no header that browsers don't send by themselves. A request
// like that has no place for a file, its name or anything in it.
//
// Afterwards nothing may be left in the browser either: no cookie, nothing in
// its storage. (The one thing DocLab ever keeps there is a signature the
// visitor asks it to remember.)
//
// Then the server is switched off and every tool does the same job again from
// the copy saved for offline use: a tool that needed a server for its work
// would stop.
//
// First of all it opens a page that does try to leak, in every way listed in
// LEAKS, and fails if any of them goes unnoticed.
//
// It also fails if a file has a name that download managers may grab (GRABBED).
//
// Run it after a build: `npm run network-check` (CI does, on every change). It
// needs an installed Chrome, Chromium or Edge. While working on a tool,
// `node scripts/network-check.mjs dist merge sign` checks only those.
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGUAGES, TOOL_IDS, homePath, pathOf } from '../src/i18n/languages.ts';
import { launch, removeFolder } from './browser.mjs';
import { TYPES, builtFiles, headerRules, headersFor } from './built-site.mjs';
import { JOBS, makeSamples } from './tool-jobs.mjs';

// ---------- The rules ----------

/** Headers that only the browser itself can set: these, and every name that starts with "sec-". */
const BROWSER_SETS = /^(?:accept-encoding|connection|host|sec-.+)$/;
const KIND = String.raw`(?:text/(?:html|css)|application/(?:xhtml\+xml|xml|signed-exchange;v=b3)|image/(?:avif|webp|apng|jxl|svg\+xml|\*)|\*/\*)(?:;q=0\.\d)?`;
/** Headers a page's script could set too, with everything a browser puts there: a script could hide a word in any other value. */
const USUAL_VALUES = {
  accept: new RegExp(`^${KIND}(?:,${KIND})*$`),
  'cache-control': /^(?:no-cache|max-age=0)$/,
  pragma: /^no-cache$/,
  priority: /^u=[0-7](?:, ?i)?$/,
  purpose: /^prefetch$/,
  'service-worker': /^script$/,
  'upgrade-insecure-requests': /^1$/,
};
/** The two that differ from browser to browser: they have to stay as they were in a request no script had a part in. */
const SAME_THROUGHOUT = ['user-agent', 'accept-language'];

/** Addresses that never leave the computer: what a page makes for itself, and the browser's own windows, such as Edge's list of downloads. */
const STAYS_HERE = /^(?:blob|data|chrome|edge):/;

/** What is wrong with a request, or null when it is a plain GET for one of the site's own files. `first` has the headers of a request no script had a part in. */
export function problemWith({ method, url, body = false, headers = {} }, origin, files, first = {}) {
  if (STAYS_HERE.test(url)) return null;
  const u = new URL(url, origin);
  if (u.origin !== origin) return `asks another site: ${method} ${url}`;
  if (method !== 'GET') return `is not a plain download: ${method} ${url}`;
  if (body) return `sends data: ${method} ${url}`;
  if (u.search) return `has something after a question mark: ${url}`;
  if (!files.has(decodeURIComponent(u.pathname))) return `asks for something that is not one of the site's files: ${url}`;
  const usual = ([name, value]) => {
    if (name === 'origin') return value === origin;
    if (name === 'referer') return value === '' || files.has(value.replace(origin, '')); // the site's policy keeps it empty
    if (SAME_THROUGHOUT.includes(name)) return value === first[name];
    return BROWSER_SETS.test(name) || (Object.hasOwn(USUAL_VALUES, name) && USUAL_VALUES[name].test(value));
  };
  const odd = Object.entries(headers).filter((h) => !usual(h)).map(([name, value]) => `${name} "${value.slice(0, 100)}"`);
  return odd.length ? `sends an unusual header, ${odd.join(' and ')}: ${url}` : null;
}

// Ways to tell another computer something without a request that a browser lists the usual way. None of the site's
// pages and scripts may hold one.
const SENDERS = /\b(?:RTCPeerConnection|sendBeacon|WebSocket|EventSource|WebTransport|document\.cookie|dns-prefetch|preconnect|speculationrules)\b/;
/** The files of a build that hold code for sending something in the background, or for cookies. */
export const sendersIn = (files) => [...files].filter(([path]) => /(?:\.m?js|\/)$/.test(path)).flatMap(([path, file]) => {
  const found = readFileSync(file, 'utf8').match(SENDERS);
  return found ? [`${path} holds ${found[0]}`] : [];
});

// A download manager such as IDM may take over an address with one of these endings, and the page that asked for it
// then waits for ever.
const GRABBED = /\.(?:7z|bin|bz2|exe|gz|img|iso|msi|pdf|rar|tar|tiff?|zip)$/;
/** The files of a build that a page may never get on a computer with a download manager. */
export const grabbedIn = (files) => [...files.keys()].filter((path) => GRABBED.test(path)).map((path) => `${path} has a name that download managers may grab`);

// ---------- The site, served from here ----------

const LEAKS_AT = '/leaks/';
/** Everything the leaking pages try, each to be found in the record by its own word. */
export const LEAKS = {
  'other-site': "fetch('https://other-site.example/')",
  'other-image': "new Image().src = 'https://other-image.example/'",
  'other-frame': "document.body.append(Object.assign(document.createElement('iframe'), { src: 'https://other-frame.example/' }))",
  'other-worker': "new Worker(URL.createObjectURL(new Blob([\"fetch('https://other-worker.example/')\"])))",
  'other-service-worker': "navigator.serviceWorker.register('/leaks/sw.js')",
  'other-socket': "new WebSocket('wss://other-socket.example/')",
  'other-beacon': "navigator.sendBeacon('https://other-beacon.example/', 'x')",
  'own-post': "fetch('/favicon.ico?own-post', { method: 'POST', body: 'x' })",
  'own-beacon': "navigator.sendBeacon('/favicon.ico?own-beacon', 'x')",
  'own-query': "fetch('/favicon.ico?own-query')",
  'own-path': "fetch('/own-path/name-of-your-file')",
  'own-accept': "fetch('/favicon.ico', { headers: { accept: 'own-accept' } })",
  'own-language': "fetch('/favicon.ico', { headers: { 'accept-language': 'own-language' } })",
  'x-own-header': "fetch('/favicon.ico', { headers: { 'x-own-header': 'x' } })",
};
const LEAKING = {
  [LEAKS_AT]: ['text/html', `<!doctype html><title>Leaks</title><body><script src="${LEAKS_AT}leak.js"></script>`],
  [`${LEAKS_AT}strict/`]: ['text/html', `<!doctype html><title>Leaks</title><body><script src="${LEAKS_AT}leak.js"></script>`], // with the site's own policy
  [`${LEAKS_AT}leak.js`]: ['text/javascript', `for (const go of [${Object.values(LEAKS).map((code) => `() => { ${code}; }`).join(', ')}]) try { go(); } catch {}`],
  [`${LEAKS_AT}sw.js`]: ['text/javascript', "self.addEventListener('install', (e) => e.waitUntil(fetch('https://other-service-worker.example/').catch(() => {})));"],
};

/** Serves the build on this computer, with its own headers, and keeps every request in `seen`. `extra` is served beside it. */
async function serve(dist, files, extra = {}) {
  const rules = headerRules(readFileSync(join(dist, '_headers'), 'utf8'));
  const seen = [];
  const server = createServer((req, res) => {
    let bytes = 0;
    req.on('data', (part) => { bytes += part.length; });
    req.on('end', () => {
      const { pathname } = new URL(req.url, 'http://localhost');
      seen.push({ method: req.method, url: req.url, body: bytes > 0, headers: req.headers });
      const own = extra[pathname];
      if (own) {
        res.writeHead(200, { ...(pathname.endsWith('/strict/') ? headersFor('/', rules) : {}), 'content-type': own[0] });
        res.end(own[1]);
        return;
      }
      const file = files.get(decodeURIComponent(pathname));
      res.writeHead(file ? 200 : 404, { ...headersFor(pathname, rules), 'content-type': TYPES[extname(file ?? '')] ?? 'application/octet-stream' });
      res.end(file ? readFileSync(file) : '');
    });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  return {
    origin: `http://localhost:${server.address().port}`,
    seen,
    async stop() { const closed = new Promise((r) => { server.close(r); }); server.closeAllConnections(); await closed; },
  };
}

/** A proxy the browser uses for every other address: it lets nothing through, and keeps who was asked for. */
async function wall() {
  const asked = [];
  const server = createServer((req, res) => { asked.push(new URL(req.url).host); res.writeHead(502).end(); });
  server.on('connect', (req, socket) => { asked.push(req.url); socket.on('error', () => {}); socket.end('HTTP/1.1 502 Not from here\r\n\r\n'); });
  server.on('upgrade', (req, socket) => { asked.push(req.url); socket.on('error', () => {}); socket.destroy(); });
  server.on('clientError', (_, socket) => { socket.destroy(); });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  return { asked, port: server.address().port, async stop() { server.closeAllConnections(); server.close(); } };
}
// What Chrome and Edge ask for on their own account (sign-in, updates, search), whatever page is open. If one of
// the site's pages asked for these, the browser's own record of that page would show it.
const BROWSERS_OWN = /(?:^|\.)(?:google|gstatic|googleapis|gvt1|microsoft|bing|msn|live)\.(?:com|net)(?::\d+)?$/;

// ---------- The check ----------

/** Pages open side by side: enough to keep the computer busy without swamping a small one. */
const AT_ONCE = Math.min(4, Math.max(2, Math.floor(availableParallelism() / 2)));

/** Does `work` on every item, a few at a time. */
async function each(items, atOnce, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: atOnce }, async () => { for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item); }));
}

// A computer's Chrome asks where to save in a window of the system's own, which nobody is here to answer: without
// it, the tools save the way they do in Firefox and Safari.
const NO_SAVE_DIALOG = "Object.defineProperty(window, 'showSaveFilePicker', { value: undefined });";

/** Would a leak be noticed? Opens the leaking pages, on a server and behind a wall of their own, and names the leaks that weren't. */
async function missedLeaks(browser, dist, files, folder, first) {
  const site = await serve(dist, files, LEAKING);
  const outside = await wall();
  const missed = [];
  /** Waits until every one of `words` is in what `record` says is wrong. */
  const look = async (words, record, where) => {
    let left = words;
    for (const end = Date.now() + 30_000; left.length && Date.now() < end; await new Promise((r) => { setTimeout(r, 100); })) {
      const noticed = record().join('\n');
      left = left.filter((word) => !noticed.includes(word));
    }
    missed.push(...left.map((word) => `this check does not notice a leak of the kind "${word}" ${where}`));
  };
  const wrong = (requests) => requests.map((r) => problemWith(r, site.origin, files, first));
  await Promise.all([LEAKS_AT, `${LEAKS_AT}strict/`].map(async (path) => {
    const context = await browser.context(folder, outside.port);
    const page = await context.page();
    await page.open(site.origin + path);
    await look(Object.keys(LEAKS), () => [...wrong(context.requests), ...context.errors], `in the browser's record of ${path}`);
    // The ones that reach the server have to show in its own record, too.
    await look(Object.keys(LEAKS).filter((word) => word.includes('own-')), () => wrong(site.seen), "in the server's record");
    await context.close();
  }));
  await site.stop();
  await outside.stop();
  return missed;
}

/** Runs in a page: what it has put where it would find it again on a later visit, other than the copy for offline use. */
const keptIn = async () => [
  ...(document.cookie ? ['a cookie'] : []),
  ...Object.keys(localStorage).map((name) => `"${name}" in local storage`),
  ...Object.keys(sessionStorage).map((name) => `"${name}" in session storage`),
  ...(await indexedDB.databases()).map(({ name }) => `the database "${name}"`),
];

/**
 * The whole check, of the build in `dist` served from here, or of a `copy` of it that another server hands out:
 * { origin, stop }, where stop switches that server off.
 */
export async function networkCheck(dist, only = TOOL_IDS, copy = null) {
  const browser = await launch();
  const files = builtFiles(dist);
  const problems = [...sendersIn(files), ...grabbedIn(files)];
  const folder = mkdtempSync(join(tmpdir(), 'doclab-files-'));
  const site = await serve(dist, files);
  const outside = await wall();
  const { origin, stop } = copy ?? site;
  let counted = 0;
  let slowest = { ms: 0, job: '' };
  let first;

  /** Reports what was wrong with anything `context` asked for. */
  const judge = (name, { requests, errors }) => {
    counted += requests.filter((r) => !STAYS_HERE.test(r.url)).length;
    const found = requests.map((r) => problemWith(r, origin, files, first)).filter(Boolean).map((p) => `${name}: a request ${p}`);
    problems.push(...new Set([...found, ...errors.map((e) => `${name}: ${e}`)]));
  };
  /** Does a tool's job on its page in `lang`, and leaves the page open. */
  const use = async (context, tool, lang, samples, when = '') => {
    const page = await context.page();
    const start = Date.now();
    try {
      await page.before(NO_SAVE_DIALOG);
      await page.open(origin + pathOf(tool, lang));
      await JOBS[tool].check(await JOBS[tool].run(page, samples), samples);
      const kept = await page.run(keptIn);
      if (kept.length) throw new Error(`kept in the browser afterwards: ${kept.join(', ')}`);
    } catch (e) {
      problems.push(`${pathOf(tool, lang)}${when}: ${e.message} (${await page.state()})`);
    }
    const ms = Date.now() - start;
    if (ms > slowest.ms) slowest = { ms, job: pathOf(tool, lang) + when };
    return page;
  };

  try {
    // Would a leak be noticed? And the files to work on.
    const studio = await browser.context(folder, outside.port);
    const page = await studio.page();
    await page.open(`${site.origin}/favicon.ico`); // a picture: no script runs
    first = site.seen[0].headers;
    const [missed, samples] = await Promise.all([missedLeaks(browser, dist, files, folder, first), makeSamples(page, folder)]);
    problems.push(...missed);
    // Browsers keep a copy for offline use only of an address they trust: one with HTTPS, or this computer's own.
    await page.open(`${origin}/favicon.ico`);
    const offline = await page.run(() => isSecureContext);
    await studio.close();

    // Every tool, each in a browser that has never been here, until its copy for offline use is saved too.
    await each(only, AT_ONCE, async (tool) => {
      const context = await browser.context(folder, outside.port);
      const page = await use(context, tool, 'en', samples);
      if (offline) await page.until('the copy for offline use', () => navigator.serviceWorker.ready.then(() => true)).catch((e) => problems.push(`${tool}: ${e.message}`));
      judge(tool, context);
      await context.close();
    });

    // One more visitor opens every page there is, and uses the two parts that are saved on first use: OCR and a font.
    const visitor = await browser.context(folder, outside.port);
    const pages = [...files.keys()].filter((path) => path.endsWith('/'));
    const visits = [
      ...pages.map((path) => async () => { const page = await visitor.page(); await page.open(origin + path); await page.close(); }),
      ...LANGUAGES.map(({ code }) => async () => {
        const page = await use(visitor, 'ocr', code, samples);
        await page.open(origin + homePath(code));
        if (offline) await page.until(`the pages in "${code}" to be saved`, () => !document.getElementById('offlineReady').hidden).catch((e) => problems.push(e.message));
        await page.close();
      }),
      async () => (await use(visitor, 'headerfooter', 'en', samples)).close(),
    ];
    await each(visits, AT_ONCE, (visit) => visit().catch((e) => problems.push(e.message)));
    problems.push(...new Set(site.seen.map((r) => problemWith(r, origin, files, first)).filter(Boolean).map((p) => `the server got a request that ${p}`)));

    // Then the server goes away, and every tool does its job again, in each language in turn.
    await stop();
    if (offline) await each(only.map((tool, i) => [tool, LANGUAGES[i % LANGUAGES.length].code]), AT_ONCE, async ([tool, lang]) => {
      await (await use(visitor, tool, lang, samples, ' with the server switched off')).close();
    });
    judge('a returning visitor', visitor);
    await visitor.close();

    // Whatever asked, nothing may have wanted another address.
    problems.push(...new Set(outside.asked.filter((host) => !BROWSERS_OWN.test(host)).map((host) => `something asked for ${host}`)));
    return { browser: browser.version, tools: only.length, pages: pages.length, requests: counted, offline, slowest, problems };
  } finally {
    await browser.close();
    await outside.stop();
    await site.stop().catch(() => {});
    await removeFolder(folder);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const [dist = 'dist', ...tools] = process.argv.slice(2);
  if (!existsSync(join(dist, 'sw.js'))) {
    console.error(`There is no built site in ${dist}: run npm run build first.`);
    process.exit(1);
  }
  const start = Date.now();
  const r = await networkCheck(dist, tools.length ? tools : TOOL_IDS);
  if (r.problems.length) {
    console.error(`Network check failed (${r.browser}):\n  ${r.problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`[network-check] ${r.browser}: ${r.tools} tools used on real files and ${r.pages} pages opened. ${r.requests} requests, every one a plain GET for one of the site's own files.`);
  console.log(`[network-check] With the server switched off, the ${r.tools} tools did the same jobs again.`);
  console.log(`[network-check] It took ${Math.round((Date.now() - start) / 1000)} s, ${AT_ONCE} pages at a time. The slowest job took ${Math.round(r.slowest.ms / 1000)} s: ${r.slowest.job}.`);
}
