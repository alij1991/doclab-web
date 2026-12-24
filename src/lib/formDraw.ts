// How the boxes of a form look: drawing them with the answers they hold, and
// putting them into the pages when the form goes away. pdf-lib does most of
// the drawing, but not left to itself, because it
// - grows a few words to fill a box for several lines (Acrobat stops at 12 pt),
// - breaks lines only at spaces, so Chinese or a long address runs out of the box,
// - writes out what a password box holds,
// - refuses to read or draw an empty box meant for rich text,
// - shows a list from its top, although the answer may be further down,
// - and, when it flattens a form, makes hidden boxes visible.
import {
  PDFBool,
  PDFButton,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFArray,
  PDFOptionList,
  PDFRadioGroup,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  PDFTextField,
  adjustDimsForRotation,
  componentsToColor,
  concatTransformationMatrix,
  decodePDFRawStream,
  defaultTextFieldAppearanceProvider,
  drawObject,
  drawOptionList,
  grayscale,
  popGraphicsState,
  pushGraphicsState,
  reduceRotation,
  rgb,
  rotateInPlace,
  type Color,
  type PDFField,
  type PDFFont,
  type PDFObject,
  type PDFWidgetAnnotation,
} from '@cantoo/pdf-lib';
import { TextFonts } from './embedFonts';
import { engineText } from './engineText';

const N = (s: string) => PDFName.of(s);
export const OFF = N('Off');

// ---------- Boxes on the pages ----------

