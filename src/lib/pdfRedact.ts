// Redact, in the PDF worker. Each page with marks is replaced by a picture of
// itself with the marks painted black (drawn by pdf.js in the page itself,
// see pdfThumbs.redactedImage), so nothing under a mark, and nothing hidden
// anywhere on that page (text under pictures, white text, form values,
// comments), stays in the file. The file's hidden data goes as well:
// properties, XMP metadata, the notes inside photos, attachments, scripts,
// tags, signatures and app data, and the comments and form fields that no page
// has any more. Objects nothing points at any more are deleted before saving.
// So whatever else in the file points at something a redacted page had has to
// let go of it: a list of pictures shared by all pages, the order in which a
// form adds up its fields, a button that empties them, a bookmark that leads
// to a tag. Then the old page content is truly gone.
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFString, type PDFObject, type PDFPage } from '@cantoo/pdf-lib';
import { displaySize } from './pageGeometry';
import { pageFrame } from './pageFrame';
import { actionsIn, dropAnnots, dropAppData, dropFiles, dropScripts, dropSignatures, eachDict, renameIn, text, writeProperties } from './pdfHidden';
import { dropPictureNotes } from './pdfPictures';
import { dropUnseen, fieldsWith, forget, onPages, shownBy } from './pdfPrune';
import { blackOut, mentions, readAddress } from './phrase';

/** A page to replace: `page` is 0-based, `jpeg` the page as shown with the marks painted black. */
export interface RedactedPage {
  page: number;
  jpeg: Uint8Array;
}

const N = (s: string) => PDFName.of(s);
const dictOf = (o: PDFObject | undefined): PDFDict | undefined => (o instanceof PDFDict ? o : undefined);
const itemsOf = (o: PDFObject | undefined): PDFObject[] => (o instanceof PDFArray ? o.asArray() : []);

/** Replace the marked pages and clean the document; `phrases` are blacked out where no page shows them. Returns the number of pages replaced. */
export async function redactInto(doc: PDFDocument, pages: RedactedPage[], phrases: string[] = []): Promise<number> {
  const all = doc.getPages();
  const targets = pages.filter((r) => all[r.page]);
  const old = targets.map((r) => all[r.page]!);
  const shown = shownBy(doc, old);
  const articles = itemsOf(doc.catalog.lookup(N('Threads')));
  // Tags lead into the old page content as well, so they go once a page is a picture.
  forget(doc, new Set([...contentOf(doc, old), ...articles, ...(old.length ? tagsOf(doc) : [])]));
  for (const key of ['Threads', ...(old.length ? ['StructTreeRoot', 'MarkInfo'] : [])]) doc.catalog.delete(N(key));
  for (const { node } of doc.getPages()) for (const key of ['B', ...(old.length ? ['StructParents'] : [])]) node.delete(N(key));
  for (const r of targets) {
    const page = all[r.page]!;
    const { box, rot } = pageFrame(page);
    const { width, height } = displaySize(box, rot);
    const img = await doc.embedJpg(r.jpeg);
    const node = page.node;
    // Nothing of the old page stays: not its content, resources, annotations
    // or private data. Boxes and the turn are set on the page itself, so
    // nothing is inherited from the page tree either.
    for (const key of node.keys()) if (key !== N('Type') && key !== N('Parent')) node.delete(key);
    const ctx = doc.context;
    node.set(N('MediaBox'), ctx.obj([0, 0, width, height]));
    node.set(N('CropBox'), ctx.obj([0, 0, width, height]));
    node.set(N('Rotate'), ctx.obj(0));
    node.set(N('Resources'), ctx.obj({ XObject: { Im0: img.ref } }));
    node.set(N('Contents'), ctx.register(ctx.flateStream(`q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`)));
  }
  cleanDocument(doc);
  dropUnseen(doc, shown);
  if (!itemsOf(dictOf(doc.catalog.lookup(N('AcroForm')))?.lookup(N('Fields'))).length) doc.catalog.delete(N('AcroForm'));
  if (phrases.length) blackOutWords(doc, phrases);
  return targets.length;
}

/** The content of the pages being replaced, but for what another page shows too. */
function contentOf(doc: PDFDocument, old: PDFPage[]): Set<PDFObject> {
  const partsOf = ({ node }: PDFPage) => [node.get(N('Contents')), ...itemsOf(node.lookup(N('Contents')))].filter((o) => o instanceof PDFRef);
  const pages = new Set(old.map((page) => page.ref));
  const kept = new Set(doc.getPages().filter((page) => !pages.has(page.ref)).flatMap(partsOf));
  return new Set(old.flatMap(partsOf).filter((ref) => !kept.has(ref)));
}

