// The site's colours, read from src/styles/global.css, checked in both themes
// against WCAG 2.2: text at least 4.5:1 (1.4.3), and what shows where a field
// is, where focus is and what is selected at least 3:1 (1.4.11). The
// accessibility statement relies on these numbers.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../styles/global.css', import.meta.url), 'utf8');

/** The text of the `:root { … }` block that starts after `from` (the blocks hold no nested braces). */
function rootBlock(from: number): string {
  const start = css.indexOf(':root {', from);
  if (start < 0) throw new Error('no :root block');
  return css.slice(start, css.indexOf('}', start));
}
function tokens(block: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of block.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) out.set(m[1]!, m[2]!.trim());
  return out;
}
const dark = tokens(rootBlock(0));
const lightAt = css.indexOf('@media (prefers-color-scheme: light)');
const lightOnly = tokens(rootBlock(lightAt));
const light = new Map([...dark, ...lightOnly]);

type RGBA = [number, number, number, number];
function parse(v: string): RGBA {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v);
  if (hex) {
    const h = hex[1]!.length === 3 ? [...hex[1]!].map((c) => c + c).join('') : hex[1]!;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(v);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  throw new Error(`not a colour: ${v}`);
}
/** A token's colour in a theme, following var() references. */
function colour(theme: Map<string, string>, name: string): RGBA {
  const v = theme.get(name);
  if (v === undefined) throw new Error(`--${name} is not defined`);
  const ref = /^var\(--([\w-]+)\)$/.exec(v);
  return ref ? colour(theme, ref[1]!) : parse(v);
}
/** `top` (possibly see-through) painted over an opaque `base`. */
const over = (top: RGBA, base: RGBA): RGBA => [0, 1, 2].map((i) => top[i]! * top[3] + base[i]! * (1 - top[3])).concat(1) as RGBA;
function luminance([r, g, b]: RGBA): number {
  const f = (c: number) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function ratio(a: RGBA, b: RGBA): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
const WHITE: RGBA = [255, 255, 255, 1];
const SURFACES = ['surface-0', 'surface-1', 'surface-2', 'surface-3', 'surface-4'];
/** The background of a CSS rule, e.g. the tint behind Compare's "added" label. */
function ruleBackground(selector: string): RGBA {
  const at = css.indexOf(selector + ' {');
  const m = /background:\s*(rgba?\([^)]*\)|#[0-9a-f]{3,6})/i.exec(css.slice(at, css.indexOf('}', at)));
  if (at < 0 || !m) throw new Error(`no background for ${selector}`);
  return parse(m[1]!);
}

describe.each([['dark', dark], ['light', light]] as const)('%s theme', (_name, t) => {
  const c = (n: string) => colour(t, n);
  const expectAtLeast = (min: number, fg: RGBA, bg: RGBA, what: string) =>
    expect(Math.round(ratio(fg, bg) * 100) / 100, what).toBeGreaterThanOrEqual(min);

  it('text is at least 4.5:1 on every surface', () => {
    for (const text of ['fg', 'muted', 'text-3']) for (const s of SURFACES) expectAtLeast(4.5, c(text), c(s), `--${text} on --${s}`);
  });

  it('links and messages are at least 4.5:1 on the page, wells and cards', () => {
    for (const text of ['brand', 'ok', 'warn', 'danger']) {
      for (const s of ['surface-0', 'surface-1', 'surface-2']) expectAtLeast(4.5, c(text), c(s), `--${text} on --${s}`);
    }
  });

  it('field edges, focus rings and selection are at least 3:1 on every surface and on a white page', () => {
    for (const edge of ['control-line', 'brand']) {
      for (const s of SURFACES) expectAtLeast(3, c(edge), c(s), `--${edge} on --${s}`);
      expectAtLeast(3, c(edge), WHITE, `--${edge} on a white page`);
    }
  });

  it('white words on the solid buttons are at least 4.5:1', () => {
    expectAtLeast(4.5, WHITE, c('brand-fill'), 'white on --brand-fill');
    expectAtLeast(4.5, WHITE, c('brand-fill-hover'), 'white on --brand-fill-hover');
  });

  it('text on bars, labels and tips is at least 4.5:1', () => {
    const page = c('surface-0');
    expectAtLeast(4.5, c('fg'), over(c('header-bg'), page), '--fg on the site header');
    expectAtLeast(4.5, c('muted'), over(c('bar-bg'), page), '--muted on the editor toolbar');
    expectAtLeast(4.5, c('muted'), over(c('stage-bar-bg'), c('stage-bg')), '--muted on the bar under the page');
    expectAtLeast(4.5, c('fg'), over(c('chip-bg'), WHITE), '--fg on a page-number label over a white page');
    expectAtLeast(4.5, c('fg'), over(c('chip-bg'), c('surface-1')), '--fg on a page-number label over the list');
    expectAtLeast(4.5, c('fg'), over(c('float-bg'), WHITE), '--fg on a tip over a white page');
  });

  it("Compare's added, removed and changed labels are at least 4.5:1 on their tints", () => {
    const labels = [['added-ink', '.cmp-kind.added'], ['removed-ink', '.cmp-kind.removed'], ['changed-ink', '.cmp-kind.replaced']] as const;
    for (const [ink, rule] of labels) {
      for (const s of ['surface-0', 'surface-3']) expectAtLeast(4.5, c(ink), over(ruleBackground(rule), c(s)), `--${ink} on ${rule} over --${s}`);
    }
  });
});

describe('the two themes', () => {
  it('the light theme sets every colour the dark theme sets', () => {
    const shared = new Set(['brand-fill', 'brand-fill-hover']); // the same in both on purpose
    const coloured = [...dark].filter(([n, v]) => !shared.has(n) && /#[0-9a-f]{3,8}\b|rgba?\(/i.test(v)).map(([n]) => n);
    expect(coloured.length).toBeGreaterThan(20);
    expect(coloured.filter((n) => !lightOnly.has(n))).toEqual([]);
  });

  it('every colour the stylesheet uses is defined', () => {
    const used = new Set([...css.matchAll(/var\(--([\w-]+)/g)].map((m) => m[1]!));
    expect([...used].filter((n) => !dark.has(n))).toEqual([]);
  });
});