/** The page each annotation sits on, found through the pages' /Annots. */
export function annotPages(doc: PDFDocument): Map<PDFDict, number> {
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

function numbers(v: PDFObject | undefined, count: number): number[] | null {
  if (!(v instanceof PDFArray) || v.size() < count) return null;
  const n = Array.from({ length: count }, (_, i) => v.lookup(i)).map((x) => (x instanceof PDFNumber ? x.asNumber() : NaN));
  return n.every(Number.isFinite) ? n : null;
}

/** An annotation's rectangle as [x1, y1, x2, y2] with x1 < x2 and y1 < y2. */
export function rectOf(dict: PDFDict): [number, number, number, number] | null {
  const n = numbers(dict.lookup(N('Rect')), 4) as [number, number, number, number] | null;
  return n && [Math.min(n[0], n[2]), Math.min(n[1], n[3]), Math.max(n[0], n[2]), Math.max(n[1], n[3])];
}

const HIDDEN = 2;
const PRINT = 4;
const NO_VIEW = 32;

function flagsOf(dict: PDFDict): number {
  const f = dict.lookup(N('F'));
  return f instanceof PDFNumber ? f.asNumber() : 0;
}

/** Not on screen: hidden, or only meant for paper. */
export const isHidden = (dict: PDFDict): boolean => (flagsOf(dict) & (HIDDEN | NO_VIEW)) !== 0;

/** Neither on screen nor on paper. */
const neverShown = (dict: PDFDict): boolean => (flagsOf(dict) & HIDDEN) !== 0 || (flagsOf(dict) & (NO_VIEW | PRINT)) === NO_VIEW;

/** A box's drawing: one, or for a tick box or radio button one for each state. */
function normalOf(dict: PDFDict): PDFStream | PDFDict | undefined {
  const ap = dict.lookup(N('AP'));
  const n = ap instanceof PDFDict ? ap.lookup(N('N')) : undefined;
  return n instanceof PDFStream || n instanceof PDFDict ? n : undefined;
}

// ---------- What a field holds ----------

/**
 * The form's fields. Entries that lead nowhere are taken off its lists first,
 * because a single one keeps pdf-lib from reading any field: boxes of pages
 * another program deleted, fields without a type, and loops.
 */
export function fieldsOf(doc: PDFDocument): PDFField[] {
  const form = doc.catalog.lookup(N('AcroForm'));
  if (!(form instanceof PDFDict)) return [];
  const seen = new Set<PDFObject>();
  /** Tidy one list; whether fields are left on it, and not just the boxes of one. */
  const tidy = (owner: PDFDict, key: string, typed: boolean): boolean => {
    const list = owner.lookup(N(key));
    if (!(list instanceof PDFArray)) return false;
    let named = false;
    const sound = list.asArray().filter((o) => {
      const dict = doc.context.lookup(o);
      if (!(dict instanceof PDFDict) || seen.has(dict)) return false;
      seen.add(dict);
      const known = typed || dict.lookup(N('FT')) instanceof PDFName;
      const keep = tidy(dict, 'Kids', known) || known;
      named ||= keep && dict.has(N('T'));
      return keep;
    });
    if (sound.length < list.size()) owner.set(N(key), doc.context.obj(sound));
    return named;
  };
  tidy(form, 'Fields', false);
  return doc.getForm().getFields();
}

/**
 * Put boxes on the pages that the form's list doesn't reach on that list, each
 * as a field of its own. Programs that join files often drop the form and
 * leave its boxes, which readers still show. Only for a form that is about to
 * go: it would get fields its maker didn't list.
 */
export function listStrayBoxes(doc: PDFDocument): void {
  const listed = new Set(fieldsOf(doc).flatMap((f) => f.acroField.getWidgets().map((w) => w.dict)));
  const stray: PDFRef[] = [];
  for (const page of doc.getPages()) {
    for (const ref of page.node.Annots()?.asArray() ?? []) {
      const dict = doc.context.lookup(ref);
      if (!(ref instanceof PDFRef) || !(dict instanceof PDFDict) || listed.has(dict) || dict.lookup(N('Subtype')) !== N('Widget')) continue;
      listed.add(dict);
      // What kind of field it is may be written further up.
      let owner: PDFObject | undefined = dict;
      for (let k = 0; k < 20 && owner instanceof PDFDict && !owner.has(N('FT')); k++) owner = owner.lookup(N('Parent'));
      const type = owner instanceof PDFDict ? owner.lookup(N('FT')) : undefined;
      if (!(type instanceof PDFName)) continue;
      dict.set(N('FT'), type);
      stray.push(ref);
    }
  }
  if (stray.length === 0) return;
  const form = doc.catalog.getOrCreateAcroForm().dict;
  const fields = form.lookup(N('Fields'));
  form.set(N('Fields'), doc.context.obj([...(fields instanceof PDFArray ? fields.asArray() : []), ...stray]));
}

export type ButtonField = PDFCheckBox | PDFRadioGroup;
export type ChoiceField = PDFDropdown | PDFOptionList;

/** A text field's answer. (pdf-lib's getText() refuses an empty field meant for rich text.) */
export const answerOf = (field: PDFTextField): string => field.acroField.getValue()?.decodeText() ?? '';

/** What the ticked state of each box of a tick box or radio field is called. The boxes' drawings say so; without any, the state they are in tells. */
export function tickedStates(field: ButtonField): PDFName[] {
  const widgets = field.acroField.getWidgets();
  return widgets.map((w, i) => {
    const n = normalOf(w.dict);
    const named = n instanceof PDFDict ? n.keys().find((k) => k !== OFF) : undefined;
    if (named) return named;
    const v = field.acroField.getValue();
    const state = [w.getAppearanceState(), widgets.length === 1 ? v : undefined].find((s) => s && s !== OFF);
    return state ?? N(field instanceof PDFRadioGroup ? String(i) : 'Yes');
  });
}

/** The state a tick box or radio field is in; OFF when none is ticked. What its boxes show decides, as in readers, and only without that the stored answer. */
export function stateOf(field: ButtonField): PDFName {
  const states = tickedStates(field);
  const shown = field.acroField.getWidgets().map((w) => w.getAppearanceState());
  const v = field.acroField.getValue();
  if (shown.some(Boolean)) return states.find((s, i) => s === shown[i]) ?? OFF;
  return states.includes(v) ? v : OFF;
}

/** Tick the boxes whose ticked state is called this, and no others. */
export function setState(field: ButtonField, state: PDFName): void {
  const states = tickedStates(field);
  field.acroField.dict.set(N('V'), state);
  field.acroField.getWidgets().forEach((w, i) => w.setAppearanceState(states[i] === state ? state : OFF));
}

/** A dropdown's or list's choices: what the form stores for each, and the words it shows. */
export function choicesOf(field: ChoiceField): { stored: string; shown: string }[] {
  return field.acroField.getOptions().map(({ value, display }) => ({ stored: value.decodeText(), shown: (display ?? value).decodeText() }));
}

/** The chosen ones, as stored. Some programs store the words shown instead. */
export function chosenOf(field: ChoiceField): string[] {
  const choices = choicesOf(field);
  return field.acroField.getValues().map((v) => storedFor(choices, v.decodeText()));
}

/** What the form stores for an answer given either way; a typed one stays as it is. */
export function storedFor(choices: { stored: string; shown: string }[], answer: string): string {
  if (choices.some((c) => c.stored === answer)) return answer;
  return choices.find((c) => c.shown === answer)?.stored ?? answer;
}

const shownFor = (choices: { stored: string; shown: string }[], stored: string): string => choices.find((c) => c.stored === stored)?.shown ?? stored;

/** A barcode of the other answers (/PMD says which kind). Only the form's own script can draw one, so the drawing it has must stay. */
export const isBarcode = (field: PDFField): boolean => [field.acroField.dict, ...field.acroField.getWidgets().map((w) => w.dict)].some((d) => d.has(N('PMD')));

/** Whether the answer of a field is words, not a mark. */
const isWritten = (field: PDFField): field is PDFTextField | ChoiceField => field instanceof PDFTextField || field instanceof PDFDropdown || field instanceof PDFOptionList;

/** Whether there is an answer that would be missed. */
function isAnswered(field: PDFField): boolean {
  if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) return stateOf(field) !== OFF;
  return isWritten(field) && (field instanceof PDFTextField ? [answerOf(field)] : chosenOf(field)).some(Boolean);
}

