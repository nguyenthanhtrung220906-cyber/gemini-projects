/**
 * Isolated DOM adapter for https://gemini.google.com.
 *
 * ALL Gemini-specific DOM selectors, shadow DOM traversal, composer detection,
 * prompt insertion, attachment chip verification, file input routing,
 * multi-strategy file injection, response detection/scraping, inline
 * "Lưu làm Checkpoint" button injection, chat title reading, and sanitized
 * DOM diagnostics MUST live exclusively in this module.
 *
 * Confirmed live DOM structure (Milestones 1 & 2 on Chrome):
 * - shadowRootCount: 0
 * - Composer: input-area-v2 rich-textarea div.ql-editor[role="textbox"][contenteditable="true"]
 * - Active chips: uploader-file-preview.file-preview-chip inside uploader-file-preview-container
 *   within input-area-v2 (do NOT count .file-preview-container inside user-query / old messages).
 * - File inputs: 3x input.hidden-file-input (doc/code/PDF inputs in images-files-uploader & uploader,
 *   plus 1 image/video-only input with accept="image/*,video/*").
 * - Dropzone: div.xap-uploader-dropzone[file-drop-zone].
 *
 * Safety rules:
 * - Never auto-send: never locate/click send buttons or dispatch Enter keys.
 * - Never click UI buttons that trigger native OS file picker dialogs.
 * - Never mutate live response DOM during Markdown extraction.
 * - Never collect user prompt, AI reply, or code block text inside diagnostics.
 */

import { convertElementToMarkdown } from '../core/markdownSerializer';
import { cleanGeminiChatTitle } from '../shared/chatTitle';
import { parseGeminiUrl, sanitizeGeminiPathname } from '../shared/geminiUrl';
import type {
  AdapterHealthReport,
  DiagnosticActionBarInfo,
  DiagnosticCodeBlockInfo,
  DiagnosticDropzoneInfo,
  DiagnosticElementInfo,
  DiagnosticFileInputInfo,
  DomDiagnosticSnapshot,
  GeminiTypography,
  InjectionAttempt,
  InjectionResult,
  InjectionStrategy,
  LatestResponseCaptureResult,
  LogLevel,
  PromptInsertResponse,
  SidebarChatTitleEntry,
} from '../shared/types';

export interface InjectOptions {
  chipWaitMs?: number;
  pollIntervalMs?: number;
  root?: Document | ShadowRoot;
  onStep?: (level: LogLevel, message: string, detail?: string) => void;
}

export interface AttachmentSnapshot {
  chipCount: number;
  nonComposerTextLower: string;
}

export interface FileInputRouteGroup {
  input: HTMLInputElement;
  inputIndex: number;
  files: File[];
}

export interface FileRoutingPlan {
  groups: FileInputRouteGroup[];
  unmatchedFiles: File[];
}

const COMPOSER_SELECTORS = [
  'input-area-v2 rich-textarea div.ql-editor[role="textbox"][contenteditable="true"]',
  'rich-textarea .ql-editor[contenteditable="true"]',
  'div.ql-editor[contenteditable="true"][role="textbox"]',
  '[role="textbox"][contenteditable="true"]',
  '[contenteditable="true"][aria-label]',
  'textarea[aria-label]',
] as const;

const INPUT_AREA_SELECTORS = [
  'input-area-v2',
  'input-container',
  '[data-test-id*="input-area"]',
  'fieldset',
  'form',
] as const;

// Scoped inside input-area-v2 when present to avoid matching historical message chips.
const ACTIVE_ATTACHMENT_CHIP_SELECTORS = [
  'uploader-file-preview.file-preview-chip',
  'uploader-file-preview-container uploader-file-preview',
  'uploader-file-preview',
  'file-preview',
  '[data-test-id*="file-preview"]',
  '[class*="file-preview-chip"]',
  '[class*="attachment-chip"]',
  '[class*="uploaded-file"]',
  'mat-chip-row',
  'mat-chip',
] as const;

const HISTORICAL_MESSAGE_ANCESTOR_SELECTOR =
  'user-query, user-query-file-preview, model-response, message-content, .conversation-container';

const DROPZONE_SELECTORS = [
  'div.xap-uploader-dropzone[file-drop-zone]',
  '[file-drop-zone]',
  '[xapfiledropzone]',
  'input-area-v2',
  'rich-textarea',
  '[class*="dropzone"]',
  '[class*="drop-zone"]',
] as const;

const UPLOAD_BUTTON_SELECTORS = [
  'button[aria-label*="upload" i]',
  'button[aria-label*="attach" i]',
  'button[aria-label*="file" i]',
  'button[aria-label*="tải" i]',
  'button[aria-label*="đính kèm" i]',
  'button[aria-label*="tệp" i]',
  'button[aria-label*="add" i]',
  'button[aria-label*="thêm" i]',
  'button[mattooltip*="upload" i]',
  'button[mattooltip*="file" i]',
  'button[data-test-id*="upload" i]',
  'button[data-test-id*="attach" i]',
] as const;

const RESPONSE_CONTAINER_SELECTORS = [
  'model-response',
  'response-container',
  '[data-test-id*="model-response"]',
  'message-content',
] as const;

const RESPONSE_CONTENT_SELECTORS = [
  'message-content .markdown',
  'message-content',
  '.model-response-text .markdown',
  '.markdown-main-panel',
  '.markdown',
] as const;

const RESPONSE_ACTION_BAR_SELECTORS = [
  'message-actions .buttons-container-v2',
  'message-actions .action-buttons',
  'message-actions',
  '.response-footer .buttons-container-v2',
  '.response-footer',
  '.buttons-container-v2',
  '.action-buttons',
] as const;

const INLINE_CHECKPOINT_BTN_ATTR = 'data-gp-checkpoint-btn';

const EXTENSION_MIME_MAP: Record<string, string> = {
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
  json: 'application/json',
  csv: 'text/csv',
  ts: 'text/typescript',
  tsx: 'text/typescript',
  js: 'text/javascript',
  jsx: 'text/javascript',
  cs: 'text/plain',
  py: 'text/x-python',
  sql: 'application/sql',
  html: 'text/html',
  css: 'text/css',
  xml: 'application/xml',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
};

function isElementInShadowRoot(el: Element): boolean {
  return el.getRootNode() instanceof ShadowRoot;
}

function isElementVisible(el: Element): boolean {
  if (!(el instanceof HTMLElement)) {
    return true;
  }
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') {
    return false;
  }
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') {
    return false;
  }
  return true;
}

function isInsideHistoricalMessage(el: Element): boolean {
  try {
    return Boolean(el.closest(HISTORICAL_MESSAGE_ANCESTOR_SELECTOR));
  } catch {
    return false;
  }
}

/**
 * Fast native selector helpers that avoid traversing querySelectorAll('*').
 * Shadow DOM traversal is only used when explicitly allowed as a zero-result fallback
 * or inside the on-demand collectDomDiagnostic() tool.
 */
function querySelectorAllFast<T extends Element = Element>(
  root: Document | ShadowRoot | Element,
  selector: string,
  allowShadowFallback = false,
): T[] {
  let native: T[] = [];
  try {
    native = Array.from(root.querySelectorAll<T>(selector));
  } catch {
    return [];
  }
  if (native.length > 0 || !allowShadowFallback) {
    return native;
  }
  return querySelectorAllDeep<T>(root, selector);
}

function querySelectorFast<T extends Element = Element>(
  root: Document | ShadowRoot | Element,
  selector: string,
  allowShadowFallback = false,
): T | null {
  try {
    const found = root.querySelector<T>(selector);
    if (found || !allowShadowFallback) {
      return found;
    }
  } catch {
    return null;
  }
  return querySelectorDeep<T>(root, selector);
}

/**
 * Recursively collects matching elements across light DOM and open Shadow DOMs.
 * Reserved for explicit on-demand diagnostics and zero-result injection fallbacks.
 */
export function querySelectorAllDeep<T extends Element = Element>(
  root: Document | ShadowRoot | Element,
  selector: string,
): T[] {
  const results: T[] = [];
  const seen = new Set<Element>();

  const visit = (node: Document | ShadowRoot | Element) => {
    try {
      node.querySelectorAll(selector).forEach((el) => {
        if (!seen.has(el)) {
          seen.add(el);
          results.push(el as T);
        }
      });
    } catch {
      // Ignore invalid selectors for safety.
    }

    node.querySelectorAll('*').forEach((el) => {
      if (el.shadowRoot) {
        visit(el.shadowRoot);
      }
    });
  };

  visit(root);
  return results;
}

