// Forms as other programs write them: answers without a drawing, hidden and
// secret boxes, tick boxes that share a name. An answer must leave every tool
// as it went in, and nothing may show that didn't show before.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFStream, PDFString, decodePDFRawStream, type PDFRef } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { api } from './pdfOps';
import { readForm, type FieldValue } from './pdfForms';
import { rawForm, type RawForm } from '../test/pdfFixtures';

const N = PDFName.of;
const S = PDFString.of;
const U = PDFHexString.fromText;
const text = (name: string, value: string | null, more: Record<string, unknown> = {}) => ({ FT: 'Tx', T: S(name), ...(value === null ? {} : { V: U(value) }), Rect: [20, 300, 220, 324], ...more });

/** The words on a page itself, with where they are. */
async function words(bytes: Uint8Array | ArrayBuffer, page = 1): Promise<{ str: string; x: number; y: number; right: number }[]> {
  const pdf = await getDocument({ data: new Uint8Array(bytes.slice(0)), useWorkerFetch: false, verbosity: 0 }).promise;
  const { items } = await (await pdf.getPage(page)).getTextContent();
  return (items as { str: string; width: number; transform: number[] }[]).filter((t) => t.str?.trim())
    .map((t) => ({ str: t.str, x: Math.round(t.transform[4]!), y: Math.round(t.transform[5]!), right: t.transform[4]! + t.width }));
}
const line = async (bytes: Uint8Array | ArrayBuffer, page = 1) => (await words(bytes, page)).map((w) => w.str).join(' ');

/** One field as stored: its value, the state of its boxes, and what they draw. */
async function field(bytes: Uint8Array | ArrayBuffer, name: string) {
  const doc = await PDFDocument.load(bytes);
  const f = doc.getForm().getField(name);
  const boxes = f.acroField.getWidgets().map((w) => {
    const n = (w.dict.lookup(N('AP')) as PDFDict | undefined)?.lookup(N('N'));
    const code = n instanceof PDFRawStream ? new TextDecoder('latin1').decode(decodePDFRawStream(n).decode()) : '';
    return {
      state: String(w.dict.get(N('AS')) ?? ''),
      states: n instanceof PDFDict ? n.keys().map(String) : [],
      code,
      drawn: [...code.matchAll(/<([0-9A-F]*)> Tj/g)].map((m) => m[1]!.replace(/../g, (h) => String.fromCharCode(parseInt(h, 16)))),
    };
  });
  const v = f.acroField.dict.get(N('V'));
  const plain = (o: unknown): unknown => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : o instanceof PDFArray ? o.asArray().map(plain) : o === undefined ? undefined : String(o));
  return { value: plain(v), dict: f.acroField.dict, boxes };
}

/** Whether a file still holds a word anywhere, shown or not. */
async function holds(bytes: Uint8Array | ArrayBuffer, word: string): Promise<boolean> {
  const hex = [...word].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').toUpperCase();
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return doc.context.enumerateIndirectObjects().some(([, o]) => {
    if (o instanceof PDFRawStream) {
      const s = new TextDecoder('latin1').decode(decodePDFRawStream(o).decode());
      return s.includes(word) || s.toUpperCase().includes(hex);
    }
    return o instanceof PDFDict && !(o instanceof PDFStream) && o.values().some((v) => (v instanceof PDFString || v instanceof PDFHexString) && v.decodeText().includes(word));
  });
}

const fill = (bytes: ArrayBuffer, values: Record<string, FieldValue>, flatten = false) => api.fillForm(bytes.slice(0), values, flatten);
const only = async (bytes: Uint8Array | ArrayBuffer) => (await readForm(bytes)).fields[0]!;

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); }); // what couldn't be drawn, and pdf-lib about XFA

