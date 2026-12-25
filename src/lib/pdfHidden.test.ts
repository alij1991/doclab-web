import { describe, expect, it } from 'vitest';
import { zlibSync } from 'fflate';
import {
  PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFStream, PDFString, decodePDFRawStream, type PDFObject,
} from '@cantoo/pdf-lib';
import { HIDDEN_KINDS, earlierVersions, isoDate } from './pdfHidden';
import { api, type HiddenData } from './pdfOps';
import { ab, addAnnot, layered, notedPhoto, plain, save, unlistPage } from '../test/pdfFixtures';

const N = (s: string) => PDFName.of(s);
const ALL = [...HIDDEN_KINDS];
const load = (bytes: Uint8Array | ArrayBuffer) => PDFDocument.load(bytes, { updateMetadata: false, preserveXFA: true });
const clean = async (bytes: ArrayBuffer, opts: Parameters<typeof api.cleanHidden>[1] = { remove: ALL }) => ab(await api.cleanHidden(bytes, opts));

/** Everything a file says, wherever it says it: every string and name, and every stream unpacked. */
async function allWords(bytes: ArrayBuffer): Promise<string> {
  const doc = await load(bytes);
  const words: string[] = [];
  const todo: PDFObject[] = [...doc.context.enumerateIndirectObjects().map(([, o]) => o), ...Object.values(doc.context.trailerInfo).filter((o) => o !== undefined)];
  while (todo.length) {
    const o = todo.pop()!;
    if (o instanceof PDFString || o instanceof PDFHexString || o instanceof PDFName) words.push(o.decodeText());
    else if (o instanceof PDFArray) todo.push(...o.asArray());
    else if (o instanceof PDFDict) for (const [k, v] of o.entries()) todo.push(k, v);
    else if (o instanceof PDFStream) {
      todo.push(o.dict);
      if (!(o instanceof PDFRawStream)) continue;
      const latin = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
      words.push(latin(o.contents));
      try { words.push(latin(decodePDFRawStream(o).decode())); } catch { /* a picture */ }
    }
  }
  return words.join('\n');
}

const XMP = `<x:xmpmeta><rdf:RDF><rdf:Description xmp:CreatorTool="Writer 9" xmp:CreateDate="2026-03-03T14:02:12+01:00">
  <dc:creator><rdf:Seq><rdf:li>Jane Example</rdf:li></rdf:Seq></dc:creator><dc:title><rdf:Alt><rdf:li xml:lang="x-default">XMP title</rdf:li></rdf:Alt></dc:title>
  <xmpMM:History><rdf:Seq><rdf:li stEvt:action="created"/><rdf:li stEvt:action="saved" stEvt:when="secret-history"/></rdf:Seq></xmpMM:History>
</rdf:Description></rdf:RDF></x:xmpmeta>`;

