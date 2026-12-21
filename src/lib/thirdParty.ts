// Build-time list of the third-party code the web tools ship, with licence
// texts, for the /licenses/ page. Read from node_modules when the site is
// built, so it follows the dependencies instead of a hand-kept list.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Notice {
  name: string;
  version?: string;
  licence: string;
  url?: string;
  text: string;
}

const ROOT = process.cwd();
const NM = join(ROOT, 'node_modules');
const LICENCE_FILE = /^(licen[sc]e|copying|notice)([._-].*)?(\.(md|txt))?$/i;

function packageDir(name: string, from?: string): string | null {
  const nested = from ? join(from, 'node_modules', name) : null;
  if (nested && existsSync(join(nested, 'package.json'))) return nested;
  const top = join(NM, name);
  return existsSync(join(top, 'package.json')) ? top : null;
}

function licenceText(dir: string): string {
  const file = readdirSync(dir).find((f) => LICENCE_FILE.test(f) && !/\.(js|ts|json)$/i.test(f));
  return file ? readFileSync(join(dir, file), 'utf8').trim() : '';
}

/** Dependencies only Node uses: tesseract.js fetches with node-fetch under
 *  Node, and with the browser's own fetch in the browser build the site ships. */
const NODE_ONLY = new Set(['node-fetch']);

/**
 * The MIT licence a package declares without shipping its text (brotli, used
 * by the font engine), with its author as the copyright holder, and a note
 * saying so.
 */
function declaredMit(pkg: { name: string; author?: string | { name?: string } }): string {
  const author = typeof pkg.author === 'string' ? pkg.author.replace(/\s*<[^>]*>/, '') : pkg.author?.name;
  if (!author) return '';
  return [
    `(${pkg.name} declares the MIT licence but ships no licence file; this is that licence, with its author as the copyright holder.)`,
    '',
    'MIT License',
    '',
    `Copyright (c) ${author}`,
    '',
    'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:',
    '',
    'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.',
    '',
    'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
  ].join('\n');
}

/** The OCR language packages hold Tesseract's trained models, which carry their own licence. */
function tessdataNotice(): string {
  const apache = join(NM, 'tesseract.js-core', 'LICENSE');
  return [
    'Trained models from the Tesseract OCR project (https://github.com/tesseract-ocr/tessdata_best),',
    'licensed under the Apache License 2.0, packaged for tesseract.js by Project Naptha (MIT).',
    '',
    existsSync(apache) ? readFileSync(apache, 'utf8').trim() : '',
  ].join('\n');
}

/** The production dependency closure, following `dependencies` only (optional,
 *  platform-specific packages such as pdf.js's Node canvas never reach a browser). */
export function shippedPackages(): Notice[] {
  const root = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const seen = new Map<string, Notice>();
  const visit = (name: string, from?: string) => {
    if (NODE_ONLY.has(name)) return;
    const dir = packageDir(name, from);
    if (!dir) return;
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const key = `${pkg.name}@${pkg.version}`;
    if (seen.has(key)) return;
    const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
    seen.set(key, {
      name: pkg.name,
      version: pkg.version,
      licence: typeof pkg.license === 'string' ? pkg.license : 'see text',
      url: pkg.homepage || (repo ? String(repo).replace(/^git\+/, '').replace(/\.git$/, '') : undefined),
      text: licenceText(dir)
        || (String(pkg.name).startsWith('@tesseract.js-data/') ? tessdataNotice() : '')
        || (pkg.license === 'MIT' ? declaredMit(pkg) : ''),
    });
    for (const dep of Object.keys(pkg.dependencies ?? {})) visit(dep, dir);
  };
  for (const dep of Object.keys(root.dependencies ?? {})) visit(dep);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The bundled Noto fonts (public/fonts, listed in fontSources.json), one notice per licence text. */
export function fontNotices(): Notice[] {
  const dir = join(ROOT, 'public', 'fonts');
  const manifest = JSON.parse(readFileSync(join(ROOT, 'src', 'lib', 'fontSources.json'), 'utf8')) as {
    fonts: { name: string; licence: string; licenceFile: string }[];
  };
  const byText = new Map<string, { names: string[]; licence: string }>();
  for (const f of manifest.fonts) {
    const entry = byText.get(f.licenceFile) ?? { names: [], licence: f.licence };
    entry.names.push(f.name);
    byText.set(f.licenceFile, entry);
  }
  return [...byText].map(([file, { names, licence }]) => ({
    name: names.join(', '),
    licence,
    url: 'https://notofonts.github.io/',
    text: existsSync(join(dir, file)) ? readFileSync(join(dir, file), 'utf8').trim() : '',
  }));
}

/** Notices for files pdf.js ships that are served from this site. */
export function pdfjsAssetNotices(): Notice[] {
  const base = join(NM, 'pdfjs-dist');
  const read = (rel: string) => (existsSync(join(base, rel)) ? readFileSync(join(base, rel), 'utf8').trim() : '');
  return [
    { name: 'PDFium JBIG2 and CCITT decoder (pdf.js WebAssembly build)', licence: 'BSD-3-Clause', text: read('wasm/LICENSE_JBIG2') },
    { name: 'pdf.js JBIG2 WebAssembly wrapper', licence: 'Apache-2.0', text: read('wasm/LICENSE_PDFJS_JBIG2') },
    { name: 'OpenJPEG JPEG 2000 decoder (pdf.js WebAssembly build)', licence: 'BSD-2-Clause', text: read('wasm/LICENSE_OPENJPEG') },
    { name: 'pdf.js OpenJPEG WebAssembly wrapper', licence: 'BSD-2-Clause', text: read('wasm/LICENSE_PDFJS_OPENJPEG') },
    { name: 'qcms colour management (pdf.js WebAssembly build)', licence: 'MIT', text: read('wasm/LICENSE_QCMS') },
    { name: 'pdf.js qcms WebAssembly wrapper', licence: 'BSD-2-Clause', text: read('wasm/LICENSE_PDFJS_QCMS') },
    { name: 'Foxit standard PDF fonts', licence: 'BSD-3-Clause', text: read('standard_fonts/LICENSE_FOXIT') },
    { name: 'Liberation fonts', licence: 'OFL-1.1', text: read('standard_fonts/LICENSE_LIBERATION') },
    { name: 'Adobe CMap resources', licence: 'BSD-3-Clause', text: read('cmaps/LICENSE') },
    { name: 'CMYK colour profile', licence: 'CC0-1.0', text: read('iccs/LICENSE') },
  ].filter((n) => n.text);
}
