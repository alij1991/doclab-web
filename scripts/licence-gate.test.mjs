import { describe, expect, it } from 'vitest';
import { declaredLicence, isAllowed, violations } from './licence-gate.mjs';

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
