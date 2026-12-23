// Packs the built site for people who host it themselves. After a build,
// `npm run pack 2026.12.23` makes in release/
//
//   doclab-web/       the site as doc-lab.net serves it, settings for three web
//                     servers, and what the container image is built from
//   doclab-web.zip    the same: the archive on the Releases page
//
// A release has to be a build of a commit and nothing else. Then the archive is
// the same on any computer, byte for byte: every file in it carries the time of
// that commit. (Not a made-up one: web servers tell browsers by it whether a
// saved page is still good, so each version has to be later than the last.)
// Without a version this packs whatever was built, to try it out.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import { changedIn, commitIn } from './compare-live.mjs';
import { serverSettings } from './server-settings.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const NAME = 'doclab-web';

const walk = (dir) => readdirSync(dir).sort().flatMap((name) => { const p = join(dir, name); return statSync(p).isDirectory() ? [...walk(p), p] : [p]; });

const commitTime = (commit) => new Date(Number(execFileSync('git', ['show', '-s', '--format=%ct', commit], { cwd: ROOT, encoding: 'utf8' })) * 1000);

/** A zip of a folder. Its files' times have no time zone: they are written as in UTC, wherever this runs. */
export function zipOf(folder, name, time) {
  const mtime = new Date(time.getUTCFullYear(), time.getUTCMonth(), time.getUTCDate(), time.getUTCHours(), time.getUTCMinutes(), time.getUTCSeconds());
  const files = walk(folder).filter((p) => statSync(p).isFile());
  return zipSync(Object.fromEntries(files.map((p) => [`${name}/${relative(folder, p).split(sep).join('/')}`, readFileSync(p)])), { level: 9, mtime });
}

/** Packs the build in `dist` into the folder `out`, as `version` or, without one, just to try it. */
export function pack(dist, out, version = null) {
  const page = join(dist, 'index.html');
  const home = readFileSync(page, 'utf8');
  const commit = commitIn(home);
  if (version && !/^20\d\d\.\d\d\.\d\d(?:\.[2-9])?$/.test(version)) throw new Error(`"${version}" is not a version: they are dates, such as 2026.12.23, and 2026.12.23.2 for the second one that day.`);
  if (version && (!commit || changedIn(home))) throw new Error('This build has changes that are in no commit, so it can not be released.');
  const time = version ? commitTime(commit) : statSync(page).mtime;
  const folder = join(out, NAME);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  cpSync(dist, join(folder, 'site'), { recursive: true });
  const own = join(ROOT, 'self-host');
  const texts = {
    ...Object.fromEntries([...readdirSync(own).map((file) => join(own, file)), join(ROOT, 'LICENSE')].map((p) => [basename(p), readFileSync(p, 'utf8')])),
    ...serverSettings(readFileSync(join(dist, '_headers'), 'utf8')),
  };
  for (const [file, text] of Object.entries(texts)) writeFileSync(join(folder, file), text.replaceAll('{version}', version ?? 'test').replaceAll('{commit}', commit ?? 'unknown'));
  for (const p of [...walk(folder), folder]) utimesSync(p, time, time);
  const archive = join(out, `${NAME}.zip`);
  const bytes = zipOf(folder, NAME, time);
  writeFileSync(archive, bytes);
  return { folder, archive, bytes: bytes.length, commit, time };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const dist = join(ROOT, 'dist');
  if (!existsSync(join(dist, 'sw.js'))) {
    console.error('There is no built site in dist: run npm run build first.');
    process.exit(1);
  }
  const version = process.argv[2];
  const { archive, bytes, commit, time } = pack(dist, join(ROOT, 'release'), version);
  console.log(`[pack] ${relative(ROOT, archive)}: ${version ? `version ${version}` : 'not a release'}, commit ${commit ?? 'unknown'}, files of ${time.toISOString()}, ${(bytes / 1e6).toFixed(1)} MB`);
}
