// Layers a file keeps hidden must stay hidden in every file made of its
// pages. What shows is read back with pdf.js, which draws the pages here and
// in Firefox.
import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFString } from '@cantoo/pdf-lib';
import { OPS, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { api } from './pdfOps';
import * as F from '../test/pdfFixtures';

const N = PDFName.of;
const S = PDFString.of;
const take = (sourceId: string, ...idx: number[]) => idx.map((index) => ({ sourceId, index, rotate: 0 }));

/** The words that show on each page. */
async function shown(file: Uint8Array | ArrayBuffer): Promise<string[]> {
  const pdf = await getDocument({ data: new Uint8Array(file).slice(), useWorkerFetch: false, verbosity: 0 }).promise;
  const layers = await pdf.getOptionalContentConfig();
  const pages: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const { fnArray, argsArray } = await (await pdf.getPage(i)).getOperatorList();
    const visible: boolean[] = [];
    const words: string[] = [];
    fnArray.forEach((fn, k) => {
      const args = argsArray[k] as never[];
      if (fn === OPS.beginMarkedContentProps) visible.push(args[0] !== 'OC' || layers.isVisible(args[1]!));
      else if (fn === OPS.beginMarkedContent) visible.push(true);
      else if (fn === OPS.endMarkedContent) visible.pop();
      else if (fn === OPS.showText && visible.every(Boolean)) words.push((args[0]! as { unicode?: string }[]).map((g) => g.unicode ?? '').join(''));
    });
    pages.push(words.join(', '));
  }
  return pages;
}

/** The layer settings of a file, with each layer as its name. */
async function settingsOf(file: Uint8Array): Promise<Record<string, unknown> | undefined> {
  const doc = await PDFDocument.load(file, { updateMetadata: false });
  const plain = (o: unknown): unknown => {
    const v = o instanceof PDFRef ? doc.context.lookup(o) : o;
    if (v instanceof PDFArray) return v.asArray().map(plain);
    if (v instanceof PDFDict) return v.get(N('Type')) === N('OCG') ? plain(v.get(N('Name'))) : Object.fromEntries(v.entries().map(([k, x]) => [k.decodeText(), plain(x)]));
    return v instanceof PDFString ? v.asString() : v instanceof PDFName ? `/${v.decodeText()}` : String(v);
  };
  const settings = doc.catalog.get(N('OCProperties'));
  return settings && (plain(settings) as Record<string, unknown>);
}

/** A map of three pages: roads show, notes for the staff are hidden, and page 3 hides a layer of its own. */
const map = async () => F.save(await F.layered(
  [
    ['Map 1', ['Roads', 'road 1'], ['Staff', 'note 1']],
    ['Map 2', ['Roads', 'road 2'], ['Staff', 'note 2']],
    ['Map 3', ['Old plan', 'plan 3']],
  ],
  (layer) => ({ D: { OFF: [layer('Staff'), layer('Old plan')], Order: [layer('Roads'), layer('Staff'), layer('Old plan')] } }),
));
/** A drawing whose layers are all off unless named. */
const drawing = async () => F.save(await F.layered(
  [['Drawing 1', ['Walls', 'wall 1'], ['Pipes', 'pipe 1']], ['Drawing 2', ['Walls', 'wall 2'], ['Pipes', 'pipe 2']]],
  (layer) => ({ D: { BaseState: 'OFF', ON: [layer('Walls')], Order: [[S('House'), layer('Walls'), layer('Pipes')]] } }),
));
const MAP = ['Map 1, road 1', 'Map 2, road 2', 'Map 3'];
const DRAWING = ['Drawing 1, wall 1', 'Drawing 2, wall 2'];

