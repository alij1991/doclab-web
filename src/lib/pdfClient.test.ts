import { describe, expect, it } from 'vitest';
import { reporter } from './pdfClient';

describe('progress from the worker', () => {
  it('is passed on until the result is there, and not after it', () => {
    const said: string[] = [];
    const { progress, stop } = reporter((stage: string, done: number, total: number) => { said.push(`${stage} ${done} of ${total}`); });
    progress('images', 1, 3);
    progress('images', 2, 3);
    stop();
    progress('saving', 0, 1); // it was sent before the result, and came in late
    expect(said).toEqual(['images 1 of 3', 'images 2 of 3']);
  });
});
