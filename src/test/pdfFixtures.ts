// Synthetic PDFs for the Node tests, built in code so the suite needs no
// binary fixtures. Each builder makes the smallest file that carries one
// structure an export is known to drop (forms, bookmarks, attachments …).
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRef,
  PDFString,
  StandardFonts,
} from '@cantoo/pdf-lib';
import { join } from 'node:path';

/** A QA file from the desktop app's repository, when it is checked out next to
 *  this one. Tests that use these skip themselves when the file is missing. */
export const desktopQa = (name: string): string => join(__dirname, '..', '..', '..', 'flutter_pdf_app', 'fixtures', name);

/** Copy a Uint8Array into a standalone ArrayBuffer (what the tools receive). */
export const ab = (u: Uint8Array): ArrayBuffer => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

/** A document with `n` Letter pages, each saying "<label> <i>". */
export async function plain(n = 2, label = 'Page'): Promise<PDFDocument> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < n; i++) {
    const p = doc.addPage([612, 792]);
    p.drawText(`${label} ${i + 1}`, { x: 72, y: 700, size: 24, font });
  }
  return doc;
}

export async function save(doc: PDFDocument): Promise<ArrayBuffer> {
  return ab(await doc.save());
}

export async function withForm(): Promise<PDFDocument> {
  const doc = await plain(1);
  const form = doc.getForm();
  form.createTextField('full_name').addToPage(doc.getPage(0), { x: 72, y: 600, width: 200, height: 24 });
  return doc;
}

export async function withBookmarks(): Promise<PDFDocument> {
  const doc = await plain(2);
  const ctx = doc.context;
  const outlines = ctx.nextRef();
  const item = ctx.nextRef();
  ctx.assign(item, ctx.obj({ Title: PDFHexString.fromText('Chapter 1'), Parent: outlines, Dest: [doc.getPage(1).ref, 'Fit'] }));
  ctx.assign(outlines, ctx.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 }));
  doc.catalog.set(PDFName.of('Outlines'), outlines);
  return doc;
}

/** Take a page out the way many programs do: off the list of pages, and nothing else. */
export function unlistPage(doc: PDFDocument, index: number): void {
  const pages = doc.catalog.lookup(PDFName.of('Pages'), PDFDict);
  const kids = pages.lookup(PDFName.of('Kids'), PDFArray);
  kids.remove(index);
  pages.set(PDFName.of('Count'), doc.context.obj(kids.size()));
}

export async function withAttachment(): Promise<PDFDocument> {
  const doc = await plain(1);
  await doc.attach(new TextEncoder().encode('attached text'), 'note.txt', { mimeType: 'text/plain' });
  return doc;
}

export async function withPageLabels(): Promise<PDFDocument> {
  const doc = await plain(3);
  doc.catalog.set(PDFName.of('PageLabels'), doc.context.obj({ Nums: [0, { S: 'r' }, 1, { S: 'D' }] }));
  return doc;
}

export async function withMetadata(): Promise<PDFDocument> {
  const doc = await plain(1);
  doc.setTitle('Quarterly report');
  doc.setAuthor('A. Writer');
  return doc;
}

export async function tagged(marked = true, structTree = true): Promise<PDFDocument> {
  const doc = await plain(1);
  doc.catalog.set(PDFName.of('MarkInfo'), doc.context.obj({ Marked: marked }));
  if (structTree) doc.catalog.set(PDFName.of('StructTreeRoot'), doc.context.register(doc.context.obj({ Type: 'StructTreeRoot' })));
  return doc;
}

export async function pdfA(via: 'outputIntents' | 'xmp'): Promise<PDFDocument> {
  const doc = await plain(1);
  const ctx = doc.context;
  if (via === 'outputIntents') {
    doc.catalog.set(
      PDFName.of('OutputIntents'),
      ctx.obj([{ Type: 'OutputIntent', S: 'GTS_PDFA1', OutputConditionIdentifier: PDFString.of('sRGB') }]),
    );
  } else {
    const xmp =
      '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF ' +
      'xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" ' +
      'xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"><pdfaid:part>2</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance>' +
      '</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';
    const stream = ctx.flateStream(new TextEncoder().encode(xmp), { Type: 'Metadata', Subtype: 'XML' });
    doc.catalog.set(PDFName.of('Metadata'), ctx.register(stream));
  }
  return doc;
}

