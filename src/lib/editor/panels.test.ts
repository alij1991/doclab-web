// The rules inside the editor's tool panels that don't need a page: the
// panels export them, and nothing in these modules runs until the editor
// sets a panel up, so they load here without a browser.
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../i18n/es/editor.json';
import { useWords } from '../../i18n/text';
import type { FormField, FormInfo } from '../pdfForms';
import type { HiddenData } from '../pdfOps';
import { ocrProblem, shortError, toAB } from './context';
import { keptBox, marginText, trimFromBox } from './cropPanel';
import { imagesDoneText } from './exportPanels';
import { fieldFont, formPagesOf, labelOf, sameValue } from './formPanel';
import { hiddenNotes, hiddenRows, propertyLines, someOf, whenText } from './hiddenPanel';
import { marksText } from '../redactText';
import { opaqueBounds, typedBox, widthShare } from './signPanel';
import { batesPreview } from './stampPanel';
import { wheelZoomFactor } from './zoomGestures';

describe('messages', () => {
  it('keep an error short enough for the status line', () => {
    expect(shortError(new Error('Short.'))).toBe('Short.');
    const long = shortError(new Error('x'.repeat(300)));
    expect(long).toHaveLength(160);
    expect(long.endsWith('…')).toBe(true);
    expect(shortError('plain')).toBe('plain');
  });
  it('say when the text reader could not be downloaded, and pass other failures on', () => {
    expect(ocrProblem(new TypeError('Failed to fetch'))).toMatch(/^The text reader couldn't be downloaded/);
    expect(ocrProblem(new Error('NetworkError when attempting to fetch resource.'))).toMatch(/works offline\.$/);
    expect(ocrProblem(new Error('The page is damaged'))).toBe('The page is damaged');
  });
  it('copy bytes into a buffer of their own', () => {
    const big = new Uint8Array([9, 1, 2, 3, 9]);
    const ab = toAB(big.subarray(1, 4));
    expect([...new Uint8Array(ab)]).toEqual([1, 2, 3]);
    expect(ab).not.toBe(big.buffer);
  });
});

describe('Crop', () => {
  const view = { cssWidth: 600, cssHeight: 800, scale: 2 };
  it('turns a box dragged on the page into margins in points, whichever way it was dragged', () => {
    expect(trimFromBox(100, 50, 500, 750, view)).toEqual({ left: 50, top: 25, right: 50, bottom: 25 });
    expect(trimFromBox(500, 750, 100, 50, view)).toEqual({ left: 50, top: 25, right: 50, bottom: 25 });
  });
  it('shows the part kept where the margins leave it, never smaller than nothing', () => {
    expect(keptBox({ left: 50, top: 25, right: 50, bottom: 25 }, view)).toEqual({ left: 100, top: 50, width: 400, height: 700 });
    expect(keptBox({ left: 200, top: 0, right: 200, bottom: 0 }, view).width).toBe(0);
  });
  it('writes margins to 0.1 mm or 0.01 inch', () => {
    expect(marginText(72, 'in')).toBe('1');
    expect(marginText(10, 'in')).toBe('0.14');
    expect(marginText(72 / 25.4 * 12.34, 'mm')).toBe('12.3');
  });
});

describe('Fill form', () => {
  it('compares answers, choices in any order', () => {
    expect(sameValue(['b', 'a'], ['a', 'b'])).toBe(true);
    expect(sameValue('x', 'x')).toBe(true);
    expect(sameValue(true, false)).toBe(false);
    expect(sameValue('', [])).toBe(false);
  });
  it('sizes text as the form asks, within the box, never below 7 px or above 40', () => {
    expect(fieldFont({ fontSize: 12 }, 40, 2)).toBe(24); // asked for, fits
    expect(fieldFont({ fontSize: 30 }, 20, 2)).toBe(17); // kept within the box
    expect(fieldFont({ fontSize: 0 }, 20, 1)).toBe(12); // fit the box
    expect(fieldFont({ multiline: true }, 200, 1)).toBe(10);
    expect(fieldFont({ fontSize: 12 }, 5, 0.2)).toBe(7);
    expect(fieldFont({ fontSize: 100 }, 400, 4)).toBe(40);
  });
  it('calls a field by its label, and says so when it has none', () => {
    expect(labelOf({ label: 'Full name' })).toBe('Full name');
    expect(labelOf({ label: '' })).toBe('Field without a name');
    expect(labelOf(undefined)).toBe('Field without a name');
  });
  it('lists the pages that have fields', () => {
    const field = (pages: number[]): FormField => ({
      id: '1', name: 'a', label: 'a', kind: 'text', value: '', readOnly: false, required: false, calculated: false,
      widgets: pages.map((page) => ({ page, rect: [0, 0, 10, 10] })),
    });
    const info: FormInfo = { fields: [field([0, 2]), field([2])], xfa: 'none', calculations: false, skipped: 0 };
    expect([...formPagesOf(info)].sort()).toEqual([0, 2]);
    expect(formPagesOf(undefined).size).toBe(0);
  });
});

describe('Sign', () => {
  it('finds the drawn part of a signature, ignoring faint pixels', () => {
    const w = 4, h = 3;
    const px = new Uint8ClampedArray(w * h * 4);
    const ink = (x: number, y: number, a: number) => { px[(y * w + x) * 4 + 3] = a; };
    expect(opaqueBounds(px, w, h)).toBeNull();
    ink(1, 1, 255);
    ink(2, 2, 200);
    ink(3, 0, 5); // too faint to count
    expect(opaqueBounds(px, w, h)).toEqual({ x0: 1, y0: 1, x1: 2, y1: 2 });
  });
  it('makes the picture of a typed name wide enough for all of it', () => {
    // A long name, which used to be cut off at 520 pixels.
    expect(typedBox({ width: 1100, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 1090 })).toEqual({ x: 12, width: 1124 });
    // Script letters that start before and end after the text's own width.
    expect(typedBox({ width: 100, actualBoundingBoxLeft: 6, actualBoundingBoxRight: 109.5 })).toEqual({ x: 18, width: 140 });
  });
  it('gives a long name more of the page, up to half its width', () => {
    expect(widthShare(2)).toBe(0.3);
    expect(widthShare(7)).toBe(0.3);
    expect(widthShare(10)).toBeCloseTo(0.4);
    expect(widthShare(30)).toBe(0.5);
  });
});

describe('Page numbers, header and footer', () => {
  const bates = { prefix: 'ABC', start: 7, digits: 4, suffix: '', spot: 'bottom-right' as const };
  it('previews the first and last Bates numbers', () => {
    expect(batesPreview(bates, 3)).toBe('First page ABC0007, last page ABC0009.');
    expect(batesPreview(bates, 1)).toBe('This page gets ABC0007.');
    expect(batesPreview(bates, 0)).toBe('This page gets ABC0007.');
  });

});

describe('Redact and To images', () => {
  it('count the marks', () => {
    expect(marksText(0, 0)).toBe('Nothing marked yet.');
    expect(marksText(1, 1)).toBe('1 mark on 1 page.');
    expect(marksText(5, 2)).toBe('5 marks on 2 pages.');
  });
  it('say how many images were saved, and which were made smaller', () => {
    expect(imagesDoneText(1, 0, 200, 'saved as “a.png”')).toBe('Exported 1 image — saved as “a.png”.');
    expect(imagesDoneText(3, 1, 600, 'x')).toMatch(/^Exported 3 images — x\. 1 of the pages was too large for 600 dpi, so it was made at a lower resolution/);
    expect(imagesDoneText(2, 2, 600, 'x')).toMatch(/The pages were too large for 600 dpi, so they were made/);
  });
});

describe('Hidden data', () => {
  afterEach(() => useWords(null));
  const nothing = { count: 0, names: [] };
  const clean: HiddenData = {
    properties: false, title: '', author: '', subject: '', keywords: '', programs: [], created: '', changed: '', others: [], history: 0,
    pictures: nothing, comments: nothing, paths: nothing, appData: nothing, signatures: nothing, files: nothing, scripts: nothing,
    places: [], cameras: [], serials: [], taken: [], thumbnails: 0, layersOff: [], cropped: 0, versions: 0, oldPages: 0, oldNotes: 0, unshown: 0,
  };
  const spanish = () => useWords({ tag: 'es', sections: { hidden: es.hidden } }); // its dates don't depend on this computer

  it('names a few of many, and says how many more there are', () => {
    expect(someOf([])).toBe('');
    expect(someOf(['Ana', 'Bob'])).toBe('Ana and Bob');
    expect(someOf(['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toBe('a, b, c, d, e and 2 more');
    expect(someOf(['x'.repeat(90)])).toBe(`${'x'.repeat(79)}…`);
  });
  it('tells the time where the file was made, not here', () => {
    spanish();
    expect(whenText('2026-03-03T23:02:12+01:00')).toBe('3 mar 2026, 23:02 (UTC+1)');
    expect(whenText('2026-03-03T23:02:12-03:30')).toBe('3 mar 2026, 23:02 (UTC−3:30)');
    for (const utc of ['Z', '+00:00', '-00:00']) expect(whenText(`2026-03-03T23:02:12${utc}`)).toBe('3 mar 2026, 23:02 (UTC)');
    expect(whenText('2026-03-03T23:02:12')).toBe('3 mar 2026, 23:02'); // whose clock it was isn't known
    expect(whenText('2026-03-03T23:02:12+01:00', false)).toBe('3 mar 2026');
    expect(whenText('2026-03-03')).toBe('3 mar 2026');
    expect(whenText('')).toBe('');
  });
  it('lists the properties the file has, its own names for the rest', () => {
    expect(propertyLines(clean)).toEqual([]);
    expect(propertyLines({ ...clean, properties: true, author: 'Ana', programs: ['Word', 'Quartz'], history: 1, others: [{ name: 'Company', value: 'Ana & Sons' }] })).toEqual([
      { label: 'Author', value: 'Ana' }, { label: 'Made with', value: 'Word and Quartz' }, { label: 'Editing history', value: '1 step' }, { label: 'Company', value: 'Ana & Sons' },
    ]);
    const many = propertyLines({ ...clean, others: Array.from({ length: 10 }, (_, i) => ({ name: `P${i}`, value: 'v' })) });
    expect(many).toHaveLength(9);
    expect(many.at(-1)).toEqual({ label: '', value: '2 more' });
  });
  it('gives each kind a box: ticked, but for what a file may need', () => {
    expect(hiddenRows(clean)).toEqual([]);
    const found = (count: number, ...names: string[]) => ({ count, names });
    const rows = hiddenRows({
      ...clean, pictures: found(2, 'Ana'), comments: found(1, 'Bob'), paths: found(6, '1', '2', '3', '4', '5', '6'), appData: found(3, 'Word'), thumbnails: 2,
      signatures: found(1), files: found(1, 'list.xlsx'), scripts: found(1), places: [[52.37312, -4.89], [1, 2]], cameras: ['Pixel 9'], taken: ['2026-03-03T10:00:00', '2026-03-03T18:00:00'],
    });
    expect(rows.map((row) => [row.title, row.ticked])).toEqual([
      ['Hidden notes in 2 pictures', true], ['Name and date on 1 comment', true], ['6 file paths from a computer', true], ['Data only the app that made the file reads', true],
      ['1 digital signature', true], ['1 attached file', false], ['1 script or automatic action', false],
    ]);
    expect(rows[0]!.lines.map((line) => line.label)).toEqual(['Place', 'Taken', 'Camera', 'Names']);
    expect(rows[0]!.lines[0]!.value).toBe('52.3731, -4.8900 and 1.0000, 2.0000');
    expect(rows[0]!.lines[1]!.value).not.toMatch(/ to /); // one day, not a range
    expect(rows[2]!.lines.map((line) => line.value)).toEqual(['1', '2', '3', '4', '2 more']);
    expect(rows[3]!.lines.at(-1)!.value).toMatch(/^Small pictures of 2 pages/);
    spanish();
    expect(hiddenRows({ ...clean, pictures: found(2), taken: ['2026-03-03', '2026-04-01'] })[0]!.lines).toEqual([{ label: 'Fecha', value: 'del 3 mar 2026 al 1 abr 2026' }]);
  });
  it('says what has no box: what never goes into the copy, layers that are off and cropped pages', () => {
    expect(hiddenNotes(clean)).toEqual([]);
    const notes = hiddenNotes({ ...clean, versions: 2, oldPages: 1, oldNotes: 4, unshown: 3, layersOff: ['Prices', ''], cropped: 1 });
    expect(notes).toHaveLength(6);
    expect(notes[0]).toMatch(/^2 earlier versions .* never has them\.$/);
    expect(notes[1]).toMatch(/^1 page that was taken out .* never has it\.$/);
    expect(notes[2]).toMatch(/^4 form answers or comments that no page shows .* never has them\.$/);
    expect(notes[3]).toMatch(/^3 pictures that no page shows .* never has them\.$/);
    expect(notes[4]).toContain('Prices and …. Only Redact');
    expect(notes[5]).toMatch(/^1 page is cropped/);
  });
});

describe('Zoom', () => {
  it('zooms in as the wheel turns towards the screen, by lines or by pixels', () => {
    expect(wheelZoomFactor(-100, 0)).toBeCloseTo(Math.exp(0.2));
    expect(wheelZoomFactor(3, 1)).toBeCloseTo(Math.exp(-0.15));
    expect(wheelZoomFactor(0, 0)).toBe(1);
  });
});
