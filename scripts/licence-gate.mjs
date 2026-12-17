// Licence gate for the code that ships to browsers (the production
// dependency tree). An ALLOW-list, evaluated as SPDX expressions:
//   "A AND B" passes only if both are allowed (so "Apache-2.0 AND LGPL-3.0"
//   fails), "A OR B" if either is, "A WITH exception" as A. Unknown, custom,
//   guessed ("MIT*") or missing licences fail. Replaces the old deny-list,
//   which matched exact strings and let LGPL and compound licences through.
//
// Usage: node scripts/licence-gate.mjs   (exit 1 on any violation)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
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

function main() {
  // Run the checker's own entry point with this Node (no shell, any OS).
  const require = createRequire(import.meta.url);
  const pkgJson = require.resolve('license-checker-rseidelsohn/package.json');
  const { bin } = JSON.parse(readFileSync(pkgJson, 'utf8'));
  const entry = join(dirname(pkgJson), typeof bin === 'string' ? bin : Object.values(bin)[0]);
  const out = execFileSync(process.execPath, [entry, '--production', '--excludePrivatePackages', '--json'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const pkgs = JSON.parse(out);
  const bad = [];
  for (const [name, info] of Object.entries(pkgs)) {
    const lic = Array.isArray(info.licenses) ? info.licenses.join(' OR ') : String(info.licenses ?? '');
    // "MIT*" means the checker guessed from a LICENSE file: not good enough.
    if (lic.includes('*') || !isAllowed(lic)) bad.push(`${name}: ${lic || '(none)'}`);
  }
  const n = Object.keys(pkgs).length;
  if (bad.length) {
    console.error(`[licence-gate] ${bad.length} of ${n} production packages are not on the allow-list:\n  ` + bad.join('\n  '));
    process.exit(1);
  }
  console.log(`[licence-gate] ${n} production packages, all on the allow-list (${[...ALLOWED].join(', ')}).`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
