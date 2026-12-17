// Page geometry shared by the editor and the PDF worker. A page is SHOWN as
// its visible box (crop box ∩ media box) turned clockwise by /Rotate; stamps
// (page numbers, watermark, typed text, signatures) must be placed and turned
// in that shown frame, or they land sideways or outside the visible area on
// rotated or cropped pages. Conventions match pdf.js's PageViewport at
// scale 1: "display" coordinates start at the top-left of the shown page, in
// points, y growing downward. Pure functions; unit-tested against pdf.js.

/** [x0, y0, x1, y1] in PDF user space (y up). */
export type Box = [number, number, number, number];
export type Rotation = 0 | 90 | 180 | 270;
/** PDF transformation matrix [a b c d e f]. */
export type Matrix = [number, number, number, number, number, number];

export function normRotation(deg: number): Rotation {
  const r = (((Math.round(deg / 90) * 90) % 360) + 360) % 360;
  return r as Rotation;
}

/** Intersection of crop box and media box (what readers show); the media box if they do not overlap. */
export function visibleBox(media: Box, crop?: Box | null): Box {
  const m = order(media);
  if (!crop) return m;
  const c = order(crop);
  const box: Box = [Math.max(m[0], c[0]), Math.max(m[1], c[1]), Math.min(m[2], c[2]), Math.min(m[3], c[3])];
  return box[2] > box[0] && box[3] > box[1] ? box : m;
}
const order = (b: Box): Box => [Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.max(b[0], b[2]), Math.max(b[1], b[3])];

/** Width and height of the page as shown. */
export function displaySize(box: Box, rot: Rotation): { width: number; height: number } {
  const w = box[2] - box[0];
  const h = box[3] - box[1];
  return rot === 90 || rot === 270 ? { width: h, height: w } : { width: w, height: h };
}

/** User space → display (top-left origin, y down). */
export function toDisplay(box: Box, rot: Rotation, x: number, y: number): [number, number] {
  const [x0, y0, x1, y1] = box;
  switch (rot) {
    case 90: return [y - y0, x - x0];
    case 180: return [x1 - x, y - y0];
    case 270: return [y1 - y, x1 - x];
    default: return [x - x0, y1 - y];
  }
}

/** Display (top-left origin, y down) → user space. */
export function toUser(box: Box, rot: Rotation, dx: number, dy: number): [number, number] {
  const [x0, y0, x1, y1] = box;
  switch (rot) {
    case 90: return [x0 + dy, y0 + dx];
    case 180: return [x1 - dx, y0 + dy];
    case 270: return [x1 - dy, y1 - dx];
    default: return [x0 + dx, y1 - dy];
  }
}

/** An upright rectangle on the shown page (left, top, width, height) as a user-space box {x, y, w, h}. */
export function displayRectToUser(box: Box, rot: Rotation, left: number, top: number, width: number, height: number) {
  const [ax, ay] = toUser(box, rot, left, top);
  const [bx, by] = toUser(box, rot, left + width, top + height);
  return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
}

/**
 * Matrix that paints an image XObject (the unit square, row 0 at the top) so
 * it looks UPRIGHT on the shown page while exactly covering the user-space
 * box {x, y, w, h}; this is what the editor's overlay shows for a signature.
 */
export function uprightImageMatrix(box: Box, rot: Rotation, r: { x: number; y: number; w: number; h: number }): Matrix {
  // The box's footprint on the shown page.
  const corners = [
    toDisplay(box, rot, r.x, r.y),
    toDisplay(box, rot, r.x + r.w, r.y),
    toDisplay(box, rot, r.x, r.y + r.h),
    toDisplay(box, rot, r.x + r.w, r.y + r.h),
  ];
  const left = Math.min(...corners.map((c) => c[0]));
  const right = Math.max(...corners.map((c) => c[0]));
  const top = Math.min(...corners.map((c) => c[1]));
  const bottom = Math.max(...corners.map((c) => c[1]));
  // Image corners as shown: bottom-left, bottom-right, top-left → user space.
  const bl = toUser(box, rot, left, bottom);
  const br = toUser(box, rot, right, bottom);
  const tl = toUser(box, rot, left, top);
  return [br[0] - bl[0], br[1] - bl[1], tl[0] - bl[0], tl[1] - bl[1], bl[0], bl[1]];
}

/**
 * Text drawn at angle `shownDeg` (counter-clockwise, as seen on the shown
 * page) must be drawn at this angle in user space: the page's own rotation
 * turns the drawing clockwise, so it is added back.
 */
export const userTextAngle = (shownDeg: number, rot: Rotation) => shownDeg + rot;
