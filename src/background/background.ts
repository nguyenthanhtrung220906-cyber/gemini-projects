import { formatCheckpointFilename } from '../core/checkpointPrompt';
import {
  syncChatTitleByChatId,
  syncMultipleChatTitles,
  upsertProjectChat,
} from '../db/repository';
import { cleanGeminiChatTitle } from '../shared/chatTitle';
import {
  buildNewChatUrl,
  isGeminiTabUrl,
  normalizeGeminiChatUrl,
  normalizeGeminiRoute,
  parseGeminiUrl,
} from '../shared/geminiUrl';
import type {
  ActiveGeminiChatResponse,
  AdapterHealthReport,
  CapturedChatRecord,
  ExtensionMessage,
  GeminiHealthCheckResponse,
  GeminiTypographyResponse,
  InjectionResult,
  LatestResponseCaptureResult,
  LogLevel,
  PendingCaptureSession,
  PendingCheckpointDraft,
  PromptInsertResponse,
  ReadSidebarTitlesResponse,
  RuntimeStateSnapshot,
  SerializedContextFile,
  StatusLogEntry,
  SyncSidebarTitlesResponse,
} from '../shared/types';
import { CaptureRaceGuard, createPendingSession, evaluateUrlForSession } from './pendingSession';

const MAX_LOGS = 100;
const SIDEBAR_SYNC_THROTTLE_MS = 15_000;
const SESSION_KEY_PENDING = 'gp_pending_session';
const SESSION_KEY_LOGS = 'gp_poc_logs';
const SESSION_KEY_LAST_RESULT = 'gp_last_result';
const SESSION_KEY_CHECKPOINT_DRAFT = 'gp_pending_checkpoint_draft';

const raceGuard = new CaptureRaceGuard();
let lastSidebarSyncAt = 0;

function broadcast(message: ExtensionMessage): void {
  chrome.runtime.sendMessage(message).catch(() => {
    // Side panel may be closed; safely ignore.
  });
}

async function getLogs(): Promise<StatusLogEntry[]> {
  const data = await chrome.storage.session.get(SESSION_KEY_LOGS);
  return (data[SESSION_KEY_LOGS] as StatusLogEntry[] | undefined) ?? [];
}

async function appendLog(level: LogLevel, message: string, detail?: string): Promise<StatusLogEntry> {
  const entry: StatusLogEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: Date.now(),
    level,
    message,
    detail,
  };
  await persistLogEntry(entry);
  return entry;
}

async function persistLogEntry(entry: StatusLogEntry): Promise<void> {
  const logs = await getLogs();
  const next = [...logs, entry].slice(-MAX_LOGS);
  await chrome.storage.session.set({ [SESSION_KEY_LOGS]: next });
  broadcast({ type: 'LOG_EVENT', entry });
}

async function getPendingSession(): Promise<PendingCaptureSession | null> {
  const data = await chrome.storage.session.get(SESSION_KEY_PENDING);
  return (data[SESSION_KEY_PENDING] as PendingCaptureSession | undefined) ?? null;
}

async function setPendingSession(session: PendingCaptureSession | null): Promise<void> {
  if (session) {
    await chrome.storage.session.set({ [SESSION_KEY_PENDING]: session });
  } else {
    await chrome.storage.session.remove(SESSION_KEY_PENDING);
  }
  broadcast({ type: 'SESSION_UPDATED', session });
}

async function getLastResult(): Promise<InjectionResult | null> {
  const data = await chrome.storage.session.get(SESSION_KEY_LAST_RESULT);
  return (data[SESSION_KEY_LAST_RESULT] as InjectionResult | undefined) ?? null;
}

async function setLastResult(result: InjectionResult | null): Promise<void> {
  if (result) {
    await chrome.storage.session.set({ [SESSION_KEY_LAST_RESULT]: result });
    broadcast({ type: 'INJECTION_FINISHED', result });
  } else {
    await chrome.storage.session.remove(SESSION_KEY_LAST_RESULT);
  }
}

