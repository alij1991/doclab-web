// Outbound links, defined once.

/** The desktop app's Microsoft Store page, as used in structured data. */
export const STORE_APP_URL = 'https://apps.microsoft.com/detail/9MV6R84RVKCZ';

/**
 * Where on the site a Store link sits. Few places have one: everything else
 * links to /desktop/, which says what the app does better than the web tools,
 * what it doesn't, and what goes wrong in the published version, before the
 * Store is one click away.
 */
export type StorePlacement = 'desktop-page' | 'guide' | 'footer';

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
