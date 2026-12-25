import * as Comlink from 'comlink';
import { engineText } from './engineText';
import { translatedWords } from '../i18n/text';
import type { PdfApi, WorkerWords } from './pdf.worker';

let remote: Comlink.Remote<PdfApi> | null = null;

/** Hand `buf` itself to the worker: moved, not copied. Only for buffers the caller won't use again. */
export const give = <T extends ArrayBuffer>(buf: T): T => Comlink.transfer(buf, [buf]);
/** Hand the worker a copy of `buf` (the caller keeps the original), moved rather than copied twice. */
export const giveCopy = (buf: ArrayBuffer): ArrayBuffer => give(buf.slice(0));
/** Move the buffers inside one argument, e.g. a list of files. */
export const giveAll = <T>(value: T, buffers: ArrayBuffer[]): T => Comlink.transfer(value, buffers);
/**
 * Lets the worker report progress to `report`, until `stop`. A report travels
 * on a channel of its own and can come in after the result, when it would
 * replace what the page says about that.
 */
export function reporter<A extends unknown[]>(report: (...args: A) => void) {
  let over = false;
  return { progress: Comlink.proxy((...args: A) => { if (!over) report(...args); }), stop: () => { over = true; } };
}

/**
 * Lazily start the PDF worker (one per tab) and return a Comlink proxy.
 * Calling `pdfApi().merge(...)` looks like a normal async call but runs
 * in the worker thread.
 *
 * If the worker cannot start (its script failed to load, e.g. offline before
 * it was ever cached) or dies, every pending call is REJECTED with a readable
 * error instead of hanging forever ("Opening…" that never ends), and the next
 * call starts a fresh worker.
 */
export function pdfApi(): Comlink.Remote<PdfApi> {
  if (remote) return remote;
  const worker = new Worker(new URL('./pdf.worker.ts', import.meta.url), { type: 'module' });
  let fail: (e: Error) => void = () => {};
  const failed = new Promise<never>((_, reject) => { fail = reject; });
  failed.catch(() => {}); // only observed through the race below

  const wrapped = Comlink.wrap<PdfApi>(worker);
  // The worker writes page numbers and explains problems in the page's
  // language: a translated page's words go in first, before any other call.
  const words = translatedWords();
  if (words) (wrapped as unknown as Comlink.Remote<WorkerWords>).useWords(words).catch(() => {});
  const guarded = new Proxy(wrapped, {
    get(target, prop) {
      const member = Reflect.get(target, prop) as unknown;
      if (typeof member !== 'function') return member;
      return (...args: unknown[]) =>
        Promise.race([(member as (...a: unknown[]) => Promise<unknown>)(...args), failed]);
    },
  }) as Comlink.Remote<PdfApi>;

  // Surface worker-level failures (load error, crash) that bypass Comlink's
  // per-call promise — otherwise they'd vanish silently.
  worker.addEventListener('error', (e) => {
    console.error('[pdf.worker] error:', e.message, (e.filename || '?') + ':' + (e.lineno ?? '?'));
    fail(new Error(engineText('cantStart')));
    if (remote === guarded) remote = null; // the next call starts a fresh worker
    worker.terminate();
  });
  worker.addEventListener('messageerror', (e) => {
    console.error('[pdf.worker] message could not be deserialized', e.data);
  });
  remote = guarded;
  return remote;
}
