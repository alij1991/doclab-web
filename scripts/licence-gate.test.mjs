import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { declaredLicence, fontProblems, isAllowed, violations } from './licence-gate.mjs';

describe('bundled fonts', () => {
  // A stand-in hash: the file's own text, so the test needs no real fonts.
  const hash = (p) => `sha-of-${p.split(/[\\/]/).pop()}`;
  const manifest = (fonts) => ({ fonts, licences: [{ file: 'OFL.txt', sha256: 'sha-of-OFL.txt' }] });
  const font = { file: 'A.ttf', licence: 'OFL-1.1', licenceFile: 'OFL.txt', sha256: 'sha-of-A.ttf' };
  const dirWith = (...files) => {
    const dir = mkdtempSync(join(tmpdir(), 'doclab-fonts-'));
    for (const f of files) writeFileSync(join(dir, f), f);
    return dir;
  };
  it('passes listed fonts under the Open Font License, with their licence text', () => {
    const dir = dirWith('A.ttf', 'OFL.txt');
    try { expect(fontProblems(dir, manifest([font]), hash)).toEqual([]); } finally { rmSync(dir, { recursive: true }); }
  });
  it('fails a file that is not listed, or not the file listed', () => {
    const dir = dirWith('A.ttf', 'OFL.txt', 'extra.js');
    try {
      expect(fontProblems(dir, manifest([{ ...font, sha256: 'other' }]), hash)).toEqual([
        'A.ttf: not the file src/lib/fontSources.json lists (SHA-256 differs)',
        'extra.js: not listed in src/lib/fontSources.json',
      ]);
    } finally { rmSync(dir, { recursive: true }); }
  });
  it('allows the Open Font License for font files only, and never a copyleft licence', () => {
    const dir = dirWith('A.ttf', 'OFL.txt', 'code.js');
    try {
      expect(fontProblems(dir, manifest([font, { ...font, file: 'code.js', sha256: 'sha-of-code.js' }]), hash)).toEqual(['code.js: only font files may carry a font licence']);
      expect(fontProblems(dir, manifest([{ ...font, licence: 'GPL-3.0-only' }]), hash).filter((p) => !p.startsWith('code.js'))).toEqual(['A.ttf: GPL-3.0-only is not allowed']);
    } finally { rmSync(dir, { recursive: true }); }
  });
  it('never puts the Open Font License on the list for code', () => {
    expect(isAllowed('OFL-1.1')).toBe(false);
  });
});

describe('what a package declares', () => {
  it('reads the license field and its old forms', () => {
    expect(declaredLicence({ license: 'MIT' })).toBe('MIT');
    expect(declaredLicence({ license: { type: 'BSD-3-Clause', url: 'x' } })).toBe('BSD-3-Clause');
    expect(declaredLicence({ licenses: [{ type: 'MIT' }, { type: 'Apache-2.0' }] })).toBe('MIT OR Apache-2.0');
    expect(declaredLicence({})).toBe('');
  });
  it('lists shipped packages that are not allowed, once each, and skips this private site', () => {
    const tree = [
      { name: 'doclab-web', version: '0.0.1', private: true },
      { name: 'ok', version: '1.0.0', license: 'MIT' },
      { name: 'gpl', version: '2.0.0', license: 'GPL-3.0-only' },
      { name: 'gpl', version: '2.0.0', license: 'GPL-3.0-only' }, // installed twice
      { name: 'bare', version: '3.0.0' },
    ];
    expect(violations(tree)).toEqual(['bare@3.0.0: (none)', 'gpl@2.0.0: GPL-3.0-only']);
  });
});

describe('licence gate (SPDX allow-list)', () => {
  it('accepts plain permissive licences', () => {
    for (const l of ['MIT', 'Apache-2.0', 'BSD-3-Clause', 'ISC', '0BSD', 'Zlib']) expect(isAllowed(l), l).toBe(true);
  });
  it('rejects copyleft, unknown and custom licences', () => {
    for (const l of ['GPL-3.0-only', 'AGPL-3.0', 'LGPL-3.0-or-later', 'MPL-2.0', 'UNKNOWN', 'Custom: LICENSE', '', 'MIT-0x']) {
      expect(isAllowed(l), l).toBe(false);
    }
  });
  it('AND needs every part allowed — the case the old gate missed', () => {
    expect(isAllowed('(MIT AND Zlib)')).toBe(true);
    expect(isAllowed('Apache-2.0 AND LGPL-3.0-or-later')).toBe(false);
  });
  it('OR needs one allowed part', () => {
    expect(isAllowed('(MIT OR CC0-1.0)')).toBe(true);
    expect(isAllowed('(GPL-2.0-only OR MIT)')).toBe(true);
    expect(isAllowed('(GPL-2.0-only OR LGPL-2.1-only)')).toBe(false);
  });
  it('handles precedence, parentheses and WITH', () => {
    expect(isAllowed('MIT OR GPL-3.0-only AND LGPL-3.0-only')).toBe(true); // MIT OR (GPL AND LGPL)
    expect(isAllowed('(MIT OR GPL-3.0-only) AND LGPL-3.0-only')).toBe(false);
    expect(isAllowed('Apache-2.0 WITH LLVM-exception')).toBe(true);
    expect(isAllowed('GPL-2.0-only WITH Classpath-exception-2.0')).toBe(false);
    expect(isAllowed('(MIT')).toBe(false);
  });
});
