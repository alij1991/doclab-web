// Saving a finished file. On a computer, Chrome and Edge can show the
// system's Save dialog, so the visitor picks the folder and the name, and
// each tool starts in the folder it used last time; a zip of page images is
// written into that file page by page instead of being held in memory first.
// Everywhere else (Firefox, Safari, phones and tablets) the file is a
// download, as before, and phones keep their share button.
//
// The dialog can open only straight after a click, so every tool asks where
// to save when its button is pressed, before the work starts. When the work
// then fails, is stopped or has nothing to save, release() takes away the
// empty file the dialog made; a file that already held something is never
// removed. Nothing here sends a file anywhere: the dialog and the download
// both write to this device.
import { Zip, ZipPassThrough } from 'fflate';
import { save as en } from '../i18n/en/common.json';
import { section } from '../i18n/text';
import { zipBuilder } from './zipStream';

const t = section('save', en);

export type SaveKind = 'pdf' | 'zip' | 'png' | 'jpg' | 'txt';

const TYPES: Record<SaveKind, { description: keyof typeof en; mime: string; ext: string[] }> = {
  pdf: { description: 'typePdf', mime: 'application/pdf', ext: ['.pdf'] },
  zip: { description: 'typeZip', mime: 'application/zip', ext: ['.zip'] },
  png: { description: 'typePng', mime: 'image/png', ext: ['.png'] },
  jpg: { description: 'typeJpg', mime: 'image/jpeg', ext: ['.jpg', '.jpeg'] },
  txt: { description: 'typeTxt', mime: 'text/plain;charset=utf-8', ext: ['.txt'] },
};

/** The parts of the File System Access API this uses (Chromium's own types are not in TypeScript's DOM yet). */
export interface WritableLike {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
  abort(reason?: unknown): Promise<void>;
}
export interface FileHandleLike {
  readonly name: string;
  getFile(): Promise<{ size: number }>;
  createWritable(): Promise<WritableLike>;
  /** Chromium only, and not in every version: removes the file. */
  remove?(): Promise<void>;
}
export interface PickerOptions {
  suggestedName: string;
  id: string;
  startIn: 'downloads';
  types: { description: string; accept: Record<string, string[]> }[];
}
export type Picker = (options: PickerOptions) => Promise<FileHandleLike>;

export interface SaveEnv {
  /** window.showSaveFilePicker, where the browser has it. */
  picker?: Picker;
  /** A phone or tablet: those keep the download and the share sheet. */
  touch: boolean;
  /** Start a download of `blob` named `name`. */
  download(blob: Blob, name: string): void;
}

/** A zip written as it is made. */
export interface ZipOut {
  /** Adds a file; resolves once it is written into the chosen file (or kept for the download). */
  add(name: string, bytes: Uint8Array): Promise<void>;
  /** Finishes the zip: the Blob that was downloaded, or null when it went into a chosen file. */
  finish(): Promise<Blob | null>;
}

export interface SaveTarget {
  /** True when the visitor chose the file in the Save dialog; false for a download. */
  readonly picked: boolean;
  /** The file's name: the one chosen in the dialog, or the suggested one. */
  readonly name: string;
  /** Saves the whole file and returns it as a Blob (for the share button). */
  write(data: Blob | Uint8Array): Promise<Blob>;
  /** A zip saved as it is built. */
  zip(): ZipOut;
  /** Call when the work ends, however it ends: if nothing was saved, the empty file the dialog made goes. */
  release(): Promise<void>;
}

// The Blob copies the bytes, so no copy is made first (a 1 GB file is held once, not twice).
const asBlob = (data: Blob | Uint8Array, kind: SaveKind): Blob =>
  data instanceof Blob ? data : new Blob([data as BlobPart], { type: TYPES[kind].mime });
const errorName = (e: unknown) => (e as { name?: string } | null)?.name;

/** A download: what every browser can do. */
function downloadTarget(name: string, kind: SaveKind, env: SaveEnv): SaveTarget {
  return {
    picked: false,
    name,
    async write(data) {
      const blob = asBlob(data, kind);
      env.download(blob, name);
      return blob;
    },
    zip() {
      const z = zipBuilder();
      return {
        async add(file, bytes) { z.add(file, bytes); },
        async finish() {
          const blob = z.finish();
          env.download(blob, name);
          return blob;
        },
      };
    },
    async release() {},
  };
}

