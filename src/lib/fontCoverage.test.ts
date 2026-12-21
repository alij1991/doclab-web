// fontCoverage.ts must say what the bundled fonts really have.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BIG_BLOCKS, coverage, render } from '../../scripts/font-coverage.mjs';
import { isCjk } from './scriptFonts';

describe('font coverage', () => {
  it('matches the fonts in public/fonts (run scripts/font-coverage.mjs after changing them)', () => {
    const file = readFileSync(join(process.cwd(), 'src', 'lib', 'fontCoverage.ts'), 'utf8').replace(/\r\n/g, '\n');
    expect(file).toBe(render(coverage()));
  }, 30_000);

  it('leaves out of the shared list exactly the blocks checked as Chinese, Japanese or Korean', () => {
    const big = (c: number) => BIG_BLOCKS.some((r: number[]) => c >= r[0]! && c <= r[1]!);
    const differ: string[] = [];
    for (let c = 0; c <= 0x3ffff && differ.length < 5; c++) if (big(c) !== isCjk(c)) differ.push(c.toString(16));
    expect(differ).toEqual([]);
  });
});
