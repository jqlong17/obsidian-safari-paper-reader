import { App, MarkdownView } from "obsidian";
import { Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";
import type SafariPaperReaderPlugin from "./main";
import { applySavedTableWidthsInContainer } from "./tableColumnResizer";
import type { TableColumnWidthsMap } from "./tableWidthStore";

export interface TableEnhanceOptions {
  filePath?: string | null;
  tableColumnWidths?: TableColumnWidthsMap;
}

const SCROLLER_SELECTOR = ".spr-spread-table-wrap, .table-wrapper";
const AUTO_COL_ATTR = "data-spr-auto-col";

function isExternalTableResizerActive(app?: App): boolean {
  if (!app || !("plugins" in app)) return false;
  const plugins = app.plugins;
  if (typeof plugins !== "object" || plugins === null || !("enabledPlugins" in plugins)) {
    return false;
  }
  const enabled = plugins.enabledPlugins;
  if (!(enabled instanceof Set)) return false;
  return (
    enabled.has("table-column-resizer") ||
    enabled.has("obsidian-table-width-plus") ||
    enabled.has("cult-wide-tables")
  );
}

export function applySmartTableSizingInContainer(
  container: HTMLElement,
  skipAutoWidths = false
): void {
  const tables = Array.from(container.querySelectorAll<HTMLTableElement>("table"));
  for (const table of tables) {
    if (skipAutoWidths) {
      clearAutoColumnStyles(table);
    } else {
      applySmartColumnWidths(table);
    }
  }
}

export function syncTableScrollState(scroller: HTMLElement): void {
  const table = scroller.querySelector<HTMLTableElement>("table");
  if (!table) return;

  const shell = resolveTableShell(scroller);
  if (!shell) return;

  shell.addClass("spr-table-shell");

  // Compare actual table box width (not scroller.scrollWidth) so Obsidian's 16px table-col-drag-handle
  // outside the table border never triggers a phantom horizontal scrollbar on fitting tables.
  const isOverflowing = table.offsetWidth - scroller.clientWidth > 3;

  shell.toggleClass("is-overflowing", isOverflowing);
}

export function enhanceTablesInContainer(
  container: HTMLElement,
  app?: App,
  options?: TableEnhanceOptions
): void {
  // Ensure Reading View .el-table > table always has an inner .table-wrapper scroller
  const bareReadingTables = Array.from(container.querySelectorAll<HTMLTableElement>(".el-table > table"));
  for (const table of bareReadingTables) {
    const parent = table.parentElement;
    if (!parent || parent.closest(".cm-table-widget")) continue;
    const scroller = createDiv({ cls: "table-wrapper" });
    parent.insertBefore(scroller, table);
    scroller.appendChild(table);
  }

  // Apply persisted native Safari Paper Reader manual column widths synchronously BEFORE auto sizing
  if (options?.tableColumnWidths) {
    applySavedTableWidthsInContainer(container, options.filePath ?? null, options.tableColumnWidths);
  }

  // Never stamp auto min-width onto Live Preview / Reading View tables when an external
  // column-resizer plugin is active (prevents first-click width jump from async [data-resizable] race).
  const inManagedSpreadOrExport = Boolean(
    container.matches(".spr-spread-rows, .spr-spread-overlay, .spr-export-paper") ||
      container.closest(".spr-spread-overlay, .spr-export-paper")
  );
  const skipAutoWidths = !inManagedSpreadOrExport && isExternalTableResizerActive(app);
  applySmartTableSizingInContainer(container, skipAutoWidths);

  const scrollers = Array.from(container.querySelectorAll<HTMLElement>(SCROLLER_SELECTOR));
  if (scrollers.length === 0) return;

  for (const scroller of scrollers) {
    const shell = resolveTableShell(scroller);
    if (shell) {
      shell.addClass("spr-table-shell");
    }
  }

  window.requestAnimationFrame(() => {
    for (const scroller of scrollers) {
      if (scroller.isConnected) {
        syncTableScrollState(scroller);
      }
    }
  });
}

function applySmartColumnWidths(table: HTMLTableElement): void {
  // Yield 100% control whenever native drag-resized widths or an external resizer plugin manages this table
  if (
    table.hasAttribute("data-spr-col-widths") ||
    table.hasAttribute("data-column-widths") ||
    table.hasAttribute("data-resizable")
  ) {
    clearAutoColumnStyles(table);
    return;
  }

  const headRow = table.tHead?.rows[0] ?? null;
  const bodyRows = Array.from(table.tBodies[0]?.rows ?? []);
  const colCount = headRow?.cells.length ?? bodyRows[0]?.cells.length ?? 0;

  if (colCount < 3) {
    clearAutoColumnStyles(table);
    return;
  }

  const sampleRows = bodyRows.slice(0, 32);

  for (let colIdx = 0; colIdx < colCount; colIdx++) {
    const th = headRow?.cells[colIdx] as HTMLElement | undefined;
    const headerCh = th ? measureVisualCh(th.textContent ?? "") : 0;

    const lengths: number[] = [];
    for (const row of sampleRows) {
      const td = row.cells[colIdx];
      if (!td) continue;
      lengths.push(measureVisualCh(td.textContent ?? ""));
    }

    lengths.sort((a, b) => a - b);
    const maxCellCh = lengths.length > 0 ? lengths[lengths.length - 1] : 0;
    const p75CellCh =
      lengths.length > 0 ? lengths[Math.min(lengths.length - 1, Math.floor(lengths.length * 0.75))] : 0;

    // Short numeric / metric / badge columns (e.g. "图文", "19,306", "8.5%", "50s") never break mid-token
    const isCompactTokenCol = maxCellCh > 0 && maxCellCh <= 10 && headerCh <= 12;

    let minW = 0;
    let nowrapBody = false;

    if (isCompactTokenCol) {
      const refCh = Math.max(headerCh, maxCellCh);
      minW = Math.round(Math.max(54, Math.min(116, refCh * 7.8 + 24)));
      nowrapBody = true;
    } else if (colCount >= 5) {
      // Wide multi-column tables (5+ cols): enforce readability floors so prose columns never become 3-char vertical noodles
      if (p75CellCh >= 28 || maxCellCh >= 48) {
        minW = 220;
      } else if (p75CellCh >= 16 || maxCellCh >= 26) {
        minW = 160;
      } else {
        const refCh = Math.max(headerCh, p75CellCh);
        minW = Math.round(Math.max(88, Math.min(144, refCh * 7.6 + 24)));
      }
    }

    if (th) {
      if (minW > 0) {
        th.setCssProps({ "--spr-auto-min-w": `${minW}px` });
        th.setAttribute(AUTO_COL_ATTR, "1");
      } else if (th.getAttribute(AUTO_COL_ATTR) === "1") {
        th.setCssProps({ "--spr-auto-min-w": "" });
        th.removeAttribute(AUTO_COL_ATTR);
      }
    }

    for (const row of bodyRows) {
      const td = row.cells[colIdx] as HTMLElement | undefined;
      if (!td) continue;
      if (minW > 0 || nowrapBody) {
        if (minW > 0) td.setCssProps({ "--spr-auto-min-w": `${minW}px` });
        td.toggleClass("spr-col-nowrap", nowrapBody);
        td.setAttribute(AUTO_COL_ATTR, "1");
      } else if (td.getAttribute(AUTO_COL_ATTR) === "1") {
        td.setCssProps({ "--spr-auto-min-w": "" });
        td.removeClass("spr-col-nowrap");
        td.removeAttribute(AUTO_COL_ATTR);
      }
    }
  }
}

function clearAutoColumnStyles(table: HTMLTableElement): void {
  const marked = Array.from(table.querySelectorAll<HTMLElement>(`[${AUTO_COL_ATTR}="1"]`));
  for (const cell of marked) {
    cell.setCssProps({ "--spr-auto-min-w": "" });
    cell.removeClass("spr-col-nowrap");
    cell.removeAttribute(AUTO_COL_ATTR);
  }
}

function measureVisualCh(raw: string): number {
  const text = raw.replace(/\s+/g, " ").trim();
  let ch = 0;
  for (const c of text) {
    ch += /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(c) ? 1.9 : 1;
  }
  return ch;
}

function resolveTableShell(scroller: HTMLElement): HTMLElement | null {
  return scroller.closest<HTMLElement>(
    ".spr-spread-table-shell, .el-table, .cm-table-widget, .spr-table-shell"
  );
}

export function createTableLivePreviewSyncExtension(plugin: SafariPaperReaderPlugin): Extension {
  return ViewPlugin.fromClass(
    class {
      private timer: number | null = null;
      private readonly isRoot: boolean;

      constructor(private view: EditorView) {
        const parent = view.dom.parentElement;
        this.isRoot =
          Boolean(parent && parent.matches(".markdown-source-view.mod-cm6")) &&
          !view.dom.closest(".cm-table-widget, .table-cell-wrapper, .cm-embed-block");
        if (this.isRoot) {
          this.scheduleSync();
        }
      }

      update(update: ViewUpdate): void {
        if (!this.isRoot || !plugin.settings.enabled) return;
        if (update.docChanged || update.viewportChanged || update.geometryChanged) {
          this.scheduleSync();
        }
      }

      destroy(): void {
        if (this.timer !== null) {
          window.clearTimeout(this.timer);
          this.timer = null;
        }
      }

      private resolveFilePath(): string | null {
        const leafContent = this.view.dom.closest<HTMLElement>(
          '.workspace-leaf-content[data-type="markdown"]'
        );
        if (!leafContent) return null;
        let found: string | null = null;
        plugin.app.workspace.iterateAllLeaves((leaf) => {
          if (leaf.view instanceof MarkdownView && leaf.view.containerEl === leafContent) {
            found = leaf.view.file?.path ?? null;
          }
        });
        return found;
      }

      private scheduleSync(): void {
        if (this.timer !== null) return;
        this.timer = window.setTimeout(() => {
          this.timer = null;
          if (!plugin.settings.enabled) return;
          enhanceTablesInContainer(this.view.dom, plugin.app, {
            filePath: this.resolveFilePath(),
            tableColumnWidths: plugin.settings.tableColumnWidths
          });
        }, 60);
      }
    }
  );
}

export class TableOverflowController {
  private plugin: SafariPaperReaderPlugin;
  private resizeTimer: number | null = null;

  constructor(plugin: SafariPaperReaderPlugin) {
    this.plugin = plugin;

    this.plugin.registerDomEvent(window, "resize", () => {
      if (!this.plugin.settings.enabled) return;
      if (this.resizeTimer !== null) {
        window.clearTimeout(this.resizeTimer);
      }
      this.resizeTimer = window.setTimeout(() => {
        this.resizeTimer = null;
        this.syncAllVisible();
      }, 100);
    });
  }

  destroy(): void {
    if (this.resizeTimer !== null) {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = null;
    }
  }

  syncAllVisible(): void {
    if (!this.plugin.settings.enabled) return;
    const app: App = this.plugin.app;
    const tableColumnWidths = this.plugin.settings.tableColumnWidths;
    app.workspace.iterateAllLeaves((leaf) => {
      if (!(leaf.view instanceof MarkdownView)) return;
      enhanceTablesInContainer(leaf.view.containerEl, app, {
        filePath: leaf.view.file?.path ?? null,
        tableColumnWidths
      });
    });
  }
}
