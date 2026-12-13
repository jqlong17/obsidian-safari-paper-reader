import { App, MarkdownView } from "obsidian";
import { Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";
import type SafariPaperReaderPlugin from "./main";

const SCROLLER_SELECTOR = ".spr-spread-table-wrap, .table-wrapper";

export function syncTableScrollState(scroller: HTMLElement): void {
  const table = scroller.querySelector<HTMLTableElement>(":scope > table");
  if (!table) return;

  const shell = resolveTableShell(scroller);
  if (!shell) return;

  shell.addClass("spr-table-shell");

  const maxScroll = scroller.scrollWidth - scroller.clientWidth;
  const isOverflowing = maxScroll > 3;
  const canScrollLeft = isOverflowing && scroller.scrollLeft > 2;
  const canScrollRight = isOverflowing && scroller.scrollLeft < maxScroll - 2;

  const colCount = countTableColumns(table);
  // Pin the first column only when an overflowing table has 3+ columns and col 1 isn't too wide
  let enableSticky = false;
  if (isOverflowing && colCount >= 3) {
    const firstCell = table.querySelector<HTMLElement>("thead th:first-child, tbody td:first-child");
    const firstColW = firstCell ? firstCell.getBoundingClientRect().width : 0;
    enableSticky = firstColW > 0 && firstColW <= scroller.clientWidth * 0.42;
  }

  shell.toggleClass("is-overflowing", isOverflowing);
  shell.toggleClass("has-scroll-left", canScrollLeft);
  shell.toggleClass("has-scroll-right", canScrollRight);
  shell.toggleClass("has-sticky-col", enableSticky);
}

export function enhanceTablesInContainer(container: HTMLElement): void {
  // Ensure Reading View .el-table > table always has an inner .table-wrapper scroller so .el-table acts as the non-scrolling shell
  const bareReadingTables = Array.from(container.querySelectorAll<HTMLTableElement>(".el-table > table"));
  for (const table of bareReadingTables) {
    const parent = table.parentElement;
    if (!parent || parent.closest(".cm-table-widget")) continue;
    const scroller = document.createElement("div");
    scroller.className = "table-wrapper";
    parent.insertBefore(scroller, table);
    scroller.appendChild(table);
  }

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

function resolveTableShell(scroller: HTMLElement): HTMLElement | null {
  const parent = scroller.parentElement;
  if (!parent) return null;
  if (parent.matches(".spr-table-shell, .spr-spread-table-shell, .el-table, .cm-table-widget")) {
    return parent;
  }
  return null;
}

function countTableColumns(table: HTMLTableElement): number {
  const headRow = table.tHead?.rows[0];
  if (headRow && headRow.cells.length > 0) {
    return headRow.cells.length;
  }
  const bodyRow = table.tBodies[0]?.rows[0];
  return bodyRow ? bodyRow.cells.length : 0;
}

export function createTableLivePreviewSyncExtension(plugin: SafariPaperReaderPlugin): Extension {
  return ViewPlugin.fromClass(
    class {
      private timer: number | null = null;

      constructor(private view: EditorView) {
        this.scheduleSync();
      }

      update(update: ViewUpdate): void {
        if (!plugin.settings.enabled) return;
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

      private scheduleSync(): void {
        if (this.timer !== null) return;
        this.timer = window.setTimeout(() => {
          this.timer = null;
          if (!plugin.settings.enabled) return;
          enhanceTablesInContainer(this.view.dom);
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

    // Single delegated passive scroll listener tracks horizontal scroll across Reading, Live Preview, and Two-Page views
    this.plugin.registerDomEvent(
      window,
      "scroll",
      (e: Event) => {
        if (!this.plugin.settings.enabled) return;
        const target = e.target;
        if (target instanceof HTMLElement && target.matches(SCROLLER_SELECTOR)) {
          syncTableScrollState(target);
        }
      },
      true
    );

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
    app.workspace.iterateAllLeaves((leaf) => {
      if (!(leaf.view instanceof MarkdownView)) return;
      enhanceTablesInContainer(leaf.view.containerEl);
    });
  }
}
