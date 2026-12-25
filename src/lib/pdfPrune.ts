// Keeping removed pages OUT of a file built from a subset of pages (Delete,
// Extract, Split), and out of a file whose pages were redacted. pdf-lib's
// copyPages() copies everything a kept page can reach, and a page can reach
// content it does not show:
//   • a link to another page carries that whole page along;
//   • a form widget's field can list widgets on other pages (and those pages);
//   • a resource dictionary shared by all pages carries every page's images;
//   • a reply-to or thread reference points into other pages.
// sanitizeForCopy() cuts those paths in a throwaway source document before
// copying, and resolvePageLinks() reconnects links whose target page WAS kept.
// What cannot be cleaned (a content stream that cannot be decoded) is reported
// so the interface can say so. Deleting pages remains no substitute for
// redaction, and the copy says so; this removes the known carriers.
// dropUnseen() takes what no page shows out of a file that stays whole, in
// Redact and in a clean copy (pdfHidden).
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
  type PDFObject,
  type PDFPage,
} from '@cantoo/pdf-lib';
import { flattenForm } from './formDraw';

const N = (s: string) => PDFName.of(s);
const PLACEHOLDER = 'DocLabPage-';
const RESOURCE_KINDS = ['XObject', 'Font', 'ExtGState', 'ColorSpace', 'Pattern', 'Shading', 'Properties'];

function asDict(doc: PDFDocument, v: PDFObject | undefined): PDFDict | undefined {
  const o = v instanceof PDFRef ? doc.context.lookup(v) : v;
  return o instanceof PDFDict ? o : undefined;
}
function asArray(doc: PDFDocument, v: PDFObject | undefined): PDFArray | undefined {
  const o = v instanceof PDFRef ? doc.context.lookup(v) : v;
  return o instanceof PDFArray ? o : undefined;
}
function streamDict(o: PDFObject | undefined): PDFDict | undefined {
  return o instanceof PDFStream ? o.dict : undefined;
}

// A name can be written in several ways ("/A#20b" has a space in it), and the
// content and the resources needn't use the same one: compare what it says.
const latin = new TextDecoder('latin1');
function nameText(n: PDFName): string {
  const written = n.asString();
  return written.includes('#') ? latin.decode(n.asBytes()) : written.slice(1);
}

