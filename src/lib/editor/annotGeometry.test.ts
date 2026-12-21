import { describe, expect, it } from 'vitest';
import type { Annot } from '../pdfOps';
import {
  bboxOf, cloneAnnot, cssBoxOf, cursorForHandle, handleAt, hitAnnot, resizedBox, scaleAnnot, translateAnnot, type ViewConv,
} from './annotGeometry';

/** A page 600 × 800 pt shown at `s` CSS px a point, as pdf.js maps an upright page. */
const upright = (s = 2, h = 800): ViewConv => ({
  scale: s,
  toView: (x, y) => [x * s, (h - y) * s],
  toPdf: (cx, cy) => [cx / s, h - cy / s],
});
/** The same page turned a quarter: pdf.js swaps the axes. */
const turned = (s = 1): ViewConv => ({
  scale: s,
  toView: (x, y) => [y * s, x * s],
  toPdf: (cx, cy) => [cy / s, cx / s],
});
const measure = (text: string, size: number) => text.length * size * 0.5;
const rgb: [number, number, number] = [0, 0, 0];

describe('the box an annotation takes up', () => {
  it('is the shape itself for boxes, lines and strokes, never thinner than a point', () => {
    expect(bboxOf({ kind: 'rect', x: 10, y: 20, w: 30, h: 40, rgb, width: 1 }, null, measure)).toEqual({ x: 10, y: 20, w: 30, h: 40 });
    expect(bboxOf({ kind: 'line', x1: 50, y1: 5, x2: 10, y2: 5, rgb, width: 1 }, null, measure)).toEqual({ x: 10, y: 5, w: 40, h: 1 });
    expect(bboxOf({ kind: 'ink', points: [3, 4, 9, 1, 6, 8], rgb, width: 1 }, null, measure)).toEqual({ x: 3, y: 1, w: 6, h: 7 });
  });

  it('puts text from just below its baseline to its cap height, measured as shown', () => {
    const t: Annot = { kind: 'text', x: 100, y: 700, text: 'Hello', size: 10, rgb };
    const plain = bboxOf(t, null, measure);
    expect(plain).toEqual({ x: 100, y: 697.8, w: 25, h: 10 });
    const shown = bboxOf(t, upright(), measure);
    expect(shown.x).toBeCloseTo(100);
    expect(shown.y).toBeCloseTo(697.8);
    expect(shown.w).toBeCloseTo(25);
    expect(shown.h).toBeCloseTo(10);
  });

  it('stays upright on a turned page: the box runs along the page as shown', () => {
    const box = bboxOf({ kind: 'text', x: 100, y: 50, text: 'Hello', size: 10, rgb }, turned(), measure);
    // Shown sideways, the words run along the page's y axis.
    expect(box.h).toBeCloseTo(25);
    expect(box.w).toBeCloseTo(10);
  });
});

describe('which annotation a click hits', () => {
  const low: Annot = { kind: 'rect', x: 0, y: 0, w: 100, h: 100, rgb, width: 1 };
  const high: Annot = { kind: 'rect', x: 50, y: 50, w: 100, h: 100, rgb, width: 1 };

  it('takes the topmost, the one added last', () => {
    expect(hitAnnot([low, high], 75, 75, null, measure)).toBe(high);
    expect(hitAnnot([low, high], 25, 25, null, measure)).toBe(low);
  });

  it('allows 4 points around the box, and misses beyond', () => {
    expect(hitAnnot([low], 103.5, 50, null, measure)).toBe(low);
    expect(hitAnnot([low], 104.5, 50, null, measure)).toBeNull();
  });
});