export function querySelectorDeep<T extends Element = Element>(
  root: Document | ShadowRoot | Element,
  selector: string,
): T | null {
  const all = querySelectorAllDeep<T>(root, selector);
  return all.length > 0 ? all[0] : null;
}

export function countShadowRoots(root: Document | ShadowRoot | Element = document): number {
  let count = 0;
  const visit = (node: Document | ShadowRoot | Element) => {
    node.querySelectorAll('*').forEach((el) => {
      if (el.shadowRoot) {
        count += 1;
        visit(el.shadowRoot);
      }
    });
  };
  visit(root);
  return count;
}

export function findComposer(root: Document | ShadowRoot = document): HTMLElement | null {
  // Fast native path first (avoids scanning the entire DOM via querySelectorAll('*')).
  for (const selector of COMPOSER_SELECTORS) {
    const candidates = Array.from(root.querySelectorAll<HTMLElement>(selector));
    const visible = candidates.find((el) => isElementVisible(el));
    if (visible) {
      return visible;
    }
  }
  // Shadow DOM fallback for non-standard/test environments.
  for (const selector of COMPOSER_SELECTORS) {
    const candidates = querySelectorAllDeep<HTMLElement>(root, selector);
    const visible = candidates.find((el) => isElementVisible(el));
    if (visible) {
      return visible;
    }
  }
  return null;
}

export function waitForComposer(
  timeoutMs = 15000,
  root: Document | ShadowRoot = document,
): Promise<HTMLElement | null> {
  const immediate = findComposer(root);
  if (immediate) {
    return Promise.resolve(immediate);
  }

  return new Promise((resolve) => {
    let settled = false;

    const finish = (el: HTMLElement | null) => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      clearInterval(intervalId);
      clearTimeout(timeoutId);
      resolve(el);
    };

    const check = () => {
      const found = findComposer(root);
      if (found) {
        finish(found);
      }
    };

    const observeTarget = root instanceof Document ? root.documentElement : root;
    const observer = new MutationObserver(check);
    observer.observe(observeTarget, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['contenteditable', 'role', 'class', 'hidden', 'style'],
    });

    const intervalId = window.setInterval(check, 250);
    const timeoutId = window.setTimeout(() => finish(null), timeoutMs);
  });
}

export function focusComposer(composer: HTMLElement | null): void {
  if (!composer) return;
  try {
    composer.focus({ preventScroll: false });
    if (composer.isContentEditable) {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(composer);
        range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    }
  } catch {
    // Non-fatal; never throw when focusing.
  }
}

/**
 * Inserts text (e.g., Checkpoint prompt template) into Gemini's composer and
 * dispatches input/change events so Gemini enables the Send button.
 * NEVER clicks Send and NEVER dispatches Enter.
 */
export function insertPromptIntoComposer(
  text: string,
  root: Document | ShadowRoot = document,
): PromptInsertResponse {
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Nội dung prompt Checkpoint đang trống.' };
  }

  const composer = findComposer(root);
  if (!composer) {
    return { ok: false, reason: 'Không tìm thấy ô nhập liệu của Gemini trên tab hiện tại.' };
  }

  focusComposer(composer);

  if (composer instanceof HTMLTextAreaElement) {
    const existing = composer.value.trim();
    const nextValue = existing ? `${existing}\n\n${trimmed}` : trimmed;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    if (setter) {
      setter.call(composer, nextValue);
    } else {
      composer.value = nextValue;
    }
    composer.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    composer.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    focusComposer(composer);
    return { ok: true };
  }

  // Contenteditable (Quill .ql-editor inside rich-textarea).
  const existingText = (composer.textContent ?? '').trim();
  const combined = existingText ? `${existingText}\n\n${trimmed}` : trimmed;
  const lines = combined.replace(/\r\n/g, '\n').split('\n');

  // Build Quill-friendly <p> elements cleanly (no raw HTML injection).
  composer.replaceChildren();
  for (const line of lines) {
    const p = document.createElement('p');
    if (line.length === 0) {
      p.appendChild(document.createElement('br'));
    } else {
      p.textContent = line;
    }
    composer.appendChild(p);
  }
  composer.classList.remove('ql-blank');

  try {
    composer.dispatchEvent(
      new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        composed: true,
        inputType: 'insertText',
        data: trimmed,
      }),
    );
  } catch {
    // Some test/browser environments restrict InputEvent options.
  }

  try {
    composer.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        composed: true,
        inputType: 'insertText',
        data: trimmed,
      }),
    );
  } catch {
    composer.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  }

  composer.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  focusComposer(composer);
  return { ok: true };
}

function findInputAreaContainer(root: Document | ShadowRoot, composer: HTMLElement | null): Element | null {
  const allowShadow = Boolean(composer && isElementInShadowRoot(composer));
  for (const selector of INPUT_AREA_SELECTORS) {
    const match = querySelectorFast(root, selector, allowShadow);
    if (match) {
      return match;
    }
  }

  if (composer) {
    let current: HTMLElement | null = composer.parentElement;
    for (let depth = 0; depth < 5 && current; depth++) {
      if (current.tagName.includes('-') || current.tagName === 'FORM' || current.tagName === 'FIELDSET') {
        return current;
      }
      current = current.parentElement;
    }
    return composer.parentElement;
  }

  return null;
}

function getNonComposerTextLower(container: Element | null, composer: HTMLElement | null): string {
  if (!container) return '';

  const parts: string[] = [];
  const walk = (node: Node) => {
    if (composer && (node === composer || composer.contains(node))) {
      return;
    }
    if (node instanceof Element && isInsideHistoricalMessage(node)) {
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.textContent?.trim();
      if (value) {
        parts.push(value.toLowerCase());
      }
      return;
    }
    if (node instanceof Element) {
      const tag = node.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'textarea') {
        return;
      }
      const aria = node.getAttribute('aria-label')?.trim();
      if (aria) {
        parts.push(aria.toLowerCase());
      }
      const title = node.getAttribute('title')?.trim();
      if (title) {
        parts.push(title.toLowerCase());
      }
      if (node.shadowRoot) {
        node.shadowRoot.childNodes.forEach(walk);
      }
      node.childNodes.forEach(walk);
    }
  };

  walk(container);
  return parts.join(' ');
}

export function snapshotAttachmentState(
  root: Document | ShadowRoot = document,
  composer: HTMLElement | null = findComposer(root),
): AttachmentSnapshot {
  const inputArea = findInputAreaContainer(root, composer);
  const chipScope: Document | ShadowRoot | Element = inputArea ?? root;
  const chipSelector = ACTIVE_ATTACHMENT_CHIP_SELECTORS.join(',');

  const allowShadow =
    chipScope instanceof Element ? isElementInShadowRoot(chipScope) : chipScope instanceof ShadowRoot;
  const rawChips = querySelectorAllFast(chipScope, chipSelector, allowShadow).filter((el) => {
    if (composer && composer.contains(el)) return false;
    if (isInsideHistoricalMessage(el)) return false;
    return true;
  });

  const chipSet = new Set(rawChips);
  const leafChips = rawChips.filter((el) => {
    let parent = el.parentElement;
    while (parent && parent !== chipScope) {
      if (chipSet.has(parent)) {
        return false;
      }
      parent = parent.parentElement;
    }
    return true;
  });

  const nonComposerTextLower = getNonComposerTextLower(inputArea, composer);

  return {
    chipCount: leafChips.length,
    nonComposerTextLower,
  };
}

function isChipDetected(
  current: AttachmentSnapshot,
  baseline: AttachmentSnapshot,
  fileNames: string[],
  expectedDelta = 1,
): boolean {
  if (current.chipCount >= baseline.chipCount + expectedDelta) {
    return true;
  }

  let newlySeenNames = 0;
  for (const name of fileNames) {
    const lower = name.toLowerCase();
    const baseName = lower.replace(/\.[^.]+$/, '');
    const inCurrent =
      current.nonComposerTextLower.includes(lower) ||
      (baseName.length >= 6 && current.nonComposerTextLower.includes(baseName));
    const inBaseline =
      baseline.nonComposerTextLower.includes(lower) ||
      (baseName.length >= 6 && baseline.nonComposerTextLower.includes(baseName));

    if (inCurrent && !inBaseline) {
      newlySeenNames += 1;
    }
  }

  return newlySeenNames >= expectedDelta;
}

