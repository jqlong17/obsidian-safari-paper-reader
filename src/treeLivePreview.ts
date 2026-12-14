import { App, MarkdownView, editorLivePreviewField } from "obsidian";
import {
  EditorState,
  Extension,
  RangeSetBuilder,
  StateEffect,
  StateField,
  Text
} from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import type SafariPaperReaderPlugin from "./main";
import { renderTreeCardElement } from "./treeBlockRenderer";
import { TreeParseResult, isTreeCandidateLanguage, parseTreeBlock } from "./treeParser";

interface ParsedFenceBlock {
  from: number;
  to: number;
  raw: string;
  parsed: TreeParseResult;
}

interface TreePreviewFieldValue {
  blocks: ParsedFenceBlock[];
  decorations: DecorationSet;
  active: boolean;
}

export const refreshTreePreviewEffect = StateEffect.define<null>();

const FENCE_OPEN_RE = /^([ \t]{0,3})(`{3,}|~{3,})([^\r\n]*)$/;

class TreeBlockWidget extends WidgetType {
  private readonly parsed: TreeParseResult;
  private readonly raw: string;
  private readonly from: number;
  private readonly to: number;

  constructor(parsed: TreeParseResult, raw: string, from: number, to: number) {
    super();
    this.parsed = parsed;
    this.raw = raw;
    this.from = from;
    this.to = to;
  }

  get estimatedHeight(): number {
    const lineCount = Math.max(2, this.raw.split("\n").length);
    return Math.min(900, Math.round(lineCount * 24 + 44));
  }

  eq(other: TreeBlockWidget): boolean {
    return (
      other.raw === this.raw &&
      other.parsed.kind === this.parsed.kind &&
      other.from === this.from &&
      other.to === this.to
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const hostEl = createDiv({ cls: "spr-tree-host spr-tree-cm-widget" });

    const enterEditMode = () => {
      const targetPos = Math.min(view.state.doc.length, Math.min(this.to, this.from + 4));
      view.dispatch({
        selection: { anchor: targetPos },
        scrollIntoView: false
      });
      view.focus();
    };

    const cardEl = renderTreeCardElement(this.parsed, this.raw, {
      rawButtonLabel: "Edit",
      onRawClick: enterEditMode
    });

    if (cardEl) {
      const headerEl = cardEl.querySelector<HTMLElement>(".spr-tree-header");
      if (headerEl) {
        headerEl.addEventListener("dblclick", (e) => {
          e.preventDefault();
          e.stopPropagation();
          enterEditMode();
        });
      }
      hostEl.appendChild(cardEl);
    }

    return hostEl;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

export function createTreeLivePreviewExtension(plugin: SafariPaperReaderPlugin): Extension {
  const isEnabled = (state: EditorState): boolean => {
    if (!plugin.settings.enabled || !plugin.settings.beautifyTreeBlocks) return false;
    return Boolean(state.field(editorLivePreviewField, false));
  };

  return StateField.define<TreePreviewFieldValue>({
    create(state) {
      const active = isEnabled(state);
      if (!active) {
        return { blocks: [], decorations: Decoration.none, active: false };
      }
      const blocks = scanDocTreeFences(state.doc);
      return {
        blocks,
        decorations: buildDecorations(blocks, state),
        active: true
      };
    },

    update(value, tr) {
      const active = isEnabled(tr.state);
      if (!active) {
        return value.active
          ? { blocks: [], decorations: Decoration.none, active: false }
          : value;
      }

      const forceRefresh = tr.effects.some((e) => e.is(refreshTreePreviewEffect));
      const needsRescan = tr.docChanged || !value.active || forceRefresh;

      if (!needsRescan && !tr.selection) {
        return value;
      }

      const blocks = needsRescan ? scanDocTreeFences(tr.state.doc) : value.blocks;
      return {
        blocks,
        decorations: buildDecorations(blocks, tr.state),
        active: true
      };
    },

    provide: (field) => EditorView.decorations.from(field, (v) => v.decorations)
  });
}

export function refreshAllLivePreviewTreeWidgets(app: App): void {
  app.workspace.iterateAllLeaves((leaf) => {
    if (!(leaf.view instanceof MarkdownView)) return;
    const cm = (leaf.view.editor as unknown as { cm?: EditorView } | null)?.cm;
    if (cm && typeof cm.dispatch === "function") {
      cm.dispatch({ effects: refreshTreePreviewEffect.of(null) });
    }
  });
}

function scanDocTreeFences(doc: Text): ParsedFenceBlock[] {
  const blocks: ParsedFenceBlock[] = [];
  const totalLines = doc.lines;
  let lineNo = 1;

  while (lineNo <= totalLines) {
    const line = doc.line(lineNo);
    const openMatch = FENCE_OPEN_RE.exec(line.text);
    if (!openMatch) {
      lineNo++;
      continue;
    }

    const fenceToken = openMatch[2];
    const fenceChar = fenceToken[0];
    const fenceLen = fenceToken.length;
    const info = openMatch[3].trim();
    const lang = info.split(/\s+/)[0] ?? "";

    // Find matching closing fence
    let closeLineNo = -1;
    for (let j = lineNo + 1; j <= totalLines; j++) {
      const candidate = doc.line(j).text;
      const trimmed = candidate.trim();
      if (
        trimmed.length >= fenceLen &&
        trimmed.startsWith(fenceChar.repeat(fenceLen)) &&
        trimmed.split("").every((c) => c === fenceChar)
      ) {
        closeLineNo = j;
        break;
      }
    }

    if (closeLineNo === -1) {
      // Unclosed fence — stop scanning rest of doc
      break;
    }

    if (isTreeCandidateLanguage(lang) && closeLineNo > lineNo + 1) {
      const bodyStart = doc.line(lineNo + 1).from;
      const bodyEnd = doc.line(closeLineNo - 1).to;
      const raw = doc.sliceString(bodyStart, bodyEnd);
      const parsed = parseTreeBlock(raw);

      if (parsed.kind !== "none") {
        blocks.push({
          from: line.from,
          to: doc.line(closeLineNo).to,
          raw,
          parsed
        });
      }
    }

    lineNo = closeLineNo + 1;
  }

  return blocks;
}

function buildDecorations(blocks: ParsedFenceBlock[], state: EditorState): DecorationSet {
  if (blocks.length === 0) return Decoration.none;

  const builder = new RangeSetBuilder<Decoration>();
  const ranges = state.selection.ranges;

  for (const block of blocks) {
    let cursorInside = false;
    for (const range of ranges) {
      if (range.to >= block.from && range.from <= block.to) {
        cursorInside = true;
        break;
      }
    }
    if (cursorInside) continue;

    builder.add(
      block.from,
      block.to,
      Decoration.replace({
        widget: new TreeBlockWidget(block.parsed, block.raw, block.from, block.to),
        block: true
      })
    );
  }

  return builder.finish();
}
