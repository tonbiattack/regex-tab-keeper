"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const core = require("../core.js");

function tab(id, url, extras = {}) {
  return { id, url, title: `Tab ${id}`, ...extras };
}

test("validates patterns, flags, and input limits", () => {
  assert.deepEqual(core.validateRuleInput("^https://example\\.com/"), { valid: true });
  assert.equal(core.validateRuleInput("[broken").valid, false);
  assert.equal(core.validateRuleInput("https://example.com", "ii").valid, false);
  assert.equal(core.validateRuleInput("https://example.com", "q").valid, false);
  assert.equal(core.validateRuleInput("", "").valid, false);
  assert.equal(core.validateRuleInput("a".repeat(core.MAX_PATTERN_LENGTH + 1)).valid, false);
});

test("normalizes stored rules and skips malformed values outside strict imports", () => {
  const rules = core.normalizeRules([
    { id: "docs", pattern: " ^https://docs\\.example\\.com/ ", flags: " i ", enabled: true },
    { id: "off", pattern: "^https://off\\.example\\.com/", flags: "", enabled: false },
    { id: "invalid", pattern: "[", flags: "", enabled: true },
    null
  ]);

  assert.deepEqual(rules.map(({ id, pattern, flags, enabled }) => ({ id, pattern, flags, enabled })), [
    { id: "docs", pattern: "^https://docs\\.example\\.com/", flags: "i", enabled: true },
    { id: "off", pattern: "^https://off\\.example\\.com/", flags: "", enabled: false }
  ]);
});

test("classifies tabs independently, including global regexes and pending URLs", () => {
  const rules = [
    { id: "docs", pattern: "^https://docs\\.example\\.com/", flags: "i", enabled: true },
    { id: "off", pattern: "^https://off\\.example\\.com/", flags: "", enabled: false }
  ];
  const classification = core.classifyTabs([
    tab(1, "https://docs.example.com/guide"),
    tab(2, "https://DOCS.EXAMPLE.COM/api"),
    tab(3, "https://off.example.com/"),
    tab(4, "", { pendingUrl: "https://docs.example.com/loading" }),
    tab(5, "chrome://settings/")
  ], rules);

  assert.deepEqual(classification.keep.map((item) => item.id), [1, 2, 4]);
  assert.deepEqual(classification.close.map((item) => item.id), [3, 5]);
  assert.equal(classification.activeRuleCount, 1);

  const globalClassification = core.classifyTabs([
    tab(1, "https://example.test/a"),
    tab(2, "https://example.test/b")
  ], [{ id: "search", pattern: "example", flags: "g", enabled: true }]);
  assert.deepEqual(globalClassification.keep.map((item) => item.id), [1, 2]);
});

test("close-matching mode inverts the decision and still protects pinned tabs", () => {
  const rules = [{ id: "bad", pattern: "^https://bad\\.test/", flags: "", enabled: true }];
  const classification = core.classifyTabs([
    tab(1, "https://bad.test/a"),
    tab(2, "https://good.test/"),
    tab(3, "https://bad.test/pinned", { pinned: true })
  ], rules, { mode: "close-matching" });

  assert.deepEqual(classification.keep.map((item) => item.id), [2, 3]);
  assert.deepEqual(classification.close.map((item) => item.id), [1]);

  const unprotected = core.classifyTabs([
    tab(1, "https://bad.test/pinned", { pinned: true })
  ], rules, { mode: "close-matching", protectPinned: false });
  assert.deepEqual(unprotected.close.map((item) => item.id), [1]);
});

