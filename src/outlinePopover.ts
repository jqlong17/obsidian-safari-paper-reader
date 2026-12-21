import { HeadingCache, MarkdownView, WorkspaceLeaf, setIcon } from "obsidian";
import type SafariPaperReaderPlugin from "./main";

interface LeafOutlineMount {
  leaf: WorkspaceLeaf;
  hostEl: HTMLDivElement;
  cardEl: HTMLDivElement;
  toggleEl: HTMLDivElement;
  listEl: HTMLDivElement;
  isOpen: boolean;
  lastActiveIdx: number;
  headings: HeadingCache[];
  resizeObserver: ResizeObserver;
}

interface ScrollableMode {
  getScroll?: () => number;
}

const MARGIN_POPOVER_MIN_SPACE = 264;
const POPOVER_WIDTH = 236;

export class OutlinePopoverManager {
  private plugin: SafariPaperReaderPlugin;
  private mounts = new Map<WorkspaceLeaf, LeafOutlineMount>();
  private scrollRaf: number | null = null;

  constructor(plugin: SafariPaperReaderPlugin) {
    this.plugin = plugin;

    // Only auto-dismiss on outside click / Escape when flipped over the paper in narrow screens
    this.plugin.registerDomEvent(document, "pointerdown", (e) => {
      const target = e.target;
      if (!target || typeof (target as Node).instanceOf !== "function" || !(target as Node).instanceOf(Node)) {
        return;
      }
      const targetNode = target as Node;
      for (const mount of this.mounts.values()) {
        if (mount.isOpen && mount.hostEl.hasClass("is-flip-left") && !mount.hostEl.contains(targetNode)) {
          this.setOpen(mount, false, false);
        }
      }
    });

    this.plugin.registerDomEvent(window, "keydown", (e) => {
      if (e.key === "Escape") {
        for (const mount of this.mounts.values()) {
          if (mount.isOpen && mount.hostEl.hasClass("is-flip-left")) {
            this.setOpen(mount, false, false);
          }
        }
      }
    });

    this.plugin.registerDomEvent(window, "resize", () => {
      this.repositionAll();
    });

    this.plugin.registerDomEvent(
      window,
      "scroll",
      () => this.scheduleScrollSync(),
      true
    );
  }

  destroy(): void {
    if (this.scrollRaf !== null) {
      window.cancelAnimationFrame(this.scrollRaf);
      this.scrollRaf = null;
    }
    for (const mount of this.mounts.values()) {
      mount.resizeObserver.disconnect();
      mount.hostEl.remove();
    }
    this.mounts.clear();
  }

  syncAllLeaves(): void {
    const activeLeaves = new Set<WorkspaceLeaf>();
    const shouldShow = this.plugin.settings.enabled && this.plugin.settings.showOutlineButton;

    this.plugin.app.workspace.iterateAllLeaves((leaf) => {
      if (leaf.view instanceof MarkdownView) {
        activeLeaves.add(leaf);
        if (shouldShow) {
          this.syncLeaf(leaf);
        } else {
          this.unmountLeaf(leaf);
        }
      }
    });

    for (const leaf of Array.from(this.mounts.keys())) {
      if (!activeLeaves.has(leaf)) {
        this.unmountLeaf(leaf);
      }
    }
  }

  repositionAll(): void {
    for (const mount of this.mounts.values()) {
      this.repositionMount(mount);
    }
  }

