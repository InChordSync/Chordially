import { defineConfig, devices } from '@playwright/test';

/**
 * The shared mastery vectors in real browser engines (SAD R0-D exit gate): Chromium and WebKit, plus each under a
 * Turkish locale, whose collation differs from English. No server is needed: the engine is bundled and run in a page.
 */
const chromeChannel = process.env['PW_CHANNEL'] ? { channel: process.env['PW_CHANNEL'] } : {};
export default defineConfig({
  testDir: './browser',
  reporter: process.env['CI'] ? [['github'], ['list']] : 'list',
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], ...chromeChannel } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    {
      name: 'chromium-tr',
      use: { ...devices['Desktop Chrome'], ...chromeChannel, locale: 'tr-TR' },
    },
    { name: 'webkit-tr', use: { ...devices['Desktop Safari'], locale: 'tr-TR' } },
  ],
});
