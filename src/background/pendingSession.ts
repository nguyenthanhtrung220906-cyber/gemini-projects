import { normalizeGeminiChatUrl, parseGeminiUrl } from '../shared/geminiUrl';
import type { PendingCaptureSession } from '../shared/types';

export const PENDING_SESSION_TTL_MS = 10 * 60 * 1000;
export const DEFAULT_CAPTURE_DEDUP_TTL_MS = 30 * 1000;

export interface CreatePendingSessionInput {
  pendingProjectId: string;
  projectName: string;
  tabId: number;
  now?: number;
}

export function createPendingSession(input: CreatePendingSessionInput): PendingCaptureSession {
  const now = input.now ?? Date.now();
  return {
    sessionId: `${now}-${Math.random().toString(36).slice(2, 8)}`,
    pendingProjectId: input.pendingProjectId,
    projectName: input.projectName,
    tabId: input.tabId,
    createdAt: now,
    expiresAt: now + PENDING_SESSION_TTL_MS,
    status: 'navigating',
  };
}

export function isSessionExpired(session: PendingCaptureSession, now = Date.now()): boolean {
  return now >= session.expiresAt;
}

export type UrlEvaluationResult =
  | { action: 'ignore' }
  | { action: 'expire'; session: PendingCaptureSession }
  | { action: 'capture'; chatId: string; url: string; session: PendingCaptureSession };

export function evaluateUrlForSession(
  session: PendingCaptureSession | null,
  tabId: number,
  url: string,
  now = Date.now(),
): UrlEvaluationResult {
  if (!session) {
    return { action: 'ignore' };
  }

  // Strictly tab-scoped binding.
  if (tabId !== session.tabId) {
    return { action: 'ignore' };
  }

  const canCapture =
    session.status === 'awaiting_first_message' ||
    session.status === 'injecting' ||
    session.status === 'navigating';
  if (!canCapture) {
    return { action: 'ignore' };
  }

  if (isSessionExpired(session, now)) {
    return {
      action: 'expire',
      session: {
        ...session,
        status: 'expired',
      },
    };
  }

  // During initial navigation to /app, don't capture until injection starts or awaits message.
  if (session.status === 'navigating') {
    return { action: 'ignore' };
  }

  const parsed = parseGeminiUrl(url);
  if (!parsed.isGemini || !parsed.isChatPage || !parsed.chatId) {
    return { action: 'ignore' };
  }

  const normalizedUrl = normalizeGeminiChatUrl(url) ?? url;

  return {
    action: 'capture',
    chatId: parsed.chatId,
    url: normalizedUrl,
    session: {
      ...session,
      status: 'captured',
      capturedChatId: parsed.chatId,
      capturedUrl: normalizedUrl,
    },
  };
}

/**
 * Synchronous in-memory lock & deduplication guard to prevent simultaneous
 * tabs.onUpdated / webNavigation / content-watcher events from double-saving a chat.
 */
export class CaptureRaceGuard {
  private readonly inFlightTabs = new Set<number>();
  private readonly recentlyCapturedChatIds = new Map<string, number>();

  constructor(private readonly dedupTtlMs = DEFAULT_CAPTURE_DEDUP_TTL_MS) {}

  tryClaim(tabId: number, chatId: string, now = Date.now()): boolean {
    this.prune(now);

    if (this.inFlightTabs.has(tabId)) {
      return false;
    }

    const lastCapturedAt = this.recentlyCapturedChatIds.get(chatId);
    if (lastCapturedAt !== undefined && now - lastCapturedAt < this.dedupTtlMs) {
      return false;
    }

    this.inFlightTabs.add(tabId);
    return true;
  }

  markCaptured(chatId: string, now = Date.now()): void {
    this.prune(now);
    this.recentlyCapturedChatIds.set(chatId, now);
  }

  releaseTab(tabId: number): void {
    this.inFlightTabs.delete(tabId);
  }

  private prune(now: number): void {
    for (const [chatId, ts] of this.recentlyCapturedChatIds.entries()) {
      if (now - ts >= this.dedupTtlMs) {
        this.recentlyCapturedChatIds.delete(chatId);
      }
    }
  }
}
