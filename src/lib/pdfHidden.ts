// What a PDF holds beside its pages: its properties (title, author, programs,
// dates) and the second copy of them in XMP, the notes inside its pictures,
// the names on its comments, paths on somebody's computer, data programs keep
// for themselves, attached files, scripts, signatures and earlier versions.
// describeHidden() lists them for the Hidden data tool and takeOut() removes
// the kinds that were ticked, each with a function of its own that Redact
// uses too. The list and the removal ask the same questions of each
// dictionary in the file, so what the list names is what goes, and takeOut()
// makes the list again at the end to be sure. Runs in the PDF worker and in
// Node tests.
import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  decodePDFRawStream,
  type PDFDocument,
  type PDFObject,
  type PDFPage,
} from '@cantoo/pdf-lib';
import { engineText } from './engineText';
import { removeUnreachable } from './pdfCompress';
import { dropPictureNotes, photoIn } from './pdfPictures';
import { dropUnseen, strayNotes, strayPages } from './pdfPrune';
import { photoNotes, withoutNotesJp2 } from './photoNotes';
import { xmpList, xmpOne, xmpSteps, xmpText } from './xmp';

/** What can be taken out one by one. The properties are a choice of their own (CleanOpts.properties). */
export const HIDDEN_KINDS = ['pictures', 'comments', 'paths', 'appData', 'signatures', 'files', 'scripts'] as const;
export type HiddenKind = (typeof HIDDEN_KINDS)[number];

/** One kind: how many there are, and names that tell which: people, files, programs or paths. */
export interface Found { count: number; names: string[] }

export interface HiddenData extends Record<HiddenKind, Found> {
  /** False when the file has no properties at all, listed here or not. */
  properties: boolean;
  title: string;
  author: string;
  subject: string;
  keywords: string;
  /** The programs that made and saved it. */
  programs: string[];
  /** ISO dates in the file's own time, such as "2026-03-03T14:02:12+01:00", or ''. */
  created: string;
  changed: string;
  /** Properties outside the standard ones, such as the company Word writes. */
  others: { name: string; value: string }[];
  /** Steps in the editing history some programs keep. */
  history: number;
  /** What the notes in pictures say. `pictures.names` has the people. */
  places: [number, number][];
  cameras: string[];
  serials: string[];
  /** When the first and the last picture were taken. */
  taken: string[];
  /** Pages with a small picture of how they once looked. */
  thumbnails: number;
  /** Layers that are switched off, and pages with something cut off: both stay, as only Redact takes out what a page hides. */
  layersOff: string[];
  cropped: number;
  /** What a copy never has: earlier versions of the file, pages that were taken out of it, and answers, comments and pictures no page shows. */
  versions: number;
  oldPages: number;
  oldNotes: number;
  unshown: number;
}

export interface CleanOpts {
  /** What to write as the properties; without it the copy has none. */
  properties?: { title: string; author: string; subject: string; keywords: string; keepRest: boolean };
  remove: HiddenKind[];
}

const N = (s: string) => PDFName.of(s);
const METADATA = N('Metadata');
const TYPE = N('Type');
const SUBTYPE = N('Subtype');
const PIECE_INFO = N('PieceInfo');
const THUMB = N('Thumb');
const ACTION = N('S'); // what kind of action a dictionary is
const JAVASCRIPT = N('JavaScript');
const EMBEDDED = N('EF');
const VALUE = N('V');

/** A name's or a string's text; '' for anything else, and for text that can't be read. */
export function text(o: PDFObject | undefined): string {
  try {
    if (o instanceof PDFString || o instanceof PDFHexString || o instanceof PDFName) return o.decodeText().replace(/\0/g, '').trim();
  } catch {
    /* unreadable */
  }
  return '';
}
const dictOf = (o: PDFObject | undefined): PDFDict | undefined => (o instanceof PDFDict ? o : undefined);
const itemsOf = (o: PDFObject | undefined): PDFObject[] => (o instanceof PDFArray ? o.asArray() : []);
/** Bytes as text with one character for each, to look for words in them. */
const latin = new TextDecoder('latin1');

/** Visit every dictionary in the file, those inside other objects included; `stream` is set for a stream's own. */
export function eachDict(doc: PDFDocument, visit: (d: PDFDict, stream?: PDFStream) => void): void {
  const todo: PDFObject[] = [];
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    todo.push(object);
    for (let o = todo.pop(); o; o = todo.pop()) {
      const stream = o instanceof PDFStream ? o : undefined;
      const d = stream?.dict ?? o;
      if (d instanceof PDFDict) {
        visit(d, stream);
        for (const [, v] of d.entries()) if (v instanceof PDFDict || v instanceof PDFArray) todo.push(v);
      } else if (d instanceof PDFArray) {
        for (const v of d.asArray()) if (v instanceof PDFDict || v instanceof PDFArray) todo.push(v);
      }
    }
  }
}

