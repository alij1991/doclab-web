// Licence gate for the code that ships to browsers (the production
// dependency tree). An ALLOW-list, evaluated as SPDX expressions:
//   "A AND B" passes only if both are allowed (so "Apache-2.0 AND LGPL-3.0"
//   fails), "A OR B" if either is, "A WITH exception" as A. Unknown, custom
//   or missing licences fail. Replaces the old deny-list, which matched exact
//   strings and let LGPL and compound licences through.
//
// The tree comes from npm itself (`npm query .prod`: every package reached
// from "dependencies", with its package.json), so the gate needs no checker
// package of its own; the one it used pulled in npm's install machinery and
// its advisories.
//
// The bundled fonts (public/fonts) are checked too: every file there must be
// listed in src/lib/fontSources.json with its SHA-256, and a font may carry
// the SIL Open Font License, which is allowed for font files only, never for
// code (the owner's rule): no package in the tree may use it.
//
// Usage: npm run licenses   (exit 1 on any violation)
import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const ALLOWED = new Set([
  'MIT',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'Zlib',
  'CC0-1.0',
  'BlueOak-1.0.0',
  'Unlicense',
]);

/** Licences allowed for font files only: never for code, so never on the allow-list above. */
export const FONT_ONLY = new Set(['OFL-1.1']);
const FONT_FILE = /\.(ttf|otf)$/i;
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

/**
 * What is wrong with the bundled fonts in `dir`, given the manifest (empty
 * when nothing): every file there is listed with a matching SHA-256, every
 * listed font is a font file with an allowed or font-only licence and its
 * licence text beside it, and nothing else is there.
 */
export function fontProblems(dir, manifest, hash = sha256) {
  const listed = new Map([...manifest.fonts, ...manifest.licences].map((e) => [e.file, e]));
  const present = existsSync(dir) ? readdirSync(dir) : [];
  const out = [];
  for (const file of present) {
    const entry = listed.get(file);
    if (!entry) out.push(`${file}: not listed in src/lib/fontSources.json`);
    else if (hash(join(dir, file)) !== entry.sha256) out.push(`${file}: not the file src/lib/fontSources.json lists (SHA-256 differs)`);
  }
  for (const f of manifest.fonts) {
    if (!FONT_FILE.test(f.file)) out.push(`${f.file}: only font files may carry a font licence`);
    if (!FONT_ONLY.has(f.licence) && !isAllowed(f.licence)) out.push(`${f.file}: ${f.licence || '(no licence)'} is not allowed`);
    if (!present.includes(f.file)) out.push(`${f.file}: listed but missing`);
    if (!f.licenceFile || !present.includes(f.licenceFile)) out.push(`${f.file}: its licence text is missing`);
  }
  return out;
}

/** Tokenise an SPDX expression into ids, AND, OR, WITH and parentheses. */
function tokens(expr) {
  return expr.replace(/\(/g, ' ( ').replace(/\)/g, ' ) ').trim().split(/\s+/).filter(Boolean);
}

/**
 * True when the SPDX expression is satisfied by the allow-list. Precedence:
 * WITH binds tightest, then AND, then OR. Throws on malformed input (caller
 * treats that as "not allowed").
 */
export function isAllowed(expr, allowed = ALLOWED) {
  if (typeof expr !== 'string' || !expr.trim()) return false;
  const t = tokens(expr);
  let i = 0;
  const peek = () => t[i];
  const next = () => t[i++];
  function primary() {
    const tok = next();
    if (tok === '(') {
      const v = or();
      if (next() !== ')') throw new Error('unbalanced parentheses');
      return v;
    }
    if (!tok || ['AND', 'OR', 'WITH', ')'].includes(tok.toUpperCase())) throw new Error('expected a licence id');
    let ok = allowed.has(tok.replace(/\+$/, ''));
    if (peek()?.toUpperCase() === 'WITH') { next(); next(); } // an exception never makes a licence less permissive
    return ok;
  }
  function and() {
    let v = primary();
    while (peek()?.toUpperCase() === 'AND') { next(); v = primary() && v; }
    return v;
  }
  function or() {
    let v = and();
    while (peek()?.toUpperCase() === 'OR') { next(); v = and() || v; }
    return v;
  }
  try {
    const v = or();
    return i === t.length ? v : false;
  } catch {
    return false;
  }
}

/**
 * The licence a package.json declares, as an SPDX expression: the `license`
 * field, or the old forms ({ type } and a `licenses` list, any one of which
 * may be chosen). '' when it declares none.
 */
export function declaredLicence(pkg) {
  const one = (l) => (typeof l === 'string' ? l : typeof l?.type === 'string' ? l.type : '');
  if (pkg.license) return one(pkg.license).trim();
  if (Array.isArray(pkg.licenses)) return pkg.licenses.map(one).filter(Boolean).join(' OR ');
  return '';
}

/**
 * The shipped packages whose licence is not on the allow-list, as "name@version: licence".
 * `pkgs` is `npm query .prod` output: private packages (this site itself) are
 * not shipped as a dependency, and a package installed twice counts once.
 */
export function violations(pkgs, allowed = ALLOWED) {
  const bad = new Set();
  for (const p of pkgs) {
    if (p.private) continue;
    const lic = declaredLicence(p);
    if (!isAllowed(lic, allowed)) bad.add(`${p.name}@${p.version}: ${lic || '(none)'}`);
  }
  return [...bad].sort();
}

/** `npm query .prod` with the npm that runs this script (no shell when npm says where it is). */
function productionTree() {
  const opts = { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 };
  const npmCli = process.env.npm_execpath;
  const out = npmCli && /\.c?js$/.test(npmCli)
    ? execFileSync(process.execPath, [npmCli, 'query', '.prod'], opts)
    : execSync('npm query .prod', opts); // run by hand: the npm on the PATH
  return JSON.parse(out);
}

function main() {
  const pkgs = productionTree();
  const bad = violations(pkgs);
  const n = new Set(pkgs.filter((p) => !p.private).map((p) => `${p.name}@${p.version}`)).size;
  const manifest = JSON.parse(readFileSync(join(ROOT, 'src', 'lib', 'fontSources.json'), 'utf8'));
  const fonts = fontProblems(join(ROOT, 'public', 'fonts'), manifest);
  if (bad.length) console.error(`[licence-gate] ${bad.length} of ${n} production packages are not on the allow-list:\n  ` + bad.join('\n  '));
  if (fonts.length) console.error(`[licence-gate] ${fonts.length} problem(s) with the bundled fonts:\n  ` + fonts.join('\n  '));
  if (bad.length || fonts.length) process.exit(1);
  console.log(`[licence-gate] ${n} production packages, all on the allow-list (${[...ALLOWED].join(', ')}).`);
  console.log(`[licence-gate] ${manifest.fonts.length} bundled fonts, each listed with its source and SHA-256, under ${[...FONT_ONLY].join(', ')} (fonts only).`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
