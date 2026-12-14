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
import {
  LineSampleInput,
  computeCmBreaksFromSamples,
  deduplicateLineBlockSamples
} from "./cmPaginationMath";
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

const HEADING_RE = /^#{1,6}\s+/;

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

function isOwnPaginationWidget(widget: unknown): boolean {
  return widget instanceof CmPageBreakWidget || widget instanceof CmPageFooterWidget;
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

function computePlanForView(
  view: EditorView,
  plugin: SafariPaperReaderPlugin
): CmPaginationPlan {
  if (!plugin.settings.enabled || !plugin.settings.singleColumnPaginated) {
    return EMPTY_PLAN;
  }

  // Only paginate full markdown notes (skip embedded canvas/popover mini editors)
  if (!view.dom.closest('.workspace-leaf-content[data-type="markdown"] > .view-content > .markdown-source-view.mod-cm6')) {
    return EMPTY_PLAN;
  }

  const metrics = computePageMetrics(view, plugin);
  if (!metrics) return EMPTY_PLAN;

  const doc = view.state.doc;
  const totalLines = doc.lines;
  const headerH = measureHeaderHeight(view);
  const { sheetMinH, sheetPadY, footerBottom, rowGap, pageBodyBudget } = metrics;

  const isLivePreview = Boolean(view.state.field(editorLivePreviewField, false));
  let frontmatterEndLine = 0;
  if (isLivePreview && totalLines >= 2 && doc.line(1).text.trim() === "---") {
    for (let ln = 2; ln <= Math.min(totalLines, 80); ln++) {
      if (doc.line(ln).text.trim() === "---") {
        frontmatterEndLine = ln;
        break;
      }
    }
  }

  const rawInputs: LineSampleInput[] = new Array(totalLines);
  for (let i = 0; i < totalLines; i++) {
    const line = doc.line(i + 1);
    const skipped = frontmatterEndLine > 0 && i + 1 <= frontmatterEndLine;
    rawInputs[i] = {
      lineFrom: line.from,
      block: skipped ? null : view.lineBlockAt(line.from),
      isHeading: HEADING_RE.test(line.text),
      skipped
    };
  }

  // Strip our own CmPageBreakWidget / CmPageFooterWidget heights from composite BlockInfos
  // and deduplicate multi-line replaced widgets (tables, tree cards) so pagination is 100% idempotent.
  const samples = deduplicateLineBlockSamples(rawInputs, isOwnPaginationWidget);
  const { breaks: rawBreaks, totalPages, trailingFillPx } = computeCmBreaksFromSamples(
    samples,
    headerH,
    pageBodyBudget
  );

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

      constructor(private view: EditorView) {
        this.scheduleRecompute(40);
      }

      update(update: ViewUpdate): void {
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

        // Never immediately re-schedule from our own pagination effect dispatch
        const isOwnDispatch = update.transactions.some((tr) =>
          tr.effects.some((e) => e.is(setCmPaginationEffect))
        );
        if (isOwnDispatch && !update.docChanged) {
          return;
        }

        if (update.docChanged || update.viewportChanged || update.geometryChanged) {
          this.scheduleRecompute(update.docChanged ? 110 : 70);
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
        this.lastPlan = nextPlan;

        this.view.dispatch({
          effects: setCmPaginationEffect.of(nextPlan)
        });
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
