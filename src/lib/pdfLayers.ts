// Copying pages into another file together with the settings of their layers
// ("optional content" in the PDF standard, ISO 32000, 8.11). A page only says
// which layer something is on. Which layers there are, and which of them start
// switched off, is written once for the whole file, in its catalog, and
// pdf-lib's copyPages() leaves that behind. Readers show a layer they find no
// settings for, so everything a map or a drawing kept hidden would appear.
import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFObjectCopier,
  PDFPage,
  PDFRef,
  PDFString,
  type PDFDocument,
  type PDFObject,
} from '@cantoo/pdf-lib';

const N = (s: string) => PDFName.of(s);
const isText = (o: PDFObject | undefined): boolean => o instanceof PDFString || o instanceof PDFHexString;
const itemsOf = (o: PDFObject | undefined): PDFObject[] => (o instanceof PDFArray ? o.asArray() : []);

/** Copy pages (0-based) of `from` into `to`, with the settings of the layers on them. The caller puts them in the page list. */
export async function copyPages(from: PDFDocument, to: PDFDocument, indices: number[]): Promise<PDFPage[]> {
  await from.flush();
  const copier = PDFObjectCopier.for(from.context, to.context);
  const all = from.getPages();
  const pages = indices.map((i) => {
    const node = copier.copy(all[i]!.node);
    return PDFPage.of(node, to.context.register(node), to);
  });
  // What became of each object it copied, which pdf-lib keeps to itself.
  carryLayers(from, to, (copier as unknown as { traversedObjects: Map<PDFObject, PDFObject> }).traversedObjects);
  return pages;
}

/** Everything a view can say: which layers are on, and how a reader lists them. */
const VIEW = ['Name', 'Creator', 'BaseState', 'ON', 'OFF', 'Intent', 'AS', 'Order', 'ListMode', 'RBGroups', 'Locked'];

/** Write the settings of the layers that came along into `to`. Those of layers that didn't are left out, names and all. */
function carryLayers(from: PDFDocument, to: PDFDocument, copies: Map<PDFObject, PDFObject>): void {
  const theirs = from.catalog.lookup(N('OCProperties'));
  if (!(theirs instanceof PDFDict) || !(theirs.lookup(N('D')) instanceof PDFDict)) return; // readers show everything then
  const layers = new Map<PDFObject, PDFObject>();
  for (const ref of itemsOf(theirs.lookup(N('OCGs')))) {
    const copy = ref instanceof PDFRef ? copies.get(ref) : undefined;
    if (copy && to.context.lookup(copy) instanceof PDFDict) layers.set(ref, copy);
  }
  if (layers.size === 0) return;
  const added = [...layers.values()];

  /** A setting with the layers in it replaced by their copies; nothing if it was only about layers that didn't come along. */
  const carried = (o: PDFObject | undefined, depth = 0): PDFObject | undefined => {
    if (o && layers.has(o)) return layers.get(o);
    const v = from.context.lookup(o);
    if (v instanceof PDFArray && depth < 12) { // deep enough for any list of layers, and a list that holds itself ends
      const list = v.asArray().map((x) => carried(x, depth + 1)).filter((x) => x !== undefined);
      return v.size() && list.every(isText) ? undefined : to.context.obj(list); // a heading alone is of no use
    }
    if (v instanceof PDFDict && v.has(N('Event'))) { // when to switch layers by themselves, such as for printing
      const OCGs = carried(v.get(N('OCGs')), depth + 1);
      return OCGs && to.context.obj({ Event: carried(v.get(N('Event'))), OCGs, Category: carried(v.get(N('Category'))) });
    }
    return v instanceof PDFName || isText(v) ? v : undefined;
  };
  const viewsOf = (doc: PDFDocument, o: PDFObject | undefined) => itemsOf(o).map((d) => doc.context.lookup(d)).filter((d) => d instanceof PDFDict);
  // The view a file starts with, and others it can be switched to.
  const [start, ...others] = [theirs.lookup(N('D'), PDFDict), ...viewsOf(from, theirs.lookup(N('Configs')))]
    .map((view) => to.context.obj(Object.fromEntries(VIEW.map((key) => [key, carried(view.get(N(key)))])))) as [PDFDict, ...PDFDict[]];

  const ours = to.catalog.lookup(N('OCProperties'));
  const first = ours instanceof PDFDict ? ours.lookup(N('D')) : undefined;
  if (!(ours instanceof PDFDict) || !(first instanceof PDFDict)) {
    to.catalog.set(N('OCProperties'), to.context.obj({ OCGs: added, D: start, ...(others.length ? { Configs: others } : {}) }));
    return;
  }

  // `to` has layers already. Every view keeps to what it says of its own
  // file's layers, and has the other file's as that file starts. In Chrome that
  // is with the first of the other views that says it is for viewing, if any.
  const inChrome = others.find((view) => {
    const intent = view.lookup(N('Intent'));
    return [intent, ...itemsOf(intent)].some((i) => i === N('View') || i === N('All'));
  }) ?? start;
  const append = (d: PDFDict, key: string, items: PDFObject[]) => {
    if (items.length) d.set(N(key), to.context.obj([...itemsOf(d.lookup(N(key))), ...items])); // a new list, since the old one may serve several keys
  };
  const follow = (view: PDFDict, like: PDFDict, list: PDFObject[]) => {
    const [on, off] = [new Set(itemsOf(like.lookup(N('ON')))), new Set(itemsOf(like.lookup(N('OFF'))))];
    const isOff = (layer: PDFObject) => off.has(layer) || (like.lookup(N('BaseState')) === N('OFF') && !on.has(layer));
    append(view, 'ON', list.filter((layer) => !isOff(layer)));
    append(view, 'OFF', list.filter(isOff));
  };
  for (const view of others) follow(view, first, itemsOf(ours.lookup(N('OCGs'))));
  for (const view of viewsOf(to, ours.lookup(N('Configs')))) if (view !== first) follow(view, inChrome, added);
  follow(first, start, added);
  for (const key of ['AS', 'Order', 'RBGroups', 'Locked']) append(first, key, itemsOf(start.lookup(N(key))));
  append(ours, 'OCGs', added);
  append(ours, 'Configs', others);
}
