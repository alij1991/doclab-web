// Annotations as standard PDF comments. DocLab's drawings, highlights, boxes,
// lines and typed text are saved as annotation objects (Ink, Highlight,
// Square, Line, FreeText), each with its own appearance, so every reader
// shows them and other apps can select, move, change or delete them. DocLab
// recognises its own by their name (/NM starts with "doclab:") and, when the
// file is opened again, lifts them off the pages so they can be edited once
// more. Signatures are not comments: they stay drawn into the page. Pure
// pdf-lib; runs in the PDF worker and in Node tests.
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
  StandardFontEmbedder,
  StandardFonts,
  type PDFFont,
  type PDFObject,
  type PDFPage,
} from '@cantoo/pdf-lib';
import type { Annot } from './pdfOps';
import { pageFrame } from './pageFrame';
import { userTextAngle, type Rotation } from './pageGeometry';
import { TextFonts } from './embedFonts';
import { isWinAnsi } from './winAnsi';

type Rgb = [number, number, number];
type Box = [number, number, number, number];
type Comment = Exclude<Annot, { kind: 'image' }>;

const N = (s: string) => PDFName.of(s);
const NM_PREFIX = 'doclab:';
/** A font's reach above and below the baseline, as shares of the size: Helvetica's, and the Noto fonts' (stacked accents included). */
const HELVETICA_REACH = [-0.22, 0.75] as const;
const NOTO_REACH = [-0.39, 1.16] as const;
/** Text comes back as it was written (NFC), so writing and reading a comment pick the same reach. */
const inHelvetica = (words: string) => [...words].every((ch) => isWinAnsi(ch.codePointAt(0)!));
const reachOf = (words: string) => (inHelvetica(words) ? HELVETICA_REACH : NOTO_REACH);
/** The margin around typed text. */
const TEXT_PAD = 1;
const HIGHLIGHT_OPACITY = 0.35;

const fmt = (n: number) => String(Math.round(n * 1000) / 1000);
const colour = (c: Rgb, op: 'rg' | 'RG') => `${c.map(fmt).join(' ')} ${op}`;
const pdfDate = (d: Date) => `D:${d.toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`;
const randomName = () => NM_PREFIX + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

