// Text helpers for headers, footers and Bates numbers. Pure and tiny, so the
// editor page can preview them without loading the PDF engine (pdfOps runs
// in the worker; the page imports only types from it).

/** Where a line of text sits on the page as shown. */
export type StampSpot = 'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';
export const STAMP_SPOTS: readonly StampSpot[] = ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'];

export interface BatesOpts {
  prefix: string;
  /** The first page's number. */
  start: number;
  /** Zero-padding: 6 gives 000001. Numbers longer than this are never cut. */
  digits: number;
  suffix: string;
  spot: StampSpot;
}

/** Headers, footers and Bates numbers, stamped on every page. */
export interface HeaderFooterOpts {
  /** Text per spot. In it, {page} becomes the page's number, {pages} the last
   *  page's number and {date} the `date` below. Empty spots are skipped. */
  spots: Partial<Record<StampSpot, string>>;
  /** Number of the first page, for {page}. */
  start: number;
  size: number;
  /** Today's date as the visitor's browser writes it, for {date}. */
  date: string;
  bates?: BatesOpts;
}

/** The Bates number of the page at `index` (0-based). */
export function batesNumber(b: BatesOpts, index: number): string {
  const digits = Math.min(Math.max(1, Math.trunc(b.digits) || 1), 15);
  return `${b.prefix}${String(Math.trunc(b.start) + index).padStart(digits, '0')}${b.suffix}`;
}

/** Fill the {page}, {pages} and {date} tokens of a header or footer. */
export function fillTokens(template: string, page: number, pages: number, date: string): string {
  return template.replace(/\{(page|pages|date)\}/g, (_, t: string) => (t === 'page' ? String(page) : t === 'pages' ? String(pages) : date));
}
