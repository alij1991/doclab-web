// Redact, in the PDF worker. Each page with marks is replaced by a picture of
// itself with the marks painted black (drawn by pdf.js in the page itself,
// see pdfThumbs.redactedImage), so nothing under a mark, and nothing hidden
// anywhere on that page (text under pictures, white text, form values,
// comments), stays in the file. The file's hidden data goes as well:
// properties, XMP metadata, attachments, scripts, tags and app data, and the
// form fields whose boxes were on redacted pages. Objects nothing points at
// any more are deleted before saving, so the old page content is truly gone.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFStream, type PDFObject } from '@cantoo/pdf-lib';
import { displaySize } from './pageGeometry';
import { pageFrame } from './pageFrame';

/** A page to replace: `page` is 0-based, `jpeg` the page as shown with the marks painted black. */
export interface RedactedPage {
  page: number;
  jpeg: Uint8Array;
}

const N = (s: string) => PDFName.of(s);

/** Replace the marked pages and clean the document. Returns the number of pages replaced. */
export async function redactInto(doc: PDFDocument, pages: RedactedPage[]): Promise<number> {
  const all = doc.getPages();
  const targets = pages.filter((r) => all[r.page]);
  dropFieldsOn(doc, targets.map((r) => all[r.page]!.node));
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
  cleanDocument(doc, targets.length > 0);
  return targets.length;
}

/** Form fields whose boxes were on the pages being replaced go, value and all; fields with boxes elsewhere stay. */
function dropFieldsOn(doc: PDFDocument, nodes: PDFDict[]): void {
  const ctx = doc.context;
  const acro = doc.catalog.lookup(N('AcroForm'));
  if (!(acro instanceof PDFDict)) return;
  acro.delete(N('XFA')); // XFA repeats every field's value as XML
  const gone = new Set<string>();
  for (const n of nodes) {
    const annots = n.lookup(N('Annots'));
    if (annots instanceof PDFArray) for (const a of annots.asArray()) if (a instanceof PDFRef) gone.add(a.tag);
  }
  const prune = (list: PDFArray) => {
    for (let i = list.size() - 1; i >= 0; i--) {
      const ref = list.get(i);
      if (ref instanceof PDFRef && gone.has(ref.tag)) { list.remove(i); continue; }
      const field = ctx.lookup(ref);
      const kids = field instanceof PDFDict ? field.lookup(N('Kids')) : undefined;
      if (kids instanceof PDFArray) {
        prune(kids);
        if (kids.size() === 0) list.remove(i);
      }
    }
  };
  const fields = acro.lookup(N('Fields'));
  if (fields instanceof PDFArray) prune(fields);
  if (!(fields instanceof PDFArray) || fields.size() === 0) doc.catalog.delete(N('AcroForm'));
}

const isJavaScript = (action: PDFObject | undefined, ctx: PDFDocument['context']) => {
  const a = action instanceof PDFRef ? ctx.lookup(action) : action;
  return a instanceof PDFDict && a.get(N('S')) === N('JavaScript');
};

/** The data a reader doesn't show: properties, metadata, attachments, scripts, app data; tags once a page is a picture. */
function cleanDocument(doc: PDFDocument, pagesReplaced: boolean): void {
  const ctx = doc.context;
  const info = ctx.lookup(ctx.trailerInfo.Info);
  if (info instanceof PDFDict) for (const key of info.keys()) info.delete(key);
  const cat = doc.catalog;
  // AF lists attached files a second time (PDF 2.0, PDF/A-3); Collection makes a portfolio of them.
  for (const key of ['Metadata', 'AA', 'PieceInfo', 'Threads', 'SpiderInfo', 'AF', 'Collection']) cat.delete(N(key));
  if (isJavaScript(cat.get(N('OpenAction')), ctx)) cat.delete(N('OpenAction'));
  if (pagesReplaced) {
    // Tags point into the old page content, and alt text can repeat what was redacted.
    cat.delete(N('StructTreeRoot'));
    cat.delete(N('MarkInfo'));
  }
  const names = cat.lookup(N('Names'));
  if (names instanceof PDFDict) {
    names.delete(N('EmbeddedFiles'));
    names.delete(N('JavaScript'));
  }
  // XMP can also ride on pictures, fonts and forms.
  for (const [, o] of ctx.enumerateIndirectObjects()) {
    if (o instanceof PDFStream && o.dict.get(N('Type')) !== N('Metadata')) o.dict.delete(N('Metadata'));
  }
  const pageKeys = ['PieceInfo', 'Thumb', 'Metadata', 'AA', 'AF', ...(pagesReplaced ? ['StructParents'] : [])];
  for (const page of doc.getPages()) {
    const node = page.node;
    for (const key of pageKeys) node.delete(N(key));
    const annots = node.lookup(N('Annots'));
    if (!(annots instanceof PDFArray)) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const a = annots.lookup(i);
      if (!(a instanceof PDFDict)) continue;
      const sub = a.get(N('Subtype'));
      // Attached files and media are data in their own right.
      if ([N('FileAttachment'), N('Sound'), N('Movie'), N('RichMedia'), N('3D')].includes(sub as PDFName)) { annots.remove(i); continue; }
      a.delete(N('AA'));
      if (isJavaScript(a.get(N('A')), ctx)) a.delete(N('A'));
    }
  }
  // Scripts also sit on form fields (calculate, format, keystroke) and on bookmarks.
  const unscript = (d: PDFDict) => {
    d.delete(N('AA'));
    if (isJavaScript(d.get(N('A')), ctx)) d.delete(N('A'));
  };
  const seen = new Set<PDFDict>();
  const walk = (o: PDFObject | undefined, kids: string[], depth = 0) => {
    const d = o instanceof PDFRef ? ctx.lookup(o) : o;
    if (!(d instanceof PDFDict) || seen.has(d) || depth > 64) return;
    seen.add(d);
    unscript(d);
    for (const k of kids) {
      const v = d.lookup(N(k));
      if (v instanceof PDFArray) for (let i = 0; i < v.size(); i++) walk(v.get(i), kids, depth + 1);
      else if (v instanceof PDFDict) walk(v, kids, depth + 1);
    }
  };
  const acro = cat.lookup(N('AcroForm'));
  const fields = acro instanceof PDFDict ? acro.lookup(N('Fields')) : undefined;
  if (fields instanceof PDFArray) for (let i = 0; i < fields.size(); i++) walk(fields.get(i), ['Kids']);
  // Bookmarks: each item, its first child and its next sibling.
  const outlines = cat.lookup(N('Outlines'));
  if (outlines instanceof PDFDict) {
    const items: PDFDict[] = [];
    const collect = (o: PDFObject | undefined, depth: number) => {
      let d = o instanceof PDFRef ? ctx.lookup(o) : o;
      for (let n = 0; d instanceof PDFDict && !seen.has(d) && n < 100_000 && depth < 64; n++) {
        seen.add(d);
        items.push(d);
        collect(d.get(N('First')), depth + 1);
        const next = d.get(N('Next'));
        d = next instanceof PDFRef ? ctx.lookup(next) : next;
      }
    };
    collect(outlines.get(N('First')), 0);
    items.forEach(unscript);
  }
}