/** Add every /Name token in a content stream to `names` (over-inclusive on purpose). */
function addNames(names: Set<string>, bytes: Uint8Array): void {
  for (const m of latin.decode(bytes).matchAll(/\/([^\0\t\n\f\r /[\]()<>{}%]+)/g)) {
    names.add(m[1]!.replace(/#([\da-f]{2})/gi, (_, hex: string) => latin.decode(Uint8Array.of(parseInt(hex, 16)))));
  }
}

function decodeStream(doc: PDFDocument, v: PDFObject | undefined): Uint8Array | null {
  const o = v instanceof PDFRef ? doc.context.lookup(v) : v;
  try {
    if (o instanceof PDFRawStream) return decodePDFRawStream(o).decode();
    // Streams pdf-lib created itself (e.g. by flattening form fields) are not
    // raw; they can hand back their uncompressed operators directly.
    const made = o as unknown as { getUnencodedContents?: () => Uint8Array };
    if (o instanceof PDFStream && typeof made.getUnencodedContents === 'function') return made.getUnencodedContents();
    return null;
  } catch {
    return null;
  }
}

/** Content that can have resources of its own: the dictionary they are in, and its streams. */
interface Drawing { owner: PDFDict; content: PDFObject[] }

const annotsOf = (doc: PDFDocument, page: PDFPage): PDFDict[] =>
  (asArray(doc, page.node.get(N('Annots')))?.asArray() ?? []).flatMap((a) => asDict(doc, a) ?? []);

/** How an annotation looks. Each of /N, /D and /R is one stream, or a dictionary of streams (one per state). */
function looksOf(doc: PDFDocument, annot: PDFDict): Drawing[] {
  const ap = asDict(doc, annot.get(N('AP')));
  const all = ['N', 'D', 'R'].flatMap((key) => {
    const v = ap?.get(N(key));
    return asDict(doc, v)?.values() ?? (v ? [v] : []);
  });
  return all.flatMap((look) => {
    const owner = streamDict(look instanceof PDFRef ? doc.context.lookup(look) : look);
    return owner ? [{ owner, content: [look] }] : [];
  });
}

/** What a page shows. Comments and fields that have no resources of their own find here what they name. */
function contentOf(doc: PDFDocument, page: PDFPage): Drawing {
  const c = page.node.get(N('Contents'));
  const own = c ? (asArray(doc, c)?.asArray() ?? [c]) : [];
  const looks = annotsOf(doc, page).flatMap((a) => looksOf(doc, a)).filter((look) => !asDict(doc, look.owner.get(N('Resources'))));
  return { owner: page.node, content: [...own, ...looks.flatMap((look) => look.content)] };
}

/**
 * The content that comes along with an entry of a resource dictionary: a form
 * XObject or a tiling pattern is one itself, a graphics state can have one as
 * its soft mask, and in some fonts (Type 3) every letter is one.
 */
function drawingsIn(doc: PDFDocument, kind: string, entry: PDFObject): Drawing[] {
  const one = (v: PDFObject | undefined): Drawing[] => {
    const owner = streamDict(v instanceof PDFRef ? doc.context.lookup(v) : v);
    return v && owner && (owner.get(N('Subtype')) === N('Form') || owner.get(N('PatternType'))) ? [{ owner, content: [v] }] : [];
  };
  if (kind === 'XObject' || kind === 'Pattern') return one(entry);
  if (kind === 'ExtGState') return one(asDict(doc, asDict(doc, entry)?.get(N('SMask')))?.get(N('G')));
  const font = kind === 'Font' ? asDict(doc, entry) : undefined;
  return font?.get(N('Subtype')) === N('Type3') ? [{ owner: font, content: asDict(doc, font.get(N('CharProcs')))?.values() ?? [] }] : [];
}

/** What pruneResources() remembers while it goes through the pages of a file. */
class Seen {
  owners = new Set<PDFDict>();
  /** `out`: entries that content which can't be read doesn't get, as a redacted page showed them. */
  constructor(private doc: PDFDocument, readonly out: ReadonlySet<PDFObject> = new Set()) {}
  private used = new Map<PDFDict, Set<string> | null>();
  /** The names a drawing's content uses; null when some of it can't be decoded. */
  names({ owner, content }: Drawing): Set<string> | null {
    let names = this.used.get(owner);
    if (names === undefined) {
      names = new Set<string>();
      for (const stream of content) {
        const bytes = decodeStream(this.doc, stream);
        if (!bytes) { names = null; break; }
        addNames(names, bytes);
      }
      this.used.set(owner, names);
    }
    return names;
  }
  /** The entries of a resource dictionary by what their names say: in many files one serves every page. */
  private named = new Map<PDFDict, Map<string, [PDFName, PDFObject]>>();
  entries(d: PDFDict): Map<string, [PDFName, PDFObject]> {
    let known = this.named.get(d);
    if (!known) this.named.set(d, (known = new Map(d.entries().map((e) => [nameText(e[0]), e]))));
    return known;
  }
}

/**
 * Give a drawing (a page, or one on a page) its own /Resources holding only
 * the names its content uses of `resources`, then do the same inside every
 * drawing it still uses. Returns false when some content could not be decoded
 * (that resource dictionary is then left whole, but for what is `out`).
 */
function pruneResources(doc: PDFDocument, drawing: Drawing, resources: PDFDict | undefined, seen: Seen): boolean {
  if (seen.owners.has(drawing.owner)) return true;
  seen.owners.add(drawing.owner);
  if (!resources) return true;
  const used = new Set(['DefaultGray', 'DefaultRGB', 'DefaultCMYK']); // these count without being named: they say what plain grey, RGB and CMYK are
  let ok = true;
  let unread = false; // content that can't be read could use anything
  const use = (d: Drawing) => {
    const names = seen.names(d);
    if (names) names.forEach((name) => used.add(name));
    else unread = true;
  };
  use(drawing);
  // Older files have drawings without resources, which find what they name here.
  const lists = ['XObject', 'Pattern', 'ExtGState', 'Font'].flatMap((kind) => {
    const category = asDict(doc, resources.get(N(kind)));
    return category ? [{ kind, entries: seen.entries(category) }] : [];
  });
  for (const name of used) { // also goes through the names added on the way
    for (const { kind, entries } of lists) {
      const entry = entries.get(name)?.[1];
      if (!entry) continue;
      for (const d of drawingsIn(doc, kind, entry)) if (!asDict(doc, d.owner.get(N('Resources')))) use(d);
    }
  }
  const fresh = doc.context.obj({}) as PDFDict;
  for (const [key, value] of resources.entries()) {
    const kind = nameText(key);
    if (!RESOURCE_KINDS.includes(kind)) { fresh.set(key, value); continue; }
    const category = asDict(doc, value);
    if (!category) continue;
    const kept = doc.context.obj({}) as PDFDict;
    const entries = seen.entries(category);
    for (const text of unread ? entries.keys() : used) {
      const [name, entry] = entries.get(text) ?? [];
      if (!name || !entry || (!used.has(text) && seen.out.has(entry))) continue;
      kept.set(name, entry);
      for (const d of drawingsIn(doc, kind, entry)) ok = pruneResources(doc, d, asDict(doc, d.owner.get(N('Resources'))), seen) && ok;
    }
    if (kept.entries().length) fresh.set(key, kept);
  }
  drawing.owner.set(N('Resources'), fresh);
  return ok && !unread;
}

/** The same for how an annotation looks: appearance streams can share a big resource dictionary too. */
function pruneLooks(doc: PDFDocument, annot: PDFDict, seen: Seen): boolean {
  let ok = true;
  for (const look of looksOf(doc, annot)) ok = pruneResources(doc, look, asDict(doc, look.owner.get(N('Resources'))), seen) && ok;
  return ok;
}

/** The page ref a destination array starts with, if any. */
function destOf(doc: PDFDocument, annot: PDFDict): { holder: PDFDict; key: PDFName; dest: PDFArray } | null {
  const direct = asArray(doc, annot.get(N('Dest')));
  if (direct) return { holder: annot, key: N('Dest'), dest: direct };
  const action = asDict(doc, annot.get(N('A')));
  if (action && action.get(N('S')) === N('GoTo')) {
    const d = asArray(doc, action.get(N('D')));
    if (d) return { holder: action, key: N('D'), dest: d };
  }
  return null;
}

/**
 * Prepare `src` (a throwaway copy) so copying pages `keep` from it brings
 * nothing else along. Returns warnings for pages that could not be cleaned.
 */
export function sanitizeForCopy(src: PDFDocument, keep: Iterable<number>): string[] {
  const warnings: string[] = [];
  const pages = src.getPages();
  const indexOfRef = new Map(pages.map((p, i) => [p.ref.toString(), i]));
  // 1. Form fields: flatten them into the page content (the copy path cannot
  //    keep a working form anyway), so no field chain links pages together.
  //    Answers without a drawing need drawMissing() before this.
  try {
    flattenForm(src);
  } catch {
    // Fall back to detaching widgets from their fields.
    for (const p of pages) for (const a of p.node.Annots()?.asArray() ?? []) asDict(src, a)?.delete(N('Parent'));
  }
  const seen = new Seen(src);
  for (const i of new Set(keep)) {
    const page = pages[i];
    if (!page) continue;
    page.node.delete(N('B')); // article threads
    const annots = page.node.Annots();
    for (const ref of annots?.asArray() ?? []) {
      const a = asDict(src, ref);
      if (!a) continue;
      a.delete(N('P')); // optional back-pointer, may name another page
      a.delete(N('IRT')); // reply-to: may point at a comment on a removed page
      const d = destOf(src, a);
      const target = d?.dest.get(0);
      if (d && target instanceof PDFRef) {
        const ti = indexOfRef.get(target.toString());
        // A placeholder now; resolvePageLinks() points it at the copied page,
        // or drops the link if that page was not kept.
        if (ti !== undefined) d.dest.set(0, N(PLACEHOLDER + ti));
        else d.holder.delete(d.key);
      }
      if (!pruneLooks(src, a, seen)) warnings.push(`page ${i + 1}: an annotation's appearance could not be checked`);
    }
    // 2. Resources: keep only the names this page's content uses. Resources()
    //    follows inheritance from intermediate page-tree nodes.
    if (!pruneResources(src, contentOf(src, page), page.node.Resources(), seen)) {
      warnings.push(`page ${i + 1}: its content could not be read, so its resources were left whole`);
    }
  }
  return warnings;
}

/** What `pages` show by name: pictures, drawings and the like. All they could show, when their content can't be read. */
export function shownBy(doc: PDFDocument, pages: PDFPage[]): Set<PDFObject> {
  const seen = new Seen(doc);
  const shown = new Set<PDFObject>();
  for (const page of pages) {
    const names = seen.names(contentOf(doc, page));
    const resources = asDict(doc, page.node.getInheritableAttribute(N('Resources')));
    for (const kind of ['XObject', 'Pattern', 'Properties']) {
      for (const [name, entry] of asDict(doc, resources?.get(N(kind)))?.entries() ?? []) if (!names || names.has(nameText(name))) shown.add(entry);
    }
  }
  return shown;
}

/** Pages that were taken out of the file and are in it all the same, as a bookmark or a link still leads there. */
export function strayPages(doc: PDFDocument): PDFDict[] {
  const pages = new Set<PDFObject>(doc.getPages().map((page) => page.node));
  return doc.context.enumerateIndirectObjects().flatMap(([, o]) => (o instanceof PDFDict && o.get(N('Type')) === N('Page') && !pages.has(o) ? [o] : []));
}

/** Every comment, link and box of a field that is on a page. */
export const onPages = (doc: PDFDocument): Set<PDFObject | undefined> => new Set(doc.getPages().flatMap((page) => annotsOf(doc, page)));

/** Tells of a field whether one of `boxes` is its own, or that of a field below it. */
export function fieldsWith(doc: PDFDocument, boxes: ReadonlySet<PDFObject | undefined>): (field: PDFDict) => boolean {
  const known = new Map<PDFDict, boolean>();
  const has = (field: PDFDict): boolean => {
    if (!known.has(field)) {
      known.set(field, boxes.has(field)); // also ends a field that is below itself
      if (kidsOf(doc, field).some((kid) => { const d = asDict(doc, kid); return !!d && has(d); })) known.set(field, true);
    }
    return known.get(field)!;
  };
  return has;
}
const kidsOf = (doc: PDFDocument, field: PDFDict | undefined) => asArray(doc, field?.get(N('Kids')))?.asArray() ?? [];

/**
 * Comments, and fields with their answers, that no page has. Many programs
 * leave them in the file when they take out a page, or a comment that others
 * reply to.
 */
export function strayNotes(doc: PDFDocument): Set<PDFObject> {
  const boxes = onPages(doc);
  const hasBox = fieldsWith(doc, boxes);
  const stray = new Set<PDFObject>();
  const add = (at: PDFObject | undefined) => {
    const d = asDict(doc, at);
    const type = d?.get(N('Type')); // in a damaged file, a page can be where a field should be
    if (at && d && (!type || type === N('Annot')) && !hasBox(d)) stray.add(at);
  };
  const form = asDict(doc, doc.catalog.get(N('AcroForm')));
  const drawsItself = !!form?.has(N('XFA')); // by a second copy of the form, whatever is on the pages
  for (const [ref, o] of doc.context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFDict) || !(o.get(N('Type')) === N('Annot') || (o.has(N('Rect')) && o.has(N('Subtype'))))) continue;
    const kind = o.get(N('Subtype'));
    if (kind === N('Widget') && drawsItself) continue;
    const comment = kind === N('Popup') ? asDict(doc, o.get(N('Parent'))) : o; // its window is often on no page itself
    if (comment && !boxes.has(comment)) add(ref);
  }
  const fields = new Set(drawsItself ? [] : asArray(doc, form?.get(N('Fields')))?.asArray());
  for (const field of fields) { // also goes through those added on the way
    add(field);
    for (const kid of kidsOf(doc, asDict(doc, field))) fields.add(kid);
  }
  for (const at of stray) add(asDict(doc, at)!.get(N('Parent'))); // a field the form doesn't list
  return stray;
}

