// Picked image files → what the PDF engine embeds (JPEG or PNG). JPEG and PNG
// pass through untouched: the engine embeds them as they are and applies EXIF
// orientation itself. WebP, GIF, BMP and HEIC are decoded by the BROWSER's own
// decoders (no extra code is shipped; HEIC works where the browser can open
// it, which today means Safari) and re-encoded, at most 16.7 million pixels:
// Safari draws nothing bigger, so a 24 or 48 megapixel iPhone photo used to
// fail; it is scaled down instead. Browser-only module.
import { IMAGE_MAX_PIXELS, fitPixels } from './memoryBudget';

export type ImageKind = 'jpg' | 'png';
export interface ReadyImage {
  name: string;
  kind: ImageKind;
  bytes: ArrayBuffer;
}

const BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  gif: 'image/gif', bmp: 'image/bmp', heic: 'image/heic', heif: 'image/heif',
};
const SUPPORTED = new Set(Object.values(BY_EXTENSION));

/** For <input accept>: every type and extension the tools take. */
export const IMAGE_ACCEPT = [...SUPPORTED, ...Object.keys(BY_EXTENSION).map((e) => '.' + e)].join(',');

/** The image type from the browser, or from the extension when the browser gives none (HEIC on Windows). */
export function imageTypeOf(file: File): string | null {
  const t = file.type.toLowerCase().replace('image/jpg', 'image/jpeg');
  if (SUPPORTED.has(t)) return t;
  return BY_EXTENSION[file.name.toLowerCase().split('.').pop() ?? ''] ?? null;
}
export const isSupportedImage = (file: File) => imageTypeOf(file) !== null;

/** True when any sampled pixel is not fully opaque (sampled, so huge pictures stay quick). */
function hasTransparency(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const data = ctx.getImageData(0, 0, w, h).data;
  const pixels = w * h;
  const step = Math.max(1, Math.floor(pixels / 1_000_000)) * 4;
  for (let i = 3; i < data.length; i += step) if (data[i]! < 255) return true;
  return false;
}

/**
 * Ready an image for the PDF. Converted images become PNG when they are
 * graphics (GIF, BMP) or have transparency, JPEG at quality 0.92 otherwise.
 * Throws an Error whose message names the file and says what to do.
 */
export async function prepareImage(file: File): Promise<ReadyImage> {
  const type = imageTypeOf(file);
  if (type === 'image/jpeg') return { name: file.name, kind: 'jpg', bytes: await file.arrayBuffer() };
  if (type === 'image/png') return { name: file.name, kind: 'png', bytes: await file.arrayBuffer() };
  if (!type) throw new Error(`“${file.name}” isn't an image DocLab can use (JPG, PNG, WebP, GIF, BMP or HEIC).`);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file); // applies EXIF orientation by default
  } catch {
    if (type === 'image/heic' || type === 'image/heif') {
      throw new Error(`This browser can't open HEIC photos such as “${file.name}”. Safari on a Mac, iPhone or iPad can; elsewhere, save the photo as JPG first.`);
    }
    throw new Error(`“${file.name}” couldn't be read as an image. It may be damaged.`);
  }
  const fit = fitPixels(bitmap.width, bitmap.height, IMAGE_MAX_PIXELS);
  const canvas = document.createElement('canvas');
  canvas.width = fit.w;
  canvas.height = fit.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(`“${file.name}” is too large for this browser to convert.`);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, fit.w, fit.h);
  bitmap.close();
  const asPng = type === 'image/gif' || type === 'image/bmp' || hasTransparency(ctx, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, asPng ? 'image/png' : 'image/jpeg', 0.92));
  if (!blob) throw new Error(`“${file.name}” is too large for this browser to convert.`);
  return { name: file.name, kind: asPng ? 'png' : 'jpg', bytes: await blob.arrayBuffer() };
}