/** The file the visitor chose in the Save dialog. */
function pickedTarget(handle: FileHandleLike, kind: SaveKind, hadData: boolean): SaveTarget {
  let saved = false;
  let open: WritableLike | null = null;
  let opening: Promise<WritableLike> | null = null; // a zip's writer, while it is still being opened
  const couldNotSave = (e: unknown) =>
    new Error(t(errorName(e) === 'QuotaExceededError' ? 'diskFull' : 'failed', { name: handle.name }));
  return {
    picked: true,
    name: handle.name,
    async write(data) {
      const blob = asBlob(data, kind);
      try {
        open = await handle.createWritable();
        await open.write(blob);
        await open.close(); // only now does the file take the new contents
        open = null;
        saved = true;
        return blob;
      } catch (e) {
        console.error('[save]', e);
        throw couldNotSave(e);
      }
    },
    zip() {
      let writing: Promise<void> = Promise.resolve();
      let failure: unknown = null;
      const ready = handle.createWritable().then((w) => { open = w; return w; });
      opening = ready;
      ready.catch((e) => { failure ??= e; });
      const zip = new Zip((err, chunk) => {
        if (err) { failure ??= err; return; }
        const part = new Blob([chunk as BlobPart]); // copied now, so fflate may reuse its buffer
        writing = writing.then(async () => { if (!failure) await (await ready).write(part); }).catch((e) => { failure ??= e; });
      });
      const check = () => {
        if (failure) { console.error('[save]', failure); throw couldNotSave(failure); }
      };
      return {
        async add(file, bytes) {
          check();
          const entry = new ZipPassThrough(file);
          zip.add(entry);
          entry.push(bytes, true);
          await writing; // written before the next one is made, so memory stays flat
          check();
        },
        async finish() {
          zip.end();
          await writing;
          check();
          try {
            await (await ready).close();
          } catch (e) {
            failure ??= e;
            check();
          }
          open = null;
          saved = true;
          return null;
        },
      };
    },
    async release() {
      if (saved) return;
      // Stopped while the zip's writer was still opening: wait for it, so it can be aborted too.
      if (opening) await opening.catch(() => null);
      const w = open;
      open = null;
      await w?.abort().catch(() => {}); // the file keeps what it had: nothing half-written
      if (!hadData) await handle.remove?.().catch(() => {});
    },
  };
}

/**
 * Where to save a file named `name`: the system's Save dialog on Chrome and
 * Edge on a computer, a download elsewhere or when the dialog can't open.
 * Null when the visitor closed the dialog without choosing: then nothing
 * should happen. Call it first thing in a click handler. `tool` names the
 * folder memory, so each tool opens the dialog where it saved last.
 */
export async function chooseSave(name: string, kind: SaveKind, tool: string, env: SaveEnv = browserEnv()): Promise<SaveTarget | null> {
  if (!env.picker || env.touch) return downloadTarget(name, kind, env);
  const type = TYPES[kind];
  let handle: FileHandleLike;
  try {
    handle = await env.picker({
      suggestedName: name,
      id: `doclab-${tool}`.slice(0, 32),
      startIn: 'downloads',
      types: [{ description: t(type.description), accept: { [type.mime.split(';')[0]!]: type.ext } }],
    });
  } catch (e) {
    if (errorName(e) === 'AbortError') return null; // closed without choosing
    // Not allowed here (no click to answer, a sandboxed frame, a policy): download instead.
    console.warn('[save] no Save dialog, downloading instead', e);
    return downloadTarget(name, kind, env);
  }
  // A file that already held something is never removed, even if the work fails.
  let hadData = true;
  try {
    hadData = (await handle.getFile()).size > 0;
  } catch {
    /* unknown: treat it as holding something */
  }
  return pickedTarget(handle, kind, hadData);
}

/** How the status line ends once a file is saved: part of a sentence, after a dash or a comma. */
export function savedNote(target: Pick<SaveTarget, 'picked' | 'name'>): string {
  return target.picked ? t('savedAs', { name: target.name }) : t('downloading');
}

/** The browser's own: the Save dialog where it exists, a download otherwise. Browser-only. */
export function browserEnv(): SaveEnv {
  const w = window as Window & { showSaveFilePicker?: Picker };
  return {
    picker: typeof w.showSaveFilePicker === 'function' ? (opts) => w.showSaveFilePicker!(opts) : undefined,
    touch: matchMedia('(pointer: coarse)').matches,
    download: downloadBlob,
  };
}

/** A download of `blob` as `name`, through a link the page clicks. Browser-only. */
export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