/** Put an annotation on a page. */
export function addAnnot(doc: PDFDocument, pageIndex: number, annot: Record<string, unknown>): PDFRef {
  const page = doc.getPage(pageIndex);
  const ref = doc.context.register(doc.context.obj({ Type: 'Annot', Rect: [72, 72, 200, 100], ...annot } as never));
  const existing = page.node.Annots();
  if (existing) existing.push(ref);
  else page.node.set(PDFName.of('Annots'), doc.context.obj([ref]));
  return ref;
}

/** Page 1 links to page 2: by /Dest, by a GoTo action, or (control) by URI. */
export async function withLink(kind: 'dest' | 'goto' | 'uri' = 'dest'): Promise<PDFDocument> {
  const doc = await plain(2, kind === 'uri' ? 'External' : 'Linked');
  const target = doc.getPage(1).ref;
  if (kind === 'dest') addAnnot(doc, 0, { Subtype: 'Link', Border: [0, 0, 0], Dest: [target, 'Fit'] });
  else if (kind === 'goto') addAnnot(doc, 0, { Subtype: 'Link', A: { S: 'GoTo', D: [target, 'Fit'] } });
  else addAnnot(doc, 0, { Subtype: 'Link', A: { S: 'URI', URI: PDFString.of('https://example.com/') } });
  return doc;
}

export async function withFileAttachmentAnnot(): Promise<PDFDocument> {
  const doc = await plain(1);
  addAnnot(doc, 0, { Subtype: 'FileAttachment', FS: { Type: 'Filespec', F: PDFString.of('x.txt') } });
  return doc;
}

/** Encrypted with an owner password only: opens without a password. */
export async function ownerOnly(base?: PDFDocument): Promise<ArrayBuffer> {
  const doc = base ?? (await plain(2, 'Restricted'));
  doc.encrypt({ userPassword: '', ownerPassword: 'owner-secret', permissions: { printing: false, modifying: false, copying: false } });
  return save(doc);
}

/** Needs the user password "open-sesame" to open. */
export async function userPassword(): Promise<ArrayBuffer> {
  const doc = await plain(2, 'Locked');
  doc.setTitle('Locked report');
  doc.encrypt({ userPassword: 'open-sesame', ownerPassword: 'owner-secret' });
  return save(doc);
}

/** Header followed by nothing usable. */
export function garbagePdf(): ArrayBuffer {
  return ab(new TextEncoder().encode('%PDF-1.7\n%garbage {{{ not an object ]]] \n'));
}

export { PDFArray, PDFDict };

/**
 * A structurally valid JPEG header for a `width` × `height` RGB image, with an
 * optional EXIF Orientation tag in either byte order. pdf-lib only reads the
 * markers, so the scan data can be a stub; enough to test page geometry.
 */
export function fakeJpeg(width: number, height: number, orientation?: number, order: 'II' | 'MM' = 'II'): Uint8Array {
  const le = order === 'II';
  const u16 = (v: number) => (le ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff]);
  const u32 = (v: number) =>
    le ? [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24] : [v >>> 24, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
  const out: number[] = [0xff, 0xd8];
  if (orientation) {
    const tiff = [...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8), ...u16(1)];
    tiff.push(...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0, ...u32(0));
    const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const len = payload.length + 2;
    out.push(0xff, 0xe1, len >> 8, len & 0xff, ...payload);
  }
  out.push(0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03);
  out.push(0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01);
  out.push(0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9);
  return new Uint8Array(out);
}

