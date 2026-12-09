"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const backgroundPath = path.resolve(__dirname, "../background.js");
const corePath = path.resolve(__dirname, "../core.js");
const matcherPath = path.resolve(__dirname, "../matcher-client.js");

function loadBackground({ settings, tabs, closedBatch = null }) {
  const calls = { query: [], remove: [], create: [], listeners: [], set: [] };
  const store = { ...settings };
  if (closedBatch) {
    store.lastClosedBatch = closedBatch;
  }
  global.RegexTabKeeperCore = undefined;
  global.RegexTabKeeperMatcher = undefined;
  global.importScripts = (...files) => {
    for (const file of files) {
      if (file === "core.js") {
        delete require.cache[corePath];
        global.RegexTabKeeperCore = require(corePath);
      } else if (file === "matcher-client.js") {
        delete require.cache[matcherPath];
        global.RegexTabKeeperMatcher = require(matcherPath);
      } else {
        assert.fail(`unexpected importScripts file: ${file}`);
      }
    }
  };
  global.chrome = {
    runtime: {
      lastError: null,
      onMessage: { addListener(listener) { calls.listeners.push(listener); } }
    },
    storage: {
      local: {
        get(keys, callback) {
          if (keys === null || keys === undefined) {
            callback({ ...store });
            return;
          }
          const result = {};
          if (Array.isArray(keys)) {
            for (const key of keys) {
              if (key in store) {
                result[key] = store[key];
              }
            }
          } else if (typeof keys === "object") {
            for (const [key, fallback] of Object.entries(keys)) {
              result[key] = key in store ? store[key] : fallback;
            }
          }
          callback(result);
        },
        set(items, callback) {
          calls.set.push(items);
          Object.assign(store, items);
          callback();
        }
      }
    },
    windows: {
      get(windowId, callback) { callback([10, 11, 12].includes(windowId) ? { id: windowId } : undefined); },
      getAll(_info, callback) { callback([{ id: 10 }, { id: 11 }, { id: 12 }]); }
    },
    tabs: {
      query(queryInfo, callback) { calls.query.push(queryInfo); callback(tabs); },
      remove(ids, callback) { calls.remove.push(ids); callback(); },
      create(createInfo, callback) { calls.create.push(createInfo); callback({ id: 100 + calls.create.length }); }
    }
  };
  delete require.cache[backgroundPath];
  const background = require(backgroundPath);
  return { background, calls, store };
}

function request(handler, message) {
  return new Promise((resolve) => {
    const keepChannelOpen = handler(message, {}, resolve);
    assert.equal(keepChannelOpen, true);
  });
}

test.afterEach(() => {
  delete global.chrome;
  delete global.importScripts;
  delete global.RegexTabKeeperCore;
  delete require.cache[backgroundPath];
  delete require.cache[corePath];
});

test("preview reads tabs from all windows and returns a safe classification", async () => {
  const { background, calls } = loadBackground({
    settings: { enabled: true, rules: [{ id: "keep", pattern: "example\\.com", flags: "", enabled: true }] },
    tabs: [
      { id: 1, windowId: 10, title: "Keep", url: "https://example.com/docs" },
      { id: 2, windowId: 11, title: "Close", url: "https://other.test/" }
    ]
  });

  const response = await request(background.handleMessage, { type: "getPreview" });
  assert.equal(response.ok, true);
  assert.deepEqual(calls.query, [{}]);
  assert.deepEqual(response.preview.keep.map((tab) => tab.id), [1]);
  assert.deepEqual(response.preview.close.map((tab) => tab.id), [2]);
  assert.equal(response.preview.mode, "keep-matching");
  assert.equal(response.preview.windowScope, "all");
  assert.equal(response.preview.windowCount, 2);
  assert.equal(typeof response.preview.settingsFingerprint, "string");
  assert.equal(typeof response.preview.tabsFingerprint, "string");
});

test("preview in current scope queries only the given window", async () => {
  const { background, calls } = loadBackground({
    settings: { enabled: true, windowScope: "current", rules: [{ id: "keep", pattern: "^https://keep\\.test/", flags: "", enabled: true }] },
    tabs: [
      { id: 1, windowId: 10, title: "Keep", url: "https://keep.test/" },
      { id: 2, windowId: 11, title: "Close elsewhere", url: "https://close.test/" }
    ]
  });

  const response = await request(background.handleMessage, { type: "getPreview", windowId: 10 });
  assert.equal(response.ok, true);
  assert.deepEqual(calls.query, [{}]);
  assert.deepEqual(response.preview.keep.map((tab) => tab.id), [1]);
  assert.deepEqual(response.preview.close.map((tab) => tab.id), []);
  assert.equal(response.preview.windowScope, "current");
  assert.equal(response.preview.windowCount, 1);
});

