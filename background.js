importScripts("core.js", "matcher-client.js");

const {
  normalizeSettings,
  classifyTabs,
  compileEnabledRules,
  sanitizeClosedTabs,
  sanitizeHistory,
  appendHistoryEntry,
  fingerprintSettings,
  fingerprintValue,
  buildTabListExport,
  normalizeWindowScope,
  getTabUrl
} = RegexTabKeeperCore;

const { matchUrls } = RegexTabKeeperMatcher;
const MATCH_TIMEOUT_MS = 1500;

function storageGet(keys) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(keys, (result) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(result || {});
    });
  });
}

function storageSet(values) {
  return new Promise((resolve, reject) => {
    if (!chrome.storage || !chrome.storage.local || typeof chrome.storage.local.set !== "function") {
      resolve();
      return;
    }
    chrome.storage.local.set(values, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve();
    });
  });
}

async function getSettings() {
  const raw = await storageGet(null);
  const settings = normalizeSettings(raw);
  const needsMigration = raw && typeof raw === "object" && !Object.prototype.hasOwnProperty.call(raw, "ruleSets") && Array.isArray(raw.rules);
  if (needsMigration) {
    try {
      await storageSet(settings);
    } catch {
      // 移行の保存に失敗しても、正規化済みの設定で処理を継続する。
    }
  }
  return settings;
}

function queryAllTabs() {
  return new Promise((resolve, reject) => {
    chrome.tabs.query({}, (tabs) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(Array.isArray(tabs) ? tabs : []);
    });
  });
}

function queryTabGroups() {
  return new Promise((resolve) => {
    try {
      if (!chrome.tabGroups || typeof chrome.tabGroups.query !== "function") {
        resolve([]);
        return;
      }
      chrome.tabGroups.query({}, (groups) => {
        if (chrome.runtime.lastError) {
          resolve([]);
          return;
        }
        resolve(Array.isArray(groups) ? groups : []);
      });
    } catch {
      resolve([]);
    }
  });
}

async function getTabGroups(tabs = null) {
  const groups = await queryTabGroups();
  const allTabs = Array.isArray(tabs) ? tabs : await queryAllTabs();
  return groups.map((group) => ({
    id: group.id,
    title: typeof group.title === "string" ? group.title : "",
    color: typeof group.color === "string" ? group.color : "grey",
    windowId: Number.isInteger(group.windowId) ? group.windowId : null,
    tabCount: allTabs.filter((tab) => tab && tab.groupId === group.id).length
  }));
}

function removeTabs(tabIds) {
  return new Promise((resolve, reject) => {
    if (tabIds.length === 0) {
      resolve();
      return;
    }
    chrome.tabs.remove(tabIds, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve();
    });
  });
}

function createTab(properties) {
  return new Promise((resolve, reject) => {
    chrome.tabs.create(properties, (tab) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(tab);
    });
  });
}

function getCurrentWindowId() {
  return new Promise((resolve) => {
    try {
      if (!chrome.windows || typeof chrome.windows.getCurrent !== "function") {
        resolve(null);
        return;
      }
      chrome.windows.getCurrent((windowInfo) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(windowInfo && Number.isInteger(windowInfo.id) ? windowInfo.id : null);
      });
    } catch {
      resolve(null);
    }
  });
}

function windowExists(windowId) {
  return new Promise((resolve) => {
    try {
      if (!chrome.windows || typeof chrome.windows.get !== "function") {
        resolve(false);
        return;
      }
      chrome.windows.get(windowId, (windowInfo) => {
        if (chrome.runtime.lastError) {
          resolve(false);
          return;
        }
        resolve(Boolean(windowInfo) && windowInfo.id === windowId);
      });
    } catch {
      resolve(false);
    }
  });
}

function sanitizeLastClosedBatch(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const tabs = sanitizeClosedTabs(raw.tabs);
  if (tabs.length === 0) return null;
  return {
    closedAt: typeof raw.closedAt === "string" ? raw.closedAt : "",
    tabs
  };
}

async function getLastClosedBatch() {
  const stored = await storageGet({ lastClosedBatch: null });
  return sanitizeLastClosedBatch(stored.lastClosedBatch);
}

async function saveLastClosedBatch(batch) {
  const tabs = batch ? sanitizeClosedTabs(batch.tabs) : [];
  await storageSet({
    lastClosedBatch: tabs.length > 0
      ? { closedAt: typeof batch.closedAt === "string" && batch.closedAt ? batch.closedAt : new Date().toISOString(), tabs }
      : null
  });
}

