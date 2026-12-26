import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Vitest empties style sheets. The report takes them as text, so its tests need the real ones.
    css: { include: [/\.css\?raw$/] },
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
  },
});
