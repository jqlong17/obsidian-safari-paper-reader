# Safari Paper Reader

Transforms Obsidian Markdown notes into a **macOS Safari Reader–inspired floating paper sheet** over a matte desktop surface — complete with two-page continuous vertical reading, direct edge-drag width resizing, structured tree cards, container-adaptive tables, smart duplicate heading deduplication, optional floating outline card, and 2x Retina PNG export.

![Safari Paper Reader — Floating Paper Sheet, Edge-Drag Resizing & Structured Tree Card](https://raw.githubusercontent.com/jqlong17/obsidian-safari-paper-reader/main/docs/assets/hero-single-paper.png)

Designed as a standalone plugin that works cleanly on top of Obsidian's default theme (or alongside community themes) and can be toggled on or off anytime with a single command.

## Showcase

### Two-Page Continuous Vertical Reading
Side-by-side discrete paper sheets with native vertical scrolling, symmetric top/bottom margins, resolution-adaptive sheet height (laptops to external 4K displays), smart list/table pagination, and symmetrical outer edge-drag resizing (`800px–2200px`).

![Two-Page Continuous Vertical Reading Mode](https://raw.githubusercontent.com/jqlong17/obsidian-safari-paper-reader/main/docs/assets/two-page-continuous.png)

### Warm Paper (Sepia), Dark Mode & Structured Tree Cards
Switch between crisp Safari white, warm sepia paper, and dark mode. ASCII/Unicode architecture and directory tree code blocks (`├──` / `└──`) automatically render as editorial cards with continuous `1px` rounded guide lines across Live Preview, Reading View, Two-Page View, and PNG export.

![Warm Paper and Dark Mode with Structured Tree Code Blocks](https://raw.githubusercontent.com/jqlong17/obsidian-safari-paper-reader/main/docs/assets/themes-and-tree-card.png)

### Adaptive Multi-Column Tables, Native Column Resizing & 2x Retina PNG Export
Multi-column tables preserve compact numeric columns while keeping prose columns legible with smooth horizontal scrolling — and now include a **built-in native column drag-resizer** (zero Markdown pollution, double-click any divider to reset) unified across Live Preview, Reading View, Two-Page Mode, and 1x / 2x / 3x Retina PNG export.

![Adaptive Multi-Column Tables and 2x Retina PNG Export](https://raw.githubusercontent.com/jqlong17/obsidian-safari-paper-reader/main/docs/assets/table-and-png-export.png)

## Features

- **Authentic Safari Reader floating paper sheet (paginated by default)**: Matte `#E6E6E6` desktop surface (`#141414` in dark mode) with crisp sharp-cornered (`0px`) white (`#FFFFFF` / `#202022`) or warm sepia paper sheets and soft multi-layer drop shadows in both **Live Preview** and **Reading View**.
- **Single-column paginated & infinite height toggle (100% native live editing)**: Notes default to discrete single-column paper pages with full-bleed desk gaps and subtle page numbers right inside CodeMirror 6 (keeping native cursor, IME, selection, and paste intact). Click the page toggle icon (`files` / `scroll-text`) to the left of the two-page button anytime to switch between **Paginated pages** and **Infinite height**.
- **Two-page continuous vertical reading & direct in-place editing**: Click the two-column icon (`columns-2`) in the note header to view and edit long articles as side-by-side discrete paper sheets with native vertical scrolling, symmetric top/bottom margins, resolution-adaptive sheet height (laptops to external 4K displays), orphan-heading protection, smart list/table pagination (with repeated `<thead>`), quiet borderless block editing, cell-level table editing (`Tab` / `Shift+Tab` / `Enter` / `Esc`), and interactive task checkboxes.
- **Direct edge-drag width resizing (single & two-page)**: Hover over the outer left or right edge of the paper sheet (or two-page row) and drag symmetrically in real time (`560px–1800px` single-page, `800px–2200px` two-page) with a live pixel width pill. Double-click either edge to reset to default width.
- **Structured tree code block cards**: Automatically renders ASCII/Unicode directory and architecture tree code blocks (`├──` / `└──`) as crisp editorial cards with continuous `1px` rounded guide lines, aligned notes, and hover `Raw`/`Edit` + `Copy` controls across Live Preview, Reading View, Two-Page View, and PNG export.
- **Container-adaptive tables & built-in column drag-resizing (zero Markdown pollution)**: Sharp `0px` tables with crisp vertical dividers, automatic density scaling for wide vs. two-page narrow sheets, content-aware minimum column widths, clean slim horizontal scrollbars when overflowing, and **native column divider drag-resizing** (`48px–960px`, double-click divider to reset) persisted cleanly in plugin `data.json` across Live Preview, Reading View, Two-Page Mode (including split tables), and PNG export. Still yields cleanly if you also use third-party resizer plugins.
- **Smart duplicate inline title hiding**: Automatically hides Obsidian's file-name inline title when a note already contains a level-1 `# H1` heading, while keeping the inline title visible for quick notes without a level-1 heading.
- **1:1 Retina PNG export (`Export to PNG...`)**: Adds **Export to PNG...** right below **Export to PDF** in the note's `···` menu (and Command Palette). Renders the complete note offscreen at 1x / 2x (Retina) / 3x resolution with embedded local images inlined and optional matte desk frame + paper shadow.
- **Distraction-free reading chrome**: Optional toggles to hide the in-document properties block and bottom-right status bar while paper mode is active.
- **Optional floating outline card**: Disabled by default so you can keep using Obsidian's built-in sidebar outline; enable it in settings for a flush top-aligned, stationary-toggle outline card with real-time scroll spy.

## Commands

- **Toggle paper reader mode**: Quickly turn Safari Paper Reader on or off.
- **Toggle single-column paginated / infinite view**: Switch single-column notes between discrete paper sheets and infinite vertical height.
- **Toggle two-page continuous view**: Switch the active note between single-page and two-page continuous editable paper sheets.
- **Export current note to PNG**: Export the active note as a high-resolution PNG image.
- **Toggle outline popover**: Open or close the optional floating outline card for the active note.
- **Reset paper width**: Restore the paper width (`1040 px` in single-page mode, `1480 px` in two-page mode).

## Installation

### From Obsidian Community Plugins
1. Open **Settings → Community plugins → Browse**.
2. Search for **Safari Paper Reader**.
3. Click **Install**, then **Enable**.

### Manual installation
1. Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](https://github.com/jqlong17/obsidian-safari-paper-reader/releases/latest).
2. Place them in `<vault>/.obsidian/plugins/safari-paper-reader/`.
3. Reload Obsidian and enable **Safari Paper Reader** in **Settings → Community plugins**.

## Development

```bash
npm install
npm test
npm run build
```

## Support

If **Safari Paper Reader** makes your Obsidian reading experience calmer and cleaner, you can support ongoing development on Ko-fi:

[![Support me on Ko-fi](https://img.shields.io/badge/Ko--fi-Support%20on%20Ko--fi-FF5E5B?logo=ko-fi&logoColor=white)](https://ko-fi.com/pobbot)

## License

MIT © Ruska R
