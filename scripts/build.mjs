import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.resolve(rootDir, 'dist');

async function main() {
  console.log('[1/3] Building Side Panel UI...');
  await build({
    root: rootDir,
    base: './',
    plugins: [react()],
    publicDir: path.resolve(rootDir, 'public'),
    build: {
      outDir: distDir,
      emptyOutDir: true,
      target: 'es2022',
      rollupOptions: {
        input: {
          sidepanel: path.resolve(rootDir, 'sidepanel.html'),
        },
      },
    },
    logLevel: 'info',
  });

  console.log('[2/3] Building background service worker...');
  await build({
    root: rootDir,
    configFile: false,
    publicDir: false,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      target: 'es2022',
      lib: {
        entry: path.resolve(rootDir, 'src/background/background.ts'),
        formats: ['es'],
        fileName: () => 'background.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
    logLevel: 'info',
  });

  console.log('[3/3] Building content script (IIFE)...');
  await build({
    root: rootDir,
    configFile: false,
    publicDir: false,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      target: 'es2022',
      lib: {
        entry: path.resolve(rootDir, 'src/content/content.ts'),
        name: 'GeminiProjectsContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
    logLevel: 'info',
  });

  const requiredFiles = [
    'manifest.json',
    'sidepanel.html',
    'background.js',
    'content.js',
    'icons/icon16.png',
    'icons/icon32.png',
    'icons/icon48.png',
    'icons/icon128.png',
  ];

  const missing = requiredFiles.filter((rel) => !fs.existsSync(path.join(distDir, rel)));
  if (missing.length > 0) {
    throw new Error(`Build verification failed. Missing files in dist/: ${missing.join(', ')}`);
  }

  const contentJs = fs.readFileSync(path.join(distDir, 'content.js'), 'utf8');
  if (/^\s*import\s+/m.test(contentJs)) {
    throw new Error('Build verification failed. dist/content.js contains a top-level import statement.');
  }

  console.log('Build complete and verified in dist/.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
