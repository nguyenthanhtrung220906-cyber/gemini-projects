import { describe, expect, it } from 'vitest';
import { isGeminiTabUrl, normalizeGeminiRoute } from '../geminiUrl';
import {
  evaluateSidePanelRouteChange,
  isPendingProjectChatActive,
  type SidePanelRouteEvalInput,
} from '../sidePanelLifecycle';
import type { PendingCaptureSession } from '../types';

function makeSession(overrides: Partial<PendingCaptureSession> = {}): PendingCaptureSession {
  const now = 1_000_000;
  return {
    sessionId: 'sess-1',
    pendingProjectId: 'proj-A',
    projectName: 'Project A',
    tabId: 10,
    createdAt: now,
    expiresAt: now + 600_000,
    status: 'awaiting_first_message',
    ...overrides,
  };
}

function makeEvalInput(overrides: Partial<SidePanelRouteEvalInput> = {}): SidePanelRouteEvalInput {
  return {
    autoHideEnabled: true,
    panelTabId: 10,
    previousRoute: '/app/chat-a1',
    nextTabId: 10,
    nextRoute: '/app/unlinked-99',
    nextChatId: 'unlinked-99',
    isGemini: true,
    linkedProjectId: null,
    activeProjectId: 'proj-A',
    pendingSession: null,
    isStartingNewChat: false,
    now: 1_000_500,
    ...overrides,
  };
}

describe('Gemini URL matching and route normalization', () => {
  it('matches only https://gemini.google.com/* URLs', () => {
    expect(isGeminiTabUrl('https://gemini.google.com/app')).toBe(true);
    expect(isGeminiTabUrl('https://gemini.google.com/u/1/app/abc123?pli=1')).toBe(true);
    expect(isGeminiTabUrl('https://gemini.google.com/gems')).toBe(true);
    expect(isGeminiTabUrl('https://google.com')).toBe(false);
    expect(isGeminiTabUrl('https://github.com/gemini')).toBe(false);
    expect(isGeminiTabUrl('http://gemini.google.com/app')).toBe(false);
    expect(isGeminiTabUrl('chrome://extensions')).toBe(false);
    expect(isGeminiTabUrl('')).toBe(false);
    expect(isGeminiTabUrl(undefined)).toBe(false);
  });

  it('normalizes /app and /app/<id> routes consistently across /u/<index> and query params', () => {
    expect(normalizeGeminiRoute('https://gemini.google.com/app')).toBe('/app');
    expect(normalizeGeminiRoute('https://gemini.google.com/u/0/app?hl=vi')).toBe('/app');
    expect(normalizeGeminiRoute('https://gemini.google.com/app/abc123/')).toBe('/app/abc123');
    expect(normalizeGeminiRoute('https://gemini.google.com/u/2/app/abc123?pli=1#top')).toBe('/app/abc123');
    expect(normalizeGeminiRoute('https://example.com/app/abc123')).toBeNull();
  });
});

