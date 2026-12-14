import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isTreeCandidateLanguage, parseTreeBlock } from "../src/treeParser";

describe("isTreeCandidateLanguage", () => {
  it("accepts plain/tree/empty languages and rejects real programming languages", () => {
    assert.equal(isTreeCandidateLanguage(null), true);
    assert.equal(isTreeCandidateLanguage(""), true);
    assert.equal(isTreeCandidateLanguage("text"), true);
    assert.equal(isTreeCandidateLanguage("TREE"), true);
    assert.equal(isTreeCandidateLanguage("ascii"), true);

    assert.equal(isTreeCandidateLanguage("typescript"), false);
    assert.equal(isTreeCandidateLanguage("python"), false);
    assert.equal(isTreeCandidateLanguage("mermaid"), false);
    assert.equal(isTreeCandidateLanguage("json"), false);
  });
});

describe("parseTreeBlock", () => {
  it("parses hierarchical Unicode directory trees with headers, comments, and nesting", () => {
    const raw = [
      "safari-paper-reader（Obsidian 插件）",
      "├── src/  # 核心源码目录",
      "│   ├── main.ts  // 入口文件",
      "│   └── sheetMetrics.ts  ← 分页几何计算",
      "└── styles.css  # 生成后的样式表"
    ].join("\n");

    const res = parseTreeBlock(raw);
    assert.equal(res.kind, "tree");
    if (res.kind !== "tree") return;

    assert.equal(res.tree.sections.length, 1);
    const sec = res.tree.sections[0];
    assert.equal(sec.headerTitle, "safari-paper-reader");
    assert.equal(sec.headerMeta, "Obsidian 插件");
    assert.equal(sec.nodes.length, 2);

    const srcNode = sec.nodes[0];
    assert.equal(srcNode.label, "src/");
    assert.equal(srcNode.comment, "核心源码目录");
    assert.equal(srcNode.isFolderLike, true);
    assert.equal(srcNode.children.length, 2);
    assert.equal(srcNode.children[0].label, "main.ts");
    assert.equal(srcNode.children[0].comment, "入口文件");
    assert.equal(srcNode.children[1].label, "sheetMetrics.ts");
    assert.equal(srcNode.children[1].comment, "分页几何计算");
  });

  it("parses ASCII trees and natural-language Chinese colon details", () => {
    const raw = [
      "项目结构",
      "+-- 核心层：负责状态与持久化",
      "`-- 表现层（UI）：负责纸张渲染"
    ].join("\n");

    const res = parseTreeBlock(raw);
    assert.equal(res.kind, "tree");
    if (res.kind !== "tree") return;

    const nodes = res.tree.sections[0].nodes;
    assert.equal(nodes.length, 2);
    assert.equal(nodes[0].label, "核心层");
    assert.equal(nodes[0].detail, "负责状态与持久化");
    assert.equal(nodes[1].label, "表现层");
    assert.equal(nodes[1].sublabel, "UI");
    assert.equal(nodes[1].detail, "负责纸张渲染");
  });

  it("rejects closed box-drawing flowcharts cleanly", () => {
    const box = [
      "┌──────────┐     ┌──────────┐",
      "│  Client  │ ──▶ │  Server  │",
      "└──────────┘     └──────────┘"
    ].join("\n");

    assert.deepEqual(parseTreeBlock(box), { kind: "none" });
  });

  it("returns fallback for single-branch snippets and none for plain prose", () => {
    assert.deepEqual(parseTreeBlock("root/\n└── only-child.ts"), { kind: "fallback" });
    assert.deepEqual(parseTreeBlock("Just two lines\nof ordinary text"), { kind: "none" });
  });
});
