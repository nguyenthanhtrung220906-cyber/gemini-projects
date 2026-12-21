import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ensureMarkdownFilename } from '../../core/checkpointPrompt';

interface SaveCheckpointModalProps {
  initialFilename: string;
  initialMarkdown: string;
  sourceLabel: string;
  activeCheckpointCount: number;
  onSave: (filename: string, markdown: string) => Promise<void>;
  onClose: () => void;
}

export default function SaveCheckpointModal({
  initialFilename,
  initialMarkdown,
  sourceLabel,
  activeCheckpointCount,
  onSave,
  onClose,
}: SaveCheckpointModalProps) {
  const [filename, setFilename] = useState(initialFilename);
  const [markdown, setMarkdown] = useState(initialMarkdown);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setFilename(initialFilename);
    setMarkdown(initialMarkdown);
  }, [initialFilename, initialMarkdown]);

  const tokenEstimate = Math.ceil(markdown.length / 4);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!markdown.trim() || saving) return;
    setSaving(true);
    try {
      const safeName = ensureMarkdownFilename(filename);
      await onSave(safeName, markdown.trim());
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">Lưu làm Checkpoint</div>
          <button type="button" className="icon-btn icon-btn-sm" onClick={onClose} aria-label="Đóng">
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        <div className="meta-text">
          {sourceLabel}
          {activeCheckpointCount > 0 ? ` · lưu trữ ${activeCheckpointCount} bản cũ` : ''}
        </div>

        <form className="stack" onSubmit={handleSubmit}>
          <label className="field">
            <span className="field-label">Tên file</span>
            <input
              className="input"
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              placeholder="CHECKPOINT_YYYY-MM-DD_HHmm.md"
              required
            />
          </label>

          <label className="field">
            <span className="field-label">Nội dung Markdown</span>
            <textarea
              className="textarea"
              style={{
                minHeight: 200,
                fontFamily: 'var(--font-mono)',
                fontSize: 11.5,
              }}
              value={markdown}
              onChange={(e) => setMarkdown(e.target.value)}
              placeholder="Dán nội dung Checkpoint Markdown..."
              spellCheck={false}
              required
            />
            <span className="meta-text">
              {markdown.length.toLocaleString('vi-VN')} ký tự · ~{tokenEstimate.toLocaleString('vi-VN')} token
            </span>
          </label>

          <div className="modal-footer">
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} disabled={saving}>
              Hủy
            </button>
            <button
              type="submit"
              className="btn btn-cta btn-sm"
              disabled={saving || !markdown.trim()}
            >
              {saving ? 'Đang lưu...' : 'Lưu'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
