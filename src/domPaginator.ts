import { applySmartTableSizingInContainer } from "./tableEnhancer";
import { applySavedTableWidthsInContainer } from "./tableColumnResizer";
import type { TableColumnWidthsMap } from "./tableWidthStore";
import { enhanceTreeBlocksInContainer } from "./treeBlockRenderer";

export interface PrepareBlocksOptions {
  beautifyTreeBlocks: boolean;
  hidePropertiesInDocument: boolean;
  filePath?: string | null;
  tableColumnWidths?: TableColumnWidthsMap;
}

export function copySourceAttrs(from: HTMLElement, to: HTMLElement): void {
  const start = from.getAttribute("data-spr-src-start");
  const end = from.getAttribute("data-spr-src-end");
  if (start !== null && end !== null) {
    to.setAttribute("data-spr-src-start", start);
    to.setAttribute("data-spr-src-end", end);
    to.addClass("spr-editable-block");
  }
}

/**
 * Normalizes rendered Markdown blocks before measuring pagination heights:
 * - Beautifies tree code blocks when enabled
 * - Strips hidden frontmatter/property cards so they don't occupy phantom space
 * - Wraps tables in `.spr-table-shell > .spr-spread-table-wrap` and stamps exact
 *   original `data-spr-table-row` indices before long tables are split across pages
 * - Applies smart content-aware column min-widths
 */
export function prepareBlocksForPagination(
  container: HTMLElement,
  options: PrepareBlocksOptions
): void {
  if (options.beautifyTreeBlocks) {
    enhanceTreeBlocksInContainer(container);
  }

  if (options.hidePropertiesInDocument) {
    const metas = Array.from(container.querySelectorAll(".metadata-container, .frontmatter-container"));
    for (const meta of metas) {
      meta.remove();
    }
  }

  const tables = Array.from(container.querySelectorAll<HTMLTableElement>("table"));
  for (const table of tables) {
    if (table.closest(".spr-spread-table-shell")) continue;

    const existingScroller = table.parentElement?.matches(".spr-spread-table-wrap, .table-wrapper")
      ? table.parentElement
      : null;

    const shell = createDiv({ cls: "spr-table-shell spr-spread-table-shell" });
    const srcHost = existingScroller ?? table;
    copySourceAttrs(srcHost, shell);

    // Stamp exact original row indices BEFORE pagination splits long tables across sheets
    if (table.tHead) {
      const headRows = Array.from(table.tHead.rows);
      if (headRows[0]) {
        headRows[0].setAttribute("data-spr-table-row", "0");
      }
    }
    const tbody = table.tBodies[0];
    if (tbody) {
      Array.from(tbody.rows).forEach((row, idx) => {
        row.setAttribute("data-spr-table-row", String(idx + 1));
      });
    }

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

  if (options.tableColumnWidths) {
    applySavedTableWidthsInContainer(container, options.filePath ?? null, options.tableColumnWidths);
  }
  applySmartTableSizingInContainer(container);
}

/**
 * Splits a staged DOM container's top-level children into discrete pages respecting
 * orphan-heading protection, list item boundaries, and table row boundaries (with repeated `<thead>`).
 */
export function paginateMeasuredBlocks(measureEl: HTMLElement, pageBudget: number): HTMLElement[][] {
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
    const box = measureBlock(el);

    // Skip zero-height invisible elements (e.g., empty frontmatter wrappers)
    if (box.height <= 0.5 && el.textContent?.trim() === "" && !el.querySelector("img, svg, canvas, hr, table, iframe")) {
      continue;
    }

    const effectiveGap = currentPage.length === 0 ? 0 : Math.max(prevMarginBottom, box.marginTop);
    const projectedY = currentY + effectiveGap + box.height;

    // 1. Orphan heading protection: keep heading together with at least the start of the following block
    if (isHeadingBlock(el) && queue.length > 0 && currentPage.length > 0) {
      const nextBox = measureBlock(queue[0]);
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
      const splitResult = trySplitList(el, remainingBudget, currentPage.length === 0);
      if (splitResult) {
        const headBox = measureBlock(splitResult.head);
        appendToCurrentPage(splitResult.head, headBox.height, headBox.marginTop, headBox.marginBottom);
        flushPage();
        queue.unshift(splitResult.tail);
        continue;
      }
    }

    // 4. Tall table: keep small tables intact when near page bottom; split tall tables with repeated <thead>
    const tableEl = extractWrappedTable(el);
    if (tableEl) {
      const fitsWholeOnFreshPage = box.height <= pageBudget;
      const shouldPushWholeToNextPage =
        fitsWholeOnFreshPage && currentPage.length > 0 && currentY >= pageBudget * 0.42;

      if (!shouldPushWholeToNextPage) {
        const remainingBudget = pageBudget - currentY - effectiveGap;
        const splitResult = trySplitTable(el, tableEl, remainingBudget, currentPage.length === 0);
        if (splitResult) {
          const headBox = measureBlock(splitResult.head);
          appendToCurrentPage(splitResult.head, headBox.height, headBox.marginTop, headBox.marginBottom);
          flushPage();
          queue.unshift(splitResult.tail);
          continue;
        }
      }
    }

    // 5. Doesn't fit on non-empty page -> move to a fresh page and re-evaluate
    if (currentPage.length > 0) {
      flushPage();
      queue.unshift(el);
      continue;
    }

    // 6. Single indivisible block taller than an entire page -> place intact on this page
    appendToCurrentPage(el, box.height, box.marginTop, box.marginBottom);
    flushPage();
  }

  flushPage();
  return pages.length > 0 ? pages : [[]];
}

