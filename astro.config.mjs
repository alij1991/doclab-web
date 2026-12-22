import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TRANSLATIONS, buildServiceWorker } from './scripts/build-sw.mjs';
import { assertOffline } from './scripts/offline-check.mjs';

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

// Sitemap <lastmod> per page: the date of the last commit that touched the
// page's own sources, so a date moves only when that page changed. (Stamping
// every page with the build time on each deploy teaches crawlers to ignore
// the field.) Without git history the field is left out rather than guessed.
function sourcesFor(url) {
  let path = new URL(url).pathname;
  // Pages in several languages take their words from the language's own files (src/i18n).
  const language = TRANSLATIONS.find((code) => path.startsWith(`/${code}/`)) ?? 'en';
  if (language !== 'en') path = path.slice(language.length + 1);
  if (path === '/') return ['src/components/HomePage.astro', `src/i18n/${language}/site.json`];
  if (language !== 'en') return ['src/components/ToolLanding.astro', `src/i18n/${language}/tools.json`];
  if (path === '/guides/') return ['src/pages/guides/index.astro', 'src/content/guides'];
  const guide = path.match(/^\/guides\/([^/]+)\/$/);
  if (guide) return [`src/content/guides/${guide[1]}.md`, 'src/pages/guides/[...slug].astro'];
  const name = path.replace(/^\/|\/$/g, '');
  const astro = `src/pages/${name}.astro`;
  const md = `src/pages/${name}.md`;
  if (existsSync(md)) return [md];
  if (!existsSync(astro)) return [];
  return readFileSync(astro, 'utf8').includes('ToolLanding')
    ? [astro, 'src/i18n/en/tools.json', 'src/components/ToolLanding.astro']
    : [astro];
}
function lastChanged(files) {
  if (!files.length) return undefined;
  try {
    const iso = execFileSync('git', ['log', '-1', '--format=%cI', '--', ...files], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return iso ? new Date(iso).toISOString() : undefined;
  } catch {
    return undefined;
  }
}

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
  // change (see lastChanged above). The 404 page is left out automatically.
  integrations: [
    sitemap({
      // The licences page is reference material, not something to rank.
      filter: (page) => !page.endsWith('/licenses/'),
      serialize(item) {
        const lastmod = lastChanged(sourcesFor(item.url));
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