test("dedupe mode keeps one tab per exact URL and preserves pinned tabs", () => {
  const duplicates = [
    tab(1, "https://dup.test/a"),
    tab(2, "https://dup.test/a", { active: true }),
    tab(3, "https://dup.test/a#fragment")
  ];
  const classification = core.classifyTabs(duplicates, [], { mode: "dedupe-url" });
  assert.deepEqual(classification.keep.map((item) => item.id), [2, 3]);
  assert.deepEqual(classification.close.map((item) => item.id), [1]);
  assert.equal(classification.activeRuleCount, 0);

  const withPinned = core.classifyTabs([
    ...duplicates,
    tab(4, "https://dup.test/a", { pinned: true })
  ], [], { mode: "dedupe-url" });
  assert.deepEqual(withPinned.keep.map((item) => item.id), [3, 4]);
  assert.deepEqual(withPinned.close.map((item) => item.id), [1, 2]);
});

test("testUrlAgainstRules explains each rule and the mode decision", () => {
  const rules = [
    { id: "match", pattern: "example", flags: "", enabled: true },
    { id: "off", pattern: "example", flags: "", enabled: false },
    { id: "broken", pattern: "[", flags: "", enabled: true }
  ];
  const result = core.testUrlAgainstRules("https://example.test/", rules);
  assert.equal(result.matched, true);
  assert.equal(result.wouldKeep, true);
  assert.deepEqual(result.results.map((item) => item.status), ["match", "disabled", "invalid"]);

  assert.equal(core.testUrlAgainstRules("https://example.test/", rules, { mode: "close-matching" }).wouldKeep, false);
  assert.equal(core.testUrlAgainstRules("https://example.test/", rules, { mode: "dedupe-url" }).wouldKeep, null);
  assert.equal(core.testUrlAgainstRules("https://example.test/", [], { mode: "keep-matching" }).wouldKeep, null);
});

test("ships initial rules for common sites and matches their URLs", () => {
  const defaults = core.DEFAULT_SETTINGS.rules;
  assert.equal(defaults.length, core.DEFAULT_SITE_RULES.length);
  assert.ok(defaults.length >= 10, "よく使うサイトをある程度登録しておく");

  const urls = [
    "https://github.com/tonbiattack/regex-tab-keeper",
    "https://docs.google.com/document/d/abc",
    "https://mail.google.com/mail/u/0/",
    "https://www.notion.so/workspace",
    "https://app.slack.com/client/T1",
    "https://www.youtube.com/watch?v=1",
    "https://x.com/home",
    "https://qiita.com/teni2/items/1",
    "https://zenn.dev/teni2",
    "https://www.amazon.co.jp/dp/B0",
    "https://chatgpt.com/",
    "https://claude.ai/chat",
    "https://chat.deepseek.com/"
  ];
  for (const url of urls) {
    assert.equal(core.testUrlAgainstRules(url, defaults).wouldKeep, true, url);
  }
  assert.equal(core.testUrlAgainstRules("https://evilgithub.com/", defaults).wouldKeep, false);
  assert.equal(core.testUrlAgainstRules("https://example.com/", defaults).wouldKeep, false);
});

test("applies default sites to empty storage but keeps explicit empty rules", () => {
  const empty = core.applyDefaults({});
  assert.equal(empty.rules.length, core.DEFAULT_SITE_RULES.length);
  assert.deepEqual(empty.rules.map((rule) => rule.id), core.DEFAULT_SITE_RULES.map((rule) => rule.id));
  assert.equal(empty.ruleSets.length, 1);

  const cleared = core.applyDefaults({ rules: [], ruleSets: [] });
  assert.equal(cleared.rules.length, 0, "明示的な空ルールは既定値で上書きしない");

  const importedEmpty = core.applyDefaults(core.normalizeSettings({
    enabled: true,
    rules: [],
    ruleSets: [{ id: "empty", name: "空", rules: [] }],
    activeRuleSetId: "empty"
  }));
  assert.equal(importedEmpty.rules.length, 0);
});

