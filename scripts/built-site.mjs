// The built site as the host serves it: which file is at which address, and
// with which headers. Used to serve a build on this computer the way visitors
// get it (network-check.mjs), to compare the live site with a build
// (compare-live.mjs), to print the site's own policy on its pages, and to
// write the settings of other servers (server-settings.mjs).
import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const walk = (dir) => readdirSync(dir).flatMap((name) => { const p = join(dir, name); return statSync(p).isDirectory() ? walk(p) : [p]; });

/** The files of a build, by the address each is served at. */
export function builtFiles(dist) {
  const files = new Map();
  for (const file of walk(dist)) {
    const path = `/${relative(dist, file).split(sep).join('/')}`;
    if (path !== '/_headers' && path !== '/_redirects') files.set(path.replace(/(^|\/)index\.html$/, '$1'), file); // those two are the host's own
  }
  return files;
}

/** The types of the site's files; older servers don't know them all, and a browser runs no script whose type is wrong. */
export const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
};

// Cloudflare runs the rules of public/_headers whose pattern matches a path in
// the byte order of their patterns; a header set by two of them is joined with
// a comma, and "! Name" drops what an earlier rule set.

/** The rules in a _headers file: [{ pattern, lines: [{ name, value } | { name, drop: true }] }]. */
export function headerRules(text) {
  const rules = [];
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) { rules.push({ pattern: line.trim(), lines: [] }); continue; }
    const own = rules.at(-1);
    if (!own) throw new Error(`_headers: "${line.trim()}" comes before any path`);
    const drop = line.trim().match(/^!\s*(\S+)$/);
    const at = line.indexOf(':');
    if (drop) own.lines.push({ name: drop[1].toLowerCase(), drop: true });
    else own.lines.push({ name: line.slice(0, at).trim().toLowerCase(), value: line.slice(at + 1).trim() });
  }
  return rules.sort((a, b) => (a.pattern < b.pattern ? -1 : a.pattern > b.pattern ? 1 : 0));
}

/**
 * The headers a path is served with, by name.
 * @returns {Record<string, string>}
 */
export function headersFor(path, rules) {
  const out = {};
  for (const { pattern, lines } of rules) {
    const re = new RegExp(`^${pattern.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
    if (!re.test(path)) continue;
    for (const l of lines) {
      if (l.drop) delete out[l.name];
      else out[l.name] = out[l.name] === undefined ? l.value : `${out[l.name]}, ${l.value}`;
    }
  }
  return out;
}
