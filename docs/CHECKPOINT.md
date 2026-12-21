# Project Checkpoint — Gemini Projects (Chrome Extension)

- **Last Updated:** 2026-12-22 00:22 (+07:00)
- **Current Status:** `COMPLETED (Pending Final User Sign-off on Live Chrome)`
- **Current Milestone:** Hotfix & Enhancement — Extension Context Invalidated, Zero Typing Lag & Chat Title Auto-Sync

## Completed Milestones
- **Milestone 1 — PoC Live DOM Injection & URL Capture:** `PASSED` (user verified on Chrome)
- **Milestone 2 — Core Projects Workspace, Sources & Bundler:** `PASSED` (user verified on Chrome)
- **Milestone 3 — Rolling Checkpoint Loop & Response Capture:** `PASSED` (user verified on Chrome)
- **Milestone 4 — Backup/Restore, Error Boundary, Diagnostics & README:** Built & locally verified
- **Milestone 5 — Zero-Lag Typing Performance Fix:** Built & locally verified
- **UI/UX Redesign & Product Polish:** Built, visually verified across 2 rounds in headless browser preview harness (`320px`–`600px`, Dark & Light), approved by user
- **Hotfix & Enhancement (Current):** Built & locally verified — fixed `Extension context invalidated` + orphaned script teardown, eliminated remaining typing lag bottlenecks, and added zero-overhead chat title auto-sync

## Root Causes Found & Fixes Applied
1. **`Uncaught Error: Extension context invalidated.` & Orphaned Content Scripts:**
   - *Cause:* Raw `chrome.runtime.sendMessage(...).catch(...)` calls in `src/content/content.ts` (`LOG_EVENT`, `URL_CHANGED`, `INLINE_CHECKPOINT_CAPTURED`) threw synchronously before returning a Promise whenever the extension reloaded while `gemini.google.com` tabs stayed open. Listeners and `MutationObserver`s kept running on unrefreshed tabs.
   - *Fix:* Added `src/content/contextLifecycle.ts` (`isExtensionContextValid()`, `createContentLifecycle()`, synchronous `try/catch` + `.catch()` inside `safeSendMessage()`, and idempotent `teardown()`). Wired disposers for `mountInlineCheckpointButtons`, `setupUrlWatcher`, and `chrome.runtime.onMessage` listener so orphaned scripts immediately disconnect all observers, cancel timers/idle callbacks, remove listeners, and reset `window.__GEMINI_PROJECTS_CONTENT_LOADED__`.
2. **Intermittent ~500ms Typing Lag:**
   - *Cause A:* `querySelectorAllDeep` (`querySelectorAll('*')`) ran on hot paths (`extractChatTitle`, `checkSelectorHealth`, `findInputAreaContainer`, `snapshotAttachmentState`, `collectCandidateFileInputs`, `collectDropTargets`) even though live Gemini has `shadowRootCount: 0`.
   - *Fix A:* Added `querySelectorAllFast` / `querySelectorFast` (native `querySelectorAll` first). `extractChatTitle`, `checkSelectorHealth`, and `readSidebarChatTitles` NEVER scan `'*'`; `querySelectorAllDeep` is reserved for on-demand `collectDomDiagnostic()` and zero-result fallbacks during explicit file injection.
   - *Cause B:* `CHAT_HISTORY_SELECTORS` included `'chat-window-content'`, which wraps BOTH `#chat-history` and `input-area-v2` on live Gemini, causing mutations on every keystroke inside `.ql-editor`. `bootstrapObserver` also queried `findChatHistoryContainer()` inside the per-mutation loop, and `onNav` only listened to `popstate` (missing Angular `history.pushState` chat switches).
   - *Fix B:* Removed `'chat-window-content'` from `CHAT_HISTORY_SELECTORS` (strictly `infinite-scroller[data-test-id="chat-history-container"]` and `#chat-history` only). Short-circuited composer mutations and inline leaf tags (`SPAN`, `BR`, `P`, etc.) before `querySelector`, moved `findChatHistoryContainer()` out of the per-mutation loop in `bootstrapObserver`, added `window.navigation` `navigatesuccess` re-binding alongside `popstate`, and increased guards to `TYPING_IDLE_GUARD_MS = 1000` and `OBSERVER_DEBOUNCE_MS = 500`.
   - *Cause C (Side Panel IPC):* `App.tsx` previously included `activeProjectId` in the `GET_RUNTIME_STATE` / `onMessage` subscription effect, causing extra IPC + listener re-subscription whenever switching projects.
   - *Fix C:* Replaced with `activeProjectIdRef` for a single runtime subscription per Side Panel session, and guarded `GET_GEMINI_TYPOGRAPHY` with `typographySyncedRef` so `getComputedStyle` runs at most once even under React StrictMode.
