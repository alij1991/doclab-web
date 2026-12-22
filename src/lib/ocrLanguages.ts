// The languages OCR offers. Each one is a trained model the site serves
// itself (public/ocr/lang, copied from the @tesseract.js-data/<code> package
// by scripts/copy-ocr-assets.mjs); a unit test keeps this list and the
// dependencies in step. Pure; unit-tested.

export interface OcrLanguage {
  /** Tesseract's code, which is also the model's file name. */
  code: 'eng' | 'spa' | 'fra' | 'deu' | 'por' | 'ita' | 'rus' | 'chi_sim' | 'jpn' | 'ara' | 'hin';
  /** What the language calls itself. The page's own word for it is in editor.json (ocrLanguagesPage). */
  name: string;
  /** Primary language subtags (as in navigator.languages) that pick it by default. */
  tags: string[];
}

export const OCR_LANGUAGES: readonly OcrLanguage[] = [
  { code: 'eng', name: 'English', tags: ['en'] },
  { code: 'spa', name: 'Español', tags: ['es'] },
  { code: 'fra', name: 'Français', tags: ['fr'] },
  { code: 'deu', name: 'Deutsch', tags: ['de'] },
  { code: 'por', name: 'Português', tags: ['pt'] },
  { code: 'ita', name: 'Italiano', tags: ['it'] },
  { code: 'rus', name: 'Русский', tags: ['ru'] },
  { code: 'chi_sim', name: '简体中文', tags: ['zh'] },
  { code: 'jpn', name: '日本語', tags: ['ja'] },
  { code: 'ara', name: 'العربية', tags: ['ar'] },
  { code: 'hin', name: 'हिन्दी', tags: ['hi'] },
];

/** The language to preselect: the first of these languages (the page's, then the visitor's) that OCR offers, else English. */
export function defaultOcrLanguage(preferred: readonly string[]): string {
  for (const tag of preferred) {
    const primary = tag.toLowerCase().split('-')[0]!;
    // The Chinese model offered reads Simplified characters, not Traditional.
    if (primary === 'zh' && /-(tw|hk|mo|hant)\b/i.test(tag)) continue;
    const hit = OCR_LANGUAGES.find((l) => l.tags.includes(primary));
    if (hit) return hit.code;
  }
  return 'eng';
}
