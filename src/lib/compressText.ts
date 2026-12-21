import type { CompressLevel, CompressResult, CompressStage } from './pdfCompress';

// What Compress tells the visitor. Pure, so the wording is tested.

/** A file size the way people read them: "840 KB", "4.2 MB". */
export function sizeText(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 100 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** The status line while compressing. */
export function progressText(stage: CompressStage, done: number, total: number): string {
  if (stage === 'images') return total > 1 ? `Compressing pictures… ${Math.min(done + 1, total)} of ${total}` : 'Compressing pictures…';
  if (stage === 'streams') return 'Compacting the file…';
  return 'Saving the smaller copy…';
}

/**
 * The outcome, in one or two sentences. `saved` ends the line once the file
 * is saved (see saveFile's savedNote): a download, or the file chosen in the
 * Save dialog.
 */
export function resultText(r: CompressResult, level: CompressLevel, saved = 'your download should start automatically'): string {
  if (r.unchanged) {
    const why =
      r.images === 0
        ? ' It is mostly text and fonts, which are already stored compactly.'
        : level !== 'strong'
          ? ' Strong compression may still make it smaller.'
          : '';
    return `This PDF is already compact: DocLab couldn't make it smaller, so nothing was saved.${why}`;
  }
  const pct = Math.max(1, Math.round((1 - r.after / r.before) * 100));
  const note = !r.imagesPossible && r.images > 0 ? " This browser can't re-save pictures, so only the file's structure was compacted." : '';
  return `Compressed from ${sizeText(r.before)} to ${sizeText(r.after)}, ${pct}% smaller — ${saved}.${note}`;
}
