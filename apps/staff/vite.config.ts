import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const api = process.env['STAFF_API_URL'] ?? 'http://localhost:3000';

/** The staff app is a separate origin-free SPA: the API is reached through the same-origin /v1 proxy. */
export default defineConfig({
  // KaTeX (the maths preview in Studio authoring) accounts for most of the bundle; it is not split further yet.
  build: { chunkSizeWarningLimit: 700 },
  plugins: [react()],
  server: { port: 5174, strictPort: true, proxy: { '/v1': api } },
  preview: { port: 5174, strictPort: true, proxy: { '/v1': api } },
  test: {
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    include: ['test/**/*.test.{ts,tsx}'],
    css: false,
  },
});
