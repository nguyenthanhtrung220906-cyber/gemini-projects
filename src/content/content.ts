import {
  captureLatestGeminiResponse,
  checkSelectorHealth,
  collectDomDiagnostic,
  extractChatTitle,
  getGeminiTypography,
  injectFilesIntoGemini,
  insertPromptIntoComposer,
  mountInlineCheckpointButtons,
  waitForComposer,
} from '../adapters/geminiAdapter';
import type { ExtensionMessage, SerializedContextFile } from '../shared/types';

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

function emitLog(level: 'info' | 'success' | 'warn' | 'error', message: string, detail?: string): void {
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: Date.now(),
    level,
    message,
    detail,
  };
  chrome.runtime.sendMessage({ type: 'LOG_EVENT', entry } satisfies ExtensionMessage).catch(() => {
    // Side panel / service worker may be idle; ignore.
  });
}

function setupUrlWatcher(): void {
  let lastUrl = window.location.href;

  const notifyIfChanged = () => {
    const current = window.location.href;
    if (current !== lastUrl) {
      lastUrl = current;
      chrome.runtime.sendMessage({ type: 'URL_CHANGED', url: current } satisfies ExtensionMessage).catch(() => {
        // Ignore if background worker is restarting.
      });
    }
  };

  window.addEventListener('popstate', notifyIfChanged, { passive: true });
  window.addEventListener('hashchange', notifyIfChanged, { passive: true });

  // Event-driven SPA navigation listener (replaces 1s setInterval polling).
  const nav = (window as unknown as { navigation?: EventTarget }).navigation;
  nav?.addEventListener('navigatesuccess', notifyIfChanged);
}

if (!window.__GEMINI_PROJECTS_CONTENT_LOADED__) {
  window.__GEMINI_PROJECTS_CONTENT_LOADED__ = true;
  setupUrlWatcher();

  // Mount non-intrusive inline "Lưu làm Checkpoint" buttons on Gemini responses.
  mountInlineCheckpointButtons((markdown) => {
    chrome.runtime
      .sendMessage({
        type: 'INLINE_CHECKPOINT_CAPTURED',
        markdown,
        url: window.location.href,
      } satisfies ExtensionMessage)
      .catch(() => {
        // Ignore if background worker is restarting.
      });
  }, document);

  chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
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
  });
}