  toggleActiveLeafPopover(): void {
    const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view) return;
    const mount = this.mounts.get(view.leaf);
    if (!mount || mount.headings.length < 2) return;
    this.setOpen(mount, !mount.isOpen, true);
  }

  private scheduleScrollSync(): void {
    if (this.scrollRaf !== null) return;
    this.scrollRaf = window.requestAnimationFrame(() => {
      this.scrollRaf = null;
      for (const mount of this.mounts.values()) {
        if (mount.isOpen && mount.headings.length >= 2) {
          this.updateActiveItem(mount, true);
        }
      }
    });
  }

  private unmountLeaf(leaf: WorkspaceLeaf): void {
    const mount = this.mounts.get(leaf);
    if (!mount) return;
    mount.resizeObserver.disconnect();
    mount.hostEl.remove();
    this.mounts.delete(leaf);
  }

  private ensureMount(leaf: WorkspaceLeaf, viewContent: HTMLElement): LeafOutlineMount {
    const existing = this.mounts.get(leaf);
    if (existing && existing.hostEl.parentElement === viewContent) {
      return existing;
    }
    if (existing) {
      existing.resizeObserver.disconnect();
      existing.hostEl.remove();
    }

    const hostEl = viewContent.createDiv({ cls: "spr-toc-host" });
    const cardEl = hostEl.createDiv({ cls: "spr-toc-card" });

    // Single stationary toggle button: stays at the exact same pixel when expanding/collapsing
    const toggleEl = cardEl.createDiv({
      cls: "spr-toc-toggle",
      attr: {
        role: "button",
        tabindex: "0",
        "aria-label": "Toggle outline",
        "aria-expanded": "false"
      }
    });
    setIcon(toggleEl, "list");

    const listEl = cardEl.createDiv({ cls: "spr-toc-list" });

    const resizeObserver = new ResizeObserver(() => {
      const m = this.mounts.get(leaf);
      if (m) this.repositionMount(m);
    });
    resizeObserver.observe(viewContent);

    const mount: LeafOutlineMount = {
      leaf,
      hostEl,
      cardEl,
      toggleEl,
      listEl,
      isOpen: false,
      lastActiveIdx: -1,
      headings: [],
      resizeObserver
    };

    const toggleAction = (e: Event): void => {
      e.preventDefault();
      e.stopPropagation();
      this.setOpen(mount, !mount.isOpen, true);
    };

    toggleEl.addEventListener("click", toggleAction);
    toggleEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") toggleAction(e);
    });

    this.mounts.set(leaf, mount);
    return mount;
  }

  private syncLeaf(leaf: WorkspaceLeaf): void {
    if (!(leaf.view instanceof MarkdownView)) return;
    const viewContent = leaf.view.containerEl.querySelector<HTMLElement>(":scope > .view-content");
    if (!viewContent) return;

    const file = leaf.view.file;
    const cache = file ? this.plugin.app.metadataCache.getFileCache(file) : null;
    const headings = cache?.headings ?? [];

    const mount = this.ensureMount(leaf, viewContent);
    mount.headings = headings;

    if (headings.length < 2) {
      mount.hostEl.addClass("is-empty");
      this.setOpen(mount, false, false);
      return;
    }

    mount.hostEl.removeClass("is-empty");
    this.repositionMount(mount);
    this.renderHeadings(mount);

    // Stay persistently open in wide right margin whenever outlineOpen is true
    const shouldBeOpen = this.plugin.settings.outlineOpen && mount.hostEl.hasClass("is-in-margin");
    this.setOpen(mount, shouldBeOpen, false);
  }

  private renderHeadings(mount: LeafOutlineMount): void {
    mount.listEl.empty();
    mount.lastActiveIdx = -1;

    const minLevel = Math.min(...mount.headings.map((h) => h.level));
    const activeIdx = this.computeActiveIndex(mount);
    mount.lastActiveIdx = activeIdx;

    mount.headings.forEach((heading, idx) => {
      const depth = Math.max(0, Math.min(4, heading.level - minLevel));
      const itemEl = mount.listEl.createDiv({
        cls: `spr-toc-item spr-toc-depth-${depth}`,
        attr: {
          role: "button",
          tabindex: "0",
          "data-idx": String(idx)
        }
      });
      if (idx === activeIdx) {
        itemEl.addClass("is-active");
      }

      const labelEl = itemEl.createSpan({ cls: "spr-toc-label" });
      labelEl.setText(this.cleanHeadingText(heading.heading));

      const activate = (e: Event): void => {
        e.preventDefault();
        e.stopPropagation();
        this.jumpToHeading(mount.leaf, heading);
        this.setActiveIndexVisual(mount, idx, false);
        if (mount.hostEl.hasClass("is-flip-left")) {
          this.setOpen(mount, false, false);
        }
      };

      itemEl.addEventListener("click", activate);
      itemEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") activate(e);
      });
    });
  }

  private cleanHeadingText(raw: string): string {
    return raw
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
      .replace(/\[\[([^\]]+)\]\]/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .trim();
  }

  private computeActiveIndex(mount: LeafOutlineMount): number {
    if (!(mount.leaf.view instanceof MarkdownView)) return 0;
    const view = mount.leaf.view;
    const viewContent = view.containerEl.querySelector<HTMLElement>(":scope > .view-content");

    // 1. If scrolled to the very bottom, highlight the final heading
    const scroller = this.getActiveScroller(viewContent);
    if (scroller && scroller.scrollHeight > scroller.clientHeight + 20) {
      const remaining = scroller.scrollHeight - (scroller.scrollTop + scroller.clientHeight);
      if (remaining <= 16) {
        return mount.headings.length - 1;
      }
      if (scroller.scrollTop <= 8) {
        return 0;
      }
    }

    // 2. Reading view: measure actual rendered headings in viewport for pixel-accurate scroll spy
    if (view.getMode() === "preview" && viewContent) {
      const previewRoot = viewContent.querySelector<HTMLElement>(
        ":scope > .markdown-reading-view > .markdown-preview-view > .markdown-preview-sizer"
      );
      if (previewRoot) {
        const threshold = viewContent.getBoundingClientRect().top + 110;
        const domHeadings = Array.from(
          previewRoot.querySelectorAll<HTMLElement>(":scope > div > h1, :scope > div > h2, :scope > div > h3, :scope > div > h4, :scope > div > h5, :scope > div > h6")
        );
        if (domHeadings.length > 0) {
          let domIdx = -1;
          for (let i = 0; i < domHeadings.length; i++) {
            if (domHeadings[i].getBoundingClientRect().top <= threshold) {
              domIdx = i;
            } else {
              break;
            }
          }
          if (domIdx >= 0 && domIdx < mount.headings.length) {
            return domIdx;
          }
        }
      }
    }

    // 3. Live Preview & virtualized fallback: use viewport scroll line from currentMode.getScroll()
    const currentMode = view.currentMode as unknown as ScrollableMode | undefined;
    const scrollLine = currentMode?.getScroll?.();
    if (typeof scrollLine === "number" && Number.isFinite(scrollLine)) {
      const thresholdLine = scrollLine + 3;
      let activeIdx = 0;
      for (let i = 0; i < mount.headings.length; i++) {
        if (mount.headings[i].position.start.line <= thresholdLine) {
          activeIdx = i;
        } else {
          break;
        }
      }
      return activeIdx;
    }

    const cursorLine = view.editor?.getCursor?.()?.line ?? 0;
    let activeIdx = 0;
    for (let i = 0; i < mount.headings.length; i++) {
      if (mount.headings[i].position.start.line <= cursorLine) {
        activeIdx = i;
      }
    }
    return activeIdx;
  }

  private getActiveScroller(viewContent: HTMLElement | null): HTMLElement | null {
    if (!viewContent) return null;
    const candidates = [
      viewContent.querySelector<HTMLElement>(":scope > .markdown-reading-view > .markdown-preview-view"),
      viewContent.querySelector<HTMLElement>(":scope > .markdown-source-view.mod-cm6 > .cm-editor > .cm-scroller")
    ];
    for (const el of candidates) {
      if (!el) continue;
      const st = window.getComputedStyle(el);
      if (st.display !== "none" && st.visibility !== "hidden" && el.clientHeight > 0) {
        return el;
      }
    }
    return null;
  }

  private updateActiveItem(mount: LeafOutlineMount, scrollList: boolean): void {
    const idx = this.computeActiveIndex(mount);
    if (idx === mount.lastActiveIdx) return;
    this.setActiveIndexVisual(mount, idx, scrollList);
  }

  private setActiveIndexVisual(mount: LeafOutlineMount, activeIdx: number, scrollList: boolean): void {
    mount.lastActiveIdx = activeIdx;
    const items = mount.listEl.querySelectorAll<HTMLElement>(".spr-toc-item");
    items.forEach((el, i) => {
      const active = i === activeIdx;
      el.toggleClass("is-active", active);
      if (active && scrollList) {
        el.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    });
  }

  private setOpen(mount: LeafOutlineMount, open: boolean, persist: boolean): void {
    mount.isOpen = open;
    mount.hostEl.toggleClass("is-open", open);
    mount.toggleEl.setAttribute("aria-expanded", open ? "true" : "false");
    mount.toggleEl.setAttribute("aria-label", open ? "Collapse outline" : "Expand outline");
    setIcon(mount.toggleEl, open ? "panel-right-close" : "list");

    if (persist && mount.hostEl.hasClass("is-in-margin")) {
      this.plugin.settings.outlineOpen = open;
      void this.plugin.saveSettings();
    }

    if (open) {
      this.updateActiveItem(mount, false);
      this.repositionMount(mount);
    }
  }

  private jumpToHeading(leaf: WorkspaceLeaf, heading: HeadingCache): void {
    if (!(leaf.view instanceof MarkdownView)) return;
    const line = heading.position.start.line;
    const mode = leaf.view.getMode();

    if (mode === "preview") {
      leaf.view.previewMode.applyScroll(line);
    } else {
      const editor = leaf.view.editor;
      editor.setCursor({ line, ch: 0 });
      editor.scrollIntoView(
        { from: { line, ch: 0 }, to: { line, ch: 0 } },
        true
      );
    }
  }

  private repositionMount(mount: LeafOutlineMount): void {
    const viewContent = mount.hostEl.parentElement;
    if (!viewContent) return;

    const viewRect = viewContent.getBoundingClientRect();
    if (viewRect.width < 120) return;

    const candidates = [
      viewContent.querySelector<HTMLElement>(
        ":scope > .markdown-reading-view > .markdown-preview-view > .markdown-preview-sizer"
      ),
      viewContent.querySelector<HTMLElement>(
        ":scope > .markdown-source-view.mod-cm6 > .cm-editor > .cm-scroller > .cm-sizer"
      )
    ];

    let activeSheet: HTMLElement | null = null;
    for (const c of candidates) {
      if (!c) continue;
      const st = window.getComputedStyle(c);
      if (st.display !== "none" && st.visibility !== "hidden" && c.getBoundingClientRect().width > 100) {
        activeSheet = c;
        break;
      }
    }
    if (!activeSheet) return;

    const sheetRect = activeSheet.getBoundingClientRect();
    const rightGutter = viewRect.right - sheetRect.right;

    if (rightGutter >= MARGIN_POPOVER_MIN_SPACE) {
      const leftPos = Math.round(sheetRect.right - viewRect.left + 16);
      const maxWidth = Math.min(POPOVER_WIDTH, Math.max(196, Math.floor(rightGutter - 32)));
      mount.hostEl.addClass("is-in-margin");
      mount.hostEl.removeClass("is-flip-left");
      mount.hostEl.setCssProps({
        "--spr-toc-top": "20px",
        "--spr-toc-left": `${leftPos}px`,
        "--spr-toc-right": "auto",
        "--spr-toc-open-width": `${maxWidth}px`
      });
      return;
    }

    mount.hostEl.removeClass("is-in-margin");
    mount.hostEl.addClass("is-flip-left");
    const rightOffset = rightGutter >= 50 ? Math.max(16, Math.round(rightGutter - 44)) : Math.max(18, Math.round(rightGutter + 14));
    const topOffset = rightGutter >= 50 ? 20 : 28;
    mount.hostEl.setCssProps({
      "--spr-toc-top": `${topOffset}px`,
      "--spr-toc-left": "auto",
      "--spr-toc-right": `${rightOffset}px`,
      "--spr-toc-open-width": `${POPOVER_WIDTH}px`
    });
  }
}