async function appendHistoryIfEnabled(entry, enabled) {
  if (!enabled) return;
  try {
    const stored = await storageGet({ historyEntries: [] });
    const next = appendHistoryEntry(sanitizeHistory(stored.historyEntries), entry);
    await storageSet({ historyEntries: next });
  } catch {
    // 履歴の保存失敗で整理操作そのものを失敗扱いにしない。
  }
}

async function getHistory() {
  const stored = await storageGet({ historyEntries: [] });
  return sanitizeHistory(stored.historyEntries);
}

async function clearHistory() {
  await storageSet({ historyEntries: [] });
  return [];
}

async function getRestoreStatus() {
  const batch = await getLastClosedBatch();
  return {
    available: Boolean(batch),
    count: batch ? batch.tabs.length : 0,
    closedAt: batch ? batch.closedAt : ""
  };
}

async function resolveTargetWindowId(settings, message) {
  if (settings.windowScope !== "current") return null;
  const requested = message && Number.isInteger(message.windowId) ? message.windowId : await getCurrentWindowId();
  if (requested === null) {
    throw new Error("対象ウィンドウを特定できませんでした。ポップアップを開き直すか、対象範囲を「すべてのウィンドウ」に変更してください。");
  }
  return requested;
}

async function buildPreview(message = {}) {
  const settings = await getSettings();
  const targetWindowId = await resolveTargetWindowId(settings, message);
  const allTabs = await queryAllTabs();
  const tabs = settings.windowScope === "current" && targetWindowId !== null
    ? allTabs.filter((tab) => tab && tab.windowId === targetWindowId)
    : allTabs;

  const compiled = compileEnabledRules(settings.rules).compiled;
  let matchedUrls = null;
  let matchingTimedOut = false;
  if (settings.mode !== "dedupe-url" && compiled.length > 0) {
    const outcome = await matchUrls(compiled, tabs.map((tab) => getTabUrl(tab)), { timeoutMs: MATCH_TIMEOUT_MS });
    if (outcome.timedOut) {
      matchingTimedOut = true;
    } else if (outcome.matched) {
      matchedUrls = outcome.matched;
    } else if (outcome.error) {
      throw new Error(`正規表現を評価できませんでした: ${outcome.error}`);
    }
  }

  const result = classifyTabs(tabs, settings.rules, {
    mode: settings.mode,
    protectPinned: settings.protectPinned,
    protectedGroupIds: settings.protectedGroupIds,
    matchedUrls,
    skipMatching: matchingTimedOut
  });
  const reasonByTab = new Map();
  for (const decision of result.decisions || []) reasonByTab.set(decision.tab, decision.reason);
  const windowIds = new Set();
  for (const tab of tabs) {
    if (tab && Number.isInteger(tab.windowId)) windowIds.add(tab.windowId);
  }

  const groups = await getTabGroups(allTabs);
  const protectedGroups = settings.protectedGroupIds
    .map((id) => groups.find((group) => group.id === id))
    .filter(Boolean)
    .map((group) => ({ id: group.id, title: group.title }));

  const toPreviewTab = (tab) => ({
    id: tab && Number.isInteger(tab.id) ? tab.id : null,
    title: tab && typeof tab.title === "string" && tab.title ? tab.title : "（タイトルなし）",
    url: getTabUrl(tab),
    windowId: tab && Number.isInteger(tab.windowId) ? tab.windowId : null,
    index: tab && Number.isInteger(tab.index) ? tab.index : null,
    pinned: Boolean(tab && tab.pinned === true),
    groupId: tab && Number.isInteger(tab.groupId) ? tab.groupId : null,
    reason: reasonByTab.get(tab) || ""
  });

  return {
    enabled: settings.enabled,
    mode: settings.mode,
    windowScope: settings.windowScope,
    targetWindowId,
    protectPinned: settings.protectPinned,
    protectedGroupIds: settings.protectedGroupIds,
    protectedGroups,
    historyEnabled: settings.historyEnabled,
    historySaveTabUrls: settings.historySaveTabUrls,
    activeRuleCount: result.activeRuleCount,
    unsafeRuleCount: result.unsafe.length,
    blockedByUnsafe: Boolean(result.blockedByUnsafe),
    matchingTimedOut,
    windowCount: windowIds.size,
    keep: result.keep.map(toPreviewTab),
    close: result.close.map(toPreviewTab),
    invalidRuleCount: result.invalid.length,
    settingsFingerprint: fingerprintSettings(settings),
    tabsFingerprint: fingerprintValue((result.decisions || []).map((decision) => ({
      id: decision.tab && Number.isInteger(decision.tab.id) ? decision.tab.id : null,
      windowId: decision.tab && Number.isInteger(decision.tab.windowId) ? decision.tab.windowId : null,
      groupId: decision.tab && Number.isInteger(decision.tab.groupId) ? decision.tab.groupId : null,
      url: getTabUrl(decision.tab),
      pinned: Boolean(decision.tab && decision.tab.pinned === true),
      decision: decision.decision
    })))
  };
}