type TagValue = string | number | number[] | { list: number };
/** A TIFF block as EXIF uses it. Text, a short number, fractions (pairs) or the place of another list. */
function tiffBlock(lists: [tag: number, value: TagValue][][], order: 'II' | 'MM'): number[] {
  const bytes = (v: number, n: number) => {
    const big = Array.from({ length: n }, (_, i) => Math.floor(v / 256 ** (n - 1 - i)) % 256);
    return order === 'II' ? big.reverse() : big;
  };
  const longText = (v: TagValue) => (typeof v === 'string' && v.length > 3 ? [...new TextEncoder().encode(v), 0] : Array.isArray(v) ? v.flatMap((x) => bytes(x, 4)) : []);
  const starts: number[] = [];
  let at = 8;
  for (const list of lists) {
    starts.push(at);
    at += 6 + list.length * 12 + list.reduce((n, [, v]) => n + longText(v).length, 0);
  }
  const out = [...(order === 'II' ? [0x49, 0x49] : [0x4d, 0x4d]), ...bytes(42, 2), ...bytes(8, 4)];
  for (const [i, list] of lists.entries()) {
    const after: number[] = [];
    const base = starts[i]! + 6 + list.length * 12;
    out.push(...bytes(list.length, 2));
    for (const [tag, v] of list) {
      out.push(...bytes(tag, 2));
      const long = longText(v);
      if (typeof v === 'string') out.push(...bytes(2, 2), ...bytes(long.length || v.length + 1, 4));
      else if (typeof v === 'number') out.push(...bytes(3, 2), ...bytes(1, 4), ...bytes(v, 2), 0, 0);
      else if (Array.isArray(v)) out.push(...bytes(5, 2), ...bytes(v.length / 2, 4));
      else out.push(...bytes(4, 2), ...bytes(1, 4), ...bytes(starts[v.list]!, 4));
      if (long.length) { out.push(...bytes(base + after.length, 4)); after.push(...long); }
      else if (typeof v === 'string') out.push(...[0, 1, 2, 3].map((k) => v.charCodeAt(k) || 0));
    }
    out.push(...bytes(0, 4), ...after);
  }
  return out;
}

const chars = (s: string) => [...s].map((c) => c.charCodeAt(0));
/** A JPEG marker with what belongs to it. */
const marker = (code: number, data: number[]) => [0xff, code, (data.length + 2) >> 8, (data.length + 2) & 0xff, ...data];

/**
 * A photo with everything phones, cameras and photo programs put beside the
 * picture, and the same photo with only what it takes to show it. The names,
 * the place and the numbers are made up. Its picture comes in two parts, as
 * in photos made for the web, with a note between them.
 */
