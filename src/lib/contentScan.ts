import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
  type PDFDocument,
  type PDFObject,
  type PDFPage,
} from '@cantoo/pdf-lib';

// How big each picture is shown. The compressor shrinks a picture only to the
// detail its largest appearance needs, so it reads the pages' drawing
// instructions and follows the transformation matrix down to every image they
// draw, through any forms (reusable drawings) in between. It also tells how
// much of a page is pictures, which is how a scanned page is recognised. A picture that is
// also used somewhere this does not read (an annotation's appearance, a
// pattern, a font) is left out of the answer, and so is everything when a page
// can't be read: unknown means "don't shrink". Pure; unit-tested.

export type Mat = [number, number, number, number, number, number];
const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];

/** `m` then `n`: the matrix product m × n, as PDF composes them (cm sets CTM = M × CTM). */
export function mul(m: Mat, n: Mat): Mat {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

export interface Shown {
  /** Largest width and height, in points, at which a picture is drawn. */
  w: number;
  h: number;
  /**
   * How much of a page is pictures, on the page with this one where that is
   * most: about 1 for a scanned page, even one a scanner saved in strips. 0 for
   * a picture that lies on a page with a text of its own, such as a slide's
   * background: that page isn't scanned. The invisible text OCR adds doesn't
   * count, nor do a few words stamped on a scan.
   */
  cover: number;
}

/** One drawing of an XObject: its reference and the matrix that maps its unit square (an image) or its space (a form). */
interface Use { ref: PDFRef; m: Mat }

const WS = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) WS[c] = 1;
const DELIM = new Uint8Array(256);
for (const c of '()<>[]{}/%') DELIM[c.charCodeAt(0)] = 1;

/** This many bytes of visible text on a page are more than a stamp, a page number or a header. */
const OWN_TEXT = 100;

/** Reading stops (and nothing is reported) past this much decoded drawing data. */
const DEFAULT_BUDGET = 400 * 1024 * 1024;

class Unreadable extends Error {}

/**
 * The drawing operators of one content stream that matter for placement:
 * q, Q, cm and Do; and, if asked for, how text is drawn (Tr) and how many
 * bytes of it (Tj, TJ, ' and "). Strings, arrays, dictionaries, comments and inline images
 * are stepped over so nothing inside them is mistaken for an operator.
 */
export function scanOps(b: Uint8Array, on: { q(): void; Q(): void; cm(m: Mat): void; Do(name: string): void; Tr?(mode: number): void; text?(bytes: number): void }): void {
  const n = b.length;
  const nums = new Float64Array(6);
  let numRun = 0; // numbers in a row just before the current position
  let nameStart = -1;
  let nameEnd = -1;
  let inStrings = 0; // bytes of the strings since the last operator
  let i = 0;
  const pushNum = (v: number) => {
    if (numRun < 6) nums[numRun] = v;
    else { nums.copyWithin(0, 1); nums[5] = v; }
    numRun = Math.min(numRun + 1, 6);
  };
  const operand = () => { numRun = 0; };
  while (i < n) {
    const c = b[i]!;
    if (WS[c]) { i++; continue; }
    if (c === 0x25) { // % comment to the end of the line
      while (i < n && b[i] !== 10 && b[i] !== 13) i++;
      continue;
    }
    if (c === 0x2f) { // /Name
      let j = i + 1;
      while (j < n && !WS[b[j]!] && !DELIM[b[j]!]) j++;
      nameStart = i + 1; nameEnd = j;
      operand();
      i = j;
      continue;
    }
    if (c === 0x28) { // (literal string), balanced parentheses, backslash escapes
      let depth = 1;
      const from = ++i;
      while (i < n && depth > 0) {
        const d = b[i]!;
        if (d === 0x5c) { i += 2; continue; }
        if (d === 0x28) depth++;
        else if (d === 0x29) depth--;
        i++;
      }
      inStrings += i - 1 - from;
      operand();
      continue;
    }
    if (c === 0x3c) {
      if (b[i + 1] === 0x3c) { i += 2; operand(); continue; } // << dictionary
      const from = i + 1;
      while (i < n && b[i] !== 0x3e) i++; // <hex string>
      inStrings += (i - from) >> 1;
      i++;
      operand();
      continue;
    }
    if (c === 0x3e || c === 0x5b || c === 0x5d || c === 0x7b || c === 0x7d || c === 0x29) { i++; operand(); continue; }
    let j = i;
    while (j < n && !WS[b[j]!] && !DELIM[b[j]!]) j++;
    if ((c >= 0x30 && c <= 0x39) || c === 0x2b || c === 0x2d || c === 0x2e) {
      pushNum(parseNumber(b, i, j));
      i = j;
      continue;
    }
    // An operator.
    const len = j - i;
    if (len === 1 && c === 0x71) on.q();
    else if (len === 1 && c === 0x51) on.Q();
    else if (len === 2 && c === 0x63 && b[i + 1] === 0x6d) {
      if (numRun >= 6) on.cm([nums[0]!, nums[1]!, nums[2]!, nums[3]!, nums[4]!, nums[5]!]);
    } else if (len === 2 && c === 0x44 && b[i + 1] === 0x6f) {
      if (nameStart >= 0 && nameEnd === lastTokenEnd(b, i)) on.Do(latin1(b, nameStart, nameEnd));
    } else if (len === 2 && c === 0x42 && b[i + 1] === 0x49) {
      j = skipInlineImage(b, j);
    } else if (len === 2 && c === 0x54 && b[i + 1] === 0x72) {
      if (numRun >= 1) on.Tr?.(nums[numRun - 1]!);
    } else if ((len === 2 && c === 0x54 && (b[i + 1] === 0x6a || b[i + 1] === 0x4a)) || (len === 1 && (c === 0x27 || c === 0x22))) {
      on.text?.(inStrings);
    }
    numRun = 0;
    inStrings = 0;
    nameStart = -1;
    i = j;
  }
}

