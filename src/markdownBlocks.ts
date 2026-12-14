export interface MarkdownSourceBlock {
  startLine: number;
  endLine: number;
  raw: string;
  isFrontmatter: boolean;
}

const FENCE_OPEN_RE = /^([ \t]{0,3})(`{3,}|~{3,})([^\r\n]*)$/;
const HEADING_RE = /^[ \t]{0,3}#{1,6}(?:\s|$)/;
const HR_RE = /^[ \t]{0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const LIST_ITEM_RE = /^[ \t]*(?:[-*+]|\d+[.)])\s+/;
const BLOCKQUOTE_RE = /^[ \t]{0,3}>/;
const TABLE_SEP_RE = /^[ \t]*\|?[:\-\s|]+\|?[:\-\s|]*$/;

/**
 * Splits a Markdown document into exact 0-based line-range blocks (`startLine..endLine`)
 * so Two-Column Paginated Mode can map any clicked block directly back to its exact
 * source lines for zero-loss in-place editing.
 */
export function splitMarkdownBlocks(markdown: string): MarkdownSourceBlock[] {
  const normalized = markdown.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const total = lines.length;
  const blocks: MarkdownSourceBlock[] = [];

  let i = 0;

  // 1. Leading YAML frontmatter
  if (total >= 2 && lines[0].trim() === "---") {
    let fmEnd = -1;
    for (let j = 1; j < total; j++) {
      if (lines[j].trim() === "---" || lines[j].trim() === "...") {
        fmEnd = j;
        break;
      }
    }
    if (fmEnd !== -1) {
      blocks.push({
        startLine: 0,
        endLine: fmEnd,
        raw: lines.slice(0, fmEnd + 1).join("\n"),
        isFrontmatter: true
      });
      i = fmEnd + 1;
    }
  }

  while (i < total) {
    if (lines[i].trim().length === 0) {
      i++;
      continue;
    }

    const start = i;
    const line = lines[i];

    // 2. Fenced code block (``` or ~~~)
    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      const ch = fenceMatch[2][0];
      const len = fenceMatch[2].length;
      i++;
      while (i < total) {
        const trimmed = lines[i].trim();
        if (
          trimmed.length >= len &&
          trimmed.startsWith(ch.repeat(len)) &&
          trimmed.split("").every((c) => c === ch)
        ) {
          i++;
          break;
        }
        i++;
      }
      blocks.push({
        startLine: start,
        endLine: i - 1,
        raw: lines.slice(start, i).join("\n"),
        isFrontmatter: false
      });
      continue;
    }

    // 3. Display math block ($$ ... $$)
    if (line.trim().startsWith("$$")) {
      if (line.trim().length > 2 && line.trim().endsWith("$$")) {
        i++;
      } else {
        i++;
        while (i < total) {
          const endHere = lines[i].trim().endsWith("$$");
          i++;
          if (endHere) break;
        }
      }
      blocks.push({
        startLine: start,
        endLine: i - 1,
        raw: lines.slice(start, i).join("\n"),
        isFrontmatter: false
      });
      continue;
    }

    // 4. ATX heading (# Heading)
    if (HEADING_RE.test(line)) {
      i++;
      blocks.push({
        startLine: start,
        endLine: i - 1,
        raw: lines.slice(start, i).join("\n"),
        isFrontmatter: false
      });
      continue;
    }

    // 5. Horizontal rule
    if (HR_RE.test(line)) {
      i++;
      blocks.push({
        startLine: start,
        endLine: i - 1,
        raw: lines.slice(start, i).join("\n"),
        isFrontmatter: false
      });
      continue;
    }

    // 6. Blockquote / Callout
    if (BLOCKQUOTE_RE.test(line)) {
      i++;
      while (i < total && BLOCKQUOTE_RE.test(lines[i])) {
        i++;
      }
      blocks.push({
        startLine: start,
        endLine: i - 1,
        raw: lines.slice(start, i).join("\n"),
        isFrontmatter: false
      });
      continue;
    }

    // 7. GFM Pipe Table
    if (
      line.includes("|") &&
      i + 1 < total &&
      lines[i + 1].includes("-") &&
      TABLE_SEP_RE.test(lines[i + 1])
    ) {
      i += 2;
      while (i < total && lines[i].trim().length > 0 && lines[i].includes("|")) {
        i++;
      }
      blocks.push({
        startLine: start,
        endLine: i - 1,
        raw: lines.slice(start, i).join("\n"),
        isFrontmatter: false
      });
      continue;
    }

    // 8. List block (bullets / ordered / indented continuations)
    if (LIST_ITEM_RE.test(line)) {
      i++;
      while (i < total) {
        const cur = lines[i];
        if (cur.trim().length === 0) {
          // Keep loose list together if next non-blank line is another list item or indented
          let look = i + 1;
          while (look < total && lines[look].trim().length === 0) look++;
          if (look < total && (LIST_ITEM_RE.test(lines[look]) || /^[ \t]{2,}/.test(lines[look]))) {
            i = look;
            continue;
          }
          break;
        }
        if (LIST_ITEM_RE.test(cur) || /^[ \t]{2,}/.test(cur)) {
          i++;
          continue;
        }
        break;
      }
      blocks.push({
        startLine: start,
        endLine: i - 1,
        raw: lines.slice(start, i).join("\n"),
        isFrontmatter: false
      });
      continue;
    }

    // 9. Standard paragraph (ends at blank line or start of a new structural block)
    i++;
    while (i < total) {
      const cur = lines[i];
      if (cur.trim().length === 0) break;
      if (
        FENCE_OPEN_RE.test(cur) ||
        HEADING_RE.test(cur) ||
        HR_RE.test(cur) ||
        BLOCKQUOTE_RE.test(cur) ||
        LIST_ITEM_RE.test(cur) ||
        cur.trim().startsWith("$$")
      ) {
        break;
      }
      i++;
    }
    blocks.push({
      startLine: start,
      endLine: i - 1,
      raw: lines.slice(start, i).join("\n"),
      isFrontmatter: false
    });
  }

  return blocks;
}

