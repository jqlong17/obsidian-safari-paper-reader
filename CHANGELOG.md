# Changelog

All notable changes to **Safari Paper Reader** are documented in this file.

## [1.3.1] - 2026-12-21

### Fixed
- **Obsidian Community Directory compliance (`obsidianmd/no-static-styles-assignment`)**:
  - Replaced all non-custom-property keys in `setCssProps()` calls across `src/tableEnhancer.ts`, `src/tableColumnResizer.ts`, `src/dualColumnSpread.ts`, `src/outlinePopover.ts`, `src/paperResizer.ts`, and `src/spreadInlineEditor.ts` with `--spr-*` CSS custom properties (including `--spr-auto-min-w` for smart table column minimum widths), backed by stylesheet rules in `src/styles/*.css`.
  - Strengthened `scripts/check-compliance.mjs` (`npm run lint`) with a static AST-free parser rule (`no-static-setcssprops-key`) that rejects any `setCssProps()` key not starting with `--`.
- **TypeScript & DOM event cleanup**:
  - Replaced untyped `new Array(...)` allocations in `src/cmPaginator.ts` and `src/tableWidthStore.ts` with typed arrays to eliminate `@typescript-eslint/no-unsafe-assignment` warnings.
  - Replaced unnecessary type assertion in `src/tableEnhancer.ts` (`isExternalTableResizerActive`) with safe `in` / `Set` runtime narrowing.
  - Replaced deprecated `KeyboardEvent.keyCode === 229` IME checks in `src/spreadInlineEditor.ts` with standard `e.isComposing || e.key === "Process"`.

### Changed
- **Developer workflow**: Added optional gitignored `.env.local` / `OBSIDIAN_PLUGIN_DIR` artifact sync support in `esbuild.config.mjs` (no-op when unset, keeping CI builds 100% reproducible).

## [1.3.0] - 2026-12-14

### Added
- **Built-in native table column drag-resizer (zero Markdown pollution)**:
  - Hover over any column divider (`±6px`) inside Live Preview, Reading View, or Two-Column Mode to drag-resize any column independently (`48px–960px`) with a live Apple-blue guide, pixel width pill, and `rAF`-coalesced 60/120fps updates — zero DOM handles injected into `<th>` so CodeMirror 6 Live Preview never conflicts.
  - Persists column widths inside `data.json` keyed by normalized header fingerprint + occurrence index (`src/tableWidthStore.ts`), keeping `.md` files 100% clean, with automatic vault `rename` migration and `delete` cleanup.
  - **Double-click any column divider** to reset the table cleanly back to smart content-aware auto column widths (`Auto · Reset`).
  - Unified across all four rendering paths: **Live Preview**, **Reading View**, **Two-Column Spread** (including live-linked split tables across pages), and **2x Retina PNG Export** (`src/pngExporter.ts`).
  - Added setting toggle `Resize table columns by dragging dividers` (enabled by default) and 6 unit tests covering `tableWidthStore` (32 unit tests total).

### Fixed
- **Zero-jump Live Preview table editing**:
  - Isolated root CodeMirror 6 editors from Obsidian's nested table-cell CM6 editors in both `src/cmPaginator.ts` (`isRootMarkdownEditor`) and root `.cm-sizer` CSS rules, preventing phantom `1 / 1` paginators or `min-height: 280px` from leaking into table cells.
  - Matched nested `.cm-s-obsidian` / `.cm-editor` cell-editor typography (`--font-text-size`, `--editor-font-size`, `--line-height-normal`) 1:1 to rendered `th`/`td` cells, eliminating first-click row-height and table-height jumps completely (`0.0px` delta).
  - Updated `syncTableScrollState` to measure `table.offsetWidth - scroller.clientWidth` so Obsidian's external `16px` column drag handle no longer triggers phantom horizontal scrollbars on fitting tables.
  - Improved paper-edge drag clamping in `spr-cm-paginated` mode and added drag-state yield guards between paper-edge resizing and table-column resizing.

## [1.2.2] - 2026-12-14

### Changed & Fixed
- **Zero-scroll-recompute deterministic pagination for CodeMirror 6 live editing**:
  - Replaced CM6 virtualized `view.lineBlockAt()` viewport re-measurement with a pure upfront deterministic text-metrics pagination engine (`computeDeterministicCmPagination` in `src/cmPaginationMath.ts`) that estimates wrapped line & block heights across the entire document on open (`< 1ms`), accounting for CJK/ASCII glyph widths, concealed Live Preview tokens, H1–H6 typography, lists, blockquotes, fenced code blocks, embedded images, and atomic GFM tables.
  - Completely removed scroll-time `viewportChanged` recomputations (and filtered non-resize `geometryChanged` events) so page breaks and total page counts remain **100% rock-solid with zero flicker and zero scroll jumping** from top to bottom.
  - Added cursor scroll-anchoring during edit-triggered re-pagination (`320ms` debounced, IME-safe) and cross-blank-line orphan-heading lookahead so headings stay cleanly attached to following tables/paragraphs.

## [1.2.1] - 2026-12-14

