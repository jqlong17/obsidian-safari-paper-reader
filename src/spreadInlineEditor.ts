import { App, Notice, TFile } from "obsidian";
import {
  buildRenamedNotePath,
  isUntitledBasename,
  readMarkdownTableCell,
  replaceMarkdownLineRange,
  updateMarkdownTableCell
} from "./markdownBlocks";

export interface ActiveInlineEditor {
  wrapEl: HTMLDivElement;
  originalEl: HTMLElement | null;
  startLine: number;
  endLine: number;
  isAppend: boolean;
  commit: () => Promise<void>;
  cancel: () => void;
}

export interface SpreadInlineEditorHost {
  app: App;
  getFile: () => TFile | null;
  getLastMarkdown: () => string;
  getOverlayEl: () => HTMLDivElement;
  getRowsEl: () => HTMLDivElement;
  getActiveEditor: () => ActiveInlineEditor | null;
  setActiveEditor: (editor: ActiveInlineEditor | null) => void;
  invalidateAndRerender: (file: TFile) => Promise<void>;
}

/**
 * Opens an in-place note title editor on `.inline-title` so users can rename notes
 * (including newly created "未命名" / "Untitled" notes) directly inside paginated overlays.
 */
export function openInlineTitleEditor(
  host: SpreadInlineEditorHost,
  titleEl: HTMLElement
): void {
  const file = host.getFile();
  if (!file) return;

  const currentEditor = host.getActiveEditor();
  if (currentEditor) {
    void currentEditor.commit();
    return;
  }

  const initialBase = file.basename;
  const wrapEl = createDiv({ cls: "spr-inline-editor-wrap spr-title-editor-wrap" });
  const input = wrapEl.createEl("input", {
    type: "text",
    cls: "spr-inline-title-editor"
  });
  input.value = initialBase;
  input.setAttribute("placeholder", "输入笔记标题…");
  input.setAttribute("spellcheck", "false");

  let finished = false;

  const restoreDom = () => {
    wrapEl.remove();
    titleEl.removeClass("spr-is-hidden-by-editor");
  };

  const cancel = () => {
    if (finished) return;
    finished = true;
    host.setActiveEditor(null);
    restoreDom();
  };

  const commit = async () => {
    if (finished) return;
    finished = true;
    host.setActiveEditor(null);
    const nextRaw = input.value;
    restoreDom();

    const nextPath = buildRenamedNotePath(file.path, nextRaw);
    if (!nextPath) return;

    try {
      await host.app.fileManager.renameFile(file, nextPath);
      if (host.getOverlayEl().isConnected) {
        await host.invalidateAndRerender(file);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      new Notice(`重命名失败：${msg}`);
    }
  };

  host.setActiveEditor({
    wrapEl,
    originalEl: titleEl,
    startLine: -1,
    endLine: -1,
    isAppend: false,
    commit,
    cancel
  });

  if (titleEl.parentNode) {
    titleEl.parentNode.insertBefore(wrapEl, titleEl);
    titleEl.addClass("spr-is-hidden-by-editor");
  }

  input.addEventListener("keydown", (e) => {
    if (e.isComposing || e.key === "Process") return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      void commit();
    }
  });

  input.addEventListener("blur", () => {
    const win = wrapEl.ownerDocument.defaultView ?? window;
    win.setTimeout(() => {
      if (!finished && !wrapEl.contains(wrapEl.ownerDocument.activeElement)) {
        void commit();
      }
    }, 40);
  });

  input.focus();
  if (isUntitledBasename(initialBase)) {
    input.select();
  } else {
    const len = input.value.length;
    input.setSelectionRange(len, len);
  }
}

/**
 * Toggles a single GFM task checkbox inside a rendered block directly against the source file.
 */