describe('a layer that is switched off stays hidden', () => {
  it('in the test files themselves', async () => {
    expect(await shown(await map())).toEqual(MAP);
    expect(await shown(await drawing())).toEqual(DRAWING);
  });

  it('in the parts of a split file, which name only the layers on their pages', async () => {
    const parts = Object.values(unzipSync((await api.splitPdf(await map(), [[0, 1], [2]], 'map')).bytes));
    expect(await Promise.all(parts.map(shown))).toEqual([MAP.slice(0, 2), MAP.slice(2)]);
    expect(await settingsOf(parts[0]!)).toEqual({ OCGs: ['Roads', 'Staff'], D: { OFF: ['Staff'], Order: ['Roads', 'Staff'] } });
    expect(await settingsOf(parts[1]!)).toEqual({ OCGs: ['Old plan'], D: { OFF: ['Old plan'], Order: ['Old plan'] } });
    expect((await PDFDocument.load(parts[1]!)).context.enumerateIndirectObjects().some(([, o]) => String(o).includes('Staff'))).toBe(false);
  });

  it('in a merged file, for each file as it was', async () => {
    const plain = await F.save(await F.plain(1, 'Letter'));
    const files = [{ name: 'l', bytes: plain }, { name: 'm', bytes: await map() }, { name: 'd', bytes: await drawing() }];
    expect(await shown(await api.merge(files))).toEqual(['Letter 1', ...MAP, ...DRAWING]);
    expect(await shown(await api.merge(files.slice().reverse()))).toEqual([...DRAWING, ...MAP, 'Letter 1']);
    const part = await api.merge([{ ...files[2]!, pages: [1] }, { ...files[1]!, pages: [2, 0] }]);
    expect(await shown(part)).toEqual([DRAWING[1], MAP[2], MAP[0]]);
  });

  it('after deleting a page, and with the pages of two files mixed', async () => {
    const sources = [{ id: 'm', bytes: await map() }, { id: 'd', bytes: await drawing() }];
    expect(await shown(await api.compose(sources.slice(0, 1), take('m', 0, 2), 'm'))).toEqual([MAP[0], MAP[2]]);
    const mixed = await api.compose(sources, [...take('m', 0), ...take('d', 1), ...take('m', 1), ...take('d', 0), ...take('m', 0)]);
    expect(await shown(mixed)).toEqual([MAP[0], DRAWING[1], MAP[1], DRAWING[0], MAP[0]]);
    expect((await settingsOf(mixed))!.OCGs).toEqual(['Roads', 'Staff', 'Walls', 'Pipes']); // each once
  });

  it('when pages are added to a file, with layers of its own or without', async () => {
    const sources = [{ id: 'm', bytes: await map() }, { id: 'd', bytes: await drawing() }, { id: 'p', bytes: await F.save(await F.plain(1, 'Letter')) }];
    const add = (main: string, n: number, other: string) => api.compose(sources, [...take(other, 0), ...take(main, ...Array(n).keys())], main);
    expect(await shown(await add('m', 3, 'd'))).toEqual([DRAWING[0], ...MAP]);
    expect(await shown(await add('d', 2, 'm'))).toEqual([MAP[0], ...DRAWING]);
    expect(await shown(await add('p', 1, 'm'))).toEqual([MAP[0], 'Letter 1']);
  });

  it('also when one list in the file serves for several settings, and one view is listed twice', async () => {
    const main = await F.save(await F.layered([['Page', ['A', 'a'], ['B', 'b']]], (layer, doc) => {
      const both = doc.context.register(doc.context.obj([layer('A'), layer('B')]));
      const view = doc.context.register(doc.context.obj({ ON: both, Order: both }));
      return { OCGs: both, D: view, Configs: [view] };
    }));
    const sources = [{ id: 'x', bytes: main }, { id: 'd', bytes: await drawing() }];
    const out = await api.compose(sources, [...take('x', 0), ...take('d', 0)], 'x');
    expect(await shown(out)).toEqual(['Page, a, b', DRAWING[0]]);
    const view = { ON: ['A', 'B', 'Walls'], OFF: ['Pipes'], Order: ['A', 'B', ['House', 'Walls', 'Pipes']] };
    expect(await settingsOf(out)).toEqual({ OCGs: ['A', 'B', 'Walls', 'Pipes'], D: view, Configs: [view] });
  });
});

