# Material 3 Expressive UI Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the approved responsive Material 3 Expressive downloader UI in the existing userscript and change the package version to 5.3.0.

**Architecture:** Keep `BaseRuleClass` and all site rules unchanged except for reporting the active chapter to the existing progress model. Replace the separate settings dialog and floating progress presentation with one adaptive four-view panel, backed by shared book, filter, download-state, and progress modules. Reuse Shadow DOM, Vue, MDUI controls, and the existing userscript build pipeline; do not add runtime dependencies.

**Tech Stack:** TypeScript, Vue 3, MDUI 2, Less/CSS, webpack-userscript, Node test runner via tsx.

**Spec:** `docs/design/m3e-downloader-prototype.html`

## Global Constraints

- Keep all work on `master`; do not create or switch branches and do not push.
- Preserve Shadow DOM style isolation and `webpack-userscript` metadata generation.
- Set `package.json` version to `5.3.0`; the existing build continues producing `5.3.<commit-count>`.
- Desktop uses a centered dialog; viewports up to 640px use a near-full-screen bottom sheet with safe-area padding and at least 48px touch targets.
- Chapter matrix defaults to three columns on desktop and two on mobile, with whole-tile status color, icon, and text. A list layout remains available.
- Download ETA and percent are prominent together. The collapsed FAB retains remaining chapters and ETA while running.
- Do not autonomously launch Chrome, CDP, E2E, or browser-profile tooling. Validate with unit tests, lint, and both production builds; hand browser verification to the user.
- Do not change site matching, scraping rules, or file-save behavior as part of this UI redesign.

## Review Focus

- Cached and concurrent book loads must not call `bookParse()` twice or reuse a book after the download core clears it. Test: Task 3 verifies cached and in-flight `getBookData()` behavior with mocked rule data.
- Warning chapters are downloadable VIP chapters; aborted/filtered chapters are excluded. Test: Task 1 asserts counts for good, warning, aborted, and filtered chapters.
- Zero progress, failed requests, and completed runs must not produce negative or infinite ETA. Test: Task 2 asserts empty ETA before samples, finite ETA after samples, and a last-run snapshot after reset.
- Closing settings without saving must restore the configuration backup, while closing a running download must leave the task running. Test: Task 4 build plus code-path check of separate `closePanel()` and `persistSettings()` paths.
- Old saved tab IDs and disabled/missing chapter links must not break rendering or navigation. Test: Task 1 asserts disabled-link status handling; Task 4 includes the old-tab mapping and verifies both builds.

---

### Task 1: Shared Chapter Filtering and Status

**Files:**

- Create: `src/ui/chapterFilter.ts`
- Create: `src/ui/chapterStatus.ts`
- Create: `test/chapter-status.test.ts`
- Modify: `src/ui/FilterTab.ts`
- Modify: `src/ui/ChapterList.ts`

**Interfaces:**

- Produces: `FilterSetting`, `filterOptionDict`, `getFunctionBody()`, `getFilterFunction()` with their existing signatures.
- Produces: `chapterMatchesFilter(chapter, setting?)`, `getChapterStatus(chapter, setting?)`, `getChapterStatusCounts(chapters, setting?)`, `getChapterStatusLabel(status)`, where status is `"good" | "warning" | "bad"`.

- [ ] **Step 1: Write failing status/filter tests** covering number and title filters, invalid filters, VIP warnings, aborted chapters, missing URLs, and counts.
- [ ] **Step 2: Run the tests and confirm the new modules are missing.**
      Run: `yarn tsx --test test/chapter-status.test.ts`
- [ ] **Step 3: Move pure filter code out of `FilterTab.ts` and implement status helpers without changing existing filter expressions.**
- [ ] **Step 4: Run the tests and confirm they pass.**

### Task 2: Reactive Progress, Chinese ETA, and Run State

**Files:**

- Create: `src/ui/downloadState.ts`
- Modify: `src/ui/progress.ts`
- Modify: `src/rules.ts:274-405`
- Delete after references are removed: `src/ui/progress.html`, `src/ui/progress.css`
- Create: `test/progress.test.ts`

**Interfaces:**

- Produces: reactive `downloadState` with `phase: "idle" | "running" | "done" | "error"`, book/format metadata, error text, and last-run totals.
- Keeps: `ProgressVM` and `vm` property/method access used by `BaseRuleClass`.
- Adds: `chapterPercent`, `remainingChapterNumber`, `etaText`, `currentChapterName`; `reset()` snapshots totals before clearing live progress.
- Produces: Chinese ETA such as `约 3 分钟`, `约 45 秒`, or an empty string while unavailable.

