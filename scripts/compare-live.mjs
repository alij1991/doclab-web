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
//
// What it can't see: a file the site might serve that no build has, because a
// site can't be asked for a list; and a site that answered someone else
// differently.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { builtFiles, headerRules, headersFor } from './built-site.mjs';

const LIVE = 'https://doc-lab.net';
/** Headers that would tell the browser to keep something about the visitor, or to load or open something more. */
const UNWANTED = ['set-cookie', 'link', 'refresh', 'reporting-endpoints', 'content-security-policy-report-only'];

/** The commit a page of the site says it was built from (the link in its footer), or null. */
export const commitIn = (html) => html.match(/\/commit\/([0-9a-f]{40})\b/)?.[1] ?? null;

/** What is different about a file as the live site serves it: a list of short descriptions, empty when nothing is. */
export function differences(path, live, local, rules) {
  const out = [];
  if (live.status !== 200) return [`${path}: the site answered ${live.status}`];
  if (!live.bytes.equals(local)) out.push(`${path}: not the same (${local.length} bytes here, ${live.bytes.length} on the site)`);
  for (const [name, value] of Object.entries(headersFor(path, rules))) {
    if (live.headers.get(name) !== value) out.push(`${path}: the header ${name} is "${live.headers.get(name) ?? ''}", not "${value}"`);
  }
  for (const name of UNWANTED) if (live.headers.has(name)) out.push(`${path}: an unexpected header, ${name}: ${live.headers.get(name)}`);
  return out;
}

/** What the site answers. A failed connection or a passing trouble of the host's (5xx) is no difference: it is asked again. */
export async function get(path, init, pause = 2000) {
  for (let left = 3; ; left--) {
    try {
      const res = await fetch(LIVE + path, { cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(30_000), ...init });
      const bytes = Buffer.from(await res.arrayBuffer());
      if (res.status < 500 || left <= 1) return { status: res.status, headers: res.headers, bytes };
    } catch (e) {
      if (left <= 1) throw new Error(`${LIVE}${path} did not answer: ${e.cause?.message ?? e.message}`, { cause: e });
    }
    await new Promise((r) => { setTimeout(r, pause); });
  }
}
const liveCommit = async () => {
  const commit = commitIn((await get('/')).bytes.toString('utf8'));
  if (!commit) throw new Error('The live site does not say which commit it was built from.');
  return commit;
};

export async function compareLive(dist) {
  const commit = await liveCommit();
  const own = commitIn(readFileSync(join(dist, 'index.html'), 'utf8'));
  if (own !== commit) return { stopped: `${dist} was built from ${own ?? 'an unknown commit'}, but the live site from ${commit}. Run "git checkout ${commit}", "npm ci" and "npm run build", then compare again.` };
  const rules = headerRules(readFileSync(join(dist, '_headers'), 'utf8'));
  const files = [...builtFiles(dist)];
  const problems = [];
  const queue = [...files];
  await Promise.all(Array.from({ length: 12 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [path, file] = next;
      const at = path === '/404.html' ? '/404' : path; // served without its ending
      const live = await get(at);
      problems.push(...differences(at, live, readFileSync(file), rules));
    }
  }));
  // There is nothing on the other end that takes a file.
  for (const method of ['POST', 'PUT']) {
    const { status } = await get('/', { method, body: 'a test, not a file' });
    if (status !== 405) problems.push(`the site answered ${status} to a ${method}, not 405 (not allowed)`);
  }
  if (await liveCommit() !== commit) return { stopped: 'The site was updated during the comparison. Run it again.' };
  return { commit, files: files.length, problems: problems.sort(), reports: (await get('/')).headers.get('nel') };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const dist = process.argv[2] ?? 'dist';
  if (dist === '--commit') {
    console.log(await liveCommit());
  } else if (!existsSync(join(dist, 'index.html'))) {
    console.error(`There is no built site in ${dist}: run npm run build first.`);
    process.exitCode = 1;
  } else {
    const { stopped, commit, files, problems, reports } = await compareLive(dist);
    if (stopped) {
      console.error(stopped);
      process.exitCode = 1;
    } else if (problems.length) {
      console.error(`The live site is not the same as this build of ${commit.slice(0, 7)}:\n  ${problems.join('\n  ')}`);
      process.exitCode = 1;
    } else {
      console.log(`[compare-live] ${LIVE} is the public source at ${commit}: all ${files} files are the same, byte for byte, with the same headers, and it refuses to be sent anything.`);
      if (reports) console.log(`[compare-live] The host asks browsers to tell it about failed connections (Network Error Logging: ${reports}).`);
    }
  }
}