describe('Side Panel auto-close & auto-switch lifecycle decision matrix', () => {
  it('closes cleanly when navigating from a project chat to a different unlinked chat', () => {
    const res = evaluateSidePanelRouteChange(
      makeEvalInput({
        previousRoute: '/app/chat-a1',
        nextRoute: '/app/unlinked-99',
        nextChatId: 'unlinked-99',
        linkedProjectId: null,
      }),
    );
    expect(res.action).toBe('close');
    expect(res.nextTrackedRoute).toBe('/app/unlinked-99');
  });

  it('closes cleanly when clicking Gemini native New chat (/app) without a pending project session', () => {
    const res = evaluateSidePanelRouteChange(
      makeEvalInput({
        previousRoute: '/app/chat-a1',
        nextRoute: '/app',
        nextChatId: null,
        linkedProjectId: null,
      }),
    );
    expect(res.action).toBe('close');
    expect(res.nextTrackedRoute).toBe('/app');
  });

  it('EXEMPTION 1: stays open when pendingProjectId / ongoing bundle injection is active for this tab', () => {
    for (const status of ['navigating', 'injecting', 'awaiting_first_message'] as const) {
      const res = evaluateSidePanelRouteChange(
        makeEvalInput({
          previousRoute: '/app/chat-a1',
          nextRoute: '/app',
          nextChatId: null,
          pendingSession: makeSession({ status }),
        }),
      );
      expect(res.action).toBe('noop');
      expect(res.nextTrackedRoute).toBe('/app');
    }

    // Also exempt while local "+ Cuộc trò chuyện mới" IPC is in flight before session broadcast arrives.
    const inflight = evaluateSidePanelRouteChange(
      makeEvalInput({
        previousRoute: '/app/chat-a1',
        nextRoute: '/app',
        nextChatId: null,
        isStartingNewChat: true,
      }),
    );
    expect(inflight.action).toBe('noop');
  });

  it('keeps panel open when pendingSession just captured the new chat (race-safe)', () => {
    const res = evaluateSidePanelRouteChange(
      makeEvalInput({
        previousRoute: '/app',
        nextRoute: '/app/brand-new-id',
        nextChatId: 'brand-new-id',
        linkedProjectId: null,
        activeProjectId: 'proj-A',
        pendingSession: makeSession({
          status: 'captured',
          pendingProjectId: 'proj-A',
          capturedChatId: 'brand-new-id',
        }),
      }),
    );
    expect(res.action).toBe('noop');
  });

  it('EXEMPTION 2: stays open on initial manual reopen on an unlinked chat or /app, then closes on subsequent unlinked navigation', () => {
    const onInitialOpen = evaluateSidePanelRouteChange(
      makeEvalInput({
        previousRoute: null,
        nextRoute: '/app/unlinked-1',
        nextChatId: 'unlinked-1',
        linkedProjectId: null,
      }),
    );
    expect(onInitialOpen.action).toBe('noop');
    expect(onInitialOpen.nextTrackedRoute).toBe('/app/unlinked-1');

    // Duplicate event on the same route stays open.
    const sameRoute = evaluateSidePanelRouteChange(
      makeEvalInput({
        previousRoute: onInitialOpen.nextTrackedRoute,
        nextRoute: '/app/unlinked-1',
        nextChatId: 'unlinked-1',
        linkedProjectId: null,
      }),
    );
    expect(sameRoute.action).toBe('noop');

    // Subsequent navigation away to another unlinked chat triggers close.
    const nextNav = evaluateSidePanelRouteChange(
      makeEvalInput({
        previousRoute: sameRoute.nextTrackedRoute,
        nextRoute: '/app/unlinked-2',
        nextChatId: 'unlinked-2',
        linkedProjectId: null,
      }),
    );
    expect(nextNav.action).toBe('close');
  });

  it('auto-switches active Project when navigating to a chat linked to another Project', () => {
    const res = evaluateSidePanelRouteChange(
      makeEvalInput({
        previousRoute: '/app/chat-a1',
        nextRoute: '/app/chat-b1',
        nextChatId: 'chat-b1',
        linkedProjectId: 'proj-B',
        activeProjectId: 'proj-A',
      }),
    );
    expect(res.action).toBe('switch_project');
    expect(res.targetProjectId).toBe('proj-B');
    expect(res.nextTrackedRoute).toBe('/app/chat-b1');
  });

  it('stays open without switching when navigating to a chat in the currently active Project', () => {
    const res = evaluateSidePanelRouteChange(
      makeEvalInput({
        previousRoute: '/app/chat-a1',
        nextRoute: '/app/chat-a2',
        nextChatId: 'chat-a2',
        linkedProjectId: 'proj-A',
        activeProjectId: 'proj-A',
      }),
    );
    expect(res.action).toBe('noop');
    expect(res.nextTrackedRoute).toBe('/app/chat-a2');
  });

  it('disables auto-close when the user turns off the setting toggle', () => {
    const res = evaluateSidePanelRouteChange(
      makeEvalInput({
        autoHideEnabled: false,
        previousRoute: '/app/chat-a1',
        nextRoute: '/app/unlinked-99',
        nextChatId: 'unlinked-99',
        linkedProjectId: null,
      }),
    );
    expect(res.action).toBe('noop');
    expect(res.nextTrackedRoute).toBe('/app/unlinked-99');
  });

  it('does NOT call close when switching to a non-Gemini tab or another browser tab (tab-scoped isolation)', () => {
    const nonGemini = evaluateSidePanelRouteChange(
      makeEvalInput({
        previousRoute: '/app/chat-a1',
        nextTabId: 22,
        nextRoute: null,
        nextChatId: null,
        isGemini: false,
      }),
    );
    expect(nonGemini.action).toBe('noop');
    expect(nonGemini.nextTrackedRoute).toBe('/app/chat-a1');

    const otherGeminiTab = evaluateSidePanelRouteChange(
      makeEvalInput({
        panelTabId: 10,
        previousRoute: '/app/chat-a1',
        nextTabId: 99,
        nextRoute: '/app/unlinked-on-tab-99',
        nextChatId: 'unlinked-on-tab-99',
        isGemini: true,
      }),
    );
    expect(otherGeminiTab.action).toBe('noop');
    expect(otherGeminiTab.nextTrackedRoute).toBe('/app/chat-a1');
  });

  it('treats expired pending sessions as no longer exempt', () => {
    const expired = makeSession({ expiresAt: 500_000 });
    expect(isPendingProjectChatActive(expired, 10, null, false, 600_000)).toBe(false);
  });
});
