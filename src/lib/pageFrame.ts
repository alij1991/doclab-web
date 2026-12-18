import type { PDFPage } from '@cantoo/pdf-lib';
import { normRotation, visibleBox, type Box, type Rotation } from './pageGeometry';

/** The visible box and rotation a reader shows this page with. */
export function pageFrame(page: PDFPage): { box: Box; rot: Rotation } {
  const m = page.getMediaBox();
  const c = page.getCropBox();
  return {
    box: visibleBox([m.x, m.y, m.x + m.width, m.y + m.height], [c.x, c.y, c.x + c.width, c.y + c.height]),
    rot: normRotation(page.getRotation().angle),
  };
}
