import { MarkdownView } from "obsidian";
import type SafariPaperReaderPlugin from "./main";
import { syncTableScrollState } from "./tableEnhancer";
import {
  TABLE_COL_MAX_WIDTH,
  TABLE_COL_MIN_WIDTH,
  TableColumnWidthsMap,
  clearSavedTableWidths,
  computeTableKey,
  getSavedTableWidths,
  setSavedTableWidths
} from "./tableWidthStore";

const COL_HIT_PX = 6;
const COL_WIDTHS_ATTR = "data-spr-col-widths";
const COL_CELL_ATTR = "data-spr-col-w";
const AUTO_COL_ATTR = "data-spr-auto-col";
const TABLE_KEY_ATTR = "data-spr-table-key";
const TABLE_PATH_ATTR = "data-spr-table-path";

interface ColumnBorderHit {
  table: HTMLTableElement;
  tablesInGroup: HTMLTableElement[];
  colIdx: number;
  borderX: number;
  headerTop: number;
  headerHeight: number;
  tableTop: number;
  tableHeight: number;
  filePath: string;
  tableKey: string;
  doc: Document;
}

interface ColumnDragState {
  table: HTMLTableElement;
  tablesInGroup: HTMLTableElement[];
  colIdx: number;
  startX: number;
  startWidths: number[];
  currentWidths: number[];
  hasMoved: boolean;
  filePath: string;
  tableKey: string;
  doc: Document;
  pendingClientX: number;
  pendingClientY: number;
  rafId: number | null;
}

interface LastBorderTap {
  time: number;
  tableKey: string;
  colIdx: number;
}

function getHeaderTexts(table: HTMLTableElement): string[] {
  const firstRow = table.tHead?.rows[0] ?? table.tBodies[0]?.rows[0] ?? table.rows[0];
  if (!firstRow) return [];
  return Array.from(firstRow.cells).map((cell) => (cell.textContent ?? "").trim());
}

function getTableColCount(table: HTMLTableElement): number {
  const firstRow = table.tHead?.rows[0] ?? table.tBodies[0]?.rows[0] ?? table.rows[0];
  return firstRow ? firstRow.cells.length : 0;
}

export function applyExplicitColumnWidths(table: HTMLTableElement, widths: readonly number[]): void {
  const colCount = getTableColCount(table);
  if (colCount === 0 || widths.length !== colCount) return;

  const totalWidth = widths.reduce((sum, w) => sum + w, 0);
  table.setAttribute(COL_WIDTHS_ATTR, "1");
  table.setCssProps({ "--spr-table-w": `${totalWidth}px` });

  const allRows = Array.from(table.rows);
  for (const row of allRows) {
    const cells = row.cells;
    for (let i = 0; i < Math.min(cells.length, widths.length); i++) {
      const cell = cells[i];
      if (cell.getAttribute(AUTO_COL_ATTR) === "1") {
        cell.setCssProps({ "--spr-auto-min-w": "" });
        cell.removeClass("spr-col-nowrap");
        cell.removeAttribute(AUTO_COL_ATTR);
      }
      cell.setAttribute(COL_CELL_ATTR, "1");
      cell.setCssProps({ "--spr-col-w": `${widths[i]}px` });
    }
  }
}

export function clearExplicitColumnWidths(table: HTMLTableElement): void {
  table.removeAttribute(COL_WIDTHS_ATTR);
  table.setCssProps({ "--spr-table-w": "" });
  const marked = Array.from(table.querySelectorAll<HTMLElement>(`[${COL_CELL_ATTR}="1"]`));
  for (const cell of marked) {
    cell.removeAttribute(COL_CELL_ATTR);
    cell.setCssProps({ "--spr-col-w": "" });
  }
}

function updateSingleColumnWidth(
  tables: HTMLTableElement[],
  colIdx: number,
  widthPx: number,
  totalWidthPx: number
): void {
  for (const table of tables) {
    table.setCssProps({ "--spr-table-w": `${totalWidthPx}px` });
    for (const row of Array.from(table.rows)) {
      const cell = row.cells[colIdx];
      if (!cell) continue;
      cell.setAttribute(COL_CELL_ATTR, "1");
      cell.setCssProps({ "--spr-col-w": `${widthPx}px` });
    }
  }
}

