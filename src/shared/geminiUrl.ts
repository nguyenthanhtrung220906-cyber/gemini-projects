const GEMINI_HOST = 'gemini.google.com';

const RESERVED_APP_SEGMENTS = new Set([
  'download',
  'settings',
  'extensions',
  'gems',
  'scheduled',
  'updates',
  'help',
  'faq',
  'advanced',
]);

export interface ParsedGeminiUrl {
  isGemini: boolean;
  accountPrefix: string;
  isNewChatPage: boolean;
  isChatPage: boolean;
  chatId: string | null;
}

export function parseGeminiUrl(rawUrl: string): ParsedGeminiUrl {
  const empty: ParsedGeminiUrl = {
    isGemini: false,
    accountPrefix: '',
    isNewChatPage: false,
    isChatPage: false,
    chatId: null,
  };

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return empty;
  }

  if (parsed.protocol !== 'https:' || parsed.hostname !== GEMINI_HOST) {
    return empty;
  }

  const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
  const match = pathname.match(/^(\/u\/\d+)?\/app(?:\/([^/]+))?$/);
  if (!match) {
    const prefixMatch = pathname.match(/^(\/u\/\d+)(?:\/|$)/);
    return {
      isGemini: true,
      accountPrefix: prefixMatch ? prefixMatch[1] : '',
      isNewChatPage: false,
      isChatPage: false,
      chatId: null,
    };
  }

  const accountPrefix = match[1] ?? '';
  const segment = match[2] ? decodeURIComponent(match[2]) : null;

  if (!segment) {
    return {
      isGemini: true,
      accountPrefix,
      isNewChatPage: true,
      isChatPage: false,
      chatId: null,
    };
  }

  if (RESERVED_APP_SEGMENTS.has(segment.toLowerCase())) {
    return {
      isGemini: true,
      accountPrefix,
      isNewChatPage: false,
      isChatPage: false,
      chatId: null,
    };
  }

  return {
    isGemini: true,
    accountPrefix,
    isNewChatPage: false,
    isChatPage: true,
    chatId: segment,
  };
}

/**
 * Returns canonical chat URL preserving optional /u/<index> prefix and stripping
 * query params (such as ?pli=1), hash fragments, and trailing slashes.
 */
export function normalizeGeminiChatUrl(rawUrl: string): string | null {
  const parsed = parseGeminiUrl(rawUrl);
  if (!parsed.isGemini || !parsed.isChatPage || !parsed.chatId) {
    return null;
  }
  return `https://${GEMINI_HOST}${parsed.accountPrefix}/app/${encodeURIComponent(parsed.chatId)}`;
}

export function buildNewChatUrl(currentUrl?: string): string {
  if (!currentUrl) {
    return `https://${GEMINI_HOST}/app`;
  }
  const parsed = parseGeminiUrl(currentUrl);
  const prefix = parsed.isGemini ? parsed.accountPrefix : '';
  return `https://${GEMINI_HOST}${prefix}/app`;
}

export function sanitizeGeminiPathname(rawUrlOrPath: string): string {
  let pathname = rawUrlOrPath;
  try {
    pathname = new URL(rawUrlOrPath).pathname;
  } catch {
    // Already a pathname.
  }

  const cleaned = pathname.replace(/\/+$/, '') || '/';
  return cleaned.replace(/^(\/u\/\d+)?\/app\/([^/]+)$/, (_m, prefix: string | undefined, seg: string) => {
    if (RESERVED_APP_SEGMENTS.has(seg.toLowerCase())) {
      return `${prefix ?? ''}/app/${seg}`;
    }
    return `${prefix ?? ''}/app/<CHAT_ID>`;
  });
}
