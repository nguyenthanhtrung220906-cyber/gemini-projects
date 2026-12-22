import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  MoreHorizontal,
  Pencil,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { CompiledProjectContext } from '../../core/bundler';
import type { ProjectChatRecord, ProjectRecord } from '../../db/database';
import type { InjectionResult, PendingCaptureSession } from '../../shared/types';
import ContextMenu from './ContextMenu';

interface ChatsTabProps {
  project: ProjectRecord;
  chats: ProjectChatRecord[];
  compiled: CompiledProjectContext;
  pendingSession: PendingCaptureSession | null;
  lastResult: InjectionResult | null;
  activeTabChatId: string | null;
  startingChat: boolean;
  linkingActive: boolean;
  insertingPrompt: boolean;
  capturingLatest: boolean;
  now: number;
  onStartNewChat: () => Promise<void>;
  onLinkActiveChat: () => Promise<void>;
  onInsertCheckpointPrompt: () => Promise<void>;
  onCaptureLatestResponse: () => Promise<void>;
  onOpenManualCheckpoint: () => void;
  onEditPromptTemplate: () => void;
  onGoToSources: () => void;
  onOpenChat: (url: string) => void;
  onRenameChat: (id: string, title: string) => Promise<void>;
  onDeleteChat: (id: string) => Promise<void>;
  onEditProject: () => void;
  onDownloadBundle: () => void;
  onCopyBundle: () => Promise<void>;
  onCopyDiagnostic: () => Promise<void>;
}