/** Take every mention of these objects out of the file, so that nothing leads to them any more. */
export function forget(doc: PDFDocument, gone: ReadonlySet<PDFObject>): void {
  if (!gone.size) return;
  const todo: PDFObject[] = doc.context.enumerateIndirectObjects().map(([, o]) => (o instanceof PDFStream ? o.dict : o));
  const look = (v: PDFObject) => { if (v instanceof PDFDict || v instanceof PDFArray) todo.push(v); };
  for (let o = todo.pop(); o; o = todo.pop()) {
    if (o instanceof PDFDict) {
      for (const [key, v] of o.entries()) if (gone.has(v)) o.delete(key); else look(v);
    } else if (o instanceof PDFArray) {
      for (let i = o.size() - 1; i >= 0; i--) if (gone.has(o.get(i))) o.remove(i); else look(o.get(i));
    }
  }
}

/**
 * Take out what no page shows: pages, comments and answers that are left over,
 * and pictures. For those, every page gets a resource dictionary of its own,
 * with only what it uses: some programs write one for the whole file, and that
 * still has the pictures of a page that was redacted, or deleted long ago.
 * `out` is what redacted pages showed (shownBy): a page whose content can't be
 * read, so that nobody knows what it uses, doesn't get those. What is cut off
 * here goes with removeUnreachable().
 */
