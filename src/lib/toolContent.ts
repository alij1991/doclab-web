// What each tool's page is made of: its words, which are data
// (src/i18n/<language>/tools.json, one entry per tool, unique to each page so
// that no two read alike), and the tools it points to next, chosen here.
// Rendered by ToolLanding.astro, which also derives the JSON-LD
// (WebApplication + BreadcrumbList + FAQPage) from this.
import { TOOL_IDS, pathOf, type LangCode, type ToolId } from '../i18n/languages';
import { toolCopy, type ToolCopy } from '../i18n/pages';

export interface RelatedLink { href: string; label: string }
export interface ToolContent extends ToolCopy {
  /** The page's address, such as "/merge-pdf/" or "/es/unir-pdf/". */
  slug: string;
  /** A full-width editor rather than a normal centred tool. */
  wide: boolean;
  related: RelatedLink[];
}

const NARROW: readonly ToolId[] = ['merge', 'split', 'images'];

const RELATED: Record<ToolId, readonly ToolId[]> = {
  merge: ['split', 'rotate', 'delete', 'edit'],
  split: ['merge', 'extract', 'delete', 'edit'],
  rotate: ['edit', 'merge', 'delete', 'topng'],
  delete: ['extract', 'split', 'rotate', 'edit'],
  extract: ['delete', 'split', 'merge', 'edit'],
  images: ['topng', 'merge', 'edit', 'metadata'],
  topng: ['images', 'edit', 'split', 'merge'],
  edit: ['merge', 'split', 'sign', 'watermark'],
  watermark: ['pagenumbers', 'sign', 'edit', 'merge'],
  pagenumbers: ['watermark', 'edit', 'merge', 'sign'],
  sign: ['edit', 'watermark', 'pagenumbers', 'merge'],
  pdftopng: ['topng', 'images', 'edit', 'split'],
  unlock: ['protect', 'edit', 'merge', 'split'],
  protect: ['unlock', 'metadata', 'sign', 'edit'],
  fillform: ['sign', 'edit', 'protect', 'merge'],
  totext: ['ocr', 'topng', 'split', 'edit'],
  headerfooter: ['bates', 'pagenumbers', 'watermark', 'edit'],
  bates: ['headerfooter', 'pagenumbers', 'merge', 'edit'],
  compress: ['merge', 'split', 'edit', 'topng'],
  crop: ['rotate', 'compress', 'split', 'edit'],
  compare: ['totext', 'ocr', 'merge', 'edit'],
  ocr: ['totext', 'redact', 'compare', 'edit'],
  redact: ['metadata', 'protect', 'ocr', 'edit'],
  metadata: ['redact', 'protect', 'compress', 'edit'],
};

/** A tool's page in a language. */
export const toolContent = (lang: LangCode, id: ToolId): ToolContent => ({
  ...toolCopy(lang, id),
  slug: pathOf(id, lang),
  wide: !NARROW.includes(id),
  related: RELATED[id].map((r) => ({ href: pathOf(r, lang), label: toolCopy(lang, r).link })),
});

/** The English pages. */
export const TOOLS = Object.fromEntries(TOOL_IDS.map((id) => [id, toolContent('en', id)])) as Record<ToolId, ToolContent>;
