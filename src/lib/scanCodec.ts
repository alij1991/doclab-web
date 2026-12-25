// Scan clean-up's pictures, in the PDF worker: photos are decoded the way the
// browser shows them (EXIF orientation applied) with createImageBitmap and an
// OffscreenCanvas, cleaned by scanClean, and saved again as JPEG, or given
// pixel by pixel in black and white. Browser and worker only.
import { engineText } from './engineText';
import { cleanPage, findPage, luma, pageSize, straighten, type Quad, type ScanMode } from './scanClean';

/** Photos are read at most this size on their long edge: enough for a 300 dpi page, and kind to phone memory. */
const READ_MAX = 4000;

async function bitmapOf(bytes: ArrayBuffer | Uint8Array): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(new Blob([bytes as BlobPart])); // applies EXIF orientation
  } catch {
    throw new Error(engineText('photoUnreadable'));
  }
}

function pixels(bitmap: ImageBitmap, maxSide: number) {
  const k = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * k));
  const h = Math.max(1, Math.round(bitmap.height * k));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, w, h);
  return { rgba: ctx.getImageData(0, 0, w, h).data, w, h, k };
}

async function jpeg(rgba: Uint8ClampedArray, w: number, h: number, quality: number): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext('2d')!.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
  return new Uint8Array(await blob.arrayBuffer());
}

/** The photo's size as shown, and where the page is in it (null when it can't be told apart). */
export async function detectPage(bytes: ArrayBuffer | Uint8Array): Promise<{ w: number; h: number; corners: Quad | null }> {
  const bitmap = await bitmapOf(bytes);
  try {
    const small = pixels(bitmap, 1000);
    const found = findPage(luma(small.rgba, small.w, small.h), small.w, small.h);
    const corners = found ? (found.map((p) => ({ x: p.x / small.k, y: p.y / small.k })) as Quad) : null;
    return { w: bitmap.width, h: bitmap.height, corners };
  } finally {
    bitmap.close();
  }
}

export type Cleaned =
  | { kind: 'jpg'; bytes: Uint8Array; w: number; h: number }
  /** Black and white: 0 or 255 for each pixel. */
  | { kind: 'bw'; bw: Uint8Array; w: number; h: number };

/**
 * The page cut out of a photo, straightened and cleaned. `corners` are in the
 * photo's pixels as shown (null: the whole photo). For a preview, the page
 * is at most `maxSide` pixels and always JPEG.
 */
export async function cleanPhoto(bytes: ArrayBuffer | Uint8Array, mode: ScanMode, corners: Quad | null, maxSide = 3300, preview = false): Promise<Cleaned> {
  const bitmap = await bitmapOf(bytes);
  let src: ReturnType<typeof pixels>;
  let W: number;
  let H: number;
  try {
    W = bitmap.width;
    H = bitmap.height;
    src = pixels(bitmap, preview ? Math.max(maxSide * 1.5, 800) : READ_MAX);
  } finally {
    bitmap.close();
  }
  const whole: Quad = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
  const q = (corners ?? whole).map((p) => ({ x: p.x * src.k, y: p.y * src.k })) as Quad;
  const size = pageSize(q, maxSide, { x: src.w / 2, y: src.h / 2 });
  const page = straighten(src.rgba, src.w, src.h, q, size);
  const out = cleanPage(page, size.w, size.h, mode);
  if (out.bw && !preview) return { kind: 'bw', bw: out.bw, w: size.w, h: size.h };
  let rgba = out.rgba;
  if (!rgba) {
    rgba = new Uint8ClampedArray(size.w * size.h * 4);
    out.bw!.forEach((v, i) => { rgba![i * 4] = v; rgba![i * 4 + 1] = v; rgba![i * 4 + 2] = v; rgba![i * 4 + 3] = 255; });
  }
  return { kind: 'jpg', bytes: await jpeg(rgba, size.w, size.h, preview ? 0.8 : 0.85), w: size.w, h: size.h };
}