- [ ] **Step 1: Write failing tests for Chinese duration formatting, serial/parallel ETA, remaining counts, and last-run snapshots.**
- [ ] **Step 2: Run `yarn tsx --test test/progress.test.ts` and confirm failure.**
- [ ] **Step 3: Replace the hidden Vue progress view with a reactive model, preserve its public setters/methods, and report current chapter names from serial and parallel rule loops.**
- [ ] **Step 4: Run the progress tests and confirm they pass.**

### Task 3: Book Summary and Download View

**Files:**

- Create: `src/ui/bookData.ts`
- Create: `src/ui/DownloadPanel.ts`
- Create: `src/ui/DownloadPanel.html`
- Create: `src/ui/DownloadPanel.less`
- Create: `test/book-data.test.ts`

**Interfaces:**

- Produces: `getBookData(): Promise<Book>` using `_book`/`_url` and a single in-flight request per URL.
- Produces: `getSectionData(): Promise<SectionObj[]>` for the existing chapter list.
- Consumes: shared status counts, `downloadState`, and `ProgressVM`.
- Emits from `DownloadPanel`: `start` with the loaded `Book`, `adjust-chapters`, `adjust-settings`, and `reset`.

- [ ] **Step 1: Write failing cache/in-flight tests with an injectable rule loader and document URL.**
- [ ] **Step 2: Run `yarn tsx --test test/book-data.test.ts` and confirm failure.**
- [ ] **Step 3: Implement the book data loader and test it without changing `BaseRuleClass` caching.**
- [ ] **Step 4: Implement the approved loading/error/ready/running/done markup, real book metadata, format selection, prominent ETA, wave progress, and file summary.**
- [ ] **Step 5: Run the book-data tests and `yarn build`; confirm success.**

### Task 4: Adaptive Panel, Chapter Matrix, Diagnostics, and FAB

**Files:**

- Create: `src/ui/icons.ts`
- Modify: `src/ui/setting.html`, `src/ui/setting.less`, `src/ui/setting.ts`
- Modify: `src/ui/ChapterList.html`, `src/ui/ChapterList.less`, `src/ui/ChapterList.ts`
- Modify: `src/ui/FilterTab.html`, `src/ui/FilterTab.css`
- Modify: `src/ui/button.html`, `src/ui/button.less`, `src/ui/button.ts`
- Modify: `src/ui/ui.ts`, `src/ui/theme.ts`

**Interfaces:**

- `openSetting(tab?: "download" | "chapters" | "settings" | "diagnostics")` opens the shared panel; old saved tab IDs map to the new IDs.
- `persistSettings()` is separate from closing/cancelling settings.
- FAB click opens the download/progress view; settings FAB opens settings. No second floating progress card is mounted.

- [ ] **Step 1: Implement the custom Shadow DOM dialog shell, focus/escape handling, fixed footer, responsive breakpoints, safe areas, and reduced motion.**
- [ ] **Step 2: Add the download/chapter/settings/diagnostics views, migrate old tab values, and keep test/log components lazy.**
- [ ] **Step 3: Implement full chapter matrix/list switching, status-count filtering, disabled links, and loading/error states using the real chapter arrays.**
- [ ] **Step 4: Replace image FABs with inline SVG icons, wire remaining-chapter/ETA display, remove the old floating progress mount, and set the fallback M3 seed color to `#005F67` while retaining dynamic site colors.**
- [ ] **Step 5: Run `yarn lint` and both builds; confirm no new warnings or errors.**

### Task 5: Version and Final Verification

**Files:**

- Modify: `package.json` to `5.3.0`
- Review: all changed files and `git diff --check`

- [ ] **Step 1: Change only the package version required for the 5.3 minor release.**
- [ ] **Step 2: Run all new unit tests plus the existing non-browser unit tests.**
      Run: `yarn tsx --test test/chapter-status.test.ts test/progress.test.ts test/book-data.test.ts test/inline-style.test.ts test/boluomao-api.test.ts test/uaa-api.test.ts test/ttkan-api.test.ts test/alicesw-reader.test.ts`
- [ ] **Step 3: Run `yarn lint`, `yarn build`, and `yarn build-greasyfork`; confirm both bundles report version `5.3.<commit-count>`.**
- [ ] **Step 4: Review the diff, stage only files changed by this implementation, and commit with a Chinese Conventional Commit.**
- [ ] **Step 5: Report the commit, checks, and the manual Tampermonkey/mobile verification still required.**
