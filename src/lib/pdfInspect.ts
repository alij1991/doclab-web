import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFInvalidObject,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
  type PDFObject,
} from '@cantoo/pdf-lib';
import { countOwnComments } from './pdfAnnots';

// Opening checks shared by every tool: can the file be opened at all, and what
// will an export from DocLab NOT carry over? Every tool rebuilds the output
// from copied pages, so document-level structures are dropped; the UI uses
// `losses` to say so BEFORE the user downloads anything.

/** Structures an export does not keep. */
export type Loss =
  | 'forms' // AcroForm fields or XFA: the output is no longer a fillable form
  | 'bookmarks' // outline
  | 'attachments' // embedded files or file-attachment annotations
  | 'internalLinks' // links that jump to another page of the same file
  | 'pageLabels' // custom page numbering (i, ii, 1, 2 …)
  | 'tags' // logical structure for screen readers
  | 'pdfa' // PDF/A conformance claim (output intents / XMP)
  | 'restrictions' // owner-password permission settings
  | 'openPassword'; // the password needed to open the file (the copy opened is decrypted)

/** Why a file could not be opened. `password`: it needs one and none was given;
 *  `wrongPassword`: the one given doesn't open it; `certificate`: it is
 *  locked to a digital certificate, which DocLab can't open. */
export type OpenProblem = 'empty' | 'notPdf' | 'damaged' | 'password' | 'wrongPassword' | 'certificate';

export interface PdfInfo {
  pages: number;
  problem: OpenProblem | null;
  losses: Loss[];
  /**
   * Set for encrypted files that opened: protected by an owner password alone
   * (permission restrictions; anyone can open them), or by a password the
   * visitor typed. It holds a decrypted copy that every tool must work on
   * instead of the original.
   */
  decrypted: Uint8Array | null;
  /** Comments DocLab saved earlier (see pdfAnnots), which the editor can make editable again. */
  ownComments?: number;
}

const failed = (problem: OpenProblem): PdfInfo => ({ pages: 0, problem, losses: [], decrypted: null });

/** "%PDF-" within the first 1024 bytes, where readers look for it. */
export function hasPdfHeader(bytes: ArrayBuffer | Uint8Array): boolean {
  const all = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const n = Math.min(all.length, 1024);
  for (let i = 0; i + 4 < n; i++) {
    if (all[i] === 0x25 && all[i + 1] === 0x50 && all[i + 2] === 0x44 && all[i + 3] === 0x46 && all[i + 4] === 0x2d) {
      return true;
    }
  }
  return false;
}

/** analyze() plus the parsed document, for callers that want to reuse it (Merge). Never throws. */
export async function inspect(bytes: ArrayBuffer, password?: string): Promise<{ info: PdfInfo; doc: PDFDocument | null }> {
  const none = (problem: OpenProblem) => ({ info: failed(problem), doc: null });
  if (bytes.byteLength === 0) return none('empty');
  if (!hasPdfHeader(bytes)) return none('notPdf');

  // Parse without decrypting first, so an encrypted file is told apart from a
  // damaged one (pdf-lib throws the same way for both otherwise).
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    return none('damaged');
  }

  let decrypted: Uint8Array | null = null;
  const losses: Loss[] = [];
  if (doc.isEncrypted) {
    const encryptRef = doc.context.trailerInfo.Encrypt;
    const encryptDict = encryptRef ? doc.context.lookup(encryptRef) : undefined;
    // Only the standard password handler is supported; certificate (public-key) security is not.
    if (encryptDict instanceof PDFDict && encryptDict.get(PDFName.of('Filter')) !== PDFName.of('Standard')) {
      return none('certificate');
    }
    const raw = doc;
    // Files protected only by an owner password open with an empty user
    // password in every reader. Anything else needs the real password, which
    // only the visitor can give: it is never guessed or bypassed.
    let opened: PDFDocument | null = null;
    let typed = false;
    try {
      opened = await PDFDocument.load(bytes, { password: '', updateMetadata: false });
    } catch {
      if (!password) return none('password');
      try {
        opened = await PDFDocument.load(bytes, { password, updateMetadata: false });
        typed = true;
      } catch {
        return none('wrongPassword');
      }
    }
    doc = opened;
    try {
      decrypted = await decryptedCopy(doc, raw);
    } catch {
      return none('damaged');
    }
    losses.push(typed ? 'openPassword' : 'restrictions');
  }

  let pages = 0;
  try {
    pages = doc.getPageCount();
  } catch {
    return none('damaged');
  }
  if (pages === 0) return none('damaged');

  losses.push(...detectLosses(doc));
  let ownComments = 0;
  try { ownComments = countOwnComments(doc); } catch { /* unreadable annotations: nothing to make editable */ }
  return { info: { pages, problem: null, losses, decrypted, ownComments }, doc };
}

/** Inspect a file before any tool works on it. Never throws. */
export async function analyze(bytes: ArrayBuffer, password?: string): Promise<PdfInfo> {
  return (await inspect(bytes, password)).info;
}

/**
 * Cross-reference streams of the file as it was read. pdf-lib keeps them as
 * ordinary objects and writes them out again; a later read can then take its
 * trailer (Root, Info, Encrypt …) from a stale one. They are rebuilt on save.
 */
export function dropStaleXrefs(doc: PDFDocument): void {
  for (const [ref, obj] of [...doc.context.enumerateIndirectObjects()]) {
    if (isXref(obj)) doc.context.delete(ref);
  }
}

