import * as Comlink from 'comlink';
import { useWords } from '../i18n/text';
import { api } from './pdfOps';
import { withoutDelay } from './pdfSpeed';

// Runs in a Web Worker — OFF the main thread, so big jobs never freeze the
// UI. The operations themselves live in pdfOps.ts (testable in Node). This is
// also where the privacy guarantee lives: bytes are processed here in the
// browser and never sent anywhere.

export type { PdfApi } from './pdfOps';
/** Besides the operations: the words of a translated page, handed over by pdfClient before anything else. */
export interface WorkerWords { useWords: typeof useWords }

self.setTimeout = withoutDelay(self.setTimeout);

/** Move result bytes back to the page instead of copying them (structured clone). */
function handBack(result: unknown): unknown {
  if (result instanceof Uint8Array) return Comlink.transfer(result, [result.buffer]);
  if (result && typeof result === 'object') {
    const buffers = Object.values(result).filter((v): v is Uint8Array => v instanceof Uint8Array).map((v) => v.buffer);
    if (buffers.length) return Comlink.transfer(result, buffers);
  }
  return result;
}

const exposed = Object.fromEntries(
  Object.entries(api).map(([name, fn]) => [name, async (...args: unknown[]) => handBack(await (fn as (...a: unknown[]) => unknown)(...args))]),
);

Comlink.expose({ ...exposed, useWords });