/** Whether a box has a drawing, and one with words in it if there is an answer to show: a program that fills in a form may leave the empty box as it was. */
function isDrawn(field: PDFField, dict: PDFDict): boolean {
  const n = normalOf(dict);
  if (!(n instanceof PDFRawStream) || !isWritten(field) || isBarcode(field) || !isAnswered(field)) return n !== undefined;
  try {
    // A string that isn't blank, or another drawing inside this one.
    return /\(\s*[^\s)]|<\s*[\da-f]|\bDo\b/i.test(new TextDecoder('latin1').decode(decodePDFRawStream(n).decode()));
  } catch {
    return true; // can't tell
  }
}

/** Whether a box's drawing has filled curves: an answer drawn as the outlines of its letters looks like that. (Borders are straight.) */
function hasOutlines(dict: PDFDict): boolean {
  const n = normalOf(dict);
  if (!(n instanceof PDFRawStream)) return false;
  try {
    return /[\d.]\s+[cvy]\s[^]*?\s(?:f\*?|F|B\*?|b\*?)(?:\s|$)/.test(new TextDecoder('latin1').decode(decodePDFRawStream(n).decode()));
  } catch {
    return false;
  }
}

// ---------- Text sizes and lines ----------

const TF_SIZE = /(\d*\.?\d+)(\s+Tf\b)/;

/** The text size a default appearance (/DA) names, if it names one. */
function sizeIn(da: string | undefined): number | undefined {
  const m = da ? TF_SIZE.exec(da) : null;
  return m ? parseFloat(m[1]!) : undefined;
}

/** The default appearances (/DA) that apply to a box, nearest first: its own, its field's, and the one for the whole form, which pdf-lib doesn't look at. */
function appearancesOf(field: PDFField, w: PDFWidgetAnnotation | undefined): string[] {
  const { context } = field.acroField.dict;
  const root = context.lookup(context.trailerInfo.Root);
  const form = root instanceof PDFDict ? root.lookup(N('AcroForm')) : undefined;
  const da = form instanceof PDFDict ? form.lookup(N('DA')) : undefined;
  const all = [w?.getDefaultAppearance(), field.acroField.getDefaultAppearance(), da instanceof PDFString || da instanceof PDFHexString ? da.decodeText() : undefined];
  return all.filter((d) => d !== undefined);
}

/** The text size a box asks for; 0 means "fit the box". */
export function fontSizeOf(field: PDFField, w = field.acroField.getWidgets()[0]): number {
  return appearancesOf(field, w).map(sizeIn).find((n) => n !== undefined) ?? 0;
}

/** Give one box its own text size, in the ink it had. */
function setFontSize(field: PDFField, w: PDFWidgetAnnotation, size: number): void {
  const da = appearancesOf(field, w).find((d) => sizeIn(d) !== undefined) ?? '/Helv 0 Tf 0 g';
  w.setDefaultAppearance(da.replace(TF_SIZE, `${size}$2`));
}