function formatCountdown(expiresAt: number, now: number): string {
  const remainingSec = Math.max(0, Math.floor((expiresAt - now) / 1000));
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatShortDate(ts: number): string {
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}`;
}

function formatCompactSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 10 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function ChatsTab({
  project,
  chats,
  compiled,
  pendingSession,
  lastResult,
  activeTabChatId,
  startingChat,
  linkingActive,
  insertingPrompt,
  capturingLatest,
  now,
  onStartNewChat,
  onLinkActiveChat,
  onInsertCheckpointPrompt,
  onCaptureLatestResponse,
  onOpenManualCheckpoint,
  onEditPromptTemplate,
  onGoToSources,
  onOpenChat,
  onRenameChat,
  onDeleteChat,
  onEditProject,
  onDownloadBundle,
  onCopyBundle,
  onCopyDiagnostic,
}: ChatsTabProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [chatMenu, setChatMenu] = useState<{ chat: ProjectChatRecord; anchor: HTMLElement } | null>(null);
  const [footerMenuAnchor, setFooterMenuAnchor] = useState<HTMLElement | null>(null);

  const beginEdit = (chat: ProjectChatRecord) => {
    setEditingId(chat.id);
    setDraftTitle(chat.title);
  };

  const commitEdit = async (chatId: string) => {
    if (draftTitle.trim()) {
      await onRenameChat(chatId, draftTitle.trim());
    }
    setEditingId(null);
  };

  const isThisProjectPending =
    pendingSession &&
    pendingSession.pendingProjectId === project.id &&
    (pendingSession.status === 'navigating' ||
      pendingSession.status === 'injecting' ||
      pendingSession.status === 'awaiting_first_message');

  const isActiveTabUnlinked =
    Boolean(activeTabChatId) && !chats.some((c) => c.chatId === activeTabChatId);

  const hasInstructions = project.instructions.trim().length > 0;
  const contextLabel =
    compiled.totalActiveFiles > 0
      ? compiled.bundleShards.length > 1
        ? `${compiled.totalActiveFiles} nguồn · ${formatCompactSize(compiled.bundleBytes)} · ${compiled.totalAttachmentCount}/${compiled.maxAttachments} tệp`
        : `${compiled.totalActiveFiles} nguồn${compiled.hasBundle ? ` · ${formatCompactSize(compiled.bundleBytes)}` : ''}`
      : 'Chưa có nguồn';

  return (
    <div className="tab-panel">
      {/* Compact Action Header */}
      <div className="action-header">
        <button
          type="button"
          className="btn btn-cta btn-block"
          onClick={() => void onStartNewChat()}
          disabled={startingChat}
        >
          <Plus size={16} strokeWidth={1.75} />
          {startingChat ? 'Đang mở cuộc trò chuyện...' : 'Cuộc trò chuyện mới'}
        </button>

        <div className="status-bar-row">
          <button
            type="button"
            className="quiet-link"
            onClick={onGoToSources}
            title="Quản lý Sources"
          >
            {contextLabel}
          </button>

          <button
            type="button"
            className="quiet-link"
            onClick={onEditProject}
            title={hasInstructions ? 'Chỉnh sửa Instructions' : 'Thêm Instructions'}
          >
            {hasInstructions && <span className="status-dot" aria-hidden="true" />}
            {hasInstructions ? 'Instructions' : '+ Instructions'}
          </button>
        </div>

        {compiled.exceedsAttachmentCap && (
          <div className="notice notice-warn">
            <div className="notice-title">
              <AlertTriangle size={14} strokeWidth={1.75} />
              Vượt giới hạn {compiled.maxAttachments} tệp ({compiled.totalAttachmentCount}/{compiled.maxAttachments} tệp)
            </div>
            <div className="meta-text">
              Bỏ chọn bớt nguồn chưa dùng trong tab Sources để tránh vượt mức đính kèm của Gemini.
            </div>
          </div>
        )}

        {isThisProjectPending && pendingSession && (
          <div className="notice notice-info">
            <div className="notice-title">
              {pendingSession.status === 'navigating'
                ? 'Đang mở trang chat mới...'
                : pendingSession.status === 'injecting'
                  ? 'Đang đính kèm ngữ cảnh...'
                  : `Chờ tin nhắn đầu tiên · ${formatCountdown(pendingSession.expiresAt, now)}`}
            </div>
          </div>
        )}

        {lastResult && lastResult.strategy === 'fallback' && (
          <div className="notice notice-warn">
            <div className="notice-title">
              <AlertTriangle size={14} strokeWidth={1.75} />
              Chưa tự đính kèm được tệp
            </div>
            <div className="actions-row">
              <button type="button" className="btn btn-surface btn-sm" onClick={onDownloadBundle}>
                <Download size={13} strokeWidth={1.75} />
                Tải bundle
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void onCopyBundle()}>
                <Copy size={13} strokeWidth={1.75} />
                Copy
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void onCopyDiagnostic()}>
                Diagnostic
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Scrollable Hero Chat List */}
      <div className="scroll-area">
        <section className="section-block">
          <div className="section-row">
            <span className="section-label">Cuộc trò chuyện</span>
            {isActiveTabUnlinked && (
              <button
                type="button"
                className="quiet-link quiet-link-accent"
                onClick={() => void onLinkActiveChat()}
                disabled={linkingActive}
                title="Gắn tab chat Gemini đang mở vào project này"
              >
                <Plus size={12} strokeWidth={2} />
                {linkingActive ? 'Đang gắn...' : 'Gắn chat này'}
              </button>
            )}
          </div>

          {chats.length === 0 ? (
            <div className="empty-state">
              <span>Chưa có cuộc trò chuyện nào.</span>
            </div>
          ) : (
            <div className="list-group">
              {chats.map((chat) => {
                const isActive = Boolean(activeTabChatId && chat.chatId === activeTabChatId);
                const isMenuOpen = chatMenu?.chat.id === chat.id;

                return (
                  <div
                    key={chat.id}
                    className={`chat-row ${isActive ? 'is-active' : ''} ${isMenuOpen ? 'menu-open' : ''}`}
                  >
                    {editingId === chat.id ? (
                      <div className="inline-rename">
                        <input
                          className="input"
                          style={{ height: 28, padding: '0 8px', fontSize: 13 }}
                          value={draftTitle}
                          onChange={(e) => setDraftTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void commitEdit(chat.id);
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          autoFocus
                        />
                        <button
                          type="button"
                          className="icon-btn icon-btn-sm"
                          onClick={() => void commitEdit(chat.id)}
                          aria-label="Lưu tên"
                          title="Lưu tên"
                        >
                          <Check size={14} strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn icon-btn-sm"
                          onClick={() => setEditingId(null)}
                          aria-label="Hủy"
                          title="Hủy"
                        >
                          <X size={14} strokeWidth={1.75} />
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="chat-row-btn"
                          onClick={() => onOpenChat(chat.url)}
                          title={chat.title}
                        >
                          {chat.title}
                        </button>
                        <div className="row-trailing">
                          <span className="row-date">{formatShortDate(chat.createdAt)}</span>
                          <button
                            type="button"
                            className="icon-btn icon-btn-sm chat-row-menu-trigger"
                            aria-label="Tùy chọn chat"
                            title="Tùy chọn"
                            onClick={(e) => {
                              e.stopPropagation();
                              setChatMenu({ chat, anchor: e.currentTarget });
                            }}
                          >
                            <MoreHorizontal size={15} strokeWidth={1.75} />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Pinned 48px Minimalist Checkpoint Footer */}
      <footer className="checkpoint-footer">
        <button
          type="button"
          className="btn btn-surface btn-sm"
          onClick={() => void onInsertCheckpointPrompt()}
          disabled={insertingPrompt}
          title="Chèn mẫu lệnh tạo Checkpoint vào ô chat Gemini"
        >
          <Sparkles size={14} strokeWidth={1.75} />
          <span>{insertingPrompt ? 'Đang chèn...' : 'Chèn lệnh'}</span>
        </button>

        <div className="footer-right">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void onCaptureLatestResponse()}
            disabled={capturingLatest}
            title="Lưu phản hồi mới nhất làm Checkpoint"
          >
            <BookmarkPlus size={14} strokeWidth={1.75} />
            <span>{capturingLatest ? 'Đang lấy...' : 'Lưu mới nhất'}</span>
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            aria-label="Tùy chọn Checkpoint khác"
            title="Thêm tùy chọn Checkpoint"
            onClick={(e) => setFooterMenuAnchor(e.currentTarget)}
          >
            <MoreHorizontal size={15} strokeWidth={1.75} />
          </button>
        </div>
      </footer>

      {chatMenu && (
        <ContextMenu
          anchorEl={chatMenu.anchor}
          onClose={() => setChatMenu(null)}
          items={[
            {
              id: 'rename',
              label: 'Đổi tên',
              icon: <Pencil size={14} strokeWidth={1.75} />,
              onSelect: () => beginEdit(chatMenu.chat),
            },
            {
              id: 'unlink',
              label: 'Gỡ khỏi project',
              icon: <Trash2 size={14} strokeWidth={1.75} />,
              danger: true,
              dividerBefore: true,
              onSelect: () => void onDeleteChat(chatMenu.chat.id),
            },
          ]}
        />
      )}

      {footerMenuAnchor && (
        <ContextMenu
          anchorEl={footerMenuAnchor}
          onClose={() => setFooterMenuAnchor(null)}
          items={[
            {
              id: 'paste',
              label: 'Dán nội dung thủ công',
              icon: <ClipboardPaste size={14} strokeWidth={1.75} />,
              onSelect: onOpenManualCheckpoint,
            },
            {
              id: 'edit-prompt',
              label: 'Chỉnh mẫu lệnh',
              icon: <SlidersHorizontal size={14} strokeWidth={1.75} />,
              onSelect: onEditPromptTemplate,
            },
          ]}
        />
      )}
    </div>
  );
}