/**
 * Builds the final `.spr-spread-row` / `.spr-spread-sheet` DOM fragment for the paginated blocks.
 */
export function buildRowsFragment(pages: HTMLElement[][], colsPerRow: number): DocumentFragment {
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

function trySplitList(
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

  if (splitIdx === 0) {
    if (!isEmptyPage) return null;
    splitIdx = 1;
  }
  if (splitIdx >= items.length) return null;

  const tailTag = listEl.tagName === "OL" ? "ol" : "ul";
  const tail = createEl(tailTag, { cls: listEl.className });
  copySourceAttrs(listEl, tail);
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

function trySplitTable(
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
  copySourceAttrs(wrapperEl, tailShell);
  const tailScroller = tailShell.createDiv({ cls: "spr-spread-table-wrap" });
  const tailTable = tailScroller.createEl("table", { cls: tableEl.className });

  for (const attr of ["data-spr-col-widths", "data-spr-table-key", "data-spr-table-path"]) {
    const val = tableEl.getAttribute(attr);
    if (val !== null) {
      tailTable.setAttribute(attr, val);
    }
  }
  const tableW = tableEl.style.getPropertyValue("--spr-table-w");
  if (tableW) {
    tailTable.setCssProps({ "--spr-table-w": tableW });
  }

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

function extractWrappedTable(el: HTMLElement): HTMLTableElement | null {
  if (el.tagName === "TABLE") return el as HTMLTableElement;
  if (el.matches(".spr-spread-table-shell, .spr-table-shell")) {
    return el.querySelector<HTMLTableElement>(
      ":scope > .spr-spread-table-wrap > table, :scope > .table-wrapper > table, :scope > table"
    );
  }
  if (el.matches(".spr-spread-table-wrap, .table-wrapper")) {
    return el.querySelector<HTMLTableElement>(":scope > table");
  }
  return null;
}

function isHeadingBlock(el: HTMLElement): boolean {
  return /^H[1-6]$/.test(el.tagName) || el.hasClass("inline-title");
}

function measureBlock(el: HTMLElement): { height: number; marginTop: number; marginBottom: number } {
  const rect = el.getBoundingClientRect();
  const cs = window.getComputedStyle(el);
  const marginTop = parseFloat(cs.marginTop) || 0;
  const marginBottom = parseFloat(cs.marginBottom) || 0;
  return { height: rect.height, marginTop, marginBottom };
}