export function notedPhoto(order: 'II' | 'MM' = 'II', orientation = 1): { jpeg: Uint8Array; plain: Uint8Array } {
  const jfif = (small: number[]) => marker(0xe0, [...chars('JFIF\0'), 1, 2, 1, 0, 72, 0, 72, small.length ? 1 : 0, small.length ? 1 : 0, ...small]);
  const icc = marker(0xe2, [...chars('ICC_PROFILE\0'), 1, 1, 9, 9, 9]);
  const adobe = marker(0xee, [...chars('Adobe'), 0, 100, 0, 0, 0, 0, 1]);
  const frame = marker(0xc2, [8, 0, 30, 0, 40, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  // Picture data can hold FF, written as FF 00, and restart marks (FF D0 to FF D7).
  const scan = (data: number[]) => [...marker(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0]), ...data];
  const [first, second] = [scan([1, 2, 0xff, 0, 0xfe, 3, 0xff, 0xd0, 4, 5]), scan([6, 0xff, 0, 0xe1, 7])];

  const exif = tiffBlock([
    [[0x010f, 'Example'], [0x0110, 'Phone 12'], [0x0112, orientation], [0x0131, 'Photo Editor 3'], [0x0132, '2026:12:02 09:00:00'], [0x013b, 'Jane Example'], [0x8769, { list: 1 }], [0x8825, { list: 2 }]],
    [[0x9003, '2026:12:01 14:30:05'], [0x9011, '+01:00'], [0xa430, 'Jane Example'], [0xa431, 'SN-0012345']],
    [[1, 'N'], [2, [48, 1, 51, 1, 2952, 100]], [3, 'W'], [4, [2, 1, 17, 1, 4020, 100]]],
  ], order);
  const xmp = '<x:xmpmeta><rdf:Description><dc:creator><rdf:Seq><rdf:li>Jane Example</rdf:li><rdf:li>Tom &amp; Sons</rdf:li></rdf:Seq></dc:creator></rdf:Description></x:xmpmeta>';
  const byline = 'Agency Example';
  const iptc = [0x1c, 2, 5, 0, 5, ...chars('Title'), 0x1c, 2, 80, 0, byline.length, ...chars(byline)];
  const photoshop = [...chars('Photoshop 3.0\0'), ...chars('8BIM'), 4, 4, 0, 0, 0, 0, 0, iptc.length, ...iptc];

  const jpeg = [
    0xff, 0xd8,
    ...jfif([10, 20, 30]), // a small copy of one pixel
    ...marker(0xe0, [...chars('JFXX\0'), 0x10, 1, 2, 3]),
    ...marker(0xe1, [...chars('Exif\0\0'), ...exif]),
    ...marker(0xe1, chars(`http://ns.adobe.com/xap/1.0/\0${xmp}`)),
    ...icc,
    ...marker(0xe2, chars('MPF\0where the second picture is')),
    ...marker(0xeb, chars('JP content credentials')),
    ...marker(0xed, photoshop),
    ...adobe,
    ...marker(0xfe, chars('A comment by Jane Example')),
    ...frame,
    ...first,
    ...marker(0xfe, chars('Another comment')),
    ...second,
    0xff, 0xd9,
    ...chars('ftypmp42 a short film, or a second picture, after the end of the photo itself: '.repeat(2)),
  ];
  const plainOne = [0xff, 0xd8, ...jfif([]), ...icc, ...adobe, ...frame, ...first, ...second, 0xff, 0xd9];
  return { jpeg: new Uint8Array(jpeg), plain: new Uint8Array(plainOne) };
}

/** One file carrying every structure an export used to drop. 3 pages. */
export async function rich(): Promise<PDFDocument> {
  const doc = await plain(3, 'Rich');
  const ctx = doc.context;
  // form field on page 1
  doc.getForm().createTextField('full_name').addToPage(doc.getPage(0), { x: 72, y: 600, width: 200, height: 24 });
  // bookmark to page 2
  const outlines = ctx.nextRef();
  const item = ctx.nextRef();
  ctx.assign(item, ctx.obj({ Title: PDFHexString.fromText('Chapter 2'), Parent: outlines, Dest: [doc.getPage(1).ref, 'Fit'] }));
  ctx.assign(outlines, ctx.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 }));
  doc.catalog.set(PDFName.of('Outlines'), outlines);
  // attachment, page labels, tags, PDF/A claim, metadata
  await doc.attach(new TextEncoder().encode('attached'), 'note.txt', { mimeType: 'text/plain' });
  doc.catalog.set(PDFName.of('PageLabels'), ctx.obj({ Nums: [0, { S: 'r' }, 1, { S: 'D' }] }));
  doc.catalog.set(PDFName.of('MarkInfo'), ctx.obj({ Marked: true }));
  doc.catalog.set(PDFName.of('StructTreeRoot'), ctx.register(ctx.obj({ Type: 'StructTreeRoot' })));
  doc.catalog.set(PDFName.of('OutputIntents'), ctx.obj([{ Type: 'OutputIntent', S: 'GTS_PDFA1', OutputConditionIdentifier: PDFString.of('sRGB') }]));
  doc.setTitle('Rich document');
  // internal link on page 1 to page 3
  addAnnot(doc, 0, { Subtype: 'Link', Border: [0, 0, 0], Dest: [doc.getPage(2).ref, 'Fit'] });
  return doc;
}