### Fixed
- **Eliminated bottom-scroll oscillation & phantom last page in CM6 live pagination**:
  - Extracted `src/cmPaginationMath.ts` to recursively strip our own `CmPageBreakWidget` and `CmPageFooterWidget` heights from CodeMirror 6's composite `BlockInfo` (`block.type` arrays), breaking the height-measurement feedback loop completely.
  - Deduplicated multi-line `Decoration.replace({ block: true })` widgets (e.g., Obsidian Live Preview tables and tree cards) by `block.to` so their heights are counted once rather than once per source line.
  - Added accurate `estimatedHeight` overrides to `CmPageBreakWidget`, `CmPageFooterWidget`, and `TreeBlockWidget`, and guarded against redundant self-dispatch recomputes.
- **Truly independent floating paper sheets in Single-Column Paginated Mode**:
  - Replaced `.cm-sizer`'s continuous outer `box-shadow` with an internal `24px` shadow gutter and C¹-continuous elliptical radial-gradient corner feathers across Page 1 top, every page break gap, and the final page footer — eliminating side shadow seams and sharp 90° corner cutoffs in both Light and Dark modes, while keeping edge-drag resizing aligned to the visible paper edge.
- **New-note creation & direct inline title renaming**:
  - Newly created blank/untitled notes automatically exit Two-Column Mode back to default single-column live editing so Obsidian's native title selection & focus work immediately.
  - Clicking `.inline-title` inside Two-Column or Reading View paginated overlays now opens a borderless in-place title editor that sanitizes filenames and renames via `app.fileManager.renameFile` (updating wikilinks automatically), with full CJK IME (`isComposing`) protection across all inline editors.
- **Pop-out window, hot-unload, mobile touch, and L0 CI hardening**:
  - Switched inline editor blur checks, selection checks, and outside-click detection to cross-window safe `ownerDocument` / `.instanceOf(Node)`.
  - Cleared all `--spr-cm-*` CSS variables on `.cm-sizer` inside `ViewPlugin.destroy()` for zero-residual plugin disable/reload.
  - Kept tree card toolbar actions and code copy buttons visible with touch-friendly sizing on `@media (hover: none), (pointer: coarse)` mobile devices.
  - Added `npm run lint` (`scripts/check-compliance.mjs`), expanded unit tests to 26 cases (including 5-pass CM6 fixed-point convergence and 0-byte empty note boundaries), and enforced L0 compliance + 4-way version alignment in `.github/workflows/release.yml`.

## [1.2.0] - 2026-12-14

### Added
- **Default single-column paginated mode with 100% native live editing (CodeMirror 6)**:
  - Notes now open by default as discrete, resolution-adaptive floating paper sheets (`1 / N`, `2 / N`, ...) with full-bleed matte desk page breaks while keeping Obsidian's native Live Preview / Source Mode cursor, IME composition, selection, undo/redo, and clipboard completely untouched.
  - Added a dedicated header toggle button (`files` / `scroll-text`) immediately to the left of the two-page icon (plus Command Palette action `Toggle single-column paginated / infinite view` and Settings toggle) to switch cleanly between **Paginated pages** and **Infinite height** across both Editing View and Reading View.
- **Direct in-place editing & cell-level table editing in Two-Column Mode**:
  - Click any paragraph, heading, list, quote, or code block in two-page mode to edit seamlessly in place with a quiet left hairline (auto-saves on blur or `Cmd/Ctrl+Enter`, `Esc` cancels) — no modal boxes or clunky toolbars.
  - Click any `th`/`td` cell inside a rendered table to edit that cell directly without exploding the whole table into raw Markdown pipes; supports `Tab` / `Shift+Tab` cell navigation (even across split pages), `Enter` to save, `Shift+Enter` for `<br>` line breaks, and `Esc` to cancel.
  - Interactive GFM task checkboxes toggle directly in place; clicking empty space at the bottom of the last page appends a new block.
- **Zero-dependency automated unit test suite & CI gate**:
  - Added `npm test` (`scripts/run-tests.mjs` + Node 22 native `node --test`) covering `markdownBlocks`, `treeParser`, and `sheetMetrics` (18 unit tests) and wired it as a mandatory gate inside `.github/workflows/release.yml` before every release build.

### Changed
- **Clean modular architecture**:
  - Extracted shared resolution-adaptive geometry (`src/sheetMetrics.ts`), pure DOM pagination pipeline (`src/domPaginator.ts`), and two-column inline editor controller (`src/spreadInlineEditor.ts`) out of `src/dualColumnSpread.ts`, removing dead state and unifying pagination metrics across CM6, Reading View, Two-Column View, and live edge-drag resizing.
  - Modularized `styles.css` into 7 focused source files under `src/styles/*.css` automatically concatenated by `esbuild.config.mjs` during both `npm run build` and `npm run dev`.
  - Replaced all remaining raw `instanceof HTML*Element` checks with cross-window safe `.instanceOf(...)` checks for 100% Obsidian automated review compliance.

## [1.1.3] - 2026-12-14

