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
import {
  PDFArray,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOptionList,
  PDFRadioGroup,
  PDFString,
  PDFTextField,
  TextAlignment,
  type PDFField,
  type PDFFont,
  type PDFObject,
} from '@cantoo/pdf-lib';
import { TextFonts, UnwritableText } from './embedFonts';

export type FieldKind = 'text' | 'checkbox' | 'radio' | 'dropdown' | 'list';
/** text: string · checkbox: boolean · radio and dropdown: string ('' = none) · list: string[] */
export type FieldValue = string | boolean | string[];

export interface FormWidget {
  /** 0-based page index in the document the fields were read from. */
  page: number;
  /** [x1, y1, x2, y2] in PDF user space, x1 < x2 and y1 < y2. */
  rect: [number, number, number, number];
  /** Radio buttons: the option this widget selects. */
  option?: string;
}

export interface FormField {
  /** Key for filling: the field's object number, unique even when names
   *  repeat or are missing (valid for the file version it was read from). */
  id: string;
  /** Fully qualified name. */
  name: string;
  /** What to call it: the form's tooltip text if it has one, else its own name. */
  label: string;
  kind: FieldKind;
  value: FieldValue;
  /** Radio, dropdown and list choices. */
  options?: string[];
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
  /** Computed by a form script, which DocLab doesn't run. */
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
const HIDDEN = 2 | 32; // annotation flags Hidden and NoView

function text(v: unknown): string | undefined {
  return v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : undefined;
}

/** The page each annotation sits on, found through the pages' /Annots. */
function annotPages(doc: PDFDocument): Map<PDFDict, number> {
  const map = new Map<PDFDict, number>();
  doc.getPages().forEach((page, i) => {
    const annots = page.node.Annots();
    for (let k = 0; k < (annots?.size() ?? 0); k++) {
      const a = annots!.lookup(k);
      if (a instanceof PDFDict && !map.has(a)) map.set(a, i);
    }
  });
  return map;
}

function rectOf(dict: PDFDict): [number, number, number, number] | null {
  const arr = dict.lookup(N('Rect'));
  if (!(arr instanceof PDFArray) || arr.size() < 4) return null;
  const n = [0, 1, 2, 3].map((i) => {
    const v = arr.lookup(i);
    return v instanceof PDFNumber ? v.asNumber() : NaN;
  });
  if (n.some((v) => !Number.isFinite(v))) return null;
  return [Math.min(n[0]!, n[2]!), Math.min(n[1]!, n[3]!), Math.max(n[0]!, n[2]!), Math.max(n[1]!, n[3]!)];
}

function isHidden(dict: PDFDict): boolean {
  const f = dict.lookup(N('F'));
  return f instanceof PDFNumber && (f.asNumber() & HIDDEN) !== 0;
}

/** Has a "calculate" trigger (/AA /C), the hook Acrobat uses for totals. */
function hasCalculation(dict: PDFDict): boolean {
  const aa = dict.lookup(N('AA'));
  return aa instanceof PDFDict && aa.has(N('C'));
}

function fontSizeOf(da: string | undefined): number {
  const m = da ? /(\d*\.?\d+)\s+Tf\b/.exec(da) : null;
  return m ? parseFloat(m[1]!) : 0;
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
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, preserveXFA: true });
  const acro = doc.catalog.lookup(N('AcroForm'));
  if (!(acro instanceof PDFDict)) return { fields: [], xfa: 'none', calculations: false, skipped: 0 };
  const hasXfa = acro.has(N('XFA'));
  const form = doc.getForm(); // preserveXFA: only reading here
  const pageOf = annotPages(doc);
  const co = acro.lookup(N('CO'));
  const calcOrder = new Set(co instanceof PDFArray ? co.asArray().map(String) : []);

  const fields: FormField[] = [];
  let skipped = 0;
  for (const field of form.getFields()) {
    const kind = kindOf(field);
    if (!kind) { skipped++; continue; }
    const options = kind === 'radio' ? (field as PDFRadioGroup).getOptions() : undefined;
    const widgets: FormWidget[] = [];
    field.acroField.getWidgets().forEach((w, i) => {
      const page = pageOf.get(w.dict);
      const rect = rectOf(w.dict);
      if (page === undefined || !rect || isHidden(w.dict)) return;
      widgets.push({ page, rect, ...(options ? { option: options[i] } : {}) });
    });
    if (widgets.length === 0) continue; // nothing on any page to type into
    const dict = field.acroField.dict;
    const partial = field.acroField.getPartialName() ?? field.getName();
    const base: Omit<FormField, 'kind' | 'value'> = {
      id: field.ref.toString(),
      name: field.getName(),
      label: (text(dict.lookup(N('TU'))) ?? partial.replace(/\[\d+\]$/, '')).trim() || field.getName() || `Unnamed ${kind === 'text' ? 'text' : kind} field`,
      readOnly: field.isReadOnly(),
      required: field.isRequired(),
      calculated: hasCalculation(dict) || calcOrder.has(String(field.ref)),
      widgets,
    };
    if (field instanceof PDFTextField) {
      const align = field.getAlignment();
      fields.push({
        ...base, kind: 'text', value: field.getText() ?? '',
        multiline: field.isMultiline(), password: field.isPassword(), maxLength: field.getMaxLength(),
        align: align === TextAlignment.Center ? 'center' : align === TextAlignment.Right ? 'right' : 'left',
        fontSize: fontSizeOf(field.acroField.getDefaultAppearance()),
      });
    } else if (field instanceof PDFCheckBox) {
      fields.push({ ...base, kind: 'checkbox', value: field.isChecked() });
    } else if (field instanceof PDFRadioGroup) {
      fields.push({ ...base, kind: 'radio', value: field.getSelected() ?? '', options });
    } else if (field instanceof PDFDropdown) {
      const multi = field.isMultiselect();
      const sel = field.getSelected();
      fields.push({
        ...base, kind: 'dropdown', value: multi ? sel : sel[0] ?? '', options: field.getOptions(),
        multiSelect: multi, editable: field.isEditable(), fontSize: fontSizeOf(field.acroField.getDefaultAppearance()),
      });
    } else if (field instanceof PDFOptionList) {
      fields.push({ ...base, kind: 'list', value: field.getSelected(), options: field.getOptions(), multiSelect: field.isMultiselect() });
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

/** Largest size, at most 12 pt as in Acrobat, at which `text` wraps into a w × h box. */
export function fitMultiline(text: string, font: PDFFont, w: number, h: number): number {
  const width = Math.max(1, w - 4);
  const height = Math.max(1, h - 4);
  for (let size = 12; size > 4; size -= 0.5) {
    let lines = 0;
    for (const para of text.split(/\r\n|\r|\n/)) {
      lines++;
      let line = '';
      for (const word of para.split(' ')) {
        const next = line ? `${line} ${word}` : word;
        if (line && font.widthOfTextAtSize(next, size) > width) { lines++; line = word; }
        else line = next;
      }
    }
    if (lines * font.heightAtSize(size) <= height) return size;
  }
  return 4;
}

/** Chinese, Japanese and Korean letters and signs, between which a line may break (unless the next must not start one). */
const EAST = '\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}\\u3000-\\u303f\\uff00-\\uffef';
const NOT_FIRST = '、。，．：；？！）］｝〉》」』】〕ーぁぃぅぇぉっゃゅょァィゥェォッャュョ';
const PIECES = new RegExp(`[${EAST}][${NOT_FIRST}]*|[^\\s${EAST}]+|\\s+`, 'gu');

/**
 * `text` broken into lines at most `width` wide: at spaces, and between
 * Chinese, Japanese and Korean characters, where pdf-lib, which wraps only at
 * spaces, would run on past the box.
 */
export function wrapLines(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r\n|\r|\n/)) {
    let line = '';
    let used = 0;
    for (const piece of para.match(PIECES) ?? []) {
      const w = font.widthOfTextAtSize(piece, size);
      if (line && used + w > width) {
        out.push(line.trimEnd());
        line = '';
        used = 0;
        if (!piece.trim()) continue; // the space the line broke at
      }
      line += piece;
      used += w;
    }
    out.push(line);
  }
  return out;
}

