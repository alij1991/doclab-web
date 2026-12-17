import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildServiceWorker } from './scripts/build-sw.mjs';

// The commit every page says it was built from (footer), so a visitor can match
// the running site to the public source. "Dirty" means files that go into the
// build differ from that commit; the footer then says so.
function buildCommit() {
  try {
    const hash = execSync('git rev-parse HEAD', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const inputs = 'src public scripts astro.config.mjs package.json package-lock.json tsconfig.json';
    const dirty = execSync(`git status --porcelain -- ${inputs}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() !== '';
    return { hash, dirty };
  } catch {
    return { hash: '', dirty: false }; // no git (e.g. a source tarball): the footer omits the line
  }
}
const COMMIT = buildCommit();

// Writes dist/sw.js once the static build is complete (offline support).
const serviceWorker = {
  name: 'doclab-service-worker',
  hooks: {
    'astro:build:done': ({ dir }) => {
      buildServiceWorker(fileURLToPath(dir));
    },
  },
};

// DocLab Web — a static, 100% client-side PDF tool suite.
// There is no server and no SSR: every PDF is processed in the visitor's
// browser and nothing is ever uploaded. The host (Cloudflare Pages) only
// serves static files.
export default defineConfig({
  site: 'https://doc-lab.net',
  output: 'static',
  // /organize-pdf rendered the same editor as /edit-pdf (duplicate content) —
  // 301 it to the canonical editor route.
  redirects: { '/organize-pdf': '/edit-pdf' },
  // Emit /sitemap-index.xml + /sitemap-0.xml at build (referenced from robots.txt)
  // so search engines discover every tool route. lastmod = build time: the whole
  // site redeploys as one static artifact, and a fresh lastmod is the one sitemap
  // field crawlers actually use to prioritize recrawls.
  integrations: [sitemap({ lastmod: new Date() }), serviceWorker],
  // Bundle Web Workers as ES modules — the PDF work (Comlink + @cantoo/pdf-lib)
  // runs off the main thread so the UI never freezes.
  vite: {
    worker: { format: 'es' },
    // Never inline small scripts into the HTML: the CSP (script-src 'self')
    // blocks inline scripts, so every script must be an external file.
    build: { assetsInlineLimit: 0 },
    define: {
      __BUILD_COMMIT__: JSON.stringify(COMMIT.hash),
      __BUILD_DIRTY__: JSON.stringify(COMMIT.dirty),
    },
  },
});
