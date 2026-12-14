import { Component, Keymap, MarkdownRenderer, MarkdownView, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import type SafariPaperReaderPlugin from "./main";
import { applySmartTableSizingInContainer, enhanceTablesInContainer } from "./tableEnhancer";
import { enhanceTreeBlocksInContainer } from "./treeBlockRenderer";

interface LeafActionMount {
  leaf: WorkspaceLeaf;
  buttonEl: HTMLButtonElement;
  actionsEl: HTMLElement;
}

interface LeafSpreadState {
  leaf: WorkspaceLeaf;
  filePath: string;
  overlayEl: HTMLDivElement;
  rowsEl: HTMLDivElement;
  component: Component;
  resizeObserver: ResizeObserver;
  resizeTimer: number | null;
  lastMarkdown: string;
  lastLayoutKey: string;
  renderNonce: number;
}

interface SheetMetrics {
  colsPerRow: number;
  colGap: number;
  rowGap: number;
  sheetW: number;
  sheetPadX: number;
  sheetPadY: number;
  footerBottom: number;
  sheetMinH: number;
  bodyW: number;
  pageBodyBudget: number;
}

const TWO_COL_MIN_ROWS_WIDTH = 780;
const SHEET_COL_GAP = 16;
const SHEET_MIN_H = 580;
const SHEET_MAX_H = 1440;
const SHEET_MAX_ASPECT_RATIO = 1.62;
const SHEET_BUDGET_BUFFER = 4;
const RESIZE_DEBOUNCE_MS = 120;

export class DualColumnSpreadManager {
  private plugin: SafariPaperReaderPlugin;
  private actions = new Map<WorkspaceLeaf, LeafActionMount>();
  private spreads = new Map<WorkspaceLeaf, LeafSpreadState>();

  constructor(plugin: SafariPaperReaderPlugin) {
    this.plugin = plugin;

    this.plugin.registerDomEvent(window, "keydown", (e: KeyboardEvent) => {
      this.handleKeydown(e);
    });

    // Exit dual-column mode cleanly when user clicks Obsidian's native reading/edit toggle.
    // Use capture phase so if the underlying view is ALREADY in editing mode ("source"),
    // clicking the toggle exits the read-only spread straight into editing instead of
    // letting Obsidian flip the underlying note into Reading View.
    this.plugin.registerDomEvent(
      document,
      "click",
      (e: MouseEvent) => {
        const target = e.target;
        if (!target || typeof (target as Node).instanceOf !== "function" || !(target as Node).instanceOf(HTMLElement)) return;
        const targetEl = target as HTMLElement;
        if (targetEl.closest(".spr-spread-action")) return;
        const otherAction = targetEl.closest<HTMLElement>(".view-header > .view-actions > .view-action");
        if (!otherAction) return;
        const leafContent = otherAction.closest(".workspace-leaf-content");
        if (!leafContent || !leafContent.hasClass("spr-spread-active")) return;
        const label = (otherAction.getAttribute("aria-label") ?? "").toLowerCase();
        if (
          label.includes("edit") ||
          label.includes("reading") ||
          label.includes("view") ||
          label.includes("编辑") ||
          label.includes("阅读")
        ) {
          for (const leaf of Array.from(this.spreads.keys())) {
            if (leaf.view instanceof MarkdownView && leaf.view.containerEl === leafContent) {
              const view = leaf.view;
              const alreadyEditing = view.getMode() === "source";
              if (alreadyEditing) {
                e.preventDefault();
                e.stopPropagation();
              }
              this.closeSpread(leaf);
              this.syncButtonState(leaf);
              if (alreadyEditing) {
                window.setTimeout(() => view.editor.focus(), 0);
              }
              break;
            }
          }
        }
      },
      true
    );
  }

  destroy(): void {
    for (const leaf of Array.from(this.spreads.keys())) {
      this.closeSpread(leaf);
    }
    for (const mount of this.actions.values()) {
      mount.buttonEl.remove();
    }
    this.actions.clear();
  }

  syncAllLeaves(): void {
    const validLeaves = new Set<WorkspaceLeaf>();
    const shouldShowButton = this.plugin.settings.enabled && this.plugin.settings.showSpreadButton;

    this.plugin.app.workspace.iterateAllLeaves((leaf) => {
      if (!(leaf.view instanceof MarkdownView)) return;
      validLeaves.add(leaf);

      if (shouldShowButton) {
        this.ensureActionButton(leaf, leaf.view);
      } else {
        this.removeActionButton(leaf);
      }

      if (!this.plugin.settings.enabled) {
        if (this.spreads.has(leaf)) {
          this.closeSpread(leaf);
        }
        return;
      }

      const activeSpread = this.spreads.get(leaf);
      if (activeSpread) {
        const currentFile = leaf.view.file;
        if (!currentFile) {
          this.closeSpread(leaf);
        } else if (currentFile.path !== activeSpread.filePath) {
          // Switching to a newly created blank note should exit read-only spread so user can type immediately
          if (currentFile.stat.size === 0) {
            this.closeSpread(leaf);
          } else {
            void this.renderSpreadContent(activeSpread, currentFile, true, true);
          }
        } else {
          void this.renderSpreadContent(activeSpread, currentFile, false, false);
        }
      }

      this.syncButtonState(leaf);
    });

    for (const leaf of Array.from(this.actions.keys())) {
      if (!validLeaves.has(leaf)) {
        this.removeActionButton(leaf);
      }
    }
    for (const leaf of Array.from(this.spreads.keys())) {
      if (!validLeaves.has(leaf)) {
        this.closeSpread(leaf);
      }
    }
  }

  refreshFile(file: TFile): void {
    if (!this.plugin.settings.enabled) return;
    for (const state of this.spreads.values()) {
      if (state.filePath === file.path) {
        void this.renderSpreadContent(state, file, false, true);
      }
    }
  }

  toggleActiveLeaf(): void {
    const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view) return;
    this.toggleLeaf(view.leaf);
  }

  toggleLeaf(leaf: WorkspaceLeaf): void {
    if (!this.plugin.settings.enabled) return;
    if (!(leaf.view instanceof MarkdownView)) return;

    if (this.spreads.has(leaf)) {
      this.closeSpread(leaf);
    } else {
      const file = leaf.view.file;
      if (!file) return;
      this.openSpread(leaf, leaf.view, file);
    }
    this.syncButtonState(leaf);
  }

  isLeafInSpread(leaf: WorkspaceLeaf): boolean {
    return this.spreads.has(leaf);
  }

  isActiveLeafInSpread(): boolean {
    const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    return view ? this.spreads.has(view.leaf) : false;
  }

  private ensureActionButton(leaf: WorkspaceLeaf, view: MarkdownView): void {
    const actionsEl = view.containerEl.querySelector<HTMLElement>(":scope > .view-header > .view-actions");
    if (!actionsEl) return;

    const existing = this.actions.get(leaf);
    if (existing && existing.buttonEl.isConnected && existing.actionsEl === actionsEl) {
      this.syncButtonState(leaf);
      return;
    }

    if (existing) {
      existing.buttonEl.remove();
      this.actions.delete(leaf);
    }

    const btn = createEl("button", {
      type: "button",
      cls: "clickable-icon view-action spr-spread-action"
    });
    setIcon(btn, "columns-2");

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.toggleLeaf(leaf);
    });

    // Place immediately to the left of the reading/edit icon
    if (actionsEl.firstChild) {
      actionsEl.insertBefore(btn, actionsEl.firstChild);
    } else {
      actionsEl.appendChild(btn);
    }

    this.actions.set(leaf, { leaf, buttonEl: btn, actionsEl });
    this.syncButtonState(leaf);
  }

  private removeActionButton(leaf: WorkspaceLeaf): void {
    const mount = this.actions.get(leaf);
    if (!mount) return;
    mount.buttonEl.remove();
    this.actions.delete(leaf);
  }

  private syncButtonState(leaf: WorkspaceLeaf): void {
    const mount = this.actions.get(leaf);
    if (!mount) return;
    const active = this.spreads.has(leaf);
    mount.buttonEl.toggleClass("is-active", active);
    mount.buttonEl.setAttribute(
      "aria-label",
      active ? "Exit two-page continuous view" : "Two-page continuous view"
    );
    mount.buttonEl.setAttribute("aria-pressed", active ? "true" : "false");
  }

  private openSpread(leaf: WorkspaceLeaf, view: MarkdownView, file: TFile): void {
    const viewContent = view.containerEl.querySelector<HTMLElement>(":scope > .view-content");
    if (!viewContent) return;

    this.closeSpread(leaf);

    view.containerEl.addClass("spr-spread-active");

    const overlayEl = viewContent.createDiv({ cls: "spr-spread-overlay" });
    overlayEl.setAttribute("tabindex", "-1");
    const rowsEl = overlayEl.createDiv({ cls: "spr-spread-rows" });

    const component = new Component();
    component.load();

    const state: LeafSpreadState = {
      leaf,
      filePath: file.path,
      overlayEl,
      rowsEl,
      component,
      resizeObserver: new ResizeObserver(() => this.scheduleResizeRelayout(state)),
      resizeTimer: null,
      lastMarkdown: "",
      lastLayoutKey: "",
      renderNonce: 0
    };

    rowsEl.addEventListener("click", (e: MouseEvent) => {
      this.handleContentClick(state, e);
    });

    state.resizeObserver.observe(overlayEl);
    this.spreads.set(leaf, state);

    overlayEl.focus({ preventScroll: true });
    void this.renderSpreadContent(state, file, true, true);
  }

  private closeSpread(leaf: WorkspaceLeaf): void {
    const state = this.spreads.get(leaf);
    if (!state) return;

    if (state.resizeTimer !== null) {
      window.clearTimeout(state.resizeTimer);
      state.resizeTimer = null;
    }
    state.resizeObserver.disconnect();
    state.component.unload();
    state.overlayEl.remove();
    this.spreads.delete(leaf);

    if (leaf.view instanceof MarkdownView) {
      leaf.view.containerEl.removeClass("spr-spread-active");
    }
  }

  private scheduleResizeRelayout(state: LeafSpreadState): void {
    if (state.resizeTimer !== null) {
      window.clearTimeout(state.resizeTimer);
    }
    state.resizeTimer = window.setTimeout(() => {
      state.resizeTimer = null;
      if (!state.overlayEl.isConnected) return;
      const file = state.leaf.view instanceof MarkdownView ? state.leaf.view.file : null;
      if (!file) return;
      void this.renderSpreadContent(state, file, false, false);
    }, RESIZE_DEBOUNCE_MS);
  }

  private computeMetrics(overlayEl: HTMLElement): SheetMetrics | null {
    const overlayW = Math.floor(overlayEl.clientWidth);
    const overlayH = Math.floor(overlayEl.clientHeight);
    if (overlayW <= 0 || overlayH <= 0) return null;

    const sidePad = Math.round(Math.max(16, Math.min(32, overlayW * 0.024)));
    const availableW = Math.max(300, overlayW - sidePad * 2);
    const rowsW = Math.min(availableW, this.plugin.settings.spreadMaxWidth);
    const colsPerRow = rowsW >= TWO_COL_MIN_ROWS_WIDTH ? 2 : 1;
    const colGap = colsPerRow === 2 ? SHEET_COL_GAP : 0;
    const sheetW = colsPerRow === 2 ? Math.floor((rowsW - colGap) / 2) : rowsW;
    const sheetPadX = Math.round(Math.max(22, Math.min(42, sheetW * 0.064)));
    const bodyW = Math.max(200, sheetW - sheetPadX * 2);

    // Resolution-adaptive page height:
    // - On laptops & large landscape monitors: fills one full spread comfortably inside the viewport height
    // - On portrait/narrow screens: caps height to 1.62x sheet width so pages keep classic book proportions
    const fitViewportH = overlayH - 44;
    const aspectMaxH = Math.round(sheetW * SHEET_MAX_ASPECT_RATIO);
    const sheetMinH = Math.round(
      Math.max(SHEET_MIN_H, Math.min(fitViewportH, aspectMaxH, SHEET_MAX_H))
    );
    const sheetPadY = Math.round(Math.max(36, Math.min(56, sheetMinH * 0.052)));
    const footerBottom = Math.round(Math.max(12, sheetPadY * 0.34));
    const rowGap = overlayH >= 1100 ? 24 : 20;
    const pageBodyBudget = Math.max(360, sheetMinH - sheetPadY * 2 - SHEET_BUDGET_BUFFER);

    return {
      colsPerRow,
      colGap,
      rowGap,
      sheetW,
      sheetPadX,
      sheetPadY,
      footerBottom,
      sheetMinH,
      bodyW,
      pageBodyBudget
    };
  }

  private makeLayoutKey(m: SheetMetrics): string {
    const s = this.plugin.settings;
    // Bucket width/height slightly so tiny sub-pixel shifts don't re-paginate unnecessarily
    const wBucket = Math.round(m.bodyW / 4);
    const hBucket = Math.round(m.pageBodyBudget / 12);
    return `${wBucket}|${hBucket}|${m.colsPerRow}|${s.fontSize}|${s.lineHeight}|${s.smartHideInlineTitle}|${s.hidePropertiesInDocument}|${s.beautifyTreeBlocks}`;
  }

  private async renderSpreadContent(
    state: LeafSpreadState,
    file: TFile,
    resetScroll: boolean,
    forceReread: boolean
  ): Promise<void> {
    const metrics = this.computeMetrics(state.overlayEl);
    if (!metrics) return;

    const layoutKey = this.makeLayoutKey(metrics);
    if (!forceReread && state.filePath === file.path && state.lastLayoutKey === layoutKey) {
      return;
    }

    const nonce = ++state.renderNonce;
    state.filePath = file.path;

    const prevMaxScroll = Math.max(0, state.overlayEl.scrollHeight - state.overlayEl.clientHeight);
    const prevScrollRatio =
      !resetScroll && prevMaxScroll > 0 ? state.overlayEl.scrollTop / prevMaxScroll : 0;

    let markdown = state.lastMarkdown;
    if (forceReread || !markdown) {
      markdown = await this.plugin.app.vault.cachedRead(file);
      if (nonce !== state.renderNonce || !state.overlayEl.isConnected) return;
      state.lastMarkdown = markdown;
    }

    // Apply layout CSS vars so the hidden staging container matches real sheet typography 1:1
    state.overlayEl.setCssProps({
      "--spr-sheet-col-gap": `${metrics.colGap}px`,
      "--spr-sheet-row-gap": `${metrics.rowGap}px`,
      "--spr-sheet-pad-x": `${metrics.sheetPadX}px`,
      "--spr-sheet-pad-y": `${metrics.sheetPadY}px`,
      "--spr-sheet-footer-bottom": `${metrics.footerBottom}px`,
      "--spr-sheet-min-h": `${metrics.sheetMinH}px`,
      "--spr-sheet-body-h": `${metrics.pageBodyBudget}px`
    });

    // Prepare fresh component for rendered children
    state.component.unload();
    state.component = new Component();
    state.component.load();

    // Render into an invisible staging block inside overlayEl so CSS & measurements are exact
    const measureEl = state.overlayEl.createDiv({
      cls: "spr-spread-measure spr-spread-sheet-body markdown-rendered"
    });
    measureEl.setCssProps({ width: `${metrics.bodyW}px` });

    try {
      const cache = this.plugin.app.metadataCache.getFileCache(file);
      const hasH1 = Boolean(cache?.headings?.some((h) => h.level === 1));
      const showTitle = !this.plugin.settings.smartHideInlineTitle || !hasH1;

      if (showTitle) {
        const titleEl = measureEl.createDiv({ cls: "inline-title" });
        titleEl.setText(file.basename);
      }

      await MarkdownRenderer.render(
        this.plugin.app,
        markdown,
        measureEl,
        file.path,
        state.component
      );
      if (nonce !== state.renderNonce || !state.overlayEl.isConnected) {
        measureEl.remove();
        return;
      }

      // Normalize tables & remove hidden frontmatter containers before measuring
      this.prepareBlocksForPagination(measureEl);

      // Let fonts, callouts, and Mermaid SVGs settle one frame before measuring heights
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      if (nonce !== state.renderNonce || !state.overlayEl.isConnected) {
        measureEl.remove();
        return;
      }

      // Re-paginate once unloaded images finish decoding so heights stay exact
      const imgs = Array.from(measureEl.querySelectorAll<HTMLImageElement>("img"));
      let pendingImgWatch = false;
      for (const img of imgs) {
        if (!img.complete) {
          pendingImgWatch = true;
          const onImgSettle = () => {
            if (nonce !== state.renderNonce || !state.overlayEl.isConnected) return;
            state.lastLayoutKey = "";
            this.scheduleResizeRelayout(state);
          };
          img.addEventListener("load", onImgSettle, { once: true });
          img.addEventListener("error", onImgSettle, { once: true });
        }
      }

      // Paginate measured blocks into discrete sheets
      const pages = this.paginateMeasuredBlocks(measureEl, metrics.pageBodyBudget);
      measureEl.remove();

      if (nonce !== state.renderNonce || !state.overlayEl.isConnected) return;

      const fragment = this.buildRowsFragment(pages, metrics.colsPerRow);
      state.rowsEl.replaceChildren(fragment);
      enhanceTablesInContainer(state.rowsEl);
      state.lastLayoutKey = pendingImgWatch ? "" : layoutKey;

      if (resetScroll) {
        state.overlayEl.scrollTop = 0;
      } else if (prevScrollRatio > 0) {
        const nextMaxScroll = Math.max(0, state.overlayEl.scrollHeight - state.overlayEl.clientHeight);
        state.overlayEl.scrollTop = Math.round(prevScrollRatio * nextMaxScroll);
      }
    } catch {
      measureEl.remove();
    }
  }

  private prepareBlocksForPagination(container: HTMLElement): void {
    if (this.plugin.settings.beautifyTreeBlocks) {
      enhanceTreeBlocksInContainer(container);
    }

    // Drop hidden metadata/frontmatter cards so they don't occupy phantom space
    if (this.plugin.settings.hidePropertiesInDocument) {
      const metas = Array.from(container.querySelectorAll(".metadata-container, .frontmatter-container"));
      for (const meta of metas) {
        meta.remove();
      }
    }

    // Wrap tables in a non-scrolling shell + horizontal scroller so wide tables show edge fade & sticky first column
    const tables = Array.from(container.querySelectorAll<HTMLTableElement>("table"));
    for (const table of tables) {
      if (table.closest(".spr-spread-table-shell")) continue;

      const existingScroller = table.parentElement?.matches(".spr-spread-table-wrap, .table-wrapper")
        ? table.parentElement
        : null;

      const shell = createDiv({ cls: "spr-table-shell spr-spread-table-shell" });

      if (existingScroller) {
        existingScroller.addClass("spr-spread-table-wrap");
        existingScroller.parentNode?.insertBefore(shell, existingScroller);
        shell.appendChild(existingScroller);
      } else {
        const scroller = createDiv({ cls: "spr-spread-table-wrap" });
        table.parentNode?.insertBefore(shell, table);
        scroller.appendChild(table);
        shell.appendChild(scroller);
      }
    }

    // Apply content-aware min column widths before measuring pagination heights
    applySmartTableSizingInContainer(container);
  }

  private paginateMeasuredBlocks(measureEl: HTMLElement, pageBudget: number): HTMLElement[][] {
    const queue: HTMLElement[] = Array.from(measureEl.children).filter(
      (node): node is HTMLElement => node.instanceOf(HTMLElement)
    );

    if (queue.length === 0) {
      return [[]];
    }

    const pages: HTMLElement[][] = [];
    let currentPage: HTMLElement[] = [];
    let currentY = 0;
    let prevMarginBottom = 0;

    const flushPage = () => {
      if (currentPage.length > 0) {
        pages.push(currentPage);
        currentPage = [];
        currentY = 0;
        prevMarginBottom = 0;
      }
    };

    const appendToCurrentPage = (el: HTMLElement, height: number, marginTop: number, marginBottom: number) => {
      if (currentPage.length === 0) {
        currentY = height;
      } else {
        currentY += Math.max(prevMarginBottom, marginTop) + height;
      }
      prevMarginBottom = marginBottom;
      currentPage.push(el);
    };

    let guard = 0;
    const maxIterations = Math.max(2000, queue.length * 20);

    while (queue.length > 0 && guard < maxIterations) {
      guard++;
      const el = queue.shift()!;
      const box = this.measureBlock(el);

      // Skip zero-height invisible elements (e.g., empty frontmatter wrappers)
      if (box.height <= 0.5 && el.textContent?.trim() === "" && !el.querySelector("img, svg, canvas, hr, table, iframe")) {
        continue;
      }

      const effectiveGap = currentPage.length === 0 ? 0 : Math.max(prevMarginBottom, box.marginTop);
      const projectedY = currentY + effectiveGap + box.height;

      // 1. Orphan heading protection: keep heading together with at least the start of the following block
      if (this.isHeadingBlock(el) && queue.length > 0 && currentPage.length > 0) {
        const nextBox = this.measureBlock(queue[0]);
        const nextGap = Math.max(box.marginBottom, nextBox.marginTop);
        const minFollowPeek = Math.min(nextBox.height, 96);
        if (projectedY + nextGap + minFollowPeek > pageBudget) {
          flushPage();
          queue.unshift(el);
          continue;
        }
      }

      // 2. Fits cleanly on the current page
      if (projectedY <= pageBudget) {
        appendToCurrentPage(el, box.height, box.marginTop, box.marginBottom);
        continue;
      }

      // 3. Long list (UL / OL): split gracefully at <li> boundaries
      if (el.tagName === "UL" || el.tagName === "OL") {
        const remainingBudget = pageBudget - currentY - effectiveGap;
        const splitResult = this.trySplitList(el, remainingBudget, currentPage.length === 0);
        if (splitResult) {
          const headBox = this.measureBlock(splitResult.head);
          appendToCurrentPage(splitResult.head, headBox.height, headBox.marginTop, headBox.marginBottom);
          flushPage();
          queue.unshift(splitResult.tail);
          continue;
        }
      }

      // 4. Tall table: keep small tables intact when near page bottom; split tall tables with repeated <thead>
      const tableEl = this.extractWrappedTable(el);
      if (tableEl) {
        const fitsWholeOnFreshPage = box.height <= pageBudget;
        const shouldPushWholeToNextPage =
          fitsWholeOnFreshPage && currentPage.length > 0 && currentY >= pageBudget * 0.42;

        if (!shouldPushWholeToNextPage) {
          const remainingBudget = pageBudget - currentY - effectiveGap;
          const splitResult = this.trySplitTable(el, tableEl, remainingBudget, currentPage.length === 0);
          if (splitResult) {
            const headBox = this.measureBlock(splitResult.head);
            appendToCurrentPage(splitResult.head, headBox.height, headBox.marginTop, headBox.marginBottom);
            flushPage();
            queue.unshift(splitResult.tail);
            continue;
          }
        }
      }

      // 5. Doesn't fit on non-empty page → move to a fresh page and re-evaluate
      if (currentPage.length > 0) {
        flushPage();
        queue.unshift(el);
        continue;
      }

      // 6. Single indivisible block taller than an entire page → place intact on this page (sheet expands cleanly)
      appendToCurrentPage(el, box.height, box.marginTop, box.marginBottom);
      flushPage();
    }

    flushPage();
    return pages.length > 0 ? pages : [[]];
  }

  private trySplitList(
    listEl: HTMLElement,
    remainingBudget: number,
    isEmptyPage: boolean
  ): { head: HTMLElement; tail: HTMLElement } | null {
    const items = Array.from(listEl.children).filter(
      (child): child is HTMLLIElement => child.instanceOf(HTMLLIElement)
    );
    if (items.length < 2) return null;

    const listRect = listEl.getBoundingClientRect();
    let splitIdx = 0;

    for (let i = 0; i < items.length; i++) {
      const itemRect = items[i].getBoundingClientRect();
      const bottomRel = itemRect.bottom - listRect.top;
      if (bottomRel <= remainingBudget) {
        splitIdx = i + 1;
      } else {
        break;
      }
    }

    // Require at least 1 item on the current page (or force 1 item if page is empty to guarantee progress)
    if (splitIdx === 0) {
      if (!isEmptyPage) return null;
      splitIdx = 1;
    }
    if (splitIdx >= items.length) return null;

    const tailTag = listEl.tagName === "OL" ? "ol" : "ul";
    const tail = createEl(tailTag, { cls: listEl.className });
    if (listEl.tagName === "OL") {
      const baseStart = parseInt(listEl.getAttribute("start") ?? "1", 10);
      const safeStart = Number.isFinite(baseStart) ? baseStart : 1;
      tail.setAttribute("start", String(safeStart + splitIdx));
    }

    const tailItems = items.slice(splitIdx);
    for (const item of tailItems) {
      tail.appendChild(item);
    }

    // Mount tail directly after listEl inside measureEl so its geometry is measurable on next iteration
    listEl.parentNode?.insertBefore(tail, listEl.nextSibling);
    return { head: listEl, tail };
  }

  private trySplitTable(
    wrapperEl: HTMLElement,
    tableEl: HTMLTableElement,
    remainingBudget: number,
    isEmptyPage: boolean
  ): { head: HTMLElement; tail: HTMLElement } | null {
    const tbody = tableEl.tBodies[0];
    if (!tbody) return null;
    const rows = Array.from(tbody.rows);
    if (rows.length < 2) return null;

    const wrapperRect = wrapperEl.getBoundingClientRect();
    let splitIdx = 0;

    for (let i = 0; i < rows.length; i++) {
      const rowRect = rows[i].getBoundingClientRect();
      const bottomRel = rowRect.bottom - wrapperRect.top;
      if (bottomRel <= remainingBudget) {
        splitIdx = i + 1;
      } else {
        break;
      }
    }

    const minRowsOnPage = isEmptyPage ? 1 : Math.min(2, rows.length - 1);
    if (splitIdx < minRowsOnPage) {
      if (!isEmptyPage) return null;
      splitIdx = 1;
    }
    if (splitIdx >= rows.length) return null;

    const tailShell = createDiv({ cls: "spr-table-shell spr-spread-table-shell" });
    const tailScroller = tailShell.createDiv({ cls: "spr-spread-table-wrap" });
    const tailTable = tailScroller.createEl("table", { cls: tableEl.className });

    const colgroup = tableEl.querySelector(":scope > colgroup");
    if (colgroup) {
      tailTable.appendChild(colgroup.cloneNode(true));
    }

    // Repeat <thead> on continued page for crisp book/PDF readability
    if (tableEl.tHead) {
      tailTable.appendChild(tableEl.tHead.cloneNode(true));
    }

    const tailTbody = tailTable.createEl("tbody");
    const tailRows = rows.slice(splitIdx);
    for (const row of tailRows) {
      tailTbody.appendChild(row);
    }

    wrapperEl.parentNode?.insertBefore(tailShell, wrapperEl.nextSibling);
    return { head: wrapperEl, tail: tailShell };
  }

  private extractWrappedTable(el: HTMLElement): HTMLTableElement | null {
    if (el.tagName === "TABLE") return el as HTMLTableElement;
    if (el.matches(".spr-spread-table-shell, .spr-table-shell")) {
      return el.querySelector<HTMLTableElement>(":scope > .spr-spread-table-wrap > table, :scope > .table-wrapper > table, :scope > table");
    }
    if (el.matches(".spr-spread-table-wrap, .table-wrapper")) {
      return el.querySelector<HTMLTableElement>(":scope > table");
    }
    return null;
  }

  private isHeadingBlock(el: HTMLElement): boolean {
    return /^H[1-6]$/.test(el.tagName) || el.hasClass("inline-title");
  }

  private measureBlock(el: HTMLElement): { height: number; marginTop: number; marginBottom: number } {
    const rect = el.getBoundingClientRect();
    const cs = window.getComputedStyle(el);
    const marginTop = parseFloat(cs.marginTop) || 0;
    const marginBottom = parseFloat(cs.marginBottom) || 0;
    return { height: rect.height, marginTop, marginBottom };
  }

  private buildRowsFragment(pages: HTMLElement[][], colsPerRow: number): DocumentFragment {
    const fragment = createFragment();
    const totalPages = pages.length;

    for (let i = 0; i < totalPages; i += colsPerRow) {
      const rowEl = createDiv({
        cls: colsPerRow === 1 ? "spr-spread-row is-single" : "spr-spread-row"
      });

      for (let col = 0; col < colsPerRow; col++) {
        const pageIdx = i + col;
        if (pageIdx >= totalPages) break;

        const sheetEl = rowEl.createEl("article", {
          cls:
            colsPerRow === 2
              ? col === 0
                ? "spr-spread-sheet is-left"
                : "spr-spread-sheet is-right"
              : "spr-spread-sheet is-single"
        });

        const bodyEl = sheetEl.createDiv({
          cls: "spr-spread-sheet-body markdown-rendered"
        });
        for (const node of pages[pageIdx]) {
          bodyEl.appendChild(node);
        }

        sheetEl.createDiv({
          cls: "spr-spread-sheet-footer",
          text: `${pageIdx + 1} / ${totalPages}`
        });
      }

      fragment.appendChild(rowEl);
    }

    return fragment;
  }

  private handleKeydown(e: KeyboardEvent): void {
    if (e.key !== "Escape") return;
    const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view) return;
    if (!this.spreads.has(view.leaf)) return;

    const target = e.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLElement && target.isContentEditable)
    ) {
      return;
    }

    e.preventDefault();
    this.closeSpread(view.leaf);
    this.syncButtonState(view.leaf);
  }

  private handleContentClick(state: LeafSpreadState, e: MouseEvent): void {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;
    const linkEl = target.closest<HTMLAnchorElement>("a.internal-link");
    if (!linkEl) return;

    e.preventDefault();
    const href = linkEl.getAttribute("data-href") ?? linkEl.getAttribute("href");
    if (!href) return;
    void this.plugin.app.workspace.openLinkText(href, state.filePath, Keymap.isModEvent(e));
  }
}
