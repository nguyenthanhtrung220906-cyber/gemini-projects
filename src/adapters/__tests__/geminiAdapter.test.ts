import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  captureLatestGeminiResponse,
  checkSelectorHealth,
  collectDomDiagnostic,
  doesInputAcceptFile,
  extractChatTitle,
  findComposer,
  getGeminiTypography,
  injectFilesIntoGemini,
  insertPromptIntoComposer,
  mountInlineCheckpointButtons,
  readSidebarChatTitles,
  resetTypingStateForTests,
  routeFilesToInputs,
  snapshotAttachmentState,
} from '../geminiAdapter';

function createTestFile(name = 'PROJECT_CONTEXT_BUNDLE.md', type = 'text/markdown;charset=utf-8'): File {
  return new File(['# Hello Gemini'], name, { type });
}

function appendAttachmentChip(container: Element, label = 'PROJECT_CONTEXT_BUNDLE.md') {
  const chip = document.createElement('uploader-file-preview');
  chip.className = 'file-preview-chip';
  chip.textContent = label;
  container.appendChild(chip);
}

describe('geminiAdapter', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    resetTypingStateForTests();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('finds composer in light DOM and open Shadow DOM', () => {
    document.body.innerHTML = `
      <input-area-v2>
        <rich-textarea>
          <div class="ql-editor" contenteditable="true" role="textbox" aria-label="Enter a prompt here"></div>
        </rich-textarea>
      </input-area-v2>
    `;
    const foundLight = findComposer(document);
    expect(foundLight).not.toBeNull();
    expect(foundLight?.classList.contains('ql-editor')).toBe(true);

    document.body.innerHTML = '';
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'open' });
    const shadowEditor = document.createElement('div');
    shadowEditor.setAttribute('role', 'textbox');
    shadowEditor.setAttribute('contenteditable', 'true');
    shadow.appendChild(shadowEditor);
    document.body.appendChild(host);

    expect(findComposer(document)).toBe(shadowEditor);
  });

  it('insertPromptIntoComposer fills .ql-editor, fires input/change, focuses, and NEVER auto-sends', () => {
    document.body.innerHTML = `
      <input-area-v2>
        <rich-textarea>
          <div id="editor" class="ql-editor ql-blank" contenteditable="true" role="textbox"></div>
        </rich-textarea>
        <button id="send-btn" aria-label="Send message">Send</button>
      </input-area-v2>
    `;

    const editor = document.getElementById('editor') as HTMLElement;
    const sendBtn = document.getElementById('send-btn') as HTMLButtonElement;

    const inputSpy = vi.fn();
    const changeSpy = vi.fn();
    const keySpy = vi.fn();
    const sendSpy = vi.fn();

    editor.addEventListener('input', inputSpy);
    editor.addEventListener('change', changeSpy);
    editor.addEventListener('keydown', keySpy);
    sendBtn.addEventListener('click', sendSpy);

    const res = insertPromptIntoComposer('Dòng 1\n\nDòng 2', document);
    expect(res.ok).toBe(true);
    expect(editor.classList.contains('ql-blank')).toBe(false);
    expect(editor.textContent).toContain('Dòng 1');
    expect(editor.textContent).toContain('Dòng 2');
    expect(inputSpy).toHaveBeenCalled();
    expect(changeSpy).toHaveBeenCalled();
    expect(document.activeElement).toBe(editor);
    expect(keySpy).not.toHaveBeenCalled();
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it('scopes chip detection inside input-area-v2 and ignores historical user-query chips', () => {
    document.body.innerHTML = `
      <main>
        <div class="conversation-container">
          <user-query>
            <div class="file-preview-container">
              <user-query-file-preview>
                <uploader-file-preview class="file-preview-chip">OLD_CHAT_FILE.md</uploader-file-preview>
              </user-query-file-preview>
            </div>
          </user-query>
        </div>
        <input-area-v2>
          <uploader-file-preview-container id="active-chips"></uploader-file-preview-container>
          <rich-textarea>
            <div class="ql-editor" contenteditable="true" role="textbox"></div>
          </rich-textarea>
        </input-area-v2>
      </main>
    `;

    const before = snapshotAttachmentState(document);
    expect(before.chipCount).toBe(0);
    expect(before.nonComposerTextLower).not.toContain('old_chat_file.md');

    appendAttachmentChip(document.getElementById('active-chips')!, 'PROJECT_CONTEXT_BUNDLE.md');
    const after = snapshotAttachmentState(document);
    expect(after.chipCount).toBe(1);
    expect(after.nonComposerTextLower).toContain('project_context_bundle.md');
  });

  it('routes documents and images to matching Gemini hidden-file-input elements', () => {
    document.body.innerHTML = `
      <input-area-v2>
        <images-files-uploader>
          <input id="doc-in" class="hidden-file-input" type="file" accept=".txt,.md,.pdf,.docx" multiple />
        </images-files-uploader>
        <uploader>
          <input id="media-in" class="hidden-file-input" type="file" accept="image/*,video/*" multiple />
        </uploader>
      </input-area-v2>
    `;

    const docIn = document.getElementById('doc-in') as HTMLInputElement;
    const mediaIn = document.getElementById('media-in') as HTMLInputElement;
    const mdFile = createTestFile('PROJECT_CONTEXT_BUNDLE.md', 'text/markdown');
    const pdfFile = createTestFile('spec.pdf', 'application/pdf');
    const pngFile = createTestFile('wireframe.png', 'image/png');

    expect(doesInputAcceptFile(docIn, mdFile)).toBe(true);
    expect(doesInputAcceptFile(docIn, pdfFile)).toBe(true);
    expect(doesInputAcceptFile(docIn, pngFile)).toBe(false);

    expect(doesInputAcceptFile(mediaIn, pngFile)).toBe(true);
    expect(doesInputAcceptFile(mediaIn, mdFile)).toBe(false);

    const plan = routeFilesToInputs([docIn, mediaIn], [mdFile, pdfFile, pngFile]);
    expect(plan.unmatchedFiles).toHaveLength(0);
    expect(plan.groups).toHaveLength(2);
    expect(plan.groups[0].input).toBe(docIn);
    expect(plan.groups[0].files.map((f) => f.name)).toEqual(['PROJECT_CONTEXT_BUNDLE.md', 'spec.pdf']);
    expect(plan.groups[1].input).toBe(mediaIn);
    expect(plan.groups[1].files.map((f) => f.name)).toEqual(['wireframe.png']);
  });

  it('Strategy A: routes mixed bundle + image to separate inputs, detects chips, focuses composer, NEVER auto-sends', async () => {
    document.body.innerHTML = `
      <input-area-v2>
        <uploader-file-preview-container id="chips"></uploader-file-preview-container>
        <uploader>
          <input id="media-in" class="hidden-file-input" type="file" accept="image/*,video/*" multiple />
          <input id="doc-in" class="hidden-file-input" type="file" accept=".txt,.md,.pdf,.docx" multiple />
        </uploader>
        <rich-textarea>
          <div id="editor" class="ql-editor" contenteditable="true" role="textbox"></div>
        </rich-textarea>
        <button id="send-btn" aria-label="Send message">Send</button>
      </input-area-v2>
    `;

    const docIn = document.getElementById('doc-in') as HTMLInputElement;
    const mediaIn = document.getElementById('media-in') as HTMLInputElement;
    const editor = document.getElementById('editor') as HTMLElement;
    const chips = document.getElementById('chips') as HTMLElement;
    const sendBtn = document.getElementById('send-btn') as HTMLButtonElement;

    const sendClickSpy = vi.fn();
    sendBtn.addEventListener('click', sendClickSpy);

    const keySpy = vi.fn();
    editor.addEventListener('keydown', keySpy);

    docIn.addEventListener('change', () => appendAttachmentChip(chips, 'PROJECT_CONTEXT_BUNDLE.md'));
    mediaIn.addEventListener('change', () => appendAttachmentChip(chips, 'diagram.png'));

    const result = await injectFilesIntoGemini(
      [createTestFile('PROJECT_CONTEXT_BUNDLE.md'), createTestFile('diagram.png', 'image/png')],
      { chipWaitMs: 300, pollIntervalMs: 30, root: document },
    );

    expect(result.ok).toBe(true);
    expect(result.strategy).toBe('file-input');
    expect(result.chipDetected).toBe(true);
    expect(document.activeElement).toBe(editor);
    expect(sendClickSpy).not.toHaveBeenCalled();
    expect(keySpy).not.toHaveBeenCalled();
  });

  it('Strategy B1: falls back to div.xap-uploader-dropzone[file-drop-zone] when no input exists', async () => {
    document.body.innerHTML = `
      <input-area-v2>
        <div class="xap-uploader-dropzone" file-drop-zone="">
          <uploader-file-preview-container id="chips"></uploader-file-preview-container>
          <rich-textarea>
            <div id="editor" class="ql-editor" contenteditable="true" role="textbox"></div>
          </rich-textarea>
        </div>
      </input-area-v2>
    `;

    const dropzone = document.querySelector('div.xap-uploader-dropzone[file-drop-zone]')!;
    const chips = document.getElementById('chips')!;
    dropzone.addEventListener('drop', () => appendAttachmentChip(chips));

    const result = await injectFilesIntoGemini([createTestFile()], {
      chipWaitMs: 250,
      pollIntervalMs: 30,
      root: document,
    });

    expect(result.ok).toBe(true);
    expect(result.strategy).toBe('drag-drop');
    expect(result.chipDetected).toBe(true);
  });

  it('Strategy B2: falls back to clipboard-paste when drag-drop produces no chip', async () => {
    document.body.innerHTML = `
      <input-area-v2>
        <uploader-file-preview-container id="chips"></uploader-file-preview-container>
        <rich-textarea>
          <div id="editor" class="ql-editor" contenteditable="true" role="textbox"></div>
        </rich-textarea>
      </input-area-v2>
    `;

    const editor = document.getElementById('editor')!;
    const chips = document.getElementById('chips')!;
    editor.addEventListener('paste', () => appendAttachmentChip(chips));

    const result = await injectFilesIntoGemini([createTestFile()], {
      chipWaitMs: 120,
      pollIntervalMs: 25,
      root: document,
    });

    expect(result.ok).toBe(true);
    expect(result.strategy).toBe('clipboard-paste');
    expect(result.chipDetected).toBe(true);
  });

  it('Strategy C: returns fallback without crashing when no chip is detected', async () => {
    document.body.innerHTML = `
      <input-area-v2>
        <rich-textarea>
          <div id="editor" class="ql-editor" contenteditable="true" role="textbox"></div>
        </rich-textarea>
      </input-area-v2>
    `;

    const result = await injectFilesIntoGemini([createTestFile()], {
      chipWaitMs: 80,
      pollIntervalMs: 20,
      root: document,
    });

    expect(result.ok).toBe(false);
    expect(result.strategy).toBe('fallback');
    expect(result.chipDetected).toBe(false);
    expect(result.attempts.length).toBeGreaterThanOrEqual(3);
  });

  it('captures latest Gemini response as clean Markdown (table + code block + no UI junk)', () => {
    document.body.innerHTML = `
      <main>
        <model-response>
          <message-content>
            <div class="markdown"><h2>Phản hồi cũ</h2></div>
          </message-content>
        </model-response>
        <model-response>
          <message-content>
            <div class="markdown">
              <h2>Báo cáo mới nhất</h2>
              <table><thead><tr><th>Mục</th><th>Kết quả</th></tr></thead><tbody><tr><td>Test</td><td>OK</td></tr></tbody></table>
              <code-block>
                <div class="code-block-decoration"><span>json</span><button>Copy code</button></div>
                <pre><code>{"ok": true}</code></pre>
              </code-block>
            </div>
          </message-content>
          <message-actions>
            <div class="buttons-container-v2">
              <button aria-label="Copy">Copy</button>
            </div>
          </message-actions>
        </model-response>
      </main>
    `;

    const res = captureLatestGeminiResponse(document);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.responseCount).toBe(2);
      expect(res.markdown).toContain('## Báo cáo mới nhất');
      expect(res.markdown).toContain('| Mục | Kết quả |');
      expect(res.markdown).toContain('```json\n{"ok": true}\n```');
      expect(res.markdown).not.toContain('Phản hồi cũ');
      expect(res.markdown).not.toContain('Copy code');
    }
  });

  it('mounts circular Checkpoint icon button inside buttons-container-v2 before More, ignores composer typing, defers during active typing, and avoids duplicates', async () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <main>
        <infinite-scroller data-test-id="chat-history-container">
          <model-response>
            <message-content><div class="markdown"><p>First reply</p></div></message-content>
            <message-actions>
              <div class="buttons-container-v2">
                <div class="native-row">
                  <button aria-label="Copy">C</button>
                  <button class="more-menu-button" aria-label="Show more options">M</button>
                </div>
              </div>
            </message-actions>
          </model-response>
        </infinite-scroller>
        <input-area-v2>
          <rich-textarea>
            <div id="composer" class="ql-editor" contenteditable="true" role="textbox"></div>
          </rich-textarea>
        </input-area-v2>
      </main>
    `;

    const onCapture = vi.fn();
    const disconnect = mountInlineCheckpointButtons(onCapture, document);

    let buttons = document.querySelectorAll('[data-gp-checkpoint-btn="true"]');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].classList.contains('gp-inline-checkpoint-btn')).toBe(true);
    // Placed inside the inner button flex row inside buttons-container-v2, before More menu button.
    expect(buttons[0].parentElement?.classList.contains('native-row')).toBe(true);
    expect(buttons[0].nextElementSibling?.classList.contains('more-menu-button')).toBe(true);
    expect(buttons[0].querySelector('svg')).not.toBeNull();
    expect(buttons[0].querySelector('.gp-inline-tooltip')?.textContent).toBe('Lưu làm Checkpoint');

    (buttons[0] as HTMLButtonElement).click();
    expect(onCapture).toHaveBeenCalledTimes(1);
    expect(onCapture).toHaveBeenCalledWith('First reply');

    // Simulate active typing in composer.
    const composer = document.getElementById('composer')!;
    composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    const typedP = document.createElement('p');
    typedP.textContent = 'a';
    composer.appendChild(typedP);

    // Append second response inside chat-history-container while user is actively typing.
    const history = document.querySelector('infinite-scroller[data-test-id="chat-history-container"]')!;
    const second = document.createElement('model-response');
    second.innerHTML = `
      <message-content><div class="markdown"><h2>Second reply</h2></div></message-content>
      <message-actions><div class="buttons-container-v2"><button aria-label="Copy">C</button></div></message-actions>
    `;
    history.appendChild(second);

    // After 900ms (< 1000ms typing guard), button must still be deferred!
    await Promise.resolve();
    vi.advanceTimersByTime(900);
    expect(document.querySelectorAll('[data-gp-checkpoint-btn="true"]')).toHaveLength(1);

    // After typing guard + idle fallback finish, second button mounts cleanly.
    vi.advanceTimersByTime(400);
    buttons = document.querySelectorAll('[data-gp-checkpoint-btn="true"]');
    expect(buttons).toHaveLength(2);

    // Extra unrelated mutation must NOT create duplicates.
    history.appendChild(document.createElement('div'));
    await Promise.resolve();
    vi.advanceTimersByTime(1000);
    expect(document.querySelectorAll('[data-gp-checkpoint-btn="true"]')).toHaveLength(2);

    disconnect();
  });

  it('falls back to compact flush-left ghost pill inside message-actions when buttons-container-v2 is missing', () => {
    document.body.innerHTML = `
      <infinite-scroller data-test-id="chat-history-container">
        <model-response>
          <message-content><div class="markdown"><p>Fallback reply</p></div></message-content>
          <message-actions></message-actions>
        </model-response>
      </infinite-scroller>
    `;

    const onCapture = vi.fn();
    const disconnect = mountInlineCheckpointButtons(onCapture, document);

    const btn = document.querySelector('[data-gp-checkpoint-btn="true"]') as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    expect(btn?.classList.contains('gp-inline-checkpoint-fallback')).toBe(true);
    expect(btn?.parentElement?.tagName.toLowerCase()).toBe('message-actions');
    btn?.click();
    expect(onCapture).toHaveBeenCalledWith('Fallback reply');

    disconnect();
  });

  it('getGeminiTypography reads computed fontFamily and fontSize without mutating DOM', () => {
    document.body.innerHTML = `
      <message-content>
        <div class="markdown" style="font-family: 'Google Sans Text', Roboto, sans-serif; font-size: 16px;">Hi</div>
      </message-content>
    `;
    const typo = getGeminiTypography(document);
    expect(typo.fontFamily).toContain('Google Sans Text');
    expect(typo.fontSize).toBe('16px');
  });

  it('collectDomDiagnostic includes response/action/code structures and strictly excludes private text', () => {
    const secretPrompt = 'SUPER_SECRET_USER_PROMPT_991122';
    const secretReply = 'PRIVATE_GEMINI_RESPONSE_887766';
    const secretCode = 'API_KEY_SECRET_445566';

    document.body.innerHTML = `
      <main>
        <model-response>
          <message-content>
            <div class="markdown">
              <p>${secretReply}</p>
              <code-block class="code-block">
                <div class="code-block-decoration"><span>ts</span></div>
                <pre><code class="language-ts">${secretCode}</code></pre>
              </code-block>
            </div>
          </message-content>
          <message-actions data-test-id="msg-actions">
            <div class="buttons-container-v2">
              <button aria-label="Copy" data-test-id="copy-btn">Copy</button>
            </div>
          </message-actions>
        </model-response>
        <input-area-v2>
          <div class="xap-uploader-dropzone" file-drop-zone=""></div>
          <input class="hidden-file-input" type="file" accept=".md,.txt" multiple />
          <button aria-label="Upload file" data-test-id="upload-btn">Upload</button>
          <rich-textarea>
            <div class="ql-editor" contenteditable="true" role="textbox" aria-label="Enter a prompt here">${secretPrompt}</div>
          </rich-textarea>
        </input-area-v2>
      </main>
    `;

    const snapshot = collectDomDiagnostic(document);
    const serialized = JSON.stringify(snapshot);

    expect(serialized).not.toContain(secretPrompt);
    expect(serialized).not.toContain(secretReply);
    expect(serialized).not.toContain(secretCode);
    expect(snapshot.composerCandidates.length).toBeGreaterThan(0);
    expect(snapshot.fileInputs.length).toBe(1);
    expect(snapshot.dropzoneCandidates.length).toBeGreaterThan(0);
    expect(snapshot.uploadButtonCandidates.length).toBe(1);
    expect(snapshot.responseCandidates.length).toBe(1);
    expect(snapshot.responseActionBarCandidates.length).toBe(1);
    expect(snapshot.responseActionBarCandidates[0].buttons[0].dataTestId).toBe('copy-btn');
    expect(snapshot.codeBlockCandidates.length).toBeGreaterThan(0);
    expect(snapshot.codeBlockCandidates[0].languageClasses).toContain('language-ts');
  });

  it('checkSelectorHealth reports read-only status for populated chat DOM and empty /app DOM', () => {
    // Empty new chat DOM
    document.body.innerHTML = `
      <input-area-v2>
        <div class="xap-uploader-dropzone" file-drop-zone=""></div>
        <input class="hidden-file-input" type="file" accept=".txt,.md,.pdf,.docx" multiple />
        <rich-textarea>
          <div class="ql-editor" contenteditable="true" role="textbox"></div>
        </rich-textarea>
      </input-area-v2>
    `;
    const emptyReport = checkSelectorHealth(document);
    expect(emptyReport.composer.status).toBe('ok');
    expect(emptyReport.docFileInput.status).toBe('ok');
    expect(emptyReport.mediaFileInput.status).toBe('warn');
    expect(emptyReport.dropzone.status).toBe('ok');
    expect(emptyReport.responseContainer.status).toBe('warn');
    expect(emptyReport.actionBar.status).toBe('warn');

    // Populated chat DOM with media input, model-response, and buttons-container-v2
    document.body.innerHTML = `
      <infinite-scroller data-test-id="chat-history-container">
        <model-response>
          <message-content><div class="markdown"><p>Reply</p></div></message-content>
          <message-actions>
            <div class="buttons-container-v2">
              <button data-gp-checkpoint-btn="true">Lưu làm Checkpoint</button>
            </div>
          </message-actions>
        </model-response>
      </infinite-scroller>
      <input-area-v2>
        <div class="xap-uploader-dropzone" file-drop-zone=""></div>
        <input class="hidden-file-input" type="file" accept=".txt,.md,.pdf,.docx" multiple />
        <input class="hidden-file-input" type="file" accept="image/*,video/*" multiple />
        <rich-textarea>
          <div class="ql-editor" contenteditable="true" role="textbox"></div>
        </rich-textarea>
      </input-area-v2>
    `;
    const beforeHtml = document.body.innerHTML;
    const chatReport = checkSelectorHealth(document);
    expect(chatReport.composer.status).toBe('ok');
    expect(chatReport.docFileInput.status).toBe('ok');
    expect(chatReport.mediaFileInput.status).toBe('ok');
    expect(chatReport.dropzone.status).toBe('ok');
    expect(chatReport.responseContainer.status).toBe('ok');
    expect(chatReport.actionBar.status).toBe('ok');
    expect(chatReport.actionBar.detail).toContain('1 nút Checkpoint');
    // Strictly read-only: DOM untouched.
    expect(document.body.innerHTML).toBe(beforeHtml);
  });

  it('never scans querySelectorAll("*") in extractChatTitle, checkSelectorHealth, or readSidebarChatTitles', () => {
    document.title = 'Thử Nghiệm Kết Thúc - Google Gemini';
    document.body.innerHTML = `
      <nav>
        <a href="/app/abc123">Phân tích kiến trúc</a>
        <a href="/app/def456?pli=1" title="Thiết kế DB">   </a>
        <a href="/app/settings">Cài đặt</a>
        <a href="/app/xyz789">Chat mới</a>
        <a href="/app/abc123">Duplicate ignored</a>
      </nav>
      <input-area-v2>
        <rich-textarea>
          <div id="composer" class="ql-editor" contenteditable="true" role="textbox"></div>
        </rich-textarea>
      </input-area-v2>
    `;

    const qsaSpy = vi.spyOn(document, 'querySelectorAll');
    expect(extractChatTitle('abc123', document)).toBe('Phân tích kiến trúc');
    expect(extractChatTitle('missing', document)).toBe('Thử Nghiệm Kết Thúc');

    const health = checkSelectorHealth(document);
    expect(health.composer.ok).toBe(true);

    const sidebar = readSidebarChatTitles(document);
    expect(sidebar.skippedTyping).toBe(false);
    expect(sidebar.linkCount).toBe(5);
    expect(sidebar.entries).toEqual([
      { chatId: 'abc123', title: 'Phân tích kiến trúc' },
      { chatId: 'def456', title: 'Thiết kế DB' },
    ]);

    const wildcardCalls = qsaSpy.mock.calls.filter(([selector]) => selector === '*');
    expect(wildcardCalls).toHaveLength(0);
  });

  it('skips readSidebarChatTitles while user is actively typing in composer', () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <nav><a href="/app/abc123">Sidebar Chat</a></nav>
      <infinite-scroller data-test-id="chat-history-container"></infinite-scroller>
      <input-area-v2>
        <rich-textarea>
          <div id="composer" class="ql-editor" contenteditable="true" role="textbox"></div>
        </rich-textarea>
      </input-area-v2>
    `;

    const disconnect = mountInlineCheckpointButtons(vi.fn(), document);
    document.getElementById('composer')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));

    const duringTyping = readSidebarChatTitles(document);
    expect(duringTyping.skippedTyping).toBe(true);
    expect(duringTyping.entries).toEqual([]);

    vi.advanceTimersByTime(1100);
    const afterTyping = readSidebarChatTitles(document);
    expect(afterTyping.skippedTyping).toBe(false);
    expect(afterTyping.entries).toEqual([{ chatId: 'abc123', title: 'Sidebar Chat' }]);

    disconnect();
  });

  it('excludes chat-window-content from observer targets so composer typing never triggers history observer', async () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <chat-window-content id="wrapper">
        <input-area-v2>
          <rich-textarea>
            <div id="composer" class="ql-editor" contenteditable="true" role="textbox"></div>
          </rich-textarea>
        </input-area-v2>
      </chat-window-content>
    `;

    const observeSpy = vi.spyOn(MutationObserver.prototype, 'observe');
    const disconnect = mountInlineCheckpointButtons(vi.fn(), document);

    const observedTargets = observeSpy.mock.calls.map(([target]) => target);
    expect(observedTargets).not.toContain(document.getElementById('wrapper'));
    disconnect();
  });

  it('self-disposes mountInlineCheckpointButtons when isContextAlive returns false', () => {
    document.body.innerHTML = `
      <infinite-scroller data-test-id="chat-history-container">
        <model-response>
          <message-content><div class="markdown"><p>Reply</p></div></message-content>
          <message-actions><div class="buttons-container-v2"><button aria-label="Copy">C</button></div></message-actions>
        </model-response>
      </infinite-scroller>
    `;

    let alive = true;
    const onCapture = vi.fn();
    const onInvalidated = vi.fn();
    const disconnect = mountInlineCheckpointButtons(onCapture, document, {
      isContextAlive: () => alive,
      onContextInvalidated: onInvalidated,
    });

    const btn = document.querySelector('[data-gp-checkpoint-btn="true"]') as HTMLButtonElement;
    expect(btn).not.toBeNull();

    alive = false;
    btn.click();

    expect(onCapture).not.toHaveBeenCalled();
    expect(onInvalidated).toHaveBeenCalledTimes(1);
    disconnect();
  });

  it('injects multi-shard .md files + binary attachment via multiple=true file-input and waits for exact total chip count without auto-sending', async () => {
    document.body.innerHTML = `
      <input-area-v2>
        <uploader-file-preview-container id="chips"></uploader-file-preview-container>
        <images-files-uploader>
          <input id="single-input" class="hidden-file-input" type="file" accept=".md,.txt,.pdf" />
          <input id="doc-input" class="hidden-file-input" type="file" accept=".md,.txt,.pdf" multiple />
          <input id="img-input" class="hidden-file-input" type="file" accept="image/*,video/*" multiple />
        </images-files-uploader>
        <rich-textarea>
          <div id="composer" class="ql-editor" contenteditable="true" role="textbox"></div>
        </rich-textarea>
        <button id="send-btn" aria-label="Send message">Send</button>
      </input-area-v2>
    `;

    const chipsContainer = document.getElementById('chips')!;
    const docInput = document.getElementById('doc-input') as HTMLInputElement;
    const imgInput = document.getElementById('img-input') as HTMLInputElement;
    const sendClickSpy = vi.fn();
    document.getElementById('send-btn')!.addEventListener('click', sendClickSpy);

    const receivedDocNames: string[] = [];
    const receivedImgNames: string[] = [];

    docInput.addEventListener('change', () => {
      const files = Array.from(docInput.files ?? []);
      for (const f of files) {
        receivedDocNames.push(f.name);
        const chip = document.createElement('uploader-file-preview');
        chip.className = 'file-preview-chip';
        chip.textContent = f.name;
        chipsContainer.appendChild(chip);
      }
    });

    imgInput.addEventListener('change', () => {
      const files = Array.from(imgInput.files ?? []);
      for (const f of files) {
        receivedImgNames.push(f.name);
        const chip = document.createElement('uploader-file-preview');
        chip.className = 'file-preview-chip';
        chip.textContent = f.name;
        chipsContainer.appendChild(chip);
      }
    });

    const files = [
      new File(['part 1'], 'PROJECT_CONTEXT_01.md', { type: 'text/markdown' }),
      new File(['part 2'], 'PROJECT_CONTEXT_02.md', { type: 'text/markdown' }),
      new File(['part 3'], 'PROJECT_CONTEXT_03.md', { type: 'text/markdown' }),
      new File([new Uint8Array([137, 80, 78, 71])], 'diagram.png', { type: 'image/png' }),
    ];

    const result = await injectFilesIntoGemini(files, {
      chipWaitMs: 300,
      pollIntervalMs: 25,
      root: document,
    });

    expect(result.ok).toBe(true);
    expect(result.strategy).toBe('file-input');
    expect(result.chipDetected).toBe(true);
    expect(receivedDocNames).toEqual([
      'PROJECT_CONTEXT_01.md',
      'PROJECT_CONTEXT_02.md',
      'PROJECT_CONTEXT_03.md',
    ]);
    expect(receivedImgNames).toEqual(['diagram.png']);
    expect(chipsContainer.querySelectorAll('uploader-file-preview.file-preview-chip')).toHaveLength(4);
    expect(sendClickSpy).not.toHaveBeenCalled();
  });
});