/** Yes and No as two tick boxes with one name, Acrobat's way to make an either-or. */
const yesNo = () => rawForm(({ group, box, drawing }) => [group({ FT: 'Btn', T: S('married'), V: 'Off' }, (Parent) =>
  ['Yes', 'No'].map((on, i) => box({ Rect: [20 + 100 * i, 300, 40 + 100 * i, 320], Parent, AS: 'Off', AP: { N: { [on]: drawing(`mark ${on}`, 20, 20) } } })))]);

describe('tick boxes and radio buttons', () => {
  it('tells Yes from No when two tick boxes share a name', async () => {
    const f = await only(await yesNo());
    expect(f).toMatchObject({ kind: 'checkbox', value: '', options: ['Yes', 'No'] });
    expect(f.widgets.map((w) => w.option)).toEqual(['Yes', 'No']);
    const no = await fill(await yesNo(), { married: 'No' });
    expect((await field(no, 'married')).value).toBe('/No');
    expect((await field(no, 'married')).boxes.map((b) => b.state)).toEqual(['/Off', '/No']);
    expect((await only(no)).value).toBe('No');
    expect(await line(await fill(await yesNo(), { married: 'No' }, true))).toBe('mark No');
    const none = await fill(no.slice().buffer, { married: '' });
    expect((await field(none, 'married')).boxes.map((b) => b.state)).toEqual(['/Off', '/Off']);
    await expect(fill(await yesNo(), { married: 'Perhaps' })).rejects.toThrow(/Perhaps/);
  });

  it('tells apart radio buttons that carry the same word', async () => {
    const bytes = await rawForm(({ group, box, drawing }) => [group({ FT: 'Btn', Ff: 1 << 15, T: S('size'), Opt: [U('Small'), U('Größe L'), U('Small')] }, (Parent) =>
      ['0', '1', '2'].map((on, i) => box({ Rect: [20 + 50 * i, 300, 40 + 50 * i, 320], Parent, AS: 'Off', AP: { N: { [on]: drawing('o', 20, 20), Off: drawing('', 20, 20) } } })))]);
    expect((await only(bytes)).widgets.map((w) => w.option)).toEqual(['Small (1)', 'Größe L', 'Small (2)']);
    expect((await field(await fill(bytes, { size: 'Small (1)' }), 'size')).boxes.map((b) => b.state)).toEqual(['/0', '/Off', '/Off']);
    expect((await field(await fill(bytes, { size: 'Größe L' }), 'size')).value).toBe('/1');
  });

  it('reads, ticks and shows a tick box that has no drawing at all', async () => {
    const bytes = await rawForm(({ box }) => [
      box({ FT: 'Btn', T: S('on'), Rect: [20, 300, 40, 320], V: 'Ja', AS: 'Ja', MK: { BC: [0] } }),
      box({ FT: 'Btn', T: S('off'), Rect: [60, 300, 80, 320], MK: { BC: [0] } }),
    ], { NeedAppearances: PDFBool.True });
    expect((await readForm(bytes)).fields.map((f) => f.value)).toEqual([true, false]);
    const out = await fill(bytes, { off: true });
    expect((await readForm(out)).fields.map((f) => f.value)).toEqual([true, true]);
    for (const [name, state] of [['on', '/Ja'], ['off', '/Yes']] as const) {
      const [b] = (await field(out, name)).boxes;
      expect(b!.state).toBe(state);
      expect(b!.states).toContain(state); // a drawing for the state it is in
    }
  });

  it('leaves the drawings of boxes nobody touched alone', async () => {
    const bytes = await rawForm(({ box, drawing }) => [
      box({ FT: 'Btn', T: S('tick'), Rect: [20, 200, 40, 220], AS: 'Off', AP: { N: { Yes: drawing('own mark', 20, 20) } } }), // as Acrobat writes it: a drawing for "ticked" only
      box(text('kept', 'Kept', { Rect: [20, 100, 220, 124], AP: { N: drawing('own words', 200, 24) } })),
      box(text('name', 'Ann', { AP: { N: drawing('Ann', 200, 24) } })),
    ]);
    const out = await fill(bytes, { name: 'Bea' });
    expect((await field(out, 'tick')).boxes[0]!.states).toEqual(['/Yes']);
    expect((await field(out, 'kept')).boxes[0]!.code).toContain('(own words) Tj');
    expect((await field(out, 'name')).boxes[0]!.drawn).toEqual(['Bea']);
    expect(await holds(out, 'own mark')).toBe(true);
  });
});

