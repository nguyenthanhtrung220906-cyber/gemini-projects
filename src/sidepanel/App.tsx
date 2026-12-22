import { Plus, Settings, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BUNDLE_FILENAME,
  compileProjectContext,
  serializeCompiledContext,
} from '../core/bundler';
import { DEFAULT_CHECKPOINT_PROMPT, formatCheckpointFilename } from '../core/checkpointPrompt';
import { parseUploadedFile } from '../core/fileParser';
import type { ProjectChatRecord, ProjectRecord, SourceCategory, SourceRecord } from '../db/database';
import {
  addSource,
  createProject,
  DEFAULT_MAX_ATTACHMENTS,
  deleteProject,
  deleteProjectChat,
  deleteSource,
  findChatOwnerProjectId,
  getActiveProjectId,
  getCheckpointPrompt,
  getMaxAttachments,
  listProjectChats,
  listProjects,
  listSources,
  moveSourceCategory,
  renameProjectChat,
  resetCheckpointPrompt,
  saveCheckpointWithRollingArchive,
  setActiveProjectId,
  setCheckpointPrompt,
  setMaxAttachments,
  toggleSourceEnabled,
  updateProject,
  upsertProjectChat,
} from '../db/repository';
import {
  DEFAULT_AUTO_HIDE_NON_PROJECT,
  evaluateSidePanelRouteChange,
  STORAGE_AUTO_HIDE_KEY,
} from '../shared/sidePanelLifecycle';
import type {
  ActiveGeminiChatResponse,
  ExtensionMessage,
  GeminiTypographyResponse,
  InjectionResult,
  LatestResponseCaptureResult,
  PendingCaptureSession,
  PendingCheckpointDraft,
  PromptInsertResponse,
  RuntimeStateSnapshot,
  StatusLogEntry,
} from '../shared/types';
import ChatsTab from './components/ChatsTab';
import GeminiSparkleIcon from './components/GeminiSparkleIcon';
import ProjectModal from './components/ProjectModal';
import ProjectSwitcher from './components/ProjectSwitcher';
import SaveCheckpointModal from './components/SaveCheckpointModal';
import SettingsView, { type ThemePreference } from './components/SettingsView';
import SourcePreviewModal from './components/SourcePreviewModal';
import SourcesTab from './components/SourcesTab';

type ActiveTab = 'chats' | 'sources';

const STORAGE_THEME_KEY = 'gp_theme';