/** Three pages that give away everything the Hidden data tool looks for. Every secret has "secret" or "Jane" in it. */
async function gossip(): Promise<{ bytes: ArrayBuffer; doc: PDFDocument }> {
  const doc = await plain(3, 'Letter');
  const ctx = doc.context;
  const obj = (o: Record<string, unknown>) => ctx.obj(o as never) as unknown as PDFDict;
  const reg = (o: Record<string, unknown>) => ctx.register(obj(o));
  const stream = (data: string | Uint8Array, dict: Record<string, unknown> = {}) => ctx.register(ctx.stream(data, dict as never));
  const str = (s: string) => PDFString.of(s.replace(/\\/g, '\\\\'));
  const cat = doc.catalog;
  const [one, two, three] = [0, 1, 2].map((i) => doc.getPage(i).node as PDFDict) as [PDFDict, PDFDict, PDFDict];

  // Properties, XMP and the ID
  ctx.trailerInfo.Info = reg({
    Title: PDFHexString.fromText('Draft for Jané'), Author: str('Jane Example'), Subject: str('A secret subject'), Keywords: str('secret, words'),
    Creator: str('Writer 9'), Producer: str('Secret PDF Library'), CreationDate: str("D:20260303140212+01'00'"), ModDate: str('D:20260305091100Z'),
    Company: str('Jane & Sons'), Trapped: 'False', 'AAPL:Keywords': [str('secret'), str('words')],
  });
  cat.set(N('Metadata'), stream(XMP, { Type: 'Metadata', Subtype: 'XML' }));
  ctx.trailerInfo.ID = ctx.obj([PDFHexString.of('5ec2e7'), PDFHexString.of('5ec2e7')]);
  cat.set(N('Threads'), ctx.obj([reg({ Type: 'Thread', I: { Author: str('Jane of the thread') } })]));

  // Pictures: a photo, the same one packed once more, a JPEG 2000 with a box of notes, and one with XMP beside it
  const photo = notedPhoto().jpeg;
  const image = { Type: 'XObject', Subtype: 'Image', Width: 40, Height: 30, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 };
  const box = (type: string, data: string) => String.fromCharCode(0, 0, 0, data.length + 8) + type + data;
  const jp2 = new Uint8Array([...box('jP  ', '\r\n\x87\n') + box('uuid', 'secret place') + box('jp2c', 'the picture')].map((c) => c.charCodeAt(0)));
  const pictures = {
    Photo: stream(photo, { ...image, Filter: 'DCTDecode' }),
    Packed: stream(zlibSync(photo), { ...image, Filter: ['FlateDecode', 'DCTDecode'], DecodeParms: [null, { ColorTransform: 1 }] }),
    Jp2: stream(jp2, { ...image, Filter: 'JPXDecode' }),
    Flat: stream('pixels', { ...image, Metadata: stream(XMP.replace('Jane Example', 'Jane the photographer'), { Type: 'Metadata', Subtype: 'XML' }) }),
  };
  // Drawings with data for the program that made them. A font may have any name, those included.
  const drawing = stream('0 0 5 5 re f', {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 5, 5], LastModified: str('D:20260304000000Z'),
    PieceInfo: { Illustrator: { LastModified: str('D:20260304000000Z'), Private: stream('secret layers') } },
    'PTEX.FileName': str('/home/jane/secret.pdf'), 'PTEX.InfoDict': { Author: str('Jane') }, OPI: { '1.3': { F: str('secret.tif') } },
  });
  const Helv = reg({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' });
  one.set(N('Resources'), obj({ XObject: { ...pictures, Drawing: drawing }, Font: { AA: Helv, AF: Helv, EF: Helv, Next: Helv }, ExtGState: {} }));
  doc.getPage(0).node.addContentStream(stream('q /Photo Do /Packed Do /Jp2 Do /Flat Do /Drawing Do Q BT /AA 1 Tf /AF 1 Tf /EF 1 Tf /Next 1 Tf ET'));
  one.set(N('Thumb'), stream('secret little picture', { Width: 1, Height: 1 }));
  one.set(N('LastModified'), str('D:20260304000000Z'));
  two.set(N('CropBox'), ctx.obj([72, 72, 540, 720]));
  three.set(N('CropBox'), ctx.obj([0, 0, 611.9, 792])); // the whole page, but for a hair
  one.set(N('PieceInfo'), obj({ ADBE_CompoundType: { LastModified: str('D:20260304000000Z'), Private: 'Header' } }));
  two.set(N('Metadata'), stream('secret page notes', { Type: 'Metadata', Subtype: 'XML' }));
  cat.set(N('SpiderInfo'), obj({ V: 1, C: [reg({ URL: str('http://secret.example') })] }));

  // Comments, links and a form
  const note = addAnnot(doc, 0, { Subtype: 'Text', Contents: str('Is this right?'), T: str('Jane Example'), M: str('D:20260304'), CreationDate: str('D:20260304'), NM: str('secret-id') });
  addAnnot(doc, 0, { Subtype: 'Popup', Parent: note, T: str('Jane Example'), M: str('D:20260304') });
  addAnnot(doc, 0, { Subtype: 'Text', IRT: note, T: str('Jane the boss'), StateModel: str('Review'), State: str('Accepted'), Contents: str('Accepted set by Jane the boss'), F: 30 });
  addAnnot(doc, 1, { Subtype: 'Highlight', T: str('Tom'), M: str('D:20260304'), IRT: note });
  addAnnot(doc, 1, { Subtype: 'Link', A: { S: 'URI', URI: str('https://doc-lab.net') }, M: str('D:20260304'), NM: str('secret-link') });
  addAnnot(doc, 1, { Subtype: 'Link', A: { S: 'URI', URI: str('file:///C:/Users/jane%20e/secret.docx') } });
  addAnnot(doc, 1, { Subtype: 'Link', A: { S: 'GoToR', F: str('chapter2.pdf'), D: [0, 'Fit'], Next: [{ S: 'Launch', Win: { F: str('\\\\server\\jane\\secret.exe') } }] } });
  addAnnot(doc, 1, { Subtype: 'Link', A: { S: 'GoToR', F: { Type: 'Filespec', UF: str('/C/Users/jane/secret.pdf') }, D: [0, 'Fit'] } });
  cat.set(N('URI'), obj({ Base: str('file:///C:/Users/jane/secret%20work/') }));
  const signature = reg({ Type: 'Sig', Filter: 'Adobe.PPKLite', ByteRange: [0, 1, 2, 3], Contents: PDFHexString.of('5ec7e7'), Name: str('Jane Example') });
  const form = doc.getForm();
  form.createTextField('full_name').addToPage(doc.getPage(2), { x: 72, y: 600, width: 200, height: 24 });
  const field = form.getTextField('full_name').acroField.dict;
  field.set(N('AA'), obj({ K: { S: 'JavaScript', JS: str('secret()') }, C: { S: 'JavaScript', JS: str('secret()') } }));
  const sign = addAnnot(doc, 2, { Subtype: 'Widget', FT: 'Sig', T: str('sign_here'), V: signature });
  const acro = cat.lookup(N('AcroForm'), PDFDict);
  acro.lookup(N('Fields'), PDFArray).push(sign);
  acro.set(N('SigFlags'), ctx.obj(3));
  // Adobe's copy of the form in XML
  acro.set(N('XFA'), ctx.obj([
    str('template'), stream('<template><field name="sum"><calculate><script>secret() / 2 > 1</script></calculate><event><script name="none"/></event></field></template>'),
    str('datasets'), stream(new TextEncoder().encode('<xfa:datasets><answer>Grün</answer></xfa:datasets>')), str('xmpmeta'), stream(XMP), str('postamble'), stream('</xdp:xdp>'),
  ] as never));
  cat.set(N('Perms'), obj({ DocMDP: signature }));
  cat.set(N('DSS'), obj({ Certs: [stream('secret certificate')] }));

  // Tags: one description is a path, the other a formula
  cat.set(N('StructTreeRoot'), reg({ Type: 'StructTreeRoot', K: [
    reg({ S: 'Figure', Alt: PDFHexString.fromText('Description: C:\\Users\\jane\\Pictures\\Tower at night.jpg') }),
    reg({ S: 'Formula', Alt: str('f:\\mathbb{R}\\to\\mathbb{R}') }),
  ] }));

  // Attached files: one for the file, one for page 3, one pinned to a page
  const attached = (name: string) => reg({ Type: 'Filespec', F: str(name), UF: str(name), EF: { F: stream(`secret inside ${name}`, { Type: 'EmbeddedFile' }) } });
  cat.set(N('Names'), obj({ EmbeddedFiles: { Names: [str('a'), attached('C:\\Users\\jane\\secret budget.xlsx')] }, JavaScript: { Names: [str('start'), reg({ S: 'JavaScript', JS: str('secret()') })] } }));
  cat.set(N('Collection'), obj({ Type: 'Collection' }));
  three.set(N('AF'), ctx.obj([attached('page.xml')]));
  const pin = addAnnot(doc, 2, { Subtype: 'FileAttachment', FS: attached('pinned.txt'), Contents: str('See the secret file') });
  addAnnot(doc, 2, { Subtype: 'Popup', Parent: pin });
  addAnnot(doc, 2, { Subtype: 'Text', IRT: addAnnot(doc, 2, { Subtype: 'Text', IRT: pin, Contents: str('A secret answer') }), Contents: str('and the secret answer to that') });
  const film = attached('film.mp4');
  addAnnot(doc, 2, { Subtype: 'RichMedia', RichMediaContent: { Assets: { Names: [str('secret film.mp4'), film] }, Configurations: [{ Instances: [{ Asset: film }] }] } });

  // Scripts and actions that run by themselves, and layers
  cat.set(N('OpenAction'), obj({ S: 'URI', URI: str('https://secret.example/opened') }));
  one.set(N('AA'), obj({ O: { S: 'JavaScript', JS: str('secret()') } }));
  const layer = (Name: string) => reg({ Type: 'OCG', Name: str(Name), Usage: { CreatorInfo: { Creator: str('Drawing 8'), Subtype: 'Artwork' } } });
  const layers = [layer('Prices'), layer('Text')];
  cat.set(N('OCProperties'), obj({ OCGs: layers, D: { OFF: [layers[0]] } }));

  reg({ Note: str('secret left behind by an earlier save') });
  return { bytes: ab(await doc.save({ updateFieldAppearances: false })), doc };
}

const NOTHING: Partial<HiddenData> = {
  properties: false, title: '', author: '', subject: '', keywords: '', programs: [], created: '', changed: '', others: [], history: 0,
  places: [], cameras: [], serials: [], taken: [], thumbnails: 0, versions: 0, oldPages: 0, oldNotes: 0, unshown: 0,
};

describe('hidden data: what a file gives away', () => {
  it('lists every kind, with the names that tell which', async () => {
    const found = await api.hiddenData([(await gossip()).bytes]);
    expect(found).toMatchObject({
      properties: true, title: 'Draft for Jané', author: 'Jane Example', subject: 'A secret subject', keywords: 'secret, words',
      programs: ['Writer 9', 'Secret PDF Library'], created: '2026-03-03T14:02:12+01:00', changed: '2026-03-05T09:11:00Z',
      others: [{ name: 'Company', value: 'Jane & Sons' }], history: 2,
      pictures: { count: 4, names: ['Jane Example', 'Tom & Sons', 'Agency Example', 'Jane the photographer'] },
      cameras: ['Example Phone 12'], serials: ['SN-0012345'], taken: ['2026-12-01T14:30:05+01:00'],
      comments: { count: 2, names: ['Jane Example', 'Jane the boss', 'Tom'] },
      files: { count: 4 }, scripts: { count: 7 }, signatures: { count: 1, names: ['Jane Example'] },
      thumbnails: 1, layersOff: ['Prices'], cropped: 1, versions: 0, oldPages: 0, oldNotes: 0, unshown: 0,
    });
    expect(found.places).toHaveLength(1);
    expect([...found.files.names].sort()).toEqual(['film.mp4', 'page.xml', 'pinned.txt', 'secret budget.xlsx']);
    expect([...found.paths.names].sort()).toEqual([
      '/C/Users/jane/secret.pdf', 'C:/Users/jane e/secret.docx', 'C:/Users/jane/secret work/', 'C:\\Users\\jane\\Pictures\\Tower at night.jpg', 'C:\\Users\\jane\\secret budget.xlsx', '\\\\server\\jane\\secret.exe',
    ]);
    expect([...found.appData.names].sort()).toEqual(['Acrobat', 'Drawing 8', 'Illustrator', 'OPI', 'TeX', 'Web Capture']);
  });

  it('takes the properties from XMP when the file has only that', async () => {
    const { doc } = await gossip();
    doc.context.trailerInfo.Info = undefined;
    expect(await api.hiddenData([await save(doc)])).toMatchObject({ properties: true, title: 'XMP title', author: 'Jane Example', programs: ['Writer 9'], created: '2026-03-03T14:02:12+01:00' });
  });

  it('takes them from the copy Adobe keeps of a form when they are nowhere else', async () => {
    const { doc } = await gossip();
    doc.context.trailerInfo.Info = undefined;
    doc.catalog.delete(N('Metadata'));
    const bytes = ab(await doc.save({ updateFieldAppearances: false }));
    expect(await api.hiddenData([bytes])).toMatchObject({ properties: true, title: 'XMP title', author: 'Jane Example' });
    expect((await api.hiddenData([await clean(bytes, { remove: [] })])).properties).toBe(false);
  });

  it('finds answers and comments no page has any more; a clean copy has none, and the rest of the form works', async () => {
    const doc = await plain(3);
    const form = doc.getForm();
    const box = { x: 10, y: 50, width: 100, height: 20 };
    const answer = (name: string, said: string, ...pages: number[]) => {
      const field = form.createTextField(name);
      field.setText(said);
      for (const i of pages) field.addToPage(doc.getPage(i), box);
      return field;
    };
    answer('all.kept', 'KEPT', 0);
    answer('all.gone', 'SECRET one', 1);
    answer('both', 'SHOWN', 1, 2);
    form.createCheckBox('tick').addToPage(doc.getPage(1), box);
    const lost = answer('never', 'SECRET two');
    const field = form.acroForm.dict;
    field.set(N('CO'), doc.context.obj([lost.ref, form.getTextField('all.kept').ref]));
    // A comment somebody took off its page, and the reply that still leads to it.
    const old = addAnnot(doc, 0, { Subtype: 'Text', T: PDFString.of('Ann'), Contents: PDFString.of('SECRET three') });
    doc.getPage(0).node.lookup(N('Annots'), PDFArray).remove(1);
    addAnnot(doc, 0, { Subtype: 'Text', Contents: PDFString.of('KEPT too'), IRT: old, Popup: doc.context.register(doc.context.obj({ Subtype: 'Popup', Rect: [0, 0, 9, 9], Contents: PDFString.of('KEPT window') })) });
    unlistPage(doc, 1);
    const bytes = await save(doc);
    expect(await api.hiddenData([bytes, bytes])).toMatchObject({ oldPages: 2, oldNotes: 6 });
    const out = await clean(bytes, { remove: [] });
    expect(await api.hiddenData([out])).toMatchObject({ oldPages: 0, oldNotes: 0 });
    expect(await allWords(bytes)).toMatch(/SECRET/);
    expect(await allWords(out)).not.toMatch(/SECRET/);
    const left = (await PDFDocument.load(out)).getForm();
    expect(left.getFields().map((f) => [f.getName(), f.acroField.getWidgets().length])).toEqual([['all.kept', 1], ['both', 1]]);
    expect(left.getTextField('both').getText()).toBe('SHOWN');
    expect(await allWords(out)).toMatch(/KEPT too/);
    expect(await allWords(out)).toMatch(/KEPT window/);
  });

  it('leaves the fields of a form that draws itself: they are on no page', async () => {
    const doc = await plain(1);
    const field = doc.context.register(doc.context.obj({ FT: 'Tx', T: PDFString.of('a'), V: PDFString.of('drawn by Adobe') }));
    doc.catalog.set(N('AcroForm'), doc.context.obj({ Fields: [field], XFA: PDFString.of('<xdp/>') }));
    const bytes = await save(doc);
    expect(await api.hiddenData([bytes])).toMatchObject({ oldNotes: 0 });
    expect(await allWords(await clean(bytes, { remove: [] }))).toMatch(/drawn by Adobe/);
  });

  it('counts a comment when only its window says who wrote it', async () => {
    const doc = await plain(1);
    addAnnot(doc, 0, { Subtype: 'Popup', T: PDFString.of('Ann'), Parent: addAnnot(doc, 0, { Subtype: 'Text', Contents: PDFString.of('Yes') }) });
    expect((await api.hiddenData([await save(doc)])).comments).toEqual({ count: 1, names: ['Ann'] });
  });

  it('finds pages that were taken out, and pictures no page shows; a clean copy has neither', async () => {
    const doc = await plain(3, 'Secret page');
    const ctx = doc.context;
    const image = (more: Record<string, unknown> = {}) => ctx.register(ctx.stream(`picture`, { Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8, ...more } as never));
    const mask = image();
    const list = { XObject: ctx.obj({ A: image(), B: image({ SMask: mask }), C: image() }) };
    for (const [i, name] of ['A', 'B', 'C'].entries()) {
      const { node } = doc.getPage(i);
      node.lookup(N('Resources'), PDFDict).set(N('XObject'), list.XObject);
      node.addContentStream(ctx.register(ctx.stream(`/${name} Do`)));
    }
    const item = ctx.register(ctx.obj({ Title: PDFString.of('Two'), Dest: [doc.getPage(1).ref, 'Fit'] }));
    doc.catalog.set(N('Outlines'), ctx.register(ctx.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 })));
    unlistPage(doc, 1);
    const bytes = await save(doc);
    expect(await api.hiddenData([bytes, bytes])).toMatchObject({ oldPages: 2, unshown: 2 });
    const out = await clean(bytes, { remove: [] });
    expect(await api.hiddenData([out])).toMatchObject({ oldPages: 0, unshown: 0 });
    // What a page says is written as codes in its content.
    const codes = (s: string) => [...s].map((c) => c.charCodeAt(0).toString(16)).join('').toUpperCase();
    const [before, after] = [await allWords(bytes), await allWords(out)];
    expect([1, 2, 3].map((n) => before.includes(codes(`Secret page ${n}`)))).toEqual([true, true, true]);
    expect([1, 2, 3].map((n) => after.includes(codes(`Secret page ${n}`)))).toEqual([true, false, true]);
  });

  it('finds nothing in a file that says nothing', async () => {
    const { doc } = { doc: await plain(1) };
    doc.context.trailerInfo.Info = undefined;
    const found = await api.hiddenData([await save(doc)]);
    expect(found).toMatchObject(NOTHING);
    for (const kind of ALL) expect(found[kind], kind).toEqual({ count: 0, names: [] });
  });

  it('counts the files of one document together', async () => {
    const { bytes } = await gossip();
    const other = await plain(1);
    other.setTitle('Added');
    addAnnot(other, 0, { Subtype: 'Text', T: PDFString.of('Ann') });
    const found = await api.hiddenData([bytes, await save(other), bytes]);
    expect(found).toMatchObject({ title: 'Draft for Jané', comments: { count: 5, names: ['Jane Example', 'Jane the boss', 'Tom', 'Ann'] }, pictures: { count: 8 }, layersOff: ['Prices', 'Prices'], cropped: 2 });
  });
});

