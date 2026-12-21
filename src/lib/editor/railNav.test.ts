import { describe, expect, it } from 'vitest';
import { dropSlot, idRange, railKeyTarget } from './railNav';

describe('keys in the page list', () => {
  it('step with the arrows, either way the list runs, and stop at the ends', () => {
    expect(railKeyTarget('ArrowDown', 2, 5)).toBe(3);
    expect(railKeyTarget('ArrowRight', 2, 5)).toBe(3);
    expect(railKeyTarget('ArrowUp', 2, 5)).toBe(1);
    expect(railKeyTarget('ArrowLeft', 0, 5)).toBe(0);
    expect(railKeyTarget('ArrowDown', 4, 5)).toBe(4);
  });
  it('jump with Home and End, and ignore other keys', () => {
    expect(railKeyTarget('Home', 3, 5)).toBe(0);
    expect(railKeyTarget('End', 0, 5)).toBe(4);
    expect(railKeyTarget('a', 0, 5)).toBeNull();
    expect(railKeyTarget('Enter', 0, 5)).toBeNull();
  });
});

describe('Shift selects a run of pages', () => {
  const ids = ['a', 'b', 'c', 'd'];
  it('from the anchor to the page, in page order, whichever way', () => {
    expect(idRange(ids, 'b', 'd')).toEqual(['b', 'c', 'd']);
    expect(idRange(ids, 'd', 'b')).toEqual(['b', 'c', 'd']);
    expect(idRange(ids, 'c', 'c')).toEqual(['c']);
  });
  it('has nothing to go from without an anchor that is still there', () => {
    expect(idRange(ids, null, 'b')).toBeNull();
    expect(idRange(ids, 'gone', 'b')).toBeNull();
  });
});

describe('where a dragged page lands', () => {
  // A column of three tiles, 100 px tall.
  const column = [0, 1, 2].map((i) => ({ left: 0, top: i * 110, width: 80, height: 100 }));
  it('goes before the nearest tile when above its centre, after it when below', () => {
    expect(dropSlot(column, 40, 120)).toEqual({ index: 1, before: true });
    expect(dropSlot(column, 40, 200)).toEqual({ index: 1, before: false });
  });
  it('in a row, goes before a tile when level with it and to its left', () => {
    const row = [0, 1].map((i) => ({ left: i * 90, top: 0, width: 80, height: 100 }));
    expect(dropSlot(row, 95, 50)).toEqual({ index: 1, before: true });
    expect(dropSlot(row, 160, 50)).toEqual({ index: 1, before: false });
  });
  it('has nowhere to go without other tiles', () => {
    expect(dropSlot([], 0, 0)).toBeNull();
  });
});