function around(xs: number[], ys: number[], pad: number): Box {
  return [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
}

/** Typed text: where its four corners sit for a baseline start at (x, y), read at `deg` degrees. */
function textCorners(x: number, y: number, width: number, size: number, deg: number, [down, up]: readonly [number, number]) {
  const t = (deg * Math.PI) / 180;
  const [ux, uy, vx, vy] = [Math.cos(t), Math.sin(t), -Math.sin(t), Math.cos(t)];
  const xs: number[] = [];
  const ys: number[] = [];
  for (const along of [0, width]) {
    for (const off of [down * size, up * size]) {
      xs.push(x + ux * along + vx * off);
      ys.push(y + uy * along + vy * off);
    }
  }
  return { xs, ys, cos: ux, sin: uy };
}

/** Whether an annotation is kept as a comment (everything but signatures and other pictures). */
export const isComment = (a: Annot): a is Comment => a.kind !== 'image';

/**
 * Add `perPage[i]`'s comments to page i as standard annotations with
 * appearances. Pictures in the lists are skipped: the caller draws them.
 * Typed text is written in the font that has its characters (`fonts`, or
 * the document's own; see embedFonts.ts). Returns how many were added.
 */
export async function addComments(doc: PDFDocument, perPage: Annot[][], fonts = new TextFonts(doc)): Promise<number> {
  const ctx = doc.context;
  const pages = doc.getPages();
  const now = PDFString.of(pdfDate(new Date()));
  await fonts.prepare(perPage.flat().flatMap((a) => (a?.kind === 'text' ? [a.text] : [])));
  let added = 0;
  for (let i = 0; i < pages.length; i++) {
    const list = (perPage[i] ?? []).filter(isComment);
    if (!list.length) continue;
    const page = pages[i]!;
    const { rot } = pageFrame(page);
    for (const a of list) {
      let rect: Box;
      let content: string;
      let resources: Record<string, unknown> | undefined;
      const fields: Record<string, unknown> = {};
      if (a.kind === 'ink') {
        const p = a.points;
        if (p.length < 4) continue;
        const xs = p.filter((_, k) => k % 2 === 0);
        const ys = p.filter((_, k) => k % 2 === 1);
        rect = around(xs, ys, a.width / 2 + 1);
        const path = xs.map((x, k) => `${fmt(x)} ${fmt(ys[k]!)} ${k ? 'l' : 'm'}`).join(' ');
        content = `${colour(a.rgb, 'RG')} ${fmt(a.width)} w 1 J 1 j ${path} S`;
        Object.assign(fields, { Subtype: 'Ink', InkList: [p.map((v) => Math.round(v * 1000) / 1000)], C: a.rgb, BS: { W: a.width, S: 'S' } });
      } else if (a.kind === 'line') {
        rect = around([a.x1, a.x2], [a.y1, a.y2], a.width / 2 + 1);
        content = `${colour(a.rgb, 'RG')} ${fmt(a.width)} w 1 J ${fmt(a.x1)} ${fmt(a.y1)} m ${fmt(a.x2)} ${fmt(a.y2)} l S`;
        Object.assign(fields, { Subtype: 'Line', L: [a.x1, a.y1, a.x2, a.y2], C: a.rgb, BS: { W: a.width, S: 'S' } });
      } else if (a.kind === 'rect') {
        const half = a.width / 2;
        rect = [a.x - half, a.y - half, a.x + a.w + half, a.y + a.h + half];
        content = `${colour(a.rgb, 'RG')} ${fmt(a.width)} w ${fmt(a.x)} ${fmt(a.y)} ${fmt(a.w)} ${fmt(a.h)} re S`;
        Object.assign(fields, { Subtype: 'Square', C: a.rgb, BS: { W: a.width, S: 'S' } });
      } else if (a.kind === 'highlight') {
        rect = [a.x, a.y, a.x + a.w, a.y + a.h];
        content = `/G0 gs ${colour(a.rgb, 'rg')} ${fmt(a.x)} ${fmt(a.y)} ${fmt(a.w)} ${fmt(a.h)} re f`;
        resources = { ExtGState: { G0: { Type: 'ExtGState', ca: a.opacity, CA: a.opacity } } };
        Object.assign(fields, {
          Subtype: 'Highlight',
          QuadPoints: [a.x, a.y + a.h, a.x + a.w, a.y + a.h, a.x, a.y, a.x + a.w, a.y],
          C: a.rgb,
          CA: a.opacity,
        });
      } else {
        const font: PDFFont = fonts.font(a.text);
        const deg = userTextAngle(0, rot);
        const width = font.widthOfTextAtSize(a.text, a.size);
        const { xs, ys, cos, sin } = textCorners(a.x, a.y, width, a.size, deg, reachOf(a.text));
        rect = around(xs, ys, TEXT_PAD);
        const m = [cos, sin, -sin, cos, a.x, a.y].map(fmt).join(' ');
        content = `BT /F1 ${fmt(a.size)} Tf ${colour(a.rgb, 'rg')} ${m} Tm ${font.encodeText(a.text).toString()} Tj ET`;
        resources = { Font: { F1: font.ref } };
        Object.assign(fields, {
          Subtype: 'FreeText',
          IT: 'FreeTextTypeWriter',
          Contents: PDFHexString.fromText(a.text),
          DA: PDFString.of(`/Helv ${fmt(a.size)} Tf ${colour(a.rgb, 'rg')}`),
          BS: { W: 0 },
          // Not in the standard, but what Acrobat writes on turned pages to keep typed text upright.
          ...(rot ? { Rotate: rot } : {}),
        });
      }
      const apDict = { Type: 'XObject', Subtype: 'Form', FormType: 1, BBox: rect, ...(resources ? { Resources: resources } : {}) };
      const ap = ctx.register(ctx.flateStream(content, apDict as Parameters<typeof ctx.flateStream>[1]));
      const dict = ctx.obj({ Type: 'Annot', Rect: rect, F: 4, M: now, NM: PDFString.of(randomName()), P: page.ref, AP: { N: ap }, ...fields });
      page.node.addAnnot(ctx.register(dict));
      added++;
    }
  }
  return added;
}

// ---------- Reading DocLab's own comments back ----------

const num = (o: PDFObject | undefined, fallback: number) => (o instanceof PDFNumber ? o.asNumber() : fallback);
const text = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : '');

function numbers(o: PDFObject | undefined): number[] {
  if (!(o instanceof PDFArray)) return [];
  const out: number[] = [];
  for (let i = 0; i < o.size(); i++) {
    const v = o.lookup(i);
    if (!(v instanceof PDFNumber)) return [];
    out.push(v.asNumber());
  }
  return out;
}

function rgbOf(d: PDFDict): Rgb {
  const c = numbers(d.lookup(N('C')));
  if (c.length === 3) return c as Rgb;
  if (c.length === 1) return [c[0]!, c[0]!, c[0]!];
  return [0, 0, 0];
}

function borderOf(d: PDFDict): number {
  const bs = d.lookup(N('BS'));
  if (bs instanceof PDFDict) return num(bs.lookup(N('W')), 1);
  const border = numbers(d.lookup(N('Border')));
  return border.length >= 3 ? border[2]! : 1;
}

// Measures Helvetica without adding a font to the file.
const helvetica = StandardFontEmbedder.for(StandardFonts.Helvetica as unknown as Parameters<typeof StandardFontEmbedder.for>[0]);