/** Four pages under a two-level page tree (root → 2 intermediate nodes → 2 pages each). */
export async function nestedTree(): Promise<ArrayBuffer> {
  const doc = await plain(4, 'Nested');
  const ctx = doc.context;
  const rootRef = doc.catalog.get(PDFName.of('Pages')) as PDFRef;
  const pages = doc.getPages();
  const mid = [ctx.nextRef(), ctx.nextRef()];
  for (let k = 0; k < 2; k++) {
    const kids = [pages[2 * k]!.ref, pages[2 * k + 1]!.ref];
    ctx.assign(mid[k]!, ctx.obj({ Type: 'Pages', Parent: rootRef, Kids: kids, Count: 2 }));
    for (const r of kids) (ctx.lookup(r) as PDFDict).set(PDFName.of('Parent'), mid[k]!);
  }
  const root = ctx.lookup(rootRef) as PDFDict;
  root.set(PDFName.of('Kids'), ctx.obj(mid));
  root.set(PDFName.of('Count'), ctx.obj(4));
  // useObjectStreams: false keeps the hand-built tree exactly as written.
  return ab(await doc.save({ useObjectStreams: false }));
}

/**
 * Four pages sharing ONE resource dictionary that holds all four images (a
 * layout common PDF generators produce); page k draws only image k. Each
 * image has a distinct size so its presence can be detected.
 */
export async function sharedResources(): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const ctx = doc.context;
  const xobjects: Record<string, PDFRef> = {};
  for (let k = 0; k < 4; k++) {
    // a (k+1) x 1 grey image, uncompressed
    const img = ctx.stream(new Uint8Array(k + 1).fill(128), {
      Type: 'XObject', Subtype: 'Image', Width: k + 1, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8,
    });
    xobjects[`Im${k}`] = ctx.register(img);
  }
  const shared = ctx.register(ctx.obj({ XObject: xobjects }));
  for (let k = 0; k < 4; k++) {
    const page = doc.addPage([300, 300]);
    page.node.set(PDFName.of('Resources'), shared);
    const content = ctx.register(ctx.stream(new TextEncoder().encode(`q 200 0 0 200 50 50 cm /Im${k} Do Q`)));
    page.node.set(PDFName.of('Contents'), content);
  }
  return ab(await doc.save({ useObjectStreams: false }));
}

/** One text field with a widget on page 1 AND page 2 (pages carry "Field 1/2"). */
export async function fieldAcrossPages(): Promise<ArrayBuffer> {
  const doc = await plain(2, 'Field');
  const tf = doc.getForm().createTextField('shared_name');
  tf.setText('Jane Example');
  tf.addToPage(doc.getPage(0), { x: 72, y: 600, width: 200, height: 24 });
  tf.addToPage(doc.getPage(1), { x: 72, y: 600, width: 200, height: 24 });
  return save(doc);
}

/** A file whose Encrypt dictionary names the public-key (certificate) handler. */
export async function certificateLocked(): Promise<ArrayBuffer> {
  const doc = await plain(1, 'Certificate');
  const ctx = doc.context;
  const enc = ctx.register(ctx.obj({ Filter: 'Adobe.PubSec', SubFilter: 'adbe.pkcs7.s5', V: 4, R: 4 }));
  ctx.trailerInfo.Encrypt = enc;
  ctx.trailerInfo.ID = ctx.obj([PDFHexString.of('00112233445566778899aabbccddeeff'), PDFHexString.of('00112233445566778899aabbccddeeff')]);
  return ab(await doc.save({ useObjectStreams: false }));
}

/**
 * A two-page form with one field of every kind DocLab fills: a single-line
 * text with a length limit, a multi-line text, a checkbox, a two-option radio
 * group, a dropdown and a multiple-choice list box, plus a calculated total,
 * a read-only field and a push button (skipped).
 */
