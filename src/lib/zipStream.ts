// A zip built as it goes, for exports of many pages. Each file is added as
// soon as it is ready and kept as a Blob, which the browser may hold on disk,
// instead of every file waiting in memory for one zip at the end. Files are
// stored, not compressed: PNG and JPEG are compressed already.
import { Zip, ZipPassThrough } from 'fflate';

export interface ZipBuilder {
  add(name: string, bytes: Uint8Array): void;
  /** The finished zip. Nothing can be added after. */
  finish(): Blob;
}

export function zipBuilder(): ZipBuilder {
  const parts: Blob[] = [];
  let failure: Error | null = null;
  const zip = new Zip((err, chunk) => {
    if (err) failure = err;
    else parts.push(new Blob([chunk as BlobPart]));
  });
  return {
    add(name, bytes) {
      if (failure) throw failure;
      const file = new ZipPassThrough(name);
      zip.add(file);
      file.push(bytes, true);
    },
    finish() {
      zip.end();
      if (failure) throw failure;
      return new Blob(parts, { type: 'application/zip' });
    },
  };
}
