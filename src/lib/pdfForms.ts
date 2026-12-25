// Fillable PDF forms (AcroForm): read the fields for the editor's Fill form
// tool, write what the visitor typed, and optionally flatten the form into
// the page. Runs in the worker with pdf-lib.
//
// Limits, all surfaced in the UI:
// - XFA-only forms (Adobe LiveCycle "dynamic" forms) have no normal fields and
//   are turned away. Hybrid forms keep their normal fields; pdf-lib drops the
//   XFA copy on save, so every reader then shows what was typed.
// - Form scripts (calculated totals, formatting) are not run.
// - Changed fields get a new appearance drawn with Helvetica, or, for answers
//   Helvetica can't write, a bundled Noto font with their characters
//   (embedFonts.ts); answers no font has are refused with a message.
// How the boxes are drawn, and put into the page, is in formDraw.ts.
import {
  PDFArray,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFOptionList,
  PDFRadioGroup,
  PDFString,
  PDFTextField,
  TextAlignment,
  type PDFField,
} from '@cantoo/pdf-lib';
import { TextFonts } from './embedFonts';
import { loadPdf } from './pdfLoad';
import { OFF, annotPages, answerOf, choicesOf, chosenOf, drawField, drawMissing, fieldsOf, flattenForm, fontSizeOf, isBarcode, isHidden, listStrayBoxes, rectOf, setState, stateOf, storedFor, tickedStates, type ButtonField, type ChoiceField } from './formDraw';

export type FieldKind = 'text' | 'checkbox' | 'radio' | 'dropdown' | 'list';
/** text: string · checkbox: boolean, or string where its boxes stand for different answers · radio and dropdown: string ('' = none) · list: string[] */
export type FieldValue = string | boolean | string[];

export interface FormWidget {
  /** 0-based page index in the document the fields were read from. */
  page: number;
  /** [x1, y1, x2, y2] in PDF user space, x1 < x2 and y1 < y2. */
  rect: [number, number, number, number];
  /** The option this widget selects: radio buttons, and tick boxes that share a name but stand for different answers, such as Yes and No. */
  option?: string;
}

export interface FormField {
  /** Key for filling: the field's object number, unique even when names
   *  repeat or are missing (valid for the file version it was read from). */
  id: string;
  /** Fully qualified name. */
  name: string;
  /** What to call it: the form's tooltip text if it has one, else its own name. Empty when it has neither. */
  label: string;
  kind: FieldKind;
  value: FieldValue;
  /** The choices of a radio group, a dropdown, a list, or tick boxes that share a name. */
  options?: string[];
  /** What a dropdown or list shows for each option, where that isn't what the form stores (DE for Germany). */
  labels?: string[];
  multiline?: boolean;
  password?: boolean;
  maxLength?: number;
  align?: 'left' | 'center' | 'right';
  /** Font size the form asks for; 0 means "fit the box". */
  fontSize?: number;
  multiSelect?: boolean;
  /** A dropdown that also accepts typed text. */
  editable?: boolean;
  readOnly: boolean;
  required: boolean;
  /** Computed by a form script, which DocLab doesn't run: a total, or a barcode of the other answers. */
  calculated: boolean;
  widgets: FormWidget[];
}

export interface FormInfo {
  fields: FormField[];
  /** 'dynamic': an XFA-only form, which DocLab can't fill. 'hybrid': normal
   *  fields plus an XFA copy, which is dropped when the form is saved. */
  xfa: 'none' | 'hybrid' | 'dynamic';
  /** Some fields are calculated by scripts DocLab doesn't run. */
  calculations: boolean;
  /** Fields with nothing to type into here: signature fields and buttons. */
  skipped: number;
}

const N = (s: string) => PDFName.of(s);

function text(v: unknown): string | undefined {
  return v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : undefined;
}

/** Has a "calculate" trigger (/AA /C), the hook Acrobat uses for totals. */
function hasCalculation(dict: PDFDict): boolean {
  const aa = dict.lookup(N('AA'));
  return aa instanceof PDFDict && aa.has(N('C'));
}

/**
 * The answers the boxes of a radio group or tick box field stand for, box by
 * box: the state each puts the field in, and a name for it, from the form's
 * own words if it has them. Two states with the same word get numbers, so
 * that each can be chosen.
 */
