import type { Loss, OpenProblem } from './pdfInspect';

// User-facing wording for what pdfInspect.analyze() finds. Shared by every
// tool so the editor, Merge and Split say the same thing. Pure functions,
// unit-tested in fileNotices.test.ts.

/** Display order, most consequential first. */
const ORDER: readonly Loss[] = [
  'openPassword',
  'forms',
  'bookmarks',
  'attachments',
  'pageLabels',
  'tags',
  'pdfa',
  'restrictions',
];

const LABEL: Record<Exclude<Loss, 'internalLinks'>, string> = {
  forms: 'fillable form fields',
  bookmarks: 'bookmarks',
  attachments: 'attached files',
  pageLabels: 'custom page numbering (like i, ii, iii)',
  tags: 'accessibility tags',
  pdfa: 'PDF/A archive status',
  restrictions: 'password restrictions',
  openPassword: 'password protection',
};

/** "a", "a and b", "a, b and c". */
export function joinList(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export interface LossWording {
  /** Who receives the output, e.g. "the file you download". */
  subject: string;
  /** Whose structures, e.g. "this PDF's" or "your PDFs'". */
  owner: string;
}

export const EDITOR_WORDING: LossWording = { subject: 'the file you download', owner: "this PDF's" };
export const MERGE_WORDING: LossWording = { subject: 'the merged file', owner: "your PDFs'" };
export const SPLIT_WORDING: LossWording = { subject: 'the files you download', owner: "this PDF's" };

/**
 * One sentence (or two) naming what an export will not keep, or null when
 * nothing is lost. Example: "Heads up: the file you download won't keep this
 * PDF's fillable form fields and bookmarks."
 */
export function lossNotice(losses: Iterable<Loss>, w: LossWording = EDITOR_WORDING): string | null {
  const set = new Set(losses);
  const items = ORDER.filter((l) => set.has(l)).map((l) => LABEL[l as Exclude<Loss, 'internalLinks'>]);
  const links = set.has('internalLinks');
  if (items.length === 0 && !links) return null;
  if (items.length === 0) return `Heads up: in ${w.subject}, links that jump to another page may stop working.`;
  const main = `Heads up: ${w.subject} won't keep ${w.owner} ${joinList(items)}.`;
  return links ? `${main} Links that jump to another page may stop working.` : main;
}

/** Why a file could not be opened, in words a visitor can act on. */
export function openProblemMessage(problem: OpenProblem, fileName?: string): string {
  const it = fileName ? `“${fileName}”` : 'This file';
  switch (problem) {
    case 'password':
      return `${it} is protected with a password. Type it to open the file; it stays on this device.`;
    case 'wrongPassword':
      return `That password didn't open ${it}. Passwords are case-sensitive; check it and try again.`;
    case 'certificate':
      return `${it} is locked to a digital certificate rather than a password, and DocLab can't open that kind of protection.`;
    case 'damaged':
      return `${it} looks damaged or incomplete, so it can't be opened. If another PDF reader opens it, save a new copy from there and try again.`;
    case 'notPdf':
      return `${it} isn't a PDF, even if its name ends in .pdf.`;
    case 'empty':
      return `${it} is empty (0 bytes).`;
  }
}
