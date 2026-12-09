"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const projectRoot = path.join(__dirname, "..");
const toolPath = path.join(projectRoot, "tools", "validate-config.js");

function runTool(file) {
  try {
    const stdout = execFileSync(process.execPath, [toolPath, file], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    });
    return { status: 0, output: stdout };
  } catch (error) {
    return { status: error.status || 1, output: `${error.stdout || ""}${error.stderr || ""}` };
  }
}

function writeTemp(name, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rtk-config-"));
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  return file;
}

test("validate-config accepts the example configuration", () => {
  const result = runTool(path.join(projectRoot, "config.example.json"));
  assert.equal(result.status, 0);
  assert.match(result.output, /^OK:/);
});

test("validate-config accepts a flat settings file without a version", () => {
  const file = writeTemp("flat.json", JSON.stringify({
    enabled: true,
    rules: [{ pattern: "^https://example\\.com/", flags: "i", enabled: true }]
  }));
  const result = runTool(file);
  assert.equal(result.status, 0);
  assert.match(result.output, /^OK:/);
});

test("validate-config rejects an invalid regular expression", () => {
  const file = writeTemp("broken.json", JSON.stringify({
    format: "regex-tab-keeper",
    version: 2,
    settings: { enabled: true, rules: [{ pattern: "[", flags: "" }] }
  }));
  const result = runTool(file);
  assert.equal(result.status, 1);
  assert.match(result.output, /エラー:/);
});

test("validate-config rejects a missing file", () => {
  const result = runTool(path.join(projectRoot, "does-not-exist.json"));
  assert.equal(result.status, 1);
  assert.match(result.output, /エラー:/);
});
