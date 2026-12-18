// Outbound links, defined once.

/** The desktop app's Microsoft Store page, as used in structured data. */
export const STORE_APP_URL = 'https://apps.microsoft.com/detail/9MV6R84RVKCZ';

/** Where on the site a Store link sits. */
export type StorePlacement = 'nav' | 'footer' | 'home' | 'desktop-page' | 'tool-page' | 'editor' | 'merge' | 'split' | 'images' | 'compare';

/**
 * A Store link for a button or text link. The campaign ID ("cid") names only
 * WHERE on the site the link sits, so the Store's acquisition report can count
 * visits that came from DocLab Web. Nothing about the visitor is added: the
 * site sends no referrer and runs no analytics.
 */
export function storeLink(placement: StorePlacement): string {
  return `${STORE_APP_URL}?cid=doclab-web-${placement}`;
}

export const REPO_URL = 'https://github.com/alij1991/doclab-web';
/** Issues for the web tools (the desktop app has its own support repository). */
export const WEB_SUPPORT_URL = `${REPO_URL}/issues`;