async function closeNonMatchingTabs(message = {}) {
  let preview = null;
  try {
    preview = await buildPreview(message);

    if (typeof message.expectedSettingsFingerprint === "string" && message.expectedSettingsFingerprint
      && message.expectedSettingsFingerprint !== preview.settingsFingerprint) {
      throw new Error("プレビュー表示後に設定が変更されました。再読み込みして内容を確認してください。");
    }
    if (typeof message.expectedTabsFingerprint === "string" && message.expectedTabsFingerprint
      && message.expectedTabsFingerprint !== preview.tabsFingerprint) {
      throw new Error("プレビュー表示後に対象タブが変更されました。再読み込みして内容を確認してください。");
    }
    if (!preview.enabled) {
      throw new Error("拡張機能は無効です。設定で有効にしてください。");
    }
    if (preview.blockedByUnsafe) {
      throw new Error("危険な正規表現（過剰なバックトラッキング）が含まれているため、安全のためタブを閉じませんでした。ルールを見直してください。");
    }
    if (preview.mode !== "dedupe-url" && preview.activeRuleCount === 0) {
      throw new Error("有効な URL 正規表現がありません。安全のためタブを閉じませんでした。");
    }
    if (preview.matchingTimedOut) {
      throw new Error("正規表現の評価が時間内に終わらなかったため、安全のためタブを閉じませんでした。ルールを見直してください。");
    }

    const closeEntries = preview.close.filter((tab) => Number.isInteger(tab.id));
    const tabIds = closeEntries.map((tab) => tab.id);
    const closedTabs = sanitizeClosedTabs(closeEntries);
    await removeTabs(tabIds);

    if (closedTabs.length > 0) {
      try {
        await saveLastClosedBatch({ closedAt: new Date().toISOString(), tabs: closedTabs });
      } catch {
        // 復元情報の保存に失敗しても、閉じたタブの件数報告は継続する。
      }
    }
    await appendHistoryIfEnabled({
      mode: preview.mode,
      windowScope: preview.windowScope,
      activeRuleCount: preview.activeRuleCount,
      keptCount: preview.keep.length,
      closedCount: tabIds.length,
      status: "success",
      ...(preview.historySaveTabUrls ? { closedTabs } : {})
    }, preview.historyEnabled);

    return { closedCount: tabIds.length, keptCount: preview.keep.length, mode: preview.mode, windowScope: preview.windowScope };
  } catch (error) {
    if (preview) {
      await appendHistoryIfEnabled({
        mode: preview.mode,
        windowScope: preview.windowScope,
        activeRuleCount: preview.activeRuleCount,
        keptCount: preview.keep.length,
        closedCount: 0,
        status: "failed",
        error: error instanceof Error ? error.message : "タブを閉じられませんでした。"
      }, preview.historyEnabled);
    }
    throw error;
  }
}

async function restoreLastClosedTabs() {
  const batch = await getLastClosedBatch();
  if (!batch) {
    throw new Error("復元できるタブがありません。直前に閉じたタブがないか、すでに復元済みです。");
  }

  let restoredCount = 0;
  const failures = [];
  for (const tab of batch.tabs) {
    try {
      const properties = { url: tab.url };
      if (tab.pinned === true) properties.pinned = true;
      if (Number.isInteger(tab.windowId) && await windowExists(tab.windowId)) {
        properties.windowId = tab.windowId;
        if (Number.isInteger(tab.index)) properties.index = tab.index;
      }
      await createTab(properties);
      restoredCount += 1;
    } catch {
      failures.push(tab);
    }
  }

  try {
    await saveLastClosedBatch(failures.length > 0 ? { closedAt: batch.closedAt, tabs: failures } : null);
  } catch {
    // 保存に失敗しても復元結果は報告する。
  }

  return {
    restoredCount,
    failedCount: failures.length,
    failures: failures.map((tab) => ({ url: tab.url, title: tab.title || "" }))
  };
}

