import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // Ensure unit tests exercise the exact browser build bundled into the extension.
      mammoth: path.resolve(__dirname, 'node_modules/mammoth/mammoth.browser.js'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
});
