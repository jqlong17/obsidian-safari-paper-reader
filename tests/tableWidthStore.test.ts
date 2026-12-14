import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  TABLE_COL_MAX_WIDTH,
  TABLE_COL_MIN_WIDTH,
  TableColumnWidthsMap,
  clearSavedTableWidths,
  computeTableKey,
  deleteSavedTableWidthsPath,
  getSavedTableWidths,
  normalizeColumnWidths,
  renameSavedTableWidthsPath,
  setSavedTableWidths
} from "../src/tableWidthStore";

describe("computeTableKey", () => {
  it("normalizes whitespace and disambiguates duplicate headers by occurrence index", () => {
    const k0 = computeTableKey(["  合规红线 ", "对应探针\n用例", "判定"], 0);
    const k1 = computeTableKey(["合规红线", "对应探针 用例", "判定"], 1);
    assert.equal(k0, "合规红线|对应探针 用例|判定#0");
    assert.equal(k1, "合规红线|对应探针 用例|判定#1");
    assert.notEqual(k0, k1);
  });

  it("truncates overly long headers to 28 chars and falls back cleanly on empty headers", () => {
    const longHeader = "A".repeat(40);
    assert.equal(computeTableKey([longHeader], 0), `${"A".repeat(28)}#0`);
    assert.equal(computeTableKey([], 2), "__table#2");
    assert.equal(computeTableKey(["   ", "\t"], 0), "|#0");
  });
});

describe("normalizeColumnWidths", () => {
  it("clamps widths to [TABLE_COL_MIN_WIDTH, TABLE_COL_MAX_WIDTH] and rounds integers", () => {
    assert.deepEqual(normalizeColumnWidths([12, 120.6, 1500], 3), [
      TABLE_COL_MIN_WIDTH,
      121,
      TABLE_COL_MAX_WIDTH
    ]);
  });

  it("returns null on column-count mismatch, empty count, or non-finite values", () => {
    assert.equal(normalizeColumnWidths([100, 200], 3), null);
    assert.equal(normalizeColumnWidths([100, 200], 0), null);
    assert.equal(normalizeColumnWidths(undefined, 2), null);
    assert.equal(normalizeColumnWidths([100, Number.NaN], 2), null);
    assert.equal(normalizeColumnWidths([100, Number.POSITIVE_INFINITY], 2), null);
  });
});

describe("tableColumnWidths store CRUD & vault path lifecycle", () => {
  it("saves, reads, clears widths and removes empty file buckets", () => {
    const store: TableColumnWidthsMap = {};
    const path = "记录/工作记录/test.md";
    const keyA = computeTableKey(["列A", "列B", "列C"], 0);
    const keyB = computeTableKey(["指标", "结果"], 0);

    setSavedTableWidths(store, path, keyA, [90, 240.4, 180]);
    setSavedTableWidths(store, path, keyB, [120, 320]);

    assert.deepEqual(getSavedTableWidths(store, path, keyA, 3), [90, 240, 180]);
    // Column count changed after user added a 4th column -> safely falls back to null
    assert.equal(getSavedTableWidths(store, path, keyA, 4), null);

    assert.equal(clearSavedTableWidths(store, path, keyA), true);
    assert.equal(clearSavedTableWidths(store, path, keyA), false);
    assert.ok(store[path], "file bucket should remain while keyB exists");

    assert.equal(clearSavedTableWidths(store, path, keyB), true);
    assert.equal(store[path], undefined, "empty file bucket should be pruned");
  });

  it("migrates saved widths on note rename and purges them on note delete", () => {
    const store: TableColumnWidthsMap = {};
    const oldPath = "notes/old.md";
    const newPath = "archive/renamed.md";
    const key = computeTableKey(["Name", "Value"], 0);

    setSavedTableWidths(store, oldPath, key, [140, 260]);
    assert.equal(renameSavedTableWidthsPath(store, oldPath, oldPath), false);
    assert.equal(renameSavedTableWidthsPath(store, "notes/missing.md", newPath), false);

    assert.equal(renameSavedTableWidthsPath(store, oldPath, newPath), true);
    assert.equal(store[oldPath], undefined);
    assert.deepEqual(getSavedTableWidths(store, newPath, key, 2), [140, 260]);

    assert.equal(deleteSavedTableWidthsPath(store, "notes/missing.md"), false);
    assert.equal(deleteSavedTableWidthsPath(store, newPath), true);
    assert.equal(store[newPath], undefined);
  });
});