export async function toggleTaskCheckboxInBlock(
  host: SpreadInlineEditorHost,
  blockEl: HTMLElement,
  checkbox: HTMLInputElement
): Promise<void> {
  const file = host.getFile();
  if (!file) return;

  const startLine = parseInt(blockEl.getAttribute("data-spr-src-start") ?? "", 10);
  const endLine = parseInt(blockEl.getAttribute("data-spr-src-end") ?? "", 10);
  if (!Number.isFinite(startLine) || !Number.isFinite(endLine)) return;

  const allCheckboxes = Array.from(
    blockEl.querySelectorAll<HTMLInputElement>('input[type="checkbox"].task-list-item-checkbox')
  );
  const targetIdx = allCheckboxes.indexOf(checkbox);
  if (targetIdx < 0) return;

  await host.app.vault.process(file, (content) => {
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const lines = content.replace(/\r\n?/g, "\n").split("\n");
    let seen = 0;
    for (let ln = Math.max(0, startLine); ln <= Math.min(lines.length - 1, endLine); ln++) {
      const m = /^([ \t]*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/.exec(lines[ln]);
      if (!m) continue;
      if (seen === targetIdx) {
        const nextMark = m[2].toLowerCase() === "x" ? " " : "x";
        lines[ln] = `${m[1]}${nextMark}${m[3]}${lines[ln].slice(m[0].length)}`;
        break;
      }
      seen++;
    }
    return lines.join(eol);
  });
}

/**
 * Opens an in-place cell-level editor inside a rendered table cell (keeps the rest of the
 * table cleanly rendered and supports `Tab` / `Shift+Tab` / `Enter` / `Esc` navigation).
 */
export function openInlineTableCellEditor(
  host: SpreadInlineEditorHost,
  cellEl: HTMLTableCellElement,
  startLine: number,
  endLine: number,
  tableRowIdx: number,
  colIdx: number
): void {
  const file = host.getFile();
  if (!file) return;

  const currentEditor = host.getActiveEditor();
  if (currentEditor) {
    void currentEditor.commit();
    return;
  }

  const initialRaw = readMarkdownTableCell(
    host.getLastMarkdown(),
    startLine,
    endLine,
    tableRowIdx,
    colIdx
  );
  if (initialRaw === null) return;

  // Preserve rendered children cleanly so Esc restores them without re-rendering
  const savedNodes = Array.from(cellEl.childNodes);
  const wrapEl = createDiv({ cls: "spr-inline-editor-wrap spr-cell-editor-wrap" });
  const textarea = wrapEl.createEl("textarea", { cls: "spr-cell-editor" });
  const initialDisplayValue = initialRaw.replace(/<br\s*\/?>/gi, "\n");
  textarea.value = initialDisplayValue;
  textarea.setAttribute("spellcheck", "false");

  const autoResize = () => {
    textarea.setCssProps({ "--spr-editor-h": "auto" });
    textarea.setCssProps({ "--spr-editor-h": `${Math.max(22, textarea.scrollHeight)}px` });
  };

  let finished = false;

  const restoreCell = () => {
    cellEl.removeClass("spr-cell-editing");
    cellEl.replaceChildren(...savedNodes);
  };

  const cancel = () => {
    if (finished) return;
    finished = true;
    host.setActiveEditor(null);
    restoreCell();
  };

  const commit = async (moveDir: -1 | 0 | 1 = 0) => {
    if (finished) return;
    finished = true;
    host.setActiveEditor(null);
    const nextValue = textarea.value;
    restoreCell();

    const overlayEl = host.getOverlayEl();
    if (nextValue !== initialDisplayValue) {
      await host.app.vault.process(file, (content) =>
        updateMarkdownTableCell(content, startLine, endLine, tableRowIdx, colIdx, nextValue)
      );
      if (overlayEl.isConnected) {
        await host.invalidateAndRerender(file);
      }
    }

    if (moveDir !== 0 && overlayEl.isConnected) {
      // Jump smoothly to next / previous cell in the same table (even across page splits)
      const matchingRows = Array.from(
        host.getRowsEl().querySelectorAll<HTMLTableRowElement>(
          `[data-spr-src-start="${startLine}"][data-spr-src-end="${endLine}"] tr[data-spr-table-row]`
        )
      );
      const orderedCells: Array<{
        el: HTMLTableCellElement;
        rowIdx: number;
        colIdx: number;
      }> = [];
      const seenKeys = new Set<string>();
      for (const r of matchingRows) {
        const rIdx = parseInt(r.getAttribute("data-spr-table-row") ?? "", 10);
        if (!Number.isFinite(rIdx)) continue;
        for (const c of Array.from(r.cells)) {
          const key = `${rIdx}:${c.cellIndex}`;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          orderedCells.push({ el: c, rowIdx: rIdx, colIdx: c.cellIndex });
        }
      }
      orderedCells.sort((a, b) => (a.rowIdx !== b.rowIdx ? a.rowIdx - b.rowIdx : a.colIdx - b.colIdx));
      const curPos = orderedCells.findIndex(
        (item) => item.rowIdx === tableRowIdx && item.colIdx === colIdx
      );
      const nextItem = curPos >= 0 ? orderedCells[curPos + moveDir] : undefined;
      if (nextItem) {
        openInlineTableCellEditor(
          host,
          nextItem.el,
          startLine,
          endLine,
          nextItem.rowIdx,
          nextItem.colIdx
        );
      }
    }
  };

  host.setActiveEditor({
    wrapEl,
    originalEl: null,
    startLine,
    endLine,
    isAppend: false,
    commit: () => commit(0),
    cancel
  });

  cellEl.addClass("spr-cell-editing");
  cellEl.replaceChildren(wrapEl);

  textarea.addEventListener("input", autoResize);
  textarea.addEventListener("keydown", (e) => {
    if (e.isComposing || e.key === "Process") return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    } else if (e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      void commit(e.shiftKey ? -1 : 1);
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      void commit(0);
    }
  });

  textarea.addEventListener("blur", () => {
    const win = wrapEl.ownerDocument.defaultView ?? window;
    win.setTimeout(() => {
      if (!finished && !wrapEl.contains(wrapEl.ownerDocument.activeElement)) {
        void commit(0);
      }
    }, 40);
  });

  autoResize();
  textarea.focus();
  const len = textarea.value.length;
  textarea.setSelectionRange(len, len);
}

