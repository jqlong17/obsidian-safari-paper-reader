import esbuild from "esbuild";
import fs from "fs";
import path from "path";
import process from "process";

const prod = process.argv[2] === "production";
const stylesDir = path.resolve("src/styles");
const stylesOut = path.resolve("styles.css");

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
  minify: prod
});

if (prod) {
  await context.rebuild();
  process.exit(0);
} else {
  if (fs.existsSync(stylesDir)) {
    fs.watch(stylesDir, () => {
      try {
        buildStyles();
      } catch (err) {
        console.error("[styles] rebuild failed:", err);
      }
    });
  }
  await context.watch();
}
