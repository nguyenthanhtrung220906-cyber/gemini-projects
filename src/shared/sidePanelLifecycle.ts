import { isSessionExpired } from '../background/pendingSession';
import type { PendingCaptureSession } from './types';

export const STORAGE_AUTO_HIDE_KEY = 'gp_auto_hide_non_project';
export const DEFAULT_AUTO_HIDE_NON_PROJECT = true;

export interface SidePanelRouteEvalInput {
  autoHideEnabled: boolean;
  /** The tabId this tab-scoped Side Panel instance belongs to (null if unknown yet). */
  panelTabId: number | null;
  /** Last observed Gemini route in this Side Panel session (null on initial open/hydration). */
  previousRoute: string | null;
  /** Event tab info */
  nextTabId: number | null;
  nextRoute: string | null;
  nextChatId: string | null;
  isGemini: boolean;
  /** Project ID owning nextChatId in IndexedDB (if linked), otherwise null. */
  linkedProjectId: string | null;
  /** Currently selected Project ID in the Side Panel. */
  activeProjectId: string | null;
  /** Active pending capture session (if any). */
  pendingSession: PendingCaptureSession | null;
  /** True while "+ Cuộc trò chuyện mới" IPC is actively running. */
  isStartingNewChat: boolean;
  now?: number;
}

export interface SidePanelRouteEvalResult {
  action: 'noop' | 'switch_project' | 'close';
  targetProjectId?: string;
  nextTrackedRoute: string | null;
}

/**
 * Returns true when an active "+ Cuộc trò chuyện mới" flow (or its just-captured chat)
 * protects the tab from auto-closing.
 */
export function isPendingProjectChatActive(
  session: PendingCaptureSession | null,
  tabId: number | null,
  chatId: string | null,
  isStartingNewChat: boolean,
  now = Date.now(),
): boolean {
  if (isStartingNewChat) {
    return true;
  }
  if (!session) {
    return false;
  }
  if (tabId !== null && session.tabId !== tabId) {
    return false;
  }

  if (
    session.status === 'navigating' ||
    session.status === 'injecting' ||
    session.status === 'awaiting_first_message'
  ) {
    return !isSessionExpired(session, now);
  }

  if (session.status === 'captured' && chatId && session.capturedChatId === chatId) {
    return true;
  }

  return false;
}

/**
 * Pure decision matrix for context-aware Side Panel lifecycle inside an open Gemini tab:
 * 1. Ignores events from other tabs or non-Gemini tabs (Chrome handles cross-tab visibility via tab-scoped sidePanel).
 * 2. Linked Project chat -> stays open and auto-switches active Project if needed.
 * 3. Initial open/hydration (previousRoute === null) -> Exemption 2: NEVER auto-closes on manual reopen.
 * 4. Same normalized route -> no-op.
 * 5. Active pendingProjectId / ongoing bundle injection -> Exemption 1: NEVER auto-closes.
 * 6. Setting toggle OFF -> stays open.
 * 7. Otherwise (subsequent navigation to a different unlinked Gemini route) -> close cleanly via window.close().
 */
export function evaluateSidePanelRouteChange(
  input: SidePanelRouteEvalInput,
): SidePanelRouteEvalResult {
  const {
    autoHideEnabled,
    panelTabId,
    previousRoute,
    nextTabId,
    nextRoute,
    nextChatId,
    isGemini,
    linkedProjectId,
    activeProjectId,
    pendingSession,
    isStartingNewChat,
    now = Date.now(),
  } = input;

  // Non-Gemini tab: Chrome hides the tab-scoped Side Panel natively; never call window.close().
  if (!isGemini || !nextRoute) {
    return {
      action: 'noop',
      nextTrackedRoute: previousRoute,
    };
  }

  // Tab-scoped isolation: ignore route changes belonging to a different browser tab.
  if (panelTabId !== null && nextTabId !== null && nextTabId !== panelTabId) {
    return {
      action: 'noop',
      nextTrackedRoute: previousRoute,
    };
  }

  // Linked Project chat: keep open and auto-switch to the owning Project if different.
  if (nextChatId && linkedProjectId) {
    if (linkedProjectId !== activeProjectId) {
      return {
        action: 'switch_project',
        targetProjectId: linkedProjectId,
        nextTrackedRoute: nextRoute,
      };
    }
    return {
      action: 'noop',
      nextTrackedRoute: nextRoute,
    };
  }

  // Just-captured chat from an active pending session: treat as linked even before DB event arrives.
  if (
    pendingSession &&
    pendingSession.status === 'captured' &&
    nextChatId &&
    pendingSession.capturedChatId === nextChatId &&
    (nextTabId === null || pendingSession.tabId === nextTabId)
  ) {
    if (pendingSession.pendingProjectId !== activeProjectId) {
      return {
        action: 'switch_project',
        targetProjectId: pendingSession.pendingProjectId,
        nextTrackedRoute: nextRoute,
      };
    }
    return {
      action: 'noop',
      nextTrackedRoute: nextRoute,
    };
  }

  // Exemption 2 (Manual Re-Open): never auto-close on initial mount/hydration.
  if (previousRoute === null) {
    return {
      action: 'noop',
      nextTrackedRoute: nextRoute,
    };
  }

  // No route transition occurred (e.g. duplicate event or query-param update).
  if (previousRoute === nextRoute) {
    return {
      action: 'noop',
      nextTrackedRoute: nextRoute,
    };
  }

  // Exemption 1 (Pending New Project Chat / ongoing bundle injection).
  if (isPendingProjectChatActive(pendingSession, nextTabId, nextChatId, isStartingNewChat, now)) {
    return {
      action: 'noop',
      nextTrackedRoute: nextRoute,
    };
  }

  // Respect user setting toggle.
  if (!autoHideEnabled) {
    return {
      action: 'noop',
      nextTrackedRoute: nextRoute,
    };
  }

  // Navigated away to a DIFFERENT unlinked Gemini route -> close cleanly.
  return {
    action: 'close',
    nextTrackedRoute: nextRoute,
  };
}
