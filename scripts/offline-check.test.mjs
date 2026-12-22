// The offline check itself: what it reads from pages and scripts, and that it
// fails when a page or a file a tool needs would not be served offline.
import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { buildServiceWorker } from './build-sw.mjs';
import { checkOffline, cssRefs, htmlRefs, jsRefs } from './offline-check.mjs';

describe('what a page loads', () => {
  it('reads scripts, styles, preloads, icons and the manifest, not links or other sites', () => {
    const html = `<!doctype html><link rel="stylesheet" href="/_astro/a.css"><link rel="modulepreload" href="/_astro/m.js">
      <link rel="icon" href="/favicon.ico" sizes="any"><link rel="manifest" href="/manifest.webmanifest">
      <link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="canonical" href="https://doc-lab.net/x/">
      <script type="module" src="/_astro/page.js"></script><script src="https://example.com/t.js"></script>
      <a href="/edit-pdf/">Editor</a><img src="/logo-28.png" alt=""><img src="data:image/png;base64,AA" alt="">`;
    expect(htmlRefs(html).sort()).toEqual(['/_astro/a.css', '/_astro/m.js', '/_astro/page.js', '/favicon.ico', '/logo-28.png', '/manifest.webmanifest']);
  });

  it('follows imports, workers, preload lists and named asset folders in built scripts', () => {
    const code = 'import{a as b}from"./chunk.A1.js";import"./side.B2.js";const w=new Worker(new URL("/_astro/pdf.worker-C3.js",import.meta.url),{type:"module"});'
      + 'const p=()=>import("./lazy.D4.js");const deps=["_astro/lazy.D4.js","_astro/style.E5.css"];const opts={cMapUrl:"/pdfjs/cmaps/",workerSrc:"/_astro/pdf.worker.min.F6.mjs"};'
      + 'const t=`await import("${new URL(h,window.location).href}");`;fetch("https://example.com/x.js");'
      // Rolldown's forms (Vite 8): backticks, and a path built at run time, which is skipped.
      + 'const q=()=>m(()=>import(`./tick.G7.js`),[]);const u=new URL(`./w.H8.js`,import.meta.url);const r=n=>import(`./${n}.js`);';
    expect(jsRefs(code, '/_astro/page.js').sort()).toEqual([
      '/_astro/chunk.A1.js', '/_astro/lazy.D4.js', '/_astro/pdf.worker-C3.js', '/_astro/pdf.worker.min.F6.mjs',
      '/_astro/side.B2.js', '/_astro/style.E5.css', '/_astro/tick.G7.js', '/_astro/w.H8.js', '/pdfjs/cmaps/',
    ]);
  });

  it('reads url() in stylesheets, but not inline data', () => {
    expect(cssRefs('a{background:url(/img/a.png)}b{background:url("data:image/png;base64,AA")}', '/_astro/s.css')).toEqual(['/img/a.png']);
  });
});

