// Which kind of device and browser this is, for the few things that depend on
// it: the desktop app is for Windows, each browser installs a website as an app
// in its own way, and iPhones save files through the share sheet. Read in the
// page from what the browser says about itself, and never sent anywhere.

type Nav = Pick<Navigator, 'userAgent' | 'maxTouchPoints'> & { userAgentData?: { platform?: string } };

/** Windows, where the DocLab desktop app runs. */
export function onWindows(nav: Nav = navigator): boolean {
  return nav.userAgentData?.platform === 'Windows' || /Windows/i.test(nav.userAgent);
}

/** iPhone, iPad or iPod (iPadOS says it is a Mac, but Macs have no touch screen). */
export function isAppleMobile(nav: Nav = navigator): boolean {
  return /iP(hone|ad|od)/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
}

/** A Mac. */
export const onMac = (nav: Nav = navigator): boolean => /Macintosh/.test(nav.userAgent) && !isAppleMobile(nav);

/**
 * How this browser installs a website as an app: from the share sheet
 * (iPhone and iPad, in any browser), from the menu (Android), with Add to Dock
 * (Safari on a Mac), with a button in the address bar or the menu (Chrome,
 * Edge and others built on the same engine), or not at all (Firefox on a
 * computer; on Windows it can, but there DocLab offers the desktop app).
 */
export type InstallWay = 'share' | 'phoneMenu' | 'dock' | 'addressBar' | 'none';
export function installWay(nav: Nav = navigator): InstallWay {
  if (isAppleMobile(nav)) return 'share';
  if (/Android/i.test(nav.userAgent)) return 'phoneMenu';
  if (/Firefox\//.test(nav.userAgent)) return 'none';
  if (!/Chrom(e|ium)\//.test(nav.userAgent) && onMac(nav)) return 'dock';
  return 'addressBar';
}

/** Whether DocLab was installed as an app and this page runs in its own window. Browser-only. */
export function runsInstalled(): boolean {
  return ['standalone', 'minimal-ui', 'window-controls-overlay'].some((mode) => matchMedia(`(display-mode: ${mode})`).matches)
    || (navigator as Navigator & { standalone?: boolean }).standalone === true; // iPhones before iOS 16
}
