import { describe, expect, it } from 'vitest';
import type { Annot } from '../pdfOps';
import type { ViewConv } from './annotGeometry';
import { paintAnnot, paintSelection, type Paint } from './annotPaint';

/** A canvas that writes down what it is asked to do. */
function recorder() {
  const calls: string[] = [];
  const state: Record<string, unknown> = {};
  const fake = new Proxy(state, {
    get(t, k: string) {
      if (k in t) return t[k];
      return (...args: unknown[]) => { calls.push(`${k}(${args.map((x) => (typeof x === 'number' ? Math.round(x * 100) / 100 : typeof x)).join(',')})`); };
    },
    set(t, k: string, v) { t[k] = v; calls.push(`${k}=${v}`); return true; },
  }) as unknown as Paint;
  return { fake, calls };
}
const view: ViewConv = { scale: 2, toView: (x, y) => [x * 2, (100 - y) * 2], toPdf: (cx, cy) => [cx / 2, 100 - cy / 2] };
const rgb: [number, number, number] = [1, 0, 0];

describe('painting annotations over the page', () => {
  it('draws a stroke through its points as shown, at its width times the zoom', () => {
    const { fake, calls } = recorder();
    paintAnnot(fake, { kind: 'ink', points: [0, 100, 10, 90], rgb, width: 3 }, view, () => null);
    expect(calls).toEqual(['strokeStyle=rgba(255,0,0,1)', 'lineWidth=6', 'lineJoin=round', 'lineCap=round', 'beginPath()', 'moveTo(0,0)', 'lineTo(20,20)', 'stroke()']);
  });

  it('fills a highlight with its opacity and outlines a box', () => {
    const h = recorder();
    paintAnnot(h.fake, { kind: 'highlight', x: 0, y: 90, w: 10, h: 10, rgb: [1, 0.84, 0], opacity: 0.35 }, view, () => null);
    expect(h.calls).toEqual(['fillStyle=rgba(255,214,0,0.35)', 'fillRect(0,0,20,20)']);
    const r = recorder();
    paintAnnot(r.fake, { kind: 'rect', x: 0, y: 90, w: 10, h: 10, rgb, width: 1 }, view, () => null);
    expect(r.calls).toContain('strokeRect(0,0,20,20)');
  });

  it('writes text at its baseline, sized for the zoom', () => {
    const { fake, calls } = recorder();
    paintAnnot(fake, { kind: 'text', x: 5, y: 50, text: 'Hi', size: 12, rgb }, view, () => null);
    expect(calls).toContain('font=24px Helvetica, Arial, sans-serif');
    expect(calls).toContain('fillText(string,10,100)');
  });

  it('shows a faint box for a signature until its picture is ready, then the picture', () => {
    const sig: Annot = { kind: 'image', x: 0, y: 80, w: 10, h: 20, data: new Uint8Array(), key: 'k' };
    const waiting = recorder();
    paintAnnot(waiting.fake, sig, view, () => null);
    expect(waiting.calls).toEqual(['save()', 'fillStyle=rgba(124,108,255,0.10)', 'fillRect(0,0,20,40)', 'restore()']);
    const ready = recorder();
    paintAnnot(ready.fake, sig, view, () => ({}) as CanvasImageSource);
    expect(ready.calls).toEqual(['drawImage(object,0,0,20,40)']);
  });
});

describe('the selection outline', () => {
  it('is dashed, 2 px outside the box, with eight handles', () => {
    const { fake, calls } = recorder();
    paintSelection(fake, { l: 10, t: 10, r: 50, b: 30 });
    expect(calls).toContain('strokeRect(8,8,44,24)');
    expect(calls.filter((c) => c.startsWith('rect('))).toHaveLength(8);
    expect(calls).toContain('rect(26,6,8,8)'); // the top-middle handle
  });
});
