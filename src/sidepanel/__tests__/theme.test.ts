import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const THEME_INIT_SCRIPT = fs.readFileSync(
  path.resolve(__dirname, '../../../public/theme-init.js'),
  'utf8',
);

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

function runThemeInit() {
  // Executes the exact pre-paint MV3 script used by sidepanel.html.
  new Function(THEME_INIT_SCRIPT)();
}

describe('theme-init.js pre-paint theme persistence', () => {
  let memoryStorage: ReturnType<typeof createMemoryStorage>;

  beforeEach(() => {
    memoryStorage = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: memoryStorage,
    });
    document.documentElement.removeAttribute('data-theme');
  });

  it('defaults to light when no preference is stored', () => {
    runThemeInit();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('applies dark and light preferences synchronously before React paint', () => {
    memoryStorage.setItem('gp_theme', 'dark');
    runThemeInit();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    memoryStorage.setItem('gp_theme', 'light');
    runThemeInit();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('resolves system preference via matchMedia', () => {
    memoryStorage.setItem('gp_theme', 'system');
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockImplementation(() => ({ matches: true })),
    });
    runThemeInit();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});
