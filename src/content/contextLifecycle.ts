import type { ExtensionMessage } from '../shared/types';

export type Disposer = () => void;

export interface ContentLifecycle {
  isAlive: () => boolean;
  registerDisposer: (disposer: Disposer) => void;
  safeSendMessage: (payload: ExtensionMessage) => boolean;
  teardown: () => void;
}

/**
 * Checks whether the Chrome extension runtime is still attached and valid.
 * Returns false once the extension is reloaded or uninstalled while a tab stays open.
 */
export function isExtensionContextValid(): boolean {
  try {
    return typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

/**
 * Manages safe messaging and idempotent self-cleanup for orphaned content scripts.
 */
export function createContentLifecycle(options?: {
  onTeardown?: () => void;
  checkValid?: () => boolean;
}): ContentLifecycle {
  const disposers = new Set<Disposer>();
  let tornDown = false;
  const checkValid = options?.checkValid ?? isExtensionContextValid;

  const teardown = (): void => {
    if (tornDown) return;
    tornDown = true;

    const snapshot = Array.from(disposers);
    disposers.clear();
    for (const dispose of snapshot) {
      try {
        dispose();
      } catch {
        // Never throw during orphan cleanup.
      }
    }

    try {
      options?.onTeardown?.();
    } catch {
      // Never throw during orphan cleanup.
    }
  };

  const isAlive = (): boolean => {
    if (tornDown) {
      return false;
    }
    if (!checkValid()) {
      teardown();
      return false;
    }
    return true;
  };

  const registerDisposer = (disposer: Disposer): void => {
    if (tornDown) {
      try {
        disposer();
      } catch {
        // Ignore.
      }
      return;
    }
    disposers.add(disposer);
  };

  const safeSendMessage = (payload: ExtensionMessage): boolean => {
    if (!isAlive()) {
      return false;
    }

    try {
      const maybePromise = chrome.runtime.sendMessage(payload) as Promise<unknown> | undefined;
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {
          if (!checkValid()) {
            teardown();
          }
        });
      }
      return true;
    } catch {
      // Chrome throws synchronously with "Extension context invalidated." when reloaded.
      teardown();
      return false;
    }
  };

  return {
    isAlive,
    registerDisposer,
    safeSendMessage,
    teardown,
  };
}
