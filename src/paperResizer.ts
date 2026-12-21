import type SafariPaperReaderPlugin from "./main";
import { DEFAULT_SETTINGS } from "./settings";
import { SHEET_COL_GAP, computeTwoColSheetPadX } from "./sheetMetrics";

const SINGLE_MIN_WIDTH = 560;
const SINGLE_MAX_WIDTH = 1800;
const SPREAD_MIN_WIDTH = 800;
const SPREAD_MAX_WIDTH = 2200;
const EDGE_HIT_PX = 9;

type ResizeMode = "single" | "spread";

interface PaperEdgeHit {
  mode: ResizeMode;
  target: HTMLElement;
  overlayEl: HTMLElement | null;
  viewContent: HTMLElement;
  viewRect: DOMRect;
  rect: DOMRect;
  side: "left" | "right";
}

interface DragState {
  mode: ResizeMode;
  side: "left" | "right";
  startX: number;
  startWidth: number;
  target: HTMLElement;
  overlayEl: HTMLElement | null;
  viewContent: HTMLElement;
  pendingClientX: number;
  pendingClientY: number;
  rafId: number | null;
}

export class PaperEdgeResizer {
  private plugin: SafariPaperReaderPlugin;
  private indicator: HTMLDivElement;
  private badge: HTMLDivElement;
  private dragging: DragState | null = null;
  private hovered: PaperEdgeHit | null = null;
  private badgeTimer: number | null = null;
  private onWidthLiveChange: () => void;

  constructor(plugin: SafariPaperReaderPlugin, onWidthLiveChange: () => void) {
    this.plugin = plugin;
    this.onWidthLiveChange = onWidthLiveChange;

    this.indicator = document.body.createDiv({ cls: "spr-edge-indicator" });
    this.badge = document.body.createDiv({ cls: "spr-width-badge" });

    this.plugin.registerDomEvent(window, "pointermove", (e) => this.handlePointerMove(e), true);
    this.plugin.registerDomEvent(window, "pointerdown", (e) => this.handlePointerDown(e), true);
    this.plugin.registerDomEvent(window, "pointerup", () => {
      void this.handlePointerUp();
    }, true);
    this.plugin.registerDomEvent(window, "dblclick", (e) => {
      void this.handleDblClick(e);
    }, true);
    this.plugin.registerDomEvent(window, "scroll", () => this.handleScroll(), true);
  }

  destroy(): void {
    if (this.dragging?.rafId !== null && this.dragging?.rafId !== undefined) {
      window.cancelAnimationFrame(this.dragging.rafId);
    }
    this.dragging = null;
    if (this.badgeTimer !== null) {
      window.clearTimeout(this.badgeTimer);
      this.badgeTimer = null;
    }
    document.body.classList.remove("spr-paper-edge-hover", "spr-paper-resizing");
    this.indicator.remove();
    this.badge.remove();
  }

  private isActive(): boolean {
    return this.plugin.settings.enabled && this.plugin.settings.enableEdgeResize;
  }

  private getVisibleSheetRect(sheet: HTMLElement): DOMRect {
    const raw = sheet.getBoundingClientRect();
    if (!sheet.hasClass("cm-sizer") || !document.body.hasClass("spr-cm-paginated")) {
      return raw;
    }
    const gutter =
      parseFloat(window.getComputedStyle(sheet).getPropertyValue("--spr-cm-shadow-gutter")) || 0;
    if (gutter <= 0 || raw.width <= gutter * 2 + 120) {
      return raw;
    }
    return new DOMRect(raw.left + gutter, raw.top, raw.width - gutter * 2, raw.height);
  }

