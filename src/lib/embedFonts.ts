// Writing text into a PDF in a font that has its characters (scriptFonts.ts
// chooses). Helvetica is built into every PDF reader, so nothing is embedded
// for it; a Noto font is embedded with only the characters used. The font
// engine (fontkit) and each font file load the first time a text needs them
// and stay for the session. Runs in the PDF worker, where the files come
// from this site (through the offline cache), and in Node tests, which read
// them from disk (setFontSource).
import { StandardFonts, type PDFDocument, type PDFFont } from '@cantoo/pdf-lib';
import type { Font } from '@cantoo/fontkit';
import { FONT_DIR, FONT_FILES, cjkOrder, familyFor, fileFor, preferredLanguages, showChars, textProblem, type CjkFamily, type FontFile } from './scriptFonts';

type FontSource = (file: string) => Promise<Uint8Array>;
type Engine = { create(buffer: Uint8Array): unknown };

const fromSite: FontSource = async (file) => {
  const res = await fetch(new URL(FONT_DIR + file, (globalThis as { location?: { href: string } }).location?.href));
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${file}`);
  return new Uint8Array(await res.arrayBuffer());
};
let source: FontSource = fromSite;
const files = new Map<FontFile, Promise<Uint8Array>>();
const parsed = new Map<FontFile, Font>();
let engine: Promise<Engine> | null = null;

/** Where the font files come from: this site, or (tests) a reader of the files on disk. */
export function setFontSource(s: FontSource | null): void {
  source = s ?? fromSite;
  files.clear();
  parsed.clear();
}

const fontkit = (): Promise<Engine> =>
  (engine ??= import('@cantoo/fontkit').then((m) => ((m as { default?: Engine }).default ?? (m as unknown as Engine))));

function load(file: FontFile): Promise<Uint8Array> {
  let p = files.get(file);
  if (!p) {
    p = source(FONT_FILES[file]).catch((e: unknown) => {
      files.delete(file); // the next try fetches again (the connection may be back)
      console.error('[fonts]', e);
      throw new Error("The font for this text couldn't be downloaded. Check your connection and try again; once it has been used, it works offline.");
    });
    files.set(file, p);
  }
  return p;
}

async function parse(file: FontFile): Promise<Font> {
  const hit = parsed.get(file);
  if (hit) return hit;
  const font = (await fontkit()).create(await load(file)) as Font;
  parsed.set(file, font);
  return font;
}

const codePoints = (text: string) => [...text].map((ch) => ch.codePointAt(0)!);
const covers = (font: Font, cps: readonly number[]) => cps.every((c) => font.hasGlyphForCodePoint(c));

/** No font here writes the text; the message says why. */
export class UnwritableText extends Error {}

type Key = 'helvetica' | 'helveticaBold' | FontFile;

/**
 * The fonts one document's text is written in. prepare() the texts first
 * (it fetches and embeds what they need), then font() gives each text's font,
 * also for texts that differ only in characters every font has, such as a
 * page number. Texts are written in their composed form (NFC): normalize
 * them before measuring or drawing.
 */
export class TextFonts {
  private readonly embedded = new Map<Key, PDFFont>();
  private readonly embedding = new Map<Key, Promise<PDFFont>>();

  constructor(private readonly doc: PDFDocument, private readonly languages: readonly string[] = preferredLanguages()) {}

  /** Get the fonts these texts need. Throws the message to show when a text can't be written. */
  async prepare(texts: Iterable<string>, bold = false): Promise<void> {
    for (const text of texts) if (text) await this.embed(await this.choose(text, bold));
  }

  /** The font for `text` (prepared, or written only with fonts prepared already). */
  font(text: string, bold = false): PDFFont {
    const key = this.chooseNow(text, bold);
    const font = key && this.embedded.get(key);
    if (!font) throw new Error(`No font was prepared for “${text}”.`);
    return font;
  }

  /** True when Helvetica, built into every reader, writes `text`: nothing needs embedding. */
  standard(text: string): boolean {
    return familyFor(text.normalize('NFC'), this.languages) === 'helvetica';
  }

  /** The width of `text` at `size` points in its font. */
  width(text: string, size: number, bold = false): number {
    const t = text.normalize('NFC');
    return this.font(t, bold).widthOfTextAtSize(t, size);
  }

  /** The font a text needs, fetching CJK fonts to check them when the first choice lacks a character. */
  private async choose(text: string, bold: boolean): Promise<Key> {
    const t = text.normalize('NFC');
    const family = familyFor(t, this.languages);
    if (!family) throw new UnwritableText(textProblem(t, this.languages) ?? 'This text cannot be written into a PDF.');
    if (family === 'helvetica') return bold ? 'helveticaBold' : 'helvetica';
    if (family === 'noto') return fileFor('noto', bold);
    const cps = codePoints(t);
    const tried: Font[] = [];
    for (const f of cjkOrder(t, this.languages)) {
      const font = await parse(f);
      if (covers(font, cps)) return f;
      tried.push(font);
    }
    const missing = [...new Set(cps.filter((c) => !tried.some((font) => font.hasGlyphForCodePoint(c))))].map((c) => String.fromCodePoint(c));
    throw new UnwritableText(missing.length
      ? `DocLab's fonts don't have ${missing.length === 1 ? 'this character' : 'these characters'}: ${showChars(missing)}.`
      : "DocLab can't write this mix of Chinese, Japanese and Korean in one piece of text yet. Put each in a text of its own.");
  }

  /** The same choice, made with the fonts already at hand (null when one would have to be fetched). */
  private chooseNow(text: string, bold: boolean): Key | null {
    const t = text.normalize('NFC');
    const family = familyFor(t, this.languages);
    if (!family) return null;
    if (family === 'helvetica') return bold ? 'helveticaBold' : 'helvetica';
    if (family === 'noto') return fileFor('noto', bold);
    const cps = codePoints(t);
    for (const f of cjkOrder(t, this.languages) as CjkFamily[]) {
      const font = parsed.get(f);
      if (!font) return null; // the order is fixed: a font not fetched yet would have been tried first
      if (covers(font, cps)) return f;
    }
    return null;
  }

  private async embed(key: Key): Promise<PDFFont> {
    const done = this.embedded.get(key);
    if (done) return done;
    let p = this.embedding.get(key);
    if (!p) {
      p = (async () => {
        if (key === 'helvetica') return this.doc.embedFont(StandardFonts.Helvetica);
        if (key === 'helveticaBold') return this.doc.embedFont(StandardFonts.HelveticaBold);
        this.doc.registerFontkit((await fontkit()) as Parameters<PDFDocument['registerFontkit']>[0]);
        return this.doc.embedFont(await load(key), { subset: true });
      })();
      this.embedding.set(key, p);
    }
    try {
      const font = await p;
      this.embedded.set(key, font);
      return font;
    } finally {
      this.embedding.delete(key);
    }
  }
}
