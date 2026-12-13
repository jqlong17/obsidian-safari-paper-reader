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
  /^([│┃|\s]*(?:├──|├─|└──|└─|┣━━|┣━|┗━━|┗━|╰──|╰─|├|└|\+--|\|--|`--|\\--)[─━\-]*\s*)(.*)$/;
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

    const hostEl = document.createElement("div");
    hostEl.className = parsed.kind === "tree" ? "spr-tree-host" : "spr-tree-host is-fallback";

    const cardEl = renderTreeCardElement(parsed, raw, {
      onRawClick: () => hostEl.addClass("is-raw")
    });
    if (!cardEl) continue;

    const rawWrapEl = document.createElement("div");
    rawWrapEl.className = "spr-tree-raw";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "spr-tree-btn spr-tree-back-btn";
    backBtn.setAttribute("aria-label", "Switch back to tree view");
    backBtn.textContent = "Tree";
    backBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      hostEl.removeClass("is-raw");
    });

    parent.insertBefore(hostEl, preEl);
    rawWrapEl.appendChild(backBtn);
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
  const cardEl = document.createElement("div");
  cardEl.className = "spr-tree-card";

  cardEl.appendChild(buildToolbar(raw, options));

  tree.sections.forEach((section, idx) => {
    const sectionEl = buildTreeSection(section, idx > 0);
    cardEl.appendChild(sectionEl);
  });

  return cardEl;
}

function buildTreeSection(section: TreeSection, hasDividerAbove: boolean): HTMLDivElement {
  const sectionEl = document.createElement("div");
  sectionEl.className = hasDividerAbove ? "spr-tree-section has-top-divider" : "spr-tree-section";

  if (section.headerTitle) {
    const headerEl = document.createElement("div");
    headerEl.className = "spr-tree-header";

    const titleEl = document.createElement("span");
    titleEl.className = isCodeLikeText(section.headerTitle)
      ? "spr-tree-root-title is-code"
      : "spr-tree-root-title";
    titleEl.textContent = section.headerTitle;
    headerEl.appendChild(titleEl);

    if (section.headerMeta) {
      const metaEl = document.createElement("span");
      metaEl.className = "spr-tree-root-meta";
      metaEl.textContent = section.headerMeta;
      headerEl.appendChild(metaEl);
    }

    sectionEl.appendChild(headerEl);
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
  const listEl = document.createElement("ul");
  listEl.className = isRootList
    ? hasHeader
      ? "spr-tree-list is-root has-header"
      : "spr-tree-list is-root"
    : "spr-tree-list is-nested";

  // Align sibling `# comment` columns cleanly when multiple siblings carry comments
  const labelCh = computeSiblingLabelColumnCh(nodes);
  if (labelCh > 0) {
    listEl.style.setProperty("--spr-tree-label-ch", `${labelCh}ch`);
  }

  for (const node of nodes) {
    const itemEl = document.createElement("li");
    itemEl.className = node.children.length > 0 ? "spr-tree-item is-branch" : "spr-tree-item is-leaf";

    const rowEl = document.createElement("div");
    rowEl.className = node.comment ? "spr-tree-row has-comment" : "spr-tree-row";

    const leadEl = document.createElement("span");
    leadEl.className = "spr-tree-lead";

    const labelEl = document.createElement("span");
    const labelClasses = ["spr-tree-label"];
    if (node.isCodeLike) labelClasses.push("is-code");
    if (node.isFolderLike || node.children.length > 0) labelClasses.push("is-branch");
    labelEl.className = labelClasses.join(" ");
    labelEl.textContent = node.label;
    leadEl.appendChild(labelEl);

    if (node.sublabel) {
      const subEl = document.createElement("span");
      subEl.className = "spr-tree-sublabel";
      subEl.textContent = node.sublabel;
      leadEl.appendChild(subEl);
    }

    if (node.detail) {
      const sepEl = document.createElement("span");
      sepEl.className = "spr-tree-sep";
      sepEl.textContent = "·";
      leadEl.appendChild(sepEl);

      const detailEl = document.createElement("span");
      detailEl.className = isCodeLikeText(node.detail)
        ? "spr-tree-detail is-code"
        : "spr-tree-detail";
      detailEl.textContent = node.detail;
      leadEl.appendChild(detailEl);
    }

    rowEl.appendChild(leadEl);

    if (node.comment) {
      const commentEl = document.createElement("span");
      commentEl.className = "spr-tree-comment";
      commentEl.textContent = node.comment;
      rowEl.appendChild(commentEl);
    }

    itemEl.appendChild(rowEl);

    if (node.children.length > 0) {
      itemEl.appendChild(buildNodeList(node.children, false, false));
    }

    listEl.appendChild(itemEl);
  }

  return listEl;
}

function buildFallbackCard(raw: string, options: TreeCardRenderOptions): HTMLDivElement {
  const cardEl = document.createElement("div");
  cardEl.className = "spr-tree-card is-fallback-card";
  cardEl.appendChild(buildToolbar(raw, options));

  const preEl = document.createElement("pre");
  preEl.className = "spr-tree-fallback-pre";

  const codeEl = document.createElement("code");
  codeEl.className = "spr-tree-fallback-code";

  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  lines.forEach((line, idx) => {
    const lineEl = document.createElement("span");
    lineEl.className = "spr-tree-fb-line";

    const branchMatch = FALLBACK_BRANCH_RE.exec(line);
    if (branchMatch) {
      const guideEl = document.createElement("span");
      guideEl.className = "spr-tree-fb-guide";
      guideEl.textContent = branchMatch[1];
      lineEl.appendChild(guideEl);

      appendCommentSplitLine(lineEl, branchMatch[2], false);
    } else {
      appendCommentSplitLine(lineEl, line, idx === 0);
    }

    codeEl.appendChild(lineEl);
    if (idx < lines.length - 1) {
      codeEl.appendChild(document.createTextNode("\n"));
    }
  });

  preEl.appendChild(codeEl);
  cardEl.appendChild(preEl);
  return cardEl;
}

function appendCommentSplitLine(container: HTMLElement, text: string, isRootLine: boolean): void {
  const commentMatch = FALLBACK_COMMENT_RE.exec(text);
  if (commentMatch) {
    const mainEl = document.createElement("span");
    mainEl.className = isRootLine ? "spr-tree-fb-root" : "spr-tree-fb-label";
    mainEl.textContent = commentMatch[1];
    container.appendChild(mainEl);

    const cmtEl = document.createElement("span");
    cmtEl.className = "spr-tree-fb-comment";
    cmtEl.textContent = commentMatch[2];
    container.appendChild(cmtEl);
  } else {
    const mainEl = document.createElement("span");
    mainEl.className = isRootLine ? "spr-tree-fb-root" : "spr-tree-fb-label";
    mainEl.textContent = text;
    container.appendChild(mainEl);
  }
}

function buildToolbar(raw: string, options: TreeCardRenderOptions): HTMLDivElement {
  const toolbarEl = document.createElement("div");
  toolbarEl.className = "spr-tree-toolbar";

  const rawBtn = document.createElement("button");
  rawBtn.type = "button";
  rawBtn.className = "spr-tree-btn";
  rawBtn.setAttribute("aria-label", options.rawButtonLabel ?? "View raw text");
  rawBtn.textContent = options.rawButtonLabel ?? "Raw";
  rawBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    options.onRawClick();
  });

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "spr-tree-btn spr-tree-copy-btn";
  copyBtn.setAttribute("aria-label", "Copy raw text");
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
