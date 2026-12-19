// Keeping removed pages OUT of a file built from a subset of pages (Delete,
// Extract, Split). pdf-lib's copyPages() copies everything a kept page can
// reach, and a page can reach content it does not show:
//   • a link to another page carries that whole page along;
//   • a form widget's field can list widgets on other pages (and those pages);
//   • a resource dictionary shared by all pages carries every page's images;
//   • a reply-to or thread reference points into other pages.
// sanitizeForCopy() cuts those paths in a throwaway source document before
// copying, and resolvePageLinks() reconnects links whose target page WAS kept.
// What cannot be cleaned (a content stream that cannot be decoded) is reported
// so the interface can say so. Deleting pages remains no substitute for
// redaction, and the copy says so; this removes the known carriers.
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

/** Every /Name token in a content stream (over-inclusive on purpose). */
function namesIn(bytes: Uint8Array): Set<string> {
  const text = new TextDecoder('latin1').decode(bytes);
  const out = new Set<string>();
  for (const m of text.matchAll(/\/([^\s/\[\]()<>{}%]+)/g)) out.add(m[1]!);
  return out;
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
const nameText = (n: PDFName) => n.asString().slice(1);

/**
 * Give `owner` (a page, form XObject or tiling pattern) its own /Resources
 * holding only the names its `content` uses, then do the same inside every
 * form XObject and tiling pattern it still uses. Returns false when some
 * content could not be decoded (that resource dictionary is then left whole).
 */
function pruneResources(
  doc: PDFDocument,
  owner: PDFDict,
  resources: PDFDict | undefined,
  content: Uint8Array[] | null,
  seen: Set<PDFDict>,
): boolean {
  if (seen.has(owner)) return true;
  seen.add(owner);
  if (!resources) return true;
  if (!content) return false;
  const used = new Set<string>();
  for (const c of content) for (const n of namesIn(c)) used.add(n);
  const fresh = doc.context.obj({}) as PDFDict;
  let ok = true;
  for (const [key, value] of resources.entries()) {
    const kind = nameText(key);
    if (!RESOURCE_KINDS.includes(kind)) { fresh.set(key, value); continue; }
    const category = asDict(doc, value);
    if (!category) continue;
    const kept = doc.context.obj({}) as PDFDict;
    for (const [name, entry] of category.entries()) {
      if (!used.has(nameText(name))) continue;
      kept.set(name, entry);
      // Form XObjects and tiling patterns are content with resources of their own.
      if (kind === 'XObject' || kind === 'Pattern') {
        const target = entry instanceof PDFRef ? doc.context.lookup(entry) : entry;
        const d = streamDict(target);
        if (d && (d.get(N('Subtype')) === N('Form') || d.get(N('PatternType')))) {
          const inner = decodeStream(doc, entry);
          ok = pruneResources(doc, d, asDict(doc, d.get(N('Resources'))), inner ? [inner] : null, seen) && ok;
        }
      }
    }
    if (kept.entries().length) fresh.set(key, kept);
  }
  owner.set(N('Resources'), fresh);
  return ok;
}

function pageContents(doc: PDFDocument, page: PDFPage): Uint8Array[] | null {
  const c = page.node.get(N('Contents'));
  if (!c) return [];
  const arr = asArray(doc, c);
  const parts = arr ? arr.asArray() : [c];
  const out: Uint8Array[] = [];
  for (const p of parts) {
    const bytes = decodeStream(doc, p);
    if (!bytes) return null;
    out.push(bytes);
  }
  return out;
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
  try {
    const acro = asDict(src, src.catalog.get(N('AcroForm')));
    if (acro && (asArray(src, acro.get(N('Fields')))?.size() ?? 0) > 0) src.getForm().flatten({ updateFieldAppearances: false });
  } catch {
    // Fall back to detaching widgets from their fields.
    for (const p of pages) for (const a of p.node.Annots()?.asArray() ?? []) asDict(src, a)?.delete(N('Parent'));
  }
  const seen = new Set<PDFDict>();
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
      // Appearance streams can share a big resource dictionary too. Each of
      // /N, /D, /R is one stream or a dictionary of streams (one per state).
      const ap = asDict(src, a.get(N('AP')));
      for (const key of ['N', 'D', 'R']) {
        const v = ap?.get(N(key));
        if (!v) continue;
        const resolved = v instanceof PDFRef ? src.context.lookup(v) : v;
        const streams: PDFObject[] =
          resolved instanceof PDFStream ? [v] : resolved instanceof PDFDict ? resolved.entries().map(([, x]) => x) : [];
        for (const sref of streams) {
          const dict = streamDict(sref instanceof PDFRef ? src.context.lookup(sref) : sref);
          if (!dict) continue;
          const bytes = decodeStream(src, sref);
          if (!pruneResources(src, dict, asDict(src, dict.get(N('Resources'))), bytes ? [bytes] : null, seen)) {
            warnings.push(`page ${i + 1}: an annotation's appearance could not be checked`);
          }
        }
      }
    }
    // 2. Resources: keep only the names this page's content uses. Resources()
    //    follows inheritance from intermediate page-tree nodes.
    if (!pruneResources(src, page.node, page.node.Resources(), pageContents(src, page), seen)) {
      warnings.push(`page ${i + 1}: its content could not be read, so its resources were left whole`);
    }
  }
  return warnings;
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
