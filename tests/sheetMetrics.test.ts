import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  SHEET_COL_GAP,
  SHEET_MAX_H,
  SHEET_MIN_H,
  TWO_COL_MIN_ROWS_WIDTH,
  computeSheetMetrics,
  computeTwoColSheetPadX
} from "../src/sheetMetrics";

describe("computeTwoColSheetPadX", () => {
  it("clamps horizontal sheet padding cleanly between 22px and 42px", () => {
    assert.equal(computeTwoColSheetPadX(200), 22);
    assert.equal(computeTwoColSheetPadX(500), 32);
    assert.equal(computeTwoColSheetPadX(900), 42);
  });
});

describe("computeSheetMetrics", () => {
  it("returns null for non-positive containers", () => {
    assert.equal(
      computeSheetMetrics({
        containerWidth: 0,
        containerHeight: 900,
        mode: "single",
        paperWidth: 820,
        paperPaddingX: 52,
        spreadMaxWidth: 1480
      }),
      null
    );
    assert.equal(
      computeSheetMetrics({
        containerWidth: 1200,
        containerHeight: 0,
        mode: "two-col",
        paperWidth: 820,
        paperPaddingX: 52,
        spreadMaxWidth: 1480
      }),
      null
    );
  });

  it("computes single-column metrics respecting paperWidth and aspect cap", () => {
    const m = computeSheetMetrics({
      containerWidth: 1440,
      containerHeight: 900,
      mode: "single",
      paperWidth: 820,
      paperPaddingX: 52,
      spreadMaxWidth: 1480
    });
    assert.ok(m);
    assert.equal(m.colsPerRow, 1);
    assert.equal(m.colGap, 0);
    assert.equal(m.sheetW, 820);
    assert.equal(m.sheetPadX, 52);
    assert.equal(m.bodyW, 820 - 104);
    assert.equal(m.rowGap, 20);
    assert.equal(m.sheetMinH, 856); // 900 - 44, below aspect cap (820 * 1.62 = 1328)
    assert.ok(m.pageBodyBudget >= 360 && m.pageBodyBudget < m.sheetMinH);
  });

  it("computes two-column metrics on wide screens and scales height up on 27-inch monitors", () => {
    const laptop = computeSheetMetrics({
      containerWidth: 1512,
      containerHeight: 920,
      mode: "two-col",
      paperWidth: 820,
      paperPaddingX: 52,
      spreadMaxWidth: 1480
    });
    const monitor = computeSheetMetrics({
      containerWidth: 2560,
      containerHeight: 1600,
      mode: "two-col",
      paperWidth: 820,
      paperPaddingX: 52,
      spreadMaxWidth: 1480
    });

    assert.ok(laptop);
    assert.ok(monitor);
    assert.equal(laptop.colsPerRow, 2);
    assert.equal(laptop.colGap, SHEET_COL_GAP);
    assert.equal(monitor.colsPerRow, 2);
    assert.equal(monitor.rowGap, 24);
    assert.ok(monitor.sheetMinH > laptop.sheetMinH);
    assert.ok(monitor.sheetMinH <= SHEET_MAX_H);
  });

  it("gracefully collapses two-column mode to 1 column when viewport is narrower than threshold", () => {
    const narrow = computeSheetMetrics({
      containerWidth: TWO_COL_MIN_ROWS_WIDTH - 40,
      containerHeight: 620,
      mode: "two-col",
      paperWidth: 820,
      paperPaddingX: 52,
      spreadMaxWidth: 1480
    });
    assert.ok(narrow);
    assert.equal(narrow.colsPerRow, 1);
    assert.equal(narrow.colGap, 0);
    assert.equal(narrow.sheetMinH, SHEET_MIN_H);
  });
});
