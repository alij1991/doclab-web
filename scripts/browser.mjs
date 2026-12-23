// Drives a real Chrome (or Chromium or Edge) that is already installed, with
// nothing but Node: starts it without a window and talks to it over its own
// DevTools protocol. Only what network-check.mjs needs is here. Every page,
// worker and service worker is held at its very start until its requests are
// being recorded, so none of them can ask for anything unseen.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

const PLACES = {
  win32: ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'].flatMap((name) => (process.env[name]
    ? ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe'].map((p) => join(process.env[name], p)) : [])),
  darwin: ['Google Chrome', 'Chromium', 'Microsoft Edge'].map((app) => `/Applications/${app}.app/Contents/MacOS/${app}`),
  linux: ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']
    .flatMap((name) => (process.env.PATH ?? '').split(delimiter).map((dir) => join(dir, name))),
};

/** The browser to drive: CHROME_PATH, or the first one found where they are usually installed. */
export function findBrowser() {
  const path = [process.env.CHROME_PATH, ...(PLACES[process.platform] ?? PLACES.linux)].find((p) => p && existsSync(p));
  if (!path) throw new Error('No Chrome, Chromium or Edge found. Install one, or set CHROME_PATH to its program file.');
  return path;
}

/** A name for this computer that browsers don't trust the way they trust "localhost": pages there get only what any address without HTTPS gets. */
export const PLAIN_HOST = 'doclab.test';

// The browser's own background traffic (updates, sign-in, suggestions) is not the site's: as little of it as possible.
const QUIET = [
  '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync',
  '--disable-default-apps', '--disable-extensions', '--disable-component-extensions-with-background-pages', '--disable-domain-reliability',
  '--disable-client-side-phishing-detection', '--metrics-recording-only', '--password-store=basic', '--use-mock-keychain',
  '--disable-features=OptimizationHints,MediaRouter,Translate,InterestFeedContentSuggestions,AutofillServerCommunication',
];
const WATCHED = new Set(['page', 'iframe', 'worker', 'shared_worker', 'service_worker']);
/** How long anything may take before it counts as stuck: far more than it needs, even on a slow and busy computer. */
const WAIT_MS = Number(process.env.BROWSER_WAIT_MS ?? 90_000);
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
/** `promise`, or an error that says `message` when it takes longer than `ms`. */
async function within(ms, message, promise) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

/** Removes a folder that a program may only just have let go of. */
export async function removeFolder(path) {
  for (const end = Date.now() + 5000; ;) {
    try { rmSync(path, { recursive: true, force: true }); return; } catch (e) {
      if (Date.now() > end) { console.warn(`Could not remove ${path}: ${e.code}`); return; }
    }
    await sleep(100);
  }
}

/** Starts the browser. `args` are added to its command line. */
export async function launch(args = []) {
  const profile = mkdtempSync(join(tmpdir(), 'doclab-browser-'));
  // CI machines run this inside a throw-away container, where Chrome's own sandbox may be unavailable.
  const child = spawn(findBrowser(), [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1280,900',
    `--host-resolver-rules=MAP ${PLAIN_HOST} 127.0.0.1`, ...QUIET, ...(process.env.CI ? ['--no-sandbox'] : []), ...args, 'about:blank',
  ], { stdio: 'ignore' });
  let failed = '';
  child.once('error', (e) => { failed = e.message; });
  // Ending well is no failure: on Windows, Edge starts a second process for the work and ends the first.
  child.once('exit', (code, signal) => { if (code !== 0) failed = `it ended with ${signal ?? `code ${code}`}`; });
  let address = null;
  for (const end = Date.now() + 30_000; !address;) {
    try { address = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').trim().split('\n'); } catch { /* not written yet */ }
    if (address?.length === 2) break;
    address = null;
    if (failed || Date.now() > end) {
      child.kill();
      await removeFolder(profile);
      throw new Error(`The browser did not start: ${failed || 'it gave no answer within 30 seconds'}.`);
    }
    await sleep(50);
  }
  const socket = new WebSocket(`ws://127.0.0.1:${address[0]}${address[1]}`);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('Could not talk to the browser.')); });
  const browser = new Browser(socket);
  await browser.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  browser.version = (await browser.send('Browser.getVersion')).product;
  const pid = (await browser.send('SystemInfo.getProcessInfo')).processInfo.find((p) => p.type === 'browser').id;
  const running = () => { try { return process.kill(pid, 0); } catch { return false; } };
  const stop = () => { if (running()) process.kill(pid); };
  // However this script ends, by an error or by Ctrl+C, no invisible browser may stay behind.
  process.once('exit', stop);
  process.once('SIGINT', () => { process.exit(130); });
  browser.close = async () => {
    await Promise.race([browser.send('Browser.close').catch(() => {}), sleep(2000)]);
    for (const end = Date.now() + 5000; running() && Date.now() < end;) await sleep(50);
    stop();
    process.off('exit', stop);
    socket.close();
    await removeFolder(profile);
  };
  return browser;
}

