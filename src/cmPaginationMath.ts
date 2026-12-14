export interface DeterministicPaginationInput {
  lines: ReadonlyArray<{ from: number; text: string }>;
  contentWidth: number;
  fontSize: number;
  lineHeight: number;
  headerH: number;
  pageBodyBudget: number;
  isLivePreview: boolean;
}

export interface RawCmPageBreak {
  pos: number;
  fillPx: number;
}

export interface CmBreaksResult {
  breaks: RawCmPageBreak[];
  totalPages: number;
  trailingFillPx: number;
}

interface LogicalPaginationItem {
  from: number;
  height: number;
  isHeading: boolean;
  isBlank: boolean;
}

const HEADING_RE = /^([ \t]{0,3})(#{1,6})\s+(.*)$/;
const HR_RE = /^[ \t]{0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const FENCE_OPEN_RE = /^([ \t]{0,3})(`{3,}|~{3,})([^\r\n]*)$/;
const TABLE_SEP_RE = /^[ \t]*\|?[:\-\s|]+\|?[:\-\s|]*$/;
const LIST_ITEM_RE = /^([ \t]*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;
const BLOCKQUOTE_RE = /^([ \t]{0,3}>+\s*)(.*)$/;
const EMBED_IMAGE_RE = /^(?:!\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]+\))\s*$/;

const HEADING_METRICS: Record<number, { size: number; lh: number; marginY: number }> = {
  1: { size: 28, lh: 1.28, marginY: 42 },
  2: { size: 20, lh: 1.35, marginY: 38 },
  3: { size: 17, lh: 1.4, marginY: 30 },
  4: { size: 15.5, lh: 1.45, marginY: 22 },
  5: { size: 14.5, lh: 1.45, marginY: 20 },
  6: { size: 13.5, lh: 1.45, marginY: 18 }
};

/**
 * Strips Obsidian Live Preview concealed Markdown tokens (bold/italic markers,
 * inline code backticks, wikilink targets, markdown link URLs) so character width
 * estimation closely tracks what is actually rendered on screen.
 */
export function stripLivePreviewSyntax(text: string): string {
  return text
    .replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, "$1")
    .replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g, "$1")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/(\*\*|__|~~|`)/g, "");
}

/**
 * Estimates the horizontal pixel width of a single line of mixed CJK / Latin / Emoji text
 * in Apple system typography (SF Pro Text + PingFang SC).
 */
export function estimateTextPixelWidth(text: string, fontSize: number): number {
  let width = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    // Surrogate pair (Emoji / astral CJK)
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      width += fontSize * 1.25;
      i++;
      continue;
    }
    // CJK Ideographs, Hiragana, Katakana, Full-width punctuation/forms
    if (
      (code >= 0x2e80 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      width += fontSize * 1.03;
      continue;
    }
    // Narrow ASCII glyphs
    if (
      code === 32 || // space
      code === 33 || // !
      code === 39 || // '
      code === 44 || // ,
      code === 46 || // .
      code === 58 || // :
      code === 59 || // ;
      code === 73 || // I
      code === 105 || // i
      code === 108 || // l
      code === 124 // |
    ) {
      width += fontSize * 0.34;
      continue;
    }
    // Uppercase Latin
    if (code >= 65 && code <= 90) {
      width += fontSize * 0.66;
      continue;
    }
    // Standard ASCII / Latin / digits / punctuation
    width += fontSize * 0.56;
  }
  return width;
}

function estimateWrappedVisualLines(text: string, fontSize: number, availWidth: number): number {
  const safeWidth = Math.max(120, availWidth);
  const px = estimateTextPixelWidth(text, fontSize);
  if (px <= 0) return 1;
  // Add small word-wrap slack (~4%) to account for non-breaking words & punctuation kerning
  return Math.max(1, Math.ceil((px * 1.04) / safeWidth));
}

function splitTableCellsSimple(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split(/(?<!\\)\|/).map((c) => c.trim());
}

