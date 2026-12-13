export interface TreeNode {
  label: string;
  sublabel?: string;
  detail?: string;
  comment?: string;
  isCodeLike: boolean;
  isFolderLike: boolean;
  children: TreeNode[];
}

export interface TreeSection {
  headerTitle?: string;
  headerMeta?: string;
  nodes: TreeNode[];
}

export interface ParsedTree {
  sections: TreeSection[];
}

export type TreeParseResult =
  | { kind: "tree"; tree: ParsedTree }
  | { kind: "fallback" }
  | { kind: "none" };

const CANDIDATE_LANGS = new Set([
  "",
  "none",
  "text",
  "txt",
  "plain",
  "plaintext",
  "tree",
  "ascii",
  "directory",
  "dir",
  "structure"
]);

// Matches a branch line: optional ancestor guides (│, |, spaces) + branch token (├──, └──, +--, `--, etc.) + content
const BRANCH_LINE_RE =
  /^([│┃|\s]*)(├──|├─|└──|└─|┣━━|┣━|┗━━|┗━|╰──|╰─|├|└|\+--|\|--|`--|\\--)[─━\-]*\s*(.+)$/;

// Box-drawing characters that indicate a closed box diagram / flowchart rather than a tree
const BOX_DIAGRAM_RE = /[┌┐┘╔╗╚╝═╦╩╬┼┬┴┤╭╮╯▲▼◄►]/;

// Lines composed solely of ancestor pipes/spaces (blank visual spacers inside trees)
const PIPE_ONLY_RE = /^[│┃|\s]*$/;

// Lines that look like hanging continuation lines under a branch (e.g. "│       more detail")
const CONTINUATION_LINE_RE = /^([│┃|\s]+)(\S.*)$/;

export function isTreeCandidateLanguage(lang: string | null): boolean {
  if (!lang) return true;
  return CANDIDATE_LANGS.has(lang.trim().toLowerCase());
}

export function parseTreeBlock(raw: string): TreeParseResult {
  const normalized = raw.replace(/\r\n?/g, "\n");
  const rawLines = normalized.split("\n");

  // Trim leading and trailing empty lines
  while (rawLines.length > 0 && rawLines[0].trim() === "") rawLines.shift();
  while (rawLines.length > 0 && rawLines[rawLines.length - 1].trim() === "") rawLines.pop();

  if (rawLines.length < 2) {
    return { kind: "none" };
  }

  // Classify every line first
  let branchCount = 0;
  let nonEmptyCount = 0;
  let boxDiagramHits = 0;

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    nonEmptyCount++;

    const strippedComment = stripTrailingComment(line).main;
    if (BOX_DIAGRAM_RE.test(strippedComment)) {
      boxDiagramHits++;
    }
    if (BRANCH_LINE_RE.test(line)) {
      branchCount++;
    }
  }

  // Reject closed box-drawing diagrams / flowcharts cleanly
  if (boxDiagramHits > 0) {
    return { kind: "none" };
  }

  // Not a tree at all
  if (branchCount === 0) {
    return { kind: "none" };
  }

  // Single branch line is too weak for full card conversion; use lightweight fallback
  if (branchCount < 2) {
    return { kind: "fallback" };
  }

  const sections: TreeSection[] = [];
  let currentSection: TreeSection | null = null;
  let stack: Array<{ indent: number; node: TreeNode }> = [];
  let lastNode: TreeNode | null = null;
  let recognizedCount = 0;

  const ensureSection = (): TreeSection => {
    if (!currentSection) {
      currentSection = { nodes: [] };
      sections.push(currentSection);
    }
    return currentSection;
  };

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const trimmed = line.trim();

    if (!trimmed || PIPE_ONLY_RE.test(line)) {
      continue;
    }

    const branchMatch = BRANCH_LINE_RE.exec(line);
    if (branchMatch) {
      recognizedCount++;
      const prefix = branchMatch[1];
      const content = branchMatch[3].trim();
      const indent = measureVisualIndent(prefix);
      const node = parseNodeContent(content);

      const section = ensureSection();
      while (stack.length > 0 && stack[stack.length - 1].indent >= indent) {
        stack.pop();
      }

      if (stack.length > 0) {
        stack[stack.length - 1].node.children.push(node);
      } else {
        section.nodes.push(node);
      }

      stack.push({ indent, node });
      lastNode = node;
      continue;
    }

    // Check if this is a root header line immediately followed by a depth-0 branch line
    const nextNonEmpty = findNextNonEmptyLine(rawLines, i + 1);
    const nextBranch = nextNonEmpty ? BRANCH_LINE_RE.exec(nextNonEmpty) : null;
    const isZeroIndent = measureVisualIndent(line.slice(0, line.length - line.trimStart().length)) === 0;

    if (isZeroIndent && nextBranch && measureVisualIndent(nextBranch[1]) === 0) {
      recognizedCount++;
      const header = parseRootHeader(trimmed);
      currentSection = {
        headerTitle: header.title,
        headerMeta: header.meta,
        nodes: []
      };
      sections.push(currentSection);
      stack = [];
      lastNode = null;
      continue;
    }

    // Check if this is a hanging continuation line belonging to the previous node
    const contMatch = CONTINUATION_LINE_RE.exec(line);
    if (contMatch && lastNode && measureVisualIndent(contMatch[1]) >= 2) {
      recognizedCount++;
      const extra = contMatch[2].trim();
      const cleanedExtra = extra.replace(/^#\s+/, "");
      if (lastNode.comment) {
        lastNode.comment = `${lastNode.comment} ${cleanedExtra}`;
      } else if (lastNode.detail) {
        lastNode.detail = `${lastNode.detail} ${cleanedExtra}`;
      } else {
        lastNode.comment = cleanedExtra;
      }
      continue;
    }

    // Unrecognized structural line → degrade cleanly to fallback if too many
  }

  const coverage = nonEmptyCount > 0 ? recognizedCount / nonEmptyCount : 0;
  const totalNodes = countAllNodes(sections);

  if (coverage < 0.88 || totalNodes < 2 || sections.every((s) => s.nodes.length === 0)) {
    return { kind: "fallback" };
  }

  // Final pass: mark branch parents cleanly (strip redundant trailing colon on parent labels)
  for (const section of sections) {
    finalizeNodes(section.nodes);
  }

  return { kind: "tree", tree: { sections } };
}

function findNextNonEmptyLine(lines: string[], startIndex: number): string | null {
  for (let i = startIndex; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed && !PIPE_ONLY_RE.test(lines[i])) {
      return lines[i];
    }
  }
  return null;
}

function measureVisualIndent(prefix: string): number {
  let col = 0;
  for (const ch of prefix) {
    col += ch === "\t" ? 4 : 1;
  }
  return col;
}

function stripTrailingComment(text: string): { main: string; comment?: string } {
  // Prefer explicit `# comment` separated by whitespace (avoids splitting C#, #123, URL#hash)
  const hashMatch = /^(.*?)\s+#\s+(.+)$/.exec(text);
  if (hashMatch && hashMatch[1].trim().length > 0) {
    return { main: hashMatch[1].trim(), comment: hashMatch[2].trim() };
  }

  // Support `// comment` separated by 2+ spaces (avoids splitting https://...)
  const slashMatch = /^(.*?)\s{2,}\/\/\s*(.+)$/.exec(text);
  if (slashMatch && slashMatch[1].trim().length > 0) {
    return { main: slashMatch[1].trim(), comment: slashMatch[2].trim() };
  }

  // Support `← note` or `— note` separated by 2+ spaces
  const arrowMatch = /^(.*?)\s{2,}(?:←|—|–)\s*(.+)$/.exec(text);
  if (arrowMatch && arrowMatch[1].trim().length > 0) {
    return { main: arrowMatch[1].trim(), comment: arrowMatch[2].trim() };
  }

  return { main: text.trim() };
}