class Browser {
  #socket;
  #id = 0;
  #waiting = new Map();
  #downloads = new Map();
  /** The watched pages and workers, by session. */
  sessions = new Map();
  contexts = new Map();
  /** The open pages, by the id of their frame. */
  pages = new Map();

  constructor(socket) {
    this.#socket = socket;
    socket.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (!m.id) { this.#event(m); return; }
      const w = this.#waiting.get(m.id);
      this.#waiting.delete(m.id);
      if (m.error) w?.reject(new Error(`${w.method}: ${m.error.message}`));
      else w?.resolve(m.result);
    };
    socket.onclose = () => { for (const w of this.#waiting.values()) w.reject(new Error(`${w.method}: the browser closed`)); };
  }

  /** Asks the browser (or one of its pages or workers) something. No answer in time is an error, so nothing here waits for ever. (A little more time than `until` takes, whose message says more.) */
  send(method, params = {}, sessionId = undefined) {
    const id = ++this.#id;
    return within(WAIT_MS + 5000, `${method}: no answer`, new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject, method });
      this.#socket.send(JSON.stringify({ id, method, params, sessionId }));
    }));
  }

  #event({ method, params, sessionId }) {
    if (method === 'Target.attachedToTarget') {
      const { sessionId: own, targetInfo: { type, url, targetId, browserContextId } } = params;
      const context = this.contexts.get(browserContextId);
      // Sent together, and answered once the target, held at its start, is let go by the last of them.
      const told = [];
      const tell = (m, p) => { told.push(this.send(m, p, own).catch(() => {})); };
      if (context && WATCHED.has(type)) {
        this.sessions.set(own, { type, url, context, targetId, waiting: new Map(), logged: [] });
        tell('Network.enable', {});
        tell('Log.enable', {});
        tell('Runtime.enable', {});
        if (type !== 'service_worker') tell('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'worker' }, { type: 'shared_worker' }, { type: 'iframe' }, { exclude: true }] });
        if (type === 'page') tell('Page.enable', {});
      }
      tell('Runtime.runIfWaitingForDebugger', {});
      // A page may leave its first, empty document only after the answers: Chrome gives the next one a new process, and
      // what the old one has not confirmed by then is forgotten. Nothing the page does would be recorded.
      if (context && type === 'page') Promise.all(told).then(() => context.ready(targetId).resolve(own));
      return;
    }
    if (method === 'Browser.downloadWillBegin') { this.#downloads.set(params.guid, { page: this.pages.get(params.frameId), name: params.suggestedFilename }); return; }
    if (method === 'Browser.downloadProgress') {
      const { page, name } = this.#downloads.get(params.guid) ?? {};
      if (params.state === 'completed') page?.received({ name, path: join(page.context.folder, params.guid) });
      return;
    }
    const from = this.sessions.get(sessionId);
    if (!from) return;
    const { context, type } = from;
    if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
      from.waiting.delete(params.requestId);
    } else if (method === 'Network.requestWillBeSent') {
      const { request } = params;
      from.waiting.set(params.requestId, request.url);
      context.requests.push({ by: type, method: request.method, url: request.url, body: request.hasPostData === true || !!request.postData, headers: Object.fromEntries(Object.entries(request.headers).map(([k, v]) => [k.toLowerCase(), v])) });
    } else if (method === 'Network.webSocketCreated' || method === 'Network.webTransportCreated') {
      context.requests.push({ by: type, method: 'CONNECT', url: params.url, body: false });
    } else if (method === 'Page.windowOpen') {
      context.requests.push({ by: type, method: 'OPEN', url: params.url, body: false });
    } else if (method === 'Runtime.exceptionThrown') {
      const d = params.exceptionDetails;
      context.errors.push(`${type}: ${d.exception?.description ?? d.text}`.split('\n')[0]);
    } else if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      from.logged.push(params.args.map((a) => a.value ?? a.description ?? a.type).join(' ').split('\n')[0]);
    } else if (method === 'Log.entryAdded' && params.entry.source === 'security') {
      context.errors.push(`${type}: ${params.entry.text}`); // the site's own policy stopped something
    } else if (method === 'Inspector.targetCrashed') {
      context.errors.push(`${type}: crashed`);
    } else if (method === 'Page.loadEventFired') {
      context.loaded.get(sessionId)?.();
    } else if (method === 'Page.javascriptDialogOpening') {
      this.send('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {});
    }
  }

  /** A profile of its own, as if for a visitor who has never been here. What it saves goes to `folder`; what isn't on this computer is asked of `proxy` (a port). */
  async context(folder, proxy) {
    const { browserContextId } = await this.send('Target.createBrowserContext', proxy ? { proxyServer: `http://127.0.0.1:${proxy}`, proxyBypassList: `localhost;127.0.0.1;${PLAIN_HOST}` } : {});
    const context = new Context(this, browserContextId, folder);
    this.contexts.set(browserContextId, context);
    await this.send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: folder, eventsEnabled: true, browserContextId });
    return context;
  }
}