export function dropUnseen(doc: PDFDocument, out?: ReadonlySet<PDFObject>): void {
  for (const stray of strayPages(doc)) for (const key of stray.keys()) stray.delete(key);
  forget(doc, strayNotes(doc));
  const seen = new Seen(doc, out);
  const pages = doc.getPages();
  for (const page of pages) {
    for (const annot of annotsOf(doc, page)) pruneLooks(doc, annot, seen);
    pruneResources(doc, contentOf(doc, page), asDict(doc, page.node.getInheritableAttribute(N('Resources'))), seen);
  }
  // Every page has its own now, so nothing uses those higher up the page tree.
  const tree = new Set<PDFDict>();
  for (const { node } of pages) {
    for (let up = asDict(doc, node.get(N('Parent'))); up && !tree.has(up); up = asDict(doc, up.get(N('Parent')))) {
      tree.add(up);
      up.delete(N('Resources'));
    }
  }
  // A form's own are for the letters in its fields, but can be that same list.
  const form = asDict(doc, doc.catalog.get(N('AcroForm')));
  const all = asDict(doc, form?.get(N('DR')));
  if (!form || !all) return;
  const letters = all.clone(doc.context);
  for (const key of letters.keys()) if (!['Font', 'Encoding', 'ColorSpace', 'ProcSet'].includes(nameText(key))) letters.delete(key);
  form.set(N('DR'), letters);
  for (const font of asDict(doc, all.get(N('Font')))?.values() ?? []) {
    for (const d of drawingsIn(doc, 'Font', font)) pruneResources(doc, d, asDict(doc, d.owner.get(N('Resources'))), seen);
  }
}

