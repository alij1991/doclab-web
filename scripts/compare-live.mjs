// Is the site at doc-lab.net the one in the public repository? Compares every
// file of a build made on your own computer with what the live site serves at
// the same address, byte for byte, and its response headers with the ones in
// public/_headers. `npm run compare-live`, after building the commit the
// footer names (this says which, if the build is of another one); the
// /verify/ page has the commands. .github/workflows/live-site.yml does the
// same every day on GitHub's computers.
//
//   node scripts/compare-live.mjs            compare dist/ with the live site
//   node scripts/compare-live.mjs --commit   only print the commit it was built from
//   node scripts/compare-live.mjs https://pdf.example.com
//                                            the same for a copy that someone hosts
//
// What it can't see: a file the site might serve that no build has, because a
// site can't be asked for a list; and a site that answered someone else
// differently.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import words from '../src/i18n/en/site.json' with { type: 'json' };
import { builtFiles, headerRules, headersFor } from './built-site.mjs';
import { copyRules } from './server-settings.mjs';

const LIVE = 'https://doc-lab.net';
/** Headers that would tell the browser to keep something about the visitor, or to load or open something more. */
const UNWANTED = ['set-cookie', 'link', 'refresh', 'reporting-endpoints', 'content-security-policy-report-only'];

/** What a browser wants a file to be sent as. It runs no script that comes as anything else, and uses no style sheet. */
const NEEDED = [[/\/$/, /^text\/html$/], [/\.m?js$/, /^(?:text|application)\/javascript$/], [/\.css$/, /^text\/css$/], [/\.wasm$/, /^application\/wasm$/]];

/** The commit a page of the site says it was built from (the link in its footer), or null. */
export const commitIn = (html) => html.match(/\/commit\/([0-9a-f]{40})\b/)?.[1] ?? null;

/** Whether a page says that its build has changes that are in no commit: by the end of that sentence in the footer. */
export const changedIn = (html) => html.includes(words.layout.builtFromDirty.split('</a>')[1]);

/** What is different about a file as the site serves it: a list of short descriptions, empty when nothing is. */
export function differences(path, live, local, rules) {
  const out = [];
  if (live.status !== 200) return [`${path}: the site answered ${live.status}`];
  if (!live.bytes.equals(local)) out.push(`${path}: not the same (${local.length} bytes here, ${live.bytes.length} on the site)`);
  for (const [name, value] of Object.entries(headersFor(path, rules))) {
    if (live.headers.get(name) !== value) out.push(`${path}: the header ${name} is "${live.headers.get(name) ?? ''}", not "${value}"`);
  }
  const type = (live.headers.get('content-type') ?? 'nothing').split(';')[0].trim().toLowerCase();
  for (const [ending, needed] of NEEDED) if (ending.test(path) && !needed.test(type)) out.push(`${path}: is sent as ${type}, which browsers don't accept for it`);
  for (const name of UNWANTED) if (live.headers.has(name)) out.push(`${path}: an unexpected header, ${name}: ${live.headers.get(name)}`);
  return out;
}

/** The same trouble with many files, such as a setting a server lacks, told once. */
export const brief = (problems) => [...Map.groupBy(problems, (p) => p.replace(/^\/\S*: /, '')).values()]
  .flatMap((same) => (same.length > 3 ? `${same.length} files, such as ${same[0]}` : same));

/**
 * What a browser says it accepts when someone opens a page. A host may add something to its pages only for that:
 * Cloudflare did so with the script of its Web Analytics until January 2027, and this comparison, which said it accepts
 * anything, was never sent it. Anything is still what a browser accepts for scripts, and for the pages it saves.
 */
const OPENING = { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' };

/** What the site answers. A failed connection or a passing trouble of the host's (5xx) is no difference: it is asked again. */
export async function get(url, init, pause = 2000) {
  for (let left = 3; ; left--) {
    try {
      const res = await fetch(url, { cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(30_000), ...init });
      const bytes = Buffer.from(await res.arrayBuffer());
      if (res.status < 500 || left <= 1) return { status: res.status, headers: res.headers, bytes };
    } catch (e) {
      if (left <= 1) throw new Error(`${url} did not answer: ${e.cause?.message || e.cause?.code || e.message}`, { cause: e });
    }
    await new Promise((r) => { setTimeout(r, pause); });
  }
}
const commitAt = async (site) => {
  const commit = commitIn((await get(`${site}/`)).bytes.toString('utf8'));
  if (!commit) throw new Error(`${site} does not say which commit it was built from.`);
  return commit;
};

/** Compares every file of a build with what `site` serves: the live site, or a copy of it with the settings a copy has. */
export async function compareSite(dist, site = LIVE) {
  const commit = await commitAt(site);
  const home = readFileSync(join(dist, 'index.html'), 'utf8');
  const own = commitIn(home);
  if (own !== commit) return { stopped: `${dist} was built from ${own ?? 'an unknown commit'}, but ${site} from ${commit}. Run "git checkout ${commit}", "npm ci" and "npm run build", then compare again.` };
  const headers = readFileSync(join(dist, '_headers'), 'utf8');
  const rules = site === LIVE ? headerRules(headers) : copyRules(headers);
  const files = [...builtFiles(dist)];
  const problems = [];
  const queue = [...files];
  await Promise.all(Array.from({ length: 12 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [path, file] = next;
      const at = path === '/404.html' && site === LIVE ? '/404' : path; // Cloudflare serves it without its ending
      const local = readFileSync(file);
      const found = differences(at, await get(site + at), local, rules);
      if (file.endsWith('.html')) found.push(...differences(at, await get(site + at, { headers: OPENING }), local, rules));
      problems.push(...new Set(found)); // what is wrong both ways is told once
    }
  }));
  // There is nothing on the other end that takes a file.
  for (const method of ['POST', 'PUT']) {
    const { status } = await get(`${site}/`, { method, body: 'a test, not a file' });
    if (status !== 405) problems.push(`the site answered ${status} to a ${method}, not 405 (not allowed)`);
  }
  if (await commitAt(site) !== commit) return { stopped: 'The site was updated during the comparison. Run it again.' };
  return { commit, changed: changedIn(home), files: files.length, problems: brief(problems.sort()), reports: (await get(`${site}/`)).headers.get('nel') };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const args = process.argv.slice(2);
  const address = args.find((a) => /^https?:\/\//.test(a));
  const site = address ? new URL(address).origin : LIVE;
  const dist = args.find((a) => a !== address) ?? 'dist';
  const fail = (text) => { console.error(text); process.exitCode = 1; };
  try {
    if (dist === '--commit') console.log(await commitAt(site));
    else if (!existsSync(join(dist, 'index.html'))) fail(`There is no built site in ${dist}: run npm run build first.`);
    else {
      const { stopped, commit, changed, files, problems, reports } = await compareSite(dist, site);
      if (stopped) fail(stopped);
      else if (problems.length) fail(`${site} is not the same as this build of ${commit.slice(0, 7)}:\n  ${problems.join('\n  ')}`);
      else console.log(`[compare-live] ${site} is ${changed ? 'this build, which has changes that are in no commit, of' : 'the public source at'} ${commit}: all ${files} files are the same, byte for byte, with the same headers, and it refuses to be sent anything.`);
      if (reports) console.log(`[compare-live] The host asks browsers to tell it about failed connections (Network Error Logging: ${reports}).`);
    }
  } catch (e) {
    fail(e.message); // nothing answers there, or it is another site
  }
}
