import { defineConfig } from 'vitest/config';

// browser/ holds the Playwright run of the same vectors (`pnpm test:browser`); Vitest runs only test/.
export default defineConfig({ test: { include: ['test/**/*.test.ts'] } });
