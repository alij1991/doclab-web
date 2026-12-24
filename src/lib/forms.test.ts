// Stage 3: fill and flatten forms. Reading must find every fillable field with
// where it sits; filling must change exactly what was asked and stay a working
// form; flattening must leave the answers on the page and no fields behind.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString, decodePDFRawStream } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { api } from './pdfOps';
import { readForm } from './pdfForms';
import { pageText } from './textExtract';
import * as F from '../test/pdfFixtures';

const byName = async (bytes: ArrayBuffer | Uint8Array) => new Map((await readForm(bytes)).fields.map((f) => [f.name, f]));

const byNameRaw = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getForm();

async function pdfjsPageText(bytes: Uint8Array, page: number): Promise<string> {
  const pdf = await getDocument({ data: bytes.slice(), useWorkerFetch: false, verbosity: 0 }).promise;
  return pageText((await (await pdf.getPage(page)).getTextContent()).items);
}

/** The size of the letters a text field's answer is drawn with. */
async function drawnSize(bytes: Uint8Array, name: string): Promise<number> {
  const doc = await PDFDocument.load(bytes);
  const widget = doc.getForm().getTextField(name).acroField.getWidgets()[0]!;
  const ap = doc.context.lookup(widget.dict.lookup(PDFName.of('AP'), PDFDict).get(PDFName.of('N'))) as PDFRawStream;
  return parseFloat(/([\d.]+) Tf/.exec(new TextDecoder().decode(decodePDFRawStream(ap).decode()))![1]!);
}

/** What pdf.js (the editor's renderer) shows in each form field. */
async function pdfjsFieldValues(bytes: Uint8Array): Promise<Record<string, unknown>> {
  const pdf = await getDocument({ data: bytes.slice(), useWorkerFetch: false, verbosity: 0 }).promise;
  const out: Record<string, unknown> = {};
  for (let i = 1; i <= pdf.numPages; i++) {
    for (const a of (await (await pdf.getPage(i)).getAnnotations()) as { fieldName?: string; fieldValue?: unknown }[]) {
      if (a.fieldName && !(a.fieldName in out)) out[a.fieldName] = a.fieldValue;
    }
  }
  return out;
}

describe('reading a form', () => {
  it('lists every fillable field with its kind, value, choices and place', async () => {
    const info = await readForm(await F.save(await F.fullForm()));
    expect(info.xfa).toBe('none');
    expect(info.skipped).toBe(1); // the push button
    const f = new Map(info.fields.map((x) => [x.name, x]));
    expect([...f.keys()].sort()).toEqual(['agree', 'applicant.name', 'colours', 'contact', 'country', 'notes', 'reference', 'total']);
    expect(f.get('applicant.name')).toMatchObject({ kind: 'text', label: 'Full name', maxLength: 20, multiline: false, value: '' });
    const w = f.get('applicant.name')!.widgets;
    expect(w.length).toBe(1);
    expect(w[0]!.page).toBe(0);
    [72, 600, 292, 622].forEach((v, i) => expect(Math.abs(w[0]!.rect[i]! - v)).toBeLessThanOrEqual(1)); // pdf-lib pads by half the border
    expect(f.get('notes')).toMatchObject({ kind: 'text', multiline: true });
    expect(f.get('agree')).toMatchObject({ kind: 'checkbox', value: false });
    const radio = f.get('contact')!;
    expect(radio).toMatchObject({ kind: 'radio', value: '', options: ['email', 'phone'] });
    expect(radio.widgets.map((w) => w.option)).toEqual(['email', 'phone']);
    expect(f.get('country')).toMatchObject({ kind: 'dropdown', options: ['Canada', 'France', 'Japan'], value: '', editable: false, multiSelect: false });
    expect(f.get('country')!.widgets[0]!.page).toBe(1);
    expect(f.get('colours')).toMatchObject({ kind: 'list', value: [], multiSelect: true });
    expect(f.get('reference')).toMatchObject({ readOnly: true, value: 'REF-1' });
    expect(f.get('total')!.calculated).toBe(true);
    expect(info.calculations).toBe(true);
  });

  it('gives an empty list for a file without a form', async () => {
    expect(await readForm(await F.save(await F.plain(1)))).toEqual({ fields: [], xfa: 'none', calculations: false, skipped: 0 });
  });

  it('tells XFA-only forms apart from hybrid ones', async () => {
    expect((await readForm(await F.dynamicXfaForm())).xfa).toBe('dynamic');
    const hybrid = await readForm(await F.hybridXfaForm());
    expect(hybrid.xfa).toBe('hybrid');
    expect(hybrid.fields.length).toBe(8);
  });
});