function buttonAnswers(field: ButtonField): { state: PDFName; name: string }[] {
  const words = field.acroField.getExportValues();
  const states = tickedStates(field);
  const names = new Map<PDFName, string>();
  states.forEach((s, i) => { if (!names.has(s)) names.set(s, words?.[i]?.decodeText() || s.decodeText()); });
  const all = [...names.values()];
  const used = new Map<string, number>();
  for (const [state, name] of names) {
    if (all.filter((n) => n === name).length < 2) continue;
    used.set(name, (used.get(name) ?? 0) + 1);
    names.set(state, `${name} (${used.get(name)})`);
  }
  return states.map((state) => ({ state, name: names.get(state)! }));
}

/** A field's answers to choose from, box by box, or undefined for a tick box that is just on or off. */
function answersOf(field: PDFField): { state: PDFName; name: string }[] | undefined {
  if (field instanceof PDFRadioGroup) return buttonAnswers(field);
  if (!(field instanceof PDFCheckBox)) return undefined;
  const answers = buttonAnswers(field);
  return new Set(answers.map((a) => a.state)).size > 1 ? answers : undefined;
}

function kindOf(field: PDFField): FieldKind | null {
  if (field instanceof PDFTextField) return field.isFileSelector() ? null : 'text';
  if (field instanceof PDFCheckBox) return 'checkbox';
  if (field instanceof PDFRadioGroup) return 'radio';
  if (field instanceof PDFDropdown) return 'dropdown';
  if (field instanceof PDFOptionList) return 'list';
  return null; // buttons, signature fields
}

/** Read the fields of a form. A file without one gives an empty list. */
export async function readForm(bytes: ArrayBuffer | Uint8Array): Promise<FormInfo> {
  const doc = await loadPdf(bytes, { preserveXFA: true });
  const acro = doc.catalog.lookup(N('AcroForm'));
  if (!(acro instanceof PDFDict)) return { fields: [], xfa: 'none', calculations: false, skipped: 0 };
  const hasXfa = acro.has(N('XFA'));
  const pageOf = annotPages(doc);
  const co = acro.lookup(N('CO'));
  const calcOrder = new Set(co instanceof PDFArray ? co.asArray().map(String) : []);

  const fields: FormField[] = [];
  let skipped = 0;
  for (const field of fieldsOf(doc)) { // preserveXFA: only reading here
    const kind = kindOf(field);
    if (!kind) { skipped++; continue; }
    const answers = answersOf(field);
    const widgets: FormWidget[] = [];
    field.acroField.getWidgets().forEach((w, i) => {
      const page = pageOf.get(w.dict);
      const rect = rectOf(w.dict);
      if (page === undefined || !rect || isHidden(w.dict)) return;
      widgets.push({ page, rect, ...(answers ? { option: answers[i]!.name } : {}) });
    });
    if (widgets.length === 0) continue; // nothing on any page to type into
    const dict = field.acroField.dict;
    const partial = field.acroField.getPartialName() ?? field.getName();
    const base: Omit<FormField, 'kind' | 'value'> = {
      id: field.ref.toString(),
      name: field.getName(),
      label: (text(dict.lookup(N('TU'))) ?? partial.replace(/\[\d+\]$/, '')).trim() || field.getName(),
      readOnly: field.isReadOnly() || isBarcode(field),
      required: field.isRequired(),
      calculated: hasCalculation(dict) || calcOrder.has(String(field.ref)) || isBarcode(field),
      widgets,
    };
    if (field instanceof PDFTextField) {
      const align = field.getAlignment();
      fields.push({
        ...base, kind: 'text', value: answerOf(field),
        multiline: field.isMultiline(), password: field.isPassword(), maxLength: field.getMaxLength(),
        align: align === TextAlignment.Center ? 'center' : align === TextAlignment.Right ? 'right' : 'left',
        fontSize: fontSizeOf(field),
      });
    } else if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) {
      const state = stateOf(field);
      if (!answers) fields.push({ ...base, kind: 'checkbox', value: state !== OFF });
      else fields.push({ ...base, kind: field instanceof PDFRadioGroup ? 'radio' : 'checkbox', value: answers.find((a) => a.state === state)?.name ?? '', options: [...new Set(answers.map((a) => a.name))] });
    } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
      const multi = field.isMultiselect();
      const chosen = chosenOf(field);
      const choices = choicesOf(field);
      const list = { options: choices.map((c) => c.stored), ...(choices.some((c) => c.shown !== c.stored) ? { labels: choices.map((c) => c.shown) } : {}), multiSelect: multi };
      if (field instanceof PDFOptionList) fields.push({ ...base, kind: 'list', value: chosen, ...list });
      else fields.push({ ...base, kind: 'dropdown', value: multi ? chosen : chosen[0] ?? '', ...list, editable: field.isEditable(), fontSize: fontSizeOf(field) });
    }
  }
  const dynamic = hasXfa && (fields.length === 0 || doc.catalog.lookup(N('NeedsRendering'))?.toString() === 'true');
  return {
    fields,
    xfa: !hasXfa ? 'none' : dynamic ? 'dynamic' : 'hybrid',
    calculations: fields.some((f) => f.calculated),
    skipped,
  };
}

