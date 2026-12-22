// Where a web tool stops and the desktop app goes on, a sentence that says so,
// with a link to the part of the app's page about it. Only on Windows, where
// the app runs, and only for what its published version does well: a hint to an
// app that would do the job worse helps nobody. The link opens a new tab, so
// the file being worked on stays open.
import { appHint as en } from '../i18n/en/common.json';
import { section } from '../i18n/text';
import { onWindows } from './device';

const t = section('appHint', en);

/** What each hint is about, and the section of /desktop/ that explains it (desktopApp.test.ts checks they exist). */
export const HINTS = {
  /** A file that is large for this device, or too large. */
  bigFile: 'big-files',
  /** Two files with the same words, which may still look different. */
  looks: 'compare',
  /** Words that were in the PDF before it was opened here. */
  words: 'replace',
} as const;
export type Hint = keyof typeof HINTS;

/** Adds the hint after the message `el` shows. Does nothing on other systems. */
export function addAppHint(el: HTMLElement, about: Hint): void {
  if (!onWindows()) return;
  const link = document.createElement('a');
  link.href = `/desktop/#${HINTS[about]}`;
  link.target = '_blank';
  link.rel = 'noopener';
  link.hreflang = 'en';
  link.textContent = t('more');
  // Compare's boxes open the file picker wherever they are clicked, and the
  // editor's messages close: not on this link.
  link.addEventListener('click', (e) => e.stopPropagation());
  el.append(` ${t(about)} `, link);
}
