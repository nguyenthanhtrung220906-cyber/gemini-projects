export type LogLevel = 'info' | 'success' | 'warn' | 'error';

export interface StatusLogEntry {
  id: string;
  timestamp: number;
  level: LogLevel;
  message: string;
  detail?: string;
}

export type InjectionStrategy = 'file-input' | 'drag-drop' | 'clipboard-paste' | 'fallback';

export interface SerializedContextFile {
  name: string;
  mimeType: string;
  content: string;
  encoding: 'utf-8' | 'base64';
}

export interface InjectionAttempt {
  strategy: InjectionStrategy;
  ok: boolean;
  detail: string;
}

export interface InjectionResult {
  ok: boolean;
  strategy: InjectionStrategy;
  chipDetected: boolean;
  attempts: InjectionAttempt[];
  reason?: string;
}

export type PendingSessionStatus =
  | 'navigating'
  | 'injecting'
  | 'awaiting_first_message'
  | 'captured'
  | 'failed'
  | 'expired';

export interface PendingCaptureSession {
  sessionId: string;
  pendingProjectId: string;
  projectName: string;
  tabId: number;
  createdAt: number;
  expiresAt: number;
  status: PendingSessionStatus;
  capturedUrl?: string;
  capturedChatId?: string;
  capturedTitle?: string;
}

export interface CapturedChatRecord {
  id: string;
  projectId: string;
  chatId: string;
  url: string;
  title: string;
  capturedAt: number;
}

export interface ChatTitleUpdateItem {
  id: string;
  projectId: string;
  chatId: string;
  title: string;
}

export interface SidebarChatTitleEntry {
  chatId: string;
  title: string;
}

export type ReadSidebarTitlesResponse =
  | { ok: true; entries: SidebarChatTitleEntry[]; skippedTyping: boolean; linkCount: number }
  | { ok: false; error?: string };

export interface SyncSidebarTitlesResponse {
  ok: boolean;
  updatedCount?: number;
  linkCount?: number;
  throttled?: boolean;
}

export interface PendingCheckpointDraft {
  id: string;
  markdown: string;
  suggestedFilename: string;
  source: 'inline' | 'latest' | 'manual';
  createdAt: number;
}

export interface DiagnosticElementInfo {
  tag: string;
  id: string;
  className: string;
  role: string;
  ariaLabel: string;
  contentEditable: string;
  dataTestId: string;
  matTooltip: string;
  inShadowRoot: boolean;
  ancestorChain: string[];
}

export interface DiagnosticFileInputInfo {
  id: string;
  className: string;
  accept: string;
  multiple: boolean;
  parentTag: string;
  inShadowRoot: boolean;
}

export interface DiagnosticDropzoneInfo {
  tag: string;
  id: string;
  className: string;
  attributes: string[];
  inShadowRoot: boolean;
}

export interface DiagnosticActionBarInfo {
  tag: string;
  id: string;
  className: string;
  dataTestId: string;
  ancestorChain: string[];
  buttons: Array<{
    tag: string;
    role: string;
    ariaLabel: string;
    dataTestId: string;
    matTooltip: string;
  }>;
}

export interface DiagnosticCodeBlockInfo {
  tag: string;
  className: string;
  languageClasses: string[];
  childTags: string[];
  headerClassName: string;
  ancestorChain: string[];
}

export interface DomDiagnosticSnapshot {
  timestamp: string;
  sanitizedPathname: string;
  composerCandidates: DiagnosticElementInfo[];
  fileInputs: DiagnosticFileInputInfo[];
  dropzoneCandidates: DiagnosticDropzoneInfo[];
  uploadButtonCandidates: DiagnosticElementInfo[];
  attachmentPreviewCandidates: DiagnosticElementInfo[];
  responseCandidates: DiagnosticElementInfo[];
  responseActionBarCandidates: DiagnosticActionBarInfo[];
  codeBlockCandidates: DiagnosticCodeBlockInfo[];
  customElementsInInputArea: string[];
  shadowRootCount: number;
}