function isXref(obj: PDFObject): boolean {
  const dict = obj instanceof PDFDict ? obj : obj instanceof PDFStream ? obj.dict : undefined;
  if (dict) return dict.get(PDFName.of('Type')) === PDFName.of('XRef');
  if (obj instanceof PDFInvalidObject) {
    // Kept as raw bytes when pdf-lib can't parse it, as happens to an
    // encrypted file's cross-reference stream when reading with its password.
    const bytes = new Uint8Array(Math.min(obj.sizeInBytes(), 4096));
    const full = new Uint8Array(obj.sizeInBytes());
    obj.copyBytesInto(full, 0);
    bytes.set(full.subarray(0, bytes.length));
    return /\/Type\s*\/XRef\b/.test(String.fromCharCode(...bytes));
  }
  return false;
}

/**
 * Save a document opened with its password as an UNENCRYPTED copy. pdf-lib
 * drops the trailer's Encrypt entry but keeps the dictionary itself, keeps the
 * old cross-reference stream (whose trailer names it) as an unparsed object,
 * and keeps only Root of the trailer. `raw` is the same file read without
 * decryption: its trailer gives back Info (title, author …) and ID.
 */
async function decryptedCopy(doc: PDFDocument, raw: PDFDocument): Promise<Uint8Array> {
  const t = raw.context.trailerInfo;
  if (t.Encrypt instanceof PDFRef) doc.context.delete(t.Encrypt);
  delete doc.context.trailerInfo.Encrypt;
  if (!doc.context.trailerInfo.Info && t.Info instanceof PDFRef && doc.context.lookup(t.Info) instanceof PDFDict) {
    doc.context.trailerInfo.Info = t.Info;
  }
  if (!doc.context.trailerInfo.ID && t.ID instanceof PDFArray) doc.context.trailerInfo.ID = t.ID.clone(doc.context);
  dropStaleXrefs(doc);
  return doc.save();
}

// --- detection helpers (all defensive: a malformed entry means "not found") ---

function dictAt(d: PDFDict | undefined, key: string): PDFDict | undefined {
  if (!d) return undefined;
  try {
    const v = d.lookup(PDFName.of(key));
    return v instanceof PDFDict ? v : undefined;
  } catch {
    return undefined;
  }
}

function arrayAt(d: PDFDict | undefined, key: string): PDFArray | undefined {
  if (!d) return undefined;
  try {
    const v = d.lookup(PDFName.of(key));
    return v instanceof PDFArray ? v : undefined;
  } catch {
    return undefined;
  }
}

const nonEmpty = (a: PDFArray | undefined) => !!a && a.size() > 0;

function nameAt(d: PDFDict | undefined, key: string): PDFName | undefined {
  if (!d) return undefined;
  try {
    const v = d.lookup(PDFName.of(key));
    return v instanceof PDFName ? v : undefined;
  } catch {
    return undefined;
  }
}

function xmpClaimsPdfA(catalog: PDFDict): boolean {
  try {
    const meta = catalog.lookup(PDFName.of('Metadata'));
    if (!(meta instanceof PDFRawStream)) return false;
    const xml = new TextDecoder('windows-1252').decode(decodePDFRawStream(meta).decode());
    return /pdfaid:part/i.test(xml);
  } catch {
    return false;
  }
}

/** Which document-level structures exist that an export would drop. */
export function detectLosses(doc: PDFDocument): Loss[] {
  const found = new Set<Loss>();
  const cat: PDFDict = doc.catalog;

  const acro = dictAt(cat, 'AcroForm');
  if (nonEmpty(arrayAt(acro, 'Fields')) || acro?.has(PDFName.of('XFA'))) found.add('forms');

  const outlines = dictAt(cat, 'Outlines');
  if (outlines?.get(PDFName.of('First'))) found.add('bookmarks');

  const embedded = dictAt(dictAt(cat, 'Names'), 'EmbeddedFiles');
  if (nonEmpty(arrayAt(embedded, 'Names')) || nonEmpty(arrayAt(embedded, 'Kids'))) found.add('attachments');

  if (cat.get(PDFName.of('PageLabels'))) found.add('pageLabels');

  let marked = false;
  try {
    marked = dictAt(cat, 'MarkInfo')?.lookup(PDFName.of('Marked')) === PDFBool.True;
  } catch {
    /* ignore */
  }
  if (cat.get(PDFName.of('StructTreeRoot')) || marked) found.add('tags');

  if (nonEmpty(arrayAt(cat, 'OutputIntents')) || xmpClaimsPdfA(cat)) found.add('pdfa');

  // Page annotations: file attachments and links that jump inside the file.
  const LINK = PDFName.of('Link');
  const FILE = PDFName.of('FileAttachment');
  const GOTO = PDFName.of('GoTo');
  for (const page of doc.getPages()) {
    let annots: PDFArray | undefined;
    try {
      annots = page.node.Annots();
    } catch {
      annots = undefined;
    }
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      let a: PDFDict | undefined;
      try {
        const v = annots.lookup(i);
        a = v instanceof PDFDict ? v : undefined;
      } catch {
        a = undefined;
      }
      if (!a) continue;
      const subtype = nameAt(a, 'Subtype');
      if (subtype === FILE) found.add('attachments');
      else if (subtype === LINK) {
        if (a.get(PDFName.of('Dest')) || nameAt(dictAt(a, 'A'), 'S') === GOTO) found.add('internalLinks');
      }
    }
    if (found.has('attachments') && found.has('internalLinks')) break;
  }

  return [...found];
}