/** Where the token before position `i` ends (skipping whitespace back). */
function lastTokenEnd(b: Uint8Array, i: number): number {
  let k = i;
  while (k > 0 && WS[b[k - 1]!]) k--;
  return k;
}

/** Past an inline image: from just after BI to just after its EI. */
function skipInlineImage(b: Uint8Array, from: number): number {
  const n = b.length;
  // The parameters run to the ID keyword; the data starts one byte after it.
  // (ID after a slash would be a name, not the keyword.)
  let i = from;
  while (i < n) {
    const before = b[i - 1]!;
    if (b[i] === 0x49 && b[i + 1] === 0x44 && (WS[before] || before === 0x5d || before === 0x29 || before === 0x3e) && (i + 2 >= n || WS[b[i + 2]!])) {
      i += 3;
      break;
    }
    i++;
  }
  // The data ends at an EI with whitespace before it and a delimiter after it.
  for (let k = i; k < n - 1; k++) {
    if (b[k] === 0x45 && b[k + 1] === 0x49 && WS[b[k - 1]!] && (k + 2 >= n || WS[b[k + 2]!] || DELIM[b[k + 2]!])) return k + 2;
  }
  return n;
}

function parseNumber(b: Uint8Array, i: number, j: number): number {
  let sign = 1;
  let k = i;
  // PDF writers sometimes double the sign ("--5"); readers take it once.
  while (k < j && (b[k] === 0x2d || b[k] === 0x2b)) { if (b[k] === 0x2d) sign = -1; k++; }
  let v = 0;
  let scale = 0;
  for (; k < j; k++) {
    const d = b[k]!;
    if (d === 0x2e) { if (scale) break; scale = 1; continue; }
    if (d < 0x30 || d > 0x39) break;
    v = v * 10 + (d - 0x30);
    if (scale) scale *= 10;
  }
  return sign * (scale ? v / scale : v);
}

function latin1(b: Uint8Array, i: number, j: number): string {
  let s = '';
  for (let k = i; k < j; k++) s += String.fromCharCode(b[k]!);
  return s;
}

const NAME = {
  XObject: PDFName.of('XObject'),
  Subtype: PDFName.of('Subtype'),
  Image: PDFName.of('Image'),
  Form: PDFName.of('Form'),
  Matrix: PDFName.of('Matrix'),
  Resources: PDFName.of('Resources'),
  Contents: PDFName.of('Contents'),
  Parent: PDFName.of('Parent'),
};

function decoded(stream: PDFObject | undefined): Uint8Array {
  if (!(stream instanceof PDFRawStream)) throw new Unreadable('not a stream');
  try {
    return decodePDFRawStream(stream).decode();
  } catch {
    throw new Unreadable('undecodable stream');
  }
}

function matrixOf(dict: PDFDict): Mat {
  const m = dict.lookup(NAME.Matrix);
  if (!(m instanceof PDFArray) || m.size() !== 6) return IDENTITY;
  const v = [0, 1, 2, 3, 4, 5].map((k) => {
    const x = m.lookup(k);
    return x instanceof PDFNumber ? x.asNumber() : NaN;
  });
  return v.every(Number.isFinite) ? (v as Mat) : IDENTITY;
}

/** The area of the part of a page that shows, in square points; 0 when the file doesn't say. */
function areaOf(page: PDFPage): number {
  try {
    const { width, height } = page.getCropBox();
    return Math.abs(width * height);
  } catch {
    return 0;
  }
}