async function getPendingCheckpointDraft(): Promise<PendingCheckpointDraft | null> {
  const data = await chrome.storage.session.get(SESSION_KEY_CHECKPOINT_DRAFT);
  return (data[SESSION_KEY_CHECKPOINT_DRAFT] as PendingCheckpointDraft | undefined) ?? null;
}

async function setPendingCheckpointDraft(draft: PendingCheckpointDraft | null): Promise<void> {
  if (draft) {
    await chrome.storage.session.set({ [SESSION_KEY_CHECKPOINT_DRAFT]: draft });
    broadcast({ type: 'CHECKPOINT_DRAFT_READY', draft });
  } else {
    await chrome.storage.session.remove(SESSION_KEY_CHECKPOINT_DRAFT);
    chrome.action?.setBadgeText({ text: '' }).catch(() => {});
  }
}

async function getActiveTab(): Promise<chrome.tabs.Tab | null> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab ?? null;
}

async function ensureGeminiTab(): Promise<{ tab: chrome.tabs.Tab; targetUrl: string; navigated: boolean }> {
  const active = await getActiveTab();
  if (active?.id && active.url && parseGeminiUrl(active.url).isGemini) {
    const targetUrl = buildNewChatUrl(active.url);
    const parsed = parseGeminiUrl(active.url);
    if (parsed.isNewChatPage) {
      return { tab: active, targetUrl, navigated: false };
    }
    const updated = await chrome.tabs.update(active.id, { url: targetUrl, active: true });
    return { tab: updated ?? active, targetUrl, navigated: true };
  }

  const existingTabs = await chrome.tabs.query({ url: 'https://gemini.google.com/*' });
  const existing = existingTabs.find((t) => typeof t.id === 'number');
  if (existing?.id) {
    const targetUrl = buildNewChatUrl(existing.url);
    const parsed = existing.url ? parseGeminiUrl(existing.url) : null;
    if (parsed?.isNewChatPage) {
      await chrome.tabs.update(existing.id, { active: true });
      if (existing.windowId) {
        await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
      }
      return { tab: existing, targetUrl, navigated: false };
    }
    const updated = await chrome.tabs.update(existing.id, { url: targetUrl, active: true });
    if (existing.windowId) {
      await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
    }
    return { tab: updated ?? existing, targetUrl, navigated: true };
  }

  const targetUrl = buildNewChatUrl();
  const created = await chrome.tabs.create({ url: targetUrl, active: true });
  return { tab: created, targetUrl, navigated: true };
}

function waitForTabComplete(tabId: number, timeoutMs = 20000): Promise<void> {
  return new Promise((resolve) => {
    let done = false;

    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve();
    };

    const listener = (updatedTabId: number, info: chrome.tabs.TabChangeInfo) => {
      if (updatedTabId === tabId && info.status === 'complete') {
        finish();
      }
    };

    chrome.tabs.onUpdated.addListener(listener);
    const timer = setTimeout(finish, timeoutMs);

    chrome.tabs
      .get(tabId)
      .then((tab) => {
        if (tab.status === 'complete') {
          finish();
        }
      })
      .catch(finish);
  });
}

async function ensureContentScriptReady(tabId: number): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'PING' } satisfies ExtensionMessage);
    return;
  } catch {
    // Not loaded yet (e.g., tab was open before extension install/reload).
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content.js'],
  });

  await new Promise((r) => setTimeout(r, 150));
}

async function fetchChatTitle(tabId: number, chatId: string): Promise<string> {
  try {
    const resp = (await chrome.tabs.sendMessage(tabId, {
      type: 'GET_CHAT_TITLE',
      chatId,
    } satisfies ExtensionMessage)) as { ok?: boolean; title?: string } | undefined;
    if (resp?.ok && resp.title) {
      return resp.title;
    }
  } catch {
    // Ignore; fall back below.
  }
  return 'Chat mới';
}