describe('hidden data: a clean copy', () => {
  it('has none of it left, wherever it was, and nothing of DocLab', async () => {
    const { bytes } = await gossip();
    expect((await allWords(bytes)).match(/secret|jane|5ec/gi)!.length).toBeGreaterThan(50);
    const out = await clean(bytes);
    const words = await allWords(out);
    expect(words.match(/.*(?:secret|jane|5ec2e7|5ec7e7|doclab|pdf-lib|2026|Drawing 8|Phone 12).*/gi)).toBeNull();
    const found = await api.hiddenData([out]);
    expect(found).toMatchObject(NOTHING);
    for (const kind of ALL) expect(found[kind], kind).toEqual({ count: 0, names: [] });
  });

  it('keeps the pages, the form, the comments themselves, and links that work for others', async () => {
    const doc = await load(await clean((await gossip()).bytes));
    expect(doc.getPageCount()).toBe(3);
    expect(doc.getForm().getFields().map((f) => f.getName())).toEqual(['full_name', 'sign_here']);
    const words = await allWords(ab(await doc.save()));
    for (const kept of ['Is this right?', 'Accepted', 'https://doc-lab.net', '<answer>Gr\u00c3\u00bcn</answer>', '<calculate>', '</xdp:xdp>', 'chapter2.pdf', 'Description: Tower at night.jpg', 'f:\\mathbb{R}\\to\\mathbb{R}', 'the picture', 'pixels', 'Prices']) expect(words).toContain(kept);
    // Fonts keep their names, even odd ones; the photo is the same picture, out of its second packing.
    const resources = doc.getPage(0).node.lookup(N('Resources'), PDFDict);
    expect(resources.lookup(N('Font'), PDFDict).keys().map((k) => k.decodeText())).toEqual(['AA', 'AF', 'EF', 'Next']);
    const pictures = resources.lookup(N('XObject'), PDFDict);
    const { plain: photo } = notedPhoto();
    for (const name of ['Photo', 'Packed']) {
      const s = pictures.lookup(N(name)) as PDFRawStream;
      expect([...s.contents], name).toEqual([...photo]);
      expect(s.dict.get(N('Filter')), name).toBe(N('DCTDecode'));
    }
    expect((pictures.lookup(N('Packed')) as PDFRawStream).dict.lookup(N('DecodeParms'), PDFDict).get(N('ColorTransform'))?.toString()).toBe('1');
  });

  it('takes out only what is ticked', async () => {
    const { bytes } = await gossip();
    const before = await api.hiddenData([bytes]);
    for (const kind of ALL) {
      const after = await api.hiddenData([await clean(bytes, { remove: [kind], properties: { title: 'T', author: '', subject: '', keywords: '', keepRest: false } })]);
      expect(after[kind].count, kind).toBe(0);
      for (const other of ALL) {
        // A path can be the name of an attached file, and goes with it.
        if (other !== kind && !(kind === 'files' && other === 'paths')) expect(after[other], `${other} after ${kind}`).toEqual(before[other]);
      }
    }
  });

  it('writes the properties that were typed, and keeps the others when asked', async () => {
    const { bytes } = await gossip();
    const typed = { title: ' Offer – 報告 ', author: '', subject: '', keywords: 'a, b' };
    const only = await clean(bytes, { remove: [], properties: { ...typed, keepRest: false } });
    expect(await api.hiddenData([only])).toMatchObject({ properties: true, title: 'Offer – 報告', author: '', subject: '', keywords: 'a, b', programs: [], created: '', others: [], history: 0 });
    const rest = await clean(bytes, { remove: [], properties: { ...typed, keepRest: true } });
    expect(await api.hiddenData([rest])).toMatchObject({ title: 'Offer – 報告', author: '', programs: ['Writer 9', 'Secret PDF Library'], created: '2026-03-03T14:02:12+01:00', others: [{ name: 'Company', value: 'Jane & Sons' }], history: 0 });
    // The old keywords are not kept in the list Macs make of them.
    const { context } = await load(rest);
    expect(context.lookup(context.trailerInfo.Info, PDFDict).keys().map((k) => k.decodeText()).sort()).toEqual(['Company', 'CreationDate', 'Creator', 'Keywords', 'ModDate', 'Producer', 'Title', 'Trapped']);
    // Nothing typed is the same as removing them.
    expect((await api.hiddenData([await clean(bytes, { remove: [], properties: { title: ' ', author: '', subject: '', keywords: '', keepRest: false } })])).properties).toBe(false);
  });

  it('leaves the page a file opens at', async () => {
    const doc = await plain(2);
    doc.catalog.set(N('OpenAction'), doc.context.obj({ S: 'GoTo', D: [doc.getPage(1).ref, 'Fit'] }));
    expect((await api.hiddenData([await save(doc)])).scripts.count).toBe(0);
    expect((await load(await clean(await save(doc)))).catalog.has(N('OpenAction'))).toBe(true);
  });

  it('keeps a signature that is not ticked, with the seal that goes with it', async () => {
    const doc = await load(await clean((await gossip()).bytes, { remove: ALL.filter((k) => k !== 'signatures') }));
    expect(doc.catalog.has(N('Perms'))).toBe(true);
    expect((await api.hiddenData([ab(await doc.save())])).signatures).toEqual({ count: 1, names: ['Jane Example'] });
  });

  it('says so instead of saving when something can not be taken out', async () => {
    const doc = await plain(1);
    // A script in a place where the standard has none.
    doc.catalog.set(N('Odd'), doc.context.obj([[{ S: 'JavaScript', JS: PDFString.of('x') }]]));
    const bytes = await save(doc);
    await expect(clean(bytes, { remove: ['scripts'] })).rejects.toThrow('nothing was saved');
    expect((await clean(bytes, { remove: ['comments'] })).byteLength).toBeGreaterThan(0);
  });

  it('cuts the paths under which attached files are listed, keeps the files, and keeps the list in order', async () => {
    const doc = await plain(1);
    const file = (F: string) => ({ Type: 'Filespec', F: PDFString.of(F), EF: { F: doc.context.register(doc.context.flateStream('data')) } });
    const listed = (names: [string, string][]) => names.flatMap(([key, F]) => [PDFString.of(key), doc.context.register(doc.context.obj(file(F) as never))]);
    const kids = [
      { Names: listed([['C:/Users/jane/plan.xlsx', 'plan.xlsx'], ['D:/jane/plan.xlsx', 'plan.xlsx']]) },
      { Names: listed([['file:a.txt', 'file:a.txt'], ['notes', 'notes']]) },
    ].map((kid) => doc.context.register(doc.context.obj(kid as never)));
    doc.catalog.set(N('Names'), doc.context.obj({ EmbeddedFiles: { Kids: kids } }));
    const bytes = await save(doc);
    expect((await api.hiddenData([bytes])).paths.names).toEqual(expect.arrayContaining(['C:/Users/jane/plan.xlsx', 'D:/jane/plan.xlsx']));
    const out = await clean(bytes, { remove: ['paths'] });
    expect(await allWords(out)).not.toMatch(/jane|file:/);
    const files = (await load(out)).catalog.lookup(N('Names'), PDFDict).lookup(N('EmbeddedFiles'), PDFDict).lookup(N('Names'), PDFArray).asArray();
    expect(files.filter((_, i) => i % 2 === 0).map((key) => (key as PDFString).decodeText())).toEqual(['notes', 'a.txt', 'plan.xlsx', 'plan.xlsx (2)']);
    expect(await api.hiddenData([out])).toMatchObject({ files: { count: 4 }, paths: { count: 0 } });
  });

  it('finds paths and scripts in odd places: more than one in a text, beside a program that is started, in an action that plays a film', async () => {
    const doc = await plain(1);
    const link = (A: Record<string, unknown>) => addAnnot(doc, 0, { Subtype: 'Link', A });
    link({ S: 'Launch', Win: { F: PDFString.of('excel.exe'), P: PDFString.of('/x C:/Users/jane/plan.xlsx') } });
    link({ S: 'Launch', Win: { F: PDFString.of('excel.exe'), D: PDFString.of('C:/Users/jane') } });
    link({ S: 'Rendition', JS: PDFString.of('jane()') });
    doc.catalog.set(N('StructTreeRoot'), doc.context.obj({ Type: 'StructTreeRoot', K: { S: 'Figure', Alt: PDFString.of('C:/Users/jane/a D:/pictures/x.jpg') } }));
    const bytes = await save(doc);
    expect(await api.hiddenData([bytes])).toMatchObject({ paths: { count: 3 }, scripts: { count: 1 } });
    const words = await allWords(await clean(bytes));
    expect(words).not.toMatch(/jane/);
    expect(words).toContain('x.jpg');
  });

  it('keeps what plain colours mean on a page, which its content never names', async () => {
    const doc = await plain(1);
    const icc = doc.context.register(doc.context.flateStream('profile', { N: 3 }));
    const page = doc.getPage(0).node;
    page.set(N('Resources'), doc.context.obj({ ColorSpace: { DefaultRGB: ['ICCBased', icc], DefaultCMYK: ['ICCBased', icc], Unused: ['ICCBased', icc] } }));
    const bytes = await save(doc);
    for (const out of [await clean(bytes), ab(await api.redact(bytes, [], []))]) {
      const spaces = (await load(out)).getPage(0).node.Resources()!.lookup(N('ColorSpace'), PDFDict);
      expect(spaces.keys().map((k) => k.decodeText())).toEqual(['DefaultRGB', 'DefaultCMYK']);
    }
  });

  it('works on files with hidden layers and leaves them hidden', async () => {
    const doc = await layered([['Always', ['Prices', '100']]], (layer) => ({ D: { BaseState: 'OFF', ON: [], Order: [layer('Prices')] } }));
    const bytes = await save(doc);
    expect((await api.hiddenData([bytes])).layersOff).toEqual(['Prices']);
    expect((await api.hiddenData([await clean(bytes)])).layersOff).toEqual(['Prices']);
  });
});

