/**
 * Dev-only visual verification harness.
 * Strictly excluded from the production Chrome extension bundle in dist/.
 *
 * Supported query params:
 * - ?theme=dark|light
 * - ?view=app|empty|inline-fixture
 */

import React, { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { mountInlineCheckpointButtons } from '../adapters/geminiAdapter';
import { db } from '../db/database';
import { DEFAULT_CHECKPOINT_PROMPT } from '../core/checkpointPrompt';
import App from '../sidepanel/App';
import ErrorBoundary from '../sidepanel/components/ErrorBoundary';
import GeminiSparkleIcon from '../sidepanel/components/GeminiSparkleIcon';
import '../styles/tokens.css';
import '../sidepanel/styles.css';

const params = new URLSearchParams(window.location.search);
const initialTheme = params.get('theme') === 'light' ? 'light' : 'dark';
const viewMode = params.get('view') ?? 'app';

// Synchronously seed theme before App mounts.
document.documentElement.setAttribute('data-theme', initialTheme);
try {
  localStorage.setItem('gp_theme', initialTheme);
} catch {
  // Ignore storage restrictions.
}

function installMockChrome() {
  const localStore: Record<string, unknown> = {
    gp_theme: initialTheme,
    gp_auto_hide_non_project: true,
  };
  const sessionStore: Record<string, unknown> = {};
  const listeners = new Set<(msg: unknown) => void>();

  const readStore = (store: Record<string, unknown>, keys: string | string[]) => {
    if (Array.isArray(keys)) {
      const out: Record<string, unknown> = {};
      for (const k of keys) out[k] = store[k];
      return out;
    }
    return { [keys]: store[keys] };
  };

  const mockChrome = {
    storage: {
      local: {
        get: async (key: string | string[]) => readStore(localStore, key),
        set: async (obj: Record<string, unknown>) => {
          Object.assign(localStore, obj);
        },
        remove: async (key: string) => {
          delete localStore[key];
        },
      },
      session: {
        get: async (key: string | string[]) => readStore(sessionStore, key),
        set: async (obj: Record<string, unknown>) => {
          Object.assign(sessionStore, obj);
        },
        remove: async (key: string) => {
          delete sessionStore[key];
        },
      },
    },
    runtime: {
      sendMessage: async (message: { type?: string }) => {
        switch (message?.type) {
          case 'GET_RUNTIME_STATE':
            return {
              logs: [
                {
                  id: 'log-1',
                  timestamp: Date.now() - 45_000,
                  level: 'success',
                  message: 'Đã đính kèm 2 tệp bằng chiến lược file-input.',
                },
                {
                  id: 'log-2',
                  timestamp: Date.now() - 15_000,
                  level: 'info',
                  message: 'Đã lưu chat "Thiết kế schema thanh toán" vào Project.',
                },
              ],
              pendingSession: null,
              lastResult: null,
              pendingCheckpointDraft: null,
              activeTabId: 1,
              activeTabRoute: '/app/5342afaf97f83ec2',
              activeTabChatId: '5342afaf97f83ec2',
              activeTabIsGemini: true,
            };
          case 'GET_GEMINI_TYPOGRAPHY':
            return {
              ok: true,
              typography: {
                fontFamily: "'Google Sans Text', 'Google Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
                fontSize: '14px',
              },
            };
          case 'CHECK_ADAPTER_HEALTH':
            return {
              ok: true,
              isGeminiTab: true,
              contentScriptConnected: true,
              sanitizedPathname: '/app/<CHAT_ID>',
              report: {
                composer: { ok: true, status: 'ok', detail: '<div> sẵn sàng' },
                docFileInput: { ok: true, status: 'ok', detail: 'Tìm thấy 2/3 input nhận tài liệu.' },
                mediaFileInput: { ok: true, status: 'ok', detail: 'Tìm thấy 1/3 input nhận ảnh.' },
                dropzone: { ok: true, status: 'ok', detail: '<div> sẵn sàng cho fallback drag-drop.' },
                responseContainer: { ok: true, status: 'ok', detail: 'Tìm thấy 4 khối phản hồi (model-response).' },
                actionBar: { ok: true, status: 'ok', detail: 'Tìm thấy 4 thanh nút hành động (4 nút Checkpoint đã gắn).' },
                shadowRootCount: 0,
                sanitizedPathname: '/app/<CHAT_ID>',
              },
            };
          case 'GET_DOM_DIAGNOSTIC':
            return {
              ok: true,
              snapshot: { sanitizedPathname: '/app/<CHAT_ID>', shadowRootCount: 0 },
            };
          case 'GET_ACTIVE_GEMINI_CHAT':
            return {
              ok: true,
              chatId: 'unlinked_chat_99',
              url: 'https://gemini.google.com/app/unlinked_chat_99',
              title: 'Tối ưu truy vấn PostgreSQL cho báo cáo',
            };
          case 'INSERT_CHECKPOINT_PROMPT':
            return { ok: true };
          case 'SYNC_SIDEBAR_CHAT_TITLES':
            return { ok: true, updatedCount: 0 };
          case 'CAPTURE_LATEST_RESPONSE':
            return {
              ok: true,
              responseCount: 4,
              markdown: '## 1. Công việc đã hoàn thành\n- Hoàn tất refactor giao diện Side Panel.\n- Đã kiểm tra responsive từ 320px đến 600px.\n\n## 2. Bước tiếp theo\n- Kiểm tra thực tế trên Chrome.',
            };
          case 'START_PROJECT_CHAT':
            return { ok: true, strategy: 'file-input', chipDetected: true, attempts: [] };
          case 'CLEAR_LOGS':
          case 'CLEAR_CHECKPOINT_DRAFT':
          case 'OPEN_OR_FOCUS_URL':
            return { ok: true };
          default:
            return { ok: true };
        }
      },
      onMessage: {
        addListener: (fn: (msg: unknown) => void) => listeners.add(fn),
        removeListener: (fn: (msg: unknown) => void) => listeners.delete(fn),
      },
    },
  };

  (window as unknown as { chrome: unknown }).chrome = mockChrome;
}

async function seedDatabase(mode: 'app' | 'empty' | 'sharded') {
  await db.transaction('rw', db.projects, db.sources, db.chats, db.settings, async () => {
    await db.projects.clear();
    await db.sources.clear();
    await db.chats.clear();
    await db.settings.clear();

    if (mode === 'empty') return;

    const now = Date.now();
    const day = 86_400_000;

    await db.projects.bulkPut([
      {
        id: 'proj-main',
        name: 'Hệ thống Thanh toán & Đối soát v2',
        instructions:
          'Luôn trả lời bằng tiếng Việt ngắn gọn, ưu tiên đưa ra bảng so sánh và ví dụ SQL/TypeScript thực tế. Tuân thủ kiến trúc clean architecture và không đề xuất thư viện nặng không cần thiết.',
        createdAt: now - 10 * day,
        updatedAt: now - 1000,
      },
      {
        id: 'proj-mobile',
        name: 'Ứng dụng Đặt lịch Khám bệnh Mobile',
        instructions: 'Tập trung vào UX đơn giản cho người lớn tuổi.',
        createdAt: now - 9 * day,
        updatedAt: now - day,
      },
      {
        id: 'proj-seo',
        name: 'Chiến lược Nội dung & SEO Q1 2027',
        instructions: 'Giọng văn tự nhiên, súc tích, không sáo rỗng.',
        createdAt: now - 8 * day,
        updatedAt: now - 2 * day,
      },
      {
        id: 'proj-infra',
        name: 'Hạ tầng Kubernetes & Giám sát Log',
        instructions: 'Luôn kiểm tra rủi ro downtime trước khi đổi config.',
        createdAt: now - 7 * day,
        updatedAt: now - 3 * day,
      },
      {
        id: 'proj-research',
        name: 'Nghiên cứu Trải nghiệm Tìm kiếm Ngữ nghĩa',
        instructions: '',
        createdAt: now - 6 * day,
        updatedAt: now - 4 * day,
      },
      {
        id: 'proj-docs',
        name: 'Tài liệu API Đối tác Ngân hàng',
        instructions: 'Dùng chuẩn OpenAPI 3.1.',
        createdAt: now - 5 * day,
        updatedAt: now - 5 * day,
      },
    ]);

    const imgBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

    await db.sources.bulkPut([
      {
        id: 'src-1',
        projectId: 'proj-main',
        name: 'PRODUCT_OVERVIEW.md',
        category: 'core_doc',
        kind: 'text',
        mimeType: 'text/markdown;charset=utf-8',
        size: 4280,
        enabled: true,
        extractedText: '# Tổng quan sản phẩm\nHệ thống xử lý thanh toán nội địa và đối soát tự động cuối ngày.',
        createdAt: now - 9 * day,
        updatedAt: now - 9 * day,
      },
      {
        id: 'src-2',
        projectId: 'proj-main',
        name: 'DAC_TA_DOI_SOAT_NGAN_HANG_2026.docx',
        category: 'core_doc',
        kind: 'docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        size: 28450,
        enabled: true,
        extractedText: '## Quy trình đối soát\n1. Đối chiếu giao dịch lúc 02:00 sáng.\n2. Gửi cảnh báo lệch số tiền.',
        createdAt: now - 8 * day,
        updatedAt: now - 8 * day,
      },
      {
        id: 'src-3',
        projectId: 'proj-main',
        name: 'paymentSchema.ts',
        category: 'core_doc',
        kind: 'text',
        mimeType: 'text/typescript;charset=utf-8',
        size: 1920,
        enabled: true,
        extractedText: 'export interface PaymentTxn { id: string; amount: number; status: "pending" | "settled"; }',
        createdAt: now - 7 * day,
        updatedAt: now - 7 * day,
      },
      {
        id: 'src-4',
        projectId: 'proj-main',
        name: 'luong-webhook-diagram.png',
        category: 'core_doc',
        kind: 'binary',
        mimeType: 'image/png',
        size: 184320,
        enabled: true,
        extractedText: '',
        blob: new Blob([imgBytes], { type: 'image/png' }),
        createdAt: now - 6 * day,
        updatedAt: now - 6 * day,
      },
      {
        id: 'src-5',
        projectId: 'proj-main',
        name: 'legacy_notes.txt',
        category: 'core_doc',
        kind: 'text',
        mimeType: 'text/plain;charset=utf-8',
        size: 980,
        enabled: false,
        extractedText: 'Ghi chú cũ không còn dùng.',
        createdAt: now - 10 * day,
        updatedAt: now - 10 * day,
      },
      {
        id: 'chk-1',
        projectId: 'proj-main',
        name: 'CHECKPOINT_2026-12-17_1020.md',
        category: 'checkpoint',
        kind: 'text',
        mimeType: 'text/markdown;charset=utf-8',
        size: 2150,
        enabled: false,
        extractedText: '## 1. Hoàn thành\n- Khởi tạo DB.',
        createdAt: now - 4 * day,
        updatedAt: now - 4 * day,
      },
      {
        id: 'chk-2',
        projectId: 'proj-main',
        name: 'CHECKPOINT_2026-12-18_1630.md',
        category: 'checkpoint',
        kind: 'text',
        mimeType: 'text/markdown;charset=utf-8',
        size: 2890,
        enabled: false,
        extractedText: '## 1. Hoàn thành\n- Thiết kế webhook retry.',
        createdAt: now - 3 * day,
        updatedAt: now - 3 * day,
      },
      {
        id: 'chk-3',
        projectId: 'proj-main',
        name: 'CHECKPOINT_2026-12-19_2105.md',
        category: 'checkpoint',
        kind: 'text',
        mimeType: 'text/markdown;charset=utf-8',
        size: 3420,
        enabled: false,
        extractedText: '## 1. Hoàn thành\n- Kiểm thử idempotency key.',
        createdAt: now - 2 * day,
        updatedAt: now - 2 * day,
      },
      {
        id: 'chk-4',
        projectId: 'proj-main',
        name: 'CHECKPOINT_2026-12-20_1940.md',
        category: 'checkpoint',
        kind: 'text',
        mimeType: 'text/markdown;charset=utf-8',
        size: 3110,
        enabled: false,
        extractedText: '## 1. Hoàn thành\n- Chuẩn hóa log giao dịch.',
        createdAt: now - day,
        updatedAt: now - day,
      },
      {
        id: 'chk-5',
        projectId: 'proj-main',
        name: 'CHECKPOINT_2026-12-21_2215.md',
        category: 'checkpoint',
        kind: 'text',
        mimeType: 'text/markdown;charset=utf-8',
        size: 4050,
        enabled: true,
        extractedText: '## 1. Trạng thái hiện tại\n- Đã hoàn tất đặc tả API v2 và đối soát tự động.',
        createdAt: now - 3600_000,
        updatedAt: now - 3600_000,
      },
    ]);

    if (mode === 'sharded') {
      const vnSection =
        '## Mục §20 — Giao thức TCP & Kiểm soát tắc nghẽn\n\nTầng giao vận TCP đảm bảo truyền dữ liệu tin cậy theo thứ tự, sử dụng cơ chế bắt tay ba bước, cửa sổ trượt (sliding window) và kiểm soát tắc nghẽn AIMD.\n\n```c\nint tcp_send_segment(int sockfd, const void *buf, size_t len) {\n  return (int)send(sockfd, buf, len, 0);\n}\n```\n\n';
      const bigBody = vnSection.repeat(480) + '## §20.3–20.4 Kết luận quan trọng\nĐọc nguyên văn 100% không bị cắt đuôi.';
      await db.sources.put({
        id: 'src-large-1',
        projectId: 'proj-main',
        name: 'LAP_TRINH_MANG_FULL_404KB.md',
        category: 'core_doc',
        kind: 'text',
        mimeType: 'text/markdown;charset=utf-8',
        size: new TextEncoder().encode(bigBody).length,
        enabled: true,
        extractedText: bigBody,
        createdAt: now - 5 * day,
        updatedAt: now - 5 * day,
      });
    }

    await db.chats.bulkPut([
      {
        id: 'chat-1',
        projectId: 'proj-main',
        chatId: '5342afaf97f83ec2',
        url: 'https://gemini.google.com/app/5342afaf97f83ec2',
        title: 'Thiết kế schema thanh toán & khóa idempotency cho webhook',
        createdAt: now - 1800_000,
        updatedAt: now - 1800_000,
      },
      {
        id: 'chat-2',
        projectId: 'proj-main',
        chatId: '9a2b3c4d5e6f7a8b',
        url: 'https://gemini.google.com/app/9a2b3c4d5e6f7a8b',
        title: 'Xử lý retry khi ngân hàng timeout lúc 2 giờ sáng',
        createdAt: now - day,
        updatedAt: now - day,
      },
      {
        id: 'chat-3',
        projectId: 'proj-main',
        chatId: '1122334455667788',
        url: 'https://gemini.google.com/app/1122334455667788',
        title: 'So sánh chiến lược đối soát theo lô và thời gian thực',
        createdAt: now - 2 * day,
        updatedAt: now - 2 * day,
      },
      {
        id: 'chat-4',
        projectId: 'proj-main',
        chatId: 'aabbccddeeff0011',
        url: 'https://gemini.google.com/app/aabbccddeeff0011',
        title: 'Rà soát bảo mật HMAC chữ ký callback',
        createdAt: now - 4 * day,
        updatedAt: now - 4 * day,
      },
      {
        id: 'chat-5',
        projectId: 'proj-main',
        chatId: 'deadbeef12345678',
        url: 'https://gemini.google.com/app/deadbeef12345678',
        title: 'Kịch bản test lệch tiền và hoàn tiền một phần',
        createdAt: now - 6 * day,
        updatedAt: now - 6 * day,
      },
    ]);

    await db.settings.put({ key: 'active_project_id', value: 'proj-main' });
    await db.settings.put({ key: 'max_attachments', value: 10 });
    await db.settings.put({ key: 'checkpoint_prompt', value: DEFAULT_CHECKPOINT_PROMPT });
  });
}

function InlineButtonFixture() {
  const darkRef = useRef<HTMLDivElement | null>(null);
  const lightRef = useRef<HTMLDivElement | null>(null);
  const [lastCaptured, setLastCaptured] = useState<string>('');

  useEffect(() => {
    const cleanups: Array<() => void> = [];
    if (darkRef.current) {
      cleanups.push(
        mountInlineCheckpointButtons(
          (md) => setLastCaptured(`Dark captured (${md.length} chars)`),
          darkRef.current as unknown as Document,
        ),
      );
    }
    if (lightRef.current) {
      cleanups.push(
        mountInlineCheckpointButtons(
          (md) => setLastCaptured(`Light captured (${md.length} chars)`),
          lightRef.current as unknown as Document,
        ),
      );
    }
    return () => cleanups.forEach((fn) => fn());
  }, []);

  const iconBtnStyle: React.CSSProperties = {
    width: 32,
    height: 32,
    borderRadius: 9999,
    border: 'none',
    background: 'transparent',
    color: 'inherit',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    opacity: 0.85,
  };

  const renderSampleResponse = (label: string, bg: string, fg: string, muted: string, ref: React.RefObject<HTMLDivElement | null>) => (
    <div
      ref={ref}
      style={{
        background: bg,
        color: fg,
        padding: 20,
        borderRadius: 12,
        fontFamily: "'Google Sans Text', 'Google Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
      }}
    >
      <div style={{ fontSize: 12, color: muted, marginBottom: 10 }}>{label}</div>
      {React.createElement(
        'infinite-scroller',
        { 'data-test-id': 'chat-history-container' },
        React.createElement(
          'model-response',
          null,
          React.createElement(
            'message-content',
            null,
            <div className="markdown" style={{ fontSize: 15, lineHeight: 1.6, marginBottom: 10 }}>
              <p style={{ margin: 0 }}>
                Đã hoàn tất phân tích kiến trúc đối soát theo lô. Bước tiếp theo nên bổ sung khóa{' '}
                <code>idempotency_key</code> để tránh ghi nhận trùng giao dịch.
              </p>
            </div>,
          ),
          React.createElement(
            'message-actions',
            null,
            <div
              className="buttons-container-v2"
              style={{ display: 'flex', alignItems: 'center', gap: 2, color: muted }}
            >
              <button style={iconBtnStyle} aria-label="Good response" title="Phản hồi tốt">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>
              </button>
              <button style={iconBtnStyle} aria-label="Bad response" title="Phản hồi chưa tốt">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"><path d="M17 14V2"/><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"/></svg>
              </button>
              <button style={iconBtnStyle} aria-label="Redo" title="Tạo lại">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
              </button>
              <button style={iconBtnStyle} aria-label="Copy" title="Sao chép">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
              </button>
              <button className="more-menu-button" style={iconBtnStyle} aria-label="Show more options" title="Tùy chọn khác">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"><circle cx="12" cy="12" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="12" cy="19" r="1"/></svg>
              </button>
            </div>,
          ),
        ),
      )}
    </div>
  );

  return (
    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 16, background: '#0b0b0c', minHeight: '100vh' }}>
      {renderSampleResponse('Gemini Dark (#131314) — buttons-container-v2 (Circular Icon Before More)', '#131314', '#e3e3e3', '#c4c7c5', darkRef)}
      {renderSampleResponse('Gemini Light (#ffffff) — buttons-container-v2 (Circular Icon Before More)', '#ffffff', '#1f1f1f', '#444746', lightRef)}
      {lastCaptured && <div style={{ color: '#81c995', fontSize: 12, fontFamily: 'monospace' }}>{lastCaptured}</div>}
    </div>
  );
}

