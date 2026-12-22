// Copies the OCR engine (tesseract.js) into public/ocr so it is served from
// this site, never a CDN: the CSP allows only same-origin scripts and fetches
// (script-src / connect-src 'self'), and nothing may leave the browser.
// Runs with `prebuild`/`predev` like copy-pdfjs-assets; public/ocr is
// gitignored and rebuilt every time.
//
//   worker.min.js   tesseract.js's worker script (classic worker, no blob URL)
//   core/           the engine compiled to WebAssembly, LSTM-only builds: plain,
//                   SIMD and relaxed-SIMD. The worker picks the one the browser
//                   supports; a visitor downloads one (about 3.9 MB).
//   lang/           one trained model per language listed as a dependency
//                   (@tesseract.js-data/<code>), the compact "best_int" kind,
//                   still gzipped: the worker sees that and unpacks it. Not
//                   named .gz, because a download manager such as IDM may
//                   take over an address that ends in it, and OCR then waits
//                   for a file that never comes.
//
// Nothing here is precached: the service worker saves these files the first
// time someone uses OCR (see build-sw.mjs).
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const nm = join(root, 'node_modules');
const out = join(root, 'public', 'ocr');

export const CORE_FILES = ['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js'];

/** Language codes of the @tesseract.js-data packages the site depends on. */
export function ocrLanguageCodes(pkgJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))) {
  return Object.keys(pkgJson.dependencies ?? {})
    .filter((d) => d.startsWith('@tesseract.js-data/'))
    .map((d) => d.slice('@tesseract.js-data/'.length))
    .sort();
}

function copy(from, to) {
  if (!existsSync(from)) throw new Error(`[copy-ocr-assets] missing ${from}`);
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

export function copyOcrAssets() {
  rmSync(out, { recursive: true, force: true });
  copy(join(nm, 'tesseract.js', 'dist', 'worker.min.js'), join(out, 'worker.min.js'));
  for (const f of CORE_FILES) copy(join(nm, 'tesseract.js-core', f), join(out, 'core', f));
  const langs = ocrLanguageCodes();
  for (const code of langs) {
    copy(join(nm, '@tesseract.js-data', code, '4.0.0_best_int', `${code}.traineddata.gz`), join(out, 'lang', `${code}.traineddata`));
  }
  console.log(`[copy-ocr-assets] copied the OCR worker, ${CORE_FILES.length} engine builds and ${langs.length} languages into public/ocr/`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) copyOcrAssets();
