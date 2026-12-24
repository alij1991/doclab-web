import { createRequire } from 'node:module';
import { PDFArray, PDFCrossRefStream, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, decodePDFRawStream } from '@cantoo/pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withoutDelay } from './pdfSpeed';

/** A second copy of pdf-lib, in which pdfSpeed.ts has changed nothing. */
const untouched = createRequire(import.meta.url)('@cantoo/pdf-lib') as typeof import('@cantoo/pdf-lib');

/** A document of one page and `n` small objects more. */
async function withObjects(n: number, lib: { PDFDocument: typeof PDFDocument } = { PDFDocument }): Promise<PDFDocument> {
  const doc = await lib.PDFDocument.create({ updateMetadata: false });
  doc.addPage([612, 792]);
  for (let i = 0; i < n; i++) doc.context.register(doc.context.obj({ Type: 'StructElem', S: 'P', K: i }));
  return doc;
}

/** Where the file says each of its objects is, read the way a reader does: from the list its last lines point at. */
async function listed(file: Uint8Array): Promise<{ num: number; type: number; at: number }[]> {
  const text = Buffer.from(file).toString('latin1');
  const start = Number(text.match(/startxref\s+(\d+)\s+%%EOF\s*$/)![1]);
  const own = Number(text.slice(start).match(/^(\d+) 0 obj/)![1]);
  const stream = (await PDFDocument.load(file, { updateMetadata: false })).context.lookup(PDFRef.of(own)) as PDFRawStream;
  const numbers = (key: string) => stream.dict.lookup(PDFName.of(key), PDFArray).asArray().map((v) => (v as PDFNumber).asNumber());
  const widths = numbers('W');
  const bytes = decodePDFRawStream(stream).decode();
  const out: { num: number; type: number; at: number }[] = [];
  let pos = 0;
  const next = (width: number) => { let v = 0; for (let i = 0; i < width; i++) v = v * 256 + bytes[pos++]!; return v; };
  const runs = numbers('Index');
  for (let r = 0; r < runs.length; r += 2) {
    for (let k = 0; k < runs[r + 1]!; k++) {
      const [type, at] = widths.map(next);
      out.push({ num: runs[r]! + k, type: type!, at: at! });
    }
  }
  expect(pos).toBe(bytes.length);
  return out;
}

describe('the list of objects in a file', () => {
  it('comes out byte for byte as pdf-lib writes it by itself', async () => {
    expect(untouched.PDFCrossRefStream).not.toBe(PDFCrossRefStream);
    const [ours, theirs] = [await (await withObjects(400)).save(), await (await withObjects(400, untouched)).save()];
    expect(Buffer.compare(ours, theirs)).toBe(0);
  });

  it("isn't searched for every object, as pdf-lib does by itself", async () => {
    const searches = async (doc: PDFDocument) => {
      const search = vi.spyOn(Array.prototype, 'findIndex');
      try {
        await doc.save({ objectsPerTick: Infinity });
        return search.mock.calls.length;
      } finally {
        search.mockRestore();
      }
    };
    expect(await searches(await withObjects(1000))).toBeLessThan(100);
    expect(await searches(await withObjects(1000, untouched))).toBeGreaterThan(1000);
  });

  it('has every object where it is', async () => {
    const doc = await withObjects(260);
    for (let num = 40; num < 200; num += 7) doc.context.delete(PDFRef.of(num)); // gaps, as clean-up leaves them
    const kept = doc.context.enumerateIndirectObjects().map(([ref]) => ref.objectNumber);
    const file = await doc.save();
    const text = Buffer.from(file).toString('latin1');
    const list = await listed(file);
    expect(list.map((e) => e.num)).toEqual(list.map((e) => e.num).sort((a, b) => a - b));
    expect(list.map((e) => e.num)).toEqual(expect.arrayContaining(kept));
    const own = list.filter((e) => e.type === 1); // objects of their own; the others are packed into some of these
    expect(own.length).toBeGreaterThan(5);
    for (const e of own) expect(text.slice(e.at, e.at + 20)).toMatch(new RegExp(`^${e.num} 0 obj`));
    for (const e of list.filter((x) => x.type === 2)) expect(own.some((o) => o.num === e.at)).toBe(true);
  });

  it('still takes an object that comes out of order', async () => {
    const list = PDFCrossRefStream.create((await PDFDocument.create()).context.obj({}), false);
    for (const num of [3, 9, 5, 4, 12, 1]) list.addUncompressedEntry(PDFRef.of(num), num * 10);
    list.updateDict();
    expect(String(list.dict.get(PDFName.of('Index')))).toBe('[ 0 2 3 3 9 1 12 1 ]');
    // Per object: 1 (it is in use), its place, its generation. The first entry stands for no object.
    expect([...list.getUnencodedContents()].filter((_, i) => i % 4 === 1)).toEqual([0, 10, 30, 40, 50, 90, 120]);
  });
});

describe('the pauses', () => {
  const own = globalThis.setTimeout;
  afterEach(() => { vi.unstubAllGlobals(); });

  /** Opens and saves a file of 400 objects with `timer` as setTimeout, and returns how often pdf-lib paused. */
  async function pausesWith(timer: typeof setTimeout): Promise<number> {
    const doc = await withObjects(400);
    const seen = vi.fn(timer);
    vi.stubGlobal('setTimeout', seen);
    await PDFDocument.load(await doc.save({ useObjectStreams: false }));
    expect(seen.mock.calls.every(([, ms]) => ms === 0)).toBe(true);
    return seen.mock.calls.length;
  }

  it('stay, so that the browser can free memory, but wait for no timer', async () => {
    const timer = vi.fn(own);
    const quick = withoutDelay(timer as unknown as typeof setTimeout);
    expect(await pausesWith(quick)).toBeGreaterThan(10);
    expect(timer).not.toHaveBeenCalled();
  });

  it('end after everything that is already waiting, in turn', async () => {
    const quick = withoutDelay(own);
    const order: string[] = [];
    quick(() => order.push('first'), 0);
    quick((word: string) => order.push(word), 0, 'second');
    order.push('now');
    await Promise.resolve().then(() => order.push('soon'));
    await new Promise<void>((done) => { quick(done, 0); });
    expect(order).toEqual(['now', 'soon', 'first', 'second']);
  });

  it('are the only thing that changes: a real delay stays one', () => {
    const timer = vi.fn(() => 7);
    const job = () => {};
    expect(withoutDelay(timer as unknown as typeof setTimeout)(job, 250, 'word')).toBe(7);
    expect(timer).toHaveBeenCalledExactlyOnceWith(job, 250, 'word');
  });

  it('are short in the PDF worker', async () => {
    const timer = vi.fn(own);
    vi.stubGlobal('setTimeout', timer);
    vi.stubGlobal('self', globalThis);
    vi.stubGlobal('addEventListener', vi.fn()); // where the worker listens for the page
    await import('./pdf.worker');
    expect(globalThis.setTimeout).not.toBe(timer);
    expect(await pausesWith(globalThis.setTimeout)).toBeGreaterThan(10);
    expect(timer).not.toHaveBeenCalled();
  });
});
