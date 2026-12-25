// Every tool opens a PDF with this, so that a page has one number. pdf.js shows
// the pages that people pick, pdf-lib changes them, and each counts for itself.
// pdf-lib leaves out a page that isn't labelled as one, which happens in files
// that are slightly damaged; pdf.js, like other readers, does not. Every page
// after it then had a lower number in pdf-lib, and a tool would have turned,
// deleted or redacted the page next to the one that was picked.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFPageLeaf, PDFPageTree, PDFRef, type LoadOptions, type PDFObject } from '@cantoo/pdf-lib';

const N = (s: string) => PDFName.of(s);

/** Read a file. pdf-lib would change its properties right away; that is off here. */
export async function loadPdf(bytes: ArrayBuffer | Uint8Array, options: LoadOptions = {}): Promise<PDFDocument> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ...options });
  labelPages(doc);
  return doc;
}

/** Label everything in the page tree by the rule pdf.js goes by: what has no list of pages below it is a page. */
function labelPages({ context, catalog }: PDFDocument): void {
  const seen = new Set<PDFObject>();
  /** Put the entry `at` right, and all below it. Gives a reference to it, as some files have a page itself in the list. */
  const label = (at: PDFObject): PDFObject => {
    const found = context.lookup(at);
    if (!(found instanceof PDFDict)) return at;
    const isPage = found.lookup(N('Type')) === N('Page') || !found.has(N('Kids'));
    const Kind = isPage ? PDFPageLeaf : PDFPageTree;
    const ref = at instanceof PDFRef ? at : context.nextRef();
    const node = found instanceof Kind ? found : Kind.fromMapWithContext(found.asMap(), context);
    if (node !== found) node.set(N('Type'), N(isPage ? 'Page' : 'Pages'));
    if (node !== found || ref !== at) context.assign(ref, node);
    const kids = isPage || seen.has(node) ? undefined : node.lookup(N('Kids'));
    seen.add(node);
    if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) kids.set(i, label(kids.get(i)));
    return ref;
  };
  const top = catalog.get(N('Pages'));
  const tree = context.lookup(top);
  if (top && tree instanceof PDFDict && tree.has(N('Kids'))) catalog.set(N('Pages'), label(top));
}
