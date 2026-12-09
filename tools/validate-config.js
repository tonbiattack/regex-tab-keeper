"use strict";

const fs = require("node:fs");
const path = require("node:path");
const core = require("../core.js");

function main() {
  const fileArg = process.argv[2];
  if (!fileArg) {
    console.error("使い方: node tools/validate-config.js <設定JSONファイル>");
    process.exit(2);
  }

  const filePath = path.resolve(fileArg);
  let text;
  try {
    const stats = fs.statSync(filePath);
    if (stats.size > core.MAX_CONFIG_BYTES) {
      console.error(`エラー: 設定ファイルが大きすぎます。${core.MAX_CONFIG_BYTES} バイト以下にしてください。`);
      process.exit(1);
    }
    text = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    console.error(`エラー: 設定ファイルを読み込めません: ${error instanceof Error ? error.message : "不明なエラー"}`);
    process.exit(1);
  }

  let payload;
  try {
    payload = JSON.parse(text);
  } catch (error) {
    console.error(`エラー: JSONとして読み込めません: ${error instanceof Error ? error.message : "不明なエラー"}`);
    process.exit(1);
  }

  const result = core.validateConfigPayload(payload);
  for (const warning of result.warnings) {
    console.warn(`警告: ${warning}`);
  }
  if (!result.valid || !result.settings) {
    for (const message of result.errors) {
      console.error(`エラー: ${message}`);
    }
    process.exit(1);
  }

  const settings = result.settings;
  console.log(
    `OK: ${fileArg}（ルール ${settings.rules.length} 件、有効 ${result.enabledRuleCount} 件、モード ${settings.mode}、対象範囲 ${settings.windowScope}）`
  );
}

main();