describe('boxes that share', () => {
  it('writes an answer into its own box only', async () => {
    // Two empty fields, one entry for the drawing of both.
    const bytes = await rawForm(({ doc, box, drawing }) => {
      const AP = doc.context.register(doc.context.obj({ N: drawing('', 200, 24) }));
      return [box(text('one', null, { AP })), box(text('two', null, { Rect: [20, 200, 220, 224], AP }))];
    });
    expect(await words(await fill(bytes, { one: 'Ann' }, true))).toMatchObject([{ str: 'Ann', y: expect.toSatisfy((y: number) => y > 300) }]);
  });

  it('draws only the box without a drawing when the other has one', async () => {
    const bytes = await rawForm(({ group, box, drawing }) => [group({ FT: 'Tx', T: S('name'), V: U('Ann') }, (Parent) => [
      box({ Parent, Rect: [20, 300, 220, 324], AP: { N: drawing('Ann, as drawn', 200, 24) } }),
      box({ Parent, Rect: [20, 200, 220, 224] }),
    ])]);
    expect(await line(await fill(bytes, {}, true))).toBe('Ann, as drawn Ann');
  });
});

describe('forms with broken entries', () => {
  it('still reads, fills, joins and splits them', async () => {
    const bytes = await rawForm(({ doc, group, box }) => {
      const loop = doc.context.nextRef();
      doc.context.assign(loop, doc.context.obj({ T: S('loop'), Kids: [loop] }));
      return [
        doc.context.register(doc.context.obj({ T: S('no type') })),
        loop,
        doc.context.nextRef(), // an object the file doesn't have
        group({ FT: 'Tx', T: S('name') }, (Parent) => [box({ Parent, Rect: [20, 300, 220, 324] }), doc.context.nextRef()]), // its second box went with a page
        group({ T: S('part') }, (Parent) => [box({ ...text('deep', 'Deep'), Parent, Rect: [20, 200, 220, 224] })]),
      ];
    });
    expect((await readForm(bytes)).fields.map((f) => [f.name, f.value])).toEqual([['name', ''], ['part.deep', 'Deep']]);
    const out = await fill(bytes, { name: 'Ann' });
    expect((await readForm(out)).fields.map((f) => [f.name, f.value])).toEqual([['name', 'Ann'], ['part.deep', 'Deep']]);
    expect(await line(await fill(bytes, { name: 'Ann' }, true))).toBe('Ann Deep');
    expect(await line((await api.splitPdf(bytes.slice(0), [[0]], 'x')).bytes)).toBe('Deep');
    expect((await PDFDocument.load(await api.merge([{ name: 'a', bytes: bytes.slice(0) }, { name: 'b', bytes: bytes.slice(0) }]))).getPageCount()).toBe(4);
  });
});

