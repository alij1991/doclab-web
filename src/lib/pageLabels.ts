// What the comments, form fields, links and bookmarks of a PDF say, for
// Redact's search: the text of a page (pageWords, textExtract) has none of it.
// Reads the open pdf.js document; also runs in Node tests.
import { OPS, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readAddress } from './phrase';
import type { Box } from './redactText';

/** A comment, form field or link on a page: where it is, the words it shows there, and those it doesn't: a note's text, the writer's name, an address. */
export interface Label { box: Box; shown: string; said: string }

/** What pdf.js tells of an annotation, as far as it is needed here. */
interface AnnotationData {
  id: string;
  subtype: string;
  rect: Box;
  pushButton?: boolean;
  fieldType?: string | null;
  fieldValue?: string | string[] | null;
  defaultFieldValue?: string | string[] | null;
  options?: { exportValue: string; displayValue: string }[];
  alternativeText?: string;
  /** The words drawn in a field or a typed comment, line by line. */
  textContent?: string[];
  contentsObj?: { str: string };
  titleObj?: { str: string };
  url?: string;
  unsafeUrl?: string;
}

const lines = (...parts: unknown[]) => parts.flat(2).filter(Boolean).join('\n');

/** The labels of a page, hidden ones too. */
export async function labelsOf(page: PDFPageProxy): Promise<Label[]> {
  const all = (await page.getAnnotations({ intent: 'any' })) as AnnotationData[];
  const isDrawing = (a: AnnotationData) => a.subtype === 'Stamp' || a.subtype === 'Watermark' || a.pushButton;
  const drawn = all.some(isDrawing) ? await drawnWords(page) : null;
  return all
    .filter((a) => a.subtype !== 'Popup') // the window of a comment repeats the comment
    .map((a) => {
      const words = drawn?.get(a.id) ?? [];
      const isAnswer = a.fieldType === 'Tx' || a.fieldType === 'Ch'; // for a tick box it is a code, such as Yes
      const isTyped = a.subtype === 'FreeText';
      return {
        box: a.rect,
        shown: lines(isAnswer && a.fieldValue, isTyped && a.contentsObj?.str, a.textContent?.join(' '), words.join(' '), words.join('')),
        said: lines(
          a.contentsObj?.str, a.titleObj?.str, a.alternativeText, isAnswer && a.defaultFieldValue,
          a.options?.map((o) => [o.displayValue, o.exportValue]), readAddress(a.url ?? a.unsafeUrl ?? ''),
        ),
      };
    });
}

/** The words drawn in each annotation of a page, by its id. What a stamp or a button shows is only in its drawing. */
async function drawnWords(page: PDFPageProxy): Promise<Map<string, string[]>> {
  const { fnArray, argsArray } = await page.getOperatorList({ intent: 'any' });
  const words = new Map<string, string[]>();
  let at: string[] | null = null;
  fnArray.forEach((step, i) => {
    if (step === OPS.beginAnnotation) words.set(argsArray[i][0], (at = []));
    else if (step === OPS.endAnnotation) at = null;
    // Letters, and the room between them in thousandths of their size.
    else if (step === OPS.showText) at?.push((argsArray[i][0] as ({ unicode: string } | number)[]).map((g) => (typeof g !== 'number' ? g.unicode : g < -200 ? ' ' : '')).join(''));
  });
  return words;
}

/** The titles of the bookmarks, and the web addresses some lead to. */
export async function bookmarksOf(doc: PDFDocumentProxy): Promise<string[]> {
  const all = [...((await doc.getOutline()) ?? [])];
  for (const { items } of all) all.push(...items); // those below them, down to the last
  return all.map(({ title, url, unsafeUrl }) => `${title}\n${readAddress(url ?? unsafeUrl ?? '')}`);
}