/**
 * Stamps stable `data-spr-table-key` / `data-spr-table-path` onto every table in `container`
 * and applies any persisted manual column widths from `store`.
 * Tables split across Two-Column Mode pages share the same `data-spr-src-start` and therefore
 * receive the exact same key and column widths.
 */
export function applySavedTableWidthsInContainer(
  container: HTMLElement,
  filePath: string | null,
  store: TableColumnWidthsMap
): void {
  const tables = Array.from(container.querySelectorAll<HTMLTableElement>("table"));
  if (tables.length === 0) return;

  const baseCounts = new Map<string, number>();
  const srcKeyByStart = new Map<string, string>();

  for (const table of tables) {
    const srcBlock = table.closest<HTMLElement>("[data-spr-src-start]");
    const srcStart = srcBlock?.getAttribute("data-spr-src-start") ?? null;

    let tableKey: string;
    if (srcStart !== null && srcKeyByStart.has(srcStart)) {
      tableKey = srcKeyByStart.get(srcStart)!;
    } else {
      const headers = getHeaderTexts(table);
      const baseSig = headers
        .map((t) => t.replace(/\s+/g, " ").trim().slice(0, 28))
        .join("|");
      const occ = baseCounts.get(baseSig) ?? 0;
      baseCounts.set(baseSig, occ + 1);
      tableKey = computeTableKey(headers, occ);
      if (srcStart !== null) {
        srcKeyByStart.set(srcStart, tableKey);
      }
    }

    table.setAttribute(TABLE_KEY_ATTR, tableKey);
    if (filePath) {
      table.setAttribute(TABLE_PATH_ATTR, filePath);
    }

    if (!filePath) continue;

    const colCount = getTableColCount(table);
    const saved = getSavedTableWidths(store, filePath, tableKey, colCount);
    if (saved) {
      applyExplicitColumnWidths(table, saved);
    } else if (table.hasAttribute(COL_WIDTHS_ATTR)) {
      clearExplicitColumnWidths(table);
    }
  }
}

export class TableColumnResizer {
  private plugin: SafariPaperReaderPlugin;
  private guideEl: HTMLDivElement;
  private badgeEl: HTMLDivElement;
  private dragging: ColumnDragState | null = null;
  private hovered: ColumnBorderHit | null = null;
  private lastBorderTap: LastBorderTap | null = null;
  private badgeTimer: number | null = null;
  private suppressClickUntil = 0;
  private onTableReset: (container: HTMLElement, filePath: string | null) => void;

