# Changelog

All notable changes to **Safari Paper Reader** are documented in this file.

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