/** A resource dictionary as reached: the dictionary, and its tag when it is an indirect object. */
interface Res { dict: PDFDict; tag?: string }

/**
 * The largest size each image is drawn at by the pages, in points, keyed by
 * its reference tag ("12 0 R"). An image appears only when every reference to
 * it, and to the resource lists it was found through, was followed; an empty
 * map when any page could not be read.
 */
export function imagesShown(doc: PDFDocument, budget = DEFAULT_BUDGET): Map<string, Shown> {
  const ctx = doc.context;
  const formUses = new Map<string, Use[]>(); // a form's drawings, relative to its own space
  const followed = new Map<string, number>(); // references found in the XObject lists read
  // Resource dictionaries and XObject lists that are indirect objects can be
  // shared with drawings this does not read, such as an annotation's
  // appearance. `holders` keeps the dictionaries whose entry pointing at each
  // one was read, and `via` the indirect lists each XObject list was reached
  // through, so a list that something unread also points at can be ruled out.
  const holders = new Map<string, Set<PDFDict>>();
  const via = new Map<PDFDict, Set<string>>();
  let spent = 0;

  const kindOf = (ref: PDFRef): 'image' | 'form' | null => {
    const obj = ctx.lookup(ref);
    if (!(obj instanceof PDFStream)) return null;
    const sub = obj.dict.get(NAME.Subtype);
    return sub === NAME.Image ? 'image' : sub === NAME.Form ? 'form' : null;
  };

  const hold = (holder: PDFDict, ref: PDFRef) => {
    const set = holders.get(ref.tag);
    if (set) set.add(holder);
    else holders.set(ref.tag, new Set([holder]));
  };

  /** The resources `raw` names, found as entry `raw` of `holder`. */
  const resOf = (holder: PDFDict, raw: PDFObject | undefined): Res | undefined => {
    const dict = raw instanceof PDFRef ? ctx.lookup(raw) : raw;
    if (!(dict instanceof PDFDict)) return undefined;
    if (!(raw instanceof PDFRef)) return { dict };
    hold(holder, raw);
    return { dict, tag: raw.tag };
  };

  /** A page's resources, from the page or, failing that, the nearest page-tree node above it. */
  const pageResources = (leaf: PDFDict): Res | undefined => {
    let node: PDFDict | undefined = leaf;
    for (let depth = 0; node && depth < 64; depth++) {
      const raw = node.get(NAME.Resources);
      if (raw !== undefined) return resOf(node, raw);
      const up: PDFObject | undefined = node.lookup(NAME.Parent);
      node = up instanceof PDFDict ? up : undefined;
    }
    return undefined;
  };

  let written = 0; // bytes of visible text in what is being read
  const formText = new Map<string, number>(); // and in each form
  /** Drawings made by `content` under `resources`, relative to the space it starts in. */
  const usesIn = (content: Uint8Array, resources: Res | undefined, stack: string[]): Use[] => {
    spent += content.length;
    if (spent > budget) throw new Unreadable('too much to read');
    const rawList = resources?.dict.get(NAME.XObject);
    const xobjs = resources?.dict.lookup(NAME.XObject);
    const list = xobjs instanceof PDFDict ? xobjs : undefined;
    if (list) {
      let through = via.get(list);
      if (!through) {
        via.set(list, (through = new Set()));
        for (const [, v] of list.entries()) if (v instanceof PDFRef) followed.set(v.tag, (followed.get(v.tag) ?? 0) + 1);
      }
      if (resources!.tag) through.add(resources!.tag);
      if (rawList instanceof PDFRef) {
        hold(resources!.dict, rawList);
        through.add(rawList.tag);
      }
    }
    const out: Use[] = [];
    let ctm: Mat = IDENTITY;
    let mode = 0;
    const saved: [Mat, number][] = [];
    scanOps(content, {
      q: () => saved.push([ctm, mode]),
      Q: () => { [ctm, mode] = saved.pop() ?? [ctm, mode]; },
      cm: (m) => { ctm = mul(m, ctm); },
      Tr: (m) => { mode = m; },
      text: (bytes) => { if (mode !== 3 && mode !== 7) written += bytes; }, // 3 and 7 draw nothing
      Do: (name) => {
        const ref = list?.get(PDFName.of(name));
        if (!(ref instanceof PDFRef)) return;
        const kind = kindOf(ref);
        if (kind === 'image') out.push({ ref, m: ctm });
        else if (kind === 'form') {
          if (stack.includes(ref.tag) || stack.length > 24) return; // a form that draws itself
          out.push({ ref, m: ctm }); // the form itself, to check it was fully accounted for
          const drawings = formDrawings(ref, resources, stack);
          written += formText.get(ref.tag) ?? 0;
          for (const u of drawings) out.push({ ref: u.ref, m: mul(u.m, ctm) });
        }
      },
    });
    return out;
  };

  const formDrawings = (ref: PDFRef, parentRes: Res | undefined, stack: string[]): Use[] => {
    const known = formUses.get(ref.tag);
    if (known) return known;
    const form = ctx.lookup(ref) as PDFRawStream;
    const res = resOf(form.dict, form.dict.get(NAME.Resources)) ?? parentRes; // old files let forms use the page's resources
    const m = matrixOf(form.dict);
    const before = written;
    written = 0;
    const uses = usesIn(decoded(form), res, [...stack, ref.tag]).map((u) => ({ ref: u.ref, m: mul(u.m, m) }));
    formText.set(ref.tag, written);
    written = before;
    formUses.set(ref.tag, uses);
    return uses;
  };

  const all: { uses: Use[]; page: number; text: number }[] = []; // each page's drawings, its area, and how much is written on it
  try {
    for (const page of doc.getPages()) {
      const contents = page.node.Contents();
      const parts = contents instanceof PDFArray ? contents.asArray().map((r) => ctx.lookup(r)) : contents ? [contents] : [];
      const chunks = parts.map((p) => decoded(p));
      const joined = new Uint8Array(chunks.reduce((s, c) => s + c.length + 1, 0));
      let at = 0;
      for (const c of chunks) { joined.set(c, at); at += c.length; joined[at++] = 0x0a; }
      written = 0;
      const uses = usesIn(joined, pageResources(page.node), []);
      all.push({ uses, page: areaOf(page), text: written });
    }
  } catch (e) {
    if (e instanceof Unreadable) return new Map();
    throw e;
  }

  // Every reference to each image and form, anywhere in the file.
  const total = new Map<string, number>();
  const count = (o: PDFObject | undefined) => {
    const todo: (PDFObject | undefined)[] = [o];
    while (todo.length) {
      const x = todo.pop();
      if (x instanceof PDFRef) { total.set(x.tag, (total.get(x.tag) ?? 0) + 1); continue; }
      if (x instanceof PDFDict) { for (const [, v] of x.entries()) todo.push(v); continue; }
      if (x instanceof PDFArray) { for (let k = 0; k < x.size(); k++) todo.push(x.get(k)); continue; }
      if (x instanceof PDFStream) todo.push(x.dict);
    }
  };
  for (const [, obj] of ctx.enumerateIndirectObjects()) count(obj);
  const elsewhere = (tag: string) => (total.get(tag) ?? 0) > (followed.get(tag) ?? 0);
  const shared = (tag: string) => (total.get(tag) ?? 0) > (holders.get(tag)?.size ?? 0);

  // Images inside a form that is also drawn from somewhere unread are unknown too.
  const tainted = new Set<string>();
  const taint = (tag: string) => {
    if (tainted.has(tag)) return;
    tainted.add(tag);
    for (const u of formUses.get(tag) ?? []) taint(u.ref.tag);
  };
  for (const tag of formUses.keys()) if (elsewhere(tag)) taint(tag);
  // So is everything in a list that something unread can draw from.
  for (const [list, through] of via) {
    if (![...through].some(shared)) continue;
    for (const [, v] of list.entries()) if (v instanceof PDFRef) taint(v.tag);
  }

  const shown = new Map<string, Shown>();
  const behindText = new Set<string>();
  for (const { uses, page, text } of all) {
    const pictures = uses.filter((u) => !formUses.has(u.ref.tag)); // a form's images are listed separately
    const inked = pictures.reduce((sum, { m }) => sum + Math.abs(m[0] * m[3] - m[1] * m[2]), 0);
    const cover = page > 0 && Number.isFinite(inked) ? inked / page : 0;
    for (const u of pictures) {
      const tag = u.ref.tag;
      if (tainted.has(tag) || elsewhere(tag)) continue;
      const w = Math.hypot(u.m[0], u.m[1]);
      const h = Math.hypot(u.m[2], u.m[3]);
      if (!(w > 0.5 && h > 0.5) || !Number.isFinite(w + h)) continue; // degenerate: ignore this drawing
      if (text > OWN_TEXT) behindText.add(tag);
      const s = shown.get(tag);
      shown.set(tag, s ? { w: Math.max(s.w, w), h: Math.max(s.h, h), cover: Math.max(s.cover, cover) } : { w, h, cover });
    }
  }
  for (const tag of tainted) shown.delete(tag);
  for (const tag of behindText) { const s = shown.get(tag); if (s) s.cover = 0; }
  return shown;
}
