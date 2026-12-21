const GENERIC_CHAT_TITLES = new Set([
  'google gemini',
  'gemini',
  'chat mới',
  'cuộc trò chuyện mới',
  'new chat',
  'untitled',
]);

const MAX_CHAT_TITLE_LENGTH = 120;

/**
 * Normalizes a raw browser tab title or sidebar link label into a clean Gemini
 * chat title, returning null for empty or generic placeholder titles.
 */
export function cleanGeminiChatTitle(rawTitle: string | null | undefined): string | null {
  if (!rawTitle) {
    return null;
  }

  let cleaned = rawTitle.replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return null;
  }

  cleaned = cleaned
    .replace(/\s*[-–—|]\s*Google\s+Gemini$/i, '')
    .replace(/\s*[-–—|]\s*Gemini$/i, '')
    .trim();

  if (!cleaned || GENERIC_CHAT_TITLES.has(cleaned.toLowerCase())) {
    return null;
  }

  return cleaned.length > MAX_CHAT_TITLE_LENGTH
    ? cleaned.slice(0, MAX_CHAT_TITLE_LENGTH).trim()
    : cleaned;
}

export { GENERIC_CHAT_TITLES };
