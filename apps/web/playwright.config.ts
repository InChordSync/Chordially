import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const API_PORT = 3101;
const APP_PORT = 5175;
/** The production build with its service worker, for the offline reload tests. */
const BUILD_PORT = 4176;
/** Locally the system Chrome can stand in for Playwright's Chromium: PW_CHANNEL=chrome. Never applied to WebKit. */
const chromeChannel = process.env['PW_CHANNEL'] ? { channel: process.env['PW_CHANNEL'] } : {};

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
  },
  /**
   * Desktop Chromium and WebKit (the Safari engine), plus Chromium emulating a mid-range Android phone (viewport, touch,
   * mobile user agent). Emulation is not a physical device: it does not exercise Chrome for Android's own service-worker,
   * install or storage-eviction behaviour, which stay a manual check on real hardware.
   */
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], ...chromeChannel } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    {
      name: 'android-emulated',
      use: { ...devices['Pixel 7'], ...chromeChannel },
      testMatch: /(android|offline-reload)\.spec\.ts$/,
    },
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