  private findEdgeHit(clientX: number, clientY: number): PaperEdgeHit | null {
    if (
      document.body.hasClass("table-resizing") ||
      document.body.hasClass("spr-table-col-resizing") ||
      document.body.hasClass("spr-col-resize-hover")
    ) {
      return null;
    }
    const el = document.elementFromPoint(clientX, clientY);
    if (!el || typeof el.instanceOf !== "function" || !el.instanceOf(HTMLElement)) return null;
    if (el.closest(".spr-toc-host, .modal-container, .menu, .table-column-resizer")) return null;

    const leafContent = el.closest<HTMLElement>('.workspace-leaf-content[data-type="markdown"]');
    if (!leafContent) return null;

    const viewContent = leafContent.querySelector<HTMLElement>(":scope > .view-content");
    if (!viewContent) return null;

    const viewRect = viewContent.getBoundingClientRect();
    if (clientY < viewRect.top || clientY > viewRect.bottom) return null;

    // Paginated reading mode (single-column or two-page spread): drag either outer edge of .spr-spread-rows
    if (leafContent.hasClass("spr-spread-active")) {
      const overlayEl = viewContent.querySelector<HTMLElement>(":scope > .spr-spread-overlay");
      const rowsEl = overlayEl?.querySelector<HTMLElement>(":scope > .spr-spread-rows");
      if (!overlayEl || !rowsEl) return null;

      const rect = rowsEl.getBoundingClientRect();
      if (rect.width < 240 || rect.height < 40) return null;
      if (
        clientY < Math.max(viewRect.top, rect.top) ||
        clientY > Math.min(viewRect.bottom, rect.bottom)
      ) {
        return null;
      }

      const resizeMode: ResizeMode = overlayEl.hasClass("is-single-paginated") ? "single" : "spread";

      if (Math.abs(clientX - rect.left) <= EDGE_HIT_PX) {
        return { mode: resizeMode, target: rowsEl, overlayEl, viewContent, viewRect, rect, side: "left" };
      }
      if (Math.abs(clientX - rect.right) <= EDGE_HIT_PX) {
        return { mode: resizeMode, target: rowsEl, overlayEl, viewContent, viewRect, rect, side: "right" };
      }
      return null;
    }

    // Single-page paper mode
    const candidates = [
      viewContent.querySelector<HTMLElement>(
        ":scope > .markdown-reading-view > .markdown-preview-view > .markdown-preview-sizer"
      ),
      viewContent.querySelector<HTMLElement>(
        ":scope > .markdown-source-view.mod-cm6 > .cm-editor > .cm-scroller > .cm-sizer"
      )
    ];

    for (const sheet of candidates) {
      if (!sheet) continue;
      const computed = window.getComputedStyle(sheet);
      if (computed.display === "none" || computed.visibility === "hidden") continue;
      const rect = this.getVisibleSheetRect(sheet);
      if (rect.width < 120 || rect.height < 40) continue;
      if (
        clientY < Math.max(viewRect.top, rect.top) ||
        clientY > Math.min(viewRect.bottom, rect.bottom)
      ) {
        continue;
      }

      if (Math.abs(clientX - rect.left) <= EDGE_HIT_PX) {
        return { mode: "single", target: sheet, overlayEl: null, viewContent, viewRect, rect, side: "left" };
      }
      if (Math.abs(clientX - rect.right) <= EDGE_HIT_PX) {
        return { mode: "single", target: sheet, overlayEl: null, viewContent, viewRect, rect, side: "right" };
      }
    }
    return null;
  }

  private formatBadgeText(mode: ResizeMode, totalWidth: number, isReset = false, isTwoCol = true): string {
    const suffix = isReset ? " · Reset" : "";
    if (mode === "spread" && isTwoCol) {
      const perSheet = Math.floor((totalWidth - SHEET_COL_GAP) / 2);
      return `${totalWidth} px (${perSheet} × 2)${suffix}`;
    }
    return `${totalWidth} px${suffix}`;
  }

