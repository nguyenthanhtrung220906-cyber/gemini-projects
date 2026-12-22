import {
  AlertTriangle,
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  Eye,
  File as FileIcon,
  FileCode,
  FileText,
  Image as ImageIcon,
  MoreHorizontal,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { useRef, useState } from 'react';
import type { CompiledProjectContext } from '../../core/bundler';
import { ACCEPT_FILE_ATTRIBUTE } from '../../core/fileParser';
import type { SourceCategory, SourceRecord } from '../../db/database';
import ContextMenu from './ContextMenu';

interface SourcesTabProps {
  sources: SourceRecord[];
  compiled: CompiledProjectContext;
  uploading: boolean;
  uploadErrors: string[];
  onDismissErrors: () => void;
  onUploadFiles: (files: File[], targetCategory: SourceCategory) => Promise<void>;
  onToggleEnabled: (sourceId: string, enabled: boolean) => Promise<void>;
  onMoveCategory: (sourceId: string, nextCategory: SourceCategory) => Promise<void>;
  onDeleteSource: (sourceId: string) => Promise<void>;
  onPreviewSource: (source: SourceRecord) => void;
  onPreviewBundle: () => void;
  onOpenManualCheckpoint: () => void;
}

const CODE_EXTS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'cs', 'py', 'sql', 'json',
  'html', 'css', 'xml', 'yaml', 'yml', 'sh', 'ps1', 'java', 'go', 'rs', 'cpp', 'c', 'h',
]);

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatCompactSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 10 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderFileIcon(source: SourceRecord) {
  if (source.kind === 'binary') {
    return source.mimeType.startsWith('image/') ? (
      <ImageIcon size={14} strokeWidth={1.75} />
    ) : (
      <FileIcon size={14} strokeWidth={1.75} />
    );
  }
  const dot = source.name.lastIndexOf('.');
  const ext = dot >= 0 ? source.name.slice(dot + 1).toLowerCase() : '';
  if (CODE_EXTS.has(ext)) {
    return <FileCode size={14} strokeWidth={1.75} />;
  }
  return <FileText size={14} strokeWidth={1.75} />;
}