function estimateTableBlockHeight(
  tableLines: string[],
  contentWidth: number,
  isLivePreview: boolean
): number {
  if (tableLines.length < 2) return 44;
  const headerCells = splitTableCellsSimple(tableLines[0]);
  const colCount = Math.max(1, headerCells.length);
  const cellFontSize = contentWidth <= 520 ? 11.75 : contentWidth <= 680 ? 12.25 : 13;
  const rowLineH = Math.round(cellFontSize * 1.55);
  const colPadX = 20;
  const approxColW = Math.max(76, contentWidth / colCount - colPadX);

  const measureRow = (rawRow: string, isHeader: boolean): number => {
    const cells = splitTableCellsSimple(rawRow);
    let maxLines = 1;
    for (const cell of cells) {
      const display = isLivePreview ? stripLivePreviewSyntax(cell) : cell;
      const lines = estimateWrappedVisualLines(display, cellFontSize, approxColW);
      if (lines > maxLines) maxLines = lines;
    }
    return maxLines * rowLineH + (isHeader ? 16 : 14);
  };

  let totalH = 26; // Top + bottom table wrapper margin & borders
  totalH += measureRow(tableLines[0], true);
  // Skip separator row at index 1
  for (let r = 2; r < tableLines.length; r++) {
    totalH += measureRow(tableLines[r], false);
  }
  return Math.round(totalH);
}

/**
 * Pure, deterministic pagination planner for CodeMirror 6 live editing.
 *
 * Computes every logical block's wrapped height directly from document text + container width +
 * typography settings — with ZERO dependency on CM6's virtualized `view.lineBlockAt()` and
 * ZERO recomputation during scrolling. This completely eliminates scroll-time jumping,
 * flickering, and changing total page counts.
 */
export function computeDeterministicCmPagination(
  input: DeterministicPaginationInput
): CmBreaksResult {
  const { lines, contentWidth, fontSize, lineHeight, headerH, pageBodyBudget, isLivePreview } =
    input;
  const totalLines = lines.length;
  const safeContentW = Math.max(200, contentWidth);
  const bodyLineH = fontSize * lineHeight;
  const codeFontSize = Math.max(12, Math.round(fontSize * 0.86));
  const codeLineH = codeFontSize * 1.62;

  const items: LogicalPaginationItem[] = [];
  let i = 0;

  // 1. Skip leading YAML frontmatter in Live Preview (rendered as .metadata-container in headerH)
  if (isLivePreview && totalLines >= 2 && lines[0].text.trim() === "---") {
    let fmEnd = -1;
    for (let ln = 1; ln < Math.min(totalLines, 80); ln++) {
      if (lines[ln].text.trim() === "---") {
        fmEnd = ln;
        break;
      }
    }
    if (fmEnd !== -1) {
      i = fmEnd + 1;
    }
  }

  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  while (i < totalLines) {
    const line = lines[i];
    const raw = line.text;
    const trimmed = raw.trim();

    // 2. Inside a fenced code block
    if (inFence) {
      if (
        trimmed.length >= fenceLen &&
        trimmed.startsWith(fenceChar.repeat(fenceLen)) &&
        trimmed.split("").every((c) => c === fenceChar)
      ) {
        inFence = false;
        items.push({
          from: line.from,
          height: isLivePreview ? 14 : codeLineH,
          isHeading: false,
          isBlank: false
        });
      } else {
        const vLines = estimateWrappedVisualLines(raw, codeFontSize, safeContentW - 36);
        items.push({
          from: line.from,
          height: vLines * codeLineH,
          isHeading: false,
          isBlank: false
        });
      }
      i++;
      continue;
    }

    // 3. Fenced code block opening
    const fenceMatch = FENCE_OPEN_RE.exec(raw);
    if (fenceMatch) {
      inFence = true;
      fenceChar = fenceMatch[2][0];
      fenceLen = fenceMatch[2].length;
      items.push({
        from: line.from,
        height: isLivePreview ? 22 : codeLineH + 10,
        isHeading: false,
        isBlank: false
      });
      i++;
      continue;
    }

    // 4. Blank line
    if (trimmed.length === 0) {
      items.push({
        from: line.from,
        height: Math.round(bodyLineH * 0.62),
        isHeading: false,
        isBlank: true
      });
      i++;
      continue;
    }

    // 5. GFM Pipe Table (atomic indivisible block in Live Preview; never split inside table rows)
    if (
      isLivePreview &&
      raw.includes("|") &&
      i + 1 < totalLines &&
      lines[i + 1].text.includes("-") &&
      TABLE_SEP_RE.test(lines[i + 1].text)
    ) {
      const startFrom = line.from;
      const tableLines: string[] = [raw, lines[i + 1].text];
      i += 2;
      while (i < totalLines && lines[i].text.trim().length > 0 && lines[i].text.includes("|")) {
        tableLines.push(lines[i].text);
        i++;
      }
      items.push({
        from: startFrom,
        height: estimateTableBlockHeight(tableLines, safeContentW, true),
        isHeading: false,
        isBlank: false
      });
      continue;
    }

    // 6. ATX Heading (# .. ######)
    const headingMatch = HEADING_RE.exec(raw);
    if (headingMatch) {
      const level = headingMatch[2].length;
      const hm = HEADING_METRICS[level] ?? HEADING_METRICS[4];
      const display = isLivePreview ? stripLivePreviewSyntax(headingMatch[3]) : raw;
      const vLines = estimateWrappedVisualLines(display, hm.size, safeContentW);
      items.push({
        from: line.from,
        height: Math.round(vLines * hm.size * hm.lh + hm.marginY),
        isHeading: true,
        isBlank: false
      });
      i++;
      continue;
    }

    // 7. Horizontal rule
    if (HR_RE.test(raw)) {
      items.push({
        from: line.from,
        height: 28,
        isHeading: false,
        isBlank: false
      });
      i++;
      continue;
    }

    // 8. Standalone embedded image
    if (isLivePreview && EMBED_IMAGE_RE.test(trimmed)) {
      items.push({
        from: line.from,
        height: 260,
        isHeading: false,
        isBlank: false
      });
      i++;
      continue;
    }

    // 9. Blockquote / Callout line
    const quoteMatch = BLOCKQUOTE_RE.exec(raw);
    if (quoteMatch) {
      const display = isLivePreview ? stripLivePreviewSyntax(quoteMatch[2]) : raw;
      const vLines = estimateWrappedVisualLines(display, fontSize, safeContentW - 44);
      items.push({
        from: line.from,
        height: Math.round(vLines * bodyLineH + 6),
        isHeading: false,
        isBlank: false
      });
      i++;
      continue;
    }

    // 10. List item (unordered / ordered / task)
    const listMatch = LIST_ITEM_RE.exec(raw);
    if (listMatch) {
      const indentCols = listMatch[1].replace(/\t/g, "    ").length;
      const indentPx = Math.min(140, Math.floor(indentCols / 2) * 22 + 26);
      const display = isLivePreview ? stripLivePreviewSyntax(listMatch[2]) : raw;
      const vLines = estimateWrappedVisualLines(display, fontSize, safeContentW - indentPx);
      items.push({
        from: line.from,
        height: Math.round(vLines * bodyLineH + 6),
        isHeading: false,
        isBlank: false
      });
      i++;
      continue;
    }

    // 11. Standard paragraph line
    const display = isLivePreview ? stripLivePreviewSyntax(raw) : raw;
    const vLines = estimateWrappedVisualLines(display, fontSize, safeContentW);
    items.push({
      from: line.from,
      height: Math.round(vLines * bodyLineH),
      isHeading: false,
      isBlank: false
    });
    i++;
  }

  return paginateLogicalItems(items, headerH, pageBodyBudget);
}