const asList = (v: FieldValue): string[] => (Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : []);

/** Store the choices made, given as the form stores them or shows them. A typed answer is stored as typed. */
function choose(field: ChoiceField, answers: string[]): void {
  const dict = field.acroField.dict;
  const options = field.acroField.getOptions();
  const choices = choicesOf(field);
  // One answer unless the field takes several.
  const picked = (field.isMultiselect() ? answers : answers.slice(0, 1)).map((a) => {
    const stored = storedFor(choices, a);
    const at = choices.findIndex((c) => c.stored === stored);
    // The form's own options are stored exactly as it spells them; anything typed instead is composed.
    return { at, value: options[at]?.value ?? PDFHexString.fromText(a.normalize('NFC')) };
  });
  if (picked.length === 0) dict.delete(N('V'));
  else dict.set(N('V'), picked.length === 1 ? picked[0]!.value : dict.context.obj(picked.map((p) => p.value)));
  if (picked.length > 1 && picked.every((p) => p.at >= 0)) dict.set(N('I'), dict.context.obj(picked.map((p) => p.at).sort((x, y) => x - y)));
  else dict.delete(N('I'));
}

/**
 * Write values, keyed by field id (or name), into the form of `doc` (opened WITHOUT preserveXFA, so a
 * hybrid form's XFA copy is dropped and readers show these values), draw the
 * changed fields, then flatten the form into the pages if asked. Unknown and
 * read-only fields and barcodes are left alone. Answers Helvetica can't write are drawn
 * in a font from `fonts`, and refused when none has their letters. Save the
 * document with updateFieldAppearances: false afterwards.
 */
export async function applyFormValues(doc: PDFDocument, values: Record<string, FieldValue>, flatten: boolean, fonts = new TextFonts(doc)): Promise<void> {
  const all = fieldsOf(doc);
  for (const [key, value] of Object.entries(values)) {
    const field = all.find((f) => f.ref.toString() === key) ?? all.find((f) => f.getName() === key);
    if (!field || field.isReadOnly() || isBarcode(field)) continue;
    if (field instanceof PDFTextField) {
      const t = typeof value === 'string' ? value.normalize('NFC') : '';
      field.setText(t.slice(0, field.getMaxLength() ?? t.length) || undefined);
      field.acroField.dict.delete(N('RV')); // the old answer, as rich text
      await drawField(field, fonts);
    } else if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) {
      const answers = answersOf(field)?.map((a) => [a.name, a.state] as const) ?? [[true, tickedStates(field)[0] ?? OFF] as const];
      const state = value ? answers.find(([name]) => name === value)?.[1] : OFF;
      if (!state) throw new Error(`${field.getName()} has no answer called ${String(value)}`);
      setState(field, state);
    } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
      choose(field, asList(value));
      await drawField(field, fonts);
    }
  }
  if (flatten) listStrayBoxes(doc);
  const [problem] = await drawMissing(doc, fonts);
  if (!flatten) return;
  if (problem) throw problem; // without the form, that answer would be gone
  flattenForm(doc);
}