/** Largest size, at most 12 pt, at which wrapLines' lines fit the height, spaced as pdf-lib spaces them. */
function fitWrapped(text: string, font: PDFFont, width: number, height: number): number {
  for (let size = 12; size > 4; size -= 0.5) {
    if (wrapLines(text, font, size, width).length * font.heightAtSize(size) * 1.2 <= height) return size;
  }
  return 4;
}

/** A field's text as one line, for choosing its font (line breaks are not characters a font draws). */
const oneLine = (t: string) => t.replace(/\r\n|\r|\n/g, ' ');

/** Draw a dropdown or list with its words composed (NFC), as the fonts write them; the form keeps its own spelling. */
function drawChoice(field: PDFDropdown | PDFOptionList, font: PDFFont): void {
  const d = field.acroField.dict;
  const saved = ['V', 'Opt', 'I'].map((k) => [N(k), d.get(N(k))] as const);
  const nfc = (s: PDFString | PDFHexString) => PDFHexString.fromText(s.decodeText().normalize('NFC'));
  const values = field.acroField.getValues();
  const options = field.acroField.getOptions();
  if ([...values, ...options.map((o) => o.display || o.value)].some((s) => s.decodeText() !== s.decodeText().normalize('NFC'))) {
    field.acroField.setOptions(options.map((o) => ({ value: nfc(o.value), display: nfc(o.display || o.value) })));
    field.acroField.setValues(values.map(nfc));
  }
  field.updateAppearances(font);
  for (const [k, v] of saved) {
    if (v) d.set(k, v);
    else d.delete(k);
  }
}

/**
 * Write values, keyed by field id (or name), into the form of `doc` (opened WITHOUT preserveXFA, so a
 * hybrid form's XFA copy is dropped and readers show these values), draw the
 * changed fields, then flatten the form into the pages if asked. Unknown and
 * read-only fields are left alone. Answers Helvetica can't write are drawn
 * in a font from `fonts`. Save the document with updateFieldAppearances:
 * false afterwards.
 */