export function waitForAttachmentChip(
  fileNames: string[],
  baseline: AttachmentSnapshot,
  timeoutMs = 2500,
  pollIntervalMs = 150,
  root: Document | ShadowRoot = document,
  composer: HTMLElement | null = findComposer(root),
  expectedDelta = 1,
): Promise<boolean> {
  const immediate = snapshotAttachmentState(root, composer);
  if (isChipDetected(immediate, baseline, fileNames, expectedDelta)) {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      const current = snapshotAttachmentState(root, composer);
      if (isChipDetected(current, baseline, fileNames, expectedDelta)) {
        clearInterval(timer);
        resolve(true);
        return;
      }
      if (Date.now() - startedAt >= timeoutMs) {
        clearInterval(timer);
        resolve(false);
      }
    }, pollIntervalMs);
  });
}

function getFileExtensionLower(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  if (dot < 0) return '';
  return fileName.slice(dot + 1).toLowerCase();
}

function getEffectiveMimeType(file: File): string {
  const raw = (file.type || '').split(';')[0].trim().toLowerCase();
  if (raw) {
    return raw;
  }
  const ext = getFileExtensionLower(file.name);
  return EXTENSION_MIME_MAP[ext] ?? '';
}

export function doesInputAcceptFile(input: HTMLInputElement, file: File): boolean {
  const rawAccept = (input.getAttribute('accept') ?? '').trim().toLowerCase();
  if (!rawAccept || rawAccept === '*/*') {
    return true;
  }

  const tokens = rawAccept
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 0) {
    return true;
  }

  const ext = getFileExtensionLower(file.name);
  const extWithDot = ext ? `.${ext}` : '';
  const mime = getEffectiveMimeType(file);
  const mimeMajor = mime ? mime.split('/')[0] : '';

  return tokens.some((token) => {
    if (token === '*/*') return true;
    if (token.startsWith('.')) {
      return extWithDot === token;
    }
    if (token.endsWith('/*')) {
      const expectedMajor = token.slice(0, -2);
      return Boolean(mimeMajor) && mimeMajor === expectedMajor;
    }
    return Boolean(mime) && mime === token;
  });
}

function scoreFileInput(input: HTMLInputElement): number {
  let score = 0;
  if (input.classList.contains('hidden-file-input')) score += 40;
  if (input.closest('images-files-uploader')) score += 25;
  if (input.closest('uploader')) score += 20;
  if (input.closest('input-area-v2')) score += 15;
  if (input.multiple) score += 15;

  const accept = (input.getAttribute('accept') ?? '').trim().toLowerCase();
  if (!accept || accept === '*/*') {
    score += 10;
  } else if (accept.includes('.md') || accept.includes('.txt') || accept.includes('.pdf')) {
    score += 12;
  } else if (accept === 'image/*,video/*' || accept === 'image/*') {
    score -= 2;
  }

  return score;
}

function collectCandidateFileInputs(
  root: Document | ShadowRoot,
  allowShadowFallback = true,
): HTMLInputElement[] {
  const inputs = querySelectorAllFast<HTMLInputElement>(
    root,
    'input[type="file"]',
    allowShadowFallback,
  );
  return inputs
    .map((input, idx) => ({ input, idx, score: scoreFileInput(input) }))
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .map((item) => item.input);
}

export function routeFilesToInputs(inputs: HTMLInputElement[], files: File[]): FileRoutingPlan {
  if (inputs.length === 0 || files.length === 0) {
    return { groups: [], unmatchedFiles: [...files] };
  }

  // Prefer inputs with multiple=true when attaching more than one file (e.g. multi-shard bundles).
  const universalMultipleIndex =
    files.length > 1
      ? inputs.findIndex((input) => input.multiple && files.every((file) => doesInputAcceptFile(input, file)))
      : -1;
  const universalIndex =
    universalMultipleIndex >= 0
      ? universalMultipleIndex
      : inputs.findIndex((input) => files.every((file) => doesInputAcceptFile(input, file)));
  if (universalIndex >= 0) {
    return {
      groups: [
        {
          input: inputs[universalIndex],
          inputIndex: universalIndex,
          files: [...files],
        },
      ],
      unmatchedFiles: [],
    };
  }

  const grouped = new Map<number, File[]>();
  const unmatchedFiles: File[] = [];

  for (const file of files) {
    const matchIndex = inputs.findIndex((input) => doesInputAcceptFile(input, file));
    if (matchIndex < 0) {
      unmatchedFiles.push(file);
      continue;
    }
    const existing = grouped.get(matchIndex) ?? [];
    existing.push(file);
    grouped.set(matchIndex, existing);
  }

  const groups: FileInputRouteGroup[] = Array.from(grouped.entries()).map(([inputIndex, groupFiles]) => ({
    input: inputs[inputIndex],
    inputIndex,
    files: groupFiles,
  }));

  return { groups, unmatchedFiles };
}

function buildDataTransfer(files: File[]): DataTransfer | null {
  if (typeof DataTransfer === 'undefined') {
    return null;
  }
  const dt = new DataTransfer();
  for (const file of files) {
    dt.items.add(file);
  }
  return dt;
}

function assignFilesToInput(input: HTMLInputElement, files: File[], dt: DataTransfer | null): void {
  if (dt) {
    try {
      input.files = dt.files;
      return;
    } catch {
      // Fall through to defineProperty if environment rejects direct assignment.
    }
  }

  const fileListLike: Record<string | number, unknown> = {
    length: files.length,
    item: (idx: number) => files[idx] ?? null,
    [Symbol.iterator]: function* () {
      for (const f of files) yield f;
    },
  };
  files.forEach((f, i) => {
    fileListLike[i] = f;
  });

  Object.defineProperty(input, 'files', {
    configurable: true,
    value: fileListLike as unknown as FileList,
  });
}

function createDragEvent(type: string, dt: DataTransfer | null): Event {
  if (typeof DragEvent === 'function') {
    try {
      return new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        dataTransfer: dt ?? undefined,
      });
    } catch {
      // Fallback below for limited event constructors (e.g. jsdom).
    }
  }
  const event = new Event(type, { bubbles: true, cancelable: true, composed: true });
  Object.defineProperty(event, 'dataTransfer', { value: dt });
  return event;
}

function createPasteEvent(dt: DataTransfer | null): Event {
  if (typeof ClipboardEvent === 'function') {
    try {
      return new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        composed: true,
        clipboardData: dt ?? undefined,
      });
    } catch {
      // Fallback below for limited event constructors (e.g. jsdom).
    }
  }
  const event = new Event('paste', { bubbles: true, cancelable: true, composed: true });
  Object.defineProperty(event, 'clipboardData', { value: dt });
  return event;
}

function collectDropTargets(root: Document | ShadowRoot, composer: HTMLElement | null): Element[] {
  const targets: Element[] = [];
  const seen = new Set<Element>();

  const push = (el: Element | null) => {
    if (el && !seen.has(el)) {
      seen.add(el);
      targets.push(el);
    }
  };

  for (const selector of DROPZONE_SELECTORS) {
    querySelectorAllFast(root, selector, false).forEach(push);
  }
  if (targets.length === 0) {
    for (const selector of DROPZONE_SELECTORS) {
      querySelectorAllDeep(root, selector).forEach(push);
    }
  }
  push(composer);
  push(root.querySelector('main'));

  return targets;
}

