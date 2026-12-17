import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  decodePDFRawStream,
} from '@cantoo/pdf-lib';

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
  | 'restrictions'; // owner-password permission settings

/** Why a file could not be opened. */
export type OpenProblem = 'empty' | 'notPdf' | 'damaged' | 'password';

export interface PdfInfo {
  pages: number;
  problem: OpenProblem | null;
  losses: Loss[];
  /**
   * Set only for files encrypted with an owner password alone (permission
   * restrictions; anyone can open them without a password). It holds a
   * decrypted copy that every tool must work on instead of the original.
   */
  decrypted: Uint8Array | null;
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
export async function inspect(bytes: ArrayBuffer): Promise<{ info: PdfInfo; doc: PDFDocument | null }> {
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
    // Files protected only by an owner password open with an empty user
    // password in every reader; anything else needs the real password.
    try {
      doc = await PDFDocument.load(bytes, { password: '', updateMetadata: false });
    } catch {
      return none('password');
    }
    try {
      decrypted = await doc.save();
    } catch {
      return none('damaged');
    }
    losses.push('restrictions');
  }

  let pages = 0;
  try {
    pages = doc.getPageCount();
  } catch {
    return none('damaged');
  }
  if (pages === 0) return none('damaged');

  losses.push(...detectLosses(doc));
  return { info: { pages, problem: null, losses, decrypted }, doc };
}

/** Inspect a file before any tool works on it. Never throws. */
export async function analyze(bytes: ArrayBuffer): Promise<PdfInfo> {
  return (await inspect(bytes)).info;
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