describe('moving and resizing', () => {
  it('moves every kind by the same amount', () => {
    const line: Annot = { kind: 'line', x1: 0, y1: 0, x2: 10, y2: 10, rgb, width: 1 };
    const ink: Annot = { kind: 'ink', points: [1, 2, 3, 4], rgb, width: 1 };
    const text: Annot = { kind: 'text', x: 5, y: 5, text: 'a', size: 9, rgb };
    for (const a of [line, ink, text]) translateAnnot(a, 2, -1);
    expect(line).toMatchObject({ x1: 2, y1: -1, x2: 12, y2: 9 });
    expect(ink).toMatchObject({ points: [3, 1, 5, 3] });
    expect(text).toMatchObject({ x: 7, y: 4 });
  });

  it('fits boxes, lines and strokes into the new box', () => {
    const ob = { x: 0, y: 0, w: 10, h: 10 };
    const nb = { x: 10, y: 10, w: 20, h: 40 };
    const rect: Annot = { kind: 'rect', x: 0, y: 0, w: 10, h: 10, rgb, width: 1 };
    const line: Annot = { kind: 'line', x1: 0, y1: 0, x2: 10, y2: 10, rgb, width: 1 };
    const ink: Annot = { kind: 'ink', points: [5, 5], rgb, width: 1 };
    for (const a of [rect, line, ink]) scaleAnnot(a, ob, nb, null);
    expect(rect).toMatchObject({ x: 10, y: 10, w: 20, h: 40 });
    expect(line).toMatchObject({ x1: 10, y1: 10, x2: 30, y2: 50 });
    expect(ink).toMatchObject({ points: [20, 30] });
  });

  it('keeps a signature in shape, and never smaller than 8 points', () => {
    const sig: Annot = { kind: 'image', x: 0, y: 0, w: 40, h: 20, data: new Uint8Array([1]), key: 'k' };
    scaleAnnot(sig, { x: 0, y: 0, w: 40, h: 20 }, { x: 5, y: 5, w: 80, h: 25 }, null);
    expect(sig).toMatchObject({ x: 5, y: 5, w: 80, h: 40 });
    scaleAnnot(sig, { x: 5, y: 5, w: 80, h: 40 }, { x: 5, y: 5, w: 1, h: 1 }, null);
    expect(sig.kind === 'image' && sig.w).toBe(8);
  });

  it('sizes text by the new height of its box', () => {
    const text: Annot = { kind: 'text', x: 0, y: 0, text: 'a', size: 10, rgb };
    scaleAnnot(text, { x: 0, y: 0, w: 10, h: 10 }, { x: 0, y: 0, w: 10, h: 20 }, null);
    expect(text.kind === 'text' && text.size).toBe(20);
  });

  it('resizes from the handle dragged, and stops 8 px short of the other side', () => {
    const v = upright(1);
    const ob = { x: 100, y: 600, w: 100, h: 100 }; // shown from (100, 100) to (200, 200)
    expect(resizedBox(ob, 'se', 250, 260, v)).toEqual({ x: 100, y: 540, w: 150, h: 160 });
    const squeezed = resizedBox(ob, 'w', 400, 150, v);
    expect(squeezed.x).toBe(192);
    expect(squeezed.w).toBe(8);
  });
});

describe('the selection handles', () => {
  it('finds the handle within 9 px and says which pointer to show', () => {
    const box = cssBoxOf({ kind: 'rect', x: 100, y: 600, w: 100, h: 100, rgb, width: 1 }, upright(1), measure);
    expect(box).toEqual({ l: 100, t: 100, r: 200, b: 200 });
    expect(handleAt(box, 108, 92)).toBe('nw');
    expect(handleAt(box, 150, 205)).toBe('s');
    expect(handleAt(box, 150, 150)).toBeNull();
    expect([cursorForHandle('n'), cursorForHandle('e'), cursorForHandle('ne'), cursorForHandle('se')]).toEqual(['ns-resize', 'ew-resize', 'nesw-resize', 'nwse-resize']);
  });
});

describe('copies', () => {
  it('share nothing with the original, a signature\'s picture included', () => {
    const sig: Annot = { kind: 'image', x: 0, y: 0, w: 1, h: 1, data: new Uint8Array([1, 2]), key: 'k' };
    const copy = cloneAnnot(sig);
    expect(copy.kind === 'image' && copy.data).not.toBe(sig.data);
    if (copy.kind === 'image') copy.data[0] = 9;
    expect(sig.data[0]).toBe(1);
    const ink: Annot = { kind: 'ink', points: [1, 2], rgb, width: 1 };
    const inkCopy = cloneAnnot(ink);
    if (inkCopy.kind === 'ink') inkCopy.points[0] = 5;
    expect(ink.points[0]).toBe(1);
  });
});