export async function injectFilesIntoGemini(
  files: File[],
  options: InjectOptions = {},
): Promise<InjectionResult> {
  const root = options.root ?? document;
  const chipWaitMs = options.chipWaitMs ?? 2500;
  const pollIntervalMs = options.pollIntervalMs ?? 150;
  const log = options.onStep ?? (() => {});
  const attempts: InjectionAttempt[] = [];

  if (files.length === 0) {
    return {
      ok: false,
      strategy: 'fallback',
      chipDetected: false,
      attempts,
      reason: 'Không có file nào để bơm vào Gemini.',
    };
  }

  const composer = findComposer(root);
  if (!composer) {
    return {
      ok: false,
      strategy: 'fallback',
      chipDetected: false,
      attempts,
      reason: 'Không tìm thấy ô nhập liệu (composer) của Gemini.',
    };
  }

  // Strategy A: route files to compatible existing <input type="file"> elements.
  const fileInputs = collectCandidateFileInputs(root);
  let remainingFiles: File[] = [...files];

  if (fileInputs.length > 0) {
    const plan = routeFilesToInputs(fileInputs, files);
    log(
      'info',
      `Thử Strategy A (file-input): tìm thấy ${fileInputs.length} input, phân tuyến thành ${plan.groups.length} nhóm.`,
    );

    const injectedByInput: File[] = [];
    const failedFromInput: File[] = [...plan.unmatchedFiles];

    for (const group of plan.groups) {
      const groupNames = group.files.map((f) => f.name);
      const acceptLabel = group.input.getAttribute('accept') || '(all)';
      const baseline = snapshotAttachmentState(root, composer);
      // Scale chip wait budget for multi-shard / multi-file uploads so Gemini finishes rendering all chips.
      const groupWaitMs =
        chipWaitMs >= 1000
          ? Math.min(8000, chipWaitMs + Math.max(0, group.files.length - 1) * 1000)
          : chipWaitMs;
      try {
        const dt = buildDataTransfer(group.files);
        assignFilesToInput(group.input, group.files, dt);
        group.input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        group.input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));

        const detected = await waitForAttachmentChip(
          groupNames,
          baseline,
          groupWaitMs,
          pollIntervalMs,
          root,
          composer,
          group.files.length,
        );

        if (detected) {
          injectedByInput.push(...group.files);
          attempts.push({
            strategy: 'file-input',
            ok: true,
            detail: `input[${group.inputIndex}] (accept="${acceptLabel}", multiple=${group.input.multiple}) nhận ${group.files.length} file: ${groupNames.join(', ')}.`,
          });
        } else {
          const partialSnap = snapshotAttachmentState(root, composer);
          const actualDelta = Math.max(0, partialSnap.chipCount - baseline.chipCount);
          if (isChipDetected(partialSnap, baseline, groupNames, 1)) {
            injectedByInput.push(...group.files);
            attempts.push({
              strategy: 'file-input',
              ok: true,
              detail: `input[${group.inputIndex}] đã tạo ${actualDelta}/${group.files.length} chip đính kèm (kiểm tra lại số lượng file trong Gemini).`,
            });
          } else {
            failedFromInput.push(...group.files);
            attempts.push({
              strategy: 'file-input',
              ok: false,
              detail: `input[${group.inputIndex}] (accept="${acceptLabel}") không tạo ra chip trong ${groupWaitMs}ms.`,
            });
          }
        }
      } catch (err) {
        failedFromInput.push(...group.files);
        attempts.push({
          strategy: 'file-input',
          ok: false,
          detail: `input[${group.inputIndex}] lỗi: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }

    if (failedFromInput.length === 0 && injectedByInput.length === files.length) {
      focusComposer(composer);
      log('success', `Strategy A thành công: đã đính kèm ${injectedByInput.length} file.`);
      return {
        ok: true,
        strategy: 'file-input',
        chipDetected: true,
        attempts,
      };
    }

    if (injectedByInput.length > 0) {
      remainingFiles = failedFromInput;
      log(
        'warn',
        `Strategy A đính kèm được ${injectedByInput.length}/${files.length} file; thử fallback cho ${remainingFiles.length} file còn lại.`,
        remainingFiles.map((f) => f.name).join(', '),
      );
    } else {
      log('warn', 'Strategy A chưa phát hiện chip mới; chuyển sang thử Drag & Drop.');
    }
  } else {
    attempts.push({
      strategy: 'file-input',
      ok: false,
      detail: 'Không tìm thấy thẻ <input type="file"> có sẵn trong DOM.',
    });
    log('warn', 'Strategy A bỏ qua: không có sẵn <input type="file"> trong DOM.');
  }

  const remainingNames = remainingFiles.map((f) => f.name);

  // Strategy B1: Drag & Drop onto dropzone/composer
  const dropTargets = collectDropTargets(root, composer);
  if (dropTargets.length > 0) {
    log('info', `Thử Strategy B1 (drag-drop) cho ${remainingFiles.length} file trên ${dropTargets.length} vùng thả.`);
    const baseline = snapshotAttachmentState(root, composer);
    let dispatchedAny = false;

    for (const target of dropTargets.slice(0, 3)) {
      try {
        const dt = buildDataTransfer(remainingFiles);
        target.dispatchEvent(createDragEvent('dragenter', dt));
        target.dispatchEvent(createDragEvent('dragover', dt));
        target.dispatchEvent(createDragEvent('drop', dt));
        dispatchedAny = true;

        const detected = await waitForAttachmentChip(
          remainingNames,
          baseline,
          chipWaitMs,
          pollIntervalMs,
          root,
          composer,
          1,
        );
        if (detected) {
          focusComposer(composer);
          attempts.push({
            strategy: 'drag-drop',
            ok: true,
            detail: `drop lên <${target.tagName.toLowerCase()}> tạo ra attachment chip.`,
          });
          log('success', `Strategy B1 thành công trên <${target.tagName.toLowerCase()}>.`);
          return {
            ok: true,
            strategy: 'drag-drop',
            chipDetected: true,
            attempts,
          };
        }
      } catch (err) {
        attempts.push({
          strategy: 'drag-drop',
          ok: false,
          detail: `drop lỗi trên <${target.tagName.toLowerCase()}>: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }

    if (dispatchedAny) {
      attempts.push({
        strategy: 'drag-drop',
        ok: false,
        detail: `Đã dispatch sự kiện drag/drop nhưng không thấy attachment chip trong ${chipWaitMs}ms.`,
      });
    }
  } else {
    attempts.push({
      strategy: 'drag-drop',
      ok: false,
      detail: 'Không tìm thấy dropzone mục tiêu.',
    });
  }

  // Strategy B2: Clipboard Paste onto composer
  log('info', 'Thử Strategy B2 (clipboard-paste) trực tiếp vào ô nhập liệu.');
  try {
    const baseline = snapshotAttachmentState(root, composer);
    focusComposer(composer);
    const dt = buildDataTransfer(remainingFiles);
    composer.dispatchEvent(createPasteEvent(dt));

    const detected = await waitForAttachmentChip(
      remainingNames,
      baseline,
      chipWaitMs,
      pollIntervalMs,
      root,
      composer,
      1,
    );
    if (detected) {
      focusComposer(composer);
      attempts.push({
        strategy: 'clipboard-paste',
        ok: true,
        detail: 'ClipboardEvent paste tạo ra attachment chip.',
      });
      log('success', 'Strategy B2 (clipboard-paste) thành công.');
      return {
        ok: true,
        strategy: 'clipboard-paste',
        chipDetected: true,
        attempts,
      };
    }

    attempts.push({
      strategy: 'clipboard-paste',
      ok: false,
      detail: `Đã dispatch paste nhưng không thấy attachment chip trong ${chipWaitMs}ms.`,
    });
  } catch (err) {
    attempts.push({
      strategy: 'clipboard-paste',
      ok: false,
      detail: `paste lỗi: ${err instanceof Error ? err.message : String(err)}`,
    });
  }

  focusComposer(composer);
  const strategy: InjectionStrategy = 'fallback';
  log('warn', 'Tất cả chiến lược tự động đều chưa phát hiện chip. Chuyển sang Fallback thủ công.');

  return {
    ok: false,
    strategy,
    chipDetected: false,
    attempts,
    reason:
      'Không phát hiện được file đính kèm (chip) sau khi thử file-input, drag-drop và clipboard-paste. Bạn có thể tải file hoặc copy nội dung rồi đính kèm thủ công.',
  };
}

// ---------------------------------------------------------------------------
// Response Detection, Markdown Extraction & Inline Checkpoint Button
// ---------------------------------------------------------------------------

/**
 * Finds outer Gemini model response containers without nested duplicates.
 * Uses direct native selectors (zero querySelectorAll('*') overhead).
 */
export function findModelResponses(root: Document | ShadowRoot = document): Element[] {
  const direct = Array.from(root.querySelectorAll('model-response'));
  if (direct.length > 0) {
    return direct;
  }

  const candidates: Element[] = [];
  const seen = new Set<Element>();

  for (const selector of RESPONSE_CONTAINER_SELECTORS) {
    root.querySelectorAll(selector).forEach((el) => {
      if (!seen.has(el)) {
        seen.add(el);
        candidates.push(el);
      }
    });
  }

  const candidateSet = new Set(candidates);
  return candidates.filter((el) => {
    let parent = el.parentElement;
    while (parent) {
      if (candidateSet.has(parent)) {
        return false;
      }
      parent = parent.parentElement;
    }
    return true;
  });
}

function findResponseContentElement(responseEl: Element): Element {
  for (const selector of RESPONSE_CONTENT_SELECTORS) {
    const found = responseEl.matches(selector) ? responseEl : responseEl.querySelector(selector);
    if (found) {
      return found;
    }
  }
  return responseEl;
}

export function extractResponseMarkdown(responseEl: Element): string {
  const contentEl = findResponseContentElement(responseEl);
  return convertElementToMarkdown(contentEl);
}

export function captureLatestGeminiResponse(
  root: Document | ShadowRoot = document,
): LatestResponseCaptureResult {
  const responses = findModelResponses(root);
  if (responses.length === 0) {
    return {
      ok: false,
      error: 'Chưa tìm thấy phản hồi nào của Gemini trên trang này.',
    };
  }

  for (let i = responses.length - 1; i >= 0; i--) {
    const markdown = extractResponseMarkdown(responses[i]);
    if (markdown.trim()) {
      return {
        ok: true,
        markdown,
        responseCount: responses.length,
      };
    }
  }

  return {
    ok: false,
    error: 'Phản hồi mới nhất của Gemini đang trống hoặc chưa hiển thị xong.',
  };
}

function findActionBarInsideResponse(responseEl: Element): Element | null {
  for (const selector of RESPONSE_ACTION_BAR_SELECTORS) {
    const found = responseEl.querySelector(selector);
    if (found) {
      return found;
    }
  }

  // Fallback: locate a container holding a copy/thumb button inside this response.
  const actionBtn = responseEl.querySelector(
    'button[aria-label*="copy" i], button[aria-label*="sao chép" i], button[aria-label*="good" i], button[aria-label*="bad" i], button[data-test-id*="copy" i]',
  );
  if (actionBtn?.parentElement && responseEl.contains(actionBtn.parentElement)) {
    return actionBtn.parentElement;
  }

  return null;
}

const INLINE_STYLE_ID = 'gp-inline-styles';

function ensureInlineButtonStyles(root: Document | ShadowRoot): void {
  const doc = root instanceof Document ? root : document;
  if (doc.getElementById(INLINE_STYLE_ID)) {
    return;
  }

  const style = doc.createElement('style');
  style.id = INLINE_STYLE_ID;
  style.textContent = `
    .gp-inline-checkpoint-btn {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 32px;
      height: 32px;
      margin: 0 2px;
      padding: 0;
      border: none;
      border-radius: 9999px;
      background: transparent;
      color: inherit;
      cursor: pointer;
      flex-shrink: 0;
      align-self: center;
      opacity: 0.84;
      vertical-align: middle;
      transition: background-color 0.14s ease, opacity 0.14s ease, color 0.14s ease;
    }
    .gp-inline-checkpoint-btn:hover,
    .gp-inline-checkpoint-btn:focus-visible {
      opacity: 1;
      background-color: color-mix(in srgb, currentColor 11%, transparent);
      outline: none;
    }
    .gp-inline-checkpoint-btn svg {
      width: 18px;
      height: 18px;
      flex-shrink: 0;
      pointer-events: none;
    }
    .gp-inline-checkpoint-btn.gp-inline-saved {
      opacity: 1;
      color: #81c995;
    }
    .gp-inline-tooltip {
      position: absolute;
      bottom: calc(100% + 8px);
      left: 50%;
      transform: translateX(-50%);
      padding: 4px 8px;
      border-radius: 6px;
      background: #282a2c;
      color: #f1f3f4;
      font-family: 'Google Sans Text', 'Google Sans', system-ui, -apple-system, sans-serif;
      font-size: 11.5px;
      font-weight: 500;
      line-height: 1.25;
      white-space: nowrap;
      pointer-events: none;
      opacity: 0;
      visibility: hidden;
      z-index: 2147483640;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.28);
      transition: opacity 0.12s ease;
    }
    .gp-inline-checkpoint-btn:hover .gp-inline-tooltip,
    .gp-inline-checkpoint-btn:focus-visible .gp-inline-tooltip {
      opacity: 1;
      visibility: visible;
    }
    .gp-inline-checkpoint-fallback {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 30px;
      margin-top: 4px;
      padding: 0 10px;
      border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
      border-radius: 9999px;
      background: transparent;
      color: inherit;
      font-family: inherit;
      font-size: 12px;
      font-weight: 500;
      line-height: 1;
      cursor: pointer;
      opacity: 0.85;
      transition: background-color 0.14s ease, opacity 0.14s ease;
    }
    .gp-inline-checkpoint-fallback:hover,
    .gp-inline-checkpoint-fallback:focus-visible {
      opacity: 1;
      background-color: color-mix(in srgb, currentColor 10%, transparent);
      outline: none;
    }
    .gp-inline-checkpoint-fallback svg {
      width: 15px;
      height: 15px;
      flex-shrink: 0;
    }
    @media (prefers-reduced-motion: reduce) {
      .gp-inline-checkpoint-btn,
      .gp-inline-tooltip,
      .gp-inline-checkpoint-fallback {
        transition: none;
      }
    }
  `;
  (doc.head ?? doc.documentElement).appendChild(style);
}

function resolveActionBarPlacement(responseEl: Element): {
  target: Element;
  beforeNode: ChildNode | null;
  isFallback: boolean;
} | null {
  // Primary placement: directly inside div.buttons-container-v2 (native icon cluster).
  const buttonsContainer =
    responseEl.querySelector('message-actions div.buttons-container-v2') ??
    responseEl.querySelector('div.buttons-container-v2');

  if (buttonsContainer) {
    const innerRow = resolveActionRowTarget(buttonsContainer);
    // Prefer inserting right after the Copy button or immediately before the More menu button.
    const moreBtn = innerRow.querySelector(
      '.more-menu-button, [data-test-id*="more" i], button[aria-label*="more" i], button[aria-label*="tùy chọn" i]',
    );
    if (moreBtn) {
      const moreWrapper =
        moreBtn.parentElement && moreBtn.parentElement !== innerRow && innerRow.contains(moreBtn.parentElement)
          ? moreBtn.parentElement
          : moreBtn;
      if (moreWrapper.parentNode === innerRow) {
        return { target: innerRow, beforeNode: moreWrapper, isFallback: false };
      }
    }
    return { target: innerRow, beforeNode: null, isFallback: false };
  }

  // Fallback placement: compact flush-left ghost pill inside message-actions.
  const msgActions = responseEl.querySelector('message-actions');
  if (msgActions) {
    return { target: msgActions, beforeNode: null, isFallback: true };
  }

  const bar = findActionBarInsideResponse(responseEl);
  if (bar) {
    return { target: resolveActionRowTarget(bar), beforeNode: null, isFallback: false };
  }

  return null;
}

function resolveActionRowTarget(actionBar: Element): Element {
  const directDivs = Array.from(actionBar.children).filter(
    (child) => child.tagName === 'DIV' && child.querySelector('button'),
  );
  if (directDivs.length === 1 && actionBar.querySelectorAll(':scope > button').length === 0) {
    return directDivs[0];
  }
  return actionBar;
}

function createBookmarkPlusIconSvg(size = 18): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const paths = [
    'm19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z',
    'M12 7v6',
    'M15 10H9',
  ];
  for (const d of paths) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

function createCheckIconSvg(size = 18): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const poly = document.createElementNS(ns, 'polyline');
  poly.setAttribute('points', '20 6 9 17 4 12');
  svg.appendChild(poly);
  return svg;
}