/**
 * For a file copied WHOLE: only what would bring stray copies of its own pages
 * along. Links to its pages become placeholders (for resolvePageLinks), and
 * the optional back-pointers to pages (/P on annotations, /B article beads)
 * go. Forms, comment replies and resources are left as they are. Running it
 * again changes nothing.
 */
export function placeholderPageLinks(src: PDFDocument): void {
  const pages = src.getPages();
  const indexOfRef = new Map(pages.map((p, i) => [p.ref.toString(), i]));
  for (const page of pages) {
    page.node.delete(N('B'));
    for (const ref of page.node.Annots()?.asArray() ?? []) {
      const a = asDict(src, ref);
      if (!a) continue;
      a.delete(N('P'));
      const d = destOf(src, a);
      const target = d?.dest.get(0);
      const ti = target instanceof PDFRef ? indexOfRef.get(target.toString()) : undefined;
      if (d && ti !== undefined) d.dest.set(0, N(PLACEHOLDER + ti));
    }
  }
}

/**
 * After copying, point placeholder links at the copied pages. `outIndexFor`
 * gets the output page holding the link and the SOURCE index of the page it
 * targets, and returns the output page showing that page (the first copy when
 * it appears twice), or undefined; links to pages not kept are removed.
 */
export function resolvePageLinks(
  out: PDFDocument,
  outPages: PDFPage[],
  outIndexFor: (fromOutIndex: number, targetSrcIndex: number) => number | undefined,
): void {
  outPages.forEach((page, from) => {
    const annots = page.node.Annots();
    if (!annots) return;
    for (let k = annots.size() - 1; k >= 0; k--) {
      const ref = annots.get(k);
      const a = asDict(out, ref);
      const d = a ? destOf(out, a) : null;
      const first = d?.dest.get(0);
      if (!d || !(first instanceof PDFName)) continue;
      const text = nameText(first);
      if (!text.startsWith(PLACEHOLDER)) continue;
      const target = outIndexFor(from, Number(text.slice(PLACEHOLDER.length)));
      if (target !== undefined && outPages[target]) d.dest.set(0, outPages[target]!.ref);
      else {
        annots.remove(k);
        if (ref instanceof PDFRef) out.context.delete(ref);
      }
    }
  });
}
