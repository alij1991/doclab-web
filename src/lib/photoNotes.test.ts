import { describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { jpegOrientation } from './exif';
import { photoNotes, withoutNotes, withoutNotesJp2 } from './photoNotes';
import { api } from './pdfOps';
import { xmpList, xmpOne, xmpSteps, xmpText } from './xmp';
import { ab, fakeJpeg, notedPhoto } from '../test/pdfFixtures';

const latin = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

describe('withoutNotes', () => {
  it('leaves the picture and how to show it, and nothing else', () => {
    for (const order of ['II', 'MM'] as const) {
      const { jpeg, plain } = notedPhoto(order);
      expect(latin(jpeg)).toMatch(/Jane Example/);
      expect([...withoutNotes(jpeg)]).toEqual([...plain]);
    }
  });

  it('gives back the very same bytes when there is nothing to leave out', () => {
    const { plain } = notedPhoto();
    expect(withoutNotes(plain)).toBe(plain);
    const small = fakeJpeg(40, 30);
    expect(withoutNotes(small)).toBe(small);
    for (const other of [new Uint8Array(), new Uint8Array([0x89, 0x50, 0x4e, 0x47]), new Uint8Array([0xff, 0xd8]), new Uint8Array([0xff])]) {
      expect(withoutNotes(other)).toBe(other);
    }
  });

  it('finds its way like a decoder: past stray and filling bytes, and to the end of a photo cut short', () => {
    const { plain } = notedPhoto();
    const at = latin(plain).indexOf('\xff\xc2'); // the frame: put things in front of it
    const odd = (...extra: number[]) => new Uint8Array([...plain.subarray(0, at), ...extra, ...plain.subarray(at)]);
    // Bytes left over from a note whose length was wrong, then a note with fill bytes before it.
    expect([...withoutNotes(odd(1, 2, 0xff, 0, 0xff, 0xff, 0xff, 0xfe, 0, 4, 65, 66))]).toEqual([...plain]);
    // A comment that says its length is 0 is only its length.
    expect([...withoutNotes(odd(0xff, 0xfe, 0, 0))]).toEqual([...plain]);
    // Stray bytes in front of the whole photo, as some PDFs have.
    expect([...withoutNotes(new Uint8Array([0x0a, 0xff, 0x0a, ...plain]))]).toEqual([...plain]);
    const cut = plain.subarray(0, plain.length - 4);
    expect(withoutNotes(cut)).toBe(cut);
  });
});

describe('photoNotes', () => {
  it('reads the place, the camera, the date and the names, in both byte orders', () => {
    for (const order of ['II', 'MM'] as const) {
      const notes = photoNotes(notedPhoto(order).jpeg)!;
      expect(notes.place![0]).toBeCloseTo(48.8582, 4);
      expect(notes.place![1]).toBeCloseTo(-2.2945, 4);
      expect(notes).toMatchObject({
        camera: 'Example Phone 12',
        serial: 'SN-0012345',
        names: ['Jane Example', 'Tom & Sons', 'Agency Example'],
        taken: '2026-12-01T14:30:05+01:00',
      });
    }
  });

  it('says a photo has none only when that is so', () => {
    const { plain } = notedPhoto();
    expect(photoNotes(plain)).toBeNull();
    // A line break after the photo is not a note; what a comment says isn't one of the things listed, but it is one.
    expect(photoNotes(new Uint8Array([...plain, 0x0d, 0x0a, 0, 0]))).toBeNull();
    expect(photoNotes(new Uint8Array([0xff, 0xd8, 0xff, 0xfe, 0, 4, 65, 66, ...plain.subarray(2)]))).toEqual({ place: null, camera: '', serial: '', names: [], taken: '' });
  });

  it('is not thrown off by damaged notes', () => {
    const { jpeg } = notedPhoto();
    const start = latin(jpeg).indexOf('Exif');
    for (let i = start; i < start + 400; i += 3) {
      const broken = jpeg.slice();
      broken[i] = 0xf0;
      expect(() => { withoutNotes(broken); photoNotes(broken); }).not.toThrow();
    }
  });

  it('copes with notes that are cut off after any number of bytes', () => {
    for (const order of ['II*\0\x08\0\0\0\x01\0', 'MM\0*\0\0\0\x08\0\x01']) {
      for (let size = 0; size <= order.length; size++) {
        const note = [...`Exif\0\0${order.slice(0, size)}`].map((c) => c.charCodeAt(0));
        const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, note.length + 2, ...note, 0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9]);
        expect(photoNotes(jpeg)).toMatchObject({ place: null, camera: '' });
      }
    }
  });
});