describe('what a layer can be on', () => {
  it('comments, pictures and drawings, and content that depends on several layers', async () => {
    const doc = await F.layered([['Page', ['A', 'a'], ['B', 'b']]], (layer) => ({ D: { OFF: [layer('B')] } }));
    const ctx = doc.context;
    const page = doc.getPage(0).node;
    const { L1: A, L2: B } = Object.fromEntries(page.Resources()!.lookup(N('Properties'), PDFDict).entries().map(([k, v]) => [k.decodeText(), v])) as Record<string, PDFRef>;
    const words = (text: string, more = {}) => ctx.register(ctx.stream(`BT /Helv 12 Tf 5 5 Td (${text}) Tj ET`, {
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 20], Resources: { Font: page.Resources()!.get(N('Font'))! }, ...more,
    }));
    page.Resources()!.set(N('XObject'), ctx.obj({ X: words('drawing on A', { OC: A! }), Y: words('drawing on B', { OC: B! }) }));
    const both = { Type: 'OCMD', OCGs: [A!, B!] };
    Object.entries({ Any: { ...both, P: 'AnyOn' }, All: { ...both, P: 'AllOn' }, Not: { Type: 'OCMD', VE: ['Not', B!] } })
      .forEach(([name, group]) => page.Resources()!.lookup(N('Properties'), PDFDict).set(N(name), ctx.register(ctx.obj(group))));
    const line = (name: string) => `/OC /${name} BDC BT /Helv 12 Tf 200 200 Td (${name}) Tj ET EMC`;
    page.set(N('Contents'), ctx.obj([page.get(N('Contents'))!, ctx.register(ctx.stream(`/X Do /Y Do ${['Any', 'All', 'Not'].map(line).join(' ')}`))]));
    for (const [text, OC] of [['comment on A', A!], ['comment on B', B!]] as const) {
      page.addAnnot(ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Stamp', F: 4, Rect: [50, 50, 150, 70], OC, AP: { N: words(text) } })));
    }
    const file = await F.save(doc);
    const wanted = ['Page, a, drawing on A, Any, Not, comment on A'];
    expect(await shown(file)).toEqual(wanted);
    expect(await shown(await api.merge([{ name: 'x', bytes: file }]))).toEqual(wanted);
    expect(await shown((await api.splitPdf(file, [[0]], 'x')).bytes)).toEqual(wanted);
  });

  it('boxes of a form that goes into the page', async () => {
    const file = await F.rawForm(({ doc, box, drawing: draw }) => {
      const OC = doc.context.register(doc.context.obj({ Type: 'OCG', Name: S('Office') }));
      doc.catalog.set(N('OCProperties'), doc.context.obj({ OCGs: [OC], D: { OFF: [OC] } }));
      const field = (T: string, y: number, more = {}) => box({ FT: 'Tx', T: S(T), V: S(T), Rect: [20, y, 120, y + 20], AP: { N: draw(T) }, ...more });
      return [field('name', 300), field('office', 200, { OC })];
    });
    expect(await shown((await api.splitPdf(file, [[0]], 'x')).bytes)).toEqual(['name']);
  });

  it('a box on one layer with a drawing on another, which shows only while both are on', async () => {
    const file = async (off: number[]) => F.rawForm(({ doc, box, drawing: draw }) => {
      const layers = ['Box', 'Drawing'].map((name) => doc.context.register(doc.context.obj({ Type: 'OCG', Name: S(name) })));
      doc.catalog.set(N('OCProperties'), doc.context.obj({ OCGs: layers, D: { OFF: off.map((i) => layers[i]!) } }));
      return [box({ FT: 'Tx', T: S('a'), V: S('a'), Rect: [20, 300, 40, 400], OC: layers[0]!, AP: { N: draw('both', 100, 20, [0, 0, 100, 20], { OC: layers[1]!, Matrix: [0, 1, -1, 0, 20, 0] }) } })];
    });
    for (const [off, words] of [[[], 'both'], [[0], ''], [[1], '']] as const) {
      const out = (await api.splitPdf(await file([...off]), [[0]], 'x')).bytes;
      expect(await shown(out)).toEqual([words]);
    }
  });
});

