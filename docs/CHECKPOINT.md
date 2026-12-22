# Project Checkpoint — Gemini Projects (Chrome Extension)

- **Last Updated:** 2026-12-22 18:50 (+07:00)
- **Current Status:** `COMPLETED (Pending Final User Sign-off on Live Chrome)`
- **Current Milestone:** Quick Tune — Auto-Sharding Threshold Raised to `250 KB` UTF-8 (`MAX_SHARD_BYTES = 250 * 1024`)

## Completed Milestones
- **Milestone 1 — PoC Live DOM Injection & URL Capture:** `PASSED` (user verified on Chrome)
- **Milestone 2 — Core Projects Workspace, Sources & Bundler:** `PASSED` (user verified on Chrome)
- **Milestone 3 — Rolling Checkpoint Loop & Response Capture:** `PASSED` (user verified on Chrome)
- **Milestone 4 — Backup/Restore, Error Boundary, Diagnostics & README:** Built & locally verified
- **Milestone 5 — Zero-Lag Typing Performance Fix:** Built & locally verified
- **UI/UX Redesign & Product Polish:** Built, visually verified across 2 rounds in headless browser preview harness (`320px`–`600px`, Dark & Light), approved by user
- **Hotfix & Enhancement (Invalidated Context, Zero Typing Lag & Chat Title Auto-Sync):** Built & locally verified
- **Unified Upgrade (Current):** Built, unit-tested, and visually verified in browser preview:
  1. **Smart Auto-Sharding Bundler & Priority-First Ordering (`src/core/bundler.ts`, `src/adapters/geminiAdapter.ts`, `SourcePreviewModal.tsx`, `SourcesTab.tsx`, `ChatsTab.tsx`):**
     - Strict Priority-First assembly order: `<project_instructions>` → active `<checkpoint ... status="current_state">` → enabled `<core_document>` items → manually re-enabled older checkpoints (`status="archived_enabled"`).
     - Exact UTF-8 byte-based sharding (`MAX_SHARD_BYTES = 250 * 1024`): outputs single `PROJECT_CONTEXT_BUNDLE.md` when total `<= 250 KB` (100% backward compatible), or `PROJECT_CONTEXT_01.md`..`PROJECT_CONTEXT_0N.md` with 1-line part headers when `> 250 KB` (so a ~390 KB project packs cleanly into 2 shards: `<= 250 KB` + `~140 KB`).
     - Oversized single documents split cleanly at Markdown heading (`^#{1,6} `), paragraph (`\n\n`), or line (`\n`) boundaries without breaking UTF-8 or fenced code blocks (` ``` ` / `~~~`), tagging chunks with `part="k/m"` and preserving lossless reassembly.
     - Lossless whitespace hygiene collapses `\n{3,}` → `\n\n` and trims trailing spaces outside fenced code blocks while keeping fenced code blocks verbatim.
     - Accurate attachment cap (`bundleShards.length + binaryAttachments.length`) with clear Vietnamese warnings in `ChatsTab` and `SourcesTab` when exceeding 10 files (never dropping files or violating 250 KB).
     - UTF-8-aware Vietnamese token estimation (`estimateTokens`) and compact KB + file count budget display (`10 bật · 390 KB · 2/10 tệp`).
     - Multi-shard injection in `geminiAdapter.ts` prefers `multiple: true` inputs, scales chip-wait timeout proportionally for multi-file batches, and waits for exact total chip count inside `input-area-v2` without auto-sending.
     - Multi-shard `Xem bundle` preview modal with compact pill shard tabs (`Phần 1 · 250 KB`, `Phần 2 · ... KB`).
  2. **Smart Tab-Scoped & Context-Aware Side Panel Lifecycle (`public/manifest.json`, `src/background/background.ts`, `src/shared/geminiUrl.ts`, `src/shared/sidePanelLifecycle.ts`, `src/db/repository.ts`, `src/sidepanel/App.tsx`, `SettingsView.tsx`):**
     - Removed global `side_panel.default_path` from `manifest.json`; configured global `enabled: false` default and per-tab `setOptions({ tabId, path: 'sidepanel.html', enabled: true })` strictly for `https://gemini.google.com/*` tabs (`onInstalled`, `onStartup`, `tabs.onCreated`, `tabs.onActivated`, `tabs.onUpdated`). Switching to any non-Gemini tab hides the Side Panel automatically; returning to Gemini restores it.
     - Added Settings toggle **`Tự ẩn khi mở chat ngoài Project`** (`chrome.storage.local` key `gp_auto_hide_non_project`, default `true`).
     - Pure decision matrix (`evaluateSidePanelRouteChange`) driven solely by existing tab/navigation/URL events (zero polling, zero extra DOM observers):
       - Navigating to a linked Project chat keeps Side Panel open and auto-switches to the owning Project (`findChatOwnerProjectId`).
       - Subsequent navigation to a different unlinked chat (`/app/<other>` or native `/app`) closes cleanly via `window.close()` without disabling the tab's Side Panel.
       - **Exemption 1:** Never auto-closes while `pendingProjectId` / `+ Cuộc trò chuyện mới` / bundle injection is active (and race-safe when the brand-new chat is captured).
       - **Exemption 2:** Never auto-closes on initial manual reopen on an unlinked chat or `/app`.
  3. **Multicolor 4-Point Sparkle Extension Icon (`assets/icon.svg`, `scripts/generate-icons.mjs`, `public/icons/icon{16,32,48,128}.png`, `src/sidepanel/components/GeminiSparkleIcon.tsx`):**
     - Smooth symmetrical 4-pointed concave Gemini sparkle on 100% transparent background with ~7% optical padding and smooth Coral Red (`#EA4335`) / Gold (`#FBBC04`) / Emerald Green (`#34A853`) / Google Blue (`#4285F4`) gradient.
     - High-DPI supersampled straight-alpha PNGs (`16`, `32`, `48`, `128`) wired into `manifest.json` (`icons` and `action.default_icon`) plus matching inline SVG icon in the Side Panel header.

## Verification Results (Verified Locally)
- `npm run typecheck` (`tsc --noEmit`): **PASS** (exit code 0, 0 errors)
- `npm test` (`vitest run`): **PASS** (exit code 0 — **13 test files, 85 tests passed**)
  - Extended: `src/core/__tests__/bundler.test.ts` (9 tests — Priority-First order, whitespace hygiene outside fences, `<= 250 KB` single file, `> 250 KB` UTF-8 sharding verifying ~390 KB -> 2 shards, oversized doc heading/paragraph splitting without breaking fenced code blocks, lossless reassembly, `> 10` attachment warning, Vietnamese token estimation, multi-shard serialization)
  - New: `src/shared/__tests__/sidePanelLifecycle.test.ts` (12 tests — Gemini URL matching, route normalization, full auto-close & auto-switch decision matrix including Exemption 1, Exemption 2, race-safe capture, toggle OFF, and tab-scoped isolation)
  - Extended: `src/db/__tests__/repository.test.ts` (6 tests — `findChatOwnerProjectId`)
  - Extended: `src/adapters/__tests__/geminiAdapter.test.ts` (19 tests — multi-shard `.md` + binary injection via `multiple: true` input waiting for exact total chip count without auto-sending)
- `npm run build` (`node scripts/build.mjs`): **PASS** (exit code 0)
  - `dist/manifest.json` (valid MV3, tab-scoped side panel, all 4 icon sizes wired)
  - `dist/icons/icon16.png`, `icon32.png`, `icon48.png`, `icon128.png`
  - `dist/sidepanel.html`, `dist/theme-init.js`, `dist/background.js`, `dist/content.js` (zero dev preview files)
- **Visual Browser Inspection:** Verified in headless browser on `http://localhost:5179` across `#202124`, `#131314`, `#ffffff` surfaces (zero fringe, crisp edges at 16px–128px), multi-shard `Xem bundle` modal (Dark & Light), Side Panel header sparkle icon, and Settings toggle.

## Exact Next Step to Resume
Reload the unpacked extension from `dist/` in `chrome://extensions` and run the live Chrome test checklist (icon, non-Gemini tab auto-hide, unlinked chat auto-close + exemptions, and ~404 KB `Lập Trình Mạng` multi-shard injection reading `§20.3–20.4` verbatim).