/** A small built site: two pages, a script that imports another and names pdf.js folders, OCR files. */
function site(extra = {}) {
  const dist = mkdtempSync(join(tmpdir(), 'doclab-offline-'));
  const files = {
    'index.html': '<!doctype html><link rel="manifest" href="/manifest.webmanifest"><script type="module" src="/_astro/page.A1.js"></script>',
    'edit-pdf/index.html': '<!doctype html><script type="module" src="/_astro/page.A1.js"></script>',
    'licenses/index.html': '<!doctype html><p>licences',
    '_astro/page.A1.js': 'import(`./thumbs.B2.js`);', // as Vite 8 writes it
    '_astro/thumbs.B2.js': 'const o={cMapUrl:"/pdfjs/cmaps/",wasmUrl:"/pdfjs/wasm/"};const base=new URL("/ocr/",location.href);',
    'pdfjs/cmaps/UniJIS-UCS2-H.bcmap': 'cmap',
    'pdfjs/wasm/openjpeg.wasm': 'wasm',
    'pdfjs/wasm/openjpeg_nowasm_fallback.js': 'fallback',
    'ocr/worker.min.js': 'ocr worker',
    'ocr/lang/eng.traineddata.gz': 'model',
    'manifest.webmanifest': JSON.stringify({ icons: [{ src: '/icon-192.png', sizes: '192x192' }, { src: '/icon-512.png', sizes: '512x512' }] }),
    'icon-192.png': 'icon',
    'icon-512.png': 'big icon',
    ...extra,
  };
  for (const [path, body] of Object.entries(files)) {
    const file = join(dist, ...path.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
  }
  buildServiceWorker(dist);
  return dist;
}

describe('the built site with the network off', () => {
  it('serves every page and every file the tools need, and OCR after first use', async () => {
    const dist = site();
    try {
      const r = await checkOffline(dist);
      expect(r.problems).toEqual([]);
      expect(r.pages).toBe(2); // the licences page is left out on purpose, and says so offline
      // Both scripts, the CMap, the decoder (not its fallback), the manifest and the small icon.
      expect(r.files).toBe(6);
      expect(r.onFirstUse).toBe(2);
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it('serves the fonts after first use, and never needs their licence texts', async () => {
    const dist = site({
      '_astro/page.A1.js': 'import(`./thumbs.B2.js`);import(`./fonts.C3.js`);',
      '_astro/fonts.C3.js': 'const FONT_DIR="/fonts/";',
      'fonts/NotoSans-Regular.ttf': 'font',
      'fonts/NotoSansJP-Regular.otf': 'cjk font',
      'fonts/LICENSE-NotoSans.txt': 'OFL',
    });
    try {
      const r = await checkOffline(dist);
      expect(r.problems).toEqual([]);
      expect(r.files).toBe(7); // the six above and the script that names the fonts
      expect(r.onFirstUse).toBe(4); // two OCR files and two fonts, not the licence text
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  const spanish = {
    'es/index.html': '<!doctype html><link rel="manifest" href="/es/manifest.webmanifest"><script type="module" src="/_astro/page.A1.js"></script>',
    'es/unir-pdf/index.html': '<!doctype html><script type="module" src="/_astro/page.A1.js"></script>',
    'es/manifest.webmanifest': '{}',
  };

  it('serves a translation once one of its pages has been opened, and keeps it through an update', async () => {
    const dist = site(spanish);
    try {
      const r = await checkOffline(dist);
      expect(r.problems).toEqual([]);
      expect(r.pages).toBe(4);
      expect(r.translated).toEqual({ es: 2 });
      expect(r.files).toBe(7); // the six of the English site and the translation's own manifest
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it('does not download a translation for a visitor who never opens it', () => {
    const dist = site(spanish);
    try {
      const { urls, languages } = buildServiceWorker(dist);
      expect(urls.filter((u) => u.startsWith('/es/'))).toEqual([]);
      expect(languages).toEqual({ es: ['/es/', '/es/manifest.webmanifest', '/es/unir-pdf/'] });
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it('does not save a translation that a newer version of the site has already changed', async () => {
    const dist = site(spanish);
    try {
      // Deployed after this service worker was installed: the page needs a script the worker never saved.
      writeFileSync(join(dist, '_astro', 'page.Z9.js'), 'newer');
      writeFileSync(join(dist, 'es', 'unir-pdf', 'index.html'), '<!doctype html><script type="module" src="/_astro/page.Z9.js"></script>');
      const r = await checkOffline(dist);
      expect(r.problems).toContain('/es/: opening it did not save the pages in its language');
      expect(r.problems).toContain('/es/: the page does not open offline after its language was opened');
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it('fails when a script needs a file that is not saved for offline use', async () => {
    const dist = site({ '_astro/thumbs.B2.js': 'import("/vendor/fonts.js");', 'vendor/fonts.js': 'x' });
    try {
      const r = await checkOffline(dist);
      expect(r.problems).toEqual(['/vendor/fonts.js: not served offline']);
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it('fails when a script names a file the build does not have', async () => {
    const dist = site({ '_astro/thumbs.B2.js': 'import("./missing.C3.js");' });
    try {
      const r = await checkOffline(dist);
      expect(r.problems).toEqual(['/_astro/missing.C3.js: needed, but not in the build']);
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });
});
