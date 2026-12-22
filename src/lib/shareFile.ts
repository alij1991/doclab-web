// Saving on phones and tablets. A download goes to the browser's downloads;
// where the device can hand a file to another app, the message that says the
// file was saved also gets a button that opens the system's share sheet:
// Save to Files on iPhone and iPad, or a messaging app, a cloud drive or
// another app on Android. The file goes only where the visitor sends it, as
// with any share; DocLab itself sends it nowhere.
import { share as en } from '../i18n/en/common.json';
import { section } from '../i18n/text';

const t = section('share', en);

type ShareNav = Pick<Navigator, 'userAgent' | 'maxTouchPoints'> & {
  canShare?: (data?: ShareData) => boolean;
  share?: (data?: ShareData) => Promise<void>;
};

/** iPhone, iPad or iPod (iPadOS says it is a Mac, but Macs have no touch screen). */
export function isAppleMobile(nav: ShareNav = navigator): boolean {
  return /iP(hone|ad|od)/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
}

/**
 * True on touch screens whose browser can share this file. Browsers decide
 * by type: PDFs, images and text can be shared, zips cannot. Computers save
 * to their downloads folder, so no button is offered there.
 */
export function canShareFile(file: File, nav: ShareNav = navigator, touch = matchMedia('(pointer: coarse)').matches): boolean {
  if (!touch || typeof nav.canShare !== 'function' || typeof nav.share !== 'function') return false;
  try {
    return nav.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/** The button's words: on iPhone and iPad the share sheet is also how a file is saved to Files. */
export function shareLabel(nav: ShareNav = navigator): string {
  return t(isAppleMobile(nav) ? 'shareOrSave' : 'share');
}

/**
 * A button that shares a file just saved, or null where that is not possible.
 * Put it next to the message that says the file was saved; the share sheet
 * needs a tap of its own, so it can't open by itself after a long job.
 */
export function shareButton(blob: Blob, name: string, nav: ShareNav = navigator): HTMLButtonElement | null {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  if (!canShareFile(file, nav)) return null;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn btn-ghost btn-sm share-btn';
  b.textContent = shareLabel(nav);
  b.addEventListener('click', (e) => {
    e.stopPropagation(); // a status note that clears on a click stays, so a cancelled share can be tried again
    nav.share!({ files: [file], title: name }).catch((err: unknown) => {
      // Closing the share sheet is not a problem; anything else is only logged.
      if ((err as { name?: string } | null)?.name !== 'AbortError') console.warn('[share]', err);
    });
  });
  return b;
}