  constructor(
    plugin: SafariPaperReaderPlugin,
    onTableReset: (container: HTMLElement, filePath: string | null) => void
  ) {
    this.plugin = plugin;
    this.onTableReset = onTableReset;

    this.guideEl = document.body.createDiv({ cls: "spr-col-resize-guide" });
    this.badgeEl = document.body.createDiv({ cls: "spr-width-badge" });

    this.plugin.registerDomEvent(window, "pointermove", (e) => this.handlePointerMove(e), true);
    this.plugin.registerDomEvent(window, "pointerdown", (e) => this.handlePointerDown(e), true);
    this.plugin.registerDomEvent(
      window,
      "pointerup",
      () => {
        void this.handlePointerUp();
      },
      true
    );
    this.plugin.registerDomEvent(
      window,
      "pointercancel",
      () => {
        void this.handlePointerUp();
      },
      true
    );
    this.plugin.registerDomEvent(
      window,
      "click",
      (e) => {
        if (Date.now() < this.suppressClickUntil) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      true
    );
    this.plugin.registerDomEvent(
      window,
      "dblclick",
      (e) => {
        void this.handleDblClick(e);
      },
      true
    );
    this.plugin.registerDomEvent(window, "scroll", () => this.handleScroll(), true);
  }

  destroy(): void {
    if (this.dragging?.rafId !== null && this.dragging?.rafId !== undefined) {
      window.cancelAnimationFrame(this.dragging.rafId);
    }
    this.dragging = null;
    this.hovered = null;
    this.lastBorderTap = null;
    if (this.badgeTimer !== null) {
      window.clearTimeout(this.badgeTimer);
      this.badgeTimer = null;
    }
    document.body.removeClass("spr-col-resize-hover", "spr-table-col-resizing");
    this.guideEl.remove();
    this.badgeEl.remove();
  }

  private isActive(): boolean {
    return this.plugin.settings.enabled && this.plugin.settings.enableTableColumnResize;
  }

  private resolveFilePathForEl(el: HTMLElement, table: HTMLTableElement): string | null {
    const stamped = table.getAttribute(TABLE_PATH_ATTR);
    if (stamped) return stamped;

    const leafContent = el.closest<HTMLElement>('.workspace-leaf-content[data-type="markdown"]');
    if (!leafContent) return null;

    let foundPath: string | null = null;
    this.plugin.app.workspace.iterateAllLeaves((leaf) => {
      if (leaf.view instanceof MarkdownView && leaf.view.containerEl === leafContent) {
        foundPath = leaf.view.file?.path ?? null;
      }
    });
    return foundPath;
  }

  private findColumnBorderHit(clientX: number, clientY: number): ColumnBorderHit | null {
    if (document.body.hasClass("spr-paper-resizing")) return null;

    const el = document.elementFromPoint(clientX, clientY);
    if (!el || typeof el.instanceOf !== "function" || !el.instanceOf(HTMLElement)) return null;
    if (el.closest(".spr-toc-host, .modal-container, .menu, .spr-inline-editor-wrap")) return null;

    const cell = el.closest<HTMLTableCellElement>("th, td");
    if (!cell) return null;

    const table = cell.closest<HTMLTableElement>("table");
    if (!table) return null;

    // Only activate inside Safari Paper Reader managed markdown views (Live Preview, Reading, Spread)
    if (
      !table.closest(
        ".markdown-source-view.mod-cm6 .cm-table-widget, .markdown-reading-view .markdown-preview-view, .spr-spread-overlay"
      )
    ) {
      return null;
    }

    const colCount = getTableColCount(table);
    if (colCount < 2) return null;

    const cellRect = cell.getBoundingClientRect();
    let colIdx = -1;
    let borderX = 0;

    if (Math.abs(clientX - cellRect.right) <= COL_HIT_PX) {
      colIdx = cell.cellIndex;
      borderX = cellRect.right;
    } else if (cell.cellIndex > 0 && Math.abs(clientX - cellRect.left) <= COL_HIT_PX) {
      colIdx = cell.cellIndex - 1;
      borderX = cellRect.left;
    }

    if (colIdx < 0 || colIdx >= colCount) return null;

    const filePath = this.resolveFilePathForEl(el, table);
    if (!filePath) return null;

    let tableKey = table.getAttribute(TABLE_KEY_ATTR);
    if (!tableKey) {
      tableKey = computeTableKey(getHeaderTexts(table), 0);
      table.setAttribute(TABLE_KEY_ATTR, tableKey);
      table.setAttribute(TABLE_PATH_ATTR, filePath);
    }

    const tableRect = table.getBoundingClientRect();
    const headRow = table.tHead?.rows[0] ?? table.rows[0];
    const headRect = headRow ? headRow.getBoundingClientRect() : tableRect;

    // Include split sibling halves when inside Two-Column Mode so dragging resizes both halves live
    const spreadOverlay = table.closest<HTMLElement>(".spr-spread-overlay");
    const tablesInGroup = spreadOverlay
      ? Array.from(
          spreadOverlay.querySelectorAll<HTMLTableElement>(`table[${TABLE_KEY_ATTR}="${CSS.escape(tableKey)}"]`)
        )
      : [table];

    return {
      table,
      tablesInGroup: tablesInGroup.length > 0 ? tablesInGroup : [table],
      colIdx,
      borderX,
      headerTop: headRect.top,
      headerHeight: Math.max(24, headRect.height),
      tableTop: tableRect.top,
      tableHeight: Math.max(headRect.height, tableRect.height),
      filePath,
      tableKey,
      doc: table.ownerDocument
    };
  }

  private positionGuide(
    x: number | null,
    top: number,
    height: number,
    isDragging: boolean
  ): void {
    if (x === null) {
      this.guideEl.removeClass("is-visible", "is-dragging");
      return;
    }
    this.guideEl.setCssProps({
      "--spr-guide-left": `${Math.round(x) - 1}px`,
      "--spr-guide-top": `${Math.round(top)}px`,
      "--spr-guide-height": `${Math.round(height)}px`
    });
    this.guideEl.addClass("is-visible");
    this.guideEl.toggleClass("is-dragging", isDragging);
  }

  private showBadge(text: string, clientX: number, clientY: number, autoHideMs = 0): void {
    if (this.badgeTimer !== null) {
      window.clearTimeout(this.badgeTimer);
      this.badgeTimer = null;
    }
    this.badgeEl.setText(text);
    this.badgeEl.setCssProps({
      "--spr-badge-left": `${clientX}px`,
      "--spr-badge-top": `${Math.max(44, clientY - 30)}px`
    });
    this.badgeEl.addClass("is-visible");
    if (autoHideMs > 0) {
      this.badgeTimer = window.setTimeout(() => {
        this.badgeEl.removeClass("is-visible");
      }, autoHideMs);
    }
  }

  private hideBadge(): void {
    if (this.badgeTimer !== null) {
      window.clearTimeout(this.badgeTimer);
      this.badgeTimer = null;
    }
    this.badgeEl.removeClass("is-visible");
  }

  private flushDragFrame(): void {
    const drag = this.dragging;
    if (!drag) return;
    drag.rafId = null;

    const deltaX = drag.pendingClientX - drag.startX;
    if (!drag.hasMoved) {
      if (Math.abs(deltaX) < 2) return;
      drag.hasMoved = true;
      // Freeze all columns at their captured visual widths only once the user genuinely drags
      for (const tbl of drag.tablesInGroup) {
        applyExplicitColumnWidths(tbl, drag.startWidths);
      }
      document.body.addClass("spr-table-col-resizing");
    }

    const nextW = Math.round(
      Math.max(TABLE_COL_MIN_WIDTH, Math.min(TABLE_COL_MAX_WIDTH, drag.startWidths[drag.colIdx] + deltaX))
    );
    drag.currentWidths[drag.colIdx] = nextW;
    const totalWidth = drag.currentWidths.reduce((sum, w) => sum + w, 0);

    updateSingleColumnWidth(drag.tablesInGroup, drag.colIdx, nextW, totalWidth);

    const firstRow = drag.table.tHead?.rows[0] ?? drag.table.rows[0];
    const activeCell = firstRow?.cells[drag.colIdx];
    const tableRect = drag.table.getBoundingClientRect();
    const guideX = activeCell ? activeCell.getBoundingClientRect().right : drag.pendingClientX;

    this.positionGuide(guideX, tableRect.top, tableRect.height, true);
    this.showBadge(`${nextW} px`, drag.pendingClientX, drag.pendingClientY);
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.isActive()) {
      if (this.hovered) {
        this.hovered = null;
        document.body.removeClass("spr-col-resize-hover");
        this.positionGuide(null, 0, 0, false);
      }
      return;
    }

    if (this.dragging) {
      e.preventDefault();
      this.dragging.pendingClientX = e.clientX;
      this.dragging.pendingClientY = e.clientY;
      if (this.dragging.rafId === null) {
        this.dragging.rafId = window.requestAnimationFrame(() => this.flushDragFrame());
      }
      return;
    }

    const hit = this.findColumnBorderHit(e.clientX, e.clientY);
    this.hovered = hit;
    if (hit) {
      document.body.addClass("spr-col-resize-hover");
      this.positionGuide(hit.borderX, hit.headerTop, hit.headerHeight, false);
    } else {
      document.body.removeClass("spr-col-resize-hover");
      this.positionGuide(null, 0, 0, false);
    }
  }