export async function fullForm(): Promise<PDFDocument> {
  const doc = await plain(2, 'Form');
  const form = doc.getForm();
  const [p1, p2] = [doc.getPage(0), doc.getPage(1)];
  const name = form.createTextField('applicant.name');
  name.setMaxLength(20);
  name.addToPage(p1, { x: 72, y: 600, width: 220, height: 22 });
  name.acroField.dict.set(PDFName.of('TU'), PDFHexString.fromText('Full name'));
  form.createTextField('notes').addToPage(p1, { x: 72, y: 480, width: 300, height: 80 });
  form.getTextField('notes').enableMultiline();
  form.createCheckBox('agree').addToPage(p1, { x: 72, y: 440, width: 16, height: 16 });
  const radio = form.createRadioGroup('contact');
  radio.addOptionToPage('email', p1, { x: 72, y: 400, width: 14, height: 14 });
  radio.addOptionToPage('phone', p1, { x: 132, y: 400, width: 14, height: 14 });
  const dd = form.createDropdown('country');
  dd.addOptions(['Canada', 'France', 'Japan']);
  dd.addToPage(p2, { x: 72, y: 600, width: 160, height: 22 });
  const list = form.createOptionList('colours');
  list.addOptions(['Red', 'Green', 'Blue']);
  list.enableMultiselect();
  list.addToPage(p2, { x: 72, y: 500, width: 160, height: 60 });
  const total = form.createTextField('total');
  total.addToPage(p2, { x: 300, y: 600, width: 100, height: 22 });
  total.acroField.dict.set(PDFName.of('AA'), doc.context.obj({ C: { S: 'JavaScript', JS: PDFHexString.fromText('event.value = 1;') } }));
  const fixed = form.createTextField('reference');
  fixed.setText('REF-1');
  fixed.enableReadOnly();
  fixed.addToPage(p2, { x: 300, y: 500, width: 100, height: 22 });
  form.createButton('reset').addToPage('Reset', p2, { x: 300, y: 400, width: 80, height: 22 });
  return doc;
}

/** Choice fields with their own rules: a list that takes one answer, and a
 *  dropdown that also takes a typed answer. */
export async function choiceForm(): Promise<PDFDocument> {
  const doc = await plain(1, 'Choices');
  const form = doc.getForm();
  const p = doc.getPage(0);
  const size = form.createOptionList('size');
  size.addOptions(['Small', 'Medium', 'Large']);
  size.addToPage(p, { x: 72, y: 560, width: 160, height: 60 });
  const city = form.createDropdown('city');
  city.addOptions(['Paris', 'Rome']);
  city.enableEditing();
  city.addToPage(p, { x: 72, y: 500, width: 160, height: 22 });
  return doc;
}

/** What rawForm()'s callback builds with. */
export interface RawForm {
  doc: PDFDocument;
  /** Put a box on a page (0-based); `Rect` and the field's own entries come from the caller. */
  box(entries: Record<string, unknown>, page?: number): PDFRef;
  /** A field over several boxes. */
  group(entries: Record<string, unknown>, boxes: (parent: PDFRef) => PDFRef[]): PDFRef;
  /** A drawing `w` by `h` points large that shows `words`; `box` is its /BBox, if not at 0, 0. */
  drawing(words: string, w?: number, h?: number, box?: number[], more?: Record<string, unknown>): PDFRef;
}

/**
 * A form of two pages, 400 by 400, written object by object as other programs
 * do, where pdf-lib would tidy up. `build` returns the form's fields.
 */
