// The versions for hosting DocLab yourself, tried for real: packs the build
// (pack.mjs), builds the container image, and starts it and the other servers
// the archive has settings for, in Docker. Each has to hand out every file of
// the site unchanged, with the headers a copy should have, and take nothing.
//
// Then Chrome uses the image the way network-check.mjs uses the site: every
// tool on real files, once at an address without HTTPS, as many home and
// office networks have. There browsers lack some features, and no tool may
// need them. At a trusted address it also has to work with the server off.
//
// Run it after a build: `npm run self-host-check` (CI does, on every change).
// It needs Docker, and an installed Chrome, Chromium or Edge. The containers it
// starts and the images it builds are removed again. Where Docker can imitate
// other kinds of computer, MORE_PLATFORMS=linux/arm64,linux/arm/v7 tries the
// image for those too.
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { TOOL_IDS } from '../src/i18n/languages.ts';
import { PLAIN_HOST } from './browser.mjs';
import { compareSite } from './compare-live.mjs';
import { networkCheck } from './network-check.mjs';
import { pack } from './pack.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** The names of the images this builds: for this computer, and by platform for others. */
const IMAGE = 'doclab-web:check';
const OTHERS = Object.fromEntries((process.env.MORE_PLATFORMS ?? '').split(',').filter(Boolean).map((p) => [p, `${IMAGE}-${p.replaceAll('/', '-')}`]));

const run = (...args) => promisify(execFile)('docker', args, { maxBuffer: 1e8 });
const docker = async (...args) => (await run(...args)).stdout.trim();

// However this script ends, by an error or by Ctrl+C, nothing it started may stay behind.
const started = new Set();
process.once('exit', () => {
  if (started.size) spawnSync('docker', ['rm', '--force', ...started]);
  spawnSync('docker', ['rmi', IMAGE, ...Object.values(OTHERS)]);
});
process.once('SIGINT', () => { process.exit(130); });

/** Starts a container and waits until it answers: { address, port, log(), stop(), remove() }. */
async function start(port, ...args) {
  const id = await docker('create', '--publish', `127.0.0.1::${port}`, ...args);
  started.add(id);
  const container = {
    log: async () => { const { stdout, stderr } = await run('logs', id); return (stdout + stderr).trim(); },
    stop: () => docker('stop', id),
    remove: async () => { await docker('rm', '--force', id); started.delete(id); },
  };
  try {
    await docker('start', id);
    for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((r) => { setTimeout(r, 100); })) {
      container.port = (await docker('port', id, `${port}/tcp`)).match(/:(\d+)/)?.[1]; // known only a moment after the start
      container.address = `http://127.0.0.1:${container.port}`;
      if (container.port && await fetch(container.address).then((r) => r.ok, () => false)) return container;
    }
    throw new Error('it does not answer');
  } catch (e) {
    const said = await container.log().catch(() => '');
    await container.remove();
    throw new Error(`${e.message.trim()} (the container said "${said}")`, { cause: e });
  }
}

/** What is wrong with how a server hands out the site. */
async function problemsAt(address, dist) {
  const { stopped, problems = [] } = await compareSite(dist, address);
  if (stopped) return [stopped];
  const missing = await fetch(`${address}/nothing-here/`);
  if (missing.status !== 404 || await missing.text() !== readFileSync(join(dist, '404.html'), 'utf8')) problems.push(`an address that doesn't exist: ${missing.status}, or not the site's own page about it`);
  // Behind a proxy that adds HTTPS, a server that named itself here would send visitors away from it.
  const slash = await fetch(`${address}/merge-pdf`, { redirect: 'manual' });
  if (slash.headers.get('location') !== '/merge-pdf/') problems.push(`/merge-pdf leads to ${slash.headers.get('location')}, not /merge-pdf/`);
  const zipped = await fetch(address, { headers: { 'accept-encoding': 'gzip' } });
  if (zipped.headers.get('content-encoding') !== 'gzip') problems.push('pages are not compressed');
  return problems;
}

