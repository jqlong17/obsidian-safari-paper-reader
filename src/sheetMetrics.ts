export type PaginatedLayoutMode = "single" | "two-col";

export interface SheetMetrics {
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

export interface SheetMetricsInput {
  containerWidth: number;
  containerHeight: number;
  mode: PaginatedLayoutMode;
  paperWidth: number;
  paperPaddingX: number;
  spreadMaxWidth: number;
}

export const TWO_COL_MIN_ROWS_WIDTH = 780;
export const SHEET_COL_GAP = 16;
export const SHEET_MIN_H = 580;
export const SHEET_MAX_H = 1440;
export const SHEET_MAX_ASPECT_RATIO = 1.62;
export const SHEET_BUDGET_BUFFER = 4;

/**
 * Computes proportional horizontal inner padding for a two-column paper sheet.
 * Shared between pagination layout and live edge-drag resizing so geometry stays 1:1.
 */
export function computeTwoColSheetPadX(sheetW: number): number {
  return Math.round(Math.max(22, Math.min(42, sheetW * 0.064)));
}

/**
 * Single source of truth for resolution-adaptive paper sheet metrics across:
 * - Single-column live CM6 pagination (`src/cmPaginator.ts`)
 * - Single-column Reading View pagination (`src/dualColumnSpread.ts`)
 * - Two-column spread pagination (`src/dualColumnSpread.ts`)
 */
export function computeSheetMetrics(input: SheetMetricsInput): SheetMetrics | null {
  const overlayW = Math.floor(input.containerWidth);
  const overlayH = Math.floor(input.containerHeight);
  if (overlayW <= 0 || overlayH <= 0) return null;

  let colsPerRow: number;
  let colGap: number;
  let sheetW: number;
  let sheetPadX: number;

  if (input.mode === "single") {
    const sidePad = Math.round(Math.max(16, Math.min(40, overlayW * 0.035)));
    const availableW = Math.max(300, overlayW - sidePad * 2);
    colsPerRow = 1;
    colGap = 0;
    sheetW = Math.min(availableW, input.paperWidth);
    sheetPadX = Math.round(Math.max(24, Math.min(input.paperPaddingX, sheetW * 0.1)));
  } else {
    const sidePad = Math.round(Math.max(16, Math.min(32, overlayW * 0.024)));
    const availableW = Math.max(300, overlayW - sidePad * 2);
    const rowsW = Math.min(availableW, input.spreadMaxWidth);
    colsPerRow = rowsW >= TWO_COL_MIN_ROWS_WIDTH ? 2 : 1;
    colGap = colsPerRow === 2 ? SHEET_COL_GAP : 0;
    sheetW = colsPerRow === 2 ? Math.floor((rowsW - colGap) / 2) : rowsW;
    sheetPadX = computeTwoColSheetPadX(sheetW);
  }

  const bodyW = Math.max(200, sheetW - sheetPadX * 2);

  // Resolution-adaptive page height capped by viewport, paper aspect ratio, and max bound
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
