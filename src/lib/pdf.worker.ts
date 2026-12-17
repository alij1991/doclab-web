import * as Comlink from 'comlink';
import { api } from './pdfOps';

// Runs in a Web Worker — OFF the main thread, so big jobs never freeze the
// UI. The operations themselves live in pdfOps.ts (testable in Node). This is
// also where the privacy guarantee lives: bytes are processed here in the
// browser and never sent anywhere.

export type { PdfApi } from './pdfOps';

Comlink.expose(api);