function setCircularButtonState(btn: HTMLButtonElement, icon: SVGSVGElement, tooltipText: string): void {
  btn.replaceChildren();
  btn.appendChild(icon);
  const tooltip = document.createElement('span');
  tooltip.className = 'gp-inline-tooltip';
  tooltip.textContent = tooltipText;
  btn.appendChild(tooltip);
}

function setFallbackButtonState(btn: HTMLButtonElement, icon: SVGSVGElement, label: string): void {
  btn.replaceChildren();
  btn.appendChild(icon);
  const span = document.createElement('span');
  span.textContent = label;
  btn.appendChild(span);
}

function createInlineCheckpointButton(
  responseEl: Element,
  onCapture: (markdown: string) => void,
  isFallback: boolean,
): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.setAttribute(INLINE_CHECKPOINT_BTN_ATTR, 'true');
  btn.setAttribute('aria-label', 'Lưu làm Checkpoint');

  if (isFallback) {
    btn.className = 'gp-inline-checkpoint-fallback';
    btn.setAttribute('title', 'Lưu làm Checkpoint');
    setFallbackButtonState(btn, createBookmarkPlusIconSvg(15), 'Lưu làm Checkpoint');
  } else {
    btn.className = 'gp-inline-checkpoint-btn';
    setCircularButtonState(btn, createBookmarkPlusIconSvg(18), 'Lưu làm Checkpoint');
  }

  let resetTimer: number | null = null;

  btn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();

    if (resetTimer !== null) {
      window.clearTimeout(resetTimer);
    }

    const markdown = extractResponseMarkdown(responseEl);
    if (!markdown.trim()) {
      if (isFallback) {
        setFallbackButtonState(btn, createBookmarkPlusIconSvg(15), 'Chưa có nội dung');
      } else {
        setCircularButtonState(btn, createBookmarkPlusIconSvg(18), 'Chưa có nội dung');
      }
      resetTimer = window.setTimeout(() => {
        if (isFallback) {
          setFallbackButtonState(btn, createBookmarkPlusIconSvg(15), 'Lưu làm Checkpoint');
        } else {
          setCircularButtonState(btn, createBookmarkPlusIconSvg(18), 'Lưu làm Checkpoint');
        }
      }, 1200);
      return;
    }

    onCapture(markdown);
    btn.classList.add('gp-inline-saved');
    if (isFallback) {
      setFallbackButtonState(btn, createCheckIconSvg(15), 'Đã gửi');
    } else {
      setCircularButtonState(btn, createCheckIconSvg(18), 'Đã lưu sang Panel');
    }

    resetTimer = window.setTimeout(() => {
      btn.classList.remove('gp-inline-saved');
      if (isFallback) {
        setFallbackButtonState(btn, createBookmarkPlusIconSvg(15), 'Lưu làm Checkpoint');
      } else {
        setCircularButtonState(btn, createBookmarkPlusIconSvg(18), 'Lưu làm Checkpoint');
      }
    }, 1200);
  });

  return btn;
}