export default function SourcesTab({
  sources,
  compiled,
  uploading,
  uploadErrors,
  onDismissErrors,
  onUploadFiles,
  onToggleEnabled,
  onMoveCategory,
  onDeleteSource,
  onPreviewSource,
  onPreviewBundle,
  onOpenManualCheckpoint,
}: SourcesTabProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [archiveExpanded, setArchiveExpanded] = useState(false);
  const [sourceMenu, setSourceMenu] = useState<{ source: SourceRecord; anchor: HTMLElement } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<SourceRecord | null>(null);

  const coreDocs = sources.filter((s) => s.category === 'core_doc');
  const checkpoints = [...sources.filter((s) => s.category === 'checkpoint')].reverse();

  const enabledCheckpoints = checkpoints.filter((c) => c.enabled);
  const latestEnabledCheckpointId = enabledCheckpoints.length > 0 ? enabledCheckpoints[0].id : null;

  const activeOrVisibleCheckpoints = checkpoints.filter((c) => c.enabled);
  const archivedCheckpoints = checkpoints.filter((c) => !c.enabled);
  const shouldCollapseArchived = archivedCheckpoints.length > 2;

  const handleFilesSelected = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    await onUploadFiles(Array.from(list), 'core_doc');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const tokenText =
    compiled.estimatedTokens >= 1000
      ? `~${(compiled.estimatedTokens / 1000).toFixed(1)}k token`
      : `~${compiled.estimatedTokens} token`;
  const compactSizeText = formatCompactSize(compiled.bundleBytes);
  const shardDetail =
    compiled.bundleShards.length > 1
      ? `${compiled.bundleShards.length} phần bundle`
      : compiled.hasBundle
        ? '1 bundle'
        : '0 bundle';

  const renderSourceRow = (source: SourceRecord) => {
    const isCurrent = source.category === 'checkpoint' && source.id === latestEnabledCheckpointId;
    const isMenuOpen = sourceMenu?.source.id === source.id;

    return (
      <div
        key={source.id}
        className={`source-row ${source.enabled ? '' : 'is-disabled'} ${isMenuOpen ? 'menu-open' : ''}`}
      >
        <input
          type="checkbox"
          className="source-checkbox"
          checked={source.enabled}
          onChange={(e) => void onToggleEnabled(source.id, e.target.checked)}
          title={source.enabled ? 'Đang bật trong bundle' : 'Đang tắt'}
        />
        <span className="source-icon">{renderFileIcon(source)}</span>
        <span className="source-name" title={source.name}>
          {source.name}
        </span>

        {isCurrent && <span className="current-badge">Hiện tại</span>}

        <div className="source-trailing">
          <span className="source-size">{formatBytes(source.size)}</span>
          <div className="source-hover-actions">
            <button
              type="button"
              className="icon-btn icon-btn-sm"
              onClick={() => onPreviewSource(source)}
              aria-label="Xem nội dung"
              title="Xem nội dung"
            >
              <Eye size={14} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn-sm"
              aria-label="Tùy chọn tệp"
              title="Tùy chọn"
              onClick={(e) => {
                e.stopPropagation();
                setSourceMenu({ source, anchor: e.currentTarget });
              }}
            >
              <MoreHorizontal size={15} strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      className="tab-panel"
      onDragEnter={(e) => {
        e.preventDefault();
        dragDepthRef.current += 1;
        setDragging(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepthRef.current = 0;
        setDragging(false);
        void handleFilesSelected(e.dataTransfer.files);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ACCEPT_FILE_ATTRIBUTE}
        style={{ display: 'none' }}
        onChange={(e) => void handleFilesSelected(e.target.files)}
      />

      {dragging && (
        <div className="drag-overlay">
          <Upload size={22} strokeWidth={1.75} />
          <span>Thả tệp để thêm vào Sources</span>
        </div>
      )}

      {/* Compact header strip */}
      <div className="sources-header-strip">
        <span
          className="sources-budget"
          title={`${compiled.totalActiveFiles} nguồn bật · ${compactSizeText} (${tokenText}, ${shardDetail}) · ${compiled.totalAttachmentCount}/${compiled.maxAttachments} tệp đính kèm`}
        >
          {compiled.totalActiveFiles} bật · {compactSizeText} ·{' '}
          <span className={compiled.exceedsAttachmentCap ? 'sources-budget-warn' : undefined}>
            {compiled.totalAttachmentCount}/{compiled.maxAttachments} tệp
          </span>
        </span>
        <div className="sources-header-actions">
          <button
            type="button"
            className="quiet-link"
            onClick={onPreviewBundle}
            disabled={!compiled.hasBundle}
          >
            Xem bundle
          </button>
          <button
            type="button"
            className="quiet-link quiet-link-accent"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
          >
            <Plus size={12} strokeWidth={2} />
            {uploading ? 'Đang tải...' : 'Thêm tệp'}
          </button>
        </div>
      </div>

      {/* Scrollable clean document lists */}
      <div className="scroll-area">
        {compiled.exceedsAttachmentCap && (
          <div className="notice notice-warn" style={{ marginBottom: 12 }}>
            <div className="notice-title">
              <AlertTriangle size={14} strokeWidth={1.75} />
              Vượt giới hạn {compiled.maxAttachments} tệp của Gemini ({compiled.totalAttachmentCount}/{compiled.maxAttachments} tệp)
            </div>
            <div className="meta-text">
              Hãy bỏ chọn bớt tài liệu không cần thiết để giữ nguyên độ chính xác (mỗi phần bundle ≤ 250 KB).
            </div>
          </div>
        )}

        {uploadErrors.length > 0 && (
          <div className="notice notice-error" style={{ marginBottom: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="notice-title">Không thể thêm tệp</span>
              <button type="button" className="quiet-link" onClick={onDismissErrors}>
                Ẩn
              </button>
            </div>
            {uploadErrors.map((err, i) => (
              <div key={i} className="meta-text" style={{ color: 'var(--status-danger)' }}>
                {err}
              </div>
            ))}
          </div>
        )}

        {sources.length === 0 ? (
          <div className="empty-state" style={{ paddingTop: 48 }}>
            <span>Chưa có tài liệu nào.</span>
            <button
              type="button"
              className="btn btn-cta btn-sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} strokeWidth={1.75} />
              Tải lên tài liệu
            </button>
            <span className="meta-text">.md, .txt, .docx, mã nguồn, .pdf, ảnh</span>
          </div>
        ) : (
          <>
            <section className="section-block">
              <div className="section-row">
                <span className="section-label">Tài liệu nền</span>
                <span className="row-date">{coreDocs.length}</span>
              </div>
              {coreDocs.length === 0 ? (
                <div className="empty-state" style={{ padding: '12px 0' }}>
                  Chưa có tài liệu nền.
                </div>
              ) : (
                <div className="list-group">{coreDocs.map(renderSourceRow)}</div>
              )}
            </section>

            <section className="section-block">
              <div className="section-row">
                <span className="section-label">Checkpoints</span>
                <button
                  type="button"
                  className="quiet-link"
                  onClick={onOpenManualCheckpoint}
                >
                  <Plus size={12} strokeWidth={2} />
                  Dán tay
                </button>
              </div>

              {checkpoints.length === 0 ? (
                <div className="empty-state" style={{ padding: '12px 0' }}>
                  Chưa có checkpoint nào.
                </div>
              ) : (
                <div className="list-group">
                  {activeOrVisibleCheckpoints.map(renderSourceRow)}

                  {shouldCollapseArchived ? (
                    <>
                      <button
                        type="button"
                        className="archive-toggle"
                        aria-expanded={archiveExpanded}
                        onClick={() => setArchiveExpanded((v) => !v)}
                      >
                        {archiveExpanded ? (
                          <ChevronDown size={13} strokeWidth={1.75} />
                        ) : (
                          <ChevronRight size={13} strokeWidth={1.75} />
                        )}
                        Đã lưu trữ ({archivedCheckpoints.length})
                      </button>
                      {archiveExpanded && archivedCheckpoints.map(renderSourceRow)}
                    </>
                  ) : (
                    archivedCheckpoints.map(renderSourceRow)
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {sourceMenu && (
        <ContextMenu
          anchorEl={sourceMenu.anchor}
          onClose={() => setSourceMenu(null)}
          items={[
            {
              id: 'preview',
              label: 'Xem nội dung',
              icon: <Eye size={14} strokeWidth={1.75} />,
              onSelect: () => onPreviewSource(sourceMenu.source),
            },
            {
              id: 'move',
              label:
                sourceMenu.source.category === 'core_doc'
                  ? 'Chuyển sang Checkpoints'
                  : 'Chuyển sang Tài liệu nền',
              icon: <ArrowLeftRight size={14} strokeWidth={1.75} />,
              onSelect: () =>
                void onMoveCategory(
                  sourceMenu.source.id,
                  sourceMenu.source.category === 'core_doc' ? 'checkpoint' : 'core_doc',
                ),
            },
            {
              id: 'delete',
              label: 'Xóa',
              icon: <Trash2 size={14} strokeWidth={1.75} />,
              danger: true,
              dividerBefore: true,
              onSelect: () => setPendingDelete(sourceMenu.source),
            },
          ]}
        />
      )}

      {pendingDelete && (
        <div className="modal-backdrop" onClick={() => setPendingDelete(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="modal-header">
              <div className="modal-title">Xóa tài liệu?</div>
            </div>
            <div className="meta-text">
              &ldquo;{pendingDelete.name}&rdquo; sẽ bị xóa khỏi project này.
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPendingDelete(null)}>
                Hủy
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => {
                  const id = pendingDelete.id;
                  setPendingDelete(null);
                  void onDeleteSource(id);
                }}
              >
                Xóa
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