  private handlePointerDown(e: PointerEvent): void {
    if (!this.isActive() || e.button !== 0) return;
    const hit = this.findColumnBorderHit(e.clientX, e.clientY);
    if (!hit) return;

    e.preventDefault();
    e.stopPropagation();
    this.suppressClickUntil = Date.now() + 260;

    // Detect double-click directly here (immune to pointerdown.preventDefault suppressing native dblclick)
    const now = Date.now();
    if (
      this.lastBorderTap &&
      now - this.lastBorderTap.time <= 340 &&
      this.lastBorderTap.tableKey === hit.tableKey &&
      this.lastBorderTap.colIdx === hit.colIdx
    ) {
      this.lastBorderTap = null;
      void this.resetTableHit(hit, e.clientX, e.clientY);
      return;
    }
    this.lastBorderTap = { time: now, tableKey: hit.tableKey, colIdx: hit.colIdx };

    const firstRow = hit.table.tHead?.rows[0] ?? hit.table.rows[0];
    if (!firstRow) return;

    const startWidths = Array.from(firstRow.cells).map((cell) =>
      Math.round(Math.max(TABLE_COL_MIN_WIDTH, cell.getBoundingClientRect().width))
    );

    this.dragging = {
      table: hit.table,
      tablesInGroup: hit.tablesInGroup,
      colIdx: hit.colIdx,
      startX: e.clientX,
      startWidths,
      currentWidths: [...startWidths],
      hasMoved: false,
      filePath: hit.filePath,
      tableKey: hit.tableKey,
      doc: hit.doc,
      pendingClientX: e.clientX,
      pendingClientY: e.clientY,
      rafId: null
    };

    this.positionGuide(hit.borderX, hit.tableTop, hit.tableHeight, true);
  }