/**
 * Replaces an exact inclusive 0-based line range `[startLine, endLine]` in `markdown`
 * with `replacement`, preserving the rest of the file byte-for-byte.
 */
export function replaceMarkdownLineRange(
  markdown: string,
  startLine: number,
  endLine: number,
  replacement: string
): string {
  const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const safeStart = Math.max(0, Math.min(startLine, lines.length));
  const safeEnd = Math.max(safeStart - 1, Math.min(endLine, lines.length - 1));
  const replacementLines =
    replacement.length === 0 ? [] : replacement.replace(/\r\n?/g, "\n").split("\n");

  lines.splice(safeStart, safeEnd - safeStart + 1, ...replacementLines);
  return lines.join(eol);
}

/**
 * Splits a single GFM table row into trimmed cell texts while respecting escaped `\|`
 * and inline backtick code spans.
 */
export function parseMarkdownTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let cur = "";
  let inCode = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "\\" && i + 1 < trimmed.length && trimmed[i + 1] === "|") {
      cur += "\\|";
      i++;
      continue;
    }
    if (ch === "`") {
      inCode = !inCode;
      cur += ch;
      continue;
    }
    if (ch === "|" && !inCode) {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

/**
 * Reads the exact raw Markdown cell text for `(tableRowIdx, colIdx)` inside a table block
 * (`tableRowIdx === 0` is header row, `>= 1` are body rows after the separator line).
 */
export function readMarkdownTableCell(
  markdown: string,
  startLine: number,
  endLine: number,
  tableRowIdx: number,
  colIdx: number
): string | null {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const targetLineIdx = tableRowIdx === 0 ? startLine : startLine + 1 + tableRowIdx;
  if (targetLineIdx < startLine || targetLineIdx > endLine || targetLineIdx >= lines.length) {
    return null;
  }
  const cells = parseMarkdownTableRow(lines[targetLineIdx]);
  if (colIdx < 0 || colIdx >= cells.length) return null;
  return cells[colIdx].replace(/\\\|/g, "|");
}

/**
 * Updates a single cell `(tableRowIdx, colIdx)` inside a GFM table block,
 * preserving all other rows, columns, and line endings byte-for-byte.
 */
export function updateMarkdownTableCell(
  markdown: string,
  startLine: number,
  endLine: number,
  tableRowIdx: number,
  colIdx: number,
  nextValue: string
): string {
  const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const targetLineIdx = tableRowIdx === 0 ? startLine : startLine + 1 + tableRowIdx;
  if (targetLineIdx < startLine || targetLineIdx > endLine || targetLineIdx >= lines.length) {
    return markdown;
  }

  const cells = parseMarkdownTableRow(lines[targetLineIdx]);
  if (colIdx < 0 || colIdx >= cells.length) return markdown;

  // Normalize newlines to <br> and escape unescaped pipes inside cell text
  const sanitized = nextValue
    .replace(/\r\n?/g, "\n")
    .replace(/\n/g, "<br>")
    .replace(/(?<!\\)\|/g, "\\|")
    .trim();

  cells[colIdx] = sanitized;
  lines[targetLineIdx] = `| ${cells.join(" | ")} |`;
  return lines.join(eol);
}

const ILLEGAL_FILENAME_CHARS_RE = /[\\/:*?"<>|#^[\]]+/g;
const UNTITLED_BASENAME_RE = /^(?:untitled|未命名)(?:\s+\d+)?$/i;

/**
 * Sanitizes a user-typed note title into a valid Obsidian Markdown filename basename.
 */
export function sanitizeNoteTitle(raw: string): string {
  return raw
    .replace(/\r?\n/g, " ")
    .replace(ILLEGAL_FILENAME_CHARS_RE, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.+$/, "")
    .trim();
}

/**
 * Returns true when a basename matches Obsidian's default untitled naming ("Untitled", "未命名", etc.).
 */
export function isUntitledBasename(basename: string): boolean {
  return UNTITLED_BASENAME_RE.test(basename.trim());
}

/**
 * Builds the new vault-relative `.md` path for renaming a note in its current folder,
 * or returns `null` when the sanitized title is empty or unchanged.
 */
export function buildRenamedNotePath(currentPath: string, rawTitle: string): string | null {
  const sanitized = sanitizeNoteTitle(rawTitle);
  if (!sanitized) return null;

  const slashIdx = currentPath.lastIndexOf("/");
  const dir = slashIdx >= 0 ? currentPath.slice(0, slashIdx) : "";
  const fileName = slashIdx >= 0 ? currentPath.slice(slashIdx + 1) : currentPath;
  const dotIdx = fileName.lastIndexOf(".");
  const ext = dotIdx > 0 ? fileName.slice(dotIdx) : ".md";
  const currentBase = dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;

  if (sanitized === currentBase) return null;
  return dir ? `${dir}/${sanitized}${ext}` : `${sanitized}${ext}`;
}