  private positionIndicator(
    viewRect: DOMRect | null,
    rect: DOMRect | null,
    side: "left" | "right" | null,
    isDragging: boolean
  ): void {
    if (!viewRect || !rect || !side) {
      this.indicator.removeClass("is-visible", "is-dragging");
      return;
    }

    const top = Math.max(viewRect.top + 8, rect.top + 12);
    const bottom = Math.min(viewRect.bottom - 8, rect.bottom - 12);
    const height = Math.max(36, bottom - top);
    const x = side === "left" ? rect.left - 1.5 : rect.right - 1.5;

    this.indicator.setCssProps({
      "--spr-indicator-left": `${x}px`,
      "--spr-indicator-top": `${top}px`,
      "--spr-indicator-height": `${height}px`
    });
    this.indicator.addClass("is-visible");
    this.indicator.toggleClass("is-dragging", isDragging);
  }

  private showBadge(text: string, clientX: number, clientY: number, autoHideMs = 0): void {
    if (this.badgeTimer !== null) {
      window.clearTimeout(this.badgeTimer);
      this.badgeTimer = null;
    }
    this.badge.setText(text);
    this.badge.setCssProps({
      "--spr-badge-left": `${clientX}px`,
      "--spr-badge-top": `${Math.max(44, clientY - 30)}px`
    });
    this.badge.addClass("is-visible");
    if (autoHideMs > 0) {
      this.badgeTimer = window.setTimeout(() => {
        this.badge.removeClass("is-visible");
      }, autoHideMs);
    }
  }

  private hideBadge(): void {
    if (this.badgeTimer !== null) {
      window.clearTimeout(this.badgeTimer);
      this.badgeTimer = null;
    }
    this.badge.removeClass("is-visible");
  }

  private flushDragFrame(): void {
    const drag = this.dragging;
    if (!drag) return;
    drag.rafId = null;

    const { mode, side, startX, startWidth, target, overlayEl, viewContent, pendingClientX, pendingClientY } = drag;
    const viewRect = viewContent.getBoundingClientRect();
    const delta = side === "right" ? pendingClientX - startX : startX - pendingClientX;

    if (mode === "spread") {
      const maxAllowed = Math.min(SPREAD_MAX_WIDTH, Math.max(SPREAD_MIN_WIDTH, Math.floor(viewRect.width - 32)));
      const nextWidth = Math.round(Math.max(SPREAD_MIN_WIDTH, Math.min(maxAllowed, startWidth + 2 * delta)));

      this.plugin.settings.spreadMaxWidth = nextWidth;
      document.body.style.setProperty("--spr-spread-max-width", `${nextWidth}px`);

      // Keep inner horizontal sheet padding smoothly proportional during live drag (matches post-drop pagination)
      if (overlayEl) {
        const sheetW = Math.floor((nextWidth - SHEET_COL_GAP) / 2);
        const sheetPadX = computeTwoColSheetPadX(sheetW);
        overlayEl.style.setProperty("--spr-sheet-pad-x", `${sheetPadX}px`);
      }

      const rect = target.getBoundingClientRect();
      const isTwoCol = !target.querySelector(".spr-spread-row.is-single");
      this.positionIndicator(viewRect, rect, side, true);
      this.showBadge(this.formatBadgeText("spread", nextWidth, false, isTwoCol), pendingClientX, pendingClientY);
    } else {
      const gutter =
        target.hasClass("cm-sizer") && document.body.hasClass("spr-cm-paginated")
          ? parseFloat(window.getComputedStyle(target).getPropertyValue("--spr-cm-shadow-gutter")) || 0
          : 0;
      const sideAllowance = gutter > 0 ? gutter * 2 + 24 : 28;
      const maxAllowed = Math.min(
        SINGLE_MAX_WIDTH,
        Math.max(SINGLE_MIN_WIDTH, Math.floor(viewRect.width - sideAllowance))
      );
      const nextWidth = Math.round(
        Math.max(SINGLE_MIN_WIDTH, Math.min(maxAllowed, startWidth + 2 * delta))
      );

      this.plugin.settings.paperWidth = nextWidth;
      document.body.style.setProperty("--spr-paper-width", `${nextWidth}px`);
      this.onWidthLiveChange();

      const rect = this.getVisibleSheetRect(target);
      this.positionIndicator(viewRect, rect, side, true);
      this.showBadge(this.formatBadgeText("single", nextWidth), pendingClientX, pendingClientY);
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.isActive()) {
      if (this.hovered) {
        this.hovered = null;
        document.body.removeClass("spr-paper-edge-hover");
        this.positionIndicator(null, null, null, false);
      }
      return;
    }

    if (this.dragging) {
      e.preventDefault();
      this.dragging.pendingClientX = e.clientX;
      this.dragging.pendingClientY = e.clientY;
      // Coalesce high-frequency pointer events to 1 CSS-var update per display frame for butter-smooth 60/120fps drag
      if (this.dragging.rafId === null) {
        this.dragging.rafId = window.requestAnimationFrame(() => this.flushDragFrame());
      }
      return;
    }

    const hit = this.findEdgeHit(e.clientX, e.clientY);
    this.hovered = hit;
    if (hit) {
      document.body.addClass("spr-paper-edge-hover");
      this.positionIndicator(hit.viewRect, hit.rect, hit.side, false);
    } else {
      document.body.removeClass("spr-paper-edge-hover");
      this.positionIndicator(null, null, null, false);
    }
  }

