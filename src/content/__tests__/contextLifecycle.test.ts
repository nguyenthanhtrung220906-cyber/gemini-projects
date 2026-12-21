import { afterEach, describe, expect, it, vi } from 'vitest';
import { createContentLifecycle, isExtensionContextValid } from '../contextLifecycle';

describe('content context lifecycle', () => {
  const originalChrome = (globalThis as { chrome?: unknown }).chrome;

  afterEach(() => {
    (globalThis as { chrome?: unknown }).chrome = originalChrome;
    vi.restoreAllMocks();
  });

  it('returns false and never throws when chrome.runtime.id is missing', () => {
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        id: undefined,
        sendMessage: vi.fn(),
      },
    };

    expect(isExtensionContextValid()).toBe(false);
    const onTeardown = vi.fn();
    const disposer = vi.fn();
    const lifecycle = createContentLifecycle({ onTeardown });
    lifecycle.registerDisposer(disposer);

    expect(lifecycle.safeSendMessage({ type: 'URL_CHANGED', url: 'https://gemini.google.com/app/abc' })).toBe(false);
    expect(lifecycle.isAlive()).toBe(false);
    expect(disposer).toHaveBeenCalledTimes(1);
    expect(onTeardown).toHaveBeenCalledTimes(1);
  });

  it('catches synchronous Extension context invalidated error and tears down idempotently', () => {
    const sendMessage = vi.fn(() => {
      throw new Error('Extension context invalidated.');
    });
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        id: 'test-ext-id',
        sendMessage,
      },
    };

    const disposerA = vi.fn();
    const disposerB = vi.fn(() => {
      throw new Error('cleanup failure should be swallowed');
    });
    const onTeardown = vi.fn();

    const lifecycle = createContentLifecycle({ onTeardown });
    lifecycle.registerDisposer(disposerA);
    lifecycle.registerDisposer(disposerB);

    expect(lifecycle.isAlive()).toBe(true);
    expect(() =>
      lifecycle.safeSendMessage({ type: 'URL_CHANGED', url: 'https://gemini.google.com/app/xyz' }),
    ).not.toThrow();

    expect(disposerA).toHaveBeenCalledTimes(1);
    expect(disposerB).toHaveBeenCalledTimes(1);
    expect(onTeardown).toHaveBeenCalledTimes(1);
    expect(lifecycle.isAlive()).toBe(false);

    // Subsequent calls are no-ops and do not invoke sendMessage or disposers again.
    expect(lifecycle.safeSendMessage({ type: 'URL_CHANGED', url: 'https://gemini.google.com/app/zzz' })).toBe(false);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(disposerA).toHaveBeenCalledTimes(1);

    // Registering a disposer after teardown executes it immediately.
    const lateDisposer = vi.fn();
    lifecycle.registerDisposer(lateDisposer);
    expect(lateDisposer).toHaveBeenCalledTimes(1);
  });

  it('handles rejected sendMessage promise without unhandled rejection and tears down if invalidated', async () => {
    let valid = true;
    const runtime: { id?: string; sendMessage: ReturnType<typeof vi.fn> } = {
      id: 'test-ext-id',
      sendMessage: vi.fn(() => {
        valid = false;
        runtime.id = undefined;
        return Promise.reject(new Error('Extension context invalidated.'));
      }),
    };
    (globalThis as { chrome?: unknown }).chrome = { runtime };

    const disposer = vi.fn();
    const lifecycle = createContentLifecycle({
      checkValid: () => valid,
    });
    lifecycle.registerDisposer(disposer);

    expect(lifecycle.safeSendMessage({ type: 'URL_CHANGED', url: 'https://gemini.google.com/app/1' })).toBe(true);
    await Promise.resolve();
    await Promise.resolve();

    expect(disposer).toHaveBeenCalledTimes(1);
    expect(lifecycle.isAlive()).toBe(false);
  });
});
