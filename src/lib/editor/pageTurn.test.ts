import { describe, expect, it } from 'vitest';
import { moreToScroll, movesNothing, pageKey, swipeTurn, wheelPixels, wheelTurner } from './pageTurn';

/** Turns the wheel: [ms since the last move, px, the page can still scroll that way]; how many pages it turned at each move. */
function wheel(...moves: [number, number, boolean][]) {
  const turn = wheelTurner();
  let time = 1000;
  return moves.map(([wait, by, more]) => turn({ time: (time += wait), by, more }));
}
const click = (more: boolean, wait = 300): [number, number, boolean] => [wait, 100, more];

describe('the wheel', () => {
  it('scrolls through the page first, and turns it with the next push', () => {
    expect(wheel(click(true), click(true), click(false))).toEqual([0, 0, 1]);
    expect(wheel([300, -100, true], [300, -100, false])).toEqual([0, -1]);
  });
  it('stops at the end of the page when one push reaches it', () => {
    expect(wheel(click(true), click(true, 40), click(false, 40), click(false, 40), click(false, 40))).toEqual([0, 0, 0, 0, 0]);
  });
  it('turns after all when the same push goes on and on', () => {
    expect(wheel(click(true), ...Array.from({ length: 9 }, () => click(false, 40)))).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 1, 0]);
  });
  it('turns one page for one push where whole pages show, and one more for the next', () => {
    expect(wheel(click(false), click(false, 40), click(false, 40), click(false, 300))).toEqual([1, 0, 0, 1]);
  });
  it('turns one page for a swipe on a trackpad, whose glide goes on', () => {
    const glide = Array.from({ length: 60 }, (_, i): [number, number, boolean] => [16, 30 * 0.94 ** i, false]);
    expect(wheel(...glide).reduce<number>((n, t) => n + t, 0)).toBe(1);
  });
  it('ignores a slip of a few px', () => {
    expect(wheel([300, 8, false], [16, 6, false])).toEqual([0, 0]);
  });
  it('starts over when the wheel turns back', () => {
    expect(wheel([300, 40, false], [40, -40, false], [40, -40, false])).toEqual([0, 0, -1]);
  });
  it('counts lines and pages as px', () => {
    expect(wheelPixels(3, 1, 600)).toBe(99);
    expect(wheelPixels(1, 2, 600)).toBe(600);
    expect(wheelPixels(-120, 0, 600)).toBe(-120);
  });
});

describe('a finger', () => {
  const whole = { across: false, down: false };
  it('turns the page with a swipe, up or to the left for the next one', () => {
    expect(swipeTurn({ dx: -120, dy: 14, ms: 180, more: whole })).toBe(1);
    expect(swipeTurn({ dx: 9, dy: -160, ms: 200, more: whole })).toBe(1);
    expect(swipeTurn({ dx: 120, dy: 14, ms: 180, more: whole })).toBe(-1);
    expect(swipeTurn({ dx: 9, dy: 160, ms: 200, more: whole })).toBe(-1);
  });
  it('scrolls the page first where there is more of it', () => {
    expect(swipeTurn({ dx: 9, dy: -160, ms: 200, more: { across: false, down: true } })).toBe(0);
    expect(swipeTurn({ dx: -160, dy: 9, ms: 200, more: { across: false, down: true } })).toBe(1);
    expect(swipeTurn({ dx: -160, dy: 9, ms: 200, more: { across: true, down: false } })).toBe(0);
  });
  it('does nothing with a tap, a slow drag or a slanting one', () => {
    expect(swipeTurn({ dx: 4, dy: -6, ms: 90, more: whole })).toBe(0);
    expect(swipeTurn({ dx: 0, dy: -200, ms: 900, more: whole })).toBe(0);
    expect(swipeTurn({ dx: -100, dy: -80, ms: 200, more: whole })).toBe(0);
  });
  it('moves nothing only where it clearly goes a way the page can not scroll', () => {
    const tall = { across: false, down: true };
    expect(movesNothing({ dx: 30, dy: 4, more: tall })).toBe(true);
    expect(movesNothing({ dx: 4, dy: 30, more: tall })).toBe(false);
    expect(movesNothing({ dx: 4, dy: 30, more: whole })).toBe(true);
    expect(movesNothing({ dx: 30, dy: 20, more: tall })).toBe(false); // slanting: the page can still follow it down
    expect(movesNothing({ dx: 3, dy: 1, more: tall })).toBe(false); // the first px of a scroll can point aside
  });
});

describe('the keys', () => {
  const top = { top: 0, view: 600, height: 1400 };
  const middle = { ...top, top: 400 };
  const end = { ...top, top: 799.2 };
  it('move through the page, and turn it at its end', () => {
    for (const key of ['PageDown', ' ']) {
      expect(pageKey({ key }, top)).toEqual({ scroll: 540 });
      expect(pageKey({ key }, end)).toEqual({ turn: 1 });
    }
    expect(pageKey({ key: 'PageUp' }, middle)).toEqual({ scroll: -540 });
    expect(pageKey({ key: 'PageUp' }, top)).toEqual({ turn: -1 });
    expect(pageKey({ key: ' ', shiftKey: true }, middle)).toEqual({ scroll: -540 });
  });
  it('move a little with the arrows', () => {
    expect(pageKey({ key: 'ArrowDown' }, top)).toEqual({ scroll: 60 });
    expect(pageKey({ key: 'ArrowUp' }, end)).toEqual({ scroll: -60 });
    expect(pageKey({ key: 'ArrowDown' }, end)).toEqual({ turn: 1 });
  });
  it('do not race through the pages with an arrow held down', () => {
    expect(pageKey({ key: 'ArrowDown', repeat: true }, middle)).toEqual({ scroll: 60 });
    expect(pageKey({ key: 'ArrowDown', repeat: true }, end)).toBeNull();
  });
  it('open the first and the last page', () => {
    expect(pageKey({ key: 'Home' }, middle)).toEqual({ open: 'first' });
    expect(pageKey({ key: 'End' }, middle)).toEqual({ open: 'last' });
  });
  it('leave every other key alone', () => {
    for (const key of ['a', 'Tab', 'ArrowLeft', 'Enter', 'Escape']) expect(pageKey({ key }, middle)).toBeNull();
  });
});

it('knows the end of a page, a fraction of a px short of it', () => {
  expect(moreToScroll(1, { top: 799.2, view: 600, height: 1400 })).toBe(false);
  expect(moreToScroll(1, { top: 790, view: 600, height: 1400 })).toBe(true);
  expect(moreToScroll(-1, { top: 0.4, view: 600, height: 1400 })).toBe(false);
  expect(moreToScroll(-1, { top: 30, view: 600, height: 1400 })).toBe(true);
});