function paginateLogicalItems(
  items: LogicalPaginationItem[],
  headerH: number,
  pageBodyBudget: number
): CmBreaksResult {
  const breaks: RawCmPageBreak[] = [];
  let usedH = headerH;
  let pageHasContent = headerH > 0;
  const total = items.length;

  for (let i = 0; i < total; i++) {
    const h = items[i].height;
    if (h <= 0) continue;

    // Orphan-heading protection: skip blank lines immediately after a heading and keep
    // the heading attached to the following real content block.
    let neededH = h;
    if (items[i].isHeading && i + 1 < total) {
      let gapH = 0;
      for (let next = i + 1; next < Math.min(total, i + 5); next++) {
        const nh = items[next].height;
        if (nh <= 0) continue;
        if (items[next].isBlank) {
          gapH += nh;
          continue;
        }
        const combinedH = h + gapH + nh;
        neededH = combinedH <= pageBodyBudget ? combinedH : h + gapH + Math.min(nh, 160);
        break;
      }
    }

    if (pageHasContent && usedH + neededH > pageBodyBudget && items[i].from > 0) {
      // Skip leading blank lines at the top of a fresh page by breaking cleanly on real content
      if (items[i].isBlank) {
        usedH += h;
        continue;
      }
      const fillPx = Math.max(0, Math.round(pageBodyBudget - usedH));
      breaks.push({ pos: items[i].from, fillPx });
      usedH = h;
      pageHasContent = true;
    } else {
      usedH += h;
      pageHasContent = true;
    }
  }

  const totalPages = breaks.length + 1;
  const trailingFillPx = Math.max(0, Math.round(pageBodyBudget - usedH));

  return { breaks, totalPages, trailingFillPx };
}