describe('dropdowns and lists', () => {
  const countries = [[S('DE'), U('Germany')], [S('FR'), U('France')], [S('AT'), U('Österreich')]];
  const dropdown = (V: string) => rawForm(({ box, drawing }) => [box({ FT: 'Ch', Ff: 1 << 17, T: S('country'), Rect: [20, 300, 180, 320], Opt: countries, V: U(V), AP: { N: drawing('France', 160) } })]);

  it('stores the code behind a choice and shows its words', async () => {
    expect(await only(await dropdown('FR'))).toMatchObject({ kind: 'dropdown', value: 'FR', options: ['DE', 'FR', 'AT'], labels: ['Germany', 'France', 'Österreich'] });
    for (const answer of ['AT', 'Österreich']) {
      const f = await field(await fill(await dropdown('FR'), { country: answer }), 'country');
      expect(f.value).toBe('AT');
      expect(f.boxes[0]!.drawn).toEqual(['Österreich']);
    }
    expect((await only(await dropdown('Germany'))).value).toBe('DE'); // stored by a program that writes the words
    expect((await field(await fill(await dropdown('FR'), { country: '' }), 'country')).value).toBeUndefined();
  });

  it('gives no labels when the form stores what it shows', async () => {
    const f = await only(await rawForm(({ box }) => [box({ FT: 'Ch', Ff: 1 << 17, T: S('c'), Rect: [20, 300, 180, 320], Opt: [S('A'), S('B')] })]));
    expect(f.options).toEqual(['A', 'B']);
    expect(f).not.toHaveProperty('labels');
  });

  it('shows the chosen rows of a long list, and marks only those', async () => {
    // Two rows with the same words, 25 and 31; the one with code 31 is chosen, together with row 30.
    const Opt = Array.from({ length: 40 }, (_, i) => [S(`c${i}`), S(i === 25 || i === 31 ? 'Twin' : `Row ${i} of a list that is wider than its box`)]);
    const list = (more: Record<string, unknown>) => rawForm(({ box }) => [box({ FT: 'Ch', T: S('rows'), Rect: [20, 240, 120, 300], Opt, ...more })]);
    const bytes = await list({ DA: S('/Helv 10 Tf 0 0 1 rg'), Ff: 1 << 21 });
    const out = await fill(bytes, { rows: ['c31', 'c30'] });
    const f = await field(out, 'rows');
    expect(f.value).toEqual(['c31', 'c30']);
    expect(String(f.dict.get(N('I')))).toBe('[ 30 31 ]');
    expect(f.boxes[0]!.drawn.at(-1)).toBe('Twin');
    expect(f.boxes[0]!.drawn.at(-2)).toMatch(/^Row 30 /);
    expect(f.boxes[0]!.drawn.join()).not.toContain('Row 0 ');
    expect(f.boxes[0]!.code.match(/0\.6 0\.756\S* 0\.854\S* rg/g)?.length).toBe(2); // two rows marked
    expect(f.boxes[0]!.code).toMatch(/0 0 1 rg/); // in the form's ink
    // Without a size of its own, a long list is drawn at one people can read.
    const auto = (await field(await fill(await list({}), { rows: ['c30'] }), 'rows')).boxes[0]!;
    expect(parseFloat(/([\d.]+) Tf/.exec(auto.code)![1]!)).toBe(8);
    expect(auto.drawn.join()).toContain('Row 30 ');
  });

  it('draws a list although no font has all its rows', async () => {
    const bytes = await rawForm(({ box }) => [box({ FT: 'Ch', T: S('l'), Rect: [20, 200, 200, 300], Opt: [S('English'), U('العربية')] })]);
    expect((await field(await fill(bytes, { l: ['English'] }), 'l')).boxes[0]!.drawn).toEqual(['English', '???????']);
    await expect(fill(bytes, { l: ['العربية'] })).rejects.toThrow(/can't write/);
  });
});

describe('text boxes', () => {
  it('opens and fills a form with an empty box meant for rich text', async () => {
    for (const drawn of [true, false]) {
      const bytes = await rawForm(({ box, drawing }) => [
        box(text('rich', null, { Ff: 1 << 25, ...(drawn ? { AP: { N: drawing('', 200, 24) } } : {}) })),
        box(text('name', 'Ann', { Rect: [20, 200, 220, 224] })),
      ]);
      expect((await readForm(bytes)).fields.map((f) => f.value)).toEqual(['', 'Ann']);
      const out = await fill(bytes, { name: 'Bea' });
      expect((await field(out, 'rich')).dict.get(N('Ff'))?.toString()).toBe(String(1 << 25)); // still meant for rich text
      expect((await only(await fill(bytes, { rich: 'Words' }))).value).toBe('Words');
      expect(await line(await fill(bytes, { name: 'Bea' }, true))).toBe('Bea');
    }
  });

  it('never writes out what a password box holds', async () => {
    const bytes = await rawForm(({ box }) => [box(text('pin', null, { Ff: 1 << 13 }))]);
    expect(await only(bytes)).toMatchObject({ password: true });
    const out = await fill(bytes, { pin: 'SECRET' });
    expect((await field(out, 'pin')).boxes[0]!.drawn).toEqual(['******']);
    expect((await only(out)).value).toBe('SECRET'); // whoever gets the form can still use it
    const flat = await fill(bytes, { pin: 'SECRET' }, true);
    expect(await line(flat)).toBe('******');
    expect(await holds(flat, 'SECRET')).toBe(false);
  });

  it('leaves a barcode as the form drew it', async () => {
    const bars = '10 10 3 40 re f 16 10 6 40 re f'; // no letters, which must not pass for an empty box
    const bytes = await rawForm(({ doc, box }) => [
      box(text('name', 'Ann')),
      box(text('code', 'Ann 1980', { Rect: [20, 200, 220, 260], PMD: { Type: 'PaperMetaData', Symbology: 'PDF417' }, AP: { N: doc.context.register(doc.context.stream(bars, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 200, 60] })) } })),
    ], { NeedAppearances: PDFBool.True });
    expect((await readForm(bytes)).fields.map((f) => [f.name, f.readOnly, f.calculated])).toEqual([['name', false, false], ['code', true, true]]);
    expect(await field(await fill(bytes, { name: 'Bob', code: 'Bob 1980' }), 'code')).toMatchObject({ value: 'Ann 1980', boxes: [{ code: bars }] });
    for (const part of [await fill(bytes, {}, true), (await api.splitPdf(bytes.slice(0), [[0]], 'x')).bytes]) {
      expect(await line(part)).toBe('Ann');
      expect(await holds(part, bars)).toBe(true);
    }
    expect(api.lostAnswers()).toBe('');
    // Without a drawing there is nothing to keep, and that is said.
    const undrawn = await rawForm(({ box }) => [box(text('code', 'Ann 1980', { PMD: { Type: 'PaperMetaData' } }))]);
    await expect(fill(undrawn, {}, true)).rejects.toThrow(/couldn't be drawn/);
    expect(await line((await api.splitPdf(undrawn.slice(0), [[0]], 'x')).bytes)).toBe('');
    expect(api.lostAnswers()).toMatch(/^One form answer/);
  });

  it('takes an old answer out of the file for good', async () => {
    const bytes = await rawForm(({ box, drawing }) => [
      box(text('salary', 'OLDANSWER', { RV: S('<body><p>OLDANSWER</p></body>'), AP: { N: drawing('OLDANSWER', 200, 24) } })),
      box(text('name', 'Ann', { Rect: [20, 200, 220, 224], AP: { N: drawing('Ann', 200, 24) } })),
    ]);
    expect(await holds(bytes, 'OLDANSWER')).toBe(true);
    for (const [answer, flatten] of [['NEW', false], ['', false], ['NEW', true], ['', true]] as const) {
      expect(await holds(await fill(bytes, { salary: answer }, flatten), 'OLDANSWER'), `${answer} ${flatten}`).toBe(false);
    }
  });

  it('breaks an address longer than its box over several lines', async () => {
    const address = `https://example.com/${'a-long-path/'.repeat(12)}end`;
    const bytes = await rawForm(({ box }) => [box(text('notes', null, { Ff: 1 << 12, Rect: [20, 200, 220, 300] }))]);
    const shown = await words(await fill(bytes, { notes: `See ${address}` }, true));
    expect(shown.map((w) => w.str).join('').replace(/\s/g, '')).toBe(`See${address}`);
    for (const w of shown) expect(w.right).toBeLessThanOrEqual(220);
  });

  it('writes in the size and ink the form sets for all its boxes', async () => {
    const bytes = await rawForm(({ box }) => [box(text('name', null)), box(text('own', null, { Rect: [20, 200, 220, 224], DA: S('/Helv 9 Tf 0 g') }))], { DA: S('/Helv 14 Tf 0 0 1 rg') });
    expect((await readForm(bytes)).fields.map((f) => f.fontSize)).toEqual([14, 9]);
    const out = await fill(bytes, { name: 'Ann', own: 'Bea' });
    expect((await field(out, 'name')).boxes[0]!.code).toMatch(/0 0 1 rg[\s\S]* 14 Tf/);
    expect((await field(out, 'name')).dict.has(N('DA'))).toBe(false); // still left to the form
    expect((await field(out, 'own')).boxes[0]!.code).toMatch(/0 g[\s\S]* 9 Tf/);
  });

  it('breaks lines and chooses a size for each box of a field on its own', async () => {
    const answer = 'The same words stand in a wide box and in a narrow one.';
    const bytes = await rawForm(({ group, box }) => [group({ FT: 'Tx', Ff: 1 << 12, T: S('both') }, (Parent) => [
      box({ Parent, Rect: [20, 200, 380, 260] }),
      box({ Parent, Rect: [20, 100, 80, 190] }),
    ])]);
    const [wide, narrow] = (await field(await fill(bytes, { both: answer }), 'both')).boxes;
    expect(wide!.drawn).toEqual([answer]);
    expect(narrow!.drawn.length).toBeGreaterThan(3);
    expect(narrow!.drawn.join(' ')).toBe(answer);
  });
});