3. **Auto-Sync Gemini Chat Titles (Zero Typing Overhead):**
   - Added backward-compatible optional `isCustomTitle?: boolean` on `ProjectChatRecord` (non-indexed Dexie field, preserved in Export/Import JSON validation & merge/overwrite). Set to `true` only when the user explicitly renames a chat via `renameProjectChat`.
   - Added `src/shared/chatTitle.ts` (`cleanGeminiChatTitle`) stripping `" - Google Gemini"` / `" | Google Gemini"` / `" – Gemini"` suffixes and rejecting generic placeholders (`"Google Gemini"`, `"Gemini"`, `"Chat mới"`, etc.).
   - **Primary Sync (`src/background/background.ts`):** listens to `changeInfo.title` in `chrome.tabs.onUpdated` on `gemini.google.com(/u/\d+)?/app/<chat_id>` tabs (zero DOM touch, zero content-script IPC), updates matching rows where `isCustomTitle !== true`, and broadcasts `CHAT_TITLES_UPDATED`.
   - **Secondary Sync (`src/adapters/geminiAdapter.ts`):** passive one-shot `readSidebarChatTitles()` using direct `a[href*="/app/"]` query (zero `'*'`, zero observer, zero timers), skips immediately if `isUserActivelyTyping()`, triggered only when Side Panel opens/shows `Chats` tab and throttled to once per 15s (both client and background).

## Verification Results (Verified Locally)
- `npm run typecheck` (`tsc --noEmit`): **PASS** (exit code 0, 0 errors)
- `npm test` (`vitest run`): **PASS** (exit code 0 — **12 test files, 66 tests passed**)
  - New: `src/content/__tests__/contextLifecycle.test.ts` (3 tests)
  - New: `src/shared/__tests__/chatTitle.test.ts` (3 tests)
  - Extended: `src/db/__tests__/repository.test.ts` (5 tests — `syncChatTitleByChatId`, `syncMultipleChatTitles`, `isCustomTitle` protection)
  - Extended: `src/core/__tests__/backup.test.ts` (3 tests — `isCustomTitle` round-trip, validation & legacy backup compatibility)
  - Extended: `src/adapters/__tests__/geminiAdapter.test.ts` (18 tests — `chat-window-content` excluded, 1000ms typing guard, zero `querySelectorAll('*')` in title/health/sidebar sync, typing skip, context invalidation self-disposal)
  - All existing suites passing (`geminiUrl`, `theme`, `checkpointPrompt`, `bundler`, `pendingSession`, `markdownSerializer`, `fileParser`)
- `npm run build` (`node scripts/build.mjs`): **PASS** (exit code 0)
  - `dist/sidepanel.html` (0.45 kB)
  - `dist/assets/sidepanel-DcGqJWat.css` (22.92 kB)
  - `dist/assets/sidepanel-D3eqdY2L.js` (727.20 kB)
  - `dist/background.js` (193.34 kB)
  - `dist/content.js` (51.95 kB, self-contained IIFE)

## Known Limitations / Needs Live Chrome Verification
- Whether Gemini's live left sidebar renders chat items as `<a href="/app/<id>">` anchors (for Secondary Sync) cannot be checked from this headless workspace; Primary Sync (`chrome.tabs.onUpdated` `changeInfo.title`) handles every opened/generated chat reliably regardless of sidebar markup.
- User needs to run the 3-step live Chrome test checklist after clicking **Reload** on `chrome://extensions`:
  1. Reload extension while an existing Gemini tab is open → verify zero `Extension context invalidated` errors in `chrome://extensions` → Errors.
  2. Type quickly in a long Gemini conversation (before and after switching chats via SPA sidebar) → verify zero perceptible typing lag.
  3. Open a newly created or renamed-by-Gemini chat (or open `Chats` tab) → verify title auto-syncs cleanly, while a chat you manually renamed stays protected.

## Exact Next Step to Resume
Wait for user's live Chrome verification on the 3 hotfix items above.