/** The room for text in a box: turned with it, and without its border and edge. */
function roomIn(w: PDFWidgetAnnotation): { width: number; height: number } {
  const r = w.getRectangle();
  const { width, height } = adjustDimsForRotation({ width: Math.abs(r.width), height: Math.abs(r.height) }, reduceRotation(w.getAppearanceCharacteristics()?.getRotation()));
  const edge = 2 * (w.getBorderStyle()?.getWidth() ?? 0) + 4;
  return { width: Math.max(1, width - edge), height: Math.max(1, height - edge) };
}

/** Chinese, Japanese and Korean letters and signs, between which a line may break (unless the next must not start one). */
const EAST = '\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}\\u3000-\\u303f\\uff00-\\uffef';
const NOT_FIRST = '、。，．：；？！）］｝〉》」』】〕ーぁぃぅぇぉっゃゅょァィゥェォッャュョ';
const PIECES = new RegExp(`[${EAST}][${NOT_FIRST}]*|[^\\s${EAST}]+|\\s+`, 'gu');

/**
 * `text` broken into lines at most `width` wide: at spaces, between Chinese,
 * Japanese and Korean characters, and inside a word only when it is wider
 * than a whole line, as a web address can be.
 */
export function wrapLines(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r\n|\r|\n/)) {
    let line = '';
    let used = 0;
    for (const word of para.match(PIECES) ?? []) {
      const whole = font.widthOfTextAtSize(word, size);
      for (const piece of whole > width && word.trim() ? word : [word]) {
        const w = piece === word ? whole : font.widthOfTextAtSize(piece, size);
        if (line && used + w > width) {
          out.push(line.trimEnd());
          line = '';
          used = 0;
          if (!piece.trim()) continue; // the space the line broke at
        }
        line += piece;
        used += w;
      }
    }
    out.push(line);
  }
  return out;
}

/** pdf-lib's distance from one line to the next. */
const lineHeight = (font: PDFFont, size: number) => font.heightAtSize(size) * 1.2;

/** Largest size, at most 12 pt as in Acrobat, at which the lines `text` breaks into fit the height. */
function fitWrapped(text: string, font: PDFFont, width: number, height: number): number {
  for (let size = 12; size > 4; size -= 0.5) {
    if (wrapLines(text, font, size, width).length * lineHeight(font, size) <= height) return size;
  }
  return 4;
}

// ---------- Drawing ----------

/** The words a field's boxes show. */
function wordsOf(field: PDFField): string[] {
  if (field instanceof PDFTextField) {
    const t = answerOf(field).normalize('NFC');
    const max = field.isCombed() ? field.getMaxLength() : undefined; // one letter to a cell
    if (field.isPassword()) return ['*'.repeat([...t].length)]; // never written out, as in other readers
    return [max === undefined ? t : t.slice(0, max)];
  }
  if (field instanceof PDFDropdown) return [shownFor(choicesOf(field), chosenOf(field)[0] ?? '').normalize('NFC')];
  if (field instanceof PDFOptionList) return choicesOf(field).map((c) => c.shown.normalize('NFC'));
  if (field instanceof PDFButton) return field.acroField.getWidgets().map((w) => w.getAppearanceCharacteristics()?.getCaptions().normal ?? '');
  return [];
}

function drawText(field: PDFTextField, words: string, font: PDFFont): void {
  const { acroField } = field;
  if (!words) {
    acroField.dict.delete(N('V'));
    field.disableRichFormatting();
  }
  field.updateAppearances(font, (_field, w) => {
    let lines = words;
    if (words && field.isMultiline()) {
      const { width, height } = roomIn(w);
      const size = fontSizeOf(field, w) || fitWrapped(words, font, width, height);
      setFontSize(field, w, size);
      lines = wrapLines(words, font, size, width).join('\n');
    }
    if (lines) acroField.setValue(PDFHexString.fromText(lines));
    return defaultTextFieldAppearanceProvider(field, w, font);
  });
}

/** The ink a default appearance names: one number for grey, three for RGB, four for CMYK. */
function inkOf(da: string): Color | undefined {
  const m = /((?:\d*\.?\d+\s+){1,4})(?:g|rg|k)\b/.exec(da);
  return m ? componentsToColor(m[1]!.trim().split(/\s+/).map(Number)) : undefined;
}

