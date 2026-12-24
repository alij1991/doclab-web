// Two things that make pdf-lib slow on large files, put right for every tool
// at once: pdf-lib only runs in the PDF worker, and pdf.worker.ts loads this.
// Both are only about time. The files come out the same, byte for byte.
import { PDFCrossRefStream, type PDFRef } from '@cantoo/pdf-lib';

// One: pdf-lib keeps the list of the objects in a file sorted by looking for
// each one's place from the start of the list. It writes them in order, so the
// place is always the end, and every object cost a walk past all the others:
// twice the objects took four times as long. The end is now tried first.
interface ObjectList {
  entries: { ref: PDFRef }[];
  appendEntry(entry: { ref: PDFRef }): void;
}
const list = PDFCrossRefStream.prototype as unknown as ObjectList; // private to pdf-lib
const findPlace = list.appendEntry;
list.appendEntry = function (entry) {
  const last = this.entries[this.entries.length - 1];
  if (last && last.ref.objectNumber > entry.ref.objectNumber) findPlace.call(this, entry);
  else this.entries.push(entry);
};

/**
 * Two: after every 100 objects it reads and every 50 it writes, pdf-lib pauses
 * with setTimeout(…, 0), so that a page it runs in stays usable. Browsers make
 * each of these last at least 4 ms, a second for a file with 20,000 objects.
 * This gives `timer` back with such pauses made as short as they can be: a
 * message to oneself arrives as soon as everything else had its turn.
 *
 * Leaving them out altogether is no faster, and needs more memory: the browser
 * uses them to clear away what the last step left behind, such as a whole copy
 * of the file. (A job put off by no time at all can't be cancelled any more;
 * nothing in the worker does that.)
 */
export function withoutDelay(timer: typeof setTimeout): typeof setTimeout {
  const { port1, port2 } = new MessageChannel();
  const jobs: (() => void)[] = [];
  port1.onmessage = () => jobs.shift()!();
  return ((job: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    if (ms || typeof job !== 'function') return timer(job, ms, ...args);
    jobs.push(() => job(...args));
    port2.postMessage(null);
    return 0;
  }) as typeof setTimeout;
}
