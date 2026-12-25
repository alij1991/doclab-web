import type { ImageCodec, Pixels } from './pdfCompress';

// The picture work of Compress, done with the browser's own JPEG decoder and
// encoder on an OffscreenCanvas inside the PDF worker. Pictures never leave
// the browser. Where the canvas is missing, or adds noise when read back (an
// anti-fingerprinting setting that would damage every picture), there is no
// codec and Compress only compacts the file's structure.

type Source = ImageBitmap | OffscreenCanvas;

function canvas(w: number, h: number): [OffscreenCanvas, OffscreenCanvasRenderingContext2D] {
  const c = new OffscreenCanvas(w, h);
  const x = c.getContext('2d');
  if (!x) throw new Error('No 2D canvas');
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = 'high';
  return [c, x];
}

/** Scale in halving steps, which keeps detail smooth in every browser, then to the exact size. */
function scaled(src: Source, w: number, h: number, tw: number, th: number): OffscreenCanvas {
  let cur: Source = src;
  let cw = w;
  let ch = h;
  while (cw >= tw * 2 && ch >= th * 2) {
    const nw = Math.max(tw, Math.round(cw / 2));
    const nh = Math.max(th, Math.round(ch / 2));
    const [c, x] = canvas(nw, nh);
    x.drawImage(cur, 0, 0, nw, nh);
    if (cur !== src) release(cur as OffscreenCanvas);
    cur = c;
    cw = nw;
    ch = nh;
  }
  const [out, x] = canvas(tw, th);
  x.drawImage(cur, 0, 0, tw, th);
  if (cur !== src) release(cur as OffscreenCanvas);
  return out;
}

/** Let go of a canvas's pixels now rather than at garbage collection. */
function release(c: OffscreenCanvas): void {
  c.width = 0;
  c.height = 0;
}

async function encodeJpeg(c: OffscreenCanvas, quality: number): Promise<Uint8Array | null> {
  try {
    const blob = await c.convertToBlob({ type: 'image/jpeg', quality });
    if (blob.type !== 'image/jpeg') return null; // the browser fell back to another format
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return bytes[0] === 0xff && bytes[1] === 0xd8 ? bytes : null;
  } finally {
    release(c);
  }
}

function readsBackExactly(): boolean {
  try {
    const [, x] = canvas(4, 4);
    const img = new ImageData(4, 4);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = (i * 37) & 255;
      img.data[i + 1] = (i * 91) & 255;
      img.data[i + 2] = (i * 13) & 255;
      img.data[i + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    const back = x.getImageData(0, 0, 4, 4).data;
    return back.every((v, i) => v === img.data[i]);
  } catch {
    return false;
  }
}

const imageData = (px: Pixels) => new ImageData(px.data as Uint8ClampedArray<ArrayBuffer>, px.width, px.height);

let cached: ImageCodec | null | undefined;

/** The browser's codec, or null where pictures can't be re-encoded safely. */
export function browserCodec(): ImageCodec | null {
  if (cached !== undefined) return cached;
  cached = null;
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap !== 'function' || typeof ImageData === 'undefined') return null;
  try {
    if (typeof new OffscreenCanvas(1, 1).convertToBlob !== 'function') return null;
  } catch {
    return null;
  }
  if (!readsBackExactly()) return null;
  /** Decode a JPEG and hand it, scaled, to `use`. Null when it can't be read, or isn't the picture the PDF describes. */
  async function fromJpeg<T>(jpeg: Uint8Array, w: number, h: number, tw: number, th: number, use: (c: OffscreenCanvas) => T | Promise<T>): Promise<T | null> {
    let bmp: ImageBitmap | null = null;
    try {
      // The PDF's own colour space describes the samples: no colour management here.
      bmp = await createImageBitmap(new Blob([jpeg as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }), {
        colorSpaceConversion: 'none',
        premultiplyAlpha: 'none',
      });
      if (bmp.width !== w || bmp.height !== h) return null;
      return await use(scaled(bmp, w, h, tw, th));
    } catch {
      return null;
    } finally {
      bmp?.close();
    }
  }
  const read = (c: OffscreenCanvas): Pixels => {
    const { width, height } = c;
    const { data } = c.getContext('2d')!.getImageData(0, 0, width, height);
    release(c);
    return { width, height, data };
  };
  cached = {
    pixelsFromJpeg: (jpeg, w, h, tw, th) => fromJpeg(jpeg, w, h, tw, th, read),
    jpegFromJpeg: (jpeg, w, h, tw, th, quality) => fromJpeg(jpeg, w, h, tw, th, (c) => encodeJpeg(c, quality)),
    async jpegFromPixels(px, tw, th, quality) {
      let bmp: ImageBitmap | null = null;
      try {
        bmp = await createImageBitmap(imageData(px));
        return await encodeJpeg(scaled(bmp, px.width, px.height, tw, th), quality);
      } catch {
        return null;
      } finally {
        bmp?.close();
      }
    },
    async resize(px, tw, th) {
      let bmp: ImageBitmap | null = null;
      try {
        bmp = await createImageBitmap(imageData(px));
        return read(scaled(bmp, px.width, px.height, tw, th));
      } catch {
        return null;
      } finally {
        bmp?.close();
      }
    },
  };
  return cached;
}
