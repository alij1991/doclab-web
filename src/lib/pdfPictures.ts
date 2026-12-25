// The photos inside a PDF. A JPEG goes into a PDF as it is, with everything
// its camera wrote beside the picture (see photoNotes), so the place where a
// photo was taken can be read out of a PDF, and layout programs add their own
// notes to each picture on top. dropPictureNotes() takes all of that out and
// leaves the pictures as they are.
import { PDFArray, PDFDict, PDFName, PDFRawStream, decodePDFRawStream, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { withoutNotes, withoutNotesJp2 } from './photoNotes';

const N = (s: string) => PDFName.of(s);
const itemsOf = (o: PDFObject | undefined): PDFObject[] => (o instanceof PDFArray ? o.asArray() : []);

/** The bytes of a JPEG or JPEG 2000 picture, taken out of any other coding around them. Null when it is neither. */
export function photoIn(s: PDFRawStream): { bytes: Uint8Array; jpeg: boolean; bare: boolean } | null {
  const ctx = s.dict.context;
  const filter = s.dict.lookup(N('Filter'));
  const filters = filter instanceof PDFArray ? filter.asArray().map((f) => ctx.lookup(f)!) : [filter];
  const last = filters.at(-1);
  const jpeg = last === N('DCTDecode') || last === N('DCT');
  if (!jpeg && last !== N('JPXDecode')) return null;
  if (filters.length === 1) return { bytes: s.contents, jpeg, bare: true };
  try {
    const parms = itemsOf(s.dict.lookup(N('DecodeParms'))).slice(0, -1);
    const around = ctx.obj({ Filter: filters.slice(0, -1) as PDFObject[], ...(parms.length ? { DecodeParms: parms } : {}) });
    return { bytes: decodePDFRawStream(PDFRawStream.of(around, s.contents)).decode(), jpeg, bare: false };
  } catch {
    return null; // a damaged picture: no reader shows it either
  }
}

export function dropPictureNotes(doc: PDFDocument): void {
  const ctx = doc.context;
  for (const [ref, s] of ctx.enumerateIndirectObjects()) {
    if (!(s instanceof PDFRawStream)) continue;
    if (s.dict.get(N('Subtype')) === N('Image')) s.dict.delete(N('Metadata'));
    const photo = photoIn(s);
    if (!photo) continue;
    const bytes = photo.jpeg ? withoutNotes(photo.bytes) : withoutNotesJp2(photo.bytes);
    if (bytes === photo.bytes) continue;
    const dict = s.dict.clone(ctx);
    dict.delete(N('Length'));
    if (!photo.bare) {
      // The coding around it gained nothing: a JPEG is compressed already.
      const own = itemsOf(dict.lookup(N('DecodeParms'))).at(-1);
      dict.set(N('Filter'), N(photo.jpeg ? 'DCTDecode' : 'JPXDecode'));
      if (ctx.lookup(own) instanceof PDFDict) dict.set(N('DecodeParms'), own!);
      else dict.delete(N('DecodeParms'));
    }
    ctx.assign(ref, PDFRawStream.of(dict, bytes));
  }
}
