import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CHECKPOINT_PROMPT,
  ensureMarkdownFilename,
  formatCheckpointFilename,
} from '../checkpointPrompt';

describe('checkpointPrompt', () => {
  it('formats timestamped filename CHECKPOINT_YYYY-MM-DD_HHmm.md', () => {
    const sample = new Date(2026, 11, 21, 9, 5); // local 2026-12-21 09:05
    expect(formatCheckpointFilename(sample)).toBe('CHECKPOINT_2026-12-21_0905.md');
  });

  it('sanitizes editable filename and appends .md when missing', () => {
    expect(ensureMarkdownFilename('my checkpoint: v1/final')).toBe('my_checkpoint__v1_final.md');
    expect(ensureMarkdownFilename('CHECKPOINT_CUSTOM.MD')).toBe('CHECKPOINT_CUSTOM.MD');
    const fallback = new Date(2026, 0, 2, 3, 4);
    expect(ensureMarkdownFilename('   ', fallback)).toBe('CHECKPOINT_2026-01-02_0304.md');
  });

  it('includes all 5 required Vietnamese checkpoint sections', () => {
    expect(DEFAULT_CHECKPOINT_PROMPT).toContain('Công việc đã hoàn thành');
    expect(DEFAULT_CHECKPOINT_PROMPT).toContain('Trạng thái hiện tại (Current State)');
    expect(DEFAULT_CHECKPOINT_PROMPT).toContain('Các quyết định đã chốt');
    expect(DEFAULT_CHECKPOINT_PROMPT).toContain('Việc còn tồn đọng / Rủi ro');
    expect(DEFAULT_CHECKPOINT_PROMPT).toContain('Bước tiếp theo chính xác');
  });
});
