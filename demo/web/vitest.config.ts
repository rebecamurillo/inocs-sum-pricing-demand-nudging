import { defineConfig } from 'vitest/config';

const threshold = { lines: 90, functions: 90, branches: 90, statements: 90 };

export default defineConfig({
  // bundle.test.ts reads the Play bundle schema from contracts/, beside web/, and checks the
  // e2e test bundles in e2e/fixtures/ against it.
  server: { fs: { allow: ['.', '../contracts', '../e2e/fixtures'] } },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    setupFiles: ['./vitest.setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/domain/**/*.ts', 'src/application/**/*.ts'],
      exclude: ['**/*.test.ts'],
      thresholds: {
        'src/domain/**': threshold,
        'src/application/**': threshold,
      },
    },
  },
});