export async function rawForm(build: (f: RawForm) => PDFRef[], form: Record<string, unknown> = {}): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const pages = [doc.addPage([400, 400]), doc.addPage([400, 400])];
  const ctx = doc.context;
  const obj = (o: Record<string, unknown>) => ctx.obj(o as never) as unknown as PDFDict;
  const Helv = ctx.register(obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' }));
  const fields = build({
    doc,
    box(entries, page = 0) {
      const ref = ctx.register(obj({ Type: 'Annot', Subtype: 'Widget', F: 4, P: pages[page]!.ref, ...entries }));
      pages[page]!.node.addAnnot(ref);
      return ref;
    },
    group(entries, boxes) {
      const ref = ctx.nextRef();
      ctx.assign(ref, obj({ ...entries, Kids: boxes(ref) }));
      return ref;
    },
    drawing: (words, w = 100, h = 20, box = [0, 0, w, h], more = {}) =>
      ctx.register(ctx.stream(`/Tx BMC q BT /Helv 12 Tf 0 g ${box[0]! + 2} ${box[1]! + 5} Td (${words}) Tj ET Q EMC`, { Type: 'XObject', Subtype: 'Form', BBox: box, Resources: { Font: { Helv } }, ...more } as never)),
  });
  doc.catalog.set(PDFName.of('AcroForm'), obj({ Fields: fields, DA: PDFString.of('/Helv 0 Tf 0 g'), DR: { Font: { Helv } }, ...form }));
  return ab(await doc.save({ updateFieldAppearances: false }));
}

/**
 * Pages of 400 by 400 with layers, as drawing programs write them. Each page
 * is a list of lines: words that always show, or [layer, words]. `settings`
 * gets a layer by its name and returns the file's /OCProperties, whose list of
 * layers is filled in here.
 */
export async function layered(
  pages: (string | [layer: string, words: string])[][],
  settings: (layer: (name: string) => PDFRef, doc: PDFDocument) => Record<string, unknown>,
): Promise<PDFDocument> {
  const doc = await PDFDocument.create();
  const ctx = doc.context;
  const obj = (o: Record<string, unknown>) => ctx.obj(o as never) as unknown as PDFDict;
  const layers = new Map<string, PDFRef>();
  const layer = (name: string) => {
    if (!layers.has(name)) layers.set(name, ctx.register(obj({ Type: 'OCG', Name: PDFString.of(name) })));
    return layers.get(name)!;
  };
  const Helv = ctx.register(obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' }));
  for (const lines of pages) {
    const page = doc.addPage([400, 400]);
    const Properties: Record<string, PDFRef> = {};
    const content = lines.map((line, i) => {
      const [name, words] = typeof line === 'string' ? ['', line] : line;
      const text = `BT /Helv 12 Tf 20 ${370 - 20 * i} Td (${words}) Tj ET`;
      if (!name) return text;
      Properties[`L${i}`] = layer(name);
      return `/OC /L${i} BDC ${text} EMC`;
    });
    page.node.set(PDFName.of('Resources'), obj({ Font: { Helv }, Properties }));
    page.node.set(PDFName.of('Contents'), ctx.register(ctx.stream(content.join('\n'))));
  }
  const rest = settings(layer, doc);
  doc.catalog.set(PDFName.of('OCProperties'), obj({ OCGs: [...layers.values()], ...rest }));
  return doc;
}

/** fullForm() with an XFA entry, as a "hybrid" form saved by Adobe tools has. */
export async function hybridXfaForm(): Promise<ArrayBuffer> {
  const doc = await fullForm();
  const acro = doc.catalog.lookup(PDFName.of('AcroForm'), PDFDict);
  acro.set(PDFName.of('XFA'), doc.context.register(doc.context.flateStream('<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"/>')));
  // Saving with appearance updates would open the form, which strips XFA.
  return ab(await doc.save({ updateFieldAppearances: false }));
}

/** An XFA-only ("dynamic") form: an XFA packet and no normal fields. */
export async function dynamicXfaForm(): Promise<ArrayBuffer> {
  const doc = await plain(1, 'Please wait');
  const ctx = doc.context;
  const xfa = ctx.register(ctx.flateStream('<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"/>'));
  doc.catalog.set(PDFName.of('AcroForm'), ctx.obj({ Fields: [], XFA: xfa }));
  doc.catalog.set(PDFName.of('NeedsRendering'), ctx.obj(true));
  return ab(await doc.save());
}
