import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Monitor,
  Moon,
  RotateCcw,
  Sun,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  exportAllDataToBackup,
  exportProjectToBackup,
  importBackupPayload,
  validateBackupJson,
  type BackupValidationResult,
  type ImportMode,
} from '../../core/backup';
import type {
  ExtensionMessage,
  GeminiHealthCheckResponse,
  HealthCheckItem,
  StatusLogEntry,
} from '../../shared/types';

export type ThemePreference = 'light' | 'dark' | 'system';

interface SettingsViewProps {
  themePreference: ThemePreference;
  autoHideNonProject: boolean;
  activeProjectId: string | null;
  activeProjectName: string | null;
  maxAttachments: number;
  checkpointPrompt: string;
  logs: StatusLogEntry[];
  onChangeTheme: (next: ThemePreference) => void;
  onToggleAutoHideNonProject: (enabled: boolean) => void;
  onUpdateMaxAttachments: (limit: number) => Promise<void>;
  onSaveCheckpointPrompt: (prompt: string) => Promise<void>;
  onResetCheckpointPrompt: () => Promise<string>;
  onBackupImported: (message: string) => Promise<void>;
  onCopyDiagnostic: () => Promise<void>;
  onClearLogs: () => Promise<void>;
  onBack: () => void;
  focusPromptSection?: boolean;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('vi-VN', { hour12: false });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function triggerJsonDownload(jsonString: string, filename: string): void {
  const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function HealthIcon({ status }: { status: HealthCheckItem['status'] }) {
  if (status === 'ok') {
    return <CheckCircle2 size={14} strokeWidth={1.75} style={{ color: 'var(--status-success)', flexShrink: 0, marginTop: 2 }} />;
  }
  if (status === 'warn') {
    return <AlertTriangle size={14} strokeWidth={1.75} style={{ color: 'var(--status-warn)', flexShrink: 0, marginTop: 2 }} />;
  }
  return <XCircle size={14} strokeWidth={1.75} style={{ color: 'var(--status-danger)', flexShrink: 0, marginTop: 2 }} />;
}

export default function SettingsView({
  themePreference,
  autoHideNonProject,
  activeProjectId,
  activeProjectName,
  maxAttachments,
  checkpointPrompt,
  logs,
  onChangeTheme,
  onToggleAutoHideNonProject,
  onUpdateMaxAttachments,
  onSaveCheckpointPrompt,
  onResetCheckpointPrompt,
  onBackupImported,
  onCopyDiagnostic,
  onClearLogs,
  onBack,
  focusPromptSection = false,
}: SettingsViewProps) {
  const [capInput, setCapInput] = useState(String(maxAttachments));
  const [promptDraft, setPromptDraft] = useState(checkpointPrompt);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupNotice, setBackupNotice] = useState<{ level: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [validation, setValidation] = useState<BackupValidationResult | null>(null);
  const [importMode, setImportMode] = useState<ImportMode>('merge');
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);

  const [diagOpen, setDiagOpen] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const [copying, setCopying] = useState(false);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [healthResp, setHealthResp] = useState<GeminiHealthCheckResponse | null>(null);

  useEffect(() => {
    setPromptDraft(checkpointPrompt);
  }, [checkpointPrompt]);

  useEffect(() => {
    setCapInput(String(maxAttachments));
  }, [maxAttachments]);

  useEffect(() => {
    if (focusPromptSection && promptRef.current) {
      promptRef.current.focus();
      promptRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focusPromptSection]);

  const handleSaveCap = async () => {
    const parsed = Number.parseInt(capInput, 10);
    if (Number.isNaN(parsed)) {
      setCapInput(String(maxAttachments));
      return;
    }
    const clamped = Math.max(1, Math.min(20, parsed));
    setCapInput(String(clamped));
    await onUpdateMaxAttachments(clamped);
  };

  const handleResetPrompt = async () => {
    const defaultPrompt = await onResetCheckpointPrompt();
    setPromptDraft(defaultPrompt);
  };

  const handleExportAll = async () => {
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const res = await exportAllDataToBackup();
      triggerJsonDownload(res.jsonString, res.filename);
      setBackupNotice({
        level: 'success',
        text: `Đã xuất ${res.payload.projects.length} project, ${res.payload.sources.length} nguồn (${res.binaryCount} nhị phân), ${res.payload.chats.length} chat · ${formatBytes(res.sizeBytes)}.`,
      });
    } catch (err) {
      setBackupNotice({
        level: 'error',
        text: `Lỗi xuất dữ liệu: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleExportProject = async () => {
    if (!activeProjectId) return;
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const res = await exportProjectToBackup(activeProjectId);
      triggerJsonDownload(res.jsonString, res.filename);
      setBackupNotice({
        level: 'success',
        text: `Đã xuất "${activeProjectName}" · ${res.payload.sources.length} nguồn, ${res.payload.chats.length} chat · ${formatBytes(res.sizeBytes)}.`,
      });
    } catch (err) {
      setBackupNotice({
        level: 'error',
        text: `Lỗi xuất project: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handlePickImportFile = async (fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file) return;
    setBackupNotice(null);
    setConfirmOverwrite(false);
    try {
      const rawText = await file.text();
      setValidation(validateBackupJson(rawText));
    } catch (err) {
      setValidation({
        ok: false,
        error: `Không thể đọc file: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      if (importInputRef.current) {
        importInputRef.current.value = '';
      }
    }
  };

  const handleExecuteImport = async () => {
    if (!validation?.ok) return;
    if (importMode === 'overwrite' && !confirmOverwrite) return;

    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const res = await importBackupPayload(validation.payload, importMode);
      const renamedNote = res.renamedProjects.length > 0 ? ` (${res.renamedProjects.join(', ')})` : '';
      const msg = `Đã khôi phục ${res.projectsImported} project, ${res.sourcesImported} nguồn, ${res.chatsImported} chat${renamedNote}.`;
      setValidation(null);
      setConfirmOverwrite(false);
      setBackupNotice({ level: 'success', text: msg });
      await onBackupImported(msg);
    } catch (err) {
      setBackupNotice({
        level: 'error',
        text: `Lỗi khôi phục: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleCheckHealth = async () => {
    setCheckingHealth(true);
    try {
      const resp = (await chrome.runtime.sendMessage({
        type: 'CHECK_ADAPTER_HEALTH',
      } satisfies ExtensionMessage)) as GeminiHealthCheckResponse;
      setHealthResp(resp);
    } catch (err) {
      setHealthResp({
        ok: false,
        isGeminiTab: false,
        contentScriptConnected: false,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleDiag = async () => {
    setCopying(true);
    try {
      await onCopyDiagnostic();
    } finally {
      setCopying(false);
    }
  };

  return (
    <div className="app">
      <header className="settings-header">
        <button className="icon-btn" onClick={onBack} aria-label="Quay lại" title="Quay lại">
          <ArrowLeft size={16} strokeWidth={1.75} />
        </button>
        <div className="settings-title">Cài đặt ứng dụng</div>
      </header>

      <div className="settings-body">
        {/* Theme */}
        <section className="settings-section">
          <div className="settings-section-title">Giao diện</div>
          <div className="segmented" role="radiogroup" aria-label="Chế độ giao diện">
            <button
              type="button"
              role="radio"
              aria-checked={themePreference === 'light'}
              className={`segmented-btn ${themePreference === 'light' ? 'active' : ''}`}
              onClick={() => onChangeTheme('light')}
            >
              <Sun size={14} strokeWidth={1.75} />
              <span>Sáng</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={themePreference === 'dark'}
              className={`segmented-btn ${themePreference === 'dark' ? 'active' : ''}`}
              onClick={() => onChangeTheme('dark')}
            >
              <Moon size={14} strokeWidth={1.75} />
              <span>Tối</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={themePreference === 'system'}
              className={`segmented-btn ${themePreference === 'system' ? 'active' : ''}`}
              onClick={() => onChangeTheme('system')}
            >
              <Monitor size={14} strokeWidth={1.75} />
              <span>Hệ thống</span>
            </button>
          </div>
        </section>

        {/* Side Panel lifecycle behavior */}
        <section className="settings-section">
          <div className="settings-section-title">Hành vi Side Panel</div>
          <div className="toggle-row">
            <label htmlFor="gp-auto-hide-switch" className="toggle-text" style={{ cursor: 'pointer' }}>
              <span className="toggle-label">Tự ẩn khi mở chat ngoài Project</span>
              <span className="meta-text">
                Tự đóng Side Panel khi chuyển sang chat không thuộc Project nào.
              </span>
            </label>
            <button
              id="gp-auto-hide-switch"
              type="button"
              role="switch"
              aria-checked={autoHideNonProject}
              aria-label="Tự ẩn khi mở chat ngoài Project"
              className="toggle-switch"
              onClick={() => onToggleAutoHideNonProject(!autoHideNonProject)}
            >
              <span className="toggle-thumb" />
            </button>
          </div>
        </section>

        {/* Checkpoint prompt template */}
        <section className="settings-section">
          <div className="settings-section-title">Mẫu lệnh Checkpoint</div>
          <textarea
            ref={promptRef}
            className="textarea"
            style={{ minHeight: 130, fontSize: 12.5 }}
            value={promptDraft}
            onChange={(e) => setPromptDraft(e.target.value)}
          />
          <div className="actions-row" style={{ justifyContent: 'space-between' }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void handleResetPrompt()}>
              <RotateCcw size={13} strokeWidth={1.75} />
              Khôi phục mặc định
            </button>
            <button
              type="button"
              className="btn btn-cta btn-sm"
              onClick={() => void onSaveCheckpointPrompt(promptDraft)}
            >
              Lưu
            </button>
          </div>
        </section>

        {/* Attachment cap */}
        <section className="settings-section">
          <div className="settings-section-title">Giới hạn tệp đính kèm</div>
          <div className="actions-row">
            <input
              className="input"
              type="number"
              min={1}
              max={20}
              style={{ width: 72, height: 32 }}
              value={capInput}
              onChange={(e) => setCapInput(e.target.value)}
            />
            <button type="button" className="btn btn-surface btn-sm" onClick={() => void handleSaveCap()}>
              Lưu
            </button>
            <span className="meta-text">Mặc định: 10 tệp</span>
          </div>
        </section>

        {/* Backup & Restore */}
        <section className="settings-section">
          <div className="settings-section-title">Sao lưu &amp; Khôi phục</div>

          {backupNotice && (
            <div className={`notice notice-${backupNotice.level}`}>
              <div>{backupNotice.text}</div>
            </div>
          )}

          <div className="actions-row">
            <button
              type="button"
              className="btn btn-surface btn-sm"
              style={{ flex: 1 }}
              onClick={() => void handleExportAll()}
              disabled={backupBusy}
            >
              <Download size={14} strokeWidth={1.75} />
              Xuất toàn bộ
            </button>
            <button
              type="button"
              className="btn btn-surface btn-sm"
              style={{ flex: 1 }}
              onClick={() => void handleExportProject()}
              disabled={backupBusy || !activeProjectId}
            >
              <Download size={14} strokeWidth={1.75} />
              Xuất project này
            </button>
          </div>

          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={(e) => void handlePickImportFile(e.target.files)}
          />
          <button
            type="button"
            className="btn btn-ghost btn-sm btn-block"
            style={{ border: '1px solid var(--border-subtle)' }}
            onClick={() => importInputRef.current?.click()}
            disabled={backupBusy}
          >
            <Upload size={14} strokeWidth={1.75} />
            Nhập bản sao lưu (.json)
          </button>

          {validation && !validation.ok && (
            <div className="notice notice-error">
              <div className="notice-title">
                <XCircle size={14} strokeWidth={1.75} />
                File sao lưu không hợp lệ
              </div>
              <div>{validation.error}</div>
            </div>
          )}

          {validation && validation.ok && (
            <div className="stack-sm">
              <div className="notice notice-info">
                <div className="notice-title">
                  {validation.summary.scope === 'all' ? 'Toàn bộ dữ liệu' : '1 project'} · {formatBytes(validation.summary.sizeBytes)}
                </div>
                <div className="meta-text">
                  {validation.summary.projectCount} project · {validation.summary.sourceCount} nguồn ({validation.summary.binaryCount} nhị phân) · {validation.summary.chatCount} chat
                </div>
              </div>

              <div className="radio-group">
                <label className="radio-card">
                  <input
                    type="radio"
                    name="import-mode"
                    checked={importMode === 'merge'}
                    onChange={() => {
                      setImportMode('merge');
                      setConfirmOverwrite(false);
                    }}
                  />
                  <div>
                    <div className="radio-title">Gộp (Merge)</div>
                    <div className="meta-text">Giữ dữ liệu cũ, tự đổi ID/tên nếu trùng.</div>
                  </div>
                </label>
                <label className="radio-card">
                  <input
                    type="radio"
                    name="import-mode"
                    checked={importMode === 'overwrite'}
                    onChange={() => setImportMode('overwrite')}
                  />
                  <div>
                    <div className="radio-title radio-title-danger">Ghi đè toàn bộ</div>
                    <div className="meta-text">Xóa toàn bộ dữ liệu hiện tại trước khi nhập.</div>
                  </div>
                </label>
              </div>

              {importMode === 'overwrite' && (
                <label className="notice notice-error" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={confirmOverwrite}
                    onChange={(e) => setConfirmOverwrite(e.target.checked)}
                  />
                  <span>Tôi hiểu dữ liệu hiện tại sẽ bị xóa vĩnh viễn.</span>
                </label>
              )}

              <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setValidation(null);
                    setConfirmOverwrite(false);
                  }}
                  disabled={backupBusy}
                >
                  Hủy
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${importMode === 'overwrite' ? 'btn-danger' : 'btn-cta'}`}
                  disabled={backupBusy || (importMode === 'overwrite' && !confirmOverwrite)}
                  onClick={() => void handleExecuteImport()}
                >
                  {backupBusy ? 'Đang khôi phục...' : 'Xác nhận khôi phục'}
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Diagnostics (collapsible) */}
        <section className="settings-section">
          <button
            type="button"
            className="collapse-trigger"
            aria-expanded={diagOpen}
            onClick={() => setDiagOpen((v) => !v)}
          >
            <span>Chẩn đoán kết nối Gemini</span>
            {diagOpen ? <ChevronDown size={15} strokeWidth={1.75} /> : <ChevronRight size={15} strokeWidth={1.75} />}
          </button>

          {diagOpen && (
            <div className="stack-sm" style={{ marginTop: 4 }}>
              <div className="actions-row">
                <button
                  type="button"
                  className="btn btn-surface btn-sm"
                  style={{ flex: 1 }}
                  onClick={() => void handleCheckHealth()}
                  disabled={checkingHealth}
                >
                  <Activity size={14} strokeWidth={1.75} />
                  {checkingHealth ? 'Đang kiểm tra...' : 'Kiểm tra kết nối'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void handleDiag()}
                  disabled={copying}
                >
                  <Copy size={14} strokeWidth={1.75} />
                  {copying ? 'Đang lấy...' : 'Copy DOM Diagnostic'}
                </button>
              </div>

              {healthResp && (
                !healthResp.ok && !healthResp.report ? (
                  <div className="notice notice-error">
                    <div className="notice-row">
                      <XCircle size={14} strokeWidth={1.75} style={{ flexShrink: 0 }} />
                      <span>{healthResp.error}</span>
                    </div>
                  </div>
                ) : healthResp.report ? (
                  <div className="health-list">
                    <div className="health-row">
                      <CheckCircle2 size={14} strokeWidth={1.75} style={{ color: 'var(--status-success)', flexShrink: 0, marginTop: 2 }} />
                      <div>
                        <div className="health-label">Tab Gemini</div>
                        <div className="meta-text">
                          {healthResp.report.sanitizedPathname} · Shadow DOM: {healthResp.report.shadowRootCount}
                        </div>
                      </div>
                    </div>
                    {(
                      [
                        ['Composer', healthResp.report.composer],
                        ['File Input (tài liệu)', healthResp.report.docFileInput],
                        ['File Input (ảnh)', healthResp.report.mediaFileInput],
                        ['Dropzone', healthResp.report.dropzone],
                        ['Responses', healthResp.report.responseContainer],
                        ['Action bar', healthResp.report.actionBar],
                      ] as const
                    ).map(([label, item]) => (
                      <div className="health-row" key={label}>
                        <HealthIcon status={item.status} />
                        <div>
                          <div className="health-label">{label}</div>
                          <div className="meta-text">{item.detail}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null
              )}

              <div>
                <button
                  type="button"
                  className="collapse-trigger"
                  aria-expanded={logsOpen}
                  onClick={() => setLogsOpen((v) => !v)}
                >
                  <span>Nhật ký ({logs.length})</span>
                  {logsOpen ? <ChevronDown size={14} strokeWidth={1.75} /> : <ChevronRight size={14} strokeWidth={1.75} />}
                </button>
                {logsOpen && (
                  <div className="stack-sm" style={{ marginTop: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        className="quiet-link"
                        onClick={() => void onClearLogs()}
                        disabled={logs.length === 0}
                      >
                        <Trash2 size={12} strokeWidth={1.75} />
                        Xóa log
                      </button>
                    </div>
                    {logs.length === 0 ? (
                      <div className="empty-state" style={{ padding: 10 }}>
                        Chưa có nhật ký.
                      </div>
                    ) : (
                      <div className="log-list">
                        {[...logs].reverse().map((entry) => (
                          <div className="log-item" key={entry.id}>
                            <div className="log-top">
                              <span className={`log-dot dot-${entry.level}`} />
                              <span className="log-time">{formatTime(entry.timestamp)}</span>
                              <span className="log-msg">{entry.message}</span>
                            </div>
                            {entry.detail && <div className="log-detail">{entry.detail}</div>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
