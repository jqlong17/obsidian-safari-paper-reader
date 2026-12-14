import esbuild from "esbuild";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import process from "process";

const testsDir = path.resolve("tests");
const testFiles = fs
  .readdirSync(testsDir)
  .filter((f) => f.endsWith(".test.ts"))
  .sort()
  .map((f) => path.join(testsDir, f));

if (testFiles.length === 0) {
  console.error("No *.test.ts files found in tests/");
  process.exit(1);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "spr-unit-tests-"));

try {
  await esbuild.build({
    entryPoints: testFiles,
    outdir: tmpDir,
    outExtension: { ".js": ".mjs" },
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    packages: "external",
    sourcemap: "inline",
    logLevel: "silent"
  });

  const compiledFiles = fs
    .readdirSync(tmpDir)
    .filter((f) => f.endsWith(".mjs"))
    .sort()
    .map((f) => path.join(tmpDir, f));

  const result = spawnSync(process.execPath, ["--test", ...compiledFiles], {
    stdio: "inherit"
  });

  process.exit(result.status ?? 1);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
