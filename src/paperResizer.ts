import type SafariPaperReaderPlugin from "./main";
import { DEFAULT_SETTINGS } from "./settings";

const MIN_WIDTH = 560;
const MAX_WIDTH = 1800;
const EDGE_HIT_PX = 9;

interface PaperEdgeHit {
  sheet: HTMLElement;
  viewContent: HTMLElement;
  viewRect: DOMRect;
  rect: DOMRect;
  side: "left" | "right";
}

interface DragState {
  side: "left" | "right";
  startX: number;
  startWidth: number;
  sheet: HTMLElement;
  viewContent: HTMLElement;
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

  private findEdgeHit(clientX: number, clientY: number): PaperEdgeHit | null {
    const el = document.elementFromPoint(clientX, clientY);
    if (!(el instanceof HTMLElement)) return null;
    if (el.closest(".spr-toc-host, .modal-container, .menu")) return null;

    const leafContent = el.closest<HTMLElement>('.workspace-leaf-content[data-type="markdown"]');
    if (!leafContent) return null;

    const viewContent = leafContent.querySelector<HTMLElement>(":scope > .view-content");
    if (!viewContent) return null;

    const viewRect = viewContent.getBoundingClientRect();
    if (clientY < viewRect.top || clientY > viewRect.bottom) return null;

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
      const rect = sheet.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 40) continue;
      if (
        clientY < Math.max(viewRect.top, rect.top) ||
        clientY > Math.min(viewRect.bottom, rect.bottom)
      ) {
        continue;
      }

      if (Math.abs(clientX - rect.left) <= EDGE_HIT_PX) {
        return { sheet, viewContent, viewRect, rect, side: "left" };
      }
      if (Math.abs(clientX - rect.right) <= EDGE_HIT_PX) {
        return { sheet, viewContent, viewRect, rect, side: "right" };
      }
    }
    return null;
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
      left: `${x}px`,
      top: `${top}px`,
      height: `${height}px`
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
      left: `${clientX}px`,
      top: `${Math.max(44, clientY - 30)}px`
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
      const { side, startX, startWidth, sheet, viewContent } = this.dragging;
      const viewRect = viewContent.getBoundingClientRect();
      const maxAllowed = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.floor(viewRect.width - 28)));
      const delta = side === "right" ? e.clientX - startX : startX - e.clientX;
      const nextWidth = Math.round(Math.max(MIN_WIDTH, Math.min(maxAllowed, startWidth + 2 * delta)));

      this.plugin.settings.paperWidth = nextWidth;
      this.plugin.applyCssVariables();
      this.onWidthLiveChange();

      const rect = sheet.getBoundingClientRect();
      this.positionIndicator(viewRect, rect, side, true);
      this.showBadge(`${nextWidth} px`, e.clientX, e.clientY);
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
      side: hit.side,
      startX: e.clientX,
      startWidth: hit.rect.width,
      sheet: hit.sheet,
      viewContent: hit.viewContent
    };

    document.body.addClass("spr-paper-resizing");
    this.positionIndicator(hit.viewRect, hit.rect, hit.side, true);
    this.showBadge(`${Math.round(hit.rect.width)} px`, e.clientX, e.clientY);
  }

  private async handlePointerUp(): Promise<void> {
    if (!this.dragging) return;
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

    this.plugin.settings.paperWidth = DEFAULT_SETTINGS.paperWidth;
    await this.plugin.saveSettings();
    this.onWidthLiveChange();
    this.showBadge(`${DEFAULT_SETTINGS.paperWidth} px · Reset`, e.clientX, e.clientY, 900);
  }

  private handleScroll(): void {
    if (!this.dragging && this.hovered) {
      this.hovered = null;
      document.body.removeClass("spr-paper-edge-hover");
      this.positionIndicator(null, null, null, false);
    }
  }
}
