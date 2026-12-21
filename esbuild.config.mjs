import esbuild from "esbuild";
import fs from "fs";
import os from "os";
import path from "path";
import process from "process";

const prod = process.argv[2] === "production";
const stylesDir = path.resolve("src/styles");
const stylesOut = path.resolve("styles.css");

function loadLocalPluginDir() {
  if (process.env.OBSIDIAN_PLUGIN_DIR) {
    return process.env.OBSIDIAN_PLUGIN_DIR.trim();
  }
  const envFile = path.resolve(".env.local");
  if (!fs.existsSync(envFile)) return "";
  const lines = fs.readFileSync(envFile, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^OBSIDIAN_PLUGIN_DIR\s*=\s*(.*)$/);
    if (!match) continue;
    let val = match[1].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    return val.trim();
  }
  return "";
}

function resolvePluginDir() {
  const raw = loadLocalPluginDir();
  if (!raw) return "";
  if (raw.startsWith("~/")) {
    return path.join(os.homedir(), raw.slice(2));
  }
  return path.resolve(raw);
}

const syncTargetDir = resolvePluginDir();

function syncToVault(files = ["main.js", "manifest.json", "styles.css"]) {
  if (!syncTargetDir) return;
  try {
    fs.mkdirSync(syncTargetDir, { recursive: true });
    const copied = [];
    for (const file of files) {
      const src = path.resolve(file);
      if (!fs.existsSync(src)) continue;
      fs.copyFileSync(src, path.join(syncTargetDir, file));
      copied.push(file);
    }
    if (copied.length > 0) {
      console.log(`[sync] copied ${copied.join(", ")} -> ${syncTargetDir}`);
    }
  } catch (err) {
    console.error(`[sync] failed to copy to ${syncTargetDir}:`, err);
  }
}

function buildStyles() {
  if (!fs.existsSync(stylesDir)) return;
  const files = fs
    .readdirSync(stylesDir)
    .filter((f) => f.endsWith(".css"))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const combined =
    files
      .map((file) =>
        fs
          .readFileSync(path.join(stylesDir, file), "utf8")
          .replace(/\r\n?/g, "\n")
          .trimEnd()
      )
      .join("\n\n") + "\n";

  fs.writeFileSync(stylesOut, combined, "utf8");
}

buildStyles();

const syncPlugin = {
  name: "sync-to-obsidian-vault",
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length === 0) {
        syncToVault();
      }
    });
  }
};

const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr"
  ],
  format: "cjs",
  target: "es2020",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  outfile: "main.js",
  minify: prod,
  plugins: [syncPlugin]
});

if (prod) {
  await context.rebuild();
  process.exit(0);
} else {
  if (fs.existsSync(stylesDir)) {
    fs.watch(stylesDir, () => {
      try {
        buildStyles();
        syncToVault(["styles.css"]);
      } catch (err) {
        console.error("[styles] rebuild failed:", err);
      }
    });
  }
  await context.watch();
}
