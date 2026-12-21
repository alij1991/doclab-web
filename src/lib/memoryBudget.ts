// What a device can be asked to do: how much memory a browser tab gets there,
// how much a file is likely to need, and how big a canvas may be. Pure
// functions of a Device (tested in memoryBudget.test.ts); readDevice() reads
// the browser. The /limits/ page prints its tables from these same numbers.
//
// The need per job comes from measurements (Stage 4, December 2026): opening
// a scanned PDF and saving it peaked at about 7.7 times the file's size in the
// tab (a 1.09 GB file: 4.7 GB open, 8.4 GB while saving), so editing, merging
// and splitting count 8 times the size. Compare only reads the text (about
// half of that), and Images to PDF holds the pictures and the new PDF.

export interface Device {
  /**
   * navigator.deviceMemory in GB: Chromium only, rounded down to a power of
   * two. At most 8 on Android and in older versions on computers; recent
   * versions report up to 32 on computers.
   */
  memoryGB?: number;
  /** A phone or tablet: the main pointer is a finger. */
  touch: boolean;
  /** iPhone or iPad, where Safari gives each tab a fixed budget and reports no memory size. */
  apple: boolean;
}

/** The device this page runs on. Browser-only. */
export function readDevice(nav: Navigator = navigator, touch = matchMedia('(pointer: coarse)').matches): Device {
  const memoryGB = (nav as Navigator & { deviceMemory?: number }).deviceMemory;
  const apple = /iP(hone|ad|od)/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
  return { memoryGB: typeof memoryGB === 'number' && memoryGB > 0 ? memoryGB : undefined, touch, apple };
}

const GB = 1024 ** 3;
const MB = 1024 ** 2;

// ---------- Canvases ----------

/**
 * The most pixels a page is drawn into on screen. A page zoomed past it is
 * drawn a little softer rather than not at all: Safari refuses canvases over
 * 16.7 million pixels, and big canvases are what phones run out of first.
 * The same limits as pdf.js's own viewer uses (2^25 on computers).
 */
export function canvasPixelCap(d: Device): number {
  return d.touch ? 2 ** 23 : 2 ** 25;
}

/**
 * The most pixels pdf.js keeps of one picture inside a page while showing
 * it; a bigger picture is shown scaled down. Only the preview: the saved file
 * keeps every picture as it was.
 */
export function pictureAreaCap(d: Device): number {
  return d.touch ? 2 ** 24 : 2 ** 26;
}

/**
 * The scale to draw a page of w × h points at: `wanted`, or less so the
 * canvas holds at most `cap` pixels and 16,384 on a side (Safari's longest).
 */
export function cappedScale(w: number, h: number, wanted: number, cap: number): number {
  // Canvas sides are rounded up, so solve (w·s + 1)(h·s + 1) = cap for s.
  const a = Math.max(1, w) * Math.max(1, h);
  const b = Math.max(1, w) + Math.max(1, h);
  const byArea = (-b + Math.sqrt(b * b + 4 * a * (cap - 1))) / (2 * a);
  const bySide = 16383 / Math.max(1, w, h);
  return Math.min(wanted, byArea, bySide);
}

/** Converted photos (HEIC, WebP, GIF, BMP) are at most this many pixels: 4096 × 4096, the most Safari can draw. */
export const IMAGE_MAX_PIXELS = 4096 * 4096;

/** The size to draw a w × h picture at so it holds at most `cap` pixels, keeping its shape. */
export function fitPixels(w: number, h: number, cap: number): { w: number; h: number; scale: number } {
  if (w * h <= cap) return { w, h, scale: 1 };
  const scale = Math.sqrt(cap / (w * h));
  // Whole pixels, rounded down so the cap holds.
  return { w: Math.max(1, Math.floor(w * scale)), h: Math.max(1, Math.floor(h * scale)), scale };
}

// ---------- Memory ----------

export type Job = 'edit' | 'merge' | 'split' | 'compare' | 'images';
const TIMES_SIZE: Record<Job, number> = { edit: 8, merge: 8, split: 8, compare: 4, images: 4 };

