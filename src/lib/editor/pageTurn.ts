// Reading on from one page to the next. A page can be taller than the view:
// the wheel, a finger and the keys move through it first, and then turn to
// the next page. Pure; the editor (EditorTool.astro) applies it to the page
// on screen, and pageTurn.test.ts pins it.

/** Down, to the next page, or up, to the one before. */
export type Way = 1 | -1;

/** A pause this long, in ms, ends one push of the wheel or one swipe; what comes after is a new one. */
const PAUSE = 150;
/** How far, in px, a new push goes at the end of a page to turn it: less than one click of a wheel. */
const NEW_PUSH = 50;
/** How far the push that reached the end, or that turned a page, has to go on to turn (another). A trackpad's glide stays below it. */
const SAME_PUSH = 800;

export interface WheelMove {
  /** px, down is positive. */
  by: number;
  /** ms */
  time: number;
  /** The page can still scroll that way. */
  more: boolean;
}

/** Follows the wheel over the page, and says when to turn: 1 for the next page, -1 for the one before, 0 for neither. */
export function wheelTurner(): (move: WheelMove) => Way | 0 {
  let last = -Infinity;
  let gone = 0; // px past the end in this push
  let same = false; // this push already scrolled the page, or turned one
  return ({ by, time, more }) => {
    if (time - last > PAUSE || by * gone < 0) { gone = 0; same = false; }
    last = time;
    if (more) { gone = 0; same = true; return 0; }
    gone += by;
    if (!gone || Math.abs(gone) < (same ? SAME_PUSH : NEW_PUSH)) return 0;
    const way = gone > 0 ? 1 : -1;
    gone = 0;
    same = true;
    return way;
  };
}

/** px a wheel event asks for; Firefox counts in lines for a mouse. `view`: the height of the view, for wheels that count in pages. */
export function wheelPixels(delta: number, mode: number, view: number): number {
  return mode === 1 ? delta * 33 : mode === 2 ? delta * view : delta;
}

export interface FingerMove {
  /** px the finger went across and down. */
  dx: number;
  dy: number;
  /** The page could still scroll with it, across or down, when it began. */
  more: { across: boolean; down: boolean };
}

/** The way a finger clearly goes; null for a slanting move, and for the first few px of any, which can point anywhere. */
function clearWay({ dx, dy }: FingerMove): 'across' | 'down' | null {
  const x = Math.abs(dx);
  const y = Math.abs(dy);
  if (Math.max(x, y) < 6) return null;
  return x >= 2 * y ? 'across' : y >= 2 * x ? 'down' : null;
}

/** Whether the page has nothing to scroll with a finger's move, so that the browser would do something else with it. */
export function movesNothing(move: FingerMove): boolean {
  const way = clearWay(move);
  return !!way && !move.more[way];
}

/** Where a finger's swipe, which took `ms`, turns to: up or to the left is on to the next page. One that the page can scroll with only scrolls it. */
export function swipeTurn(move: FingerMove & { ms: number }): Way | 0 {
  if (move.ms > 500 || !movesNothing(move)) return 0;
  const by = clearWay(move) === 'across' ? move.dx : move.dy;
  return Math.abs(by) < 50 ? 0 : by < 0 ? 1 : -1;
}

export type KeyMove = { scroll: number } | { turn: Way } | { open: 'first' | 'last' };

/**
 * What a key does to the page on screen, scrolled `top` px down in a view
 * `view` px high, with `height` px to scroll through in all. Null for any
 * other key, and for an arrow held down at the end of a page, which would
 * otherwise race through the document.
 */
export function pageKey(e: { key: string; shiftKey?: boolean; repeat?: boolean }, at: { top: number; view: number; height: number }): KeyMove | null {
  const space = e.key === ' ' || e.key === 'Spacebar';
  const down = e.key === 'PageDown' || e.key === 'ArrowDown' || (space && !e.shiftKey);
  const up = e.key === 'PageUp' || e.key === 'ArrowUp' || (space && !!e.shiftKey);
  if (e.key === 'Home') return { open: 'first' };
  if (e.key === 'End') return { open: 'last' };
  if (!down && !up) return null;
  const way: Way = down ? 1 : -1;
  const arrow = e.key === 'ArrowDown' || e.key === 'ArrowUp';
  if (moreToScroll(way, at)) return { scroll: way * (arrow ? 60 : Math.max(60, at.view * 0.9)) };
  return arrow && e.repeat ? null : { turn: way };
}

/** Whether there is more of the page that way. (Two px short of the end is the end: on a scaled screen the last fraction can't be reached.) */
export function moreToScroll(way: Way, { top, view, height }: { top: number; view: number; height: number }): boolean {
  return way > 0 ? top + view < height - 2 : top > 2;
}