// Strict chat history containers ONLY.
// NEVER include 'chat-window-content' because it wraps BOTH #chat-history and input-area-v2.
const CHAT_HISTORY_SELECTORS = [
  'infinite-scroller[data-test-id="chat-history-container"]',
  '#chat-history',
] as const;

const RELEVANT_MUTATION_SELECTOR =
  'model-response, response-container, message-actions, .buttons-container-v2, message-content';

const COMPOSER_AREA_SELECTOR = 'input-area-v2, rich-textarea, .ql-editor';

const INLINE_LEAF_TAGS = new Set([
  'SPAN',
  'BR',
  'P',
  'B',
  'I',
  'STRONG',
  'EM',
  'CODE',
  'LI',
  'A',
  'PATH',
  'SVG',
  'IMG',
]);

const TYPING_IDLE_GUARD_MS = 1000;
const OBSERVER_DEBOUNCE_MS = 500;

let lastGlobalTypingAt = 0;

/**
 * Returns true if the user pressed a key inside Gemini's composer within windowMs.
 */
export function isUserActivelyTyping(windowMs = TYPING_IDLE_GUARD_MS): boolean {
  return lastGlobalTypingAt > 0 && Date.now() - lastGlobalTypingAt < windowMs;
}

/** Test-only helper to clear module-level typing timestamp between test cases. */
export function resetTypingStateForTests(): void {
  lastGlobalTypingAt = 0;
}

export interface MountInlineCheckpointOptions {
  isContextAlive?: () => boolean;
  onContextInvalidated?: () => void;
}

function findChatHistoryContainer(root: Document | ShadowRoot): Element | null {
  for (const selector of CHAT_HISTORY_SELECTORS) {
    const match = root.querySelector(selector);
    if (match) {
      return match;
    }
  }
  return null;
}

function isInsideComposerArea(node: Node | null): boolean {
  if (!node) return false;
  const el = node instanceof Element ? node : node.parentElement;
  if (!el) return false;
  try {
    return Boolean(el.closest(COMPOSER_AREA_SELECTOR));
  } catch {
    return false;
  }
}

function mutationHasRelevantNode(mutation: MutationRecord): boolean {
  if (mutation.type !== 'childList' || mutation.addedNodes.length === 0) {
    return false;
  }
  if (isInsideComposerArea(mutation.target)) {
    return false;
  }

  for (let i = 0; i < mutation.addedNodes.length; i++) {
    const node = mutation.addedNodes[i];
    if (!(node instanceof Element)) {
      continue;
    }
    if (node.hasAttribute(INLINE_CHECKPOINT_BTN_ATTR)) {
      continue;
    }
    if (node.childElementCount === 0 && INLINE_LEAF_TAGS.has(node.tagName)) {
      continue;
    }
    if (node.matches(RELEVANT_MUTATION_SELECTOR)) {
      return true;
    }
    if (node.childElementCount > 0 && node.querySelector(RELEVANT_MUTATION_SELECTOR)) {
      return true;
    }
  }
  return false;
}

type IdleHandle = number;

function scheduleIdle(fn: () => void): { kind: 'idle' | 'timeout'; id: IdleHandle } {
  if (typeof window.requestIdleCallback === 'function') {
    return { kind: 'idle', id: window.requestIdleCallback(fn, { timeout: 1000 }) };
  }
  return { kind: 'timeout', id: window.setTimeout(fn, 0) };
}

function cancelIdle(handle: { kind: 'idle' | 'timeout'; id: IdleHandle } | null): void {
  if (!handle) return;
  if (handle.kind === 'idle' && typeof window.cancelIdleCallback === 'function') {
    window.cancelIdleCallback(handle.id);
  } else {
    window.clearTimeout(handle.id);
  }
}

/**
 * Injects a native-styled monochrome Checkpoint button inside Gemini's
 * div.buttons-container-v2 action bar with zero typing overhead:
 * - Scopes MutationObserver strictly to #chat-history / infinite-scroller (never chat-window-content).
 * - Bootstrap observer disconnects immediately once the history container mounts.
 * - Ignores all mutations inside input-area-v2 / rich-textarea / .ql-editor.
 * - Filters addedNodes selectively and skips processed elements in O(1) via WeakSet.
 * - Defers work during active typing (1000ms window), debounces 500ms, runs in requestIdleCallback.
 * - Re-binds observer on both popstate and Navigation API navigatesuccess for Angular SPA switches.
 * - Supports self-disposal when extension context is invalidated.
 */
