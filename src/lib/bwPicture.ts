// A black and white picture for a PDF, one bit a pixel, packed whichever way
// is smaller: as fax machines do it, for print and handwriting, or the usual
// way, for pictures full of speckles.
import type { PDFDocument, PDFRef } from '@cantoo/pdf-lib';
import { faxG4 } from './faxG4';
import { packBits } from './scanClean';

/** Adds the picture to `doc`: `bw` has 0 or 255 for each pixel. */
export function bwPicture(doc: PDFDocument, bw: Uint8Array, w: number, h: number): PDFRef {
  const about = { Type: 'XObject', Subtype: 'Image', Width: w, Height: h, ColorSpace: 'DeviceGray', BitsPerComponent: 1 };
  const usual = doc.context.flateStream(packBits(bw, w, h), about);
  const fax = faxG4(bw, w, h);
  return doc.context.register(
    fax.length < usual.contents.length
      ? doc.context.stream(fax, { ...about, Filter: 'CCITTFaxDecode', DecodeParms: { K: -1, Columns: w, Rows: h } })
      : usual,
  );
}
