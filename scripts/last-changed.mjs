// When each page last changed, for the sitemap: the date of the last commit
// that touched the page's own sources, so a date moves only when that page
// did. (Stamping every page with the build time on each deploy teaches
// crawlers to ignore the field.) Without the full history the dates are left
// out rather than guessed.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { TRANSLATIONS } from './build-sw.mjs';

const REPO = 'https://github.com/alij1991/doclab-web.git';
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim();

/**
 * Whether git knows every commit. Cloudflare builds from a clone of the last
 * one only, in which every file seems to have changed just then; the rest is
 * then fetched from the public repository.
 */
export function haveHistory(cwd = '.', from = REPO) {
  const shallow = () => git(cwd, 'rev-parse', '--is-shallow-repository') !== 'false';
  try {
    if (shallow()) git(cwd, 'fetch', '--quiet', '--unshallow', from, git(cwd, 'rev-parse', 'HEAD'));
    return !shallow();
  } catch {
    return false; // no git, or the repository can't be reached
  }
}

/** When the newest commit that touched any of `files` was made, or undefined when there is none. */
export function lastChanged(files, cwd = '.') {
  if (!files.length) return undefined;
  const iso = git(cwd, 'log', '-1', '--format=%cI', '--', ...files);
  return iso ? new Date(iso).toISOString() : undefined;
}

/** The files a page is made from: its own, not the layout and parts it shares with every other page. */
export function sourcesFor(url) {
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