export function mountInlineCheckpointButtons(
  onCapture: (markdown: string) => void,
  root: Document | ShadowRoot = document,
  options: MountInlineCheckpointOptions = {},
): () => void {
  const processedResponses = new WeakSet<Element>();
  const processedActionBars = new WeakSet<Element>();
  let lastTypingAt = 0;
  let debounceTimer: number | null = null;
  let idleHandle: { kind: 'idle' | 'timeout'; id: IdleHandle } | null = null;
  let observedHistoryEl: Element | null = null;
  let historyObserver: MutationObserver | null = null;
  let bootstrapObserver: MutationObserver | null = null;
  let disposed = false;

  const eventRoot = root instanceof Document ? root : document;
  const nav = (window as unknown as { navigation?: EventTarget }).navigation;

  let dispose: () => void = () => {};

  const checkAlive = (): boolean => {
    if (disposed) return false;
    if (options.isContextAlive && !options.isContextAlive()) {
      dispose();
      options.onContextInvalidated?.();
      return false;
    }
    return true;
  };

  const guardedOnCapture = (markdown: string) => {
    if (!checkAlive()) return;
    onCapture(markdown);
  };

  const syncButtons = () => {
    if (!checkAlive()) return;
    ensureInlineButtonStyles(root);

    const responses = findModelResponses(root);
    for (const responseEl of responses) {
      if (processedResponses.has(responseEl)) {
        continue;
      }

      if (responseEl.querySelector(`[${INLINE_CHECKPOINT_BTN_ATTR}="true"]`)) {
        processedResponses.add(responseEl);
        continue;
      }

      const contentEl = findResponseContentElement(responseEl);
      if (!(contentEl.textContent ?? '').trim()) {
        continue;
      }

      const placement = resolveActionBarPlacement(responseEl);
      if (!placement || processedActionBars.has(placement.target)) {
        continue;
      }

      if (placement.target.querySelector(`[${INLINE_CHECKPOINT_BTN_ATTR}="true"]`)) {
        processedActionBars.add(placement.target);
        processedResponses.add(responseEl);
        continue;
      }

      const btn = createInlineCheckpointButton(responseEl, guardedOnCapture, placement.isFallback);
      if (placement.beforeNode) {
        placement.target.insertBefore(btn, placement.beforeNode);
      } else {
        placement.target.appendChild(btn);
      }
      processedActionBars.add(placement.target);
      processedResponses.add(responseEl);
    }
  };

  const scheduleSync = (delayMs = OBSERVER_DEBOUNCE_MS) => {
    if (!checkAlive()) return;
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
    }
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      if (!checkAlive()) return;

      const elapsedSinceTyping = Date.now() - lastTypingAt;
      if (lastTypingAt > 0 && elapsedSinceTyping < TYPING_IDLE_GUARD_MS) {
        scheduleSync(TYPING_IDLE_GUARD_MS - elapsedSinceTyping + 50);
        return;
      }

      cancelIdle(idleHandle);
      idleHandle = scheduleIdle(() => {
        idleHandle = null;
        if (!checkAlive()) return;
        attachHistoryObserverIfNeeded();
        syncButtons();
      });
    }, delayMs);
  };

  const attachHistoryObserverIfNeeded = () => {
    if (!checkAlive()) return;
    const container = findChatHistoryContainer(root);
    if (!container) {
      // Container not mounted yet (or removed during SPA transition): use lightweight bootstrap observer.
      if (historyObserver) {
        historyObserver.disconnect();
        historyObserver = null;
        observedHistoryEl = null;
      }
      if (!bootstrapObserver) {
        const bootTarget = root instanceof Document ? root.body ?? root.documentElement : root;
        if (bootTarget) {
          bootstrapObserver = new MutationObserver((mutations) => {
            if (!checkAlive()) return;
            // Short-circuit composer mutations first and avoid querying DOM per mutation.
            let sawNonComposerElement = false;
            for (const m of mutations) {
              if (m.type !== 'childList' || m.addedNodes.length === 0) continue;
              if (isInsideComposerArea(m.target)) continue;
              for (let i = 0; i < m.addedNodes.length; i++) {
                const node = m.addedNodes[i];
                if (!(node instanceof Element)) continue;
                if (node.childElementCount === 0 && INLINE_LEAF_TAGS.has(node.tagName)) continue;
                sawNonComposerElement = true;
                break;
              }
              if (sawNonComposerElement) break;
            }
            if (!sawNonComposerElement) return;
            if (findChatHistoryContainer(root)) {
              bootstrapObserver?.disconnect();
              bootstrapObserver = null;
              attachHistoryObserverIfNeeded();
              scheduleSync();
            }
          });
          bootstrapObserver.observe(bootTarget, { childList: true, subtree: true });
        }
      }
      return;
    }

    if (observedHistoryEl === container && historyObserver) {
      return;
    }

    bootstrapObserver?.disconnect();
    bootstrapObserver = null;
    historyObserver?.disconnect();

    observedHistoryEl = container;
    historyObserver = new MutationObserver((mutations) => {
      if (!checkAlive()) return;
      for (const m of mutations) {
        if (mutationHasRelevantNode(m)) {
          scheduleSync();
          return;
        }
      }
    });
    historyObserver.observe(container, { childList: true, subtree: true });
  };

  // Passive typing guard: zero blocking on keystrokes.
  const onKeyDown = (event: KeyboardEvent) => {
    if (!checkAlive()) return;
    if (isInsideComposerArea(event.target as Node | null)) {
      const now = Date.now();
      lastTypingAt = now;
      lastGlobalTypingAt = now;
    }
  };
  eventRoot.addEventListener('keydown', onKeyDown, { passive: true, capture: true });

  // SPA navigation listener to re-scope observer when switching chats (popstate + Navigation API).
  const onNav = () => {
    if (!checkAlive()) return;
    if (observedHistoryEl && !observedHistoryEl.isConnected) {
      observedHistoryEl = null;
    }
    attachHistoryObserverIfNeeded();
    scheduleSync();
  };
  window.addEventListener('popstate', onNav, { passive: true });
  nav?.addEventListener('navigatesuccess', onNav);

  dispose = () => {
    if (disposed) return;
    disposed = true;
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    cancelIdle(idleHandle);
    idleHandle = null;
    historyObserver?.disconnect();
    historyObserver = null;
    bootstrapObserver?.disconnect();
    bootstrapObserver = null;
    eventRoot.removeEventListener('keydown', onKeyDown, { capture: true });
    window.removeEventListener('popstate', onNav);
    nav?.removeEventListener('navigatesuccess', onNav);
  };

  syncButtons();
  attachHistoryObserverIfNeeded();

  return dispose;
}

/**
 * Lightweight read-only typography reader so the Side Panel can match
 * Gemini's live computed fontFamily & fontSize.
 */
export function getGeminiTypography(root: Document = document): GeminiTypography {
  const target =
    root.querySelector('message-content .markdown') ??
    root.querySelector('message-content') ??
    root.body ??
    root.documentElement;

  if (!target) {
    return {
      fontFamily: "'Google Sans Text', 'Google Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
      fontSize: '14px',
    };
  }

  const computed = window.getComputedStyle(target);
  return {
    fontFamily:
      computed.fontFamily ||
      "'Google Sans Text', 'Google Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
    fontSize: computed.fontSize || '14px',
  };
}

// ---------------------------------------------------------------------------
// Chat Title & Sanitized DOM Diagnostics
// ---------------------------------------------------------------------------

export function extractChatTitle(chatId?: string, root: Document = document): string {
  if (chatId) {
    // Fast direct query (never querySelectorAll('*')).
    const links = root.querySelectorAll<HTMLAnchorElement>('a[href*="/app/"]');
    for (let i = 0; i < links.length; i++) {
      const a = links[i];
      const href = a.getAttribute('href');
      if (!href || !href.includes(`/app/${chatId}`)) continue;
      const cleanedLink = cleanGeminiChatTitle(a.textContent ?? a.getAttribute('title'));
      if (cleanedLink) {
        return cleanedLink;
      }
    }
  }

  return cleanGeminiChatTitle(root.title) ?? 'Chat mới';
}

/**
 * Passive, one-shot reader for sidebar chat titles using direct a[href*="/app/"] query.
 * Zero querySelectorAll('*'), zero MutationObserver, zero timers.
 * Skips immediately if the user is actively typing.
 */
export function readSidebarChatTitles(root: Document = document): {
  entries: SidebarChatTitleEntry[];
  skippedTyping: boolean;
  linkCount: number;
} {
  if (isUserActivelyTyping()) {
    return { entries: [], skippedTyping: true, linkCount: 0 };
  }

  const links = root.querySelectorAll<HTMLAnchorElement>('a[href*="/app/"]');
  const seen = new Set<string>();
  const entries: SidebarChatTitleEntry[] = [];

  for (let i = 0; i < links.length; i++) {
    const anchor = links[i];
    const rawHref = anchor.getAttribute('href');
    if (!rawHref) continue;

    let resolvedUrl: string;
    try {
      resolvedUrl = new URL(rawHref, 'https://gemini.google.com').toString();
    } catch {
      continue;
    }

    const parsed = parseGeminiUrl(resolvedUrl);
    if (!parsed.isGemini || !parsed.isChatPage || !parsed.chatId || seen.has(parsed.chatId)) {
      continue;
    }

    const rawText = (anchor.textContent ?? '').trim();
    const candidate = rawText || anchor.getAttribute('title') || anchor.getAttribute('aria-label');
    const cleaned = cleanGeminiChatTitle(candidate);
    if (!cleaned) continue;

    seen.add(parsed.chatId);
    entries.push({ chatId: parsed.chatId, title: cleaned });
  }

  return { entries, skippedTyping: false, linkCount: links.length };
}

function getAncestorChain(el: Element, maxDepth = 5): string[] {
  const chain: string[] = [];
  let current: Element | null = el.parentElement;
  for (let i = 0; i < maxDepth && current; i++) {
    const tag = current.tagName.toLowerCase();
    const id = current.id ? `#${current.id}` : '';
    const testId = current.getAttribute('data-test-id');
    chain.push(testId ? `${tag}${id}[data-test-id="${testId}"]` : `${tag}${id}`);
    current = current.parentElement;
  }
  return chain;
}

function describeElement(el: Element): DiagnosticElementInfo {
  const className = typeof el.className === 'string' ? el.className.trim().slice(0, 200) : '';
  return {
    tag: el.tagName.toLowerCase(),
    id: el.id ?? '',
    className,
    role: el.getAttribute('role') ?? '',
    ariaLabel: el.getAttribute('aria-label') ?? '',
    contentEditable: el.getAttribute('contenteditable') ?? '',
    dataTestId: el.getAttribute('data-test-id') ?? '',
    matTooltip: el.getAttribute('mattooltip') ?? '',
    inShadowRoot: isElementInShadowRoot(el),
    ancestorChain: getAncestorChain(el),
  };
}

/**
 * Read-only health check inspecting core Gemini selectors without mutating DOM
 * or triggering any upload/send events.
 */