test("preview in current scope without a window id fails safely", async () => {
  const { background, calls } = loadBackground({
    settings: { enabled: true, windowScope: "current", rules: [{ id: "keep", pattern: "example", flags: "", enabled: true }] },
    tabs: [{ id: 1, windowId: 10, title: "Tab", url: "https://example.com/" }]
  });

  const response = await request(background.handleMessage, { type: "getPreview" });
  assert.equal(response.ok, false);
  assert.match(response.message, /対象ウィンドウを特定できませんでした/);
  assert.deepEqual(calls.query, []);
});

test("close request refuses to remove tabs without an enabled rule", async () => {
  const { background, calls } = loadBackground({
    settings: { enabled: true, rules: [{ id: "off", pattern: "example", flags: "", enabled: false }] },
    tabs: [{ id: 1, title: "Only tab", url: "https://example.com/" }]
  });

  const response = await request(background.handleMessage, { type: "closeNonMatchingTabs" });
  assert.equal(response.ok, false);
  assert.match(response.message, /有効な URL 正規表現がありません/);
  assert.deepEqual(calls.remove, []);
});

test("close request removes only nonmatching tab IDs and reports counts", async () => {
  const { background, calls } = loadBackground({
    settings: { enabled: true, rules: [{ id: "keep", pattern: "^https://keep\\.test/", flags: "", enabled: true }] },
    tabs: [
      { id: 10, windowId: 10, title: "Keep", url: "https://keep.test/" },
      { id: 11, windowId: 11, title: "Close in another window", url: "https://close.test/" },
      { id: "not-an-id", windowId: 12, title: "Ignored ID", url: "https://close.test/" }
    ]
  });

  const response = await request(background.handleMessage, { type: "closeNonMatchingTabs" });
  assert.deepEqual(calls.remove, [[11]]);
  assert.deepEqual(response, {
    ok: true,
    result: { closedCount: 1, keptCount: 1, mode: "keep-matching", windowScope: "all" }
  });
});

test("close request refuses when settings changed since the preview", async () => {
  const { background, calls } = loadBackground({
    settings: { enabled: true, rules: [{ id: "keep", pattern: "^https://keep\\.test/", flags: "", enabled: true }] },
    tabs: [
      { id: 10, windowId: 10, title: "Keep", url: "https://keep.test/" },
      { id: 11, windowId: 11, title: "Close", url: "https://close.test/" }
    ]
  });

  const response = await request(background.handleMessage, {
    type: "closeNonMatchingTabs",
    expectedSettingsFingerprint: "stale",
    expectedTabsFingerprint: "stale"
  });
  assert.equal(response.ok, false);
  assert.match(response.message, /設定が変更されました/);
  assert.deepEqual(calls.remove, []);
});

test("close request with the current fingerprint removes stale-safe targets", async () => {
  const { background, calls } = loadBackground({
    settings: { enabled: true, rules: [{ id: "keep", pattern: "^https://keep\\.test/", flags: "", enabled: true }] },
    tabs: [
      { id: 10, windowId: 10, title: "Keep", url: "https://keep.test/" },
      { id: 11, windowId: 11, title: "Close", url: "https://close.test/" }
    ]
  });

  const preview = await request(background.handleMessage, { type: "getPreview" });
  const response = await request(background.handleMessage, {
    type: "closeNonMatchingTabs",
    expectedSettingsFingerprint: preview.preview.settingsFingerprint,
    expectedTabsFingerprint: preview.preview.tabsFingerprint
  });
  assert.equal(response.ok, true);
  assert.deepEqual(calls.remove, [[11]]);
});

test("dedupe mode keeps the active tab and closes exact duplicates", async () => {
  const { background, calls } = loadBackground({
    settings: { enabled: true, mode: "dedupe-url", rules: [] },
    tabs: [
      { id: 1, windowId: 10, title: "One", url: "https://example.test/a", active: false },
      { id: 2, windowId: 10, title: "Two", url: "https://example.test/a", active: true },
      { id: 3, windowId: 10, title: "Fragment", url: "https://example.test/a#section", active: false }
    ]
  });

  const response = await request(background.handleMessage, { type: "closeNonMatchingTabs" });
  assert.equal(response.ok, true);
  assert.deepEqual(calls.remove, [[1]]);
  assert.equal(response.result.closedCount, 1);
  assert.equal(response.result.mode, "dedupe-url");
});

test("dedupe mode without any duplicate is a safe no-op", async () => {
  const { background, calls } = loadBackground({
    settings: { enabled: true, mode: "dedupe-url", rules: [] },
    tabs: [
      { id: 1, windowId: 10, title: "One", url: "https://example.test/a" },
      { id: 2, windowId: 10, title: "Two", url: "https://example.test/b" }
    ]
  });

  const response = await request(background.handleMessage, { type: "closeNonMatchingTabs" });
  assert.equal(response.ok, true);
  assert.deepEqual(calls.remove, []);
  assert.equal(response.result.closedCount, 0);
});