function resolveTheme(pref: ThemePreference): 'light' | 'dark' {
  if (pref === 'dark' || pref === 'light') return pref;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function readInitialThemePreference(): ThemePreference {
  try {
    const saved = localStorage.getItem(STORAGE_THEME_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    // Ignore storage errors.
  }
  return 'light';
}

export default function App() {
  const [themePref, setThemePref] = useState<ThemePreference>(readInitialThemePreference);
  const [autoHideNonProject, setAutoHideNonProject] = useState<boolean>(DEFAULT_AUTO_HIDE_NON_PROJECT);
  const [loading, setLoading] = useState(true);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [activeProjectId, setActiveProjectIdState] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('chats');
  const [sources, setSources] = useState<SourceRecord[]>([]);
  const [chats, setChats] = useState<ProjectChatRecord[]>([]);
  const [maxAttachments, setMaxAttachmentsState] = useState<number>(DEFAULT_MAX_ATTACHMENTS);
  const [checkpointPrompt, setCheckpointPromptState] = useState<string>(DEFAULT_CHECKPOINT_PROMPT);

  // Runtime state from background worker
  const [logs, setLogs] = useState<StatusLogEntry[]>([]);
  const [pendingSession, setPendingSession] = useState<PendingCaptureSession | null>(null);
  const [lastResult, setLastResult] = useState<InjectionResult | null>(null);
  const [activeTabChatId, setActiveTabChatId] = useState<string | null>(null);

  // Transient UI state
  const [uploading, setUploading] = useState(false);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const [startingChat, setStartingChat] = useState(false);
  const [linkingActive, setLinkingActive] = useState(false);
  const [insertingPrompt, setInsertingPrompt] = useState(false);
  const [capturingLatest, setCapturingLatest] = useState(false);
  const [toast, setToast] = useState<{ level: 'info' | 'error'; text: string } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Views & modals
  const [viewMode, setViewMode] = useState<'main' | 'settings'>('main');
  const [focusPromptSection, setFocusPromptSection] = useState(false);
  const [projectModal, setProjectModal] = useState<'create' | 'edit' | null>(null);
  const [previewSource, setPreviewSource] = useState<SourceRecord | null>(null);
  const [showBundlePreview, setShowBundlePreview] = useState(false);
  const [checkpointDraft, setCheckpointDraft] = useState<PendingCheckpointDraft | null>(null);

  // Refs to keep background IPC listeners stable without re-fetching runtime state on project switches.
  const activeProjectIdRef = useRef<string | null>(activeProjectId);
  const pendingSessionRef = useRef<PendingCaptureSession | null>(pendingSession);
  const startingChatRef = useRef<boolean>(startingChat);
  const autoHideRef = useRef<boolean>(autoHideNonProject);
  const panelTabIdRef = useRef<number | null>(null);
  const trackedRouteRef = useRef<string | null>(null);
  const routeEvalSeqRef = useRef(0);
  const typographySyncedRef = useRef(false);
  const lastSidebarSyncRef = useRef(0);

  useEffect(() => {
    activeProjectIdRef.current = activeProjectId;
  }, [activeProjectId]);

  useEffect(() => {
    pendingSessionRef.current = pendingSession;
  }, [pendingSession]);

  useEffect(() => {
    startingChatRef.current = startingChat;
  }, [startingChat]);

  useEffect(() => {
    autoHideRef.current = autoHideNonProject;
  }, [autoHideNonProject]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? null,
    [projects, activeProjectId],
  );

  const compiled = useMemo(() => {
    const fallbackProject: ProjectRecord = activeProject ?? {
      id: '',
      name: '',
      instructions: '',
      createdAt: 0,
      updatedAt: 0,
    };
    return compileProjectContext(fallbackProject, sources, maxAttachments);
  }, [activeProject, sources, maxAttachments]);

  const activeCheckpointCount = useMemo(
    () => sources.filter((s) => s.category === 'checkpoint' && s.enabled).length,
    [sources],
  );

  const showToast = useCallback((text: string, level: 'info' | 'error' = 'info') => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ level, text });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3000);
  }, []);

  // Theme sync (localStorage for zero-flicker pre-paint + chrome.storage.local for extension persistence)
  useEffect(() => {
    const apply = () => {
      document.documentElement.setAttribute('data-theme', resolveTheme(themePref));
    };
    apply();

    if (themePref === 'system' && window.matchMedia) {
      const mql = window.matchMedia('(prefers-color-scheme: dark)');
      mql.addEventListener('change', apply);
      return () => mql.removeEventListener('change', apply);
    }
    return undefined;
  }, [themePref]);

  useEffect(() => {
    chrome.storage?.local
      .get([STORAGE_THEME_KEY, STORAGE_AUTO_HIDE_KEY])
      .then((data) => {
        const saved = data[STORAGE_THEME_KEY];
        if (saved === 'dark' || saved === 'light' || saved === 'system') {
          setThemePref(saved);
          try {
            localStorage.setItem(STORAGE_THEME_KEY, saved);
          } catch {
            // Ignore.
          }
        }
        if (typeof data[STORAGE_AUTO_HIDE_KEY] === 'boolean') {
          setAutoHideNonProject(data[STORAGE_AUTO_HIDE_KEY]);
          autoHideRef.current = data[STORAGE_AUTO_HIDE_KEY];
        }
      })
      .catch(() => {});
  }, []);

  const handleToggleAutoHideNonProject = useCallback((enabled: boolean) => {
    setAutoHideNonProject(enabled);
    autoHideRef.current = enabled;
    chrome.storage?.local.set({ [STORAGE_AUTO_HIDE_KEY]: enabled }).catch(() => {});
  }, []);

  const handleChangeTheme = useCallback((next: ThemePreference) => {
    setThemePref(next);
    try {
      localStorage.setItem(STORAGE_THEME_KEY, next);
    } catch {
      // Ignore.
    }
    chrome.storage?.local.set({ [STORAGE_THEME_KEY]: next }).catch(() => {});
  }, []);

  // One-time read-only font sync with active Gemini tab (at most once per Side Panel session)
  useEffect(() => {
    if (typographySyncedRef.current) return;
    typographySyncedRef.current = true;
    chrome.runtime
      .sendMessage({ type: 'GET_GEMINI_TYPOGRAPHY' } satisfies ExtensionMessage)
      .then((resp: GeminiTypographyResponse | undefined) => {
        if (resp?.ok && resp.typography.fontFamily) {
          document.documentElement.style.setProperty('--font-sans', resp.typography.fontFamily);
        }
      })
      .catch(() => {});
  }, []);

  const loadProjectsAndSelection = useCallback(async (preferredId?: string | null) => {
    const [list, storedActiveId, cap, promptTpl] = await Promise.all([
      listProjects(),
      getActiveProjectId(),
      getMaxAttachments(),
      getCheckpointPrompt(),
    ]);
    setProjects(list);
    setMaxAttachmentsState(cap);
    setCheckpointPromptState(promptTpl);

    const candidate =
      preferredId !== undefined ? preferredId : (activeProjectIdRef.current ?? storedActiveId);
    const chosen = list.find((p) => p.id === candidate)?.id ?? list[0]?.id ?? null;
    setActiveProjectIdState(chosen);
    activeProjectIdRef.current = chosen;
    await setActiveProjectId(chosen);
  }, []);

  const loadProjectDetails = useCallback(async (projectId: string | null) => {
    if (!projectId) {
      setSources([]);
      setChats([]);
      return;
    }
    const [srcList, chatList] = await Promise.all([
      listSources(projectId),
      listProjectChats(projectId),
    ]);
    setSources(srcList);
    setChats(chatList);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        await loadProjectsAndSelection();
      } finally {
        setLoading(false);
      }
    })();
  }, [loadProjectsAndSelection]);

  useEffect(() => {
    void loadProjectDetails(activeProjectId);
  }, [activeProjectId, loadProjectDetails]);

  const handleRouteTransition = useCallback(
    async (info: {
      tabId: number | null;
      route: string | null;
      chatId: string | null;
      isGemini: boolean;
      sessionOverride?: PendingCaptureSession | null;
    }) => {
      const seq = ++routeEvalSeqRef.current;

      if (panelTabIdRef.current === null && info.isGemini && info.tabId !== null) {
        panelTabIdRef.current = info.tabId;
      }

      const linkedProjectId = info.chatId
        ? await findChatOwnerProjectId(info.chatId, activeProjectIdRef.current)
        : null;

      // Discard stale async lookup if a newer navigation event already arrived.
      if (seq !== routeEvalSeqRef.current) {
        return;
      }

      const decision = evaluateSidePanelRouteChange({
        autoHideEnabled: autoHideRef.current,
        panelTabId: panelTabIdRef.current,
        previousRoute: trackedRouteRef.current,
        nextTabId: info.tabId,
        nextRoute: info.route,
        nextChatId: info.chatId,
        isGemini: info.isGemini,
        linkedProjectId,
        activeProjectId: activeProjectIdRef.current,
        pendingSession:
          info.sessionOverride !== undefined ? info.sessionOverride : pendingSessionRef.current,
        isStartingNewChat: startingChatRef.current,
      });

      trackedRouteRef.current = decision.nextTrackedRoute;

      if (decision.action === 'switch_project' && decision.targetProjectId) {
        setActiveProjectIdState(decision.targetProjectId);
        activeProjectIdRef.current = decision.targetProjectId;
        void setActiveProjectId(decision.targetProjectId);
      } else if (decision.action === 'close') {
        window.close();
      }
    },
    [],
  );

  // Hydrate runtime state & subscribe to live background events (zero polling, single subscription)
  useEffect(() => {
    chrome.runtime
      .sendMessage({ type: 'GET_RUNTIME_STATE' } satisfies ExtensionMessage)
      .then((resp: RuntimeStateSnapshot | undefined) => {
        if (!resp) return;
        if (Array.isArray(resp.logs)) setLogs(resp.logs);
        const session = resp.pendingSession ?? null;
        setPendingSession(session);
        pendingSessionRef.current = session;
        setLastResult(resp.lastResult ?? null);
        setActiveTabChatId(resp.activeTabChatId ?? null);
        if (resp.pendingCheckpointDraft) {
          setCheckpointDraft(resp.pendingCheckpointDraft);
        }
        void handleRouteTransition({
          tabId: resp.activeTabId ?? null,
          route: resp.activeTabRoute ?? null,
          chatId: resp.activeTabChatId ?? null,
          isGemini: Boolean(resp.activeTabIsGemini),
          sessionOverride: session,
        });
      })
      .catch(() => {});

    const listener = (message: ExtensionMessage) => {
      if (message.type === 'LOG_EVENT') {
        setLogs((prev) => {
          if (prev.some((item) => item.id === message.entry.id)) return prev;
          return [...prev, message.entry].slice(-100);
        });
      } else if (message.type === 'SESSION_UPDATED') {
        setPendingSession(message.session);
        pendingSessionRef.current = message.session;
      } else if (message.type === 'INJECTION_FINISHED') {
        setLastResult(message.result);
      } else if (message.type === 'CHECKPOINT_DRAFT_READY') {
        setCheckpointDraft(message.draft);
      } else if (message.type === 'ACTIVE_TAB_CHANGED') {
        if (
          panelTabIdRef.current === null ||
          message.tabId === null ||
          message.tabId === panelTabIdRef.current
        ) {
          setActiveTabChatId(message.chatId);
        }
        void handleRouteTransition({
          tabId: message.tabId,
          route: message.route,
          chatId: message.chatId,
          isGemini: message.isGemini,
        });
      } else if (message.type === 'CHAT_CAPTURED') {
        const currentProjId = activeProjectIdRef.current;
        if (message.chat.projectId === currentProjId) {
          void loadProjectDetails(currentProjId);
        }
        showToast(`Đã lưu "${message.chat.title}"`);
      } else if (message.type === 'CHAT_TITLES_UPDATED') {
        const currentProjId = activeProjectIdRef.current;
        if (currentProjId && message.updates.some((u) => u.projectId === currentProjId)) {
          void loadProjectDetails(currentProjId);
        }
      }
    };

    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, [handleRouteTransition, loadProjectDetails, showToast]);

  // Passive one-shot sidebar title sync when Chats tab opens (throttled >= 15s)
  useEffect(() => {
    if (viewMode !== 'main' || activeTab !== 'chats') return;
    const nowMs = Date.now();
    if (nowMs - lastSidebarSyncRef.current < 15_000) return;
    lastSidebarSyncRef.current = nowMs;
    chrome.runtime
      .sendMessage({ type: 'SYNC_SIDEBAR_CHAT_TITLES' } satisfies ExtensionMessage)
      .catch(() => {});
  }, [viewMode, activeTab]);

  // Countdown tick while waiting for first message
  useEffect(() => {
    if (pendingSession?.status !== 'awaiting_first_message') return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pendingSession?.status]);

  // Escape closes modals or leaves Settings view
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showBundlePreview) {
        setShowBundlePreview(false);
      } else if (previewSource) {
        setPreviewSource(null);
      } else if (projectModal) {
        setProjectModal(null);
      } else if (checkpointDraft) {
        setCheckpointDraft(null);
        chrome.runtime.sendMessage({ type: 'CLEAR_CHECKPOINT_DRAFT' } satisfies ExtensionMessage).catch(() => {});
      } else if (viewMode === 'settings') {
        setViewMode('main');
        setFocusPromptSection(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showBundlePreview, previewSource, projectModal, checkpointDraft, viewMode]);

  const handleSelectProject = async (id: string) => {
    setActiveProjectIdState(id);
    setUploadErrors([]);
    await setActiveProjectId(id);
  };

  const handleSaveProject = async (data: { name: string; instructions: string }) => {
    if (projectModal === 'create') {
      const created = await createProject(data);
      await loadProjectsAndSelection(created.id);
      showToast(`Đã tạo "${created.name}"`);
    } else if (projectModal === 'edit' && activeProject) {
      const updated = await updateProject(activeProject.id, data);
      await loadProjectsAndSelection(activeProject.id);
      if (updated) {
        showToast('Đã lưu thay đổi');
      }
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    await deleteProject(projectId);
    await loadProjectsAndSelection(null);
    showToast('Đã xóa project');
  };

  const handleUploadFiles = async (files: File[], targetCategory: SourceCategory) => {
    if (!activeProject) return;
    setUploading(true);
    const errors: string[] = [];
    let addedCount = 0;

    try {
      for (const file of files) {
        const parsed = await parseUploadedFile(file);
        if (!parsed.ok) {
          errors.push(parsed.error);
          continue;
        }
        await addSource({
          projectId: activeProject.id,
          name: parsed.name,
          category: targetCategory,
          kind: parsed.kind,
          mimeType: parsed.mimeType,
          size: parsed.size,
          enabled: true,
          extractedText: parsed.extractedText,
          blob: parsed.blob,
        });
        addedCount += 1;
      }

      setUploadErrors(errors);
      await loadProjectDetails(activeProject.id);
      if (addedCount > 0) {
        showToast(`Đã thêm ${addedCount} tệp`);
      }
    } finally {
      setUploading(false);
    }
  };

  const handleToggleSource = async (sourceId: string, enabled: boolean) => {
    if (!activeProject) return;
    await toggleSourceEnabled(sourceId, enabled);
    await loadProjectDetails(activeProject.id);
  };

  const handleMoveCategory = async (sourceId: string, nextCategory: SourceCategory) => {
    if (!activeProject) return;
    await moveSourceCategory(sourceId, nextCategory);
    await loadProjectDetails(activeProject.id);
  };

  const handleDeleteSource = async (sourceId: string) => {
    if (!activeProject) return;
    await deleteSource(sourceId);
    await loadProjectDetails(activeProject.id);
    showToast('Đã xóa tệp');
  };

  const handleStartNewChat = async () => {
    if (!activeProject || startingChat) return;
    startingChatRef.current = true;
    setStartingChat(true);

    try {
      const files = await serializeCompiledContext(compiled);
      const result = (await chrome.runtime.sendMessage({
        type: 'START_PROJECT_CHAT',
        projectId: activeProject.id,
        projectName: activeProject.name,
        files,
      } satisfies ExtensionMessage)) as InjectionResult;

      setLastResult(result);
      if (files.length === 0) {
        showToast('Đã mở cuộc trò chuyện mới');
      } else if (result.ok) {
        showToast(`Đã đính kèm ${files.length} tệp`);
      } else {
        showToast('Chưa tự đính kèm được tệp', 'error');
      }
    } catch (err) {
      showToast(`Lỗi: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      startingChatRef.current = false;
      setStartingChat(false);
    }
  };

  const handleLinkActiveChat = async () => {
    if (!activeProject || linkingActive) return;
    setLinkingActive(true);
    try {
      const resp = (await chrome.runtime.sendMessage({
        type: 'GET_ACTIVE_GEMINI_CHAT',
      } satisfies ExtensionMessage)) as ActiveGeminiChatResponse;

      if (!resp?.ok) {
        showToast(resp?.error ?? 'Không thể gắn tab hiện tại', 'error');
        return;
      }

      const { created, record } = await upsertProjectChat({
        projectId: activeProject.id,
        chatId: resp.chatId,
        url: resp.url,
        title: resp.title,
      });
      await loadProjectDetails(activeProject.id);
      showToast(created ? `Đã gắn "${record.title}"` : `Đã cập nhật "${record.title}"`);
    } finally {
      setLinkingActive(false);
    }
  };

  const handleInsertCheckpointPrompt = async () => {
    if (insertingPrompt) return;
    setInsertingPrompt(true);
    try {
      const resp = (await chrome.runtime.sendMessage({
        type: 'INSERT_CHECKPOINT_PROMPT',
        prompt: checkpointPrompt,
      } satisfies ExtensionMessage)) as PromptInsertResponse;

      if (resp?.ok) {
        showToast('Đã chèn lệnh Checkpoint');
      } else {
        showToast(resp?.reason ?? 'Không thể chèn lệnh', 'error');
      }
    } finally {
      setInsertingPrompt(false);
    }
  };

  const handleCaptureLatestResponse = async () => {
    if (capturingLatest) return;
    setCapturingLatest(true);
    try {
      const resp = (await chrome.runtime.sendMessage({
        type: 'CAPTURE_LATEST_RESPONSE',
      } satisfies ExtensionMessage)) as LatestResponseCaptureResult;

      if (!resp?.ok) {
        showToast(resp?.error ?? 'Chưa lấy được phản hồi mới nhất', 'error');
        return;
      }

      setCheckpointDraft({
        id: `latest_${Date.now()}`,
        markdown: resp.markdown,
        suggestedFilename: formatCheckpointFilename(),
        source: 'latest',
        createdAt: Date.now(),
      });
    } finally {
      setCapturingLatest(false);
    }
  };

  const handleOpenManualCheckpoint = () => {
    setCheckpointDraft({
      id: `manual_${Date.now()}`,
      markdown: '',
      suggestedFilename: formatCheckpointFilename(),
      source: 'manual',
      createdAt: Date.now(),
    });
  };

  const handleCloseCheckpointDraft = () => {
    setCheckpointDraft(null);
    chrome.runtime.sendMessage({ type: 'CLEAR_CHECKPOINT_DRAFT' } satisfies ExtensionMessage).catch(() => {});
  };

  const handleConfirmSaveCheckpoint = async (filename: string, markdown: string) => {
    if (!activeProject) return;

    const prevActiveCount = activeCheckpointCount;
    await saveCheckpointWithRollingArchive(activeProject.id, filename, markdown);
    chrome.runtime.sendMessage({ type: 'CLEAR_CHECKPOINT_DRAFT' } satisfies ExtensionMessage).catch(() => {});
    setCheckpointDraft(null);
    await loadProjectDetails(activeProject.id);
    setActiveTab('sources');

    showToast(
      prevActiveCount > 0
        ? `Đã lưu · lưu trữ ${prevActiveCount} bản cũ`
        : `Đã lưu "${filename}"`,
    );
  };

  const handleOpenChat = (url: string) => {
    chrome.runtime.sendMessage({ type: 'OPEN_OR_FOCUS_URL', url } satisfies ExtensionMessage).catch(() => {});
  };

  const handleRenameChat = async (id: string, title: string) => {
    if (!activeProject) return;
    await renameProjectChat(id, title);
    await loadProjectDetails(activeProject.id);
  };

  const handleDeleteChat = async (id: string) => {
    if (!activeProject) return;
    await deleteProjectChat(id);
    await loadProjectDetails(activeProject.id);
    showToast('Đã gỡ khỏi project');
  };

  const handleDownloadBundle = () => {
    if (!compiled.hasBundle) return;
    const shards = compiled.bundleShards;
    shards.forEach((shard, index) => {
      window.setTimeout(() => {
        const blob = new Blob([shard.markdown], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = shard.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      }, index * 120);
    });
  };

  const handleCopyBundle = async () => {
    if (!compiled.hasBundle) return;
    await navigator.clipboard.writeText(compiled.bundleMarkdown).catch(() => {});
    showToast('Đã copy bundle');
  };

  const handleCopyDiagnostic = async () => {
    const resp = (await chrome.runtime.sendMessage({
      type: 'GET_DOM_DIAGNOSTIC',
    } satisfies ExtensionMessage)) as { ok: boolean; snapshot?: unknown; error?: string } | undefined;

    if (!resp?.ok || !resp.snapshot) {
      showToast(resp?.error ?? 'Hãy mở tab gemini.google.com', 'error');
      return;
    }

    await navigator.clipboard.writeText(JSON.stringify(resp.snapshot, null, 2));
    showToast('Đã copy DOM Diagnostic');
  };

  const handleUpdateMaxAttachments = async (limit: number) => {
    const saved = await setMaxAttachments(limit);
    setMaxAttachmentsState(saved);
    showToast(`Giới hạn: ${saved} tệp`);
  };

  const handleSaveCheckpointPrompt = async (prompt: string) => {
    const saved = await setCheckpointPrompt(prompt);
    setCheckpointPromptState(saved);
    showToast('Đã lưu mẫu lệnh');
  };

  const handleResetCheckpointPrompt = async () => {
    const reset = await resetCheckpointPrompt();
    setCheckpointPromptState(reset);
    showToast('Đã khôi phục mặc định');
    return reset;
  };

  const handleClearLogs = async () => {
    await chrome.runtime.sendMessage({ type: 'CLEAR_LOGS' } satisfies ExtensionMessage).catch(() => {});
    setLogs([]);
  };

  const draftSourceLabel =
    checkpointDraft?.source === 'inline'
      ? 'Nút Checkpoint trên Gemini'
      : checkpointDraft?.source === 'latest'
        ? 'Phản hồi mới nhất'
        : 'Dán thủ công';

  if (viewMode === 'settings') {
    return (
      <>
        <SettingsView
          themePreference={themePref}
          autoHideNonProject={autoHideNonProject}
          activeProjectId={activeProjectId}
          activeProjectName={activeProject?.name ?? null}
          maxAttachments={maxAttachments}
          checkpointPrompt={checkpointPrompt}
          logs={logs}
          onChangeTheme={handleChangeTheme}
          onToggleAutoHideNonProject={handleToggleAutoHideNonProject}
          onUpdateMaxAttachments={handleUpdateMaxAttachments}
          onSaveCheckpointPrompt={handleSaveCheckpointPrompt}
          onResetCheckpointPrompt={handleResetCheckpointPrompt}
          onBackupImported={async (msg) => {
            await loadProjectsAndSelection();
            showToast(msg);
          }}
          onCopyDiagnostic={handleCopyDiagnostic}
          onClearLogs={handleClearLogs}
          onBack={() => {
            setViewMode('main');
            setFocusPromptSection(false);
          }}
          focusPromptSection={focusPromptSection}
        />
        {toast && <div className={`toast ${toast.level === 'error' ? 'toast-error' : ''}`}>{toast.text}</div>}
      </>
    );
  }

  return (
    <div className="app">
      {/* Compact 48px single-row header (max 2 ghost icon buttons on right) */}
      <header className="app-header">
        {projects.length === 0 ? (
          <span className="header-empty-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <GeminiSparkleIcon size={17} />
            <span>Projects</span>
          </span>
        ) : (
          <ProjectSwitcher
            projects={projects}
            activeProjectId={activeProjectId}
            onSelect={(id) => void handleSelectProject(id)}
            onCreate={() => setProjectModal('create')}
          />
        )}

        <div className="header-actions">
          {projects.length > 0 && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => setProjectModal('edit')}
              disabled={!activeProject}
              title="Cài đặt project"
              aria-label="Cài đặt project"
            >
              <SlidersHorizontal size={16} strokeWidth={1.75} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={() => {
              setFocusPromptSection(false);
              setViewMode('settings');
            }}
            title="Cài đặt ứng dụng"
            aria-label="Cài đặt ứng dụng"
          >
            <Settings size={16} strokeWidth={1.75} />
          </button>
        </div>
      </header>

      {loading ? (
        <div className="empty-state">Đang tải...</div>
      ) : projects.length === 0 ? (
        <div className="welcome-box">
          <div className="welcome-icon">
            <GeminiSparkleIcon size={24} />
          </div>
          <div className="welcome-title">Tạo project đầu tiên</div>
          <div className="meta-text">
            Lưu cố định Instructions, tài liệu và các cuộc trò chuyện Gemini ngay trên máy.
          </div>
          <button type="button" className="btn btn-cta" onClick={() => setProjectModal('create')}>
            <Plus size={16} strokeWidth={1.75} />
            Tạo project mới
          </button>
        </div>
      ) : (
        <>
          <nav className="tabs-bar" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'chats'}
              className={`tab-btn ${activeTab === 'chats' ? 'active' : ''}`}
              onClick={() => setActiveTab('chats')}
            >
              <span>Chats</span>
              <span className="tab-count">{chats.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'sources'}
              className={`tab-btn ${activeTab === 'sources' ? 'active' : ''}`}
              onClick={() => setActiveTab('sources')}
            >
              <span>Sources</span>
              <span className="tab-count">{sources.length}</span>
            </button>
          </nav>

          {activeProject && activeTab === 'chats' && (
            <ChatsTab
              project={activeProject}
              chats={chats}
              compiled={compiled}
              pendingSession={pendingSession}
              lastResult={lastResult}
              activeTabChatId={activeTabChatId}
              startingChat={startingChat}
              linkingActive={linkingActive}
              insertingPrompt={insertingPrompt}
              capturingLatest={capturingLatest}
              now={now}
              onStartNewChat={handleStartNewChat}
              onLinkActiveChat={handleLinkActiveChat}
              onInsertCheckpointPrompt={handleInsertCheckpointPrompt}
              onCaptureLatestResponse={handleCaptureLatestResponse}
              onOpenManualCheckpoint={handleOpenManualCheckpoint}
              onEditPromptTemplate={() => {
                setFocusPromptSection(true);
                setViewMode('settings');
              }}
              onGoToSources={() => setActiveTab('sources')}
              onOpenChat={handleOpenChat}
              onRenameChat={handleRenameChat}
              onDeleteChat={handleDeleteChat}
              onEditProject={() => setProjectModal('edit')}
              onDownloadBundle={handleDownloadBundle}
              onCopyBundle={handleCopyBundle}
              onCopyDiagnostic={handleCopyDiagnostic}
            />
          )}

          {activeProject && activeTab === 'sources' && (
            <SourcesTab
              sources={sources}
              compiled={compiled}
              uploading={uploading}
              uploadErrors={uploadErrors}
              onDismissErrors={() => setUploadErrors([])}
              onUploadFiles={handleUploadFiles}
              onToggleEnabled={handleToggleSource}
              onMoveCategory={handleMoveCategory}
              onDeleteSource={handleDeleteSource}
              onPreviewSource={(s) => setPreviewSource(s)}
              onPreviewBundle={() => setShowBundlePreview(true)}
              onOpenManualCheckpoint={handleOpenManualCheckpoint}
            />
          )}
        </>
      )}

      {toast && <div className={`toast ${toast.level === 'error' ? 'toast-error' : ''}`}>{toast.text}</div>}

      {projectModal && (
        <ProjectModal
          mode={projectModal}
          initialProject={projectModal === 'edit' ? activeProject : null}
          onClose={() => setProjectModal(null)}
          onSave={handleSaveProject}
          onDelete={projectModal === 'edit' ? handleDeleteProject : undefined}
        />
      )}

      {checkpointDraft && activeProject && (
        <SaveCheckpointModal
          initialFilename={checkpointDraft.suggestedFilename}
          initialMarkdown={checkpointDraft.markdown}
          sourceLabel={draftSourceLabel}
          activeCheckpointCount={activeCheckpointCount}
          onSave={handleConfirmSaveCheckpoint}
          onClose={handleCloseCheckpointDraft}
        />
      )}

      {previewSource && (
        <SourcePreviewModal
          title={previewSource.name}
          source={previewSource}
          onClose={() => setPreviewSource(null)}
        />
      )}

      {showBundlePreview && (
        <SourcePreviewModal
          title={compiled.bundleFilename || BUNDLE_FILENAME}
          bundleMarkdown={compiled.bundleMarkdown}
          bundleFilename={compiled.bundleFilename || BUNDLE_FILENAME}
          bundleShards={compiled.bundleShards}
          onClose={() => setShowBundlePreview(false)}
        />
      )}
    </div>
  );
}