export function checkSelectorHealth(root: Document = document): AdapterHealthReport {
  const sanitizedPathname = sanitizeGeminiPathname(root.location?.pathname ?? window.location.pathname);
  // Strictly fast native light-DOM queries (zero querySelectorAll('*') overhead).
  const composer =
    COMPOSER_SELECTORS.map((sel) => root.querySelector<HTMLElement>(sel)).find(
      (el) => el && isElementVisible(el),
    ) ?? null;
  const fileInputs = collectCandidateFileInputs(root, false);

  const probeDoc = new File([''], 'probe.md', { type: 'text/markdown' });
  const probeImg = new File([''], 'probe.png', { type: 'image/png' });
  const docInputs = fileInputs.filter((inp) => doesInputAcceptFile(inp, probeDoc));
  const mediaInputs = fileInputs.filter((inp) => doesInputAcceptFile(inp, probeImg));

  const dropzone =
    querySelectorFast(root, 'div.xap-uploader-dropzone[file-drop-zone]', false) ??
    querySelectorFast(root, '[file-drop-zone], [xapfiledropzone]', false);

  const responses = findModelResponses(root);
  const actionBars = responses
    .map((el) => findActionBarInsideResponse(el))
    .filter((bar): bar is Element => Boolean(bar));
  const mountedButtons = querySelectorAllFast(root, `[${INLINE_CHECKPOINT_BTN_ATTR}="true"]`, false);

  return {
    composer: composer
      ? { ok: true, status: 'ok', detail: `<${composer.tagName.toLowerCase()}> sẵn sàng` }
      : { ok: false, status: 'error', detail: 'Không tìm thấy ô nhập liệu (composer).' },
    docFileInput:
      docInputs.length > 0
        ? { ok: true, status: 'ok', detail: `Tìm thấy ${docInputs.length}/${fileInputs.length} input nhận tài liệu (.md/.pdf/.docx).` }
        : { ok: false, status: 'error', detail: 'Không tìm thấy <input type="file"> nhận tài liệu.' },
    mediaFileInput:
      mediaInputs.length > 0
        ? { ok: true, status: 'ok', detail: `Tìm thấy ${mediaInputs.length}/${fileInputs.length} input nhận ảnh.` }
        : { ok: false, status: 'warn', detail: 'Chưa thấy <input type="file"> nhận ảnh riêng.' },
    dropzone: dropzone
      ? { ok: true, status: 'ok', detail: `<${dropzone.tagName.toLowerCase()}> sẵn sàng cho fallback drag-drop.` }
      : { ok: false, status: 'warn', detail: 'Không thấy dropzone (Strategy A vẫn có thể hoạt động).' },
    responseContainer:
      responses.length > 0
        ? { ok: true, status: 'ok', detail: `Tìm thấy ${responses.length} khối phản hồi (model-response).` }
        : { ok: true, status: 'warn', detail: 'Chưa có phản hồi trên trang này (bình thường nếu đang ở chat mới).' },
    actionBar:
      actionBars.length > 0
        ? {
            ok: true,
            status: 'ok',
            detail: `Tìm thấy ${actionBars.length} thanh nút hành động (${mountedButtons.length} nút Checkpoint đã gắn).`,
          }
        : responses.length > 0
          ? { ok: false, status: 'error', detail: 'Có phản hồi nhưng không tìm thấy thanh nút hành động (dùng nút dự phòng trong Side Panel).' }
          : { ok: true, status: 'warn', detail: 'Chờ có phản hồi đầu tiên để gắn nút inline.' },
    shadowRootCount: 0,
    sanitizedPathname,
  };
}

/**
 * Collects strictly sanitized structural DOM metadata for troubleshooting
 * injection & response selectors. NEVER reads innerText/textContent of prompts,
 * AI messages, or code blocks.
 */
export function collectDomDiagnostic(root: Document = document): DomDiagnosticSnapshot {
  const composerSelector = COMPOSER_SELECTORS.join(',');
  const composerCandidates = querySelectorAllDeep(root, composerSelector)
    .slice(0, 10)
    .map(describeElement);

  const fileInputs: DiagnosticFileInputInfo[] = querySelectorAllDeep<HTMLInputElement>(
    root,
    'input[type="file"]',
  )
    .slice(0, 10)
    .map((input) => ({
      id: input.id ?? '',
      className: typeof input.className === 'string' ? input.className.trim().slice(0, 160) : '',
      accept: input.getAttribute('accept') ?? '',
      multiple: input.multiple,
      parentTag: input.parentElement ? input.parentElement.tagName.toLowerCase() : '',
      inShadowRoot: isElementInShadowRoot(input),
    }));

  const dropzoneSelector = DROPZONE_SELECTORS.join(',');
  const dropzoneCandidates: DiagnosticDropzoneInfo[] = querySelectorAllDeep(root, dropzoneSelector)
    .slice(0, 12)
    .map((el) => ({
      tag: el.tagName.toLowerCase(),
      id: el.id ?? '',
      className: typeof el.className === 'string' ? el.className.trim().slice(0, 160) : '',
      attributes: Array.from(el.attributes)
        .map((attr) => attr.name)
        .filter(
          (name) =>
            name.startsWith('data-') ||
            name.includes('drop') ||
            name.includes('upload') ||
            name === 'role' ||
            name === 'aria-label',
        )
        .slice(0, 15),
      inShadowRoot: isElementInShadowRoot(el),
    }));

  const inputArea = findInputAreaContainer(root, findComposer(root));
  const buttonScope: Document | Element = inputArea ?? root;
  const uploadButtonCandidates = querySelectorAllDeep(buttonScope, UPLOAD_BUTTON_SELECTORS.join(','))
    .slice(0, 15)
    .map(describeElement);

  const attachmentPreviewCandidates = querySelectorAllDeep(
    buttonScope,
    ACTIVE_ATTACHMENT_CHIP_SELECTORS.join(','),
  )
    .filter((el) => !isInsideHistoricalMessage(el))
    .slice(0, 15)
    .map(describeElement);

  // Response structure metadata ONLY (zero text content).
  const responseCandidates = findModelResponses(root).slice(-5).map(describeElement);

  const responseActionBarCandidates: DiagnosticActionBarInfo[] = [];
  const seenBars = new Set<Element>();
  for (const responseEl of findModelResponses(root).slice(-5)) {
    const bar = findActionBarInsideResponse(responseEl);
    if (!bar || seenBars.has(bar)) continue;
    seenBars.add(bar);
    responseActionBarCandidates.push({
      tag: bar.tagName.toLowerCase(),
      id: bar.id ?? '',
      className: typeof bar.className === 'string' ? bar.className.trim().slice(0, 160) : '',
      dataTestId: bar.getAttribute('data-test-id') ?? '',
      ancestorChain: getAncestorChain(bar, 4),
      buttons: Array.from(bar.querySelectorAll('button'))
        .slice(0, 10)
        .map((b) => ({
          tag: b.tagName.toLowerCase(),
          role: b.getAttribute('role') ?? '',
          ariaLabel: b.getAttribute('aria-label') ?? '',
          dataTestId: b.getAttribute('data-test-id') ?? '',
          matTooltip: b.getAttribute('mattooltip') ?? '',
        })),
    });
  }

  const codeBlockCandidates: DiagnosticCodeBlockInfo[] = querySelectorAllDeep(
    root,
    'code-block, .code-block, pre',
  )
    .slice(-5)
    .map((el) => {
      const codeEl = el.querySelector('code');
      const header = el.querySelector('.code-block-decoration');
      const rawClasses = `${typeof el.className === 'string' ? el.className : ''} ${
        codeEl && typeof codeEl.className === 'string' ? codeEl.className : ''
      }`;
      const languageClasses = Array.from(
        new Set(rawClasses.match(/(?:language|lang)-[a-zA-Z0-9_+#.-]+/gi) ?? []),
      ).slice(0, 5);
      const childTags = Array.from(new Set(Array.from(el.children).map((c) => c.tagName.toLowerCase()))).slice(
        0,
        10,
      );

      return {
        tag: el.tagName.toLowerCase(),
        className: typeof el.className === 'string' ? el.className.trim().slice(0, 160) : '',
        languageClasses,
        childTags,
        headerClassName:
          header && typeof header.className === 'string' ? header.className.trim().slice(0, 120) : '',
        ancestorChain: getAncestorChain(el, 4),
      };
    });

  const customTags = new Set<string>();
  const scopeElements = inputArea ? querySelectorAllDeep(inputArea, '*') : querySelectorAllDeep(root, '*');
  for (const el of scopeElements) {
    const tag = el.tagName.toLowerCase();
    if (tag.includes('-')) {
      customTags.add(tag);
    }
    if (customTags.size >= 40) {
      break;
    }
  }

  return {
    timestamp: new Date().toISOString(),
    sanitizedPathname: sanitizeGeminiPathname(root.location?.pathname ?? window.location.pathname),
    composerCandidates,
    fileInputs,
    dropzoneCandidates,
    uploadButtonCandidates,
    attachmentPreviewCandidates,
    responseCandidates,
    responseActionBarCandidates,
    codeBlockCandidates,
    customElementsInInputArea: Array.from(customTags).sort(),
    shadowRootCount: countShadowRoots(root),
  };
}