  private handlePointerDown(e: PointerEvent): void {
    if (!this.isActive() || e.button !== 0) return;
    const hit = this.findEdgeHit(e.clientX, e.clientY);
    if (!hit) return;

    e.preventDefault();
    e.stopPropagation();

    this.dragging = {
      mode: hit.mode,
      side: hit.side,
      startX: e.clientX,
      startWidth: hit.rect.width,
      target: hit.target,
      overlayEl: hit.overlayEl,
      viewContent: hit.viewContent,
      pendingClientX: e.clientX,
      pendingClientY: e.clientY,
      rafId: null
    };

    document.body.addClass("spr-paper-resizing");
    this.positionIndicator(hit.viewRect, hit.rect, hit.side, true);
    const isTwoCol = hit.mode !== "spread" || !hit.target.querySelector(".spr-spread-row.is-single");
    this.showBadge(this.formatBadgeText(hit.mode, Math.round(hit.rect.width), false, isTwoCol), e.clientX, e.clientY);
  }

  private async handlePointerUp(): Promise<void> {
    if (!this.dragging) return;
    if (this.dragging.rafId !== null) {
      window.cancelAnimationFrame(this.dragging.rafId);
      this.flushDragFrame();
    }
    this.dragging = null;
    document.body.removeClass("spr-paper-resizing", "spr-paper-edge-hover");
    this.positionIndicator(null, null, null, false);
    this.hideBadge();
    await this.plugin.saveSettings();
  }

  private async handleDblClick(e: MouseEvent): Promise<void> {
    if (!this.isActive()) return;
    const hit = this.findEdgeHit(e.clientX, e.clientY);
    if (!hit) return;

    e.preventDefault();
    e.stopPropagation();

    if (hit.mode === "spread") {
      this.plugin.settings.spreadMaxWidth = DEFAULT_SETTINGS.spreadMaxWidth;
      await this.plugin.saveSettings();
      this.showBadge(
        this.formatBadgeText("spread", DEFAULT_SETTINGS.spreadMaxWidth, true),
        e.clientX,
        e.clientY,
        900
      );
    } else {
      this.plugin.settings.paperWidth = DEFAULT_SETTINGS.paperWidth;
      await this.plugin.saveSettings();
      this.onWidthLiveChange();
      this.showBadge(
        this.formatBadgeText("single", DEFAULT_SETTINGS.paperWidth, true),
        e.clientX,
        e.clientY,
        900
      );
    }
  }

  private handleScroll(): void {
    if (!this.dragging && this.hovered) {
      this.hovered = null;
      document.body.removeClass("spr-paper-edge-hover");
      this.positionIndicator(null, null, null, false);
    }
  }
}
