import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const API_PORT = 3101;
const APP_PORT = 5175;
/** The production build with its service worker, for the offline reload tests. */
const BUILD_PORT = 4176;

/**
 * Learner end-to-end tests run against the real API (in-memory store, the golden Quadratic Equations unit released
 * through the seeder) and the real learner app. The API must be built first (`pnpm --filter @chordially/api build`).
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://localhost:${APP_PORT}`,
    trace: 'retain-on-failure',
    ...(process.env['PW_CHANNEL'] ? { channel: process.env['PW_CHANNEL'] } : {}),
  },
  webServer: [
    {
      command: 'node dist/main.js',
      cwd: `${root}apps/api`,
      url: `http://localhost:${API_PORT}/v1/health`,
      reuseExistingServer: !process.env['CI'],
      env: {
        NODE_ENV: 'development',
        STORE: 'memory',
        PORT: String(API_PORT),
        TOKEN_SECRET: 'e2e-token-secret-at-least-32-characters-long',
        PROFILE_RATE_LIMIT_PER_MINUTE: '1000',
        RATE_LIMIT_PER_MINUTE: '5000',
        CORS_ORIGINS: `http://localhost:${APP_PORT}`,
        CONTENT_SEED_DIR: `${root}content/mathematics/quadratic-equations`,
      },
    },
    {
      command: `pnpm exec vite --port ${APP_PORT} --strictPort`,
      url: `http://localhost:${APP_PORT}`,
      reuseExistingServer: !process.env['CI'],
      env: { WEB_API_URL: `http://localhost:${API_PORT}` },
    },
    {
      command: `pnpm exec vite build --outDir dist/e2e --emptyOutDir && pnpm exec vite preview --outDir dist/e2e --port ${BUILD_PORT} --strictPort`,
      url: `http://localhost:${BUILD_PORT}`,
      reuseExistingServer: !process.env['CI'],
      timeout: 180_000,
      env: { WEB_API_URL: `http://localhost:${API_PORT}` },
    },
  ],
});