/**
 * Opens a quiet, borderless in-place block editor for any rendered Markdown block
 * (or appends a new block when `isAppend` is true).
 */
export function openInlineBlockEditor(
  host: SpreadInlineEditorHost,
  targetEl: HTMLElement,
  startLine: number,
  endLine: number,
  isAppend: boolean
): void {
  const file = host.getFile();
  if (!file) return;

  const currentEditor = host.getActiveEditor();
  if (currentEditor) {
    void currentEditor.commit();
    return;
  }

  const lines = host.getLastMarkdown().replace(/\r\n?/g, "\n").split("\n");
  const initialRaw = isAppend
    ? ""
    : lines.slice(Math.max(0, startLine), Math.min(lines.length, endLine + 1)).join("\n");

  const wrapEl = createDiv({ cls: "spr-inline-editor-wrap" });
  const trimmedStart = initialRaw.trimStart();
  const isCodeOrTable =
    !isAppend &&
    (trimmedStart.startsWith("```") ||
      trimmedStart.startsWith("~~~") ||
      (/\|/.test(initialRaw) && /\n[ \t]*\|?[:\-\s|]+\|?[:\-\s|]*\n?/.test(initialRaw)));

  const headingMatch = !isAppend ? /^(#{1,4})\s+/.exec(trimmedStart) : null;
  const editorClasses = ["spr-inline-editor"];
  if (isCodeOrTable) {
    editorClasses.push("is-mono");
  } else if (headingMatch) {
    editorClasses.push(`is-h${headingMatch[1].length}`);
  }

  const textarea = wrapEl.createEl("textarea", {
    cls: editorClasses.join(" ")
  });
  textarea.value = initialRaw;
  textarea.setAttribute("placeholder", isAppend ? "继续输入 Markdown…" : "");
  textarea.setAttribute("spellcheck", "false");

  const autoResize = () => {
    textarea.setCssProps({ "--spr-editor-h": "auto" });
    textarea.setCssProps({ "--spr-editor-h": `${Math.max(32, textarea.scrollHeight)}px` });
  };

  let finished = false;
  const originalEl = isAppend && targetEl.hasClass("spr-spread-sheet-body") ? null : targetEl;

  const restoreDom = () => {
    wrapEl.remove();
    if (originalEl) {
      originalEl.removeClass("spr-is-hidden-by-editor");
    }
  };

  const cancel = () => {
    if (finished) return;
    finished = true;
    host.setActiveEditor(null);
    restoreDom();
  };

  const commit = async () => {
    if (finished) return;
    finished = true;
    host.setActiveEditor(null);
    const nextValue = textarea.value;
    restoreDom();

    if (isAppend) {
      const trimmed = nextValue.trim();
      if (!trimmed) return;
      await host.app.vault.process(file, (content) => {
        const eol = content.includes("\r\n") ? "\r\n" : "\n";
        if (content.trim().length === 0) return nextValue;
        const sep = content.endsWith("\n\n") ? "" : content.endsWith("\n") ? eol : `${eol}${eol}`;
        return `${content}${sep}${nextValue}`;
      });
    } else {
      if (nextValue === initialRaw) return;
      await host.app.vault.process(file, (content) =>
        replaceMarkdownLineRange(content, startLine, endLine, nextValue)
      );
    }

    if (host.getOverlayEl().isConnected) {
      await host.invalidateAndRerender(file);
    }
  };

  host.setActiveEditor({
    wrapEl,
    originalEl,
    startLine,
    endLine,
    isAppend,
    commit,
    cancel
  });

  if (originalEl && originalEl.parentNode) {
    originalEl.parentNode.insertBefore(wrapEl, originalEl);
    originalEl.addClass("spr-is-hidden-by-editor");
  } else {
    targetEl.appendChild(wrapEl);
  }

  textarea.addEventListener("input", autoResize);

  textarea.addEventListener("keydown", (e) => {
    if (e.isComposing || e.key === "Process") return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      e.stopPropagation();
      void commit();
    }
  });

  textarea.addEventListener("blur", () => {
    const win = wrapEl.ownerDocument.defaultView ?? window;
    win.setTimeout(() => {
      if (!finished && !wrapEl.contains(wrapEl.ownerDocument.activeElement)) {
        void commit();
      }
    }, 40);
  });

  autoResize();
  textarea.focus();
  const len = textarea.value.length;
  textarea.setSelectionRange(len, len);
}
