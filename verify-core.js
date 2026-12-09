"use strict";

const assert = require("node:assert/strict");
const core = require("./core.js");

function tab(id, url, extras = {}) {
  return { id, url, title: `Tab ${id}`, ...extras };
}

function expectThrows(callback, message) {
  assert.throws(callback, message);
}

function run() {
  assert.deepEqual(core.validateRuleInput("^https://example\\.com/"), { valid: true });
  assert.equal(core.validateRuleInput("[broken").valid, false);
  assert.equal(core.validateRuleInput("https://example.com", "ii").valid, false);
  assert.equal(core.validateRuleInput("", "").valid, false);

  const rules = core.normalizeRules([
    { id: "docs", pattern: "^https://docs\\.example\\.com/", flags: "i", enabled: true },
    { id: "off", pattern: "^https://off\\.example\\.com/", flags: "", enabled: false },
    { id: "invalid", pattern: "[", flags: "", enabled: true }
  ]);
  assert.equal(rules.length, 2, "不正なルールは通常の読み込み時に除外する");

  const classification = core.classifyTabs([
    tab(1, "https://docs.example.com/guide"),
    tab(2, "https://DOCS.EXAMPLE.COM/api"),
    tab(3, "https://off.example.com/"),
    tab(4, "chrome://settings/")
  ], rules);
  assert.deepEqual(classification.keep.map((item) => item.id), [1, 2]);
  assert.deepEqual(classification.close.map((item) => item.id), [3, 4]);
  assert.equal(classification.activeRuleCount, 1);

  const globalRules = [{ id: "search", pattern: "example", flags: "g", enabled: true }];
  const globalClassification = core.classifyTabs([
    tab(1, "https://example.test/a"),
    tab(2, "https://example.test/b")
  ], globalRules);
  assert.deepEqual(globalClassification.keep.map((item) => item.id), [1, 2], "g フラグ付き正規表現でも各タブを独立して評価する");

  const inverse = core.classifyTabs([
    tab(1, "https://docs.example.com/guide"),
    tab(2, "https://other.test/"),
    tab(3, "https://docs.example.com/pinned", { pinned: true })
  ], rules, { mode: "close-matching" });
  assert.deepEqual(inverse.keep.map((item) => item.id), [2, 3], "逆マッチでは一致しないタブを残す。ピン留めは保護する");
  assert.deepEqual(inverse.close.map((item) => item.id), [1]);

  const dedupe = core.classifyTabs([
    tab(1, "https://dup.test/a"),
    tab(2, "https://dup.test/a", { active: true }),
    tab(3, "https://dup.test/a#fragment")
  ], [], { mode: "dedupe-url" });
  assert.deepEqual(dedupe.keep.map((item) => item.id), [2, 3], "重複URLは完全一致だけを整理し、アクティブタブを残す");
  assert.deepEqual(dedupe.close.map((item) => item.id), [1]);

  const settings = core.normalizeSettings({
    mode: "close-matching",
    windowScope: "current",
    protectPinned: false,
    rules
  });
  assert.equal(settings.mode, "close-matching");
  assert.equal(settings.windowScope, "current");
  assert.equal(settings.protectPinned, false);

  const twoSets = core.normalizeSettings({
    ...settings,
    ruleSets: [
      { id: "work", name: "仕事用", rules },
      { id: "research", name: "調査用", rules: [] }
    ],
    activeRuleSetId: "research"
  });
  const switched = core.switchRuleSet(twoSets, "work");
  assert.deepEqual(switched.rules.map((rule) => rule.id), ["docs", "off"]);
  expectThrows(() => core.removeRuleSet(twoSets, "missing"), /見つかりません/);

  const exported = core.createExportPayload({ ...twoSets, activeRuleSetId: "work" });
  assert.equal(exported.version, 2);
  assert.equal(exported.settings.ruleSets.length, 2);
  const imported = core.parseImportedSettings(exported);
  assert.equal(imported.activeRuleSetId, "work");
  assert.equal(imported.rules.length, 2);

  const legacy = core.parseImportedSettings({
    format: "regex-tab-keeper",
    version: 1,
    settings: { enabled: false, rules }
  });
  assert.equal(legacy.enabled, false);

  const tabList = core.buildTabListExport([
    tab(1, "https://docs.example.com/guide?utm=1#top", { windowId: 5, pinned: true, active: true, index: 0 })
  ], { scope: "current", fields: ["title", "url", "windowId"], stripQueryAndFragment: true });
  assert.deepEqual(tabList.tabs[0], { title: "Tab 1", url: "https://docs.example.com/guide", windowId: 5 });
  assert.equal(tabList.version, 1);

  const history = core.appendHistoryEntry([], { status: "success", closedCount: 2, keptCount: 1 });
  assert.equal(history.length, 1);
  assert.equal(history[0].closedCount, 2);
  assert.equal(core.sanitizeHistory([{ bogus: true }]).length, 0);

  const validation = core.validateConfigPayload(exported);
  assert.equal(validation.valid, true);
  assert.equal(validation.enabledRuleCount, 1, "停止中のルールは有効件数に数えない");
  const dedupeValidation = core.validateConfigPayload({ settings: { enabled: true, mode: "dedupe-url", rules: [] } });
  assert.equal(dedupeValidation.valid, true, "重複整理モードはルール0件でも実行できる");
  assert.equal(core.validateConfigPayload({ settings: { enabled: true, rules: [] } }).valid, false);

  expectThrows(
    () => core.parseImportedSettings({ format: "other-extension", settings: { enabled: true, rules: [] } }),
    "別拡張機能の設定ファイルは拒否する"
  );
  expectThrows(
    () => core.parseImportedSettings({ settings: { enabled: true, rules: [{ pattern: "[", flags: "" }] } }),
    "壊れた正規表現を含む設定ファイルは拒否する"
  );
  expectThrows(
    () => core.parseImportedSettings({ settings: { enabled: true, rules: [{ pattern: "a", flags: "" }, { pattern: "b", flags: "" }], ruleSets: [
      { id: "a", name: "重複", rules: [] },
      { id: "b", name: "重複", rules: [] }
    ] } }),
    "重複したルールセット名は拒否する"
  );

  console.log("verify-core.js: all checks passed");
}

run();
