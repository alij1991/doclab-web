// Which sections of words each tool's script needs, so a translated page
// carries those and no more (PageWords.astro). i18n.test.ts follows every
// import of each script, the PDF worker's included, and fails when a section
// one of them asks for is missing here, or one listed is not used.

/** What opening and saving files says, and the PDF engine that every tool starts. */
const COMMON = ['files', 'memory', 'names', 'save', 'share', 'ranges', 'engine', 'writing', 'stamps'] as const;

export const SCRIPT_SECTIONS = {
  layout: ['notices', 'installHelp'],
  merge: [...COMMON, 'appHint', 'password', 'merge'],
  split: [...COMMON, 'appHint', 'password', 'split'],
  compare: [...COMMON, 'appHint', 'password', 'compare', 'changes'],
  images: [...COMMON, 'images', 'imageFiles'],
  editor: [
    ...COMMON, 'appHint', 'password', 'imageFiles', 'editor', 'sign', 'form', 'stampPanel', 'crop', 'redact', 'exporting', 'compress', 'ocr',
    'hidden',
  ],
} as const satisfies Record<string, readonly string[]>;