test("rule set operations rename, duplicate, switch, and never remove the last set", () => {
  const base = core.normalizeSettings({
    rules: [{ id: "keep", pattern: "example", flags: "", enabled: true }]
  });
  assert.equal(base.ruleSets.length, 1);

  const renamed = core.renameRuleSet(base.ruleSets[0], " 仕事用 ");
  assert.equal(renamed.name, "仕事用");

  const duplicate = core.duplicateRuleSet(base.ruleSets[0], "複製");
  assert.equal(duplicate.name, "複製");
  assert.deepEqual(duplicate.rules.map((rule) => rule.id), ["keep"]);

  const twoSets = core.normalizeSettings({
    ...base,
    ruleSets: [base.ruleSets[0], duplicate]
  });
  const switched = core.switchRuleSet(twoSets, duplicate.id);
  assert.equal(switched.activeRuleSetId, duplicate.id);
  assert.deepEqual(switched.rules.map((rule) => rule.id), ["keep"]);

  assert.equal(core.switchRuleSet(twoSets, "missing"), null);
  assert.throws(() => core.removeRuleSet(base, base.ruleSets[0].id), /最低1件/);
  const removed = core.removeRuleSet(twoSets, duplicate.id);
  assert.equal(removed.ruleSets.length, 1);

  const edited = core.updateActiveRuleSetRules(twoSets, [
    { id: "keep", pattern: "updated", flags: "i", enabled: true },
    { id: "added", pattern: "added", flags: "", enabled: true }
  ]);
  assert.equal(edited.rules.length, 2);
  assert.equal(edited.ruleSets.find((set) => set.id === edited.activeRuleSetId).rules.length, 2, "使用中ルールセットの実体も更新する");
  assert.equal(edited.ruleSets.find((set) => set.id !== edited.activeRuleSetId).rules.length, 1, "他のルールセットは変更しない");
});

test("exports version 2 payloads with rule sets and imports version 1 payloads", () => {
  const exported = core.createExportPayload({
    enabled: false,
    mode: "close-matching",
    rules: [{ id: "docs", pattern: "^https://docs\\.example\\.com/", flags: "i", enabled: true }]
  });
  assert.equal(exported.format, "regex-tab-keeper");
  assert.equal(exported.version, 2);
  assert.equal(exported.settings.ruleSets.length, 1);

  const imported = core.parseImportedSettings(exported);
  assert.equal(imported.enabled, false);
  assert.equal(imported.mode, "close-matching");
  assert.equal(imported.rules.length, 1);

  const twoSets = core.normalizeSettings({
    rules: [{ id: "keep", pattern: "example", flags: "", enabled: true }],
    ruleSets: [
      { id: "work", name: "仕事用", rules: [{ id: "keep", pattern: "example", flags: "", enabled: true }] },
      { id: "empty", name: "空", rules: [] }
    ],
    activeRuleSetId: "empty"
  });
  const exportedWithStaleMirror = core.createExportPayload({ ...twoSets, activeRuleSetId: "work", rules: [] });
  assert.equal(exportedWithStaleMirror.settings.rules.length, 1, "使用中セットのルールをミラーより優先してエクスポートする");
  assert.equal(exportedWithStaleMirror.settings.ruleSets[0].rules.length, 1, "エクスポートでルールセットの内容を失わない");

  const legacy = core.parseImportedSettings({
    format: "regex-tab-keeper",
    version: 1,
    settings: { enabled: true, rules: [{ id: "old", pattern: "example", flags: "", enabled: true }] }
  });
  assert.equal(legacy.rules.length, 1);
  assert.equal(legacy.ruleSets.length, 1);

  assert.throws(() => core.parseImportedSettings({ version: 99, settings: { enabled: true, rules: [] } }), /未対応/);
  assert.throws(() => core.parseImportedSettings({ format: "other-extension", settings: { enabled: true, rules: [] } }));
  assert.throws(() => core.parseImportedSettings({ settings: { enabled: true, rules: [{ pattern: "[", flags: "" }] } }));
  assert.throws(() => core.parseImportedSettings({ settings: { enabled: "yes", rules: [] } }));
  assert.throws(() => core.parseImportedSettings({ settings: { enabled: true, rules: Array(core.MAX_RULES + 1).fill({ pattern: "a" }) } }));
});

