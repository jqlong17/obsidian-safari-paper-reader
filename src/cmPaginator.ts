import { App, MarkdownView, editorLivePreviewField } from "obsidian";
import {
  EditorState,
  Extension,
  RangeSetBuilder,
  StateEffect,
  StateField
} from "@codemirror/state";
import {
  Decoration,
  DecorationSet,
  EditorView,
  ViewPlugin,
  ViewUpdate,
  WidgetType
} from "@codemirror/view";
import type SafariPaperReaderPlugin from "./main";
import { computeDeterministicCmPagination } from "./cmPaginationMath";
import { computeSheetMetrics } from "./sheetMetrics";

interface CmPageBreakSpec {
  pos: number;
  pageNum: number;
  totalPages: number;
  fillPx: number;
}

interface CmPaginationPlan {
  enabled: boolean;
  totalPages: number;
  sheetMinH: number;
  sheetPadY: number;
  footerBottom: number;
  rowGap: number;
  trailingFillPx: number;
  breaks: CmPageBreakSpec[];
}

const EMPTY_PLAN: CmPaginationPlan = {
  enabled: false,
  totalPages: 1,
  sheetMinH: 740,
  sheetPadY: 44,
  footerBottom: 15,
  rowGap: 22,
  trailingFillPx: 0,
  breaks: []
};

export const setCmPaginationEffect = StateEffect.define<CmPaginationPlan>();
export const refreshCmPaginationEffect = StateEffect.define<null>();

class CmPageBreakWidget extends WidgetType {
  private readonly pageNum: number;
  private readonly totalPages: number;
  private readonly fillPx: number;
  private readonly sheetPadY: number;
  private readonly rowGap: number;

  constructor(
    pageNum: number,
    totalPages: number,
    fillPx: number,
    sheetPadY: number,
    rowGap: number
  ) {
    super();
    this.pageNum = pageNum;
    this.totalPages = totalPages;
    this.fillPx = fillPx;
    this.sheetPadY = sheetPadY;
    this.rowGap = rowGap;
  }

  get estimatedHeight(): number {
    return this.sheetPadY * 2 + this.rowGap + this.fillPx;
  }

  eq(other: CmPageBreakWidget): boolean {
    return (
      other.pageNum === this.pageNum &&
      other.totalPages === this.totalPages &&
      other.sheetPadY === this.sheetPadY &&
      other.rowGap === this.rowGap &&
      Math.abs(other.fillPx - this.fillPx) <= 4
    );
  }