async function buildTabList(message = {}) {
  const scope = normalizeWindowScope(message.scope);
  let tabs = await queryAllTabs();
  if (scope === "current") {
    const windowId = Number.isInteger(message.windowId) ? message.windowId : await getCurrentWindowId();
    if (windowId === null) {
      throw new Error("対象ウィンドウを特定できませんでした。出力範囲を「すべてのウィンドウ」に変更してください。");
    }
    tabs = tabs.filter((tab) => tab && tab.windowId === windowId);
  }
  return buildTabListExport(tabs, {
    scope,
    fields: message.fields,
    stripQueryAndFragment: message.stripQueryAndFragment === true,
    domainOnly: message.domainOnly === true
  });
}

async function handleCommand(command) {
  if (command !== "open-preview") return false;
  try {
    if (chrome.action && typeof chrome.action.openPopup === "function") {
      const result = chrome.action.openPopup();
      if (result && typeof result.catch === "function") await result.catch(() => {});
      return true;
    }
  } catch {
    // フォールバックへ進む。
  }
  try {
    if (chrome.tabs && typeof chrome.tabs.create === "function" && chrome.runtime && typeof chrome.runtime.getURL === "function") {
      await createTab({ url: chrome.runtime.getURL("popup.html") });
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function handleMessage(message, _sender, sendResponse) {
  if (!message || typeof message.type !== "string") return;

  if (message.type === "getPreview") {
    buildPreview(message)
      .then((preview) => sendResponse({ ok: true, preview }))
      .catch((error) => sendResponse({ ok: false, message: `タブを取得できませんでした: ${error.message}` }));
    return true;
  }

  if (message.type === "closeNonMatchingTabs") {
    closeNonMatchingTabs(message)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, message: error instanceof Error ? error.message : "タブを閉じられませんでした。" }));
    return true;
  }

  if (message.type === "restoreLastClosedTabs") {
    restoreLastClosedTabs()
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, message: error instanceof Error ? error.message : "タブを復元できませんでした。" }));
    return true;
  }

  if (message.type === "getTabList") {
    buildTabList(message)
      .then((payload) => sendResponse({ ok: true, payload }))
      .catch((error) => sendResponse({ ok: false, message: error instanceof Error ? error.message : "タブ一覧を取得できませんでした。" }));
    return true;
  }

  if (message.type === "getTabGroups") {
    getTabGroups()
      .then((groups) => sendResponse({ ok: true, groups }))
      .catch((error) => sendResponse({ ok: false, message: error instanceof Error ? error.message : "タブグループを取得できませんでした。" }));
    return true;
  }

  if (message.type === "getHistory") {
    getHistory()
      .then((entries) => sendResponse({ ok: true, entries }))
      .catch((error) => sendResponse({ ok: false, message: error instanceof Error ? error.message : "履歴を取得できませんでした。" }));
    return true;
  }

  if (message.type === "clearHistory") {
    clearHistory()
      .then((entries) => sendResponse({ ok: true, entries }))
      .catch((error) => sendResponse({ ok: false, message: error instanceof Error ? error.message : "履歴を削除できませんでした。" }));
    return true;
  }

  if (message.type === "getRestoreStatus") {
    getRestoreStatus()
      .then((status) => sendResponse({ ok: true, status }))
      .catch((error) => sendResponse({ ok: false, message: error instanceof Error ? error.message : "復元情報を取得できませんでした。" }));
    return true;
  }
}

if (chrome.runtime && chrome.runtime.onMessage && typeof chrome.runtime.onMessage.addListener === "function") {
  chrome.runtime.onMessage.addListener(handleMessage);
}
if (chrome.commands && chrome.commands.onCommand && typeof chrome.commands.onCommand.addListener === "function") {
  chrome.commands.onCommand.addListener((command) => {
    handleCommand(command).catch(() => {});
  });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    getSettings,
    queryAllTabs,
    removeTabs,
    createTab,
    buildPreview,
    closeNonMatchingTabs,
    restoreLastClosedTabs,
    buildTabList,
    handleCommand,
    handleMessage,
    getLastClosedBatch,
    getHistory,
    clearHistory,
    getRestoreStatus,
    getTabGroups
  };
}