test("buildTabListExport selects fields and transforms URLs", () => {
  const exported = core.buildTabListExport([
    tab(1, "https://docs.example.com/guide?utm=1#top", { windowId: 5, pinned: true, active: true, index: 0 }),
    tab(2, "https://other.test/", { windowId: 6, index: 1 })
  ], {
    scope: "all",
    fields: ["title", "url", "pinned"],
    stripQueryAndFragment: true,
    exportedAt: "2026-12-09T00:00:00.000Z"
  });

  assert.equal(exported.format, "regex-tab-keeper-tabs");
  assert.equal(exported.tabCount, 2);
  assert.deepEqual(exported.fields, ["title", "url", "pinned"]);
  assert.deepEqual(exported.tabs[0], { title: "Tab 1", url: "https://docs.example.com/guide", pinned: true });
  assert.deepEqual(exported.tabs[1], { title: "Tab 2", url: "https://other.test/", pinned: false });
});

test("sanitizes closed batches and history entries", () => {
  const closed = core.sanitizeClosedTabs([
    { url: "https://a.test/", title: "A", pinned: true, windowId: 3, index: 1 },
    { url: "", title: "Bad" },
    "not-an-object"
  ]);
  assert.equal(closed.length, 1);
  assert.deepEqual(closed[0], { url: "https://a.test/", title: "A", pinned: true, windowId: 3, index: 1 });

  const history = core.sanitizeHistory(
    Array.from({ length: core.MAX_HISTORY_ENTRIES + 5 }, (_, index) => ({
      id: `entry-${index}`,
      timestamp: "2026-12-09T00:00:00.000Z",
      mode: "keep-matching",
      windowScope: "all",
      status: "success",
      closedCount: index
    }))
  );
  assert.equal(history.length, core.MAX_HISTORY_ENTRIES);
  const appended = core.appendHistoryEntry(history, { status: "success", closedCount: 1 });
  assert.equal(appended.at(-1).closedCount, 1);
  assert.ok(appended.length <= core.MAX_HISTORY_ENTRIES);
});

test("validateConfigPayload reports errors and warnings without applying", () => {
  const invalid = core.validateConfigPayload({ format: "regex-tab-keeper", version: 2, settings: { enabled: true, rules: [{ pattern: "[" }] } });
  assert.equal(invalid.valid, false);
  assert.equal(invalid.settings, null);
  assert.match(invalid.errors[0], /正規表現/);

  const noRules = core.validateConfigPayload({ settings: { enabled: true, rules: [] } });
  assert.equal(noRules.valid, false);
  assert.match(noRules.errors.join("\n"), /有効なルールが0件/);

  const dedupe = core.validateConfigPayload({ settings: { enabled: true, mode: "dedupe-url", rules: [] } });
  assert.equal(dedupe.valid, true);
  assert.match(dedupe.warnings.join("\n"), /ルールは使いません/);

  const disabled = core.validateConfigPayload({ settings: { enabled: false, rules: [] } });
  assert.equal(disabled.valid, true);
  assert.match(disabled.warnings.join("\n"), /設定が無効/);
});

test("detects risky regexes and rejects them before evaluation", () => {
  assert.equal(core.analyzeRegexRisk("^https://example\\.com/").level, "low");
  assert.equal(core.analyzeRegexRisk("(a+)+$").level, "high");
  assert.equal(core.analyzeRegexRisk("(.*)*").level, "high");
});

test("evaluates one URL per rule with risk and length guards", () => {
  const url = "https://docs.example.com/guide";
  assert.equal(core.matchUrlAgainstRule(url, { pattern: "^https://docs", flags: "", enabled: true }).status, "match");
  assert.equal(core.matchUrlAgainstRule(url, { pattern: "example\\.com", flags: "g", enabled: true }).status, "match");
  assert.equal(core.matchUrlAgainstRule(url, { pattern: "^https://docs", flags: "", enabled: false }).status, "disabled");
  assert.equal(core.matchUrlAgainstRule(url, { pattern: "[", flags: "", enabled: true }).status, "invalid");
  assert.equal(core.matchUrlAgainstRule(url, { pattern: "(a+)+$", flags: "", enabled: true }).status, "unsafe");
  const longUrl = "https://example.com/" + "a".repeat(core.MAX_MATCHABLE_URL_LENGTH);
  assert.equal(core.matchUrlAgainstRule(longUrl, { pattern: ".*", flags: "", enabled: true }).status, "too-long");
  assert.equal(core.validateUrlForMatching("").ok, false);
});

