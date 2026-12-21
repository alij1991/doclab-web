// The page list's rules, apart from the page: which page a key goes to,
// which pages Shift selects, and where a dragged page lands. Pure; the
// editor (EditorTool.astro) applies them to its tiles, and railNav.test.ts
// pins them.

/**
 * The page a key goes to from page `at` (0-based) of `count`: the arrows
 * step one page and stop at the ends, Home and End jump there. Null for any
 * other key.
 */
export function railKeyTarget(key: string, at: number, count: number): number | null {
  const back = key === 'ArrowUp' || key === 'ArrowLeft';
  const forward = key === 'ArrowDown' || key === 'ArrowRight';
  if (back || forward) return Math.min(Math.max(at + (back ? -1 : 1), 0), count - 1);
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/** The pages from `anchor` to `to`, both included, in page order; null when either is not in `ids`. */
export function idRange(ids: readonly string[], anchor: string | null, to: string): string[] | null {
  const a = anchor ? ids.indexOf(anchor) : -1;
  const b = ids.indexOf(to);
  if (a < 0 || b < 0) return null;
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return ids.slice(lo, hi + 1);
}

type Rect = { left: number; top: number; width: number; height: number };

/**
 * Where a page dragged to (x, y) lands: next to the tile whose centre is
 * nearest, before it when the pointer is above its centre, or level with it
 * and to its left. Null when there are no other tiles.
 */
export function dropSlot(rects: readonly Rect[], x: number, y: number): { index: number; before: boolean } | null {
  let index = -1;
  let dist = Infinity;
  let before = true;
  rects.forEach((r, i) => {
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const d = Math.hypot(x - cx, y - cy);
    if (d < dist) { dist = d; index = i; before = (y < cy) || (Math.abs(y - cy) < r.height / 2 && x < cx); }
  });
  return index < 0 ? null : { index, before };
}
