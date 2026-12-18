// Redact: finding the places to black out from a search, checking afterwards
// that the words are really gone, and what the tool says. Pure; unit-tested.
import { TOKEN, type Word } from './pageWords';
import { displaySize, toDisplay, type Rotation } from './pageGeometry';

/** [x0, y0, x1, y1] in PDF user space. */
export type Box = [number, number, number, number];

/** A word as compared: one form for quotes, dashes and compatibility characters, in lower case. */
export function normToken(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’‚‛′`´]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐‑‒–—―−]/g, '-');
}

export function tokens(text: string): string[] {
  return [...text.matchAll(TOKEN)].map((m) => normToken(m[0]));
}

/**
 * Boxes over every place `phrase` appears among a page's words (one box per
 * line it runs over), grown a little on every side: word places are estimates,
 * and a sliver of a letter left showing is a leak.
 */
export function findPhrase(words: readonly Word[], phrase: string): Box[] {
  const want = tokens(phrase);
  if (want.length === 0) return [];
  const have = words.map((w) => normToken(w.text));
  const out: Box[] = [];
  for (let i = 0; i + want.length <= have.length; i++) {
    let k = 0;
    while (k < want.length && have[i + k] === want[k]) k++;
    if (k < want.length) continue;
    let line: Box | null = null;
    let lineHeight = 0;
    for (const w of words.slice(i, i + want.length)) {
      const b = w.box;
      // The text's height is a word's short side; a single letter may be taller than wide.
      const [bw, bh] = [b[2] - b[0], b[3] - b[1]];
      const h = (w.text.length > 1 ? Math.min(bw, bh) : Math.max(bw, bh)) || 1;
      const sameLine = line !== null && Math.abs((b[1] + b[3]) / 2 - (line[1] + line[3]) / 2) < Math.max(h, lineHeight) * 0.5;
      if (line && sameLine) {
        line = [Math.min(line[0], b[0]), Math.min(line[1], b[1]), Math.max(line[2], b[2]), Math.max(line[3], b[3])];
      } else {
        if (line) out.push(grow(line, lineHeight));
        line = [...b];
      }
      lineHeight = Math.max(lineHeight, h);
    }
    if (line) out.push(grow(line, lineHeight));
    i += want.length - 1;
  }
  return out;
}

/** Grown by a share of the text height: a quarter on each side, a sixth above and below. */
function grow(b: Box, height: number): Box {
  const dx = height * 0.25;
  const dy = height * 0.17;
  return [b[0] - dx, b[1] - dy, b[2] + dx, b[3] + dy];
}

/**
 * A mark, made in the user space of a page with visible box `view` turned by
 * `rot`, where it lands on the redacted page: that page is the page as shown,
 * upright, with its origin at the bottom-left.
 */
export function markOnRedactedPage(mark: Box, view: Box, rot: Rotation): Box {
  const height = displaySize(view, rot).height;
  const p = toDisplay(view, rot, mark[0], mark[1]);
  const q = toDisplay(view, rot, mark[2], mark[3]);
  return [Math.min(p[0], q[0]), height - Math.max(p[1], q[1]), Math.max(p[0], q[0]), height - Math.min(p[1], q[1])];
}

/** Whether any word sits under `mark` (its middle inside the mark, less a point of margin). */
export function readableUnder(words: readonly Word[], mark: Box): boolean {
  return words.some((w) => {
    const cx = (w.box[0] + w.box[2]) / 2;
    const cy = (w.box[1] + w.box[3]) / 2;
    return cx > mark[0] + 1 && cx < mark[2] - 1 && cy > mark[1] + 1 && cy < mark[3] - 1;
  });
}

/** Whether `text` still contains `phrase`, compared word by word as the search does. */
export function stillContains(text: string, phrase: string): boolean {
  const want = tokens(phrase);
  if (want.length === 0) return false;
  const have = tokens(text);
  for (let i = 0; i + want.length <= have.length; i++) {
    let k = 0;
    while (k < want.length && have[i + k] === want[k]) k++;
    if (k === want.length) return true;
  }
  return false;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function markedText(places: number, pages: number, phrase: string): string {
  if (places === 0) return `“${phrase}” wasn't found. Scanned pages have no text to search: mark them by dragging a box.`;
  return `Marked ${plural(places, 'place')} on ${plural(pages, 'page')}. Check them, then click Redact marked pages.`;
}

export function redactProgress(done: number, total: number): string {
  return total === 1 ? 'Redacting the page…' : `Redacting pages… ${done} of ${total} done`;
}

export function redactResult(pages: number, searchable: boolean): string {
  const what = `Redacted ${plural(pages, 'page')}: what was under the boxes is gone, and so are the file's properties, attachments and scripts.`;
  return searchable
    ? `${what} The rest of ${pages === 1 ? 'the page' : 'each page'} was read back so it can still be searched. Check the pages, then download.`
    : `${what} Check the pages, then download.`;
}
