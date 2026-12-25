// OCR's last step, in the PDF worker: lay each page's invisible text over the
// page. The text reader (ocr.ts) returns, per page, a one-page PDF holding
// only text drawn invisibly (render mode 3) in Tesseract's glyphless font,
// sized to the page image it read, which shows the page as a reader shows it.
// That page is drawn over the original as a form, stretched to the visible
// box and turned with the page, so every word sits over its picture on
// turned and cropped pages too. The pages' own content is not touched.
import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFStream,
  concatTransformationMatrix,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
} from '@cantoo/pdf-lib';
import { engineText } from './engineText';
import { uprightImageMatrix } from './pageGeometry';
import { pageFrame } from './pageFrame';
import { loadPdf } from './pdfLoad';
import { dedupeStreams, removeUnreachable } from './pdfCompress';

/** The text layer for one page: `page` is 0-based, `pdf` a one-page text-only PDF. */
export interface TextLayer {
  page: number;
  pdf: Uint8Array;
}

/** A layer must be text only: a picture in it would cover the page. */
function hasPictures(layer: PDFDocument): boolean {
  const xobjects = layer.getPage(0).node.Resources()?.lookup(PDFName.of('XObject'));
  if (!(xobjects instanceof PDFDict)) return false;
  return xobjects.entries().some(([, v]) => {
    const o = layer.context.lookup(v);
    return o instanceof PDFStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image');
  });
}

/** Lay each layer over its page. Returns how many pages got one. */
export async function addTextLayersTo(doc: PDFDocument, layers: TextLayer[]): Promise<number> {
  const pages = doc.getPages();
  let added = 0;
  for (const layer of layers) {
    const page = pages[layer.page];
    if (!page) continue;
    const src = await loadPdf(layer.pdf);
    if (src.getPageCount() !== 1 || hasPictures(src)) throw new Error(engineText('badTextLayer'));
    const [form] = await doc.embedPdf(src, [0]);
    if (!form || !(form.width > 0) || !(form.height > 0)) continue;
    // The layer's page is the page as shown; map it onto the visible box the
    // way an upright picture of the page would be.
    const { box, rot } = pageFrame(page);
    const m = uprightImageMatrix(box, rot, { x: box[0], y: box[1], w: box[2] - box[0], h: box[3] - box[1] });
    const name = page.node.newXObject('OCR', form.ref);
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(m[0] / form.width, m[1] / form.width, m[2] / form.height, m[3] / form.height, m[4], m[5]),
      drawObject(name),
      popGraphicsState(),
    );
    added++;
  }
  if (added) {
    // pdf-lib writes the forms only when saving; write them now, so the copy
    // of each layer's page it no longer needs can be dropped, and keep one of
    // the identical small fonts every layer brings.
    await doc.flush();
    removeUnreachable(doc);
    dedupeStreams(doc);
  }
  return added;
}