test("blocks rule-based classification when a dangerous rule is enabled", () => {
  const result = core.classifyTabs([tab(1, "https://example.com/")], [
    { id: "safe", pattern: "^https://example\\.com/", flags: "", enabled: true },
    { id: "unsafe", pattern: "(a+)+$", flags: "", enabled: true }
  ], { mode: "keep-matching" });
  assert.equal(result.blockedByUnsafe, true);
  assert.equal(result.close.length, 0);
  assert.equal(result.decisions[0].decision, "keep");
  assert.match(result.decisions[0].reason, /危険な正規表現/);
});

test("protects long URLs and protected tab groups during classification", () => {
  const longUrl = "https://example.com/" + "a".repeat(core.MAX_MATCHABLE_URL_LENGTH);
  const result = core.classifyTabs([
    tab(1, longUrl),
    tab(2, "https://example.com/grouped", { groupId: 7 })
  ], [{ id: "all", pattern: ".*", flags: "", enabled: true }], { mode: "keep-matching", protectedGroupIds: [7] });
  assert.equal(result.close.length, 0);
  assert.match(result.decisions.find((entry) => entry.tab.id === 1).reason, /URL/);
  assert.match(result.decisions.find((entry) => entry.tab.id === 2).reason, /グループ/);
});

test("normalizes protected group ids and caps their count", () => {
  assert.deepEqual(core.normalizeProtectedGroupIds([1, 1, "2", -3, 3.5, 4, 4, 5]), [1, 4, 5]);
  const many = core.normalizeProtectedGroupIds(Array.from({ length: core.MAX_PROTECTED_GROUPS + 5 }, (_, index) => index + 1));
  assert.equal(many.length, core.MAX_PROTECTED_GROUPS);
});

test("diffs settings for review before applying", () => {
  const previous = core.normalizeSettings({ enabled: true, mode: "keep-matching", rules: [{ id: "a", pattern: "a", flags: "", enabled: true }] });
  const next = core.normalizeSettings({ enabled: true, mode: "close-matching", rules: [
    { id: "a", pattern: "a", flags: "i", enabled: true },
    { id: "b", pattern: "b", flags: "", enabled: true }
  ] });
  const diff = core.diffSettings(previous, next);
  assert.deepEqual(diff.scalarChanges.map((change) => change.key), ["mode"]);
  const changedSet = diff.ruleSets.changed[0];
  assert.equal(changedSet.added.length, 1);
  assert.equal(changedSet.modified.length, 1);
  assert.equal(diff.changed, true);
});

test("exports, parses, and merges rule sets with rename collision handling", () => {
  const set = core.createRuleSet("Work", [{ id: "w", pattern: "^https://work", flags: "", enabled: true }]);
  const exported = core.createRuleSetExport(set);
  assert.equal(exported.format, "regex-tab-keeper-rule-set");
  assert.equal(exported.version, 1);
  const parsed = core.parseRuleSetPayload(exported);
  assert.equal(parsed.name, "Work");
  assert.throws(() => core.parseRuleSetPayload({ ruleSet: { name: "x", rules: [{ pattern: "[" }] } }), /正規表現/);

  const settings = core.normalizeSettings({ ruleSets: [core.createRuleSet("Work", [])] });
  const merged = core.mergeRuleSet(settings, { name: "Work", rules: [{ id: "z", pattern: "z", flags: "", enabled: true }] });
  assert.equal(merged.renamed, true);
  assert.equal(merged.settings.ruleSets.length, 2);
  assert.equal(merged.settings.ruleSets[1].name, "Work (2)");
});
