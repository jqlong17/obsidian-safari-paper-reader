import { setIcon } from "obsidian";
import {
  ParsedTree,
  TreeNode,
  TreeParseResult,
  TreeSection,
  isTreeCandidateLanguage,
  parseTreeBlock
} from "./treeParser";

export interface TreeCardRenderOptions {
  rawButtonLabel?: string;
  onRawClick: () => void;
}

const PROCESSED_ATTR = "data-spr-tree-processed";
const FALLBACK_BRANCH_RE =
  /^([│┃|\s]*(?:├──|├─|└──|└─|┣━━|┣━|┗━━|┗━|╰──|╰─|├|└|\+--|\|--|`--|\\--)[─━-]*\s*)(.*)$/;
const FALLBACK_COMMENT_RE = /^(.*?)(\s+#\s+.+)$/;

export function enhanceTreeBlocksInContainer(container: HTMLElement): void {
  const preNodes = Array.from(container.querySelectorAll<HTMLPreElement>("pre"));

  for (const preEl of preNodes) {
    if (preEl.getAttribute(PROCESSED_ATTR) === "1") continue;
    if (preEl.closest(".spr-tree-host")) continue;

    const codeEl = preEl.querySelector<HTMLElement>(":scope > code");
    if (!codeEl) continue;

    preEl.setAttribute(PROCESSED_ATTR, "1");

    const lang = extractCodeLanguage(codeEl, preEl);
    if (!isTreeCandidateLanguage(lang)) continue;

    const raw = codeEl.textContent ?? "";
    const parsed = parseTreeBlock(raw);
    if (parsed.kind === "none") continue;

    const parent = preEl.parentNode;
    if (!parent) continue;

    const hostEl = createDiv({
      cls: parsed.kind === "tree" ? "spr-tree-host" : "spr-tree-host is-fallback"
    });

    const cardEl = renderTreeCardElement(parsed, raw, {
      onRawClick: () => hostEl.addClass("is-raw")
    });
    if (!cardEl) continue;

    const rawWrapEl = createDiv({ cls: "spr-tree-raw" });

    const backBtn = rawWrapEl.createEl("button", {
      type: "button",
      cls: "spr-tree-btn spr-tree-back-btn",
      text: "Tree",
      attr: { "aria-label": "Switch back to tree view" }
    });
    backBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      hostEl.removeClass("is-raw");
    });

    parent.insertBefore(hostEl, preEl);
    rawWrapEl.appendChild(preEl);
    hostEl.appendChild(cardEl);
    hostEl.appendChild(rawWrapEl);
  }
}

function extractCodeLanguage(codeEl: HTMLElement, preEl: HTMLElement): string | null {
  const combined = `${codeEl.className} ${preEl.className}`;
  const match = /\blanguage-([A-Za-z0-9_+-]+)\b/.exec(combined);
  return match ? match[1] : null;
}

export function renderTreeCardElement(
  parsed: TreeParseResult,
  raw: string,
  options: TreeCardRenderOptions
): HTMLDivElement | null {
  if (parsed.kind === "tree") {
    return buildTreeCard(parsed.tree, raw, options);
  }
  if (parsed.kind === "fallback") {
    return buildFallbackCard(raw, options);
  }
  return null;
}

function buildTreeCard(
  tree: ParsedTree,
  raw: string,
  options: TreeCardRenderOptions
): HTMLDivElement {
  const cardEl = createDiv({ cls: "spr-tree-card" });

  cardEl.appendChild(buildToolbar(raw, options));

  tree.sections.forEach((section, idx) => {
    const sectionEl = buildTreeSection(section, idx > 0);
    cardEl.appendChild(sectionEl);
  });

  return cardEl;
}

function buildTreeSection(section: TreeSection, hasDividerAbove: boolean): HTMLDivElement {
  const sectionEl = createDiv({
    cls: hasDividerAbove ? "spr-tree-section has-top-divider" : "spr-tree-section"
  });

  if (section.headerTitle) {
    const headerEl = sectionEl.createDiv({ cls: "spr-tree-header" });
    headerEl.createSpan({
      cls: isCodeLikeText(section.headerTitle)
        ? "spr-tree-root-title is-code"
        : "spr-tree-root-title",
      text: section.headerTitle
    });

    if (section.headerMeta) {
      headerEl.createSpan({
        cls: "spr-tree-root-meta",
        text: section.headerMeta
      });
    }
  }

  const listEl = buildNodeList(section.nodes, true, Boolean(section.headerTitle));
  sectionEl.appendChild(listEl);

  return sectionEl;
}

function buildNodeList(
  nodes: TreeNode[],
  isRootList: boolean,
  hasHeader: boolean
): HTMLUListElement {
  const listEl = createEl("ul", {
    cls: isRootList
      ? hasHeader
        ? "spr-tree-list is-root has-header"
        : "spr-tree-list is-root"
      : "spr-tree-list is-nested"
  });

  // Align sibling `# comment` columns cleanly when multiple siblings carry comments
  const labelCh = computeSiblingLabelColumnCh(nodes);
  if (labelCh > 0) {
    listEl.setCssProps({ "--spr-tree-label-ch": `${labelCh}ch` });
  }

  for (const node of nodes) {
    const itemEl = listEl.createEl("li", {
      cls: node.children.length > 0 ? "spr-tree-item is-branch" : "spr-tree-item is-leaf"
    });

    const rowEl = itemEl.createDiv({
      cls: node.comment ? "spr-tree-row has-comment" : "spr-tree-row"
    });

    const leadEl = rowEl.createSpan({ cls: "spr-tree-lead" });

    const labelClasses = ["spr-tree-label"];
    if (node.isCodeLike) labelClasses.push("is-code");
    if (node.isFolderLike || node.children.length > 0) labelClasses.push("is-branch");
    leadEl.createSpan({
      cls: labelClasses.join(" "),
      text: node.label
    });

    if (node.sublabel) {
      leadEl.createSpan({
        cls: "spr-tree-sublabel",
        text: node.sublabel
      });
    }

    if (node.detail) {
      leadEl.createSpan({ cls: "spr-tree-sep", text: "·" });
      leadEl.createSpan({
        cls: isCodeLikeText(node.detail)
          ? "spr-tree-detail is-code"
          : "spr-tree-detail",
        text: node.detail
      });
    }

    if (node.comment) {
      rowEl.createSpan({
        cls: "spr-tree-comment",
        text: node.comment
      });
    }

    if (node.children.length > 0) {
      itemEl.appendChild(buildNodeList(node.children, false, false));
    }
  }

  return listEl;
}

function buildFallbackCard(raw: string, options: TreeCardRenderOptions): HTMLDivElement {
  const cardEl = createDiv({ cls: "spr-tree-card is-fallback-card" });
  cardEl.appendChild(buildToolbar(raw, options));

  const preEl = cardEl.createEl("pre", { cls: "spr-tree-fallback-pre" });
  const codeEl = preEl.createEl("code", { cls: "spr-tree-fallback-code" });

  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  lines.forEach((line, idx) => {
    const lineEl = codeEl.createSpan({ cls: "spr-tree-fb-line" });

    const branchMatch = FALLBACK_BRANCH_RE.exec(line);
    if (branchMatch) {
      lineEl.createSpan({ cls: "spr-tree-fb-guide", text: branchMatch[1] });
      appendCommentSplitLine(lineEl, branchMatch[2], false);
    } else {
      appendCommentSplitLine(lineEl, line, idx === 0);
    }

    if (idx < lines.length - 1) {
      codeEl.appendText("\n");
    }
  });

  return cardEl;
}

function appendCommentSplitLine(container: HTMLElement, text: string, isRootLine: boolean): void {
  const commentMatch = FALLBACK_COMMENT_RE.exec(text);
  if (commentMatch) {
    container.createSpan({
      cls: isRootLine ? "spr-tree-fb-root" : "spr-tree-fb-label",
      text: commentMatch[1]
    });
    container.createSpan({
      cls: "spr-tree-fb-comment",
      text: commentMatch[2]
    });
  } else {
    container.createSpan({
      cls: isRootLine ? "spr-tree-fb-root" : "spr-tree-fb-label",
      text
    });
  }
}

function buildToolbar(raw: string, options: TreeCardRenderOptions): HTMLDivElement {
  const toolbarEl = createDiv({ cls: "spr-tree-toolbar" });

  const rawBtn = toolbarEl.createEl("button", {
    type: "button",
    cls: "spr-tree-btn",
    text: options.rawButtonLabel ?? "Raw",
    attr: { "aria-label": options.rawButtonLabel ?? "View raw text" }
  });
  rawBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    options.onRawClick();
  });

  const copyBtn = toolbarEl.createEl("button", {
    type: "button",
    cls: "spr-tree-btn spr-tree-copy-btn",
    attr: { "aria-label": "Copy raw text" }
  });
  setIcon(copyBtn, "copy");

  copyBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    void navigator.clipboard?.writeText(raw.trimEnd()).then(() => {
      copyBtn.addClass("is-copied");
      setIcon(copyBtn, "check");
      window.setTimeout(() => {
        copyBtn.removeClass("is-copied");
        setIcon(copyBtn, "copy");
      }, 1200);
    });
  });

  toolbarEl.appendChild(rawBtn);
  toolbarEl.appendChild(copyBtn);
  return toolbarEl;
}

function computeSiblingLabelColumnCh(nodes: TreeNode[]): number {
  let maxCh = 0;
  let commentedCount = 0;

  for (const node of nodes) {
    if (!node.comment) continue;
    commentedCount++;
    const visualLen = estimateVisualCh(node.label) + (node.sublabel ? estimateVisualCh(node.sublabel) + 2 : 0);
    if (visualLen > maxCh) {
      maxCh = visualLen;
    }
  }

  if (commentedCount === 0) return 0;
  return Math.max(10, Math.min(26, Math.ceil(maxCh) + 2));
}

function estimateVisualCh(text: string): number {
  let ch = 0;
  for (const char of text) {
    ch += /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(char) ? 1.85 : 1;
  }
  return ch;
}

function isCodeLikeText(text: string): boolean {
  if (!text) return false;
  if (/[\u4e00-\u9fff]/.test(text)) return false;
  return /[/.\\_\-+:@]/.test(text);
}