/** A list from the first row that lets its answers be seen, as readers scroll to them. */
function drawList(field: PDFOptionList, rows: string[], font: PDFFont): void {
  const choices = choicesOf(field);
  const chosen = chosenOf(field).map((v) => choices.findIndex((c) => c.stored === v)).filter((i) => i >= 0).sort((a, b) => a - b);
  // A choice nobody made may have letters this font lacks.
  const encode = (row: string) => {
    try { return font.encodeText(row); }
    catch { return font.encodeText(row.replace(/[^ -~]/g, '?')); }
  };
  field.updateAppearances(font, (_field, w) => {
    const rect = w.getRectangle();
    const mk = w.getAppearanceCharacteristics();
    const rotation = reduceRotation(mk?.getRotation());
    const { width, height } = adjustDimsForRotation(rect, rotation);
    const border = w.getBorderStyle()?.getWidth() ?? 0;
    const room = height - 2 * (border + 1);
    // All rows where they fit at a readable size; otherwise as many as do at 8 pt.
    const size = fontSizeOf(field, w) || Math.min(12, Math.max(8, room / (Math.max(1, rows.length) * lineHeight(font, 1))));
    const step = lineHeight(font, size);
    const fit = Math.max(1, Math.floor(room / step));
    const first = Math.max(0, Math.min(chosen[0] ?? 0, (chosen.at(-1) ?? 0) - fit + 1));
    return [
      ...rotateInPlace({ ...rect, rotation }),
      ...drawOptionList({
        x: border / 2,
        y: border / 2,
        width: width - border,
        height: height - border,
        borderWidth: border,
        borderColor: componentsToColor(mk?.getBorderColor()),
        color: componentsToColor(mk?.getBackgroundColor()),
        textColor: appearancesOf(field, w).map(inkOf).find(Boolean) ?? grayscale(0),
        font: font.name,
        fontSize: size,
        lineHeight: step,
        textLines: rows.slice(first, first + fit).map((row, i) => ({ encoded: encode(row), x: border + 1, y: border + 1 + room - step * (i + 1), height: font.heightAtSize(size) })),
        selectedLines: chosen.map((i) => i - first).filter((i) => i >= 0 && i < fit),
        selectedColor: rgb(153 / 255, 193 / 255, 218 / 255),
        padding: 1,
      }),
    ];
  });
}

/** Tick boxes and radio buttons, in pdf-lib's look. */
function drawButtons(field: ButtonField, states: PDFName[]): void {
  field.acroField.getWidgets().forEach((w, i) => {
    const n = field.acroField.dict.context.obj({});
    n.set(states[i]!, PDFNull); // pdf-lib draws the state it finds named here
    w.dict.set(N('AP'), field.acroField.dict.context.obj({ N: n }));
  });
  field.updateAppearances();
}

/**
 * Draw a field's boxes, or just those in `only`, with the answer it holds.
 * Throws UnwritableText when no font has its letters, and also for a barcode:
 * its letters would be no use to a scanner. Only the drawings change: what
 * pdf-lib writes into the field on the way (the size it chose, the lines it
 * was given) is taken out again.
 */
