import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts'], // barrel of re-exports, no logic to cover
      // Every branch in this package is a money decision. See docs/TESTING.md.
      thresholds: { branches: 100, functions: 100, lines: 100, statements: 100 },
    },
  },
});
