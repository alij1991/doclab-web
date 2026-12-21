import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The PDF worker's fonts come from public/fonts on disk (src/test/fonts.ts).
    setupFiles: ['./src/test/fonts.ts'],
  },
});