export async function applyFormValues(doc: PDFDocument, values: Record<string, FieldValue>, flatten: boolean, fonts = new TextFonts(doc)): Promise<void> {
  const form = doc.getForm();
  // Drawing a field makes pdf-lib write the text size it used into the
  // field's default appearance (/DA), so a field meant to fit its text (size
  // 0, "auto") would keep that size for good. The originals go back after.
  const savedDA: [PDFDict, PDFObject | undefined][] = [];
  const keepDA = (field: PDFField) => {
    for (const d of [field.acroField.dict, ...field.acroField.getWidgets().map((w) => w.dict)]) savedDA.push([d, d.get(N('DA'))]);
  };
  const byId = new Map(form.getFields().map((f) => [f.ref.toString(), f]));
  const changes = Object.entries(values)
    .map(([key, value]) => ({ field: byId.get(key) ?? form.getFieldMaybe(key), value }))
    .filter((c): c is { field: PDFField; value: FieldValue } => !!c.field && !c.field.isReadOnly());
  // The font each changed field is drawn in, ready first, or null for
  // Helvetica. An answer no font has is refused here.
  const fontFor = async (t: string): Promise<PDFFont | null> => {
    if (!t || fonts.standard(t)) return null;
    await fonts.prepare([t]);
    return fonts.font(t);
  };
  const drawnIn = new Map<PDFField, PDFFont | null>();
  for (const { field, value } of changes) {
    if (field instanceof PDFTextField) drawnIn.set(field, await fontFor(oneLine(typeof value === 'string' ? value : '')));
    else if (field instanceof PDFDropdown) drawnIn.set(field, await fontFor(asList(value).join(' ')));
    else if (field instanceof PDFOptionList) {
      // A list shows all its options. When no one font has them all, the
      // chosen ones decide: the others are not the visitor's to change.
      const chosen = asList(value).join(' ');
      drawnIn.set(field, await fontFor([...field.getOptions(), chosen].join(' ')).catch((e: unknown) => {
        if (e instanceof UnwritableText) return fontFor(chosen);
        throw e;
      }));
    }
  }
  for (const { field, value } of changes) {
    keepDA(field);
    const font = drawnIn.get(field) ?? null;
    if (field instanceof PDFTextField) {
      let t = typeof value === 'string' ? value.normalize('NFC') : '';
      const max = field.getMaxLength();
      if (max !== undefined && t.length > max) t = t.slice(0, max);
      const widget = field.acroField.getWidgets()[0];
      const auto = fontSizeOf(field.acroField.getDefaultAppearance()) === 0 && fontSizeOf(widget?.getDefaultAppearance()) === 0;
      field.setText(t === '' ? undefined : t);
      if (t && field.isMultiline() && widget) {
        const r = widget.getRectangle();
        let [w, h] = [Math.abs(r.width), Math.abs(r.height)];
        if (font) {
          if ((widget.getAppearanceCharacteristics()?.getRotation() ?? 0) % 180 !== 0) [w, h] = [h, w];
          const edge = 2 * (widget.getBorderStyle()?.getWidth() ?? 0) + 4;
          const [width, height] = [Math.max(1, w - edge), Math.max(1, h - edge)];
          const size = auto ? fitWrapped(t, font, width, height) : fontSizeOf(widget.getDefaultAppearance()) || fontSizeOf(field.acroField.getDefaultAppearance());
          if (auto) field.setFontSize(size);
          // Drawn from lines broken here; the field keeps the answer as typed.
          field.acroField.setValue(PDFHexString.fromText(wrapLines(t, font, size, width).join('\n')));
          field.updateAppearances(font);
          field.acroField.setValue(PDFHexString.fromText(t));
        } else if (auto) {
          // pdf-lib would grow short text to fill the box; Acrobat stops at 12 pt.
          field.setFontSize(fitMultiline(t, form.getDefaultFont(), w, h));
        }
      } else if (font) field.updateAppearances(font);
    } else if (field instanceof PDFCheckBox) {
      if (value === true) field.check();
      else field.uncheck();
    } else if (field instanceof PDFRadioGroup) {
      if (typeof value === 'string' && value) field.select(value);
      else field.clear();
    } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
      // One answer unless the field takes several: given more, pdf-lib would
      // quietly turn it into a multiple-choice field.
      // The form's own options are chosen exactly as it spells them; anything typed instead is composed.
      const options = field.getOptions();
      const list = (field.isMultiselect() ? asList(value) : asList(value).slice(0, 1)).map((v) => (options.includes(v) ? v : v.normalize('NFC')));
      if (list.length === 0) field.clear();
      else field.select(list.length === 1 ? list[0]! : list);
      drawChoice(field, font ?? form.getDefaultFont());
    }
  }
  form.updateFieldAppearances(); // the rest, in Helvetica
  for (const [d, v] of savedDA) {
    if (v) d.set(N('DA'), v);
    else d.delete(N('DA'));
  }
  if (flatten) form.flatten({ updateFieldAppearances: false });
}
