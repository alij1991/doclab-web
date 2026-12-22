// Records that a translation has been checked against the English as it is now:
// `npm run translated es`. src/i18n/checked.json keeps a short hash of the
// English of every section, per language; i18n.test.ts fails when the English
// has changed since, so a corrected claim can't stay wrong in a translation.
// Run it only after reading the translation of what changed (`git diff` on
// src/i18n/en shows that).
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const I18N = fileURLToPath(new URL('../src/i18n/', import.meta.url));
const RECORD = join(I18N, 'checked.json');
const languages = readdirSync(I18N, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== 'en').map((d) => d.name);

const asked = process.argv.slice(2);
if (!asked.length || asked.some((code) => !languages.includes(code))) {
  console.error(`Usage: npm run translated <language>\nLanguages: ${languages.join(', ')}`);
  process.exit(1);
}

const now = {};
for (const file of readdirSync(join(I18N, 'en'))) {
  for (const [name, section] of Object.entries(JSON.parse(readFileSync(join(I18N, 'en', file), 'utf8')))) {
    now[file === 'tools.json' ? `tools.${name}` : name] = createHash('sha256').update(JSON.stringify(section)).digest('hex').slice(0, 8);
  }
}
const record = existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, 'utf8')) : {};
for (const code of asked) {
  const before = record[code] ?? {};
  const changed = Object.keys(now).filter((name) => before[name] !== now[name]);
  record[code] = now;
  console.log(`${code}: ${changed.length ? `recorded as checked: ${changed.join(', ')}` : 'nothing had changed'}`);
}
writeFileSync(RECORD, JSON.stringify(Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1))), null, 2) + '\n');
