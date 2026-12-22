import { compress as en } from '../i18n/en/editor.json';
import { decimal, section } from '../i18n/text';
import type { CompressLevel, CompressResult, CompressStage } from './pdfCompress';
import { savedNote } from './saveFile';

// What Compress tells the visitor. Pure, so the wording is tested.

const t = section('compress', en);

/** A file size the way people read them: "840 KB", "4.2 MB". */
export function sizeText(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 100 ? decimal(mb, 1) : Math.round(mb)} MB`;
}

/** The status line while compressing. */
export function progressText(stage: CompressStage, done: number, total: number): string {
  if (stage === 'images') return total > 1 ? t('picturesOf', { done: Math.min(done + 1, total), total }) : t('pictures');
  return t(stage === 'streams' ? 'compacting' : 'saving');
}

/**
 * The outcome, in one or two sentences. `saved` ends the line once the file
 * is saved (see saveFile's savedNote): a download, or the file chosen in the
 * Save dialog.
 */
export function resultText(r: CompressResult, level: CompressLevel, saved = savedNote({ picked: false, name: '' })): string {
  if (r.unchanged) {
    const why = r.images === 0 ? t('mostlyText') : level !== 'strong' ? t('tryStrong') : '';
    return [t('already'), why].filter(Boolean).join(' ');
  }
  const percent = Math.max(1, Math.round((1 - r.after / r.before) * 100));
  const done = t('done', { before: sizeText(r.before), after: sizeText(r.after), percent, saved });
  return !r.imagesPossible && r.images > 0 ? `${done} ${t('structureOnly')}` : done;
}
