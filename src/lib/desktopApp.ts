// What the DocLab desktop app is, as it is on the Microsoft Store: the numbers
// that the app's page (src/pages/desktop.astro), its structured data and the
// setup guide give. When a new version is published, change them here, then
// read the page's comparison and its list of known problems again: both
// describe this version, checked in its code and in the package the Store serves.

export const DESKTOP_APP = {
  version: '0.1.1',
  /** When the app was first published, and when this version was. */
  published: '2026-06-12',
  updated: '2026-06-17',
  /** Windows 10 build 17763, the oldest the package installs on. */
  windows: 'Windows 10 (version 1809 or later) or Windows 11',
  downloadMB: 26,
  installedMB: 58,
} as const;

/**
 * Memory at its busiest for the same job: a scan of 1,000 pages (1.09 GB)
 * opened, changed and saved. Measured in December 2026 on one Windows laptop:
 * the app's own PDF engine, saving the way the app does, and the web editor in
 * a Chromium-based browser (the number on the /limits/ page).
 */
export const BIG_FILE_TEST = { pages: 1000, fileGB: 1.1, appGB: 2.3, webGB: 8.4 } as const;