/** The tags of a file. They say in words what a page shows, also in a picture, and lead to its comments and fields. */
function tagsOf(doc: PDFDocument): Set<PDFObject> {
  const tags = new Set<PDFObject>();
  const todo = [doc.catalog.get(N('StructTreeRoot'))];
  for (let at = todo.pop(); at; at = todo.pop()) {
    if (tags.has(at)) continue;
    const o = doc.context.lookup(at);
    if (o instanceof PDFDict) tags.add(at);
    for (const kid of o instanceof PDFDict ? [o.get(N('K'))] : itemsOf(o)) if (kid) todo.push(kid);
  }
  return tags;
}

/** What a reader doesn't show goes: properties, notes in photos, attached files, scripts, signatures and app data. */
function cleanDocument(doc: PDFDocument): void {
  const cat = doc.catalog;
  dictOf(cat.lookup(N('AcroForm')))?.delete(N('XFA')); // repeats every field's value as XML
  writeProperties(doc);
  doc.context.trailerInfo.ID = undefined; // the same in every copy of the file it came from
  dropPictureNotes(doc); // a photo on a page without marks still says where it was taken
  dropFiles(doc);
  dropAnnots(doc, 'Sound', 'Movie', 'RichMedia', '3D'); // data in their own right
  dropScripts(doc);
  dropSignatures(doc); // void in any changed file, and they name the people who signed
  dropAppData(doc);
  // Of the lists of things with a name, only the places that links lead to are still of use.
  const names = dictOf(cat.lookup(N('Names')));
  if (names) for (const key of names.keys()) if (key !== N('Dests')) names.delete(key);
}

/** The keys that hold words, names and addresses no page shows: */
const SAID = new Set([
  'Title', 'Contents', 'Subj', 'T', 'NM', // of bookmarks and comments, and who wrote them
  'TU', 'TM', 'V', 'DV', 'Opt', 'Fields', // of form fields: hints, answers, choices
  'CA', 'AC', // on buttons
  'Alt', 'ActualText', 'E', 'Summary', // in tags: what a picture or a table shows
  'Name', 'Order', 'P', // of layers, and in page labels
  'F', 'UF', 'Desc', 'Base', // of files, and the start of addresses
  'Dest', 'D', // of places that links lead to
].map(N));

/**
 * Black out words where no page shows them, and take off links to addresses
 * that have them. What a page shows is for the marks, and for the look at the
 * finished file (editor/redactPanel.ts).
 */
function blackOutWords(doc: PDFDocument, phrases: string[]): void {
  const given = new Map<string, string>(); // old words and new ones
  const taken = new Set<string>();
  /** `said` without the phrases. Fields and places go by their names, so no two get the same one. */
  const without = (said: string): string => {
    let left = given.get(said) ?? phrases.reduce((s, phrase) => blackOut(s, phrase), said);
    if (left === said || given.has(said)) return left;
    while (taken.has(left)) left += '█';
    given.set(said, left);
    taken.add(left);
    return left;
  };
  const place = (name: PDFName) => {
    const left = without(text(name));
    return left === text(name) ? name : N(left.replaceAll('█', 'x'));
  };
  /** A string without the words, or the same one; a list changes in place. */
  const cleaned = (o: PDFObject | undefined): PDFObject | undefined => {
    if (o instanceof PDFArray) {
      for (let i = 0; i < o.size(); i++) {
        const was = o.lookup(i);
        const now = cleaned(was);
        if (now && now !== was) o.set(i, now);
      }
    }
    if (!(o instanceof PDFString || o instanceof PDFHexString)) return o;
    const said = readAddress(text(o));
    const left = without(said);
    return left === said ? o : PDFHexString.fromText(left);
  };
  const has = (said: string) => phrases.some((phrase) => mentions(said, phrase));
  const isField = fieldsWith(doc, onPages(doc));
  eachDict(doc, (d) => {
    for (const key of actionsIn(d, (action) => has(readAddress(text(action.lookup(N('URI'))))))) d.delete(key);
    // Typed comments and answers are on a page: dropUnseen() took out those that aren't.
    const shown = d.get(N('Subtype')) === N('FreeText') ? ['Contents', 'RC'] : (d.has(N('V')) || d.has(N('RV'))) && isField(d) ? ['V', 'RV'] : [];
    let changed = false;
    for (const key of d.keys()) {
      if (!SAID.has(key) || shown.includes(key.decodeText())) continue;
      const was = d.lookup(key);
      const isPlace = was instanceof PDFName && (key === N('Dest') || key === N('D'));
      const now = isPlace ? place(was) : cleaned(was);
      if (!now || now === was) continue;
      d.set(key, now);
      changed = true;
    }
    // The same words once more, with their fonts and colours.
    for (const key of ['RC', 'RV']) if (!shown.includes(key) && (changed || has(text(d.lookup(N(key))).replace(/<[^>]*>/g, ' ')))) d.delete(N(key));
  });
  renameIn(doc, 'Dests', (name) => {
    const said = readAddress(name);
    const left = without(said);
    return left === said ? name : left;
  });
  const places = dictOf(doc.catalog.lookup(N('Dests')));
  for (const [name, target] of places?.entries() ?? []) {
    if (place(name) === name) continue;
    places!.delete(name);
    places!.set(place(name), target);
  }
}