export interface RuntimeStateSnapshot {
  logs: StatusLogEntry[];
  pendingSession: PendingCaptureSession | null;
  lastResult: InjectionResult | null;
  pendingCheckpointDraft: PendingCheckpointDraft | null;
  activeTabId: number | null;
  activeTabRoute: string | null;
  activeTabChatId: string | null;
  activeTabIsGemini: boolean;
}

export type ActiveGeminiChatResponse =
  | { ok: true; chatId: string; url: string; title: string }
  | { ok: false; error: string };

export type PromptInsertResponse = { ok: boolean; reason?: string };

export type LatestResponseCaptureResult =
  | { ok: true; markdown: string; responseCount: number }
  | { ok: false; error: string };

export interface HealthCheckItem {
  ok: boolean;
  status: 'ok' | 'warn' | 'error';
  detail: string;
}

export interface AdapterHealthReport {
  composer: HealthCheckItem;
  docFileInput: HealthCheckItem;
  mediaFileInput: HealthCheckItem;
  dropzone: HealthCheckItem;
  responseContainer: HealthCheckItem;
  actionBar: HealthCheckItem;
  shadowRootCount: number;
  sanitizedPathname: string;
}

export interface GeminiHealthCheckResponse {
  ok: boolean;
  isGeminiTab: boolean;
  contentScriptConnected: boolean;
  sanitizedPathname?: string;
  report?: AdapterHealthReport;
  error?: string;
}

export interface GeminiTypography {
  fontFamily: string;
  fontSize: string;
}

export type GeminiTypographyResponse =
  | { ok: true; typography: GeminiTypography }
  | { ok: false };

export type ExtensionMessage =
  | { type: 'PING' }
  | {
      type: 'START_PROJECT_CHAT';
      projectId: string;
      projectName: string;
      files: SerializedContextFile[];
    }
  | {
      type: 'INJECT_CONTEXT_FILES';
      sessionId: string;
      files: SerializedContextFile[];
    }
  | { type: 'GET_DOM_DIAGNOSTIC' }
  | { type: 'CHECK_ADAPTER_HEALTH' }
  | { type: 'GET_GEMINI_TYPOGRAPHY' }
  | {
      type: 'ACTIVE_TAB_CHANGED';
      tabId: number | null;
      route: string | null;
      chatId: string | null;
      isGemini: boolean;
    }
  | { type: 'GET_CHAT_TITLE'; chatId?: string }
  | { type: 'READ_SIDEBAR_CHAT_TITLES' }
  | { type: 'SYNC_SIDEBAR_CHAT_TITLES' }
  | { type: 'CHAT_TITLES_UPDATED'; updates: ChatTitleUpdateItem[] }
  | { type: 'GET_ACTIVE_GEMINI_CHAT' }
  | { type: 'INSERT_CHECKPOINT_PROMPT'; prompt: string }
  | { type: 'CAPTURE_LATEST_RESPONSE' }
  | { type: 'INLINE_CHECKPOINT_CAPTURED'; markdown: string; url: string }
  | { type: 'CHECKPOINT_DRAFT_READY'; draft: PendingCheckpointDraft }
  | { type: 'CLEAR_CHECKPOINT_DRAFT' }
  | { type: 'URL_CHANGED'; url: string }
  | { type: 'GET_RUNTIME_STATE' }
  | { type: 'CLEAR_LOGS' }
  | { type: 'OPEN_OR_FOCUS_URL'; url: string }
  | { type: 'LOG_EVENT'; entry: StatusLogEntry }
  | { type: 'SESSION_UPDATED'; session: PendingCaptureSession | null }
  | { type: 'CHAT_CAPTURED'; chat: CapturedChatRecord }
  | { type: 'INJECTION_FINISHED'; result: InjectionResult };
