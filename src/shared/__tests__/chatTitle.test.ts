import { describe, expect, it } from 'vitest';
import { cleanGeminiChatTitle } from '../chatTitle';

describe('cleanGeminiChatTitle', () => {
  it('strips Google Gemini suffixes and preserves Vietnamese titles', () => {
    expect(cleanGeminiChatTitle('Thử Nghiệm Kết Thúc - Google Gemini')).toBe('Thử Nghiệm Kết Thúc');
    expect(cleanGeminiChatTitle('Thiết kế hệ thống | Google Gemini')).toBe('Thiết kế hệ thống');
    expect(cleanGeminiChatTitle('  Tối ưu   SQL  –  Gemini  ')).toBe('Tối ưu SQL');
  });

  it('rejects empty and generic placeholder titles', () => {
    expect(cleanGeminiChatTitle('')).toBeNull();
    expect(cleanGeminiChatTitle('   ')).toBeNull();
    expect(cleanGeminiChatTitle(null)).toBeNull();
    expect(cleanGeminiChatTitle('Google Gemini')).toBeNull();
    expect(cleanGeminiChatTitle('Gemini')).toBeNull();
    expect(cleanGeminiChatTitle('Chat mới')).toBeNull();
    expect(cleanGeminiChatTitle('Cuộc trò chuyện mới')).toBeNull();
    expect(cleanGeminiChatTitle('New Chat - Google Gemini')).toBeNull();
  });

  it('truncates overly long titles to 120 characters', () => {
    const longTitle = `${'A'.repeat(150)} - Google Gemini`;
    expect(cleanGeminiChatTitle(longTitle)?.length).toBe(120);
  });
});