describe('filling a form', () => {
  const values = {
    'applicant.name': 'Ada Lovelace',
    notes: 'Line one\nLine two',
    agree: true,
    contact: 'phone',
    country: 'Japan',
    colours: ['Green', 'Blue'],
    reference: 'CHANGED', // read-only: must be left alone
  };

  it('writes each kind of field and keeps it a working form', async () => {
    const out = await api.fillForm(await F.save(await F.fullForm()), values, false);
    const f = await byName(out);
    expect(f.get('applicant.name')!.value).toBe('Ada Lovelace');
    expect(f.get('notes')!.value).toBe('Line one\nLine two');
    expect(f.get('agree')!.value).toBe(true);
    expect(f.get('contact')!.value).toBe('phone');
    expect(f.get('country')!.value).toBe('Japan');
    expect(f.get('colours')!.value).toEqual(['Green', 'Blue']);
    expect(f.get('reference')!.value).toBe('REF-1');
    // pdf.js, which draws the editor's pages, sees the same values.
    const shown = await pdfjsFieldValues(out);
    expect(shown['applicant.name']).toBe('Ada Lovelace');
    expect(shown.country).toEqual(['Japan']);
  });

  it('clears fields given empty values', async () => {
    const filled = await api.fillForm(await F.save(await F.fullForm()), values, false);
    const out = await api.fillForm(F.ab(filled), { 'applicant.name': '', agree: false, contact: '', colours: [] }, false);
    const f = await byName(out);
    expect(f.get('applicant.name')!.value).toBe('');
    expect(f.get('agree')!.value).toBe(false);
    expect(f.get('contact')!.value).toBe('');
    expect(f.get('colours')!.value).toEqual([]);
  });

  it('gives a list that takes one answer only one, and keeps it that way', async () => {
    const bytes = await F.save(await F.choiceForm());
    expect((await byName(bytes)).get('size')).toMatchObject({ kind: 'list', multiSelect: false });
    const out = await api.fillForm(bytes, { size: ['Small', 'Large'] }, false);
    expect((await byName(out)).get('size')).toMatchObject({ value: ['Small'], multiSelect: false });
    expect((await PDFDocument.load(out)).getForm().getOptionList('size').isMultiselect()).toBe(false);
  });

  it('takes a typed answer in a dropdown that allows one', async () => {
    const bytes = await F.save(await F.choiceForm());
    expect((await byName(bytes)).get('city')).toMatchObject({ kind: 'dropdown', editable: true, options: ['Paris', 'Rome'] });
    const out = await api.fillForm(bytes, { city: 'Lisbon' }, false);
    expect((await byName(out)).get('city')).toMatchObject({ value: 'Lisbon', editable: true, multiSelect: false });
    expect((await pdfjsFieldValues(out)).city).toEqual(['Lisbon']);
  });

  it('keeps "fit to box" fields auto-sized, and multi-line text at most 12 pt', async () => {
    const doc = await F.fullForm();
    for (const name of ['notes', 'applicant.name']) {
      const f = doc.getForm().getTextField(name);
      f.acroField.dict.set(PDFName.of('DA'), PDFString.of('/Helv 0 Tf 0 g')); // as Acrobat writes "Auto"
      for (const w of f.acroField.getWidgets()) w.dict.delete(PDFName.of('DA'));
    }
    const fixture = F.ab(await doc.save({ updateFieldAppearances: false })); // a redraw would fix the sizes
    expect((await byName(fixture)).get('notes')!.fontSize).toBe(0);
    const out = await api.fillForm(fixture, { notes: 'A short note', 'applicant.name': 'Ada' }, false);
    const f = await byName(out);
    expect(f.get('notes')!.fontSize).toBe(0); // still "auto" for the next reader or edit
    expect(f.get('applicant.name')!.fontSize).toBe(0);
    const size = await drawnSize(out, 'notes');
    expect(size).toBeGreaterThan(4);
    expect(size).toBeLessThanOrEqual(12);
  });

  it('keeps to the 12 pt limit when the size is set on the box itself, and puts "auto" back', async () => {
    const auto = '/Helv 0 Tf 0 g';
    // Latin letters are drawn in Helvetica, Japanese ones in a bundled font: two ways through the code.
    for (const [onField, answer] of [[auto, 'A short note'], [auto, '短い答え'], ['/Helv 9 Tf 0 g', 'A short note'], [undefined, 'A short note']] as const) {
      const doc = await F.fullForm();
      const { acroField } = doc.getForm().getTextField('notes');
      if (onField) acroField.dict.set(PDFName.of('DA'), PDFString.of(onField));
      else acroField.dict.delete(PDFName.of('DA'));
      for (const w of acroField.getWidgets()) w.dict.set(PDFName.of('DA'), PDFString.of(auto));
      const fixture = F.ab(await doc.save({ updateFieldAppearances: false }));
      expect((await byName(fixture)).get('notes')!.fontSize).toBe(0);
      const out = await api.fillForm(fixture, { notes: answer }, false);
      expect((await byName(out)).get('notes')).toMatchObject({ value: answer, fontSize: 0 });
      const size = await drawnSize(out, 'notes');
      expect(size, `${onField} ${answer}`).toBeGreaterThan(4);
      expect(size, `${onField} ${answer}`).toBeLessThanOrEqual(12);
    }
  });

  it('draws a pre-filled box that has no drawing yet at a normal size too', async () => {
    for (const da of [PDFString.of('/Helv 0 Tf 0 g'), undefined]) {
      const doc = await F.fullForm();
      const notes = doc.getForm().getTextField('notes');
      notes.setText('Filled in by the sender');
      for (const d of [notes.acroField.dict, ...notes.acroField.getWidgets().map((w) => w.dict)]) {
        d.delete(PDFName.of('AP'));
        if (da) d.set(PDFName.of('DA'), da);
        else d.delete(PDFName.of('DA'));
      }
      const out = await api.fillForm(F.ab(await doc.save({ updateFieldAppearances: false })), { 'applicant.name': 'Ada' }, false);
      const size = await drawnSize(out, 'notes');
      expect(size).toBeGreaterThan(4);
      expect(size).toBeLessThanOrEqual(12);
      expect((await byName(out)).get('notes')).toMatchObject({ value: 'Filled in by the sender', fontSize: 0 });
    }
  });

  it('cuts text to the field\'s length limit', async () => {
    const out = await api.fillForm(await F.save(await F.fullForm()), { 'applicant.name': 'A name far longer than twenty letters' }, false);
    expect((await byName(out)).get('applicant.name')!.value).toBe('A name far longer th');
  });

  it('refuses text no font here can write, with a clear message', async () => {
    await expect(api.fillForm(await F.save(await F.fullForm()), { 'applicant.name': 'مرحبا' }, false)).rejects.toThrow(/can't write/);
  });

  it('writes Cyrillic and Japanese answers in a font that has them', async () => {
    const out = await api.fillForm(await F.save(await F.fullForm()), { 'applicant.name': 'Анна Петрова', notes: '東京都の住所\nВторая строка' }, true);
    const text = await pdfjsPageText(out, 1);
    expect(text).toContain('Анна Петрова');
    expect(text.replace(/\s/g, '')).toContain('東京都の住所'); // broken over two lines in its narrow box
  });

  it('wraps a long Chinese answer inside its box, and keeps it as typed', async () => {
    const long = '这是一个很长的回答，没有任何空格，所以必须在框内换行。'.repeat(4);
    for (const size of [0, 10]) {
      const doc = await PDFDocument.create();
      const field = doc.getForm().createTextField('n');
      field.enableMultiline();
      field.addToPage(doc.addPage([300, 200]), { x: 20, y: 40, width: 200, height: 130 });
      field.setFontSize(size);
      // Saved undrawn: drawing it would write the size it used over an automatic one.
      const bytes = (await doc.save({ updateFieldAppearances: false })).slice().buffer as ArrayBuffer;
      expect((await byName(await api.fillForm(bytes.slice(0), { n: long }, false))).get('n')!.value).toBe(long);
      const flat = await getDocument({ data: await api.fillForm(bytes.slice(0), { n: long }, true), useWorkerFetch: false, verbosity: 0 }).promise;
      const items = ((await (await flat.getPage(1)).getTextContent()).items as { str: string; width: number; transform: number[] }[]).filter((t) => t.str);
      expect(items.map((t) => t.str).join('')).toBe(long);
      for (const t of items) {
        expect(t.transform[4]! + t.width).toBeLessThanOrEqual(220);
        expect(t.transform[5]!).toBeGreaterThan(40);
      }
    }
  }, 30_000);

  it('chooses an option the form spells with separate accents, and draws it composed', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage();
    const list = doc.getForm().createOptionList('l');
    list.addOptions(['Cafe\u0301', 'Tea']);
    list.addToPage(page, { x: 20, y: 50, width: 200, height: 100 });
    const radio = doc.getForm().createRadioGroup('r');
    radio.addOptionToPage('Cafe\u0301', page, { x: 20, y: 300 });
    const bytes = await F.save(doc);
    const kept = await byName(await api.fillForm(bytes.slice(0), { l: ['Cafe\u0301'], r: 'Cafe\u0301' }, false));
    expect(kept.get('l')!.value).toEqual(['Cafe\u0301']);
    expect(kept.get('r')!.value).toBe('Cafe\u0301');
    expect(await pdfjsPageText(await api.fillForm(bytes.slice(0), { l: ['Cafe\u0301'] }, true), 1)).toContain('Café');
  });

  it('saves a chosen option although no font has another one in the list', async () => {
    const doc = await PDFDocument.create();
    const list = doc.getForm().createOptionList('lang');
    list.acroField.setOptions(['English', 'Русский', 'العربية'].map((o) => ({ value: PDFHexString.fromText(o) })));
    doc.addPage();
    const bytes = await F.save(doc);
    for (const pick of ['English', 'Русский']) {
      expect((await byNameRaw(await api.fillForm(bytes.slice(0), { lang: [pick] }, false))).getOptionList('lang').getSelected()).toEqual([pick]);
    }
    await expect(api.fillForm(bytes.slice(0), { lang: ['العربية'] }, false)).rejects.toThrow(/can't write/);
  });

  it('flattens: the answers stay on the page and the fields are gone', async () => {
    const out = await api.fillForm(await F.save(await F.fullForm()), values, true);
    expect((await readForm(out)).fields).toEqual([]);
    const doc = await PDFDocument.load(out);
    expect(doc.getForm().getFields().length).toBe(0);
    expect(await pdfjsPageText(out, 1)).toContain('Ada Lovelace');
    expect(await pdfjsPageText(out, 2)).toContain('Japan');
  });

  it('drops a hybrid form\'s XFA copy so readers show the typed values', async () => {
    const out = await api.fillForm(await F.hybridXfaForm(), { 'applicant.name': 'Grace Hopper' }, false);
    const info = await readForm(out);
    expect(info.xfa).toBe('none');
    expect(info.fields.find((f) => f.name === 'applicant.name')!.value).toBe('Grace Hopper');
  });

  const qaFields = F.desktopQa('qa-form-fields.pdf');
  it.skipIf(!existsSync(qaFields))('fills two fields that have no name separately, by id', async () => {
    const bytes = F.ab(new Uint8Array(readFileSync(qaFields)));
    const unnamed = (await readForm(bytes)).fields.filter((f) => f.kind === 'text' && !f.name);
    expect(unnamed.length).toBe(2);
    expect(unnamed[0]!.id).not.toBe(unnamed[1]!.id);
    expect(unnamed[0]!.label).toBe(''); // the form panel says it has no name
    const out = await api.fillForm(bytes, { [unnamed[0]!.id]: 'Left', [unnamed[1]!.id]: 'Right' }, false);
    const after = (await readForm(out)).fields.filter((f) => f.kind === 'text' && !f.name).map((f) => f.value);
    expect(after.sort()).toEqual(['Left', 'Right']);
  });

  const qa = F.desktopQa('qa-form.pdf');
  it.skipIf(!existsSync(qa))('fills and flattens the desktop app\'s QA form', async () => {
    const bytes = F.ab(new Uint8Array(readFileSync(qa)));
    const info = await readForm(bytes);
    expect(info.fields.length).toBeGreaterThan(0);
    const text = info.fields.find((f) => f.kind === 'text' && !f.readOnly);
    const values = text ? { [text.name]: 'Filled by DocLab' } : {};
    const flat = await api.fillForm(bytes, values, true);
    expect((await readForm(flat)).fields).toEqual([]);
    if (text) expect(await pdfjsPageText(flat, text.widgets[0]!.page + 1)).toContain('Filled by DocLab');
  });
});