// ---------- Adobe's copy of a form ----------

/** Forms made with Adobe LiveCycle have a second copy of themselves in XML (XFA). It repeats the file's properties, and has scripts of its own. */
const XFA_PROPERTIES = /<(?:\w+:)?xmpmeta\b[^]*?<\/(?:\w+:)?xmpmeta\s*>/g;
const XFA_SCRIPTS = /<(?:\w+:)?script\b(?:[^>]*\/>|[^]*?<\/(?:\w+:)?script\s*>)/g;

/** Every piece of that copy that `piece` matches; with `blank`, spaces take their place in the file. */
function inXfa(doc: PDFDocument, piece: RegExp, blank = false): Uint8Array[] {
  const ctx = doc.context;
  const copy = dictOf(doc.catalog.lookup(N('AcroForm')))?.get(N('XFA'));
  const parts = ctx.lookup(copy);
  const found: Uint8Array[] = [];
  for (const ref of parts instanceof PDFArray ? parts.asArray() : [copy]) {
    const stream = ctx.lookup(ref);
    if (!(ref instanceof PDFRef) || !(stream instanceof PDFRawStream)) continue;
    let xml: Uint8Array;
    try {
      xml = decodePDFRawStream(stream).decode().slice();
    } catch {
      continue; // unreadable, for form programs too
    }
    const places = [...latin.decode(xml).matchAll(piece)].map((m) => [m.index, m.index + m[0].length] as const);
    for (const [from, to] of places) found.push(xml.slice(from, to));
    if (!blank || !places.length) continue;
    for (const [from, to] of places) xml.fill(0x20, from, to);
    ctx.assign(ref, ctx.flateStream(xml));
  }
  return found;
}

// ---------- Properties ----------

const infoOf = (doc: PDFDocument) => dictOf(doc.context.lookup(doc.context.trailerInfo.Info));
const STANDARD = ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer', 'CreationDate', 'ModDate', 'Trapped'];

/** The XMP of the file, of a page or of a picture; '' without one. */
function xmpOf(d: PDFDict): string {
  const stream = d.lookup(METADATA);
  try {
    return stream instanceof PDFRawStream ? xmpText(decodePDFRawStream(stream).decode()) : '';
  } catch {
    return '';
  }
}

