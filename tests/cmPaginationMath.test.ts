import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeDeterministicCmPagination,
  estimateTextPixelWidth,
  stripLivePreviewSyntax
} from "../src/cmPaginationMath";

function toLineRecords(markdown: string): Array<{ from: number; text: string }> {
  const rawLines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const out: Array<{ from: number; text: string }> = [];
  let pos = 0;
  for (const text of rawLines) {
    out.push({ from: pos, text });
    pos += text.length + 1;
  }
  return out;
}

describe("stripLivePreviewSyntax & estimateTextPixelWidth", () => {
  it("strips concealed Live Preview tokens while keeping visible label text", () => {
    assert.equal(
      stripLivePreviewSyntax("参考 [[开发与工具/规范|测试规范]] 与 **核心不变量**（`foo`）"),
      "参考 测试规范 与 核心不变量（foo）"
    );
    assert.equal(stripLivePreviewSyntax("[GitHub](https://github.com/example)"), "GitHub");
  });

  it("estimates CJK characters significantly wider than narrow ASCII glyphs", () => {
    const cjkW = estimateTextPixelWidth("中文排版宽度", 16);
    const asciiW = estimateTextPixelWidth("iiiiii", 16);
    assert.ok(cjkW > asciiW * 2.5);
  });
});

describe("computeDeterministicCmPagination", () => {
  it("is 100% deterministic across repeated calls (zero scroll-time drift or oscillation)", () => {
    const md = [
      "---",
      "title: Spec",
      "tags: [test]",
      "---",
      "",
      "# 测试文档",
      "",
      ...Array.from(
        { length: 60 },
        (_, i) =>
          `- **条目 ${i + 1}**：这是一段用于验证确定性折行与分页稳定性的中文混合段落，包含 \`CodeMirror 6\` 与 [链接](https://example.com)。`
      )
    ].join("\n");

    const lines = toLineRecords(md);
    const first = computeDeterministicCmPagination({
      lines,
      contentWidth: 760,
      fontSize: 15.5,
      lineHeight: 1.85,
      headerH: 0,
      pageBodyBudget: 760,
      isLivePreview: true
    });

    assert.ok(first.totalPages >= 3 && first.totalPages <= 10);
    for (let pass = 0; pass < 5; pass++) {
      const next = computeDeterministicCmPagination({
        lines,
        contentWidth: 760,
        fontSize: 15.5,
        lineHeight: 1.85,
        headerH: 0,
        pageBodyBudget: 760,
        isLivePreview: true
      });
      assert.deepEqual(next, first);
    }
  });

  it("handles 0-byte blank untitled notes cleanly without phantom breaks", () => {
    const plan = computeDeterministicCmPagination({
      lines: toLineRecords(""),
      contentWidth: 760,
      fontSize: 15.5,
      lineHeight: 1.85,
      headerH: 56,
      pageBodyBudget: 760,
      isLivePreview: true
    });

    assert.equal(plan.totalPages, 1);
    assert.deepEqual(plan.breaks, []);
    assert.ok(plan.trailingFillPx > 600);
  });

  it("never inserts a page break inside an atomic Live Preview GFM table and moves orphan heading with it", () => {
    const filler = Array.from(
      { length: 16 },
      (_, i) => `段落 ${i + 1}：普通正文内容占满当前页面上半部分。`
    );
    const table = [
      "| 审核红线 | 禁止写法 | 合规替代 | 风险原因 |",
      "| --- | --- | --- | --- |",
      "| 禁止裸 DOM | `document.createElement` | `createEl` | 审核机器人拦截且不支持多窗口 |",
      "| 禁止内联样式 | `el.style.width = ...` | `setCssProps` | 破坏主题覆盖能力与审核规则 |",
      "| 禁止裸 instanceof | `el instanceof HTMLElement` | `el.instanceOf(...)` | Pop-out 独立窗口 Realm 隔离 |",
      "| 禁止原生 fetch | `fetch(...)` | `requestUrl(...)` | 绕过 Obsidian 网络层易被拦截 |"
    ];
    const md = [...filler, "", "### 4.1 静态代码红线清单", "", ...table, "", "后续正文段落"].join(
      "\n"
    );
    const lines = toLineRecords(md);
    const headingLine = lines.find((l) => l.text.startsWith("### 4.1"))!;
    const tableStartLine = lines.find((l) => l.text.startsWith("| 审核红线"))!;
    const tableLastLine = lines.find((l) => l.text.startsWith("| 禁止原生 fetch"))!;

    const plan = computeDeterministicCmPagination({
      lines,
      contentWidth: 720,
      fontSize: 15.5,
      lineHeight: 1.85,
      headerH: 0,
      pageBodyBudget: 740,
      isLivePreview: true
    });

    assert.equal(plan.totalPages, 2);
    // Heading + blank line + indivisible table move together to Page 2 (break placed at headingLine.from)
    assert.equal(plan.breaks[0].pos, headingLine.from);
    // Strictly zero breaks inside table interior rows
    for (const br of plan.breaks) {
      assert.ok(
        br.pos <= tableStartLine.from || br.pos > tableLastLine.from,
        `Unexpected break inside table at pos ${br.pos}`
      );
    }
  });
});
