import { files as en } from '../i18n/en/common.json';
import { joinList, section } from '../i18n/text';
import type { Loss, OpenProblem } from './pdfInspect';

// User-facing wording for what pdfInspect.analyze() finds. Shared by every
// tool so the editor, Merge and Split say the same thing. Pure functions,
// unit-tested in fileNotices.test.ts.

/** What tools say about files. */
export const fileText = section('files', en);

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

const LABEL = {
  forms: 'lossForms',
  bookmarks: 'lossBookmarks',
  attachments: 'lossAttachments',
  pageLabels: 'lossPageLabels',
  tags: 'lossTags',
  pdfa: 'lossPdfa',
  restrictions: 'lossRestrictions',
  openPassword: 'lossOpenPassword',
} as const satisfies Record<Exclude<Loss, 'internalLinks'>, keyof typeof en>;

/** Each tool names its own output: "the merged file", "the files you download". */
const WORDING = {
  edit: { loses: 'losesEdit', links: 'linksEdit' },
  merge: { loses: 'losesMerge', links: 'linksMerge' },
  split: { loses: 'losesSplit', links: 'linksSplit' },
} as const;

/**
 * One sentence (or two) naming what an export will not keep, or null when
 * nothing is lost. Example: "Heads up: the file you download won't keep this
 * PDF's fillable form fields and bookmarks."
 */
export function lossNotice(losses: Iterable<Loss>, tool: keyof typeof WORDING = 'edit'): string | null {
  const set = new Set(losses);
  const items = ORDER.filter((l) => set.has(l)).map((l) => fileText(LABEL[l as Exclude<Loss, 'internalLinks'>]));
  const links = set.has('internalLinks');
  if (items.length === 0) return links ? fileText(WORDING[tool].links) : null;
  const main = fileText(WORDING[tool].loses, { items: joinList(items) });
  return links ? `${main} ${fileText('linksToo')}` : main;
}

/** Why a file could not be opened, in words a visitor can act on. */
export function openProblemMessage(problem: OpenProblem, fileName?: string): string {
  const file = fileName ? fileText('named', { name: fileName }) : fileText('thisFile');
  return fileText(problem === 'notPdf' ? 'notReallyPdf' : problem, { file });
}