function IconShowcaseFixture() {
  const bgs = [
    { label: 'Chrome Dark Toolbar (#202124)', bg: '#202124', fg: '#e8eaed' },
    { label: 'Gemini Dark (#131314)', bg: '#131314', fg: '#e3e3e3' },
    { label: 'Chrome Light Toolbar (#ffffff)', bg: '#ffffff', fg: '#1f1f1f', border: '1px solid #e0e0e0' },
  ];
  return (
    <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16, background: '#18181b', minHeight: '100vh', fontFamily: 'system-ui, sans-serif' }}>
      {bgs.map((surface) => (
        <div
          key={surface.label}
          style={{
            background: surface.bg,
            color: surface.fg,
            border: surface.border ?? '1px solid rgba(255,255,255,0.08)',
            borderRadius: 12,
            padding: 18,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div style={{ fontSize: 12, opacity: 0.75 }}>{surface.label}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 28, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
              <img src="/icons/icon16.png" width={16} height={16} alt="16px" />
              <span style={{ fontSize: 11, opacity: 0.7 }}>16px PNG</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
              <img src="/icons/icon32.png" width={32} height={32} alt="32px" />
              <span style={{ fontSize: 11, opacity: 0.7 }}>32px PNG</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
              <img src="/icons/icon48.png" width={48} height={48} alt="48px" />
              <span style={{ fontSize: 11, opacity: 0.7 }}>48px PNG</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
              <img src="/icons/icon128.png" width={128} height={128} alt="128px" />
              <span style={{ fontSize: 11, opacity: 0.7 }}>128px PNG</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
              <GeminiSparkleIcon size={17} />
              <span style={{ fontSize: 11, opacity: 0.7 }}>17px Header SVG</span>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

async function bootstrap() {
  installMockChrome();

  if (viewMode === 'icons') {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <IconShowcaseFixture />
      </StrictMode>,
    );
    return;
  }

  if (viewMode === 'inline-fixture') {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <InlineButtonFixture />
      </StrictMode>,
    );
    return;
  }

  await seedDatabase(viewMode === 'empty' ? 'empty' : viewMode === 'sharded' ? 'sharded' : 'app');
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}

void bootstrap();