export async function drawField(field: PDFField, fonts: TextFonts, only?: PDFDict[]): Promise<void> {
  if (isBarcode(field)) throw new Error(engineText('answersLost', { n: 1 }));
  const words = wordsOf(field);
  // One font writes a whole answer, line breaks aside.
  const text = (list: string[]) => list.join(' ').replace(/\s+/g, ' ').trim();
  let font: PDFFont;
  try {
    await fonts.prepare([text(words) || ' ']);
    font = fonts.font(text(words) || ' ');
  } catch (e) {
    // A list shows all its choices. When no one font has them all, the
    // chosen ones decide: the others are not the visitor's to change.
    if (!(field instanceof PDFOptionList)) throw e;
    const chosen = text(chosenOf(field).map((v) => shownFor(choicesOf(field), v).normalize('NFC'))) || ' ';
    await fonts.prepare([chosen]);
    font = fonts.font(chosen);
  }
  const widgets = field.acroField.getWidgets();
  const states = field instanceof PDFCheckBox || field instanceof PDFRadioGroup ? tickedStates(field) : [];
  const entries = (d: PDFDict, ...keys: string[]) => keys.map((k) => [d, N(k), d.get(N(k))] as const);
  const restore = (list: ReturnType<typeof entries>) => list.forEach(([d, k, v]) => { if (v) d.set(k, v); else d.delete(k); });
  const kept = [field.acroField.dict, ...widgets.map((w) => w.dict)].flatMap((d) => entries(d, 'DA', 'V', 'Ff'));
  const old = widgets.flatMap((w) => entries(w.dict, 'AP'));
  for (const w of widgets) w.dict.delete(N('AP')); // pdf-lib writes into the old one, which other boxes may share
  try {
    const [da] = appearancesOf(field, undefined);
    if (da !== undefined) field.acroField.setDefaultAppearance(da); // the form's, where the field has none
    if (field instanceof PDFTextField) drawText(field, words[0]!, font);
    else if (field instanceof PDFDropdown) {
      if (words[0]) field.acroField.dict.set(N('V'), PDFHexString.fromText(words[0]));
      field.updateAppearances(font);
    } else if (field instanceof PDFOptionList) drawList(field, words, font);
    else if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) drawButtons(field, states);
    else if (field instanceof PDFButton) field.updateAppearances(font);
    if (only) restore(old.filter(([d]) => !only.includes(d)));
  } catch (e) {
    restore(old);
    throw e;
  } finally {
    restore(kept);
  }
}

/**
 * Draw the answers the file has no drawing of. Some programs fill in a form
 * and leave the drawing to the reader, which makes one only while there is a
 * form: on a page without it, those answers would be gone. With
 * NeedAppearances they ask for all of them, because what is drawn may show an
 * older answer. `on` limits this to boxes on these pages (0-based), which are
 * about to leave their form, so boxes the form doesn't list count too. Returns
 * why, for every answer that couldn't be drawn.
 */
export async function drawMissing(doc: PDFDocument, fonts = new TextFonts(doc), on?: Iterable<number>): Promise<unknown[]> {
  const problems: unknown[] = [];
  if (on) listStrayBoxes(doc);
  const fields = fieldsOf(doc);
  if (fields.length === 0) return problems;
  const pageOf = annotPages(doc);
  const wanted = on && new Set(on);
  const redraw = doc.catalog.lookup(N('AcroForm'), PDFDict).lookup(N('NeedAppearances')) === PDFBool.True;
  for (const field of fields) {
    const boxes = field.acroField.getWidgets().map((w) => w.dict).filter((dict) => {
      const page = pageOf.get(dict);
      return page !== undefined && (!wanted || wanted.has(page)) && !neverShown(dict);
    });
    const missing = boxes.filter((dict) => !isDrawn(field, dict));
    const due = redraw && isWritten(field) && !isBarcode(field) ? boxes : missing;
    if (due.length === 0) continue;
    try {
      await drawField(field, fonts, due);
    } catch (e) {
      console.warn(e);
      if (isAnswered(field) && !missing.every(hasOutlines)) problems.push(e);
    }
  }
  return problems;
}

// ---------- Flattening ----------

/** The reference to the drawing a box shows now, if it shows any. */
function shownDrawing(dict: PDFDict): PDFRef | undefined {
  const ap = dict.lookup(N('AP'));
  let n = ap instanceof PDFDict ? ap.get(N('N')) : undefined;
  const states = normalOf(dict);
  if (states instanceof PDFDict) {
    const parent = dict.lookup(N('Parent'));
    const state = [dict.lookup(N('AS')), dict.lookup(N('V')), parent instanceof PDFDict ? parent.lookup(N('V')) : undefined].find((s) => s instanceof PDFName) ?? OFF;
    n = states.get(state as PDFName) ?? states.get(OFF); // as readers do with a state the box has no drawing for
  }
  return n instanceof PDFRef && dict.context.lookup(n) instanceof PDFStream ? n : undefined;
}