async function handlePotentialUrlChange(tabId: number, url: string, source: string): Promise<void> {
  const parsed = parseGeminiUrl(url);
  if (!parsed.isGemini || !parsed.isChatPage || !parsed.chatId) {
    return;
  }

  if (!raceGuard.tryClaim(tabId, parsed.chatId)) {
    return;
  }

  try {
    const session = await getPendingSession();
    const evaluation = evaluateUrlForSession(session, tabId, url);

    if (evaluation.action === 'ignore') {
      return;
    }

    if (evaluation.action === 'expire') {
      await setPendingSession(evaluation.session);
      await appendLog('warn', 'Phiên chờ bắt link /app/<id> đã hết hạn (10 phút).');
      return;
    }

    raceGuard.markCaptured(evaluation.chatId);
    await setPendingSession(evaluation.session);
    await appendLog(
      'success',
      `Đã bắt được Chat mới (${evaluation.chatId}) từ ${source}!`,
      evaluation.url,
    );

    let title = await fetchChatTitle(tabId, evaluation.chatId);
    if (title === 'Chat mới') {
      await new Promise((r) => setTimeout(r, 1500));
      title = await fetchChatTitle(tabId, evaluation.chatId);
    }

    const updatedSession: PendingCaptureSession = {
      ...evaluation.session,
      capturedTitle: title,
    };
    await setPendingSession(updatedSession);

    const { record } = await upsertProjectChat({
      projectId: evaluation.session.pendingProjectId,
      chatId: evaluation.chatId,
      url: evaluation.url,
      title,
    });

    const capturedMsg: CapturedChatRecord = {
      id: record.id,
      projectId: record.projectId,
      chatId: record.chatId,
      url: record.url,
      title: record.title,
      capturedAt: record.createdAt,
    };
    broadcast({ type: 'CHAT_CAPTURED', chat: capturedMsg });
    await appendLog('info', `Đã lưu Chat "${record.title}" vào Project "${evaluation.session.projectName}".`);
  } finally {
    raceGuard.releaseTab(tabId);
  }
}