### Fixed
- **Fixed body editing in newly created / blank notes & native Reading/Edit toggle**:
  - Prevented empty notes from being blocked by the spread overlay and ensured clicking Obsidian's native Reading/Edit button while already in Editing Mode exits straight into the focused editor instead of flipping into Reading View.
  - Preserved CodeMirror 6's native horizontal `.cm-contentContainer` flex layout so newly typed text never wraps into a single-character vertical column.
- **Automated GitHub Actions release with SLSA build provenance attestations**: Added `.github/workflows/release.yml` using `actions/attest-build-provenance@v2` for cryptographically verifiable `main.js`, `manifest.json`, and `styles.css` release assets.

## [1.1.2] - 2026-12-14

### Fixed
- **Obsidian Community Plugin automated review compliance**:
  - Replaced static `.style` assignments with CSS classes (`.spr-col-nowrap`) and `setCssProps`.
  - Migrated all `document.createElement` calls to Obsidian's `createEl` / `createDiv` / `createSpan` / `createFragment` helpers.
  - Replaced `fetch` with Obsidian's `requestUrl`, removed deprecated `.setDynamicTooltip()`, used cross-window safe `.instanceOf(...)` checks, and declared `@codemirror/state` & `@codemirror/view` explicitly in `package.json`.

## [1.1.1] - 2026-12-13

### Fixed
- **Wide-table column sizing & horizontal scrolling**: Added content-aware minimum column widths (CJK/ASCII visual-width estimation) for auto-sized tables so short numeric/badge columns never break mid-number (e.g. `19,306`) and prose columns in 5+ column tables keep a readable minimum width instead of collapsing into narrow vertical strips.
- **Full compatibility with `Table Column Resizer`**: Removed conflicting `position: sticky` first-column rules and right-edge fade overlay that overlapped headers when `Table Column Resizer` was active; auto-sizing yields 100% control whenever `[data-column-widths]` is present.
- **Clean horizontal scrollbar for overflowing tables**: Displays a slim `7px` macOS-style horizontal scrollbar only when a table genuinely overflows horizontally, across Reading View, Live Preview, and Two-Page Continuous View.

## [1.1.0] - 2026-12-13

### Added
- **Two-page continuous vertical reading mode**: Added a header toggle button (`columns-2`, directly to the left of Obsidian's reading/edit toggle) and command `Toggle two-page continuous view` for long-form articles.
  - Native vertical scrolling with distinct side-by-side floating paper sheets (`16px` horizontal gap, `20–24px` row gap) and subtle page numbers.
  - Smart block pagination with orphan-heading protection, `<li>`-level splitting for long lists (preserving `<ol start>`), and `<tr>`-level splitting for tall tables with repeated `<thead>` headers.
  - Resolution-adaptive paper height and symmetric top/bottom margins across laptops, 27"/32" external displays, and portrait monitors.
- **Two-page outer edge-drag width resizing**: Drag the outer left or right edge in two-page mode to symmetrically resize both sheets in real time (`800px–2200px`) at 60/120fps via `requestAnimationFrame` coalescing and CSS-variable updates, with single clean re-pagination on release and double-click to reset (`1480px`).
- **Structured tree code block cards**: Automatically renders ASCII/Unicode directory and architecture tree code blocks (`├──` / `└──`) as crisp editorial cards with continuous `1px` rounded guide lines, split root header/metadata, monospace identifiers vs. sans-serif muted notes, aligned sibling comment columns, narrow-container vertical stacking, and hover `Raw`/`Edit` + `Copy` actions. Works seamlessly across **Live Preview (CodeMirror 6)**, **Reading View**, **Two-Page View**, and **PNG Export**, with a `Structured tree code blocks` toggle in Settings.
- **Container-adaptive tables & wide-table overflow UX**:
  - Three responsive density tiers (`> 680px`, `≤ 680px`, `≤ 520px`) via CSS Container Queries, with full-width edge-to-edge table stretch and wrapping headers so 4-column comparison tables fit cleanly inside two-page sheets.
  - Editorial typography refinements: top-aligned cells (`vertical-align: top`), retained crisp vertical column dividers, subtle first-column anchor tint on 3+ column tables, row hover highlight, `tabular-nums`, and lightweight borderless inline `code` inside cells.
  - Wide-table affordances: soft right-edge scroll fade indicator, sticky first column (`position: sticky; left: 0`) with sliding drop shadow on 3+ column overflowing tables, and hover-reveal slim macOS horizontal scrollbar.

### Changed
- `Reset paper width` command now resets the active mode's width (`spreadMaxWidth` in two-page mode, `paperWidth` in single-page mode).

## [1.0.0] - 2026-12-12

### Added
- Initial public release of **Safari Paper Reader**.
- Floating white / warm sepia / dark Safari Reader paper sheet over matte desktop surface in Live Preview and Reading View.
- Direct paper edge-drag width resizing (`560px–1800px`) with floating pixel pill and double-click reset (`1040px`).
- Smart duplicate inline title hiding when a note already contains a level-1 `# H1` heading.
- 1:1 Retina PNG export (`Export to PNG...` at 1x / 2x / 3x scale with inlined local images and optional desk frame).
- Optional floating outline card with stationary toggle and real-time Scroll Spy.
- Ko-fi funding metadata (`https://ko-fi.com/pobbot`).
