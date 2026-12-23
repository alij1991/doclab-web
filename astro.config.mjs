import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildServiceWorker } from './scripts/build-sw.mjs';
import { haveHistory, lastChanged, sourcesFor } from './scripts/last-changed.mjs';
import { assertOffline } from './scripts/offline-check.mjs';

// The commit every page says it was built from (footer), so a visitor can match
// the running site to the public source. "Dirty" means files that go into the
// build differ from that commit; the footer then says so.
function buildCommit() {
  try {
    const hash = execSync('git rev-parse HEAD', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const inputs = 'src public scripts self-host astro.config.mjs package.json package-lock.json tsconfig.json';
    const dirty = execSync(`git status --porcelain -- ${inputs}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() !== '';
    return { hash, dirty };
  } catch {
    return { hash: '', dirty: false }; // no git (e.g. a source tarball): the footer omits the line
  }
}
const COMMIT = buildCommit();
/** Whether git can date the pages: asked once, when the first is dated. */
let dated;

// Writes dist/sw.js once the static build is complete (offline support), then
// runs it with the network off against the build: a build in which any page,
// or any file a tool needs, would not work offline fails here.
const serviceWorker = {
  name: 'doclab-service-worker',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      const dist = fileURLToPath(dir);
      buildServiceWorker(dist);
      await assertOffline(dist);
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
  // Astro 7 defaults to JSX-style whitespace, which drops the line breaks
  // between inline elements ("Home · Editor" became "Home ·Editor"). Keep
  // HTML's own rule: whitespace collapses to one space but never vanishes.
  compressHTML: true,
  // /organize-pdf (retired: it duplicated /edit-pdf) is a real 301 in
  // public/_redirects; Astro's own redirect would be a 200 meta-refresh page.
  // Emit /sitemap-index.xml + /sitemap-0.xml at build (referenced from robots.txt)
  // so search engines discover every tool route, each dated by its own last
  // change (see scripts/last-changed.mjs). The 404 page is left out automatically.
  integrations: [
    sitemap({
      // The licences page is reference material, not something to rank.
      filter: (page) => !page.endsWith('/licenses/'),
      serialize(item) {
        dated ??= haveHistory();
        const lastmod = dated ? lastChanged(sourcesFor(item.url)) : undefined;
        if (lastmod) item.lastmod = lastmod;
        else delete item.lastmod;
        return item;
      },
    }),
    serviceWorker,
  ],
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
