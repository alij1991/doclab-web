// OCR in the browser with tesseract.js (Apache-2.0), served from this site
// (public/ocr, staged by scripts/copy-ocr-assets.mjs): no CDN, no upload.
// Each page image comes back as a one-page PDF holding only the text, drawn
// invisibly in Tesseract's glyphless font, so text in any of the offered
// languages can be searched and copied; ocrLayer.ts lays it over the page.
//
// The engine runs in its own workers (classic workers from /ocr/, never blob
// URLs) and loads its WebAssembly with importScripts: the CSP's
// 'wasm-unsafe-eval' is all it needs. Its only text-to-code calls sit behind
// globalThis checks that every browser this site supports passes first.
import type Tesseract from 'tesseract.js';
import { ocr as en } from '../i18n/en/editor.json';
import { section } from '../i18n/text';

const t = section('ocr', en);

export type OcrStage = 'engine' | 'language' | 'starting';

export interface OcrPage {
  /** The text layer: a one-page PDF with nothing but invisible text. */
  pdf: Uint8Array;
  /** Words read on the page. */
  words: number;
  /** Tesseract's mean word confidence, 0 to 100. */
  confidence: number;
}

export interface OcrEngine {
  /** How many pages it reads at once. */
  readonly workers: number;
  /** Read one page image (a PGM, see ocrImage.greyPgm) drawn at `dpi`. */
  read(image: Uint8Array, dpi: number): Promise<OcrPage>;
  /** Stop and free the workers. Pages still being read are abandoned. */
  stop(): Promise<void>;
}

/** Pages to read at once: one per spare core, at most three, and one on small devices. */
export function ocrWorkerCount(cores: number, memoryGb: number | undefined): number {
  if (memoryGb !== undefined && memoryGb < 4) return 1;
  return Math.max(1, Math.min(3, Math.floor(cores) - 1));
}

// tesseract.js reports: loading tesseract core, initializing tesseract,
// loading language traineddata, initializing api.
const STAGE: Record<string, OcrStage> = {
  'loading tesseract core': 'engine',
  'initializing tesseract': 'engine',
  'loading language traineddata': 'language',
  'initializing api': 'starting',
};

const stoppedError = () => Object.assign(new Error('Stopped'), { name: 'AbortError' });

/**
 * Start the text reader for language `lang` with `workers` workers. The first
 * one downloads the engine and the language, which the service worker then
 * keeps; the others start from that copy. Aborting `signal` stops it: reads
 * still running or waiting are rejected and the workers are closed.
 */
export async function startOcr(lang: string, workers: number, onStage?: (stage: OcrStage) => void, signal?: AbortSignal): Promise<OcrEngine> {
  if (signal?.aborted) throw stoppedError();
  const mod = await import('tesseract.js');
  const T = ((mod as unknown as { default?: typeof Tesseract }).default ?? mod) as typeof Tesseract;
  const base = new URL('/ocr/', location.href).href;
  let seen: OcrStage | null = null;
  const make = (report: boolean) =>
    T.createWorker(lang, 1 /* OEM.LSTM_ONLY: the compact models have no legacy engine */, {
      workerPath: `${base}worker.min.js`,
      corePath: `${base}core`,
      langPath: `${base}lang`,
      workerBlobURL: false,
      gzip: false, // they are, but aren't named so (see copy-ocr-assets.mjs): the worker looks inside
      cacheMethod: 'none', // the service worker keeps the files; nothing goes into IndexedDB
      logger: (m: Tesseract.LoggerMessage) => {
        const stage = STAGE[m.status];
        if (report && stage && stage !== seen) {
          seen = stage;
          onStage?.(stage);
        }
      },
    });

  const scheduler = T.createScheduler();
  const waiting = new Set<(e: Error) => void>();
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    for (const reject of waiting) reject(stoppedError());
    waiting.clear();
    await scheduler.terminate().catch(() => {});
  };
  signal?.addEventListener('abort', () => void stop(), { once: true });
  let count = 0;
  try {
    const first = await make(true);
    if (stopped) { await first.terminate().catch(() => {}); throw stoppedError(); }
    scheduler.addWorker(first);
    count = 1;
    // More workers read pages side by side. They are a bonus: one that can't
    // start (short of memory, say) is simply left out.
    const extra = await Promise.allSettled(Array.from({ length: Math.max(0, workers - 1) }, () => make(false)));
    for (const r of extra) {
      if (r.status !== 'fulfilled') continue;
      if (stopped) { await r.value.terminate().catch(() => {}); continue; }
      scheduler.addWorker(r.value);
      count++;
    }
    if (stopped) throw stoppedError();
  } catch (e) {
    await stop();
    if (signal?.aborted) throw stoppedError();
    // A worker whose files can't be fetched (offline before the first use)
    // fails with no error at all; say what happened, so the page can too.
    throw e instanceof Error ? e : new Error('Failed to fetch the text reader');
  }

  return {
    workers: count,
    read(image, dpi) {
      if (stopped) return Promise.reject(stoppedError());
      return new Promise<OcrPage>((resolve, reject) => {
        waiting.add(reject);
        const options = { pdfTextOnly: true, user_defined_dpi: String(Math.round(dpi)) } as Partial<Tesseract.RecognizeOptions>;
        scheduler
          // Encoded image bytes are passed straight through to Tesseract; the typings only list Node's Buffer.
          .addJob('recognize', image as unknown as Tesseract.ImageLike, options, { pdf: true, text: true })
          .then(({ data }) => {
            if (!data.pdf) throw new Error(t('noLayer'));
            resolve({
              pdf: data.pdf instanceof Uint8Array ? data.pdf : new Uint8Array(data.pdf),
              words: (data.text.match(/\S+/g) ?? []).length,
              confidence: data.confidence,
            });
          })
          .catch(reject)
          .finally(() => waiting.delete(reject));
      });
    },
    stop,
  };
}
