// Copies pdf.js runtime assets into public/pdfjs so they are served
// same-origin, WITHOUT any external/CDN fetch — preserving both the CSP
// (connect-src 'self') and the privacy promise (nothing leaves the browser).
// Runs automatically via `prebuild`/`predev`; public/pdfjs is gitignored and
// regenerated on every build (incl. CI).
//
//   standard_fonts  the 14 standard PDF fonts (Latin text in unembedded fonts)
//   cmaps           CJK character maps
//   wasm            image decoders: JBIG2 + CCITT fax (jbig2.wasm), JPEG 2000
//                   (openjpeg.wasm) and colour management (qcms_bg.wasm), plus
//                   their no-WebAssembly JS fallbacks. Without these, scanned
//                   pages stored in those formats render as BLANK white pages.
//   iccs            the CMYK profile qcms uses for CMYK images
//
// The QuickJS scripting engine that also ships in pdfjs-dist/wasm is skipped:
// the site never enables PDF scripting, so it must never be served.
import { cpSync, existsSync, rmSync, mkdirSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, basename } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const pkg = join(root, 'node_modules', 'pdfjs-dist');
const outBase = join(root, 'public', 'pdfjs');

const skip = (src) => /quickjs/i.test(basename(src));

const assets = [
  { name: 'standard_fonts', from: join(pkg, 'standard_fonts'), to: join(outBase, 'standard_fonts') },
  { name: 'cmaps', from: join(pkg, 'cmaps'), to: join(outBase, 'cmaps') },
  { name: 'wasm', from: join(pkg, 'wasm'), to: join(outBase, 'wasm'), required: ['jbig2.wasm', 'openjpeg.wasm'] },
  { name: 'iccs', from: join(pkg, 'iccs'), to: join(outBase, 'iccs') },
];

let copied = 0;
for (const a of assets) {
  if (!existsSync(a.from)) {
    // The decoders are not optional: without them scans silently render blank.
    if (a.required) throw new Error(`[copy-pdfjs-assets] ${a.name} not found at ${a.from}`);
    console.warn(`[copy-pdfjs-assets] ${a.name} not found at ${a.from} — skipping.`);
    continue;
  }
  rmSync(a.to, { recursive: true, force: true });
  mkdirSync(a.to, { recursive: true });
  cpSync(a.from, a.to, { recursive: true, filter: (src) => !skip(src) });
  for (const f of a.required ?? []) {
    if (!readdirSync(a.to).includes(f)) throw new Error(`[copy-pdfjs-assets] ${a.name}/${f} missing after copy`);
  }
  copied++;
}
console.log(`[copy-pdfjs-assets] copied ${copied}/${assets.length} asset set(s) into public/pdfjs/`);