async function runStartProjectChat(
  projectId: string,
  projectName: string,
  files: SerializedContextFile[],
): Promise<InjectionResult> {
  await setLastResult(null);
  await appendLog(
    'info',
    `Bắt đầu Chat mới trong Project "${projectName}"...`,
    files.length > 0 ? `Tệp: ${files.map((f) => f.name).join(', ')}` : 'Không có file ngữ cảnh.',
  );

  const { tab, targetUrl, navigated } = await ensureGeminiTab();
  if (!tab.id) {
    const failed: InjectionResult = {
      ok: false,
      strategy: 'fallback',
      chipDetected: false,
      attempts: [],
      reason: 'Không thể mở hoặc xác định tab gemini.google.com.',
    };
    await setLastResult(failed);
    await appendLog('error', failed.reason!);
    return failed;
  }

  const tabId = tab.id;
  let session = createPendingSession({ pendingProjectId: projectId, projectName, tabId });
  await setPendingSession(session);

  if (navigated) {
    await appendLog('info', `Đang điều hướng tab #${tabId} tới ${targetUrl}...`);
    await waitForTabComplete(tabId);
  } else {
    await appendLog('info', `Tái sử dụng tab Gemini #${tabId} đang ở trang chat mới.`);
  }

  if (files.length === 0) {
    const emptyOk: InjectionResult = {
      ok: true,
      strategy: 'file-input',
      chipDetected: false,
      attempts: [],
    };
    session = { ...session, status: 'awaiting_first_message' };
    await setPendingSession(session);
    await appendLog(
      'info',
      `Project chưa có Instructions/Sources bật. Đang chờ bạn gửi tin nhắn đầu tiên trên tab #${tabId}.`,
    );
    return emptyOk;
  }

  try {
    await ensureContentScriptReady(tabId);
  } catch (err) {
    const failed: InjectionResult = {
      ok: false,
      strategy: 'fallback',
      chipDetected: false,
      attempts: [],
      reason: `Không thể kết nối content script trên tab #${tabId}: ${err instanceof Error ? err.message : String(err)}`,
    };
    session = { ...session, status: 'awaiting_first_message' };
    await setPendingSession(session);
    await setLastResult(failed);
    await appendLog('error', failed.reason!);
    return failed;
  }

  session = { ...session, status: 'injecting' };
  await setPendingSession(session);

  let result: InjectionResult;
  try {
    result = (await chrome.tabs.sendMessage(tabId, {
      type: 'INJECT_CONTEXT_FILES',
      sessionId: session.sessionId,
      files,
    } satisfies ExtensionMessage)) as InjectionResult;
  } catch (err) {
    result = {
      ok: false,
      strategy: 'fallback',
      chipDetected: false,
      attempts: [],
      reason: `Lỗi giao tiếp với content script: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  await setLastResult(result);

  if (result.ok) {
    await appendLog(
      'success',
      `Bơm ${files.length} file thành công bằng "${result.strategy}".`,
      'Extension KHÔNG tự động gửi — bạn có thể chọn model và nhập prompt đầu tiên.',
    );
  } else {
    await appendLog('warn', `Chưa thể tự động đính kèm file (${result.strategy}).`, result.reason);
  }

  session = { ...session, status: 'awaiting_first_message' };
  await setPendingSession(session);
  await appendLog(
    'info',
    `Đang chờ bạn gửi tin nhắn đầu tiên trên tab #${tabId} để bắt link /app/<id> (hết hạn sau 10 phút).`,
  );

  return result;
}

async function handleInsertCheckpointPrompt(prompt: string): Promise<PromptInsertResponse> {
  const active = await getActiveTab();
  if (!active?.id || !active.url || !parseGeminiUrl(active.url).isGemini) {
    return {
      ok: false,
      reason: 'Tab hiện tại không phải https://gemini.google.com. Hãy mở cuộc chat Gemini rồi thử lại.',
    };
  }

  try {
    await ensureContentScriptReady(active.id);
    const resp = (await chrome.tabs.sendMessage(active.id, {
      type: 'INSERT_CHECKPOINT_PROMPT',
      prompt,
    } satisfies ExtensionMessage)) as PromptInsertResponse;

    if (resp?.ok) {
      await appendLog('success', 'Đã chèn mẫu lệnh tạo Checkpoint vào ô nhập liệu Gemini (KHÔNG tự gửi).');
    } else {
      await appendLog('warn', 'Không thể chèn lệnh tạo Checkpoint.', resp?.reason);
    }
    return resp ?? { ok: false, reason: 'Không nhận được phản hồi từ tab Gemini.' };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

async function handleCaptureLatestResponse(): Promise<LatestResponseCaptureResult> {
  const active = await getActiveTab();
  if (!active?.id || !active.url || !parseGeminiUrl(active.url).isGemini) {
    return {
      ok: false,
      error: 'Tab hiện tại không phải https://gemini.google.com. Hãy mở cuộc chat Gemini rồi thử lại.',
    };
  }

  try {
    await ensureContentScriptReady(active.id);
    const resp = (await chrome.tabs.sendMessage(active.id, {
      type: 'CAPTURE_LATEST_RESPONSE',
    } satisfies ExtensionMessage)) as LatestResponseCaptureResult;

    if (resp?.ok) {
      await appendLog(
        'success',
        `Đã trích xuất phản hồi mới nhất của Gemini (${resp.markdown.length} ký tự Markdown).`,
      );
    } else {
      await appendLog('warn', 'Chưa lấy được phản hồi mới nhất.', resp?.error);
    }
    return resp ?? { ok: false, error: 'Không nhận được phản hồi từ tab Gemini.' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function handleInlineCheckpointCaptured(
  markdown: string,
  senderTabId?: number,
): Promise<void> {
  const draft: PendingCheckpointDraft = {
    id: `draft_${Date.now()}`,
    markdown,
    suggestedFilename: formatCheckpointFilename(),
    source: 'inline',
    createdAt: Date.now(),
  };
  await setPendingCheckpointDraft(draft);
  await appendLog(
    'info',
    `Đã nhận Checkpoint từ nút inline trên Gemini (${markdown.length} ký tự).`,
    draft.suggestedFilename,
  );

  // Set badge hint if Side Panel is currently closed.
  chrome.action?.setBadgeBackgroundColor({ color: '#2563eb' }).catch(() => {});
  chrome.action?.setBadgeText({ text: '1' }).catch(() => {});

  // Best-effort open side panel if supported & allowed by Chrome.
  if (typeof senderTabId === 'number' && chrome.sidePanel?.open) {
    chrome.sidePanel.open({ tabId: senderTabId }).catch(() => {
      // Ignore if Chrome requires direct user gesture on extension action.
    });
  }
}

async function handleGetGeminiTypography(): Promise<GeminiTypographyResponse> {
  const active = await getActiveTab();
  if (!active?.id || !active.url || !parseGeminiUrl(active.url).isGemini) {
    return { ok: false };
  }

  try {
    const resp = (await chrome.tabs.sendMessage(active.id, {
      type: 'GET_GEMINI_TYPOGRAPHY',
    } satisfies ExtensionMessage)) as GeminiTypographyResponse | undefined;
    if (resp?.ok) {
      return resp;
    }
  } catch {
    // Non-fatal; Side Panel will keep fallback font stack.
  }
  return { ok: false };
}

async function handleCheckAdapterHealth(): Promise<GeminiHealthCheckResponse> {
  const active = await getActiveTab();
  if (!active?.id || !active.url || !parseGeminiUrl(active.url).isGemini) {
    return {
      ok: false,
      isGeminiTab: false,
      contentScriptConnected: false,
      error: 'Tab hiện tại không phải https://gemini.google.com. Hãy mở Gemini rồi bấm kiểm tra lại.',
    };
  }

  try {
    await ensureContentScriptReady(active.id);
    const resp = (await chrome.tabs.sendMessage(active.id, {
      type: 'CHECK_ADAPTER_HEALTH',
    } satisfies ExtensionMessage)) as { ok: boolean; report?: AdapterHealthReport; error?: string };

    if (!resp?.ok || !resp.report) {
      return {
        ok: false,
        isGeminiTab: true,
        contentScriptConnected: true,
        error: resp?.error ?? 'Không nhận được báo cáo kiểm tra từ content script.',
      };
    }

    return {
      ok: true,
      isGeminiTab: true,
      contentScriptConnected: true,
      sanitizedPathname: resp.report.sanitizedPathname,
      report: resp.report,
    };
  } catch (err) {
    return {
      ok: false,
      isGeminiTab: true,
      contentScriptConnected: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function handleGetDomDiagnostic(): Promise<{ ok: boolean; snapshot?: unknown; error?: string }> {
  const active = await getActiveTab();
  if (!active?.id || !active.url || !parseGeminiUrl(active.url).isGemini) {
    return {
      ok: false,
      error: 'Tab hiện tại không phải https://gemini.google.com. Vui lòng mở Gemini rồi thử lại.',
    };
  }

  try {
    await ensureContentScriptReady(active.id);
    return (await chrome.tabs.sendMessage(active.id, {
      type: 'GET_DOM_DIAGNOSTIC',
    } satisfies ExtensionMessage)) as { ok: boolean; snapshot?: unknown; error?: string };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function handleGetActiveGeminiChat(): Promise<ActiveGeminiChatResponse> {
  const active = await getActiveTab();
  if (!active?.id || !active.url) {
    return { ok: false, error: 'Không xác định được tab hiện tại.' };
  }

  const parsed = parseGeminiUrl(active.url);
  if (!parsed.isGemini || !parsed.isChatPage || !parsed.chatId) {
    return {
      ok: false,
      error: 'Tab hiện tại chưa phải một đoạn chat Gemini (/app/<id>). Hãy mở chat cần gắn rồi thử lại.',
    };
  }

  const canonicalUrl = normalizeGeminiChatUrl(active.url) ?? active.url;
  let title = 'Chat mới';
  try {
    await ensureContentScriptReady(active.id);
    title = await fetchChatTitle(active.id, parsed.chatId);
  } catch {
    if (active.title) {
      title = cleanGeminiChatTitle(active.title) ?? 'Chat mới';
    }
  }

  return {
    ok: true,
    chatId: parsed.chatId,
    url: canonicalUrl,
    title,
  };
}

async function openOrFocusUrl(url: string): Promise<void> {
  const targetCanonical = normalizeGeminiChatUrl(url) ?? url;
  const allTabs = await chrome.tabs.query({ url: 'https://gemini.google.com/*' });
  const existing = allTabs.find((t) => {
    if (!t.url) return false;
    const tabCanonical = normalizeGeminiChatUrl(t.url) ?? t.url;
    return tabCanonical === targetCanonical;
  });

  if (existing?.id) {
    await chrome.tabs.update(existing.id, { active: true });
    if (existing.windowId) {
      await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
    }
    return;
  }
  await chrome.tabs.create({ url: targetCanonical, active: true });
}

const SIDEPANEL_PATH = 'sidepanel.html';

async function syncSidePanelForTab(tabId: number, url?: string): Promise<void> {
  if (!chrome.sidePanel?.setOptions) return;
  try {
    if (isGeminiTabUrl(url)) {
      await chrome.sidePanel.setOptions({
        tabId,
        path: SIDEPANEL_PATH,
        enabled: true,
      });
    } else {
      await chrome.sidePanel.setOptions({
        tabId,
        enabled: false,
      });
    }
  } catch {
    // Tab may have closed before options applied; safely ignore.
  }
}

async function initializeSidePanelScoping(): Promise<void> {
  try {
    await chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true });
  } catch {
    // Ignore on unsupported Chrome builds.
  }
  try {
    await chrome.sidePanel?.setOptions({ enabled: false });
  } catch {
    // Ignore on unsupported Chrome builds.
  }
  try {
    const tabs = await chrome.tabs.query({});
    await Promise.all(
      tabs
        .filter((t): t is chrome.tabs.Tab & { id: number } => typeof t.id === 'number')
        .map((t) => syncSidePanelForTab(t.id, t.url ?? t.pendingUrl)),
    );
  } catch {
    // Non-fatal.
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void initializeSidePanelScoping();
});
chrome.runtime.onStartup.addListener(() => {
  void initializeSidePanelScoping();
});

interface ActiveTabRouteInfo {
  tabId: number | null;
  route: string | null;
  chatId: string | null;
  isGemini: boolean;
}

function parseTabRouteInfo(tabId: number | null, url?: string): ActiveTabRouteInfo {
  if (!url) {
    return { tabId, route: null, chatId: null, isGemini: false };
  }
  const parsed = parseGeminiUrl(url);
  return {
    tabId,
    route: normalizeGeminiRoute(url),
    chatId: parsed.isGemini && parsed.isChatPage ? parsed.chatId : null,
    isGemini: parsed.isGemini,
  };
}

async function getActiveTabChatInfo(): Promise<ActiveTabRouteInfo> {
  const active = await getActiveTab();
  if (!active) {
    return { tabId: null, route: null, chatId: null, isGemini: false };
  }
  return parseTabRouteInfo(typeof active.id === 'number' ? active.id : null, active.url ?? active.pendingUrl);
}

async function broadcastActiveTabChanged(tabId?: number, url?: string): Promise<void> {
  if (tabId !== undefined && url !== undefined) {
    const info = parseTabRouteInfo(tabId, url);
    broadcast({
      type: 'ACTIVE_TAB_CHANGED',
      tabId: info.tabId,
      route: info.route,
      chatId: info.chatId,
      isGemini: info.isGemini,
    });
    return;
  }
  const info = await getActiveTabChatInfo();
  broadcast({
    type: 'ACTIVE_TAB_CHANGED',
    tabId: info.tabId,
    route: info.route,
    chatId: info.chatId,
    isGemini: info.isGemini,
  });
}

async function broadcastIfTabIsActive(tabId: number, url: string): Promise<void> {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab.active) {
      await broadcastActiveTabChanged(tabId, url);
    }
  } catch {
    // Tab may have closed.
  }
}

/**
 * Primary chat title auto-sync: listens strictly to browser tab title updates
 * (zero DOM touch, zero content-script IPC).
 */
async function handleTabTitleUpdated(url: string, rawTitle: string): Promise<void> {
  const parsed = parseGeminiUrl(url);
  if (!parsed.isGemini || !parsed.isChatPage || !parsed.chatId) {
    return;
  }

  const cleaned = cleanGeminiChatTitle(rawTitle);
  if (!cleaned) {
    return;
  }

  try {
    const updates = await syncChatTitleByChatId(parsed.chatId, cleaned);
    if (updates.length > 0) {
      broadcast({ type: 'CHAT_TITLES_UPDATED', updates });
    }
  } catch {
    // Non-fatal; never disrupt tab updates.
  }
}

/**
 * Secondary passive one-shot sidebar title sync, throttled to once per 15s.
 * Does NOT force-inject content scripts and skips if the user is actively typing.
 */
async function handleSyncSidebarChatTitles(): Promise<SyncSidebarTitlesResponse> {
  const now = Date.now();
  if (now - lastSidebarSyncAt < SIDEBAR_SYNC_THROTTLE_MS) {
    return { ok: true, throttled: true, updatedCount: 0 };
  }

  const active = await getActiveTab();
  if (!active?.id || !active.url || !parseGeminiUrl(active.url).isGemini) {
    return { ok: true, updatedCount: 0 };
  }

  lastSidebarSyncAt = now;

  try {
    const resp = (await chrome.tabs.sendMessage(active.id, {
      type: 'READ_SIDEBAR_CHAT_TITLES',
    } satisfies ExtensionMessage)) as ReadSidebarTitlesResponse | undefined;

    if (!resp?.ok || resp.skippedTyping || resp.entries.length === 0) {
      return { ok: true, updatedCount: 0, linkCount: resp?.ok ? resp.linkCount : 0 };
    }

    const updates = await syncMultipleChatTitles(resp.entries);
    if (updates.length > 0) {
      broadcast({ type: 'CHAT_TITLES_UPDATED', updates });
    }
    return { ok: true, updatedCount: updates.length, linkCount: resp.linkCount };
  } catch {
    return { ok: false, updatedCount: 0 };
  }
}

// Configure tab-scoped Side Panel immediately for newly created tabs.
chrome.tabs.onCreated.addListener((tab) => {
  if (typeof tab.id === 'number') {
    void syncSidePanelForTab(tab.id, tab.url ?? tab.pendingUrl);
  }
});

// Track active tab switches for Gemini-only sidePanel scoping & active-chat sync (zero polling).
chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs
    .get(tabId)
    .then(async (tab) => {
      const url = tab.url ?? tab.pendingUrl;
      await syncSidePanelForTab(tabId, url);
      await broadcastActiveTabChanged(tabId, url ?? '');
    })
    .catch(() => {
      void broadcastActiveTabChanged();
    });
});

// Capture listener 1: chrome.tabs.onUpdated (tab-scoped sidePanel + URL capture + zero-DOM tab title sync)
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const url = changeInfo.url ?? tab.url ?? tab.pendingUrl;
  if (changeInfo.url || changeInfo.status === 'loading' || changeInfo.status === 'complete') {
    void syncSidePanelForTab(tabId, url);
  }
  if (changeInfo.url && url) {
    void (async () => {
      await handlePotentialUrlChange(tabId, url, 'tabs.onUpdated');
      if (tab.active) {
        await broadcastActiveTabChanged(tabId, url);
      }
    })();
  }
  if (changeInfo.title && url) {
    void handleTabTitleUpdated(url, changeInfo.title);
  }
});

// Capture listener 2: chrome.webNavigation.onHistoryStateUpdated
chrome.webNavigation.onHistoryStateUpdated.addListener(
  (details) => {
    if (details.frameId === 0 && details.url) {
      void (async () => {
        await handlePotentialUrlChange(details.tabId, details.url, 'webNavigation');
        await broadcastIfTabIsActive(details.tabId, details.url);
      })();
    }
  },
  { url: [{ hostEquals: 'gemini.google.com' }] },
);

// Runtime message router.
chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
  if (message.type === 'LOG_EVENT') {
    void persistLogEntry(message.entry);
    return false;
  }

  if (message.type === 'URL_CHANGED') {
    if (sender.tab?.id) {
      const tabId = sender.tab.id;
      const isActive = Boolean(sender.tab.active);
      void (async () => {
        await handlePotentialUrlChange(tabId, message.url, 'content-watcher');
        if (isActive) {
          await broadcastActiveTabChanged(tabId, message.url);
        }
      })();
    }
    return false;
  }

  if (message.type === 'INLINE_CHECKPOINT_CAPTURED') {
    void handleInlineCheckpointCaptured(message.markdown, sender.tab?.id);
    return false;
  }

  if (message.type === 'CLEAR_CHECKPOINT_DRAFT') {
    void setPendingCheckpointDraft(null).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === 'GET_RUNTIME_STATE') {
    Promise.all([
      getLogs(),
      getPendingSession(),
      getLastResult(),
      getPendingCheckpointDraft(),
      getActiveTabChatInfo(),
    ])
      .then(([logs, pendingSession, lastResult, pendingCheckpointDraft, activeInfo]) => {
        const snapshot: RuntimeStateSnapshot = {
          logs,
          pendingSession,
          lastResult,
          pendingCheckpointDraft,
          activeTabId: activeInfo.tabId,
          activeTabRoute: activeInfo.route,
          activeTabChatId: activeInfo.chatId,
          activeTabIsGemini: activeInfo.isGemini,
        };
        sendResponse(snapshot);
      })
      .catch((err) => {
        sendResponse({ error: err instanceof Error ? err.message : String(err) });
      });
    return true;
  }

  if (message.type === 'CLEAR_LOGS') {
    chrome.storage.session
      .set({ [SESSION_KEY_LOGS]: [] })
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === 'START_PROJECT_CHAT') {
    runStartProjectChat(message.projectId, message.projectName, message.files)
      .then((result) => sendResponse(result))
      .catch((err) =>
        sendResponse({
          ok: false,
          strategy: 'fallback',
          chipDetected: false,
          attempts: [],
          reason: err instanceof Error ? err.message : String(err),
        } satisfies InjectionResult),
      );
    return true;
  }

  if (message.type === 'INSERT_CHECKPOINT_PROMPT') {
    handleInsertCheckpointPrompt(message.prompt)
      .then((resp) => sendResponse(resp))
      .catch((err) => sendResponse({ ok: false, reason: err instanceof Error ? err.message : String(err) }));
    return true;
  }

  if (message.type === 'CAPTURE_LATEST_RESPONSE') {
    handleCaptureLatestResponse()
      .then((resp) => sendResponse(resp))
      .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    return true;
  }

  if (message.type === 'GET_DOM_DIAGNOSTIC') {
    handleGetDomDiagnostic()
      .then((resp) => sendResponse(resp))
      .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    return true;
  }

  if (message.type === 'CHECK_ADAPTER_HEALTH') {
    handleCheckAdapterHealth()
      .then((resp) => sendResponse(resp))
      .catch((err) =>
        sendResponse({
          ok: false,
          isGeminiTab: false,
          contentScriptConnected: false,
          error: err instanceof Error ? err.message : String(err),
        } satisfies GeminiHealthCheckResponse),
      );
    return true;
  }

  if (message.type === 'GET_GEMINI_TYPOGRAPHY') {
    handleGetGeminiTypography()
      .then((resp) => sendResponse(resp))
      .catch(() => sendResponse({ ok: false } satisfies GeminiTypographyResponse));
    return true;
  }

  if (message.type === 'SYNC_SIDEBAR_CHAT_TITLES') {
    handleSyncSidebarChatTitles()
      .then((resp) => sendResponse(resp))
      .catch(() => sendResponse({ ok: false, updatedCount: 0 } satisfies SyncSidebarTitlesResponse));
    return true;
  }

  if (message.type === 'GET_ACTIVE_GEMINI_CHAT') {
    handleGetActiveGeminiChat()
      .then((resp) => sendResponse(resp))
      .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    return true;
  }

  if (message.type === 'OPEN_OR_FOCUS_URL') {
    openOrFocusUrl(message.url)
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  return false;
});