export async function selfHostCheck(dist, version) {
  const { folder } = pack(dist, join(ROOT, 'release'), version);
  const own = (file, target) => ['--mount', `type=bind,source=${join(folder, file)},target=${target},readonly`];
  // At a name of its own Caddy would ask for a certificate, which only the owner of the name can get.
  const caddyfile = join(ROOT, 'release', 'Caddyfile.check');
  writeFileSync(caddyfile, readFileSync(join(folder, 'Caddyfile'), 'utf8').replace(/^pdf\.example\.com \{/m, ':80 {'));
  // With what compose.yaml allows it, and no more.
  const image = (...args) => () => start(8080, '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', ...args);
  const nginx = (version) => () => start(80, ...own('nginx.conf', '/etc/nginx/conf.d/default.conf'), ...own('site', '/var/www/doclab/site'), version);
  const servers = {
    'the image': image(IMAGE),
    ...Object.fromEntries(Object.entries(OTHERS).map(([platform, name]) => [`the image for ${platform}`, image('--platform', platform, name)])),
    'nginx 1.18': nginx('nginx:1.18-alpine'),
    nginx: nginx('nginx:stable-alpine-slim'),
    Caddy: () => start(80, '--mount', `type=bind,source=${caddyfile},target=/etc/caddy/Caddyfile,readonly`, ...own('site', '/srv/doclab/site'), 'caddy:2-alpine'),
  };
  await docker('build', '--quiet', '--tag', IMAGE, folder);
  for (const [platform, name] of Object.entries(OTHERS)) await docker('build', '--quiet', '--platform', platform, '--tag', name, folder);
  const problems = (await Promise.all(Object.entries(servers).map(async ([name, server]) => {
    let container;
    try {
      container = await server();
      return (await problemsAt(container.address, dist)).map((p) => `${name}: ${p}`);
    } catch (e) {
      return [`${name}: ${e.message}`];
    } finally {
      await container?.remove();
    }
  }))).flat();

  // Tools that miss a file wait for it, so there is no use in trying them yet.
  if (problems.length) return { problems };

  // The tools, on the image: everywhere at an address without HTTPS, and at a trusted one until the server is off.
  const runs = await Promise.all([[PLAIN_HOST, TOOL_IDS], ['localhost', ['merge']]].map(async ([host, tools]) => {
    const container = await servers['the image']();
    try {
      const r = await networkCheck(dist, tools, { origin: `http://${host}:${container.port}`, stop: container.stop });
      problems.push(...r.problems.map((p) => `the image at http://${host}: ${p}`));
      if (r.offline !== (host === 'localhost')) problems.push(`the image at http://${host}: the browser ${r.offline ? 'trusts' : 'does not trust'} this address, so this was not the test it should be`);
      const log = await container.log();
      if (log) problems.push(`the image writes a log about its visitors: ${log.slice(0, 300)}`);
      return r;
    } finally {
      await container.remove();
    }
  }));
  return { servers: Object.keys(servers), runs, problems };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const dist = join(ROOT, 'dist');
  if (!existsSync(join(dist, 'sw.js'))) {
    console.error('There is no built site in dist: run npm run build first.');
    process.exit(1);
  }
  const begun = Date.now();
  const { servers, runs, problems } = await selfHostCheck(dist, process.argv[2]);
  if (problems.length) {
    console.error(`Self-host check failed:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`[self-host-check] ${servers.join(', ')}: each hands out every file unchanged, with a copy's headers, and takes nothing.`);
  console.log(`[self-host-check] ${runs[0].browser} on the image: ${runs[0].tools} tools did their jobs at an address without HTTPS, and sent nothing. At a trusted address the site also worked with the server off.`);
  console.log(`[self-host-check] It took ${Math.round((Date.now() - begun) / 1000)} s.`);
}