describe('withoutNotesJp2', () => {
  const box = (type: string, data: number[]) => [0, 0, 0, data.length + 8, ...[...type].map((c) => c.charCodeAt(0)), ...data];
  const start = [...box('jP  ', [0x0d, 0x0a, 0x87, 0x0a]), ...box('ftyp', [1, 2, 3, 4]), ...box('jp2h', [5, 6])];
  it('drops the boxes with notes', () => {
    const file = new Uint8Array([...start, ...box('xml ', [60, 62]), ...box('uuid', [7, 7, 7]), ...box('jp2c', [8, 9])]);
    expect([...withoutNotesJp2(file)]).toEqual([...start, ...box('jp2c', [8, 9])]);
  });
  it('leaves everything else as it is: a picture without boxes, or with a last box that runs to the end', () => {
    for (const file of [[0xff, 0x4f, 0xff, 0x51], [...start, 0, 0, 0, 0, 0x6a, 0x70, 0x32, 0x63, 8, 9], [...start, 0, 0, 0, 99, 1, 1, 1, 1], []]) {
      const bytes = new Uint8Array(file);
      expect(withoutNotesJp2(bytes)).toBe(bytes);
    }
  });
});

describe('XMP', () => {
  const xml = `<rdf:Description xmp:CreatorTool="Word &quot;365&quot;" xmpMM:DocumentID='uuid:1'>
    <dc:title><rdf:Alt><rdf:li xml:lang="x-default">Offer &#8211; &#x41;<![CDATA[ <b>]]></rdf:li></rdf:Alt></dc:title>
    <dc:creator><rdf:Seq><rdf:li>Jane</rdf:li><rdf:li>Tom</rdf:li><rdf:li>Jane</rdf:li></rdf:Seq></dc:creator>
    <dc:creatorX>no</dc:creatorX><pdf:Producer>One value</pdf:Producer><pdf:Keywords/>
    <xmpMM:History><rdf:Seq><rdf:li stEvt:action="created"/><rdf:li><x>saved</x></rdf:li></rdf:Seq></xmpMM:History></rdf:Description>`;
  it('gives lists, single values and attributes as they read', () => {
    expect(xmpOne(xml, 'dc:title')).toBe('Offer – A <b>');
    expect(xmpList(xml, 'dc:creator')).toEqual(['Jane', 'Tom']);
    expect(xmpOne(xml, 'xmp:CreatorTool')).toBe('Word "365"');
    expect(xmpOne(xml, 'xmpMM:DocumentID')).toBe('uuid:1');
    expect(xmpOne(xml, 'pdf:Producer')).toBe('One value');
    expect(xmpOne(xml, 'pdf:Keywords')).toBe('');
    expect(xmpSteps(xml, 'xmpMM:History')).toBe(2);
  });
  it('reads it in each Unicode form', () => {
    const utf16 = (s: string, big: boolean, mark: boolean) =>
      new Uint8Array([...(mark ? '\ufeff' : ''), ...s].flatMap((c) => { const pair = [c.charCodeAt(0) >> 8, c.charCodeAt(0) & 0xff]; return big ? pair : pair.reverse(); }));
    for (const big of [true, false]) for (const mark of [true, false]) expect(xmpText(utf16('<é>', big, mark)).replace('\ufeff', '')).toBe('<é>');
    expect(xmpText(new TextEncoder().encode('<é>'))).toBe('<é>');
  });
});

describe('Images to PDF', () => {
  it('leaves out what a photo says about its owner, and still turns it the right way up', async () => {
    const { jpeg, plain } = notedPhoto('II', 6);
    expect(jpegOrientation(jpeg)).toBe(6);
    const pdf = await api.imagesToPdf([{ name: 'photo.jpg', kind: 'jpg', bytes: ab(jpeg) }]);
    const text = latin(pdf);
    for (const word of ['Jane', 'Exif', 'Phone 12', 'SN-0012345', 'adobe.com/xap', 'Photoshop', 'comment', 'ftypmp42']) expect(text).not.toContain(word);
    expect(text).toContain(latin(plain));
    const { width, height } = (await PDFDocument.load(pdf)).getPage(0).getSize();
    expect(height).toBeGreaterThan(width);
  });
});
