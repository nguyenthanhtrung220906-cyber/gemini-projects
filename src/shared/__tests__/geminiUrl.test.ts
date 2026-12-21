import { describe, expect, it } from 'vitest';
import {
  buildNewChatUrl,
  normalizeGeminiChatUrl,
  parseGeminiUrl,
  sanitizeGeminiPathname,
} from '../geminiUrl';

describe('geminiUrl', () => {
  it('parses standard new chat URL', () => {
    expect(parseGeminiUrl('https://gemini.google.com/app')).toEqual({
      isGemini: true,
      accountPrefix: '',
      isNewChatPage: true,
      isChatPage: false,
      chatId: null,
    });
    expect(parseGeminiUrl('https://gemini.google.com/app/?hl=vi')).toEqual({
      isGemini: true,
      accountPrefix: '',
      isNewChatPage: true,
      isChatPage: false,
      chatId: null,
    });
  });

  it('parses standard chat URL with chat ID', () => {
    expect(parseGeminiUrl('https://gemini.google.com/app/abc123def456')).toEqual({
      isGemini: true,
      accountPrefix: '',
      isNewChatPage: false,
      isChatPage: true,
      chatId: 'abc123def456',
    });
  });

  it('parses multi-account /u/<n>/app and chat URLs', () => {
    expect(parseGeminiUrl('https://gemini.google.com/u/1/app')).toEqual({
      isGemini: true,
      accountPrefix: '/u/1',
      isNewChatPage: true,
      isChatPage: false,
      chatId: null,
    });
    expect(parseGeminiUrl('https://gemini.google.com/u/2/app/chat_987')).toEqual({
      isGemini: true,
      accountPrefix: '/u/2',
      isNewChatPage: false,
      isChatPage: true,
      chatId: 'chat_987',
    });
  });

  it('normalizes chat URLs stripping query params and hash while preserving /u/<n>', () => {
    expect(normalizeGeminiChatUrl('https://gemini.google.com/app/5342afaf97f83ec2?pli=1#top')).toBe(
      'https://gemini.google.com/app/5342afaf97f83ec2',
    );
    expect(
      normalizeGeminiChatUrl('https://gemini.google.com/u/1/app/5342afaf97f83ec2/?pli=1&hl=vi'),
    ).toBe('https://gemini.google.com/u/1/app/5342afaf97f83ec2');
    expect(normalizeGeminiChatUrl('https://gemini.google.com/app?pli=1')).toBeNull();
    expect(normalizeGeminiChatUrl('https://example.com/app/123')).toBeNull();
  });

  it('rejects reserved non-chat segments under /app/', () => {
    for (const seg of ['download', 'settings', 'extensions', 'gems']) {
      const parsed = parseGeminiUrl(`https://gemini.google.com/app/${seg}`);
      expect(parsed.isGemini).toBe(true);
      expect(parsed.isChatPage).toBe(false);
      expect(parsed.chatId).toBeNull();
    }
  });

  it('rejects non-Gemini URLs and invalid strings', () => {
    expect(parseGeminiUrl('https://example.com/app/123').isGemini).toBe(false);
    expect(parseGeminiUrl('http://gemini.google.com/app/123').isGemini).toBe(false);
    expect(parseGeminiUrl('not a url').isGemini).toBe(false);
  });

  it('preserves multi-account prefix in buildNewChatUrl', () => {
    expect(buildNewChatUrl()).toBe('https://gemini.google.com/app');
    expect(buildNewChatUrl('https://gemini.google.com/app/xyz')).toBe('https://gemini.google.com/app');
    expect(buildNewChatUrl('https://gemini.google.com/u/1/app/xyz')).toBe('https://gemini.google.com/u/1/app');
    expect(buildNewChatUrl('https://other.com/u/3/app')).toBe('https://gemini.google.com/app');
  });

  it('redacts chat IDs in sanitizeGeminiPathname', () => {
    expect(sanitizeGeminiPathname('/app/secretChatId123')).toBe('/app/<CHAT_ID>');
    expect(sanitizeGeminiPathname('https://gemini.google.com/u/1/app/secretChatId123')).toBe(
      '/u/1/app/<CHAT_ID>',
    );
    expect(sanitizeGeminiPathname('/app/settings')).toBe('/app/settings');
  });
});