class Context {
  /** Every request its pages and workers made: { by, method, url, body, headers }. */
  requests = [];
  /** What its pages and workers threw, or were stopped from doing. */
  errors = [];
  loaded = new Map();
  #ready = new Map();

  constructor(browser, id, folder) {
    this.browser = browser;
    this.id = id;
    this.folder = folder;
  }

  /** Settled with a page's session as soon as everything the page does is being recorded. */
  ready(targetId) {
    if (!this.#ready.has(targetId)) this.#ready.set(targetId, Promise.withResolvers());
    return this.#ready.get(targetId);
  }

  /** A new page, still empty. */
  async page() {
    const { targetId } = await this.browser.send('Target.createTarget', { url: 'about:blank', browserContextId: this.id, newWindow: true });
    const session = await within(WAIT_MS, 'a new page did not open', this.ready(targetId).promise);
    const page = new Page(this, session, targetId);
    this.browser.pages.set(targetId, page);
    return page;
  }

  async close() {
    await this.browser.send('Target.disposeBrowserContext', { browserContextId: this.id });
    this.browser.contexts.delete(this.id);
  }
}

class Page {
  #files = [];
  #next = null;

  constructor(context, session, targetId) {
    this.context = context;
    this.session = session;
    this.targetId = targetId;
  }

  received(file) { this.#files.push(file); this.#next?.(); }

  /** The next file this page saves: { name, path }. */
  async saved() {
    if (!this.#files.length) await within(WAIT_MS, 'no file was saved', new Promise((resolve) => { this.#next = resolve; }));
    return this.#files.shift();
  }

  send(method, params = {}) { return this.context.browser.send(method, params, this.session); }

  /** Runs in every page opened from now on, before its own scripts. */
  async before(source) { await this.send('Page.addScriptToEvaluateOnNewDocument', { source }); }

  async open(url) {
    const loaded = new Promise((resolve) => { this.context.loaded.set(this.session, resolve); });
    const { errorText } = await this.send('Page.navigate', { url });
    if (errorText) throw new Error(`${url}: ${errorText}`);
    await within(WAIT_MS, '', loaded).catch(() => {
      const { waiting } = this.context.browser.sessions.get(this.session);
      throw new Error(`${url} did not finish loading: still waiting for ${[...new Set(waiting.values())].join(', ') || 'nothing it asked for'}`);
    });
  }

  /** Runs `fn(...args)` in the page and returns its answer. */
  async run(fn, ...args) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
      expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  /** Waits until `fn(...args)` answers something true in the page, and returns it. */
  async until(what, fn, ...args) {
    const late = `waited too long for ${what}`;
    for (const end = Date.now() + WAIT_MS; Date.now() < end; await sleep(40)) {
      const value = await within(end - Date.now(), late, this.run(fn, ...args)); // which may itself wait for something
      if (value) return value;
    }
    throw new Error(late);
  }

  /** Chooses files in a file field, as the visitor would in its dialog. */
  async choose(selector, paths) {
    const { result } = await this.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})` });
    if (!result.objectId) throw new Error(`there is no ${selector}`);
    await this.send('DOM.setFileInputFiles', { files: paths, objectId: result.objectId });
  }

  async click(selector) {
    await this.until(`${selector} to be ready`, (s) => { const el = document.querySelector(s); return !!el && !el.disabled; }, selector);
    await this.run((s) => { document.querySelector(s).click(); }, selector);
  }

  /** Types into a field: its value changes and the page is told, as when a visitor types. */
  async type(selector, value) {
    await this.run((s, v) => {
      const el = document.querySelector(s);
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, selector, value);
  }

  /** For the report of something that went wrong here: what the page tells the visitor, and the errors it has logged. */
  async state() {
    const shown = await within(5000, '', this.run(() => [...document.querySelectorAll('[role=status], [role=alert], #stageEmpty')]
      .filter((el) => el.offsetParent && el.textContent.trim()).map((el) => el.textContent.trim()))).catch(() => null);
    const { logged } = this.context.browser.sessions.get(this.session);
    const list = (words) => words.map((w) => `"${w}"`).join(' and ') || 'nothing';
    return shown ? `the page said ${list(shown)} and logged ${list(logged.slice(-3))}` : 'the page no longer answered';
  }

  async close() {
    this.context.browser.pages.delete(this.targetId);
    await this.context.browser.send('Target.closeTarget', { targetId: this.targetId }).catch(() => {});
  }
}
