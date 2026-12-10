import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const API_PORT = 3100;
const APP_PORT = 5174;

/**
 * Staff end-to-end tests run against the real API (in-memory store, bootstrap administrator, the golden unit seeded)
 * and the real staff app. Browser projects and CI wiring are shared with the L0 harness; this file only declares
 * what the staff app needs. The API must be built first (`pnpm --filter @chordially/api build`).
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? [['github'], ['list']] : 'list',
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: `http://localhost:${APP_PORT}`,
    trace: 'retain-on-failure',
  },
  // Chromium and WebKit. Locally the system Chrome can stand in for Chromium: PW_CHANNEL=chrome (never for WebKit).
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...(process.env['PW_CHANNEL'] ? { channel: process.env['PW_CHANNEL'] } : {}),
      },
    },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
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
        BOOTSTRAP_ADMIN_EMAIL: 'admin@chordially.test',
        BOOTSTRAP_ADMIN_PASSWORD: 'correct-horse-battery',
        PROFILE_RATE_LIMIT_PER_MINUTE: '1000',
        RATE_LIMIT_PER_MINUTE: '5000',
        CONTENT_SEED_DIR: `${root}content/mathematics/quadratic-equations`,
      },
    },
    {
      command: `pnpm exec vite --port ${APP_PORT}`,
      url: `http://localhost:${APP_PORT}`,
      reuseExistingServer: !process.env['CI'],
      env: { STAFF_API_URL: `http://localhost:${API_PORT}` },
    },
  ],
});
