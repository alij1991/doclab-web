import { compress as en } from '../i18n/en/editor.json';
import { decimal, section } from '../i18n/text';
import type { CompressGoal } from './pdfOps';
import type { CompressResult, CompressStage } from './pdfCompress';
import { savedNote } from './saveFile';

// What Compress tells the visitor. Pure, so the wording is tested.

const t = section('compress', en);

/** A file size the way people read them: "840 KB", "4.2 MB". */
export function sizeText(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 100 ? decimal(mb, 1) : Math.round(mb)} MB`;
}

/** The limits offered in the panel, in bytes. Forms and offices ask for these; any other can be typed. */
export const LIMITS = [100_000, 200_000, 300_000, 500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000, 20_000_000] as const;

/**
 * A size the way limits count it, with 1,000 bytes in a KB: "100 KB",
 * "1.5 MB". Where a KB means 1,024 bytes, a file made for one of these fits
 * all the better. `up` rounds up, for a size that is said to be too large.
 */
export function limitText(bytes: number, up = false): string {
  const [n, unit, places] = bytes < 999_500 ? ([bytes / 1000, 'KB', 0] as const) : ([bytes / 1e6, 'MB', 1] as const);
  const f = 10 ** places;
  const r = Math.max(1, up ? Math.ceil(n * f) : Math.round(n * f)) / f;
  return `${decimal(r, Number.isInteger(r) ? 0 : 1)} ${unit}`;
}

/** The limit typed, in bytes: "150", "1.5" or "1,5", "1,000", or with a unit of its own, "2 MB". Null when it is no size a PDF can have. */
export function typedLimit(value: string, unit: string): number | null {
  const m = /^([\d.,]+)\s*([km]b?)?$/i.exec(value.trim());
  if (!m) return null;
  const mb = /^m/i.test(m[2] ?? unit);
  // One group of three digits is thousands in KB, but decimals in MB ("1.250") and after a 0 ("0.500").
  const thousands = (mb ? /^[1-9]\d{0,2}([.,]\d{3}){2,}$/ : /^[1-9]\d{0,2}([.,]\d{3})+$/).test(m[1]!);
  const digits = thousands ? m[1]!.replace(/[.,]/g, '') : m[1]!.replace(',', '.');
  const bytes = Math.floor(Number(digits) * (mb ? 1_000_000 : 1000));
  return bytes >= 1000 && Number.isFinite(bytes) ? bytes : null;
}

/** The status line while compressing. */
export function progressText(stage: CompressStage, done: number, total: number): string {
  if (stage === 'measuring') return t('measuring');
  if (stage === 'images') return total > 1 ? t('picturesOf', { done: Math.min(done + 1, total), total }) : t('pictures');
  return t(stage === 'streams' ? 'compacting' : 'saving');
}

/**
 * The outcome, in one to three sentences. `saved` ends the line once the file
 * is saved (see saveFile's savedNote): a download, or the file chosen in the
 * Save dialog. `asIs`: the file fits the limit as it is and is saved all the
 * same, because it holds changes made in the editor.
 */
export function resultText(r: CompressResult, goal: CompressGoal, saved = savedNote({ picked: false, name: '' }), asIs = false): string {
  const noScans = r.noScans ? t('noScans') : '';
  const noPictures = !r.imagesPossible && r.images > 0 ? t('structureOnly') : '';
  if (r.fit) {
    const limit = limitText(r.fit.limit);
    const after = limitText(r.after);
    if (!r.fit.ok) {
      const way = r.fit.inBw ? t('tryBw') : `${r.images === 0 ? `${t('mostlyText')} ` : ''}${t('fewerPages')}`;
      return [t('cantFit', { limit, least: limitText(r.fit.least ?? r.before, true) }), noPictures, way].filter(Boolean).join(' ');
    }
    if (r.unchanged) return asIs ? t('fitsAsIs', { size: after, limit, saved }) : t('fitsAlready', { size: after, limit });
    return [t('fitted', { before: limitText(r.before), after, limit, saved }), noScans, r.fit.rough ? t('rough') : ''].filter(Boolean).join(' ');
  }
  if (r.unchanged) {
    const strong = 'level' in goal && goal.level === 'strong';
    const why = r.images === 0 ? t('mostlyText') : !strong ? t('tryStrong') : '';
    return [t('already'), why].filter(Boolean).join(' ');
  }
  const percent = Math.max(1, Math.round((1 - r.after / r.before) * 100));
  return [t('done', { before: sizeText(r.before), after: sizeText(r.after), percent, saved }), noPictures, noScans].filter(Boolean).join(' ');
}
