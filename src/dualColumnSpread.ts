import { Component, Keymap, MarkdownRenderer, MarkdownView, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import type SafariPaperReaderPlugin from "./main";
import {
  buildRowsFragment,
  paginateMeasuredBlocks,
  prepareBlocksForPagination
} from "./domPaginator";
import { isUntitledBasename, splitMarkdownBlocks } from "./markdownBlocks";
import {
  PaginatedLayoutMode,
  SheetMetrics,
  computeSheetMetrics
} from "./sheetMetrics";
import {
  ActiveInlineEditor,
  SpreadInlineEditorHost,
  openInlineBlockEditor,
  openInlineTableCellEditor,
  openInlineTitleEditor,
  toggleTaskCheckboxInBlock
} from "./spreadInlineEditor";
import { enhanceTablesInContainer } from "./tableEnhancer";

export type { PaginatedLayoutMode };

interface LeafActionMount {
  leaf: WorkspaceLeaf;
  paginateButtonEl: HTMLButtonElement;
  spreadButtonEl: HTMLButtonElement;
  actionsEl: HTMLElement;
}

interface LeafSpreadState {
  leaf: WorkspaceLeaf;
  mode: PaginatedLayoutMode;
  filePath: string;
  overlayEl: HTMLDivElement;
  rowsEl: HTMLDivElement;
  component: Component;
  resizeObserver: ResizeObserver;
  resizeTimer: number | null;
  lastMarkdown: string;
  lastLayoutKey: string;
  renderNonce: number;
  activeEditor: ActiveInlineEditor | null;
}

const RESIZE_DEBOUNCE_MS = 120;

export class DualColumnSpreadManager {
  private plugin: SafariPaperReaderPlugin;
  private actions = new Map<WorkspaceLeaf, LeafActionMount>();
  private spreads = new Map<WorkspaceLeaf, LeafSpreadState>();
  private twoColLeaves = new Set<WorkspaceLeaf>();
  private recentlyCreatedPaths = new Set<string>();

  constructor(plugin: SafariPaperReaderPlugin) {
    this.plugin = plugin;

    this.plugin.registerDomEvent(window, "keydown", (e: KeyboardEvent) => {
      this.handleKeydown(e);
    });

    // Exit paginated overlay cleanly when user clicks Obsidian's native reading/edit toggle.
    // Use capture phase so if the underlying view is ALREADY in editing mode ("source"),
    // clicking the toggle exits the overlay straight into editing instead of letting Obsidian
    // flip the underlying note into Reading View.
    this.plugin.registerDomEvent(
      document,
      "click",
      (e: MouseEvent) => {
        const target = e.target;
        if (!target || typeof (target as Node).instanceOf !== "function" || !(target as Node).instanceOf(HTMLElement)) {
          return;
        }
        const targetEl = target as HTMLElement;
        if (targetEl.closest(".spr-spread-action, .spr-paginate-action")) return;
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
              this.twoColLeaves.delete(leaf);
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
    this.twoColLeaves.clear();
    this.recentlyCreatedPaths.clear();
    for (const mount of this.actions.values()) {
      mount.paginateButtonEl.remove();
      mount.spreadButtonEl.remove();
    }
    this.actions.clear();
  }

  noteNewlyCreatedFile(file: TFile): void {
    this.recentlyCreatedPaths.add(file.path);
    window.setTimeout(() => {
      this.recentlyCreatedPaths.delete(file.path);
    }, 5000);
  }

  private isFreshBlankNote(file: TFile): boolean {
    if (this.recentlyCreatedPaths.has(file.path)) return true;
    return file.stat.size === 0 && isUntitledBasename(file.basename);
  }

  private resolveDesiredMode(leaf: WorkspaceLeaf, view: MarkdownView): PaginatedLayoutMode | null {
    if (!this.plugin.settings.enabled) return null;
    if (!view.file) return null;

    // Newly created blank/untitled notes should never inherit two-column mode from the previous note
    if (this.twoColLeaves.has(leaf)) {
      const activeSpread = this.spreads.get(leaf);
      const isSwitchedToFreshNote =
        (!activeSpread || activeSpread.filePath !== view.file.path) &&
        this.isFreshBlankNote(view.file);
      if (isSwitchedToFreshNote) {
        this.twoColLeaves.delete(leaf);
        this.recentlyCreatedPaths.delete(view.file.path);
      } else {
        return "two-col";
      }
    }

    // Single-column in Editing View ("source") is natively paginated live by CM6 (src/cmPaginator.ts).
    // Single-column in Reading View ("preview") uses the same discrete sheet overlay when enabled.
    if (view.getMode() === "preview") {
      return this.plugin.settings.singleColumnPaginated ? "single" : null;
    }

    return null;
  }

  syncAllLeaves(): void {
    const validLeaves = new Set<WorkspaceLeaf>();
    const shouldShowButtons = this.plugin.settings.enabled && this.plugin.settings.showSpreadButton;

    this.plugin.app.workspace.iterateAllLeaves((leaf) => {
      if (!(leaf.view instanceof MarkdownView)) return;
      validLeaves.add(leaf);

      if (shouldShowButtons) {
        this.ensureActionButtons(leaf, leaf.view);
      } else {
        this.removeActionButtons(leaf);
      }

      const desiredMode = this.resolveDesiredMode(leaf, leaf.view);
      const activeSpread = this.spreads.get(leaf);
      const currentFile = leaf.view.file;

      if (!desiredMode || !currentFile) {
        if (activeSpread) {
          this.closeSpread(leaf);
        }
      } else if (!activeSpread) {
        this.openSpread(leaf, leaf.view, currentFile, desiredMode);
      } else {
        const modeChanged = activeSpread.mode !== desiredMode;
        const fileChanged = currentFile.path !== activeSpread.filePath;
        if (modeChanged) {
          activeSpread.mode = desiredMode;
          activeSpread.overlayEl.toggleClass("is-single-paginated", desiredMode === "single");
        }
        if (fileChanged) {
          void this.renderSpreadContent(activeSpread, currentFile, true, true);
        } else {
          void this.renderSpreadContent(activeSpread, currentFile, false, false);
        }
      }

      this.syncButtonState(leaf);
    });

    for (const leaf of Array.from(this.actions.keys())) {
      if (!validLeaves.has(leaf)) {
        this.removeActionButtons(leaf);
      }
    }
    for (const leaf of Array.from(this.spreads.keys())) {
      if (!validLeaves.has(leaf)) {
        this.closeSpread(leaf);
      }
    }
    for (const leaf of Array.from(this.twoColLeaves)) {
      if (!validLeaves.has(leaf)) this.twoColLeaves.delete(leaf);
    }
  }

  refreshFile(file: TFile): void {
    if (!this.plugin.settings.enabled) return;
    for (const state of this.spreads.values()) {
      if (state.filePath === file.path && !state.activeEditor) {
        void this.renderSpreadContent(state, file, false, true);
      }
    }
  }

  toggleActiveLeaf(): void {
    const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view) return;
    this.toggleLeaf(view.leaf);
  }

  toggleActiveLeafSinglePagination(): void {
    const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view) return;
    void this.toggleSinglePagination(view.leaf);
  }

  toggleLeaf(leaf: WorkspaceLeaf): void {
    if (!this.plugin.settings.enabled) return;
    if (!(leaf.view instanceof MarkdownView)) return;

    if (this.twoColLeaves.has(leaf)) {
      this.twoColLeaves.delete(leaf);
    } else {
      if (!leaf.view.file) return;
      // Explicit user click on the two-column icon overrides the new-note auto-exit guard
      this.recentlyCreatedPaths.delete(leaf.view.file.path);
      this.twoColLeaves.add(leaf);
    }
    this.syncAllLeaves();
  }

  async toggleSinglePagination(leaf: WorkspaceLeaf): Promise<void> {
    if (!this.plugin.settings.enabled) return;
    if (!(leaf.view instanceof MarkdownView)) return;

    if (this.twoColLeaves.has(leaf)) {
      // Leaving two-column spread into single-column paginated mode
      this.twoColLeaves.delete(leaf);
      if (!this.plugin.settings.singleColumnPaginated) {
        this.plugin.settings.singleColumnPaginated = true;
        await this.plugin.saveSettings();
        return;
      }
      this.syncAllLeaves();
      return;
    }

    // Uniformly toggles single-column paginated <-> infinite height across BOTH Editing View (CM6) and Reading View
    this.plugin.settings.singleColumnPaginated = !this.plugin.settings.singleColumnPaginated;
    await this.plugin.saveSettings();
  }

  isLeafInSpread(leaf: WorkspaceLeaf): boolean {
    return this.spreads.has(leaf);
  }

  isActiveLeafInSpread(): boolean {
    const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    return view ? this.spreads.has(view.leaf) : false;
  }

  isActiveLeafInTwoCol(): boolean {
    const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    return view ? this.spreads.get(view.leaf)?.mode === "two-col" : false;
  }

  private ensureActionButtons(leaf: WorkspaceLeaf, view: MarkdownView): void {
    const actionsEl = view.containerEl.querySelector<HTMLElement>(":scope > .view-header > .view-actions");
    if (!actionsEl) return;

    const existing = this.actions.get(leaf);
    if (
      existing &&
      existing.paginateButtonEl.isConnected &&
      existing.spreadButtonEl.isConnected &&
      existing.actionsEl === actionsEl
    ) {
      this.syncButtonState(leaf);
      return;
    }

    if (existing) {
      existing.paginateButtonEl.remove();
      existing.spreadButtonEl.remove();
      this.actions.delete(leaf);
    }

    const paginateBtn = createEl("button", {
      type: "button",
      cls: "clickable-icon view-action spr-paginate-action"
    });
    setIcon(paginateBtn, "files");
    paginateBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      void this.toggleSinglePagination(leaf);
    });

    const spreadBtn = createEl("button", {
      type: "button",
      cls: "clickable-icon view-action spr-spread-action"
    });
    setIcon(spreadBtn, "columns-2");
    spreadBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.toggleLeaf(leaf);
    });

    // Order in .view-actions (left to right): [Single-column paginated/infinite] [Two-page spread] [Native reading/edit]
    const anchor = actionsEl.firstChild;
    if (anchor) {
      actionsEl.insertBefore(paginateBtn, anchor);
      actionsEl.insertBefore(spreadBtn, anchor);
    } else {
      actionsEl.appendChild(paginateBtn);
      actionsEl.appendChild(spreadBtn);
    }

    this.actions.set(leaf, {
      leaf,
      paginateButtonEl: paginateBtn,
      spreadButtonEl: spreadBtn,
      actionsEl
    });
    this.syncButtonState(leaf);
  }

  private removeActionButtons(leaf: WorkspaceLeaf): void {
    const mount = this.actions.get(leaf);
    if (!mount) return;
    mount.paginateButtonEl.remove();
    mount.spreadButtonEl.remove();
    this.actions.delete(leaf);
  }

  private syncButtonState(leaf: WorkspaceLeaf): void {
    const mount = this.actions.get(leaf);
    if (!mount) return;

    const activeState = this.spreads.get(leaf);
    const isTwoCol = activeState?.mode === "two-col";
    const isSinglePaginated = !isTwoCol && this.plugin.settings.singleColumnPaginated;

    mount.spreadButtonEl.toggleClass("is-active", isTwoCol);
    mount.spreadButtonEl.setAttribute(
      "aria-label",
      isTwoCol ? "Exit two-page paginated view" : "Two-page paginated view (editable)"
    );
    mount.spreadButtonEl.setAttribute("aria-pressed", isTwoCol ? "true" : "false");

    mount.paginateButtonEl.toggleClass("is-active", isSinglePaginated);
    mount.paginateButtonEl.setAttribute("aria-pressed", isSinglePaginated ? "true" : "false");
    setIcon(mount.paginateButtonEl, isSinglePaginated || isTwoCol ? "files" : "scroll-text");

    if (isTwoCol) {
      mount.paginateButtonEl.setAttribute("aria-label", "Switch to single-column paginated view");
    } else if (isSinglePaginated) {
      mount.paginateButtonEl.setAttribute(
        "aria-label",
        "Paginated pages (switch to infinite height)"
      );
    } else {
      mount.paginateButtonEl.setAttribute(
        "aria-label",
        "Infinite height (switch to paginated pages)"
      );
    }
  }

  private openSpread(
    leaf: WorkspaceLeaf,
    view: MarkdownView,
    file: TFile,
    mode: PaginatedLayoutMode
  ): void {
    const viewContent = view.containerEl.querySelector<HTMLElement>(":scope > .view-content");
    if (!viewContent) return;

    this.closeSpread(leaf);

    view.containerEl.addClass("spr-spread-active");

    const overlayEl = viewContent.createDiv({
      cls: mode === "single" ? "spr-spread-overlay is-single-paginated" : "spr-spread-overlay"
    });
    overlayEl.setAttribute("tabindex", "-1");
    const rowsEl = overlayEl.createDiv({ cls: "spr-spread-rows" });

    const component = new Component();
    component.load();

    const state: LeafSpreadState = {
      leaf,
      mode,
      filePath: file.path,
      overlayEl,
      rowsEl,
      component,
      resizeObserver: new ResizeObserver(() => this.scheduleResizeRelayout(state)),
      resizeTimer: null,
      lastMarkdown: "",
      lastLayoutKey: "",
      renderNonce: 0,
      activeEditor: null
    };

    rowsEl.addEventListener("click", (e: MouseEvent) => {
      this.handleContentClick(state, e);
    });

    state.resizeObserver.observe(overlayEl);
    this.spreads.set(leaf, state);

    if (mode === "two-col") {
      overlayEl.focus({ preventScroll: true });
    }
    void this.renderSpreadContent(state, file, true, true);
  }

  private closeSpread(leaf: WorkspaceLeaf): void {
    const state = this.spreads.get(leaf);
    if (!state) return;

    if (state.activeEditor) {
      state.activeEditor.cancel();
      state.activeEditor = null;
    }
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
    if (state.activeEditor) return;
    if (state.resizeTimer !== null) {
      window.clearTimeout(state.resizeTimer);
    }
    state.resizeTimer = window.setTimeout(() => {
      state.resizeTimer = null;
      if (!state.overlayEl.isConnected || state.activeEditor) return;
      const file = state.leaf.view instanceof MarkdownView ? state.leaf.view.file : null;
      if (!file) return;
      void this.renderSpreadContent(state, file, false, false);
    }, RESIZE_DEBOUNCE_MS);
  }

  private makeLayoutKey(m: SheetMetrics, mode: PaginatedLayoutMode): string {
    const s = this.plugin.settings;
    // Bucket width/height slightly so tiny sub-pixel shifts don't re-paginate unnecessarily
    const wBucket = Math.round(m.bodyW / 4);
    const hBucket = Math.round(m.pageBodyBudget / 12);
    return `${mode}|${wBucket}|${hBucket}|${m.colsPerRow}|${m.sheetPadX}|${s.fontSize}|${s.lineHeight}|${s.smartHideInlineTitle}|${s.hidePropertiesInDocument}|${s.beautifyTreeBlocks}`;
  }

  private async renderSpreadContent(
    state: LeafSpreadState,
    file: TFile,
    resetScroll: boolean,
    forceReread: boolean
  ): Promise<void> {
    const metrics = computeSheetMetrics({
      containerWidth: state.overlayEl.clientWidth,
      containerHeight: state.overlayEl.clientHeight,
      mode: state.mode,
      paperWidth: this.plugin.settings.paperWidth,
      paperPaddingX: this.plugin.settings.paperPaddingX,
      spreadMaxWidth: this.plugin.settings.spreadMaxWidth
    });
    if (!metrics) return;

    const layoutKey = this.makeLayoutKey(metrics, state.mode);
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
    measureEl.setCssProps({ "--spr-measure-w": `${metrics.bodyW}px` });

    try {
      const cache = this.plugin.app.metadataCache.getFileCache(file);
      const hasH1 = Boolean(cache?.headings?.some((h) => h.level === 1));
      const showTitle = !this.plugin.settings.smartHideInlineTitle || !hasH1;

      if (showTitle) {
        const titleEl = measureEl.createDiv({ cls: "inline-title spr-editable-title" });
        titleEl.setAttribute("data-spr-title", "1");
        titleEl.setText(file.basename);
      }

      if (state.mode === "two-col") {
        // Render block-by-block with exact 0-based source line coordinates so any block is directly editable in-place
        const sourceBlocks = splitMarkdownBlocks(markdown).filter((b) => !b.isFrontmatter);
        if (sourceBlocks.length === 0) {
          const emptyEl = measureEl.createDiv({
            cls: "spr-empty-prompt",
            text: "点击此处开始输入正文…"
          });
          emptyEl.setAttribute("data-spr-append", "1");
        } else {
          for (const block of sourceBlocks) {
            const temp = createDiv();
            await MarkdownRenderer.render(
              this.plugin.app,
              block.raw,
              temp,
              file.path,
              state.component
            );
            if (nonce !== state.renderNonce || !state.overlayEl.isConnected) {
              measureEl.remove();
              return;
            }
            const renderedChildren = Array.from(temp.children).filter(
              (n): n is HTMLElement => n.instanceOf(HTMLElement)
            );
            for (const child of renderedChildren) {
              child.addClass("spr-editable-block");
              child.setAttribute("data-spr-src-start", String(block.startLine));
              child.setAttribute("data-spr-src-end", String(block.endLine));
              measureEl.appendChild(child);
            }
          }
        }
      } else {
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
      }

      prepareBlocksForPagination(measureEl, {
        beautifyTreeBlocks: this.plugin.settings.beautifyTreeBlocks,
        hidePropertiesInDocument: this.plugin.settings.hidePropertiesInDocument,
        filePath: file.path,
        tableColumnWidths: this.plugin.settings.tableColumnWidths
      });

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

      const pages = paginateMeasuredBlocks(measureEl, metrics.pageBodyBudget);
      measureEl.remove();

      if (nonce !== state.renderNonce || !state.overlayEl.isConnected) return;

      const fragment = buildRowsFragment(pages, metrics.colsPerRow);
      state.rowsEl.replaceChildren(fragment);
      enhanceTablesInContainer(state.rowsEl, this.plugin.app, {
        filePath: file.path,
        tableColumnWidths: this.plugin.settings.tableColumnWidths
      });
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

  private createInlineEditorHost(state: LeafSpreadState): SpreadInlineEditorHost {
    return {
      app: this.plugin.app,
      getFile: () => (state.leaf.view instanceof MarkdownView ? state.leaf.view.file : null),
      getLastMarkdown: () => state.lastMarkdown,
      getOverlayEl: () => state.overlayEl,
      getRowsEl: () => state.rowsEl,
      getActiveEditor: () => state.activeEditor,
      setActiveEditor: (editor) => {
        state.activeEditor = editor;
      },
      invalidateAndRerender: async (file) => {
        state.lastLayoutKey = "";
        await this.renderSpreadContent(state, file, false, true);
      }
    };
  }

  private handleKeydown(e: KeyboardEvent): void {
    if (e.key !== "Escape") return;
    const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view || !this.spreads.has(view.leaf)) return;

    const target = e.target;
    if (target && typeof (target as Node).instanceOf === "function") {
      const node = target as Node;
      if (
        node.instanceOf(HTMLInputElement) ||
        node.instanceOf(HTMLTextAreaElement) ||
        (node.instanceOf(HTMLElement) && node.isContentEditable)
      ) {
        return;
      }
    }

    // Exit two-column spread on Escape
    if (this.twoColLeaves.has(view.leaf)) {
      e.preventDefault();
      this.twoColLeaves.delete(view.leaf);
      this.syncAllLeaves();
    }
  }

  private handleContentClick(state: LeafSpreadState, e: MouseEvent): void {
    const target = e.target;
    if (!target || typeof (target as Node).instanceOf !== "function" || !(target as Node).instanceOf(HTMLElement)) {
      return;
    }
    const targetEl = target as HTMLElement;

    // 1. Ignore clicks inside an already-open inline editor
    if (targetEl.closest(".spr-inline-editor-wrap")) return;

    // 2. Internal wikilinks open normally
    const linkEl = targetEl.closest<HTMLAnchorElement>("a.internal-link");
    if (linkEl) {
      e.preventDefault();
      const href = linkEl.getAttribute("data-href") ?? linkEl.getAttribute("href");
      if (!href) return;
      void this.plugin.app.workspace.openLinkText(href, state.filePath, Keymap.isModEvent(e));
      return;
    }

    // 3. External links or toolbar/copy buttons behave normally
    if (targetEl.closest("a, button, .spr-tree-btn")) return;

    // 4. Do not interrupt user text selection for copying
    const sel = (targetEl.ownerDocument.defaultView ?? window).getSelection();
    if (sel && sel.toString().trim().length > 0) return;

    const editorHost = this.createInlineEditorHost(state);

    // 5. Clicking `.inline-title` renames the note in-place in BOTH single-column Reading View & Two-Column Mode
    const titleEl = targetEl.closest<HTMLElement>('[data-spr-title="1"]');
    if (titleEl) {
      e.preventDefault();
      openInlineTitleEditor(editorHost, titleEl);
      return;
    }

    // Only Two-Column Mode supports direct in-place body block editing inside the overlay
    // (Single-column editing runs natively inside CM6 via src/cmPaginator.ts)
    if (state.mode !== "two-col") return;

    // 6. Interactive task checkbox toggle directly inside Two-Column Mode
    if (targetEl.matches('input[type="checkbox"].task-list-item-checkbox')) {
      const checkbox = targetEl as HTMLInputElement;
      const blockEl = targetEl.closest<HTMLElement>("[data-spr-src-start][data-spr-src-end]");
      if (blockEl) {
        e.stopPropagation();
        void toggleTaskCheckboxInBlock(editorHost, blockEl, checkbox);
      }
      return;
    }

    // 7. Click on empty-note prompt -> append new block
    const emptyPrompt = targetEl.closest<HTMLElement>('[data-spr-append="1"]');
    if (emptyPrompt) {
      e.preventDefault();
      openInlineBlockEditor(editorHost, emptyPrompt, -1, -1, true);
      return;
    }

    // 8. Click any cell inside a table -> cell-level in-place editing (keeps table rendered)
    const cellEl = targetEl.closest<HTMLTableCellElement>("th, td");
    if (cellEl) {
      const tableBlock = cellEl.closest<HTMLElement>("[data-spr-src-start][data-spr-src-end]");
      const rowEl = cellEl.closest<HTMLTableRowElement>("tr[data-spr-table-row]");
      if (tableBlock && rowEl) {
        const startLine = parseInt(tableBlock.getAttribute("data-spr-src-start") ?? "", 10);
        const endLine = parseInt(tableBlock.getAttribute("data-spr-src-end") ?? "", 10);
        const tableRowIdx = parseInt(rowEl.getAttribute("data-spr-table-row") ?? "", 10);
        const colIdx = cellEl.cellIndex;
        if (
          Number.isFinite(startLine) &&
          Number.isFinite(endLine) &&
          Number.isFinite(tableRowIdx) &&
          colIdx >= 0
        ) {
          e.preventDefault();
          openInlineTableCellEditor(editorHost, cellEl, startLine, endLine, tableRowIdx, colIdx);
          return;
        }
      }
    }

    // 9. Click any rendered Markdown block -> open seamless in-place editor
    const editableBlock = targetEl.closest<HTMLElement>("[data-spr-src-start][data-spr-src-end]");
    if (editableBlock) {
      const startLine = parseInt(editableBlock.getAttribute("data-spr-src-start") ?? "", 10);
      const endLine = parseInt(editableBlock.getAttribute("data-spr-src-end") ?? "", 10);
      if (Number.isFinite(startLine) && Number.isFinite(endLine)) {
        e.preventDefault();
        openInlineBlockEditor(editorHost, editableBlock, startLine, endLine, false);
        return;
      }
    }

    // 10. Click empty white area on the last paper sheet -> replace empty prompt in place, or append new paragraph
    const sheetEl = targetEl.closest<HTMLElement>(".spr-spread-sheet");
    const allSheets = Array.from(state.rowsEl.querySelectorAll<HTMLElement>(".spr-spread-sheet"));
    if (sheetEl && allSheets.length > 0 && sheetEl === allSheets[allSheets.length - 1]) {
      const bodyEl = sheetEl.querySelector<HTMLElement>(":scope > .spr-spread-sheet-body");
      if (bodyEl) {
        e.preventDefault();
        const existingEmptyPrompt = bodyEl.querySelector<HTMLElement>('[data-spr-append="1"]');
        openInlineBlockEditor(editorHost, existingEmptyPrompt ?? bodyEl, -1, -1, true);
      }
    }
  }
}