/**
 * How wide typed text is along its line: Helvetica's width, or for text
 * Helvetica can't write (written in a Noto font), the width of its box along
 * the line, less the margin the box was drawn with.
 */
function textWidth(words: string, size: number, box: Box, rot: Rotation): number {
  // Asked for text it can't write, pdf-lib's Helvetica measures question marks.
  if (inHelvetica(words)) return helvetica.widthOfTextAtSize(words, size);
  const along = rot % 180 === 0 ? box[2] - box[0] : box[3] - box[1];
  return Math.max(0, along - 2 * TEXT_PAD);
}

/** One of DocLab's comments as the editor's annotations, or null if it isn't one DocLab can edit. */
function toAnnots(d: PDFDict, rot: Rotation): Comment[] | null {
  const rect = numbers(d.lookup(N('Rect')));
  if (rect.length !== 4) return null;
  const [x0, y0, x1, y1] = [Math.min(rect[0]!, rect[2]!), Math.min(rect[1]!, rect[3]!), Math.max(rect[0]!, rect[2]!), Math.max(rect[1]!, rect[3]!)];
  const rgb = rgbOf(d);
  switch (d.get(N('Subtype'))) {
    case N('Ink'): {
      const lists = d.lookup(N('InkList'));
      if (!(lists instanceof PDFArray)) return null;
      const width = borderOf(d);
      const out: Comment[] = [];
      for (let i = 0; i < lists.size(); i++) {
        const points = numbers(lists.lookup(i));
        if (points.length >= 4 && points.length % 2 === 0) out.push({ kind: 'ink', points, rgb, width });
      }
      return out.length ? out : null;
    }
    case N('Line'): {
      const l = numbers(d.lookup(N('L')));
      return l.length === 4 ? [{ kind: 'line', x1: l[0]!, y1: l[1]!, x2: l[2]!, y2: l[3]!, rgb, width: borderOf(d) }] : null;
    }
    case N('Square'): {
      const width = borderOf(d);
      const half = width / 2;
      return [{ kind: 'rect', x: x0 + half, y: y0 + half, w: Math.max(0, x1 - x0 - width), h: Math.max(0, y1 - y0 - width), rgb, width }];
    }
    case N('Highlight'): {
      const opacity = num(d.lookup(N('CA')), HIGHLIGHT_OPACITY);
      return [{ kind: 'highlight', x: x0, y: y0, w: x1 - x0, h: y1 - y0, rgb, opacity }];
    }
    case N('FreeText'): {
      const words = text(d.lookup(N('Contents')));
      if (!words) return null;
      const da = text(d.lookup(N('DA')));
      const size = Number(/([\d.]+)\s+Tf/.exec(da)?.[1]) || 12;
      const rgbMatch = /([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg/.exec(da);
      const greyMatch = /([\d.]+)\s+g(?:\s|$)/.exec(da);
      const fill: Rgb = rgbMatch
        ? [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])]
        : greyMatch ? [Number(greyMatch[1]), Number(greyMatch[1]), Number(greyMatch[1])] : [0, 0, 0];
      // Where the baseline starts follows from the box's lower-left corner, so a comment moved in another app stays where it was put.
      const { xs, ys } = textCorners(0, 0, textWidth(words, size, [x0, y0, x1, y1], rot), size, userTextAngle(0, rot), reachOf(words));
      return [{ kind: 'text', x: x0 + TEXT_PAD - Math.min(...xs), y: y0 + TEXT_PAD - Math.min(...ys), text: words, size, rgb: fill }];
    }
    default:
      return null;
  }
}

const isOurs = (d: PDFDict) => text(d.lookup(N('NM'))).startsWith(NM_PREFIX);

/** How many of DocLab's own comments the document holds. */
export function countOwnComments(doc: PDFDocument): number {
  let n = 0;
  for (const page of doc.getPages()) {
    const annots = page.node.lookup(N('Annots'));
    if (!(annots instanceof PDFArray)) continue;
    for (let i = 0; i < annots.size(); i++) {
      const d = annots.lookup(i);
      if (d instanceof PDFDict && isOurs(d)) n++;
    }
  }
  return n;
}

/**
 * Lift DocLab's own comments off the pages and return them, page by page, as
 * the editor's annotations. Comments made by other apps, and any of DocLab's
 * that can't be read back, stay on the page.
 */
export function takeOwnComments(doc: PDFDocument): Annot[][] {
  return doc.getPages().map((page: PDFPage) => {
    const out: Annot[] = [];
    const annots = page.node.lookup(N('Annots'));
    if (!(annots instanceof PDFArray)) return out;
    const { rot } = pageFrame(page);
    for (let i = annots.size() - 1; i >= 0; i--) {
      const d = annots.lookup(i);
      if (!(d instanceof PDFDict) || !isOurs(d)) continue;
      const read = toAnnots(d, rot);
      if (!read) continue;
      out.unshift(...read);
      annots.remove(i);
    }
    return out;
  });
}
