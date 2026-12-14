import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildRenamedNotePath,
  isUntitledBasename,
  parseMarkdownTableRow,
  readMarkdownTableCell,
  replaceMarkdownLineRange,
  sanitizeNoteTitle,
  splitMarkdownBlocks,
  updateMarkdownTableCell
} from "../src/markdownBlocks";

describe("splitMarkdownBlocks", () => {
  it("parses frontmatter, headings, paragraphs, code fences, math, callouts, lists, and tables with exact line ranges", () => {
    const md = [
      "---",
      "title: Demo",
      "---",
      "",
      "# Main Title",
      "",
      "First paragraph line 1",
      "line 2",
      "",
      "```ts",
      "# not a heading inside fence",
      "const x = 1;",
      "```",
      "",
      "$$",
      "a^2 + b^2 = c^2",
      "$$",
      "",
      "> [!NOTE]",
      "> Callout body",
      "",
      "- item 1",
      "  continuation",
      "",
      "- item 2",
      "",
      "| Name | Value |",
      "| --- | --- |",
      "| alpha | 100 |",
      "| beta | 200 |"
    ].join("\n");

    const blocks = splitMarkdownBlocks(md);
    assert.equal(blocks.length, 8);

    assert.equal(blocks[0].isFrontmatter, true);
    assert.deepEqual([blocks[0].startLine, blocks[0].endLine], [0, 2]);

    assert.equal(blocks[1].raw, "# Main Title");
    assert.deepEqual([blocks[1].startLine, blocks[1].endLine], [4, 4]);

    assert.equal(blocks[2].raw, "First paragraph line 1\nline 2");
    assert.deepEqual([blocks[2].startLine, blocks[2].endLine], [6, 7]);

    assert.equal(blocks[3].raw.startsWith("```ts"), true);
    assert.deepEqual([blocks[3].startLine, blocks[3].endLine], [9, 12]);

    assert.equal(blocks[4].raw, "$$\na^2 + b^2 = c^2\n$$");
    assert.deepEqual([blocks[4].startLine, blocks[4].endLine], [14, 16]);

    assert.equal(blocks[5].raw, "> [!NOTE]\n> Callout body");
    assert.deepEqual([blocks[5].startLine, blocks[5].endLine], [18, 19]);

    // Loose list kept as a single block
    assert.equal(blocks[6].raw.includes("- item 2"), true);
    assert.deepEqual([blocks[6].startLine, blocks[6].endLine], [21, 24]);

    assert.equal(blocks[7].raw.includes("| beta | 200 |"), true);
    assert.deepEqual([blocks[7].startLine, blocks[7].endLine], [26, 29]);
  });

  it("handles single-line display math and horizontal rules", () => {
    const md = "$$E = mc^2$$\n\n---\n\nParagraph";
    const blocks = splitMarkdownBlocks(md);
    assert.equal(blocks.length, 3);
    assert.equal(blocks[0].raw, "$$E = mc^2$$");
    assert.equal(blocks[1].raw, "---");
    assert.equal(blocks[2].raw, "Paragraph");
  });
});

describe("replaceMarkdownLineRange", () => {
  it("replaces an exact inclusive range while preserving surrounding lines and CRLF", () => {
    const crlf = "line 0\r\nline 1\r\nline 2\r\nline 3";
    const updated = replaceMarkdownLineRange(crlf, 1, 2, "replaced A\nreplaced B");
    assert.equal(updated, "line 0\r\nreplaced A\r\nreplaced B\r\nline 3");
  });

  it("removes lines when replacement is empty", () => {
    const md = "a\nb\nc\nd";
    assert.equal(replaceMarkdownLineRange(md, 1, 2, ""), "a\nd");
  });
});

describe("GFM table cell helpers", () => {
  const sampleTable = [
    "# Report",
    "",
    "| Metric | Expression | Notes |",
    "| --- | --- | --- |",
    "| Latency | `a | b` | fast \\| stable |",
    "| Memory | 12 MB | low |"
  ].join("\n");

  it("parses rows with escaped pipes and backtick code spans", () => {
    const cells = parseMarkdownTableRow("| Latency | `a | b` | fast \\| stable |");
    assert.deepEqual(cells, ["Latency", "`a | b`", "fast \\| stable"]);
  });

  it("reads header and body cells with unescaped pipe display", () => {
    assert.equal(readMarkdownTableCell(sampleTable, 2, 5, 0, 1), "Expression");
    assert.equal(readMarkdownTableCell(sampleTable, 2, 5, 1, 1), "`a | b`");
    assert.equal(readMarkdownTableCell(sampleTable, 2, 5, 1, 2), "fast | stable");
    assert.equal(readMarkdownTableCell(sampleTable, 2, 5, 2, 0), "Memory");
    assert.equal(readMarkdownTableCell(sampleTable, 2, 5, 9, 0), null);
    assert.equal(readMarkdownTableCell(sampleTable, 2, 5, 1, 9), null);
  });

  it("updates a single cell, converts newlines to <br>, escapes pipes, and preserves other rows", () => {
    const next = updateMarkdownTableCell(sampleTable, 2, 5, 2, 2, "line1\nline2 | note");
    const lines = next.split("\n");
    assert.equal(lines[0], "# Report");
    assert.equal(lines[2], "| Metric | Expression | Notes |");
    assert.equal(lines[4], "| Latency | `a | b` | fast \\| stable |");
    assert.equal(lines[5], "| Memory | 12 MB | line1<br>line2 \\| note |");
  });

  it("preserves CRLF endings on cell update", () => {
    const crlfTable = "| A | B |\r\n| --- | --- |\r\n| 1 | 2 |";
    const next = updateMarkdownTableCell(crlfTable, 0, 2, 1, 1, "42");
    assert.equal(next, "| A | B |\r\n| --- | --- |\r\n| 1 | 42 |");
  });
});

describe("note title sanitization & rename path helpers", () => {
  it("sanitizes illegal Obsidian/OS filename characters and trailing dots", () => {
    assert.equal(sanitizeNoteTitle("  配水器/设计:方案*2026... "), "配水器 设计 方案 2026");
    assert.equal(sanitizeNoteTitle("   ///   "), "");
  });

  it("detects default untitled note basenames across English and Chinese", () => {
    assert.equal(isUntitledBasename("未命名"), true);
    assert.equal(isUntitledBasename("未命名 2"), true);
    assert.equal(isUntitledBasename("Untitled"), true);
    assert.equal(isUntitledBasename("Untitled 12"), true);
    assert.equal(isUntitledBasename("未命名项目方案"), false);
  });

  it("builds renamed path preserving folder and extension, or returns null on no-op", () => {
    assert.equal(
      buildRenamedNotePath("产品/ios/pobbot/用户/未命名.md", "用户画像"),
      "产品/ios/pobbot/用户/用户画像.md"
    );
    assert.equal(buildRenamedNotePath("未命名.md", "工作日志"), "工作日志.md");
    assert.equal(buildRenamedNotePath("产品/未命名.md", "未命名"), null);
    assert.equal(buildRenamedNotePath("产品/未命名.md", "   "), null);
  });
});