describe('flattening', () => {
  const several = () => rawForm(({ box, drawing }) => ['SEEN', 'HIDDEN', 'NOWHERE', 'PAPER'].map((name, i) =>
    // Hidden; not on screen and not on paper; and on paper only.
    box(text(name, name, { F: [4, 2, 32, 36][i], Rect: [20, 300 - 40 * i, 220, 324 - 40 * i], AP: { N: drawing(name, 200, 24) } }))));

  it('leaves out boxes that nobody gets to see', async () => {
    const parts: [string, Uint8Array][] = [
      ['fill and flatten', await fill(await several(), {}, true)],
      ['split', (await api.splitPdf(await several(), [[0]], 'x')).bytes],
      ['merge', await api.merge([{ name: 'a', bytes: await several(), pages: [0] }])],
      ['delete a page', await api.compose([{ id: 's', bytes: await several() }], [{ sourceId: 's', index: 0, rotate: 0 }], 's')],
    ];
    for (const [what, bytes] of parts) {
      expect(await line(bytes), what).toBe('SEEN PAPER');
      expect(await holds(bytes, 'HIDDEN'), what).toBe(false);
      expect(await holds(bytes, 'NOWHERE'), what).toBe(false);
    }
  });

  it('puts every drawing where its box is, whatever its own measures', async () => {
    const bytes = await rawForm(({ box, drawing }) => [
      box(text('a', 'a', { Rect: [200, 300, 300, 320], AP: { N: drawing('page', 100, 20, [200, 300, 300, 320]) } })), // drawn in the page's coordinates
      box(text('b', 'b', { Rect: [20, 200, 220, 240], AP: { N: drawing('double', 100, 20) } })), // half as large as its box
      box(text('c', 'c', { Rect: [300, 100, 320, 200], AP: { N: drawing('turned', 100, 20, [0, 0, 100, 20], { Matrix: [0, 1, -1, 0, 20, 0] }) } })), // turned to stand upright
    ]);
    const shown = await words(await fill(bytes, {}, true));
    expect(shown.map(({ str, x, y }) => ({ str, x, y }))).toEqual([{ str: 'page', x: 202, y: 305 }, { str: 'double', x: 24, y: 210 }, { str: 'turned', x: 315, y: 102 }]);
  });

  it('shows what is drawn in an empty frame, as readers do', async () => {
    const bytes = await rawForm(({ box, drawing }) => [box(text('a', 'a', { AP: { N: drawing('frameless', 0, 0) } }))]);
    expect(await words(await fill(bytes, {}, true))).toMatchObject([{ str: 'frameless', x: 22, y: 305 }]);
  });

  it('keeps a box on its layer, which may be switched off', async () => {
    const bytes = await rawForm(({ doc, box, drawing }) => {
      const OC = doc.context.register(doc.context.obj({ Type: 'OCG', Name: S('For the office') }));
      doc.catalog.set(N('OCProperties'), doc.context.obj({ OCGs: [OC], D: { OFF: [OC] } }));
      const N1 = drawing('shared', 200, 24);
      return [box(text('a', 'a', { OC, AP: { N: N1 } })), box(text('b', 'b', { Rect: [20, 200, 220, 224], AP: { N: N1 } }))];
    });
    const doc = await PDFDocument.load(await fill(bytes, {}, true));
    const drawings = doc.getPage(0).node.Resources()!.lookup(N('XObject'), PDFDict);
    const layers = drawings.keys().map((k) => drawings.lookup(k, PDFStream).dict.lookupMaybe(N('OC'), PDFDict));
    expect(layers.map((l) => l && String(l.get(N('Name'))))).toEqual(['(For the office)', undefined]);
  });

  it('refuses when an answer would be lost', async () => {
    const bytes = await rawForm(({ box }) => [box(text('name', 'مرحبا'))], { NeedAppearances: PDFBool.True });
    await expect(fill(bytes, {}, true)).rejects.toThrow(/can't write/);
    expect((await only(await fill(bytes, {}))).value).toBe('مرحبا'); // the form stays, and so does the answer
  });
});

describe('pages taken out of a form whose answers have no drawing', () => {
  /** As a script leaves a form it filled in: values, and NeedAppearances for the reader to draw them. */
  const undrawn = (name: string) => rawForm(({ box }: RawForm): PDFRef[] => [
    box(text('name', name)),
    box({ FT: 'Ch', Ff: 1 << 17, T: S('country'), Rect: [20, 200, 180, 220], Opt: [[S('DE'), S('Germany')]], V: S('DE') }),
    box(text('second', 'On page two'), 1),
  ], { NeedAppearances: PDFBool.True });

  it('keeps the answers', async () => {
    for (const name of ['Ann Smith', 'Анна Смирнова']) {
      const bytes = await undrawn(name);
      const page = { sourceId: 's', index: 0, rotate: 0 };
      expect(await line((await api.splitPdf(bytes.slice(0), [[0]], 'x')).bytes)).toBe(`${name} Germany`);
      expect(await line(await api.merge([{ name: 'a', bytes: bytes.slice(0), pages: [0] }]))).toBe(`${name} Germany`);
      expect(await line(await api.compose([{ id: 's', bytes: bytes.slice(0) }], [page], 's'))).toBe(`${name} Germany`);
      expect(api.lostAnswers()).toBe('');
      // Whole files keep their boxes, now with a drawing each; so do pages inserted into another file.
      const other = await rawForm(() => []);
      for (const out of [
        await api.merge([{ name: 'a', bytes: bytes.slice(0) }, { name: 'b', bytes: bytes.slice(0) }]),
        await api.compose([{ id: 'o', bytes: other }, { id: 's', bytes: bytes.slice(0) }], [page, { sourceId: 'o', index: 0, rotate: 0 }, { sourceId: 'o', index: 1, rotate: 0 }], 'o'),
      ]) {
        const pdf = await getDocument({ data: out, useWorkerFetch: false, verbosity: 0 }).promise;
        const boxes = (await (await pdf.getPage(1)).getAnnotations()) as { fieldName: string; hasAppearance: boolean }[];
        expect(boxes.map((b) => [b.fieldName, b.hasAppearance])).toEqual([['name', true], ['country', true]]);
      }
    }
  });

  it('keeps them when a script left the old drawing in place', async () => {
    const left = (old: string, form = {}) => rawForm(({ box, drawing }) => [box(text('name', 'Ann', { AP: { N: drawing(old, 200, 24) } }))], form);
    const parts = async (bytes: ArrayBuffer) => [await line(await fill(bytes, {}, true)), await line((await api.splitPdf(bytes.slice(0), [[0]], 'x')).bytes)];
    expect(await parts(await left(''))).toEqual(['Ann', 'Ann']);
    expect(await parts(await left('An older answer', { NeedAppearances: PDFBool.True }))).toEqual(['Ann', 'Ann']); // the form asks readers to draw anew
    expect(await parts(await left('Ann, in bold'))).toEqual(['Ann, in bold', 'Ann, in bold']); // what readers show
  });

  it('keeps a drawing that cannot be made anew', async () => {
    const bytes = await rawForm(({ box, drawing }) => [box(text('name', 'مرحبا', { AP: { N: drawing('as drawn', 200, 24) } }))], { NeedAppearances: PDFBool.True });
    expect(await line(await fill(bytes, {}, true))).toBe('as drawn');
    expect(await line((await api.splitPdf(bytes.slice(0), [[0]], 'x')).bytes)).toBe('as drawn');
    expect(api.lostAnswers()).toBe('');
  });

  it('keeps an answer drawn as the outlines of its letters, and does not call it lost', async () => {
    const outlined = (code: string) => rawForm(({ doc, box }) => [box(text('name', 'مرحبا', { AP: { N: doc.context.register(doc.context.stream(code, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 200, 24] })) } }))]);
    const letters = '0 g 5 5 m 6 9 8 9 9 5 c h f';
    for (const out of [await fill(await outlined(letters), {}, true), (await api.splitPdf(await outlined(letters), [[0]], 'x')).bytes]) expect(await holds(out, letters)).toBe(true);
    expect(api.lostAnswers()).toBe('');
    await expect(fill(await outlined('1 g 0 0 m 0 24 l 2 22 l 2 2 l f'), {}, true)).rejects.toThrow(/can't write/); // only the edge of an empty box
  });

  it('keeps answers in boxes the form does not list, or says they are lost', async () => {
    const stray = (value: string) => rawForm(({ box, group }) => {
      box(text('own', value));
      group({ FT: 'Tx', T: S('two'), V: U(value) }, (Parent) => [box({ Parent, Rect: [20, 200, 220, 224] })]);
      return [];
    });
    const noForm = async (value: string) => {
      const doc = await PDFDocument.load(await stray(value));
      doc.catalog.delete(N('AcroForm'));
      return (await doc.save({ updateFieldAppearances: false })).slice().buffer;
    };
    for (const make of [stray, noForm]) {
      expect(await line((await api.splitPdf(await make('Ann'), [[0]], 'x')).bytes)).toBe('Ann Ann');
      expect(api.lostAnswers()).toBe('');
      await api.splitPdf(await make('مرحبا'), [[0]], 'x');
      expect(api.lostAnswers()).toMatch(/^2 form answers/);
    }
    expect(await line(await fill(await stray('Ann'), {}, true))).toBe('Ann Ann');
    expect((await readForm(await fill(await stray('Ann'), {}))).fields).toEqual([]); // a form that stays gets no new fields
  });

  it('says so when an answer could not be kept, and only then', async () => {
    const bytes = await undrawn('مرحبا');
    await api.splitPdf(bytes.slice(0), [[1]], 'x'); // the other page
    expect(api.lostAnswers()).toBe('');
    await api.splitPdf(bytes.slice(0), [[0]], 'x');
    expect(api.lostAnswers()).toMatch(/^One form answer/);
    expect(api.lostAnswers()).toBe(''); // said once
    await api.merge([{ name: 'a', bytes: bytes.slice(0) }, { name: 'b', bytes: bytes.slice(0) }]);
    expect(api.lostAnswers()).toMatch(/^2 form answers/);
  });
});
