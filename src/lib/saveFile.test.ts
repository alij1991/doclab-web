import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { chooseSave, savedNote, type FileHandleLike, type PickerOptions, type SaveEnv } from './saveFile';

/** A file as the Save dialog hands it over: `held` bytes already in it (0 for a new, empty file). */
function chosenFile(held = 0, opts: { failWrite?: string; noRemove?: boolean } = {}) {
  const state = { contents: new Uint8Array(held).fill(7), removed: false, aborted: 0, closed: 0, parts: [] as Blob[] };
  const handle: FileHandleLike = {
    name: 'chosen.pdf',
    async getFile() { return { size: state.contents.length }; },
    async createWritable() {
      const parts: Blob[] = [];
      state.parts = parts;
      return {
        async write(b: Blob) {
          if (opts.failWrite) throw Object.assign(new Error('write failed'), { name: opts.failWrite });
          parts.push(b);
        },
        // Like Chromium: the file takes the new contents only when the writer closes.
        async close() { state.contents = new Uint8Array(await new Blob(parts).arrayBuffer()); state.closed++; },
        async abort() { state.aborted++; },
      };
    },
    ...(opts.noRemove ? {} : { async remove() { state.removed = true; } }),
  };
  return { handle, state };
}

function env(handle?: FileHandleLike | Error, over: Partial<SaveEnv> = {}) {
  const asked: PickerOptions[] = [];
  const downloads: { blob: Blob; name: string }[] = [];
  const e: SaveEnv = {
    picker: handle
      ? async (o) => {
          asked.push(o);
          if (handle instanceof Error) throw handle;
          return handle;
        }
      : undefined,
    touch: false,
    download: (blob, name) => downloads.push({ blob, name }),
    ...over,
  };
  return { env: e, asked, downloads };
}

const bytes = (s: string) => new TextEncoder().encode(s);
const text = async (b: Blob | Uint8Array) => new TextDecoder().decode(b instanceof Blob ? new Uint8Array(await b.arrayBuffer()) : b);

describe('choosing where a file goes', () => {
  it('downloads where the browser has no Save dialog', async () => {
    const { env: e, downloads } = env();
    const t = (await chooseSave('report-edited.pdf', 'pdf', 'edit', e))!;
    expect(t.picked).toBe(false);
    const blob = await t.write(bytes('%PDF-1.7'));
    expect(downloads.map((d) => d.name)).toEqual(['report-edited.pdf']);
    expect(blob.type).toBe('application/pdf');
    expect(await text(downloads[0]!.blob)).toBe('%PDF-1.7');
  });

  it('keeps the download on phones and tablets, which share the file instead', async () => {
    const { handle } = chosenFile();
    const { env: e, asked } = env(handle, { touch: true });
    const t = (await chooseSave('a.pdf', 'pdf', 'edit', e))!;
    expect(t.picked).toBe(false);
    expect(asked).toEqual([]);
  });

  it('opens the dialog with the name, the type and the folder this tool used last', async () => {
    const { handle, state } = chosenFile();
    const { env: e, asked, downloads } = env(handle);
    const t = (await chooseSave('report-edited.pdf', 'pdf', 'edit', e))!;
    expect(asked).toEqual([{
      suggestedName: 'report-edited.pdf',
      id: 'doclab-edit',
      startIn: 'downloads',
      types: [{ description: 'PDF document', accept: { 'application/pdf': ['.pdf'] } }],
    }]);
    expect(t.picked).toBe(true);
    expect(t.name).toBe('chosen.pdf'); // the name chosen in the dialog
    await t.write(bytes('%PDF-1.7'));
    await t.release(); // saved: nothing to take away
    expect(await text(state.contents)).toBe('%PDF-1.7');
    expect(state.removed).toBe(false);
    expect(downloads).toEqual([]);
  });

  it('does nothing when the dialog is closed without choosing', async () => {
    const { env: e, downloads } = env(Object.assign(new Error('closed'), { name: 'AbortError' }));
    expect(await chooseSave('a.pdf', 'pdf', 'edit', e)).toBeNull();
    expect(downloads).toEqual([]);
  });

  it('downloads instead when the dialog may not open', async () => {
    const { env: e } = env(Object.assign(new Error('no click'), { name: 'SecurityError' }));
    const t = (await chooseSave('a.txt', 'txt', 'edit', e))!;
    expect(t.picked).toBe(false);
    expect((await t.write(bytes('hi'))).type).toBe('text/plain;charset=utf-8');
  });

  it('asks for the right kind of file', async () => {
    for (const [kind, mime, ext] of [['zip', 'application/zip', '.zip'], ['png', 'image/png', '.png'], ['jpg', 'image/jpeg', '.jpg'], ['txt', 'text/plain', '.txt']] as const) {
      const { handle } = chosenFile();
      const { env: e, asked } = env(handle);
      await chooseSave(`x${ext}`, kind, 'images', e);
      expect(Object.keys(asked[0]!.types[0]!.accept)).toEqual([mime]);
      expect(asked[0]!.types[0]!.accept[mime]).toContain(ext);
    }
  });
});

