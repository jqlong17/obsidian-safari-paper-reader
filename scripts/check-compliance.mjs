import fs from "fs";
import path from "path";
import process from "process";

const srcDir = path.resolve("src");

const RULES = [
  {
    id: "no-document-create-element",
    regex: /\bdocument\.createElement\s*\(/g,
    message: "Use Obsidian createEl/createDiv/createSpan/createFragment instead of document.createElement."
  },
  {
    id: "no-static-style-assignment",
    regex: /\.style\.[a-zA-Z]+\s*=/g,
    message: "Use CSS classes or setCssProps() instead of direct .style.<prop> = assignments."
  },
  {
    id: "no-raw-dom-instanceof",
    regex: /\binstanceof\s+(?:HTML[A-Za-z]*Element|SVGElement|Node|Element)\b/g,
    message: "Use cross-window safe .instanceOf(...) instead of raw DOM instanceof."
  },
  {
    id: "no-raw-fetch",
    regex: /\b(?:window\.)?fetch\s*\(/g,
    message: "Use Obsidian requestUrl() instead of fetch()."
  },
  {
    id: "no-deprecated-tooltip",
    regex: /\bsetDynamicTooltip\s*\(/g,
    message: "setDynamicTooltip is deprecated in Obsidian."
  },
  {
    id: "no-unsafe-html-injection",
    regex: /\b(?:innerHTML|outerHTML)\s*=|\binsertAdjacentHTML\s*\(/g,
    message: "Avoid innerHTML/outerHTML/insertAdjacentHTML; build DOM via createEl/setText."
  },
  {
    id: "no-node-or-electron-imports",
    regex: /from\s+["'](?:fs|path|child_process|os|crypto|electron|node:[^"']+)["']/g,
    message: "Plugin declares isDesktopOnly: false; Node/Electron imports break mobile Obsidian."
  }
];

function collectTsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out.sort();
}

function checkSetCssPropsCustomVars(source, rel, violations) {
  const callRegex = /\.setCssProps\s*\(\s*\{/g;
  let match;
  while ((match = callRegex.exec(source)) !== null) {
    const braceStart = match.index + match[0].length - 1;
    let depth = 0;
    let i = braceStart;
    let quote = null;
    let escaped = false;
    let inLineComment = false;
    let inBlockComment = false;
    const entries = [];
    let currentKeyStart = braceStart + 1;
    let expectingKey = true;

    // Extract top-level property keys inside `{ ... }`
    for (; i < source.length; i++) {
      const ch = source[i];
      const next = source[i + 1];

      if (inLineComment) {
        if (ch === "\n") inLineComment = false;
        continue;
      }
      if (inBlockComment) {
        if (ch === "*" && next === "/") {
          inBlockComment = false;
          i++;
        }
        continue;
      }
      if (quote) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === quote) {
          quote = null;
        }
        continue;
      }

      if (ch === "/" && next === "/") {
        inLineComment = true;
        i++;
        continue;
      }
      if (ch === "/" && next === "*") {
        inBlockComment = true;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        continue;
      }

      if (ch === "{" || ch === "(" || ch === "[") {
        depth++;
      } else if (ch === "}" || ch === ")" || ch === "]") {
        depth--;
        if (depth === 0) break;
      } else if (depth === 1 && expectingKey && ch === ":") {
        const rawKey = source.slice(currentKeyStart, i).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "").trim();
        const keyOffset = currentKeyStart;
        if (rawKey) {
          const cleanKey = rawKey.replace(/^["']|["']$/g, "");
          entries.push({ key: cleanKey, offset: keyOffset });
        }
        expectingKey = false;
      } else if (depth === 1 && ch === ",") {
        currentKeyStart = i + 1;
        expectingKey = true;
      }
    }

    for (const entry of entries) {
      if (!entry.key.startsWith("--")) {
        const lineNum = source.slice(0, entry.offset).split(/\r?\n/).length;
        violations.push({
          file: rel,
          line: lineNum,
          rule: "no-static-setcssprops-key",
          message: `setCssProps() must only set CSS custom properties (--*), found "${entry.key}".`,
          snippet: entry.key
        });
      }
    }
  }
}

const files = collectTsFiles(srcDir);
const violations = [];

for (const filePath of files) {
  const rel = path.relative(process.cwd(), filePath);
  const source = fs.readFileSync(filePath, "utf8");
  const lines = source.split(/\r?\n/);

  checkSetCssPropsCustomVars(source, rel, violations);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;

    for (const rule of RULES) {
      rule.regex.lastIndex = 0;
      if (rule.regex.test(line)) {
        violations.push({
          file: rel,
          line: i + 1,
          rule: rule.id,
          message: rule.message,
          snippet: trimmed
        });
      }
    }
  }
}

// Verify manifest / package / versions / peerDependencies alignment
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const manifest = JSON.parse(fs.readFileSync("manifest.json", "utf8"));
const versions = JSON.parse(fs.readFileSync("versions.json", "utf8"));

if (pkg.version !== manifest.version) {
  violations.push({
    file: "manifest.json",
    line: 1,
    rule: "version-sync",
    message: `package.json (${pkg.version}) !== manifest.json (${manifest.version})`,
    snippet: ""
  });
}

if (!Object.prototype.hasOwnProperty.call(versions, manifest.version)) {
  violations.push({
    file: "versions.json",
    line: 1,
    rule: "versions-map-sync",
    message: `versions.json is missing mapping for version ${manifest.version}`,
    snippet: ""
  });
}

if (violations.length > 0) {
  console.error(`Obsidian compliance check FAILED (${violations.length} issue(s)):\n`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line} [${v.rule}] ${v.message}`);
    if (v.snippet) console.error(`    > ${v.snippet}`);
  }
  process.exit(1);
}

console.log(
  `Obsidian L0 compliance check PASSED (${files.length} TS files scanned, 0 redline violations, version ${manifest.version} aligned).`
);
