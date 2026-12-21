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
// Usage: npm run licenses   (exit 1 on any violation)
import { execFileSync, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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
  if (bad.length) {
    console.error(`[licence-gate] ${bad.length} of ${n} production packages are not on the allow-list:\n  ` + bad.join('\n  '));
    process.exit(1);
  }
  console.log(`[licence-gate] ${n} production packages, all on the allow-list (${[...ALLOWED].join(', ')}).`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
