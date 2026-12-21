import { Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ProjectRecord } from '../../db/database';

interface ProjectModalProps {
  mode: 'create' | 'edit';
  initialProject?: ProjectRecord | null;
  onClose: () => void;
  onSave: (data: { name: string; instructions: string }) => Promise<void>;
  onDelete?: (projectId: string) => Promise<void>;
}

export default function ProjectModal({
  mode,
  initialProject,
  onClose,
  onSave,
  onDelete,
}: ProjectModalProps) {
  const [name, setName] = useState(initialProject?.name ?? '');
  const [instructions, setInstructions] = useState(initialProject?.instructions ?? '');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setName(initialProject?.name ?? '');
    setInstructions(initialProject?.instructions ?? '');
    setConfirmDelete(false);
  }, [initialProject, mode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      await onSave({ name: name.trim(), instructions });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!initialProject || !onDelete || saving) return;
    setSaving(true);
    try {
      await onDelete(initialProject.id);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">
            {mode === 'create' ? 'Tạo project mới' : 'Cài đặt project'}
          </div>
          <button type="button" className="icon-btn icon-btn-sm" onClick={onClose} aria-label="Đóng">
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        <form className="stack" onSubmit={handleSubmit}>
          <label className="field">
            <span className="field-label">Tên project</span>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Tên dự án"
              autoFocus
              required
            />
          </label>

          <label className="field">
            <span className="field-label">Instructions</span>
            <textarea
              className="textarea"
              style={{ minHeight: 156 }}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Vai trò, quy tắc trả lời, định dạng đầu ra..."
            />
            <span className="meta-text">{instructions.length.toLocaleString('vi-VN')} ký tự</span>
          </label>

          <div className="modal-footer">
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} disabled={saving}>
              Hủy
            </button>
            <button type="submit" className="btn btn-cta btn-sm" disabled={saving || !name.trim()}>
              {saving ? 'Đang lưu...' : mode === 'create' ? 'Tạo' : 'Lưu'}
            </button>
          </div>
        </form>

        {mode === 'edit' && initialProject && onDelete && (
          <div
            style={{
              borderTop: '1px solid var(--border-hairline)',
              paddingTop: 10,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            {!confirmDelete ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ color: 'var(--status-danger)' }}
                onClick={() => setConfirmDelete(true)}
                disabled={saving}
              >
                <Trash2 size={14} strokeWidth={1.75} />
                Xóa project
              </button>
            ) : (
              <>
                <span className="meta-text" style={{ color: 'var(--status-danger)' }}>
                  Xóa toàn bộ dữ liệu?
                </span>
                <div className="actions-row">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setConfirmDelete(false)}
                    disabled={saving}
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={handleDelete}
                    disabled={saving}
                  >
                    Xóa
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