  private async handlePointerUp(): Promise<void> {
    const drag = this.dragging;
    if (!drag) return;
    if (drag.rafId !== null) {
      window.cancelAnimationFrame(drag.rafId);
      this.flushDragFrame();
    }
    this.dragging = null;
    this.suppressClickUntil = Date.now() + 260;
    document.body.removeClass("spr-table-col-resizing", "spr-col-resize-hover");
    this.positionGuide(null, 0, 0, false);
    this.hideBadge();

    if (!drag.hasMoved) return;

    this.lastBorderTap = null;
    setSavedTableWidths(
      this.plugin.settings.tableColumnWidths,
      drag.filePath,
      drag.tableKey,
      drag.currentWidths
    );
    await this.plugin.saveSettingsQuiet();

    for (const tbl of drag.tablesInGroup) {
      const scroller = tbl.closest<HTMLElement>(".table-wrapper, .spr-spread-table-wrap");
      if (scroller) {
        syncTableScrollState(scroller);
      }
    }
  }

  private async handleDblClick(e: MouseEvent): Promise<void> {
    if (!this.isActive()) return;
    const hit = this.findColumnBorderHit(e.clientX, e.clientY);
    if (!hit) return;

    e.preventDefault();
    e.stopPropagation();
    this.suppressClickUntil = Date.now() + 260;
    this.lastBorderTap = null;
    await this.resetTableHit(hit, e.clientX, e.clientY);
  }

  private async resetTableHit(hit: ColumnBorderHit, clientX: number, clientY: number): Promise<void> {
    clearSavedTableWidths(this.plugin.settings.tableColumnWidths, hit.filePath, hit.tableKey);
    for (const tbl of hit.tablesInGroup) {
      clearExplicitColumnWidths(tbl);
    }
    await this.plugin.saveSettingsQuiet();

    const container =
      hit.table.closest<HTMLElement>(".spr-spread-overlay, .workspace-leaf-content") ??
      hit.table.parentElement;
    if (container) {
      this.onTableReset(container, hit.filePath);
    }

    this.showBadge("Auto · Reset", clientX, clientY, 900);
  }

  private handleScroll(): void {
    if (!this.dragging && this.hovered) {
      this.hovered = null;
      document.body.removeClass("spr-col-resize-hover");
      this.positionGuide(null, 0, 0, false);
    }
  }
}
