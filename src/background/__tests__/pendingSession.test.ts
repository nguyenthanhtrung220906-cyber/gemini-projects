import { describe, expect, it } from 'vitest';
import {
  CaptureRaceGuard,
  createPendingSession,
  evaluateUrlForSession,
  isSessionExpired,
  PENDING_SESSION_TTL_MS,
} from '../pendingSession';

describe('pendingSession', () => {
  it('creates a tab-scoped session with 10-minute TTL', () => {
    const now = 1_700_000_000_000;
    const session = createPendingSession({
      pendingProjectId: 'proj-1',
      projectName: 'Demo',
      tabId: 42,
      now,
    });
    expect(session.tabId).toBe(42);
    expect(session.expiresAt - session.createdAt).toBe(PENDING_SESSION_TTL_MS);
    expect(PENDING_SESSION_TTL_MS).toBe(10 * 60 * 1000);
    expect(isSessionExpired(session, now + PENDING_SESSION_TTL_MS - 1)).toBe(false);
    expect(isSessionExpired(session, now + PENDING_SESSION_TTL_MS)).toBe(true);
  });

  it('ignores URL changes from a different tab', () => {
    const now = 1_700_000_000_000;
    const session = {
      ...createPendingSession({ pendingProjectId: 'proj-1', projectName: 'Demo', tabId: 10, now }),
      status: 'awaiting_first_message' as const,
    };

    const result = evaluateUrlForSession(
      session,
      99,
      'https://gemini.google.com/app/newchat123',
      now + 1000,
    );
    expect(result).toEqual({ action: 'ignore' });
  });

  it('normalizes captured URL stripping ?pli=1 and captures /app/<chat_id> once', () => {
    const now = 1_700_000_000_000;
    const session = {
      ...createPendingSession({ pendingProjectId: 'proj-1', projectName: 'Demo', tabId: 10, now }),
      status: 'awaiting_first_message' as const,
    };

    expect(
      evaluateUrlForSession(session, 10, 'https://gemini.google.com/app?pli=1', now + 500),
    ).toEqual({ action: 'ignore' });

    const capture = evaluateUrlForSession(
      session,
      10,
      'https://gemini.google.com/u/1/app/chatXYZ?pli=1&foo=bar',
      now + 1500,
    );
    expect(capture.action).toBe('capture');
    if (capture.action === 'capture') {
      expect(capture.chatId).toBe('chatXYZ');
      expect(capture.url).toBe('https://gemini.google.com/u/1/app/chatXYZ');
      expect(capture.session.status).toBe('captured');

      expect(
        evaluateUrlForSession(
          capture.session,
          10,
          'https://gemini.google.com/u/1/app/anotherChat',
          now + 2000,
        ),
      ).toEqual({ action: 'ignore' });
    }
  });

  it('expires session after TTL elapses', () => {
    const now = 1_700_000_000_000;
    const session = {
      ...createPendingSession({ pendingProjectId: 'proj-1', projectName: 'Demo', tabId: 10, now }),
      status: 'awaiting_first_message' as const,
    };

    const result = evaluateUrlForSession(
      session,
      10,
      'https://gemini.google.com/app/lateChat',
      now + PENDING_SESSION_TTL_MS + 1,
    );
    expect(result.action).toBe('expire');
    if (result.action === 'expire') {
      expect(result.session.status).toBe('expired');
    }
  });

  it('does not capture while still in navigating status', () => {
    const now = 1_700_000_000_000;
    const session = createPendingSession({
      pendingProjectId: 'proj-1',
      projectName: 'Demo',
      tabId: 10,
      now,
    });
    expect(
      evaluateUrlForSession(session, 10, 'https://gemini.google.com/app/oldChat', now + 500),
    ).toEqual({ action: 'ignore' });
  });
});

describe('CaptureRaceGuard', () => {
  it('blocks simultaneous duplicate events on the same tabId and deduplicates chatId', () => {
    const guard = new CaptureRaceGuard(5000);
    const t0 = 1_000_000;

    // First listener (tabs.onUpdated) claims tab 7 for chat A.
    expect(guard.tryClaim(7, 'chatA', t0)).toBe(true);
    // Second simultaneous listener (webNavigation) is blocked synchronously.
    expect(guard.tryClaim(7, 'chatA', t0 + 1)).toBe(false);

    guard.markCaptured('chatA', t0 + 10);
    guard.releaseTab(7);

    // Subsequent event for same chatA within TTL is rejected.
    expect(guard.tryClaim(7, 'chatA', t0 + 500)).toBe(false);
    // Different chat on same tab is allowed once released.
    expect(guard.tryClaim(7, 'chatB', t0 + 600)).toBe(true);
    guard.releaseTab(7);
    // After TTL expires, chatA may be claimed again.
    expect(guard.tryClaim(7, 'chatA', t0 + 5011)).toBe(true);
  });
});