  toDOM(): HTMLElement {
    const wrap = createDiv({ cls: "spr-cm-page-break" });
    wrap.setAttribute("aria-hidden", "true");

    const bottomCap = wrap.createDiv({ cls: "spr-cm-page-bottom-cap" });
    if (this.fillPx > 0) {
      bottomCap.setCssProps({ "--spr-cm-fill-h": `${this.fillPx}px` });
    }
    bottomCap.createDiv({
      cls: "spr-cm-page-number",
      text: `${this.pageNum} / ${this.totalPages}`
    });

    wrap.createDiv({ cls: "spr-cm-page-gap" });
    wrap.createDiv({ cls: "spr-cm-page-top-cap" });

    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class CmPageFooterWidget extends WidgetType {
  private readonly totalPages: number;
  private readonly fillPx: number;
  private readonly sheetPadY: number;

  constructor(totalPages: number, fillPx: number, sheetPadY: number) {
    super();
    this.totalPages = totalPages;
    this.fillPx = fillPx;
    this.sheetPadY = sheetPadY;
  }

  get estimatedHeight(): number {
    return this.sheetPadY + this.fillPx + 18;
  }

  eq(other: CmPageFooterWidget): boolean {
    return (
      other.totalPages === this.totalPages &&
      other.sheetPadY === this.sheetPadY &&
      Math.abs(other.fillPx - this.fillPx) <= 8
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const footer = createDiv({ cls: "spr-cm-page-footer" });
    const sheet = footer.createDiv({ cls: "spr-cm-page-footer-sheet" });
    if (this.fillPx > 0) {
      sheet.setCssProps({ "--spr-cm-fill-h": `${this.fillPx}px` });
    }

    sheet.createDiv({
      cls: "spr-cm-page-number",
      text: `${this.totalPages} / ${this.totalPages}`
    });

    footer.createDiv({ cls: "spr-cm-page-footer-desk" });

    // Clicking anywhere on the empty white area of the last page focuses the editor at document end
    sheet.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const endPos = view.state.doc.length;
      view.dispatch({
        selection: { anchor: endPos },
        scrollIntoView: false
      });
      view.focus();
    });

    return footer;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function buildDecorationsFromPlan(plan: CmPaginationPlan, state: EditorState): DecorationSet {
  if (!plan.enabled) return Decoration.none;

  const builder = new RangeSetBuilder<Decoration>();
  const docLen = state.doc.length;

  for (const br of plan.breaks) {
    if (br.pos <= 0 || br.pos > docLen) continue;
    builder.add(
      br.pos,
      br.pos,
      Decoration.widget({
        widget: new CmPageBreakWidget(
          br.pageNum,
          plan.totalPages,
          br.fillPx,
          plan.sheetPadY,
          plan.rowGap
        ),
        block: true,
        side: -1
      })
    );
  }

  builder.add(
    docLen,
    docLen,
    Decoration.widget({
      widget: new CmPageFooterWidget(plan.totalPages, plan.trailingFillPx, plan.sheetPadY),
      block: true,
      side: 1
    })
  );

  return builder.finish();
}

function plansEqual(a: CmPaginationPlan, b: CmPaginationPlan): boolean {
  if (a.enabled !== b.enabled) return false;
  if (!a.enabled) return true;
  if (a.totalPages !== b.totalPages) return false;
  if (Math.abs(a.sheetMinH - b.sheetMinH) > 4) return false;
  if (Math.abs(a.trailingFillPx - b.trailingFillPx) > 10) return false;
  if (a.breaks.length !== b.breaks.length) return false;
  for (let i = 0; i < a.breaks.length; i++) {
    const ba = a.breaks[i];
    const bb = b.breaks[i];
    if (ba.pos !== bb.pos || ba.pageNum !== bb.pageNum) return false;
    if (Math.abs(ba.fillPx - bb.fillPx) > 8) return false;
  }
  return true;
}

function computePageMetrics(view: EditorView, plugin: SafariPaperReaderPlugin) {
  const scroller = view.scrollDOM;
  return computeSheetMetrics({
    containerWidth: scroller.clientWidth,
    containerHeight: scroller.clientHeight,
    mode: "single",
    paperWidth: plugin.settings.paperWidth,
    paperPaddingX: plugin.settings.paperPaddingX,
    spreadMaxWidth: plugin.settings.spreadMaxWidth
  });
}

function measureHeaderHeight(view: EditorView): number {
  const sizer = view.dom.querySelector<HTMLElement>(".cm-sizer");
  if (!sizer) return 0;

  let headerH = 0;
  const titleEl = sizer.querySelector<HTMLElement>(":scope > .inline-title");
  if (titleEl && titleEl.offsetHeight > 0) {
    const cs = window.getComputedStyle(titleEl);
    headerH +=
      titleEl.getBoundingClientRect().height +
      (parseFloat(cs.marginTop) || 0) +
      (parseFloat(cs.marginBottom) || 0);
  }

  const metaEl = sizer.querySelector<HTMLElement>(":scope > .metadata-container");
  if (metaEl && metaEl.offsetHeight > 0) {
    const cs = window.getComputedStyle(metaEl);
    headerH +=
      metaEl.getBoundingClientRect().height +
      (parseFloat(cs.marginTop) || 0) +
      (parseFloat(cs.marginBottom) || 0);
  }

  return Math.round(headerH);
}

function isRootMarkdownEditor(view: EditorView): boolean {
  const parent = view.dom.parentElement;
  if (!parent || !parent.matches(".markdown-source-view.mod-cm6")) {
    return false;
  }
  if (view.dom.closest(".cm-table-widget, .table-cell-wrapper, .cm-embed-block")) {
    return false;
  }
  return Boolean(parent.closest('.workspace-leaf-content[data-type="markdown"] > .view-content'));
}

function computePlanForView(
  view: EditorView,
  plugin: SafariPaperReaderPlugin
): CmPaginationPlan {
  if (!plugin.settings.enabled || !plugin.settings.singleColumnPaginated) {
    return EMPTY_PLAN;
  }

  // Only paginate root markdown note editors (strictly skip nested table-cell & embedded CM6 editors)
  if (!isRootMarkdownEditor(view)) {
    return EMPTY_PLAN;
  }

  const metrics = computePageMetrics(view, plugin);
  if (!metrics) return EMPTY_PLAN;

  const doc = view.state.doc;
  const totalLines = doc.lines;
  const headerH = measureHeaderHeight(view);
  const { sheetMinH, sheetPadY, footerBottom, rowGap, pageBodyBudget, bodyW } = metrics;

  const contentRectW = Math.round(view.contentDOM.getBoundingClientRect().width);
  const contentWidth = contentRectW >= 200 ? contentRectW : bodyW;
  const isLivePreview = Boolean(view.state.field(editorLivePreviewField, false));

  const lines: Array<{ from: number; text: string }> = new Array(totalLines);
  for (let i = 0; i < totalLines; i++) {
    const line = doc.line(i + 1);
    lines[i] = { from: line.from, text: line.text };
  }

  // Pure deterministic pagination from full document text + container width + typography.
  // Never reads CM6's virtualized line heights, so scrolling NEVER triggers re-pagination or jumps.
  const { breaks: rawBreaks, totalPages, trailingFillPx } = computeDeterministicCmPagination({
    lines,
    contentWidth,
    fontSize: plugin.settings.fontSize,
    lineHeight: plugin.settings.lineHeight,
    headerH,
    pageBodyBudget,
    isLivePreview
  });

  const breaks: CmPageBreakSpec[] = rawBreaks.map((b, idx) => ({
    pos: b.pos,
    pageNum: idx + 1,
    totalPages,
    fillPx: b.fillPx
  }));

  return {
    enabled: true,
    totalPages,
    sheetMinH,
    sheetPadY,
    footerBottom,
    rowGap,
    trailingFillPx,
    breaks
  };
}

export function createCmPaginatorExtension(plugin: SafariPaperReaderPlugin): Extension {
  const planField = StateField.define<{ plan: CmPaginationPlan; decorations: DecorationSet }>({
    create() {
      return { plan: EMPTY_PLAN, decorations: Decoration.none };
    },
    update(value, tr) {
      for (const effect of tr.effects) {
        if (effect.is(setCmPaginationEffect)) {
          const nextPlan = effect.value;
          return {
            plan: nextPlan,
            decorations: buildDecorationsFromPlan(nextPlan, tr.state)
          };
        }
      }

      if (!value.plan.enabled) {
        return value;
      }

      if (tr.docChanged) {
        return {
          plan: value.plan,
          decorations: value.decorations.map(tr.changes)
        };
      }

      return value;
    },
    provide: (field) => EditorView.decorations.from(field, (v) => v.decorations)
  });

  const controllerPlugin = ViewPlugin.fromClass(
    class {
      private timer: number | null = null;
      private lastPlan: CmPaginationPlan = EMPTY_PLAN;
      private lastScrollerW = 0;
      private lastScrollerH = 0;
      private lastLivePreview: boolean | null = null;

      constructor(private view: EditorView) {
        if (isRootMarkdownEditor(view)) {
          this.scheduleRecompute(40);
        }
      }

      update(update: ViewUpdate): void {
        if (!isRootMarkdownEditor(this.view)) return;

        const force = update.transactions.some((tr) =>
          tr.effects.some((e) => e.is(refreshCmPaginationEffect))
        );
        if (force) {
          this.scheduleRecompute(0);
          return;
        }

        if (!plugin.settings.enabled || !plugin.settings.singleColumnPaginated) {
          if (this.lastPlan.enabled) {
            this.scheduleRecompute(0);
          }
          return;
        }

        // Never recompute on scrolling (update.viewportChanged is intentionally ignored!)
        // Only recompute on: (1) real document edits, (2) Live Preview <-> Source Mode switch,
        // or (3) genuine container width/height resize (window resize / sidebar toggle).
        const isLivePreview = Boolean(update.state.field(editorLivePreviewField, false));
        const modeChanged =
          this.lastLivePreview !== null && this.lastLivePreview !== isLivePreview;
        this.lastLivePreview = isLivePreview;

        if (modeChanged) {
          this.scheduleRecompute(40);
          return;
        }

        if (update.docChanged) {
          this.scheduleRecompute(320);
          return;
        }

        if (update.geometryChanged) {
          const scrollerW = Math.floor(this.view.scrollDOM.clientWidth);
          const scrollerH = Math.floor(this.view.scrollDOM.clientHeight);
          const resized =
            Math.abs(scrollerW - this.lastScrollerW) >= 4 ||
            Math.abs(scrollerH - this.lastScrollerH) >= 12;
          if (resized && scrollerW > 0 && scrollerH > 0) {
            this.scheduleRecompute(120);
          }
        }
      }

      destroy(): void {
        if (this.timer !== null) {
          window.clearTimeout(this.timer);
          this.timer = null;
        }
        const sizer = this.view.dom.querySelector<HTMLElement>(".cm-sizer");
        if (sizer) {
          sizer.setCssProps({
            "--spr-cm-page-min-h": "",
            "--spr-cm-page-pad-y": "",
            "--spr-cm-page-footer-bottom": "",
            "--spr-cm-page-gap": "",
            "--spr-cm-bleed-l": "",
            "--spr-cm-bleed-r": ""
          });
        }
      }

      private scheduleRecompute(delayMs: number): void {
        if (this.timer !== null) {
          window.clearTimeout(this.timer);
        }
        this.timer = window.setTimeout(() => {
          this.timer = null;
          this.recompute();
        }, delayMs);
      }

      private recompute(): void {
        // Never dispatch structural widgets mid-IME composition (preserves Chinese/Japanese typing smoothly)
        if (this.view.composing) {
          this.scheduleRecompute(140);
          return;
        }

        this.lastScrollerW = Math.floor(this.view.scrollDOM.clientWidth);
        this.lastScrollerH = Math.floor(this.view.scrollDOM.clientHeight);
        this.lastLivePreview = Boolean(this.view.state.field(editorLivePreviewField, false));

        const nextPlan = computePlanForView(this.view, plugin);

        const sizer = this.view.dom.querySelector<HTMLElement>(".cm-sizer");
        if (sizer) {
          if (nextPlan.enabled) {
            const sizerRect = sizer.getBoundingClientRect();
            const contentRect = this.view.contentDOM.getBoundingClientRect();
            const bleedL = Math.max(0, Math.round(contentRect.left - sizerRect.left));
            const bleedR = Math.max(0, Math.round(sizerRect.right - contentRect.right));
            sizer.setCssProps({
              "--spr-cm-page-min-h": `${nextPlan.sheetMinH}px`,
              "--spr-cm-page-pad-y": `${nextPlan.sheetPadY}px`,
              "--spr-cm-page-footer-bottom": `${nextPlan.footerBottom}px`,
              "--spr-cm-page-gap": `${nextPlan.rowGap}px`,
              "--spr-cm-bleed-l": `${bleedL}px`,
              "--spr-cm-bleed-r": `${bleedR}px`
            });
          } else {
            sizer.setCssProps({
              "--spr-cm-page-min-h": "",
              "--spr-cm-page-pad-y": "",
              "--spr-cm-page-footer-bottom": "",
              "--spr-cm-page-gap": "",
              "--spr-cm-bleed-l": "",
              "--spr-cm-bleed-r": ""
            });
          }
        }

        if (plansEqual(this.lastPlan, nextPlan)) return;

        // Preserve cursor visual Y position across edit-triggered re-pagination (zero screen jump)
        const shouldAnchor = this.lastPlan.enabled && nextPlan.enabled;
        const anchorPos = this.view.state.selection.main.head;
        const beforeTop = shouldAnchor ? (this.view.coordsAtPos(anchorPos)?.top ?? null) : null;

        this.lastPlan = nextPlan;
        this.view.dispatch({
          effects: setCmPaginationEffect.of(nextPlan)
        });

        if (beforeTop !== null) {
          const win = this.view.dom.ownerDocument.defaultView ?? window;
          win.requestAnimationFrame(() => {
            if (!this.view.dom.isConnected) return;
            const safePos = Math.min(anchorPos, this.view.state.doc.length);
            const afterTop = this.view.coordsAtPos(safePos)?.top ?? null;
            if (afterTop !== null) {
              const delta = afterTop - beforeTop;
              if (Math.abs(delta) > 2 && Math.abs(delta) < 1200) {
                this.view.scrollDOM.scrollTop += delta;
              }
            }
          });
        }
      }
    }
  );

  return [planField, controllerPlugin];
}

export function refreshAllCmPaginators(app: App): void {
  app.workspace.iterateAllLeaves((leaf) => {
    if (!(leaf.view instanceof MarkdownView)) return;
    const cm = (leaf.view.editor as unknown as { cm?: EditorView } | null)?.cm;
    if (cm && typeof cm.dispatch === "function") {
      cm.dispatch({ effects: refreshCmPaginationEffect.of(null) });
    }
  });
}