describe('the other settings of the layers', () => {
  // Every kind there is, all about layers A (on page 1), B (on both pages) and C (on page 2).
  const full = async (Intent: unknown = 'View') => F.save(await F.layered(
    [['One', ['A', 'a1'], ['B', 'b1']], ['Two', ['B', 'b2'], ['C', 'c2']]],
    (layer) => {
      const [A, B, C] = ['A', 'B', 'C'].map(layer) as [PDFRef, PDFRef, PDFRef];
      return {
        D: {
          Name: S('Default'), Creator: S('Maker'), Intent: ['View', 'Design'], ListMode: 'VisiblePages', OFF: [C],
          Order: [A, [B], [S('Page two'), C, [S('Deeper'), C]]], RBGroups: [[A, B], [C]], Locked: [B, C],
          AS: [{ Event: 'Print', OCGs: [B, C], Category: ['Print'] }, { Event: 'View', OCGs: [C], Category: ['Zoom'] }],
        },
        Configs: [{ Name: S('Plumbing'), Intent, BaseState: 'OFF', ON: [B, C] }],
      };
    },
  ));
  const first = {
    OCGs: ['A', 'B'],
    D: {
      Name: 'Default', Creator: 'Maker', Intent: ['/View', '/Design'], ListMode: '/VisiblePages',
      Order: ['A', ['B']], RBGroups: [['A', 'B']], Locked: ['B'], AS: [{ Event: '/Print', OCGs: ['B'], Category: ['/Print'] }],
    },
    Configs: [{ Name: 'Plumbing', Intent: '/View', BaseState: '/OFF', ON: ['B'] }],
  };

  it('come along for the layers that do', async () => {
    expect(await settingsOf((await api.splitPdf(await full(), [[0]], 'x')).bytes)).toEqual(first);
  });

  it('join those of another file, and every view knows the layers of both', async () => {
    const files = [{ name: 'f', bytes: await full(), pages: [0] }, { name: 'd', bytes: await drawing() }];
    const Configs = [{ ...first.Configs[0], ON: ['B', 'Walls'], OFF: ['Pipes'] }];
    expect(await settingsOf(await api.merge(files))).toEqual({
      OCGs: ['A', 'B', 'Walls', 'Pipes'],
      D: { ...first.D, ON: ['Walls'], OFF: ['Pipes'], Order: ['A', ['B'], ['House', 'Walls', 'Pipes']] },
      Configs,
    });
    const { AS, Locked, RBGroups } = first.D;
    expect(await settingsOf(await api.merge(files.reverse()))).toEqual({
      OCGs: ['Walls', 'Pipes', 'A', 'B'],
      D: { BaseState: '/OFF', ON: ['Walls', 'A', 'B'], Order: [['House', 'Walls', 'Pipes'], 'A', ['B']], AS, Locked, RBGroups },
      Configs,
    });
  });

  it('keep what Chrome shows, which starts with a view of /Configs, when both files have one', async () => {
    for (const [Intent, OFF] of [['View'], ['All'], [['Design', 'View']], ['Design', ['C']]]) {
      const bytes = await full(Intent); // C, on page 2, is off in the normal view and on in the other
      const { D, Configs } = (await settingsOf(await api.merge([{ name: 'a', bytes, pages: [0] }, { name: 'b', bytes, pages: [1] }])))! as { D: object; Configs: object[] };
      expect(D).toMatchObject({ ON: ['B'], OFF: ['C'] });
      expect(Configs).toMatchObject([OFF ? { ON: ['B', 'B'], OFF } : { ON: ['B', 'B', 'C'] }, { ON: ['B', 'C', 'A', 'B'] }]);
    }
  });
});

describe('files with broken layer settings', () => {
  const broken = async (change: (settings: PDFDict, doc: PDFDocument) => void) => {
    const doc = await PDFDocument.load(await map());
    change(doc.catalog.lookup(N('OCProperties'), PDFDict), doc);
    return F.save(doc);
  };
  const merged = async (file: ArrayBuffer) => shown(await api.merge([{ name: 'a', bytes: file }, { name: 'b', bytes: await drawing() }]));

  it('that readers ignore show everything, as before', async () => {
    const all = ['Map 1, road 1, note 1', 'Map 2, road 2, note 2', 'Map 3, plan 3'];
    for (const file of [await broken((s) => s.delete(N('D'))), await broken((s) => s.delete(N('OCGs')))]) {
      expect(await shown(file)).toEqual(all);
      expect(await merged(file)).toEqual([...all, ...DRAWING]);
      const added = await api.compose([{ id: 'm', bytes: file }, { id: 'd', bytes: await drawing() }], [...take('m', 0, 1, 2), ...take('d', 0)], 'm');
      expect(await shown(added)).toEqual([...all, DRAWING[0]]);
    }
  });

  it('that lead nowhere or go round in circles', async () => {
    const file = await broken((s, doc) => {
      const [loop, nowhere] = [doc.context.nextRef(), doc.context.nextRef()];
      doc.context.assign(loop, doc.context.obj([loop, loop, nowhere]));
      s.lookup(N('D'), PDFDict).set(N('Order'), loop);
      s.lookup(N('D'), PDFDict).set(N('RBGroups'), doc.getPage(0).ref);
      s.lookup(N('OCGs'), PDFArray).push(nowhere);
      doc.getPage(0).node.Resources()!.lookup(N('Properties'), PDFDict).set(N('Lost'), nowhere);
    });
    expect(await merged(file)).toEqual([...MAP, ...DRAWING]);
  });

  it('that say both on and off, where off counts', async () => {
    const file = await broken((s) => s.lookup(N('D'), PDFDict).set(N('ON'), s.get(N('OCGs'))!));
    expect(await shown(file)).toEqual(MAP);
    expect(await merged(file)).toEqual([...MAP, ...DRAWING]);
    expect(await shown(await api.merge([{ name: 'b', bytes: await drawing() }, { name: 'a', bytes: file }]))).toEqual([...DRAWING, ...MAP]);
  });
});
