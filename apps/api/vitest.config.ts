import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 20000,
    // The PostgreSQL suites share one database and change its active release, so files run one at a time when it is in use.
    fileParallelism: !process.env['TEST_DATABASE_URL'],
  },
});