/** "D:20260303140212+01'00'", or an XMP date, as "2026-03-03T14:02:12+01:00"; '' when it isn't one. */
export function isoDate(s: string): string {
  const m = /^(?:D:)?(\d{4})-?(\d\d)?-?(\d\d)?(?:T?(\d\d):?(\d\d):?(\d\d)?[\d.]*(?:(Z)|([+-]\d\d)[:']?(\d\d)?)?)?/.exec(s.trim());
  if (!m) return '';
  const day = `${m[1]}-${m[2] ?? '01'}-${m[3] ?? '01'}`;
  return m[4] ? `${day}T${m[4]}:${m[5]}:${m[6] ?? '00'}${m[7] ?? (m[8] ? `${m[8]}:${m[9] ?? '00'}` : '')}` : day;
}

/** Remove the properties and the XMP, or write these and keep the rest of the old ones if asked. */
export function writeProperties(doc: PDFDocument, p?: CleanOpts['properties']): void {
  const ctx = doc.context;
  const old = infoOf(doc);
  doc.catalog.delete(METADATA);
  inXfa(doc, XFA_PROPERTIES, true);
  ctx.trailerInfo.Info = undefined;
  if (!p) return;
  const info = p.keepRest && old ? old.clone(ctx) : ctx.obj({});
  info.delete(N('AAPL:Keywords')); // the keywords once more, as a list, in files made on a Mac
  for (const [key, value] of [['Title', p.title], ['Author', p.author], ['Subject', p.subject], ['Keywords', p.keywords]] as const) {
    if (value.trim()) info.set(N(key), PDFHexString.fromText(value.trim()));
    else info.delete(N(key));
  }
  if (info.keys().length) ctx.trailerInfo.Info = ctx.register(info);
}

// ---------- Comments ----------

/** Annotations that say who made them, and when. Form fields and links use the same keys for something else. */
const COMMENTS = new Set(
  ['Text', 'FreeText', 'Line', 'Square', 'Circle', 'Polygon', 'PolyLine', 'Highlight', 'Underline', 'Squiggly', 'StrikeOut', 'Stamp', 'Caret', 'Ink', 'FileAttachment', 'Sound', 'Redact']
    .map(N) as (PDFObject | undefined)[],
);
const isComment = (d: PDFDict) => COMMENTS.has(d.lookup(SUBTYPE)) && d.has(N('Rect'));
const COMMENT_KEYS = ['T', 'M', 'CreationDate', 'NM'].map(N);
/** A comment's window; it can repeat the name. */
const isPopup = (d: PDFDict) => d.lookup(SUBTYPE) === N('Popup');
/** The status somebody gave a comment: a note of its own that no page shows. */
const isStatus = (d: PDFDict) => isComment(d) && d.has(N('StateModel'));

/** Take the names and dates off the comments; the comments themselves stay. */
function dropComments(doc: PDFDocument): void {
  eachDict(doc, (d) => {
    // Acrobat writes "Accepted set by Jane" into a status.
    if (isStatus(d)) for (const key of ['Contents', 'RC']) d.delete(N(key));
    if (isComment(d) || isPopup(d)) for (const key of COMMENT_KEYS) d.delete(key);
    // Links and form fields have dates and identifiers as well.
    else if (d.has(SUBTYPE) && d.has(N('Rect'))) for (const key of ['M', 'NM']) d.delete(N(key));
  });
}

// ---------- Actions ----------

/** The keys under which a dictionary holds an action that `test` picks out, by itself or in a list of what comes next. */
export function actionsIn(d: PDFDict, test: (action: PDFDict, key: PDFName) => boolean): PDFName[] {
  return d.entries().flatMap(([key, v]) => {
    const value = d.context.lookup(v);
    const all = key === N('Next') ? [value, ...itemsOf(value).map((item) => d.context.lookup(item))] : [value];
    return all.some((o) => o instanceof PDFDict && test(o, key)) ? [key] : [];
  });
}

/** An action that is a script, or that has one: those that play a film can. */
const isScript = (d: PDFDict) => d.get(ACTION) === JAVASCRIPT || (d.get(ACTION) instanceof PDFName && d.has(N('JS')));
/** The moments at which a page, a field or the file can do something by itself: when it is opened, printed, changed … */
const MOMENTS = new Set(['E', 'X', 'D', 'U', 'Fo', 'Bl', 'PO', 'PC', 'PV', 'PI', 'O', 'C', 'K', 'F', 'V', 'WC', 'WS', 'DS', 'WP', 'DP'].map(N));
/** The actions under `key` that need no click. (A font or a graphics state may be called AA too.) */
function automatic(key: PDFName, d: PDFDict): PDFDict[] {
  if (key === N('AA')) return d.keys().every((k) => MOMENTS.has(k) && d.lookup(k) instanceof PDFDict) ? d.keys().map((k) => d.lookup(k, PDFDict)) : [];
  // Going to a page is how a file says where to open; anything else is an action.
  return key === N('OpenAction') && d.has(ACTION) && d.get(ACTION) !== N('GoTo') ? [d] : [];
}

/** Remove every script, and whatever else runs without a click; pages and drawings that only a script can bring up go too. */
export function dropScripts(doc: PDFDocument): void {
  const names = dictOf(doc.catalog.lookup(N('Names')));
  for (const key of ['JavaScript', 'Templates', 'AP']) names?.delete(N(key));
  inXfa(doc, XFA_SCRIPTS, true);
  eachDict(doc, (d) => {
    for (const key of actionsIn(d, (action, k) => isScript(action) || automatic(k, action).length > 0)) d.delete(key);
  });
}

// ---------- Paths ----------

/** A full path as links and attached files have it: "file:///C:/Users/jane/", "\\server\share\", or PDF's own "/C/Users/jane/". */
const FULL_PATH = /^(?:file:|\\\\|\/|[a-z]:[\\/])/i;
/**
 * The folders in front of a file name at the end of a text. Older versions of
 * Word describe a picture as "Description: C:\Users\jane\Pictures\x.jpg". A
 * formula such as "f:\mathbb{R}\to\mathbb{R}" is not a path.
 */
const FOLDERS = /(?:file:\/\/+|\b[a-z]:[\\/]|\/(?:Users|home)\/)(?:[^\\/:*?"<>|]+[\\/])*(?=[^\\/:*?"<>|]+\.\w{2,5}$)/i;
const fileOf = (path: string) => path.replace(/^.*[\\/]/, '').replace(/^(?:file:)+/i, '');
/** A path somewhere in the words a program is started with. */
const PATH_WITHIN = /file:|\\\\|\b[a-z]:[\\/]|\/(?:Users|home)\//i;

function readable(path: string): string {
  const plain = path.replace(/^file:\/*(?:localhost\/)?/i, '');
  try {
    return decodeURI(plain);
  } catch {
    return plain;
  }
}

const FILE_KEYS = ['UF', 'F', 'Unix', 'DOS', 'Mac'].map(N);
/** A web address that is a path on a computer instead; '' for any other. */
function localAddress(d: PDFDict, key: string): string {
  const address = text(d.lookup(N(key)));
  return /^(?:file:|\\\\|[a-z]:[\\/])/i.test(address) ? address : '';
}
/** The path a link or another action leads to, when it is one on a computer; '' otherwise. */
function pathOf(d: PDFDict): string {
  const kind = d.get(ACTION);
  if (!(kind instanceof PDFName)) return '';
  if (kind === N('URI')) return localAddress(d, 'URI');
  if (![N('Launch'), N('GoToR'), N('GoToE'), N('ImportData')].includes(kind)) return '';
  const windows = dictOf(d.lookup(N('Win')));
  const target = d.lookup(N('F')) ?? windows?.lookup(N('F'));
  const path = target instanceof PDFDict ? FILE_KEYS.map((k) => text(target.lookup(k))).find(Boolean) ?? '' : text(target);
  if (FULL_PATH.test(path)) return path;
  // What the program is started with, and the folder it starts in.
  return ['P', 'D'].map((key) => text(windows?.lookup(N(key)))).find((s) => PATH_WITHIN.test(s)) ?? '';
}

/** The names in one of the file's lists of things with a name, each with what it stands for. The list can be a tree. */
function namesIn(doc: PDFDocument, list: 'Dests' | 'EmbeddedFiles'): [name: PDFString | PDFHexString, target: PDFObject][] {
  const found: [PDFString | PDFHexString, PDFObject][] = [];
  const nodes = new Set([dictOf(dictOf(doc.catalog.lookup(N('Names')))?.lookup(N(list)))]);
  for (const node of nodes) { // also goes through those added on the way
    const pairs = itemsOf(node?.lookup(N('Names')));
    for (let i = 0; i + 1 < pairs.length; i += 2) {
      const name = doc.context.lookup(pairs[i]);
      if (name instanceof PDFString || name instanceof PDFHexString) found.push([name, pairs[i + 1]!]);
    }
    for (const kid of itemsOf(node?.lookup(N('Kids')))) nodes.add(dictOf(doc.context.lookup(kid)));
  }
  return found;
}

/** Give things in such a list other names. Readers look a name up by halving the list, so it is put in order again. */
export function renameIn(doc: PDFDocument, list: 'Dests' | 'EmbeddedFiles', rename: (name: string) => string): void {
  let changed = false;
  const all = namesIn(doc, list).map(([old, target]) => {
    const name = rename(text(old));
    if (name === text(old)) return { name: old, target };
    changed = true;
    return { name: PDFHexString.fromText(name), target };
  });
  if (!changed) return;
  const order = (a: Uint8Array, b: Uint8Array) => {
    const at = a.findIndex((byte, i) => byte !== b[i]);
    return at < 0 ? a.length - b.length : a[at]! - (b[at] ?? -1);
  };
  const sorted = all.map((one) => ({ ...one, bytes: one.name.asBytes() })).sort((a, b) => order(a.bytes, b.bytes));
  doc.catalog.lookup(N('Names'), PDFDict).set(N(list), doc.context.obj({ Names: sorted.flatMap(({ name, target }) => [name, target]) }));
}

/** Remove links to files on a computer, and the folders in front of the names of attached files and described pictures. */
function dropPaths(doc: PDFDocument): void {
  eachDict(doc, (d) => {
    for (const key of actionsIn(d, (action) => pathOf(action) !== '')) d.delete(key);
    if (localAddress(d, 'Base')) d.delete(N('Base')); // where the file's web addresses start
    const words = text(d.lookup(N('Alt')));
    let left = words;
    while (FOLDERS.test(left)) left = left.replace(FOLDERS, '');
    if (left !== words) d.set(N('Alt'), PDFHexString.fromText(left));
    if (holdsFile(d)) for (const key of FILE_KEYS) if (FULL_PATH.test(text(d.lookup(key)))) d.set(key, PDFHexString.fromText(attachedName(d)));
  });
  // Some programs list an attached file by its path. Two from different folders can have the same name.
  const taken = new Set(namesIn(doc, 'EmbeddedFiles').map(([name]) => text(name)));
  renameIn(doc, 'EmbeddedFiles', (name) => {
    if (!FULL_PATH.test(name)) return name;
    let own = fileOf(name);
    for (let n = 2; taken.has(own); n++) own = `${fileOf(name)} (${n})`;
    taken.add(own);
    return own;
  });
}

// ---------- Data for programs ----------

/** What a dictionary holds for the program that made it only, by the program's name. */
function appDataIn(doc: PDFDocument, d: PDFDict, stream?: PDFStream): string[] {
  const names: string[] = [];
  const own = d.lookup(PIECE_INFO);
  if (own instanceof PDFDict) names.push(...own.keys().map((k) => text(k).replace(/^ADBE_.*/, 'Acrobat')));
  if (stream && d.keys().some((k) => k.asString().startsWith('/PTEX.'))) names.push('TeX');
  if (stream && d.has(N('OPI'))) names.push('OPI');
  if (d === doc.catalog && d.has(N('SpiderInfo'))) names.push('Web Capture');
  const maker = d.get(TYPE) === N('OCG') ? dictOf(dictOf(d.lookup(N('Usage')))?.lookup(N('CreatorInfo'))) : undefined;
  if (maker) names.push(text(maker.lookup(N('Creator'))));
  // XMP on a page, a drawing or a font. The file's own goes with its properties, a picture's with its notes.
  if (d !== doc.catalog && d.get(SUBTYPE) !== N('Image') && d.lookup(METADATA) instanceof PDFStream) names.push('');
  return names;
}

/** Remove it. Page thumbnails go too: they can show a page as it once was. */
export function dropAppData(doc: PDFDocument): void {
  const cat = doc.catalog;
  if (cat.has(N('SpiderInfo'))) {
    cat.delete(N('SpiderInfo'));
    for (const key of ['IDS', 'URLS']) dictOf(cat.lookup(N('Names')))?.delete(N(key));
  }
  eachDict(doc, (d, stream) => {
    const isPage = d.get(TYPE) === N('Page');
    if (isPage) d.delete(THUMB);
    if (isPage || stream) d.delete(N('LastModified'));
    if (!appDataIn(doc, d, stream).length) return;
    d.delete(PIECE_INFO);
    if (stream) for (const k of d.keys()) if (k === N('OPI') || k.asString().startsWith('/PTEX.')) d.delete(k);
    if (d.get(TYPE) === N('OCG')) dictOf(d.lookup(N('Usage')))?.delete(N('CreatorInfo'));
    if (d !== cat && d.get(SUBTYPE) !== N('Image') && d.lookup(METADATA) instanceof PDFStream) d.delete(METADATA);
  });
}

// ---------- Attached files ----------

/** Whether a dictionary is the entry of an attached file, with the file itself in it. */
const holdsFile = (d: PDFDict) => { const own = dictOf(d.lookup(EMBEDDED)); return !!own && FILE_KEYS.some((k) => own.has(k)); };
/** The name an attached file had, without the folder it was in. */
const attachedName = (d: PDFDict) => fileOf(FILE_KEYS.map((k) => text(d.lookup(k))).find(Boolean) ?? '');

/** Leave nothing of what these say, whatever else in the file points at them. */
function empty(all: PDFDict[]): void {
  for (const d of all) for (const key of d.keys()) if (![TYPE, SUBTYPE, N('Rect')].includes(key)) d.delete(key);
}

/** Take annotations of these kinds off the pages, with their windows and the answers to them. */
export function dropAnnots(doc: PDFDocument, ...kinds: string[]): void {
  const names = new Set<PDFObject | undefined>(kinds.map(N));
  const goes = (a: PDFDict | undefined, depth = 0): boolean =>
    !!a && depth < 32 && (names.has(a.lookup(SUBTYPE)) || goes(dictOf(a.lookup(N(isPopup(a) ? 'Parent' : 'IRT'))), depth + 1));
  const gone: PDFDict[] = [];
  eachDict(doc, (d) => {
    if (d.has(N('Rect')) && goes(d)) gone.push(d);
    const annots = d.lookup(N('Annots'));
    if (annots instanceof PDFArray) for (let i = annots.size() - 1; i >= 0; i--) if (goes(dictOf(annots.lookup(i)))) annots.remove(i);
  });
  empty(gone);
}

/** Remove every attached file: the file's own, a page's, and those pinned to a page. */
export function dropFiles(doc: PDFDocument): void {
  const cat = doc.catalog;
  cat.delete(N('Collection')); // what makes a portfolio of them
  dictOf(cat.lookup(N('Names')))?.delete(N('EmbeddedFiles'));
  dropAnnots(doc, 'FileAttachment');
  const gone: PDFDict[] = [];
  eachDict(doc, (d) => {
    // Files that belong to a page or a picture. (A font may be called AF too.)
    const linked = d.lookup(N('AF'));
    if (linked instanceof PDFArray || (linked instanceof PDFDict && holdsFile(linked))) d.delete(N('AF'));
    // The names of the films and sounds a page plays, beside the files themselves.
    const assets = dictOf(d.lookup(N('Assets')));
    if (assets?.has(N('Names')) || assets?.has(N('Kids'))) d.delete(N('Assets'));
    if (holdsFile(d)) gone.push(d);
  });
  empty(gone);
}

// ---------- Signatures ----------

/** The digital signature in a form field, if it holds one. */
function signatureIn(d: PDFDict): PDFDict | undefined {
  const v = d.lookup(VALUE);
  return v instanceof PDFDict && v.has(N('ByteRange')) ? v : undefined;
}

/** Empty the signed fields: any change breaks a signature. Its picture on the page stays. */
export function dropSignatures(doc: PDFDocument): void {
  doc.catalog.delete(N('DSS')); // certificates, and proof that they were valid
  doc.catalog.delete(N('Perms')); // seals and rights that hold only for the file as it was signed
  dictOf(doc.catalog.lookup(N('AcroForm')))?.delete(N('SigFlags'));
  eachDict(doc, (d) => { if (signatureIn(d)) d.delete(VALUE); });
}

// ---------- The whole file ----------

const unique = (list: string[]) => [...new Set(list.filter(Boolean))];
const none = (): Found => ({ count: 0, names: [] });

/** Everything a file holds beside its pages, except earlier versions of itself (earlierVersions) and leftovers (countLeftovers). */
export function describeHidden(doc: PDFDocument): HiddenData {
  const cat = doc.catalog;
  const info = infoOf(doc);
  const repeated = inXfa(doc, XFA_PROPERTIES)[0];
  const xmp = xmpOf(cat) || (repeated ? xmpText(repeated) : '');
  const own = (key: string) => text(info?.lookup(N(key)));
  const found: HiddenData = {
    properties: cat.has(METADATA) || !!repeated || !!info?.keys().length,
    title: own('Title') || xmpOne(xmp, 'dc:title'),
    author: own('Author') || xmpList(xmp, 'dc:creator').join(', '),
    subject: own('Subject') || xmpOne(xmp, 'dc:description'),
    keywords: own('Keywords') || xmpOne(xmp, 'pdf:Keywords') || xmpList(xmp, 'dc:subject').join(', '),
    programs: unique([own('Creator'), own('Producer'), xmpOne(xmp, 'xmp:CreatorTool'), xmpOne(xmp, 'pdf:Producer')]),
    created: isoDate(own('CreationDate')) || isoDate(xmpOne(xmp, 'xmp:CreateDate')),
    changed: isoDate(own('ModDate')) || isoDate(xmpOne(xmp, 'xmp:ModifyDate')),
    others: (info?.keys() ?? []).filter((k) => !STANDARD.includes(text(k))).map((k) => ({ name: text(k), value: text(info!.lookup(k)) })).filter((p) => p.value),
    history: xmpSteps(xmp, 'xmpMM:History'),
    pictures: none(), comments: none(), paths: none(), appData: none(), signatures: none(), files: none(), scripts: none(),
    places: [], cameras: [], serials: [], taken: [], thumbnails: 0,
    layersOff: layersOff(doc),
    cropped: doc.getPages().filter(isCropped).length,
    versions: 0, oldPages: 0, oldNotes: 0, unshown: 0,
  };
  const add = (kind: HiddenKind, ...names: string[]) => { found[kind].count++; found[kind].names.push(...names); };

  for (const [, s] of doc.context.enumerateIndirectObjects()) {
    if (!(s instanceof PDFRawStream)) continue;
    const picture = photoIn(s);
    const notes = picture?.jpeg ? photoNotes(picture.bytes) : null;
    const boxes = picture && !picture.jpeg && withoutNotesJp2(picture.bytes) !== picture.bytes;
    const beside = s.dict.get(SUBTYPE) === N('Image') && s.dict.has(METADATA);
    if (!notes && !boxes && !beside) continue;
    add('pictures', ...(notes?.names ?? []), ...(beside ? xmpList(xmpOf(s.dict), 'dc:creator') : []));
    if (notes?.place) found.places.push(notes.place);
    if (notes?.camera) found.cameras.push(notes.camera);
    if (notes?.serial) found.serials.push(notes.serial);
    if (notes?.taken) found.taken.push(notes.taken);
  }
  eachDict(doc, (d, stream) => {
    if (isComment(d) && !isStatus(d) && COMMENT_KEYS.some((k) => d.has(k))) add('comments', text(d.lookup(N('T'))));
    else if (isStatus(d) || isPopup(d)) found.comments.names.push(text(d.lookup(N('T'))));
    const path = pathOf(d) || localAddress(d, 'Base');
    if (path) add('paths', readable(path));
    const words = text(d.lookup(N('Alt')));
    if (FOLDERS.test(words)) add('paths', words.slice(words.search(FOLDERS)));
    const names = appDataIn(doc, d, stream);
    if (names.length) add('appData', ...names);
    if (d.get(TYPE) === N('Page') && d.has(THUMB)) found.thumbnails++;
    if (holdsFile(d)) {
      add('files', attachedName(d));
      const from = FILE_KEYS.map((k) => text(d.lookup(k))).find((f) => FULL_PATH.test(f));
      if (from) add('paths', from);
    }
    if (isScript(d)) add('scripts');
    actionsIn(d, (action, key) => { automatic(key, action).forEach((own) => { if (!isScript(own)) add('scripts'); }); return false; });
    const signature = signatureIn(d);
    if (signature) add('signatures', text(signature.lookup(N('Name'))));
  });
  for (const [name] of namesIn(doc, 'EmbeddedFiles')) {
    const path = text(name);
    if (FULL_PATH.test(path) && !found.paths.names.includes(path)) add('paths', path);
  }
  found.scripts.count += inXfa(doc, XFA_SCRIPTS).length;
  found.appData.count += found.thumbnails;
  for (const kind of HIDDEN_KINDS) found[kind].names = unique(found[kind].names);
  found.comments.count ||= found.comments.names.length; // only the window has a name
  for (const key of ['cameras', 'serials'] as const) found[key] = unique(found[key]);
  found.places = found.places.filter(([lat, lon], i, all) => all.findIndex((p) => p[0] === lat && p[1] === lon) === i);
  found.taken = unique(found.taken).sort().filter((_, i, all) => i === 0 || i === all.length - 1);
  return found;
}

/** The names of the layers a file starts with switched off. */
function layersOff(doc: PDFDocument): string[] {
  const all = dictOf(doc.catalog.lookup(N('OCProperties')));
  const view = dictOf(all?.lookup(N('D')));
  if (!all || !view) return [];
  const [on, off] = [itemsOf(view.lookup(N('ON'))), itemsOf(view.lookup(N('OFF')))];
  const startsOff = view.lookup(N('BaseState')) === N('OFF');
  return itemsOf(all.lookup(N('OCGs')))
    .filter((layer) => (startsOff ? !on.includes(layer) : off.includes(layer)))
    .map((layer) => text(dictOf(doc.context.lookup(layer))?.lookup(N('Name'))));
}

/** Whether a page shows only part of what it has. (Printers' files can differ by a hair.) */
function isCropped(page: PDFPage): boolean {
  try {
    const [whole, shown] = [page.getMediaBox(), page.getCropBox()];
    return shown.x > whole.x + 1 || shown.y > whole.y + 1 || shown.x + shown.width < whole.x + whole.width - 1 || shown.y + shown.height < whole.y + whole.height - 1;
  } catch {
    return false; // boxes no reader could use either
  }
}

/** What the files of one document hold, as if they were one: its own properties, and the rest added up. */
export function joinHidden(all: HiddenData[]): HiddenData {
  const [first, ...others] = all as [HiddenData, ...HiddenData[]];
  const sum = structuredClone(first);
  for (const more of others) {
    for (const kind of HIDDEN_KINDS) sum[kind] = { count: sum[kind].count + more[kind].count, names: unique([...sum[kind].names, ...more[kind].names]) };
    for (const key of ['cameras', 'serials'] as const) sum[key] = unique([...sum[key], ...more[key]]);
    sum.places.push(...more.places);
    sum.taken = unique([...sum.taken, ...more.taken]).sort().filter((_, i, list) => i === 0 || i === list.length - 1);
    sum.layersOff.push(...more.layersOff);
    for (const key of ['thumbnails', 'cropped', 'versions', 'oldPages', 'oldNotes', 'unshown'] as const) sum[key] += more[key];
  }
  return sum;
}

const DROP: Record<HiddenKind, (doc: PDFDocument) => void> = {
  pictures: dropPictureNotes, comments: dropComments, paths: dropPaths, appData: dropAppData, signatures: dropSignatures, files: dropFiles, scripts: dropScripts,
};

/**
 * How many pages were taken out of a file but are still in it, and how many
 * answers, comments and pictures it has that no page shows. Counting takes
 * them out of `doc`, so this is for a file that is only looked at.
 */
export function countLeftovers(doc: PDFDocument): Pick<HiddenData, 'oldPages' | 'oldNotes' | 'unshown'> {
  const oldPages = strayPages(doc).length;
  /** A comment, or an answer in words: for a tick box it is a code, such as Yes. */
  const isSaid = (d: PDFDict) => {
    const answer = d.lookup(VALUE);
    return isComment(d) || (!(answer instanceof PDFName) && !!text(itemsOf(answer)[0] ?? answer));
  };
  const oldNotes = [...strayNotes(doc)].filter((at) => isSaid(doc.context.lookup(at, PDFDict))).length;
  const pictures = new Set<PDFRef>();
  const masks = new Set<PDFObject | undefined>(); // the see-through part of another picture
  for (const [ref, o] of doc.context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFStream) || o.dict.get(SUBTYPE) !== N('Image')) continue;
    pictures.add(ref);
    for (const key of ['SMask', 'Mask']) masks.add(o.dict.get(N(key)));
  }
  dropUnseen(doc);
  removeUnreachable(doc);
  return { oldPages, oldNotes, unshown: [...pictures].filter((ref) => !masks.has(ref) && !doc.context.lookup(ref)).length };
}

/**
 * Take out the ticked kinds, and the properties or all but the ones to write.
 * What marks a file as itself goes in any case, and so does what no page shows
 * any more: its ID, leftovers, and earlier versions of it. Throws when
 * something would be left.
 */
export function takeOut(doc: PDFDocument, opts: CleanOpts): void {
  writeProperties(doc, opts.properties);
  for (const kind of HIDDEN_KINDS) if (opts.remove.includes(kind)) DROP[kind](doc);
  for (const article of itemsOf(doc.catalog.lookup(N('Threads')))) dictOf(doc.context.lookup(article))?.delete(N('I')); // its own title and author
  let signed = false;
  eachDict(doc, (d) => { signed ||= signatureIn(d) !== undefined; });
  if (!signed) doc.catalog.delete(N('Perms'));
  doc.context.trailerInfo.ID = undefined;
  dropUnseen(doc);
  removeUnreachable(doc);

  const left = describeHidden(doc);
  const typed = opts.properties;
  const wrong = typed
    ? doc.catalog.has(METADATA) || inXfa(doc, XFA_PROPERTIES).length > 0 || (['title', 'author', 'subject', 'keywords'] as const).some((k) => left[k] !== typed[k].trim())
    : left.properties;
  if (wrong || opts.remove.some((kind) => left[kind].count > 0)) throw new Error(engineText('stillHidden'));
}

// ---------- Earlier versions ----------

function indexOfText(b: Uint8Array, word: string, from: number): number {
  const first = word.charCodeAt(0);
  for (let i = b.indexOf(first, from); i >= 0; i = b.indexOf(first, i + 1)) {
    if (latin.decode(b.subarray(i, i + word.length)) === word) return i;
  }
  return -1;
}

/**
 * How many earlier versions of itself a file holds. A program can save by
 * adding what changed to the end; everything it replaced then stays in front.
 * Each addition has a table of its own that names the one before it.
 */
export function earlierVersions(b: Uint8Array): number {
  const start = latin.decode(b.subarray(0, 1024));
  const shift = Math.max(0, start.indexOf('%PDF-')); // places are counted from here
  const end = latin.decode(b.subarray(Math.max(0, b.length - 2048)));
  const isTable = (head: string) => /^\s*(?:xref|\d+\s+\d+\s+obj)/.test(head);
  const headAt = (p: number) => latin.decode(b.subarray(p, p + 64));
  const seen = new Set<string>();
  let tables = 0;
  for (let place = /startxref\s+(\d+)(?![^]*startxref)/.exec(end)?.[1]; place && !seen.has(place); ) {
    seen.add(place);
    const at = Number(place) + (isTable(headAt(Number(place) + shift)) ? shift : 0);
    const head = headAt(at);
    if (!isTable(head)) break;
    let words = '';
    if (/^\s*xref/.test(head)) {
      const trailer = indexOfText(b, 'trailer', at);
      if (trailer >= 0) words = latin.decode(b.subarray(trailer, trailer + 4096)).split('startxref')[0]!;
      // Word adds a table without entries to every file, for older readers: not a version.
      if (!/^\s*xref\s+0 0\s+trailer/.test(head)) tables++;
    } else {
      words = latin.decode(b.subarray(at, at + 4096)).split('stream')[0]!;
      tables++;
    }
    place = /\/Prev\s+(\d+)/.exec(words)?.[1];
  }
  // A file made for the web has its table in two parts from the start.
  if (/\/Linearized/.test(start)) tables--;
  return Math.max(0, tables - 1);
}
