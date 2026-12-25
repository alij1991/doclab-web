// The languages DocLab is in, and the address of each page in each of them.
// English pages keep their addresses at the root of the site. Every other
// language has a folder of its own (/es/…) and its own names for the pages,
// so an address says what the page is in the visitor's language. An address
// that has been published must not change: add a redirect if it ever has to.
//
// Pages that exist only in English (guides, privacy, limits and so on) are
// not listed here: they are linked to as they are, and said to be in English.
//
// How to add a language is described in src/i18n/README.md.

export type LangCode = 'en' | 'es' | 'pt-br';

export interface Language {
  /** The language's folder: in the address (/es/) and for its words (src/i18n/es/). */
  code: LangCode;
  /** As HTML writes it. */
  tag: string;
  /** Which readers search engines should show it to: every Portuguese reader, while Brazil's is the only one there is. */
  hreflang: string;
  /** What the language calls itself. */
  name: string;
  /** For link previews in chat apps and social networks (og:locale). */
  ogLocale: string;
}

export const LANGUAGES: readonly Language[] = [
  { code: 'en', tag: 'en', hreflang: 'en', name: 'English', ogLocale: 'en_US' },
  { code: 'es', tag: 'es', hreflang: 'es', name: 'Español', ogLocale: 'es_LA' },
  { code: 'pt-br', tag: 'pt-BR', hreflang: 'pt', name: 'Português (Brasil)', ogLocale: 'pt_BR' },
];

/** The languages other than English. */
export const TRANSLATIONS = LANGUAGES.filter((l) => l.code !== 'en');

export const languageFor = (code: LangCode): Language => LANGUAGES.find((l) => l.code === code)!;

/** The last part of each tool page's address, by language. */
export const SLUGS = {
  merge: { en: 'merge-pdf', es: 'unir-pdf', 'pt-br': 'juntar-pdf' },
  split: { en: 'split-pdf', es: 'dividir-pdf', 'pt-br': 'dividir-pdf' },
  rotate: { en: 'rotate-pdf', es: 'rotar-pdf', 'pt-br': 'girar-pdf' },
  delete: { en: 'delete-pages', es: 'eliminar-paginas-pdf', 'pt-br': 'excluir-paginas-pdf' },
  extract: { en: 'extract-pages', es: 'extraer-paginas-pdf', 'pt-br': 'extrair-paginas-pdf' },
  images: { en: 'jpg-to-pdf', es: 'jpg-a-pdf', 'pt-br': 'jpg-para-pdf' },
  topng: { en: 'pdf-to-jpg', es: 'pdf-a-jpg', 'pt-br': 'pdf-para-jpg' },
  edit: { en: 'edit-pdf', es: 'editar-pdf', 'pt-br': 'editar-pdf' },
  watermark: { en: 'watermark-pdf', es: 'marca-de-agua-pdf', 'pt-br': 'marca-dagua-pdf' },
  pagenumbers: { en: 'add-page-numbers', es: 'numerar-paginas-pdf', 'pt-br': 'numerar-paginas-pdf' },
  sign: { en: 'sign-pdf', es: 'firmar-pdf', 'pt-br': 'assinar-pdf' },
  pdftopng: { en: 'pdf-to-png', es: 'pdf-a-png', 'pt-br': 'pdf-para-png' },
  unlock: { en: 'unlock-pdf', es: 'desbloquear-pdf', 'pt-br': 'desbloquear-pdf' },
  protect: { en: 'protect-pdf', es: 'proteger-pdf', 'pt-br': 'proteger-pdf' },
  fillform: { en: 'fill-pdf-form', es: 'rellenar-formulario-pdf', 'pt-br': 'preencher-formulario-pdf' },
  totext: { en: 'pdf-to-text', es: 'pdf-a-texto', 'pt-br': 'pdf-para-texto' },
  headerfooter: { en: 'add-header-footer', es: 'encabezado-y-pie-de-pagina-pdf', 'pt-br': 'cabecalho-e-rodape-pdf' },
  bates: { en: 'bates-numbering', es: 'numeracion-bates', 'pt-br': 'numeracao-bates' },
  compress: { en: 'compress-pdf', es: 'comprimir-pdf', 'pt-br': 'comprimir-pdf' },
  crop: { en: 'crop-pdf', es: 'recortar-pdf', 'pt-br': 'recortar-pdf' },
  compare: { en: 'compare-pdf', es: 'comparar-pdf', 'pt-br': 'comparar-pdf' },
  ocr: { en: 'ocr-pdf', es: 'ocr-pdf', 'pt-br': 'ocr-pdf' },
  redact: { en: 'redact-pdf', es: 'censurar-pdf', 'pt-br': 'tarjar-pdf' },
  metadata: { en: 'remove-pdf-metadata', es: 'eliminar-metadatos-pdf', 'pt-br': 'remover-metadados-pdf' },
} as const satisfies Record<string, Record<LangCode, string>>;

export type ToolId = keyof typeof SLUGS;
/** A page that exists in every language: the home page, or a tool's page. */
export type PageId = 'home' | ToolId;

export const TOOL_IDS = Object.keys(SLUGS) as ToolId[];

/** The home page of a language: "/" or "/es/". */
export const homePath = (lang: LangCode): string => (lang === 'en' ? '/' : `/${lang}/`);

/** A page's address in a language, such as "/merge-pdf/" or "/es/unir-pdf/". */
export const pathOf = (page: PageId, lang: LangCode): string =>
  page === 'home' ? homePath(lang) : `${homePath(lang)}${SLUGS[page][lang]}/`;

/** The language of the page at `pathname`: its folder says so, and everything else is English. */
export function languageAt(pathname: string): LangCode {
  const folder = pathname.split('/')[1];
  return TRANSLATIONS.find((l) => l.code === folder)?.code ?? 'en';
}

/** Which page an address is, in whatever language, or null for a page that exists only in English. */
export function pageAt(pathname: string): PageId | null {
  const lang = languageAt(pathname);
  if (pathname === homePath(lang)) return 'home';
  return TOOL_IDS.find((id) => pathOf(id, lang) === pathname) ?? null;
}
