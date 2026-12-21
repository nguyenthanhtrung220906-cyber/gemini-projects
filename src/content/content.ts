import {
  captureLatestGeminiResponse,
  checkSelectorHealth,
  collectDomDiagnostic,
  extractChatTitle,
  getGeminiTypography,
  injectFilesIntoGemini,
  insertPromptIntoComposer,
  mountInlineCheckpointButtons,
  readSidebarChatTitles,
  waitForComposer,
} from '../adapters/geminiAdapter';
import type { ExtensionMessage, SerializedContextFile } from '../shared/types';
import { createContentLifecycle, type ContentLifecycle } from './contextLifecycle';

declare global {
  interface Window {
    __GEMINI_PROJECTS_CONTENT_LOADED__?: boolean;
  }
}

function decodeSerializedFile(item: SerializedContextFile): File {
  if (item.encoding === 'base64') {
    const binary = atob(item.content);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new File([bytes], item.name, { type: item.mimeType || 'application/octet-stream' });
  }
  return new File([item.content], item.name, { type: item.mimeType || 'text/markdown;charset=utf-8' });
}

function setupUrlWatcher(lifecycle: ContentLifecycle): () => void {
  let lastUrl = window.location.href;

  const notifyIfChanged = () => {
    if (!lifecycle.isAlive()) return;
    const current = window.location.href;
    if (current !== lastUrl) {
      lastUrl = current;
      lifecycle.safeSendMessage({ type: 'URL_CHANGED', url: current });
    }
  };

  window.addEventListener('popstate', notifyIfChanged, { passive: true });
  window.addEventListener('hashchange', notifyIfChanged, { passive: true });

  // Event-driven SPA navigation listener (zero polling).
  const nav = (window as unknown as { navigation?: EventTarget }).navigation;
  nav?.addEventListener('navigatesuccess', notifyIfChanged);

  return () => {
    window.removeEventListener('popstate', notifyIfChanged);
    window.removeEventListener('hashchange', notifyIfChanged);
    nav?.removeEventListener('navigatesuccess', notifyIfChanged);
  };
}

if (!window.__GEMINI_PROJECTS_CONTENT_LOADED__) {
  window.__GEMINI_PROJECTS_CONTENT_LOADED__ = true;

  const lifecycle = createContentLifecycle({
    onTeardown: () => {
      window.__GEMINI_PROJECTS_CONTENT_LOADED__ = false;
    },
  });

  const emitLog = (level: 'info' | 'success' | 'warn' | 'error', message: string, detail?: string): void => {
    if (!lifecycle.isAlive()) return;
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: Date.now(),
      level,
      message,
      detail,
    };
    lifecycle.safeSendMessage({ type: 'LOG_EVENT', entry });
  };

  const disposeUrlWatcher = setupUrlWatcher(lifecycle);
  lifecycle.registerDisposer(disposeUrlWatcher);

  // Mount non-intrusive inline "Lưu làm Checkpoint" buttons on Gemini responses.
  const disposeInlineButtons = mountInlineCheckpointButtons(
    (markdown) => {
      lifecycle.safeSendMessage({
        type: 'INLINE_CHECKPOINT_CAPTURED',
        markdown,
        url: window.location.href,
      });
    },
    document,
    {
      isContextAlive: lifecycle.isAlive,
      onContextInvalidated: lifecycle.teardown,
    },
  );
  lifecycle.registerDisposer(disposeInlineButtons);

  const onMessage = (
    message: ExtensionMessage,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void,
  ) => {
    if (!lifecycle.isAlive()) {
      return false;
    }

    if (message.type === 'PING') {
      sendResponse({ ok: true, url: window.location.href });
      return false;
    }

    if (message.type === 'GET_DOM_DIAGNOSTIC') {
      try {
        const snapshot = collectDomDiagnostic(document);
        sendResponse({ ok: true, snapshot });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return false;
    }

    if (message.type === 'CHECK_ADAPTER_HEALTH') {
      try {
        const report = checkSelectorHealth(document);
        sendResponse({ ok: true, report });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return false;
    }

    if (message.type === 'GET_CHAT_TITLE') {
      const title = extractChatTitle(message.chatId, document);
      sendResponse({ ok: true, title });
      return false;
    }

    if (message.type === 'READ_SIDEBAR_CHAT_TITLES') {
      try {
        const result = readSidebarChatTitles(document);
        sendResponse({ ok: true, ...result });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return false;
    }

    if (message.type === 'GET_GEMINI_TYPOGRAPHY') {
      try {
        const typography = getGeminiTypography(document);
        sendResponse({ ok: true, typography });
      } catch {
        sendResponse({ ok: false });
      }
      return false;
    }

    if (message.type === 'INSERT_CHECKPOINT_PROMPT') {
      (async () => {
        await waitForComposer(3000, document);
        const result = insertPromptIntoComposer(message.prompt, document);
        sendResponse(result);
      })().catch((err) => {
        sendResponse({ ok: false, reason: err instanceof Error ? err.message : String(err) });
      });
      return true;
    }

    if (message.type === 'CAPTURE_LATEST_RESPONSE') {
      try {
        const result = captureLatestGeminiResponse(document);
        sendResponse(result);
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return false;
    }

    if (message.type === 'INJECT_CONTEXT_FILES') {
      (async () => {
        emitLog('info', 'Đang chờ ô nhập liệu (composer) của Gemini sẵn sàng...');
        const composer = await waitForComposer(15000, document);
        if (!composer) {
          emitLog('error', 'Hết thời gian chờ (15s) nhưng chưa thấy ô nhập liệu của Gemini.');
          sendResponse({
            ok: false,
            strategy: 'fallback',
            chipDetected: false,
            attempts: [],
            reason: 'Không tìm thấy ô nhập liệu (composer) trên trang Gemini trong 15 giây.',
          });
          return;
        }

        emitLog('info', `Đã phát hiện composer: <${composer.tagName.toLowerCase()}>.`);
        const files = message.files.map(decodeSerializedFile);
        const result = await injectFilesIntoGemini(files, {
          chipWaitMs: 2500,
          pollIntervalMs: 150,
          root: document,
          onStep: emitLog,
        });
        sendResponse(result);
      })().catch((err) => {
        sendResponse({
          ok: false,
          strategy: 'fallback',
          chipDetected: false,
          attempts: [],
          reason: err instanceof Error ? err.message : String(err),
        });
      });
      return true;
    }

    return false;
  };

  try {
    chrome.runtime.onMessage.addListener(onMessage);
    lifecycle.registerDisposer(() => {
      try {
        chrome.runtime.onMessage.removeListener(onMessage);
      } catch {
        // Ignore if runtime is already invalidated.
      }
    });
  } catch {
    lifecycle.teardown();
  }
}
