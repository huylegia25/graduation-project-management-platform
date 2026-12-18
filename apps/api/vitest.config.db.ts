import { defineConfig } from 'vitest/config';

// Database integration tests. They run only against the disposable PostgreSQL
// cluster started by test/db/global-setup.ts and are never part of `npm test`,
// `npm run test:e2e`, or the Vercel build.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/db/**/*.db-spec.ts'],
    globalSetup: ['./test/db/global-setup.ts'],
    setupFiles: ['./test/db/sanitize-env.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