/** The memory a job on files of `bytes` in total is likely to need at its peak. */
export function needBytes(job: Job, bytes: number): number {
  return TIMES_SIZE[job] * bytes;
}

/**
 * The memory a browser tab can use on this device before the system closes
 * it. Phones keep a larger share for themselves; where the browser reports no
 * size, a cautious guess for the kind of device.
 */
export function tabBytes(d: Device): number {
  if (d.memoryGB) return d.memoryGB * GB * (d.touch ? 0.4 : 0.6);
  if (d.apple) return 1.5 * GB;
  return d.touch ? 1 * GB : 4 * GB;
}

/**
 * The browser reports the memory size exactly enough to refuse a file only
 * below 8 GB: 8 is the most Android and older versions of Chrome on computers
 * report, so it can mean any size above. Elsewhere DocLab only warns: a
 * refusal on a guess would turn away files that work.
 */
const sureOfSize = (d: Device) => d.memoryGB !== undefined && d.memoryGB < 8;

export interface SizeCheck {
  /** ok: nothing to say. warn: say it may be slow or stop. stop: don't start. */
  level: 'ok' | 'warn' | 'stop';
  need: number;
  tab: number;
}

/** Whether files of `bytes` in total fit a `job` on this device. */
export function checkSize(job: Job, bytes: number, d: Device): SizeCheck {
  const need = needBytes(job, bytes);
  const tab = tabBytes(d);
  const level = sureOfSize(d) && need > 2 * tab ? 'stop' : need > tab / 2 ? 'warn' : 'ok';
  return { level, need, tab };
}

/** The largest files a job takes on this device before a warning, and before a refusal (null: never refused). */
export function sizeThresholds(job: Job, d: Device): { warnAbove: number; stopAbove: number | null } {
  const tab = tabBytes(d);
  const per = TIMES_SIZE[job];
  return { warnAbove: tab / 2 / per, stopAbove: sureOfSize(d) ? (2 * tab) / per : null };
}

/** "650 MB", "1.2 GB": sizes as people read them. */
export function formatBytes(n: number): string {
  if (n >= GB) return `${(n / GB).toFixed(n >= 10 * GB ? 0 : 1)} GB`;
  if (n >= MB) return `${Math.round(n / MB)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

const WORK: Record<Job, string> = {
  edit: 'Working on it',
  merge: 'Merging them',
  split: 'Splitting it',
  compare: 'Comparing them',
  images: 'Making the PDF',
};

/**
 * What to tell the visitor, or null when the files fit. `what` names the
 * file ("“scan.pdf”") or files ("These files", with `plural`); `windows`
 * adds the desktop app as somewhere else to open a file this device can't.
 */
export function sizeMessage(job: Job, bytes: number, check: SizeCheck, what: string, opts: { plural?: boolean; windows?: boolean } = {}): string | null {
  if (check.level === 'ok') return null;
  const is = opts.plural ? 'are' : 'is';
  if (check.level === 'stop') {
    const elsewhere = opts.windows ? 'Try it on a computer with more memory, or in the DocLab desktop app.' : 'Try it on a computer with more memory.';
    return `${what} ${is} too large for this device (${formatBytes(bytes)}): ${opts.plural ? 'they' : 'it'} would need about ${formatBytes(check.need)} of memory, more than a browser tab gets here. ${elsewhere}`;
  }
  return `${what} ${is} large for this device (${formatBytes(bytes)}). ${WORK[job]} may need about ${formatBytes(check.need)} of memory: it may be slow, and if the device runs out, the page stops and unsaved changes are lost.`;
}

/** Windows, where the DocLab desktop app runs. Browser-only. */
export function onWindows(nav: Navigator = navigator): boolean {
  const ua = nav as Navigator & { userAgentData?: { platform?: string } };
  return ua.userAgentData?.platform === 'Windows' || /Windows/i.test(nav.userAgent);
}

/** The check, and what to say, for files of `bytes` in total on this device. Browser-only. */
export function checkFiles(job: Job, bytes: number, what: string, plural = false): { level: SizeCheck['level']; message: string | null } {
  const check = checkSize(job, bytes, readDevice());
  return { level: check.level, message: sizeMessage(job, bytes, check, what, { plural, windows: onWindows() }) };
}