test("restore status reports the saved batch and restore reopens tabs", async () => {
  const { background, calls } = loadBackground({
    settings: { enabled: true, rules: [{ id: "keep", pattern: "keep", flags: "", enabled: true }] },
    tabs: [
      { id: 10, windowId: 10, title: "Keep", url: "https://keep.test/" },
      { id: 11, windowId: 11, title: "Close", url: "https://close.test/" }
    ]
  });

  const before = await request(background.handleMessage, { type: "getRestoreStatus" });
  assert.equal(before.ok, true);
  assert.equal(before.status.available, false);

  await request(background.handleMessage, { type: "closeNonMatchingTabs" });

  const after = await request(background.handleMessage, { type: "getRestoreStatus" });
  assert.equal(after.status.available, true);
  assert.equal(after.status.count, 1);

  const restored = await request(background.handleMessage, { type: "restoreLastClosedTabs" });
  assert.equal(restored.ok, true);
  assert.equal(restored.result.restoredCount, 1);
  assert.equal(calls.create.length, 1);
  assert.equal(calls.create[0].url, "https://close.test/");
  assert.equal(calls.create[0].windowId, 11);

  const afterRestore = await request(background.handleMessage, { type: "getRestoreStatus" });
  assert.equal(afterRestore.status.available, false);
});

test("restore falls back to the current window when the original window is gone", async () => {
  const { background, calls } = loadBackground({
    settings: { enabled: true, rules: [] },
    tabs: [],
    closedBatch: {
      createdAt: "2026-12-09T00:00:00.000Z",
      mode: "keep-matching",
      tabs: [{ url: "https://gone.test/", title: "Gone", pinned: false, windowId: 99, index: 2 }]
    }
  });
  global.chrome.windows.getAll = (_info, callback) => callback([{ id: 10 }]);

  const response = await request(background.handleMessage, { type: "restoreLastClosedTabs" });
  assert.equal(response.ok, true);
  assert.equal(response.result.restoredCount, 1);
  assert.equal(calls.create[0].windowId, undefined);
});

test("history records committed close results and can be cleared", async () => {
  const { background } = loadBackground({
    settings: { enabled: true, historyEnabled: true, ruleSets: [], rules: [{ id: "keep", pattern: "^https://keep\\.test/", flags: "", enabled: true }] },
    tabs: [
      { id: 10, windowId: 10, title: "Keep", url: "https://keep.test/" },
      { id: 11, windowId: 11, title: "Close", url: "https://close.test/" }
    ]
  });

  const empty = await request(background.handleMessage, { type: "getHistory" });
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.entries, []);

  await request(background.handleMessage, { type: "closeNonMatchingTabs" });

  const history = await request(background.handleMessage, { type: "getHistory" });
  assert.equal(history.ok, true);
  assert.equal(history.entries.length, 1);
  assert.equal(history.entries[0].status, "success");
  assert.equal(history.entries[0].closedCount, 1);

  const cleared = await request(background.handleMessage, { type: "clearHistory" });
  assert.equal(cleared.ok, true);
  const afterClear = await request(background.handleMessage, { type: "getHistory" });
  assert.deepEqual(afterClear.entries, []);
});

test("tab list export respects fields, scope, and transforms", async () => {
  const { background, calls } = loadBackground({
    settings: { enabled: true, windowScope: "current" },
    tabs: [
      { id: 1, windowId: 10, title: "Docs", url: "https://docs.example.com/guide?utm=1#top", pinned: true, active: true, index: 0 },
      { id: 2, windowId: 11, title: "Other", url: "https://other.test/", pinned: false, active: false, index: 1 }
    ]
  });

  const response = await request(background.handleMessage, {
    type: "getTabList",
    scope: "current",
    windowId: 10,
    fields: ["title", "url", "pinned"],
    stripQueryAndFragment: true,
    domainOnly: false
  });
  assert.equal(response.ok, true);
  assert.deepEqual(calls.query, [{}]);
  assert.equal(response.payload.tabs.length, 1);
  assert.deepEqual(response.payload.tabs[0], { title: "Docs", url: "https://docs.example.com/guide", pinned: true });
  assert.equal(response.payload.format, "regex-tab-keeper-tabs");
  assert.equal(response.payload.version, 1);
});

test("preview and close refuse to run when a dangerous regex is enabled", async () => {
  const { background, calls } = loadBackground({
    settings: {
      enabled: true,
      mode: "close-matching",
      rules: [{ id: "unsafe", pattern: "(a+)+$", flags: "", enabled: true }]
    },
    tabs: [
      { id: 1, windowId: 10, title: "X", url: "https://example.com/" }
    ]
  });

  const preview = await request(background.handleMessage, { type: "getPreview" });
  assert.equal(preview.ok, true);
  assert.equal(preview.preview.blockedByUnsafe, true);
  assert.equal(preview.preview.close.length, 0);

  const close = await request(background.handleMessage, { type: "closeNonMatchingTabs" });
  assert.equal(close.ok, false);
  assert.match(close.message, /危険な正規表現/);
  assert.deepEqual(calls.remove, []);
});
