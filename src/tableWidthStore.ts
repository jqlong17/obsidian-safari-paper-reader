export type TableColumnWidthsMap = Record<string, Record<string, number[]>>;

export const TABLE_COL_MIN_WIDTH = 48;
export const TABLE_COL_MAX_WIDTH = 960;

/**
 * Computes a stable key for a Markdown table inside a note based on normalized
 * header cell labels + occurrence index, so inserting unrelated tables elsewhere
 * in the document does not shift saved column widths.
 */
export function computeTableKey(headerTexts: readonly string[], occurrenceIndex: number): string {
  const normalized = headerTexts
    .map((t) => t.replace(/\s+/g, " ").trim().slice(0, 28))
    .join("|");
  const base = normalized.length > 0 ? normalized : "__table";
  return `${base}#${occurrenceIndex}`;
}

/**
 * Validates and clamps a saved width array against the table's current column count.
 * Returns `null` if column count changed so the table cleanly falls back to auto sizing.
 */
export function normalizeColumnWidths(
  widths: readonly number[] | undefined | null,
  colCount: number,
  minW = TABLE_COL_MIN_WIDTH,
  maxW = TABLE_COL_MAX_WIDTH
): number[] | null {
  if (!widths || colCount <= 0 || widths.length !== colCount) return null;
  const clamped: number[] = new Array(colCount);
  for (let i = 0; i < colCount; i++) {
    const val = widths[i];
    if (typeof val !== "number" || !Number.isFinite(val)) return null;
    clamped[i] = Math.round(Math.max(minW, Math.min(maxW, val)));
  }
  return clamped;
}

export function getSavedTableWidths(
  store: TableColumnWidthsMap,
  filePath: string,
  tableKey: string,
  colCount: number
): number[] | null {
  const fileEntry = store[filePath];
  if (!fileEntry) return null;
  return normalizeColumnWidths(fileEntry[tableKey], colCount);
}

export function setSavedTableWidths(
  store: TableColumnWidthsMap,
  filePath: string,
  tableKey: string,
  widths: readonly number[]
): void {
  const normalized = normalizeColumnWidths(widths, widths.length);
  if (!normalized) return;
  if (!store[filePath]) {
    store[filePath] = {};
  }
  store[filePath][tableKey] = normalized;
}

export function clearSavedTableWidths(
  store: TableColumnWidthsMap,
  filePath: string,
  tableKey: string
): boolean {
  const fileEntry = store[filePath];
  if (!fileEntry || !Object.prototype.hasOwnProperty.call(fileEntry, tableKey)) {
    return false;
  }
  delete fileEntry[tableKey];
  if (Object.keys(fileEntry).length === 0) {
    delete store[filePath];
  }
  return true;
}

export function renameSavedTableWidthsPath(
  store: TableColumnWidthsMap,
  oldPath: string,
  newPath: string
): boolean {
  if (oldPath === newPath || !Object.prototype.hasOwnProperty.call(store, oldPath)) {
    return false;
  }
  store[newPath] = store[oldPath];
  delete store[oldPath];
  return true;
}

export function deleteSavedTableWidthsPath(
  store: TableColumnWidthsMap,
  filePath: string
): boolean {
  if (!Object.prototype.hasOwnProperty.call(store, filePath)) {
    return false;
  }
  delete store[filePath];
  return true;
}