function parseRootHeader(line: string): { title: string; meta?: string } {
  const { main, comment } = stripTrailingComment(line);
  if (comment) {
    return { title: main.replace(/[:：]\s*$/, ""), meta: comment };
  }

  // Split trailing parenthetical metadata, e.g. "PobBot 统一内核（pob-core，纯 Rust Workspace）"
  const parenMatch = /^(.+?)\s*[（(]([^()（）]+)[)）]\s*[:：]?$/.exec(main);
  if (parenMatch && parenMatch[1].trim().length > 0) {
    return { title: parenMatch[1].trim(), meta: parenMatch[2].trim() };
  }

  return { title: main.replace(/[:：]\s*$/, "") };
}

function parseNodeContent(content: string): TreeNode {
  const { main, comment } = stripTrailingComment(content);
  let label = main;
  let sublabel: string | undefined;
  let detail: string | undefined;

  // If there is no `#` comment, check for "Category：detail" (Chinese or spaced English colon)
  if (!comment) {
    const colonMatch = /^(.+?)(?:：|:\s+)(.+)$/.exec(main);
    if (colonMatch && colonMatch[1].trim().length > 0 && colonMatch[2].trim().length > 0) {
      // Avoid splitting URLs like https://... or Windows paths
      const lhs = colonMatch[1].trim();
      const rhs = colonMatch[2].trim();
      if (!/^https?$/i.test(lhs)) {
        label = lhs;
        detail = rhs;
      }
    }
  }

  // Extract trailing parenthetical sublabel on natural-language labels, e.g. "自研核心层（PobBot 护城河）"
  const cleanedLabel = label.replace(/[:：]\s*$/, "");
  const parenMatch = /^(.+?)\s*[（(]([^()（）]+)[)）]$/.exec(cleanedLabel);
  if (parenMatch && parenMatch[1].trim().length > 0 && !isPathOrCodeIdentifier(cleanedLabel)) {
    label = parenMatch[1].trim();
    sublabel = parenMatch[2].trim();
  } else {
    label = cleanedLabel;
  }

  const isFolderLike = label.endsWith("/");
  const isCodeLike = isPathOrCodeIdentifier(label);

  return {
    label,
    sublabel,
    detail,
    comment,
    isCodeLike,
    isFolderLike,
    children: []
  };
}

function isPathOrCodeIdentifier(text: string): boolean {
  if (!text) return false;
  // Contains CJK characters → natural-language label, not pure code identifier
  if (/[\u4e00-\u9fff]/.test(text)) {
    return false;
  }
  // File/folder paths, crate names, identifiers, or concise ASCII module names (<= 3 words)
  if (/[/.\\_\-:@]/.test(text)) {
    return true;
  }
  const words = text.trim().split(/\s+/);
  return words.length <= 2 && /^[A-Za-z0-9.+]+(\s+[A-Za-z0-9.+]+)?$/.test(text.trim());
}

function finalizeNodes(nodes: TreeNode[]): void {
  for (const node of nodes) {
    if (node.children.length > 0) {
      node.isFolderLike = true;
      finalizeNodes(node.children);
    }
  }
}

function countAllNodes(sections: TreeSection[]): number {
  let count = 0;
  const walk = (nodes: TreeNode[]) => {
    for (const n of nodes) {
      count++;
      walk(n.children);
    }
  };
  for (const s of sections) {
    walk(s.nodes);
  }
  return count;
}