describe('work that ends without a file', () => {
  it('takes away the empty file the dialog made', async () => {
    const { handle, state } = chosenFile(0);
    const t = (await chooseSave('a.pdf', 'pdf', 'edit', env(handle).env))!;
    await t.release(); // stopped, failed, or nothing to save
    expect(state.removed).toBe(true);
  });

  it('never removes a file that already held something', async () => {
    const { handle, state } = chosenFile(10);
    const t = (await chooseSave('a.pdf', 'pdf', 'edit', env(handle).env))!;
    await t.release();
    expect(state.removed).toBe(false);
    expect(state.contents.length).toBe(10);
  });

  it('is fine where the browser cannot remove files', async () => {
    const { handle } = chosenFile(0, { noRemove: true });
    const t = (await chooseSave('a.pdf', 'pdf', 'edit', env(handle).env))!;
    await expect(t.release()).resolves.toBeUndefined();
  });

  it('says when the file could not be written, and leaves what it held', async () => {
    const { handle, state } = chosenFile(10, { failWrite: 'QuotaExceededError' });
    const t = (await chooseSave('a.pdf', 'pdf', 'edit', env(handle).env))!;
    await expect(t.write(bytes('new'))).rejects.toThrow('“chosen.pdf” couldn\'t be saved because the disk is full. Try again, or choose another folder.');
    await t.release();
    expect(state.aborted).toBe(1);
    expect(state.removed).toBe(false);
    expect(state.contents.length).toBe(10);
  });
});

describe('a zip of many images', () => {
  it('goes into the chosen file as it is made', async () => {
    const { handle, state } = chosenFile();
    const t = (await chooseSave('doc-images.zip', 'zip', 'edit', env(handle).env))!;
    const z = t.zip();
    await z.add('doc-1.png', bytes('one'));
    const afterFirst = state.parts.length;
    await z.add('doc-2.png', bytes('two'));
    expect(afterFirst).toBeGreaterThan(0); // written before the next page is made
    expect(state.parts.length).toBeGreaterThan(afterFirst);
    expect(await z.finish()).toBeNull();
    await t.release();
    const files = unzipSync(state.contents);
    expect(Object.keys(files)).toEqual(['doc-1.png', 'doc-2.png']);
    expect(await text(files['doc-2.png']!)).toBe('two');
    expect(state.removed).toBe(false);
  });

  it('is one download at the end where there is no dialog', async () => {
    const { env: e, downloads } = env();
    const t = (await chooseSave('doc-images.zip', 'zip', 'edit', e))!;
    const z = t.zip();
    await z.add('doc-1.png', bytes('one'));
    expect(downloads).toEqual([]);
    const blob = await z.finish();
    expect(downloads.map((d) => d.name)).toEqual(['doc-images.zip']);
    expect(Object.keys(unzipSync(new Uint8Array(await blob!.arrayBuffer())))).toEqual(['doc-1.png']);
  });

  it('stopped before anything was added: the empty file still goes', async () => {
    const { handle, state } = chosenFile();
    const t = (await chooseSave('doc-images.zip', 'zip', 'edit', env(handle).env))!;
    t.zip(); // its writer is still opening
    await t.release();
    expect(state.aborted).toBe(1);
    expect(state.removed).toBe(true);
  });

  it('stopped part-way: nothing half-written is kept', async () => {
    const { handle, state } = chosenFile();
    const t = (await chooseSave('doc-images.zip', 'zip', 'edit', env(handle).env))!;
    const z = t.zip();
    await z.add('doc-1.png', bytes('one'));
    await t.release();
    expect(state.aborted).toBe(1);
    expect(state.closed).toBe(0);
    expect(state.removed).toBe(true);
  });
});

describe('what the status line says', () => {
  it('names the chosen file, or says the download is on its way', () => {
    expect(savedNote({ picked: true, name: 'report-edited.pdf' })).toBe('saved as “report-edited.pdf”');
    expect(savedNote({ picked: false, name: 'x.pdf' })).toBe('your download should start automatically');
  });
});