describe('the other tools', () => {
  it('redacting takes the notes out of photos on every page, and what programs kept for themselves', async () => {
    const { bytes } = await gossip();
    const out = ab(await api.redact(bytes, [], []));
    expect(await api.hiddenData([out])).toMatchObject({ pictures: { count: 0 }, appData: { count: 0 }, files: { count: 0 }, scripts: { count: 0 }, places: [], title: '', author: '', others: [] });
  });
  it('compressing drops them too, since nothing on the page needs them', async () => {
    const doc = await plain(1);
    const photo = notedPhoto().jpeg;
    const ref = doc.context.register(doc.context.stream(photo, { Type: 'XObject', Subtype: 'Image', Width: 40, Height: 30, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode' }));
    doc.getPage(0).node.newXObject('Photo', ref);
    doc.context.register(doc.context.stream('x'.repeat(5000))); // something to win
    const r = await api.compress(await save(doc), { level: 'light' });
    expect(r.unchanged).toBe(false);
    expect((await api.hiddenData([ab(r.bytes)])).pictures.count).toBe(0);
  });
});

describe('earlierVersions', () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  /** A file saved once, then changed `changes` times by adding to its end. */
  const grown = (changes: number, front = '%PDF-1.4\n', first = 'xref\n0 2\n') => {
    let file = `${front}1 0 obj\n<<>>\nendobj\n`;
    let at = file.length;
    file += `${first}trailer\n<</Size 2/Root 1 0 R>>\nstartxref\n${at}\n%%EOF\n`;
    for (let i = 0; i < changes; i++) {
      const previous = at;
      at = file.length;
      file += `xref\n1 1\n0000000009 00000 n\ntrailer\n<</Size 2/Root 1 0 R/Prev ${previous}>>\nstartxref\n${at}\n%%EOF\n`;
    }
    return { file, at };
  };
  it('counts what was added to the end', () => {
    for (const n of [0, 1, 3]) expect(earlierVersions(bytes(grown(n).file))).toBe(n);
  });
  it('knows the ways a new file can have two tables', () => {
    // Word: a second table without entries, for old readers.
    const { file, at } = grown(0);
    expect(earlierVersions(bytes(`${file}xref\r\n0 0\r\ntrailer\r\n<</Size 2/Root 1 0 R/Prev ${at}/XRefStm 9>>\r\nstartxref\r\n${file.length}\r\n%%EOF`))).toBe(0);
    // Made for the web: the table of the first page comes first, and names the main one.
    expect(earlierVersions(bytes(grown(1, '%PDF-1.4\n9 0 obj\n<</Linearized 1/L 99>>\nendobj\n').file))).toBe(0);
    expect(earlierVersions(bytes(grown(2, '%PDF-1.4\n9 0 obj\n<</Linearized 1/L 99>>\nendobj\n').file))).toBe(1);
  });
  it('reads tables in streams, and copes with odd files', () => {
    const one = '%PDF-1.5\n1 0 obj\n<</Type/XRef/Size 2>>\nstream\nendstream\nendobj\n';
    const two = `${one}2 0 obj\n<</Type/XRef/Size 3/Prev 9>>\nstream\nendstream\nendobj\nstartxref\n${one.length}\n%%EOF`;
    expect(earlierVersions(bytes(two))).toBe(1);
    const inFront = 'mail header\r\n';
    expect(earlierVersions(bytes(inFront + two))).toBe(1); // counted from the start of the PDF
    expect(earlierVersions(bytes(two.replace('/Prev 9', `/Prev ${one.length}`)))).toBe(0); // names itself
    for (const odd of ['', '%PDF-1.4', 'startxref\n', 'startxref\n99999\n%%EOF', two.replace('/Prev 9', '/Prev 0')]) expect(earlierVersions(bytes(odd))).toBe(0);
  });
  it('a copy has none', async () => {
    const doc = await plain(1);
    expect(earlierVersions(new Uint8Array(await clean(await save(doc))))).toBe(0);
  });
});

it('isoDate reads PDF and XMP dates', () => {
  const dates: Record<string, string> = {
    "D:20260303140212+01'00'": '2026-03-03T14:02:12+01:00', 'D:20260303140212Z': '2026-03-03T14:02:12Z', "D:20260303140212-0330": '2026-03-03T14:02:12-03:30',
    'D:20260303140212': '2026-03-03T14:02:12', 'D:202603031402': '2026-03-03T14:02:00', 'D:2026': '2026-01-01', '20260303': '2026-03-03',
    '2026-03-03T14:02:12.123+01:00': '2026-03-03T14:02:12+01:00', '2026-03-03': '2026-03-03', '2026-03-03T14:02Z': '2026-03-03T14:02:00Z', 'Tuesday': '', '': '',
  };
  for (const [from, to] of Object.entries(dates)) expect(isoDate(from), from).toBe(to);
});