/** The space a drawing takes up, with its own /Matrix applied: [left, bottom, right, top]. */
function extentOf(drawing: PDFDict, box: number[]): [number, number, number, number] {
  const m = numbers(drawing.lookup(N('Matrix')), 6) ?? [1, 0, 0, 1, 0, 0];
  const corners = [[0, 1], [2, 1], [0, 3], [2, 3]].map(([i, j]) => [box[i!]!, box[j!]!]);
  const xs = corners.map(([x, y]) => x! * m[0]! + y! * m[2]! + m[4]!);
  const ys = corners.map(([x, y]) => x! * m[1]! + y! * m[3]! + m[5]!);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** How to move and stretch a drawing so that it fills its box, as the PDF standard has it (ISO 32000, 12.5.5). */
function placing(rect: [number, number, number, number], drawing: PDFDict): [number, number, number, number, number, number] | null {
  let box = numbers(drawing.lookup(N('BBox')), 4);
  if (!box || box[0] === box[2] || box[1] === box[3]) {
    box = [0, 0, rect[2] - rect[0], rect[3] - rect[1]]; // some files have an empty frame, and readers still show what is drawn
    drawing.set(N('BBox'), drawing.context.obj(box));
  }
  const [left, bottom, right, top] = extentOf(drawing, box);
  const [width, height] = [right - left, top - bottom];
  if (!width || !height) return null;
  const [sx, sy] = [(rect[2] - rect[0]) / width, (rect[3] - rect[1]) / height];
  return [sx, 0, 0, sy, rect[0] - left * sx, rect[1] - bottom * sy];
}

/** A box's drawing with the layer (/OC) the box is on, or a layer that is switched off would show. A copy, since other boxes may share the drawing. */
function onItsLayer(drawing: PDFRef, dict: PDFDict): PDFRef {
  const layer = dict.get(N('OC'));
  const stream = dict.context.lookup(drawing, PDFStream);
  const own = stream.dict.get(N('OC'));
  if (!layer || own === layer) return drawing;
  if (own) { // on a layer of its own as well, and it shows only while both are on: one drawing inside another
    const BBox = extentOf(stream.dict, numbers(stream.dict.lookup(N('BBox')), 4)!);
    return dict.context.register(dict.context.stream('/Inner Do', { Type: 'XObject', Subtype: 'Form', BBox, OC: layer, Resources: { XObject: { Inner: drawing } } }));
  }
  const copy = stream.clone(dict.context);
  copy.dict.set(N('OC'), layer);
  return dict.context.register(copy);
}

/**
 * Put the boxes of a form into the pages, just as they show, and remove the
 * form with all it held. Boxes nobody gets to see, neither on screen nor on
 * paper, go without a trace.
 */
export function flattenForm(doc: PDFDocument): void {
  const ctx = doc.context;
  const gone = new Set<PDFRef>();
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    const rest = annots.asArray().filter((a) => {
      const dict = ctx.lookup(a);
      if (!(dict instanceof PDFDict) || dict.lookup(N('Subtype')) !== N('Widget')) return true;
      const drawing = neverShown(dict) ? undefined : shownDrawing(dict);
      const rect = rectOf(dict);
      const place = drawing && rect && placing(rect, (ctx.lookup(drawing) as PDFStream).dict);
      if (place) page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...place), drawObject(page.node.newXObject('Field', onItsLayer(drawing, dict))), popGraphicsState());
      if (a instanceof PDFRef) gone.add(a);
      return false;
    });
    if (rest.length === annots.size()) continue;
    if (rest.length) page.node.set(N('Annots'), ctx.obj(rest));
    else page.node.delete(N('Annots'));
  }
  // The fields, from the form's list down to the last box.
  const drop = (o: PDFObject) => {
    const field = ctx.lookup(o);
    const type = field instanceof PDFDict && field.lookup(N('Type'));
    if (!(field instanceof PDFDict) || (type && type !== N('Annot'))) return; // a broken file may list anything here, even a page
    const kids = field.lookup(N('Kids'));
    field.delete(N('Kids')); // so that a loop ends
    if (kids instanceof PDFArray) kids.asArray().forEach(drop);
    if (o instanceof PDFRef) gone.add(o);
  };
  const form = doc.catalog.lookup(N('AcroForm'));
  if (form instanceof PDFDict) {
    const fields = form.lookup(N('Fields'));
    if (fields instanceof PDFArray) fields.asArray().forEach(drop);
    form.set(N('Fields'), ctx.obj([])); // pdf-lib may still hold on to this form
    doc.catalog.delete(N('AcroForm'));
  }
  for (const ref of gone) ctx.delete(ref);
}
