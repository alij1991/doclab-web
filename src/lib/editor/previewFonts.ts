// The fonts the saved PDF uses, for the editor's previews. Typed text,
// watermarks, headers and footers are drawn and measured on screen in the font
// the worker will write them in (scriptFonts.ts chooses), so the preview has
// the saved file's widths. Text Helvetica writes uses the browser's Helvetica,
// or Arial, which has the same widths. A Noto font loads from this site the
// first time text needs it (the service worker keeps it for offline use);
// until it has loaded, the preview uses those stand-ins, and is drawn again
// once it has (onPreviewFont).
import { FONT_DIR, FONT_FILES, familyFor, fileFor, preferredLanguages } from '../scriptFonts';

const STAND_IN = 'Helvetica, Arial, sans-serif';
type State = 'loading' | 'ready' | 'failed';
const states = new Map<string, State>();
const listeners = new Set<() => void>();

/** The family a bundled font file is known by in the page: one per file, so a bold is never made up. */
const familyOf = (file: string) => `DocLab ${file.replace(/\.[^.]+$/, '')}`;

function load(file: string): State {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) {
    states.set(file, 'failed');
    return 'failed';
  }
  states.set(file, 'loading');
  const face = new FontFace(familyOf(file), `url("${FONT_DIR}${file}")`);
  document.fonts.add(face);
  face.load().then(
    () => {
      states.set(file, 'ready');
      for (const fn of listeners) fn();
    },
    () => {
      states.set(file, 'failed'); // the preview keeps the stand-ins; saving says what went wrong
      document.fonts.delete(face);
    },
  );
  return 'loading';
}

/**
 * The canvas font for `text`, `px` CSS pixels high: the Noto font the PDF
 * uses once it has loaded (asking for it starts the load), else the
 * Helvetica stand-ins. `bold` as the PDF has it: Noto Sans has a bold, the
 * Chinese, Japanese and Korean fonts are written in their regular weight.
 */
export function previewFont(text: string, px: number, bold = false): string {
  const family = familyFor(text, preferredLanguages());
  const standIn = `${bold ? 'bold ' : ''}${px}px ${STAND_IN}`;
  if (family === null || family === 'helvetica') return standIn;
  const file = FONT_FILES[fileFor(family, bold)];
  const state = states.get(file) ?? load(file);
  return state === 'ready' ? `${px}px "${familyOf(file)}", ${STAND_IN}` : standIn;
}

/** Run `fn` each time a font a preview asked for has loaded, to draw the preview again. */
export function onPreviewFont(fn: () => void): void {
  listeners.add(fn);
}
