// What the editor's tool panels share with it. EditorTool.astro keeps the
// document, the page list, the page on screen, annotations and undo; each
// panel (signPanel, stampPanel, formPanel, cropPanel, redactPanel,
// exportPanels, hiddenPanel) is set up with this one object and works through it, so
// everything a panel needs from the editor is listed here. Panels find their
// own controls in the page by id. Importing any of these modules does
// nothing by itself: the work starts when the editor calls their setup.
import { ocr as enOcr } from '../../i18n/en/editor.json';
import { section } from '../../i18n/text';
import type { Annot, Loss } from '../pdfOps';
import type { PageView, ThumbDoc } from '../pdfThumbs';
import type { SaveKind, SaveTarget } from '../saveFile';

/** A page in the list: the file (source) and page it shows, and the turn added to it. */
export interface Tile { sourceId: string; src: number; rotate: number }
/** An open file: its bytes and its pdf.js document. */
export interface Source { bytes: ArrayBuffer; doc: ThumbDoc }
/** The tool panel open beside the page, or under it on a phone ('' for none). */
export type Panel = '' | 'add' | 'num' | 'wm' | 'img' | 'ann' | 'sign' | 'form' | 'hf' | 'txt' | 'pw' | 'cz' | 'crop' | 'ocr' | 'redact' | 'hidden';
export type StatusKind = '' | 'ok' | 'err';

export interface EditorContext {
  // ---- The document ----
  /** The open files, by source id. */
  readonly sources: Map<string, Source>;
  /** Every page in the list, by tile id. */
  readonly state: Map<string, Tile>;
  /** Each page's annotations, in PDF user space. */
  readonly annots: Map<string, Annot[]>;
  readonly selected: Set<string>;
  /** Pages whose preview is drawn, or queued to be. */
  readonly rendered: Set<string>;
  /** What each file still has that a save may drop (forms, bookmarks …). */
  readonly carried: Map<string, Loss[]>;
  /** The file that was opened (the one saved by editing it in place). */
  mainSid: string | null;
  readonly fileName: string;
  /** The task page this editor is on, such as 'sign' on /sign-pdf/. */
  readonly pageTask: string;
  /** True while there are edits that were not saved. */
  dirty: boolean;

  // ---- The page on screen ----
  readonly activeId: string | null;
  readonly curView: PageView | null;
  readonly curTool: Panel;
  /** The annotation selected on the page, if any. */
  selAnnot: Annot | null;
  /** True while the page view is showing (not hidden for want of a page). */
  pageShown(): boolean;
  /** Scroll as far as it takes to show this part of the page (CSS px on the page): a page can be larger than its view. */
  reveal(box: { left: number; top: number; width: number; height: number }): void;
  /** The same for a mark on the open page. */
  showMark(mark: Annot): void;

  // ---- Pages ----
  orderedIds(): string[];
  selectedOrdered(): string[];
  tileCount(): number;
  docFor(sourceId: string): ThumbDoc | undefined;
  selectOnly(id: string): void;
  setActive(id: string | null): void;
  queueRender(id: string): void;
  renderBig(): Promise<void>;
  redrawOverlay(): void;

  // ---- Messages and controls ----
  setStatus(msg: string, kind?: StatusKind): void;
  /** Say that a job is done, and what its file lacks if it lacks something. */
  reportDone(msg: string): void;
  showPanel(which: Panel): void;
  /** On a phone, fold the open panel away to its heading: what comes next happens on the page. */
  foldPanel(): void;
  showLosses(): void;
  updateButtons(): void;
  updateUndoButtons(): void;
  /** A new mark was made, or `n` in one go: the marks' own Redo starts over. */
  newMarkMade(n?: number): void;

  // ---- Changes ----
  pushUndo(label: string): void;
  /** Nothing changed since the file was opened, so its own bytes can be used. */
  untouched(): boolean;
  /** The pages as they stand, with typed form entries, without the annotations. */
  composePages(ids: string[]): Promise<Uint8Array>;
  /** The pages with the annotations drawn in, or written as comments. */
  composeBaked(ids: string[]): Promise<Uint8Array>;
  /** Change the whole document with `fn`; Undo brings back what was there. */
  applyTransform(fn: (bytes: ArrayBuffer) => Promise<Uint8Array>, doneMsg: string, label: string, keepAnnots?: boolean): Promise<boolean>;
  /** Make `stamped` (the whole document, changed) the one being edited. */
  showTransformed(stamped: Uint8Array, doneMsg: string, label: string, keepAnnots?: boolean): Promise<boolean>;
  openForThumbs(bytes: ArrayBuffer): Promise<ThumbDoc>;

  // ---- Saving (saveFile.ts) ----
  /** Where to save: ask straight after the click. Null when the Save dialog was closed. */
  saveAs(name: string, kind?: SaveKind): Promise<SaveTarget | null>;
  /** Save into `target`; the message that reports it offers the share sheet on phones. */
  saveInto(target: SaveTarget, data: Uint8Array | Blob): Promise<void>;
  /** A file saved some other way (a zip built as it went): the message that reports it offers the share sheet too. */
  noteSaved(blob: Blob, name: string): void;
  /** The open file's name without ".pdf", for the names of saved files. */
  baseName(): string;
}

const ocrText = section('ocr', enOcr);

/** An element of the editor's page, by id. Browser-only. */
export const byId = (id: string) => document.getElementById(id)!;

/** An error's message, short enough for the status line. */
export function shortError(e: unknown): string {
  const s = e instanceof Error ? e.message : String(e);
  return s.length > 160 ? s.slice(0, 159) + '…' : s;
}

/** What to say when reading text (OCR) fails: most often, the reader couldn't be downloaded. */
export function ocrProblem(e: unknown): string {
  const s = e instanceof Error ? e.message : String(e);
  if (/Failed to fetch|NetworkError|Network error while fetching|importScripts|Failed to load TesseractCore/i.test(s)) return ocrText('notDownloaded');
  return shortError(e);
}

/** A copy of `u`'s bytes in an ArrayBuffer of their own (what transfers to the worker). */
export function toAB(u: Uint8Array): ArrayBuffer {
  const ab = new ArrayBuffer(u.byteLength);
  new Uint8Array(ab).set(u);
  return ab;
}
