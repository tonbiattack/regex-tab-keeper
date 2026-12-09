(() => {
  "use strict";

  const core = RegexTabKeeperCore;
  const {
    DEFAULT_SETTINGS,
    MAX_RULES,
    MAX_CONFIG_BYTES,
    MAX_RULE_SETS,
    createId,
    validateRuleInput,
    validateRuleSetName,
    normalizeSettings,
    createRuleSet,
    duplicateRuleSet,
    renameRuleSet,
    removeRuleSet,
    switchRuleSet,
    getActiveRuleSet,
    updateActiveRuleSetRules,
    fingerprintValue,
    createExportPayload,
    parseImportedSettings,
    validateConfigPayload,
    testUrlAgainstRules
  } = core;

  const MODE_INFO = {
    "keep-matching": {
      label: "保持モード",
      button: "一致しないタブを閉じる",
      summary: "有効なルールに一致しないタブを閉じます。"
    },
    "close-matching": {
      label: "逆マッチモード",
      button: "一致したタブを閉じる",
      summary: "有効なルールに一致したタブだけを閉じます。"
    },
    "dedupe-url": {
      label: "重複URL整理",
      button: "重複したタブを閉じる",
      summary: "同一URLのタブを1件だけ残し、重複を閉じます。"
    }
  };
  const SCOPE_LABEL = {
    all: "すべてのウィンドウ",
    current: "現在のウィンドウのみ"
  };
  const RULE_SET_DB = "regex-tab-keeper";
  const RULE_SET_STORE = "config-files";
  const CONFIG_HANDLE_KEY = "linked-config";

  const state = {
    settings: normalizeSettings({}),
    preview: null,
    restoreStatus: { available: false, count: 0, closedAt: "" },
    configHandle: null,
    lastConfigFingerprint: "",
    historyEntries: [],
    busy: false
  };

  function $(selector) {
    return document.querySelector(selector);
  }

  const elements = {
    openInTabButton: $("#openInTabButton"),
    enabled: $("#enabled"),
    scopeNoticeTitle: $("#scopeNoticeTitle"),
    scopeNoticeText: $("#scopeNoticeText"),
    modeSelect: $("#modeSelect"),
    windowScopeSelect: $("#windowScopeSelect"),
    protectPinned: $("#protectPinned"),
    ruleForm: $("#ruleForm"),
    editingId: $("#editingId"),
    pattern: $("#pattern"),
    flags: $("#flags"),
    ruleFormTitle: $("#rule-form-title"),
    saveButton: $("#saveButton"),
    cancelButton: $("#cancelButton"),
    formMessage: $("#formMessage"),
    ruleCount: $("#ruleCount"),
    ruleList: $("#ruleList"),
    ruleSetSelect: $("#ruleSetSelect"),
    ruleSetName: $("#ruleSetName"),
    ruleSetBadge: $("#ruleSetBadge"),
    createRuleSetButton: $("#createRuleSetButton"),
    duplicateRuleSetButton: $("#duplicateRuleSetButton"),
    renameRuleSetButton: $("#renameRuleSetButton"),
    deleteRuleSetButton: $("#deleteRuleSetButton"),
    ruleSetMessage: $("#ruleSetMessage"),
    refreshPreviewButton: $("#refreshPreviewButton"),
    restoreButton: $("#restoreButton"),
    closeButton: $("#closeButton"),
    previewSummary: $("#previewSummary"),
    keepCount: $("#keepCount"),
    closeCount: $("#closeCount"),
    keepList: $("#keepList"),
    closeList: $("#closeList"),
    actionMessage: $("#actionMessage"),
    configFileBadge: $("#configFileBadge"),
    configFileStatus: $("#configFileStatus"),
    chooseConfigFileButton: $("#chooseConfigFileButton"),
    reloadConfigFileButton: $("#reloadConfigFileButton"),
    unlinkConfigFileButton: $("#unlinkConfigFileButton"),
    configFileInput: $("#configFileInput"),
    configFileMessage: $("#configFileMessage"),
    testUrlInput: $("#testUrlInput"),
    testUrlButton: $("#testUrlButton"),
    testUrlSummary: $("#testUrlSummary"),
    testUrlResults: $("#testUrlResults"),
    testUrlMessage: $("#testUrlMessage"),
    historyEnabledInput: $("#historyEnabledInput"),
    historySaveUrlsInput: $("#historySaveUrlsInput"),
    historyList: $("#historyList"),
    historyBadge: $("#historyBadge"),
    clearHistoryButton: $("#clearHistoryButton"),
    historyMessage: $("#historyMessage"),
    exportButton: $("#exportButton"),
    importInput: $("#importInput"),
    transferMessage: $("#transferMessage"),
    tabExportScope: $("#tabExportScope"),
    stripQueryCheckbox: $("#stripQueryCheckbox"),
    domainOnlyCheckbox: $("#domainOnlyCheckbox"),
    exportTabsButton: $("#exportTabsButton"),
    tabExportMessage: $("#tabExportMessage"),
    exportFields: {
      title: $("#exportFieldTitle"),
      url: $("#exportFieldUrl"),
      windowId: $("#exportFieldWindowId"),
      pinned: $("#exportFieldPinned"),
      index: $("#exportFieldIndex"),
      active: $("#exportFieldActive")
    }
  };

  function setMessage(element, message, type = "") {
    if (!element) return;
    element.textContent = message;
    element.className = `message ${type}`.trim();
  }

  function setBadge(element, text, tone = "") {
    if (!element) return;
    element.textContent = text;
    element.className = `status-badge ${tone}`.trim();
  }

  function storageGetAll() {
    return new Promise((resolve, reject) => {
      chrome.storage.local.get(null, (values) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(values || {});
      });
    });
  }

  function storageSet(values) {
    return new Promise((resolve, reject) => {
      chrome.storage.local.set(values, () => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve();
      });
    });
  }

  function sendMessage(message) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!response || !response.ok) {
          reject(new Error((response && response.message) || "処理に失敗しました。"));
          return;
        }
        resolve(response);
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

  function settingsPayload(settings) {
    const normalized = normalizeSettings(settings);
    const payload = {};
    for (const key of Object.keys(DEFAULT_SETTINGS)) payload[key] = normalized[key];
    return { normalized, payload };
  }

  async function persistSettings(settings = state.settings) {
    const { normalized, payload } = settingsPayload(settings);
    await storageSet(payload);
    state.settings = normalized;
    return normalized;
  }

  async function loadSettings() {
    const raw = await storageGetAll();
    const settings = normalizeSettings(raw);
    state.settings = settings;
    if (!raw || !Object.prototype.hasOwnProperty.call(raw, "ruleSets")) {
      await persistSettings(settings);
    }
  }

  function activeSet() {
    return getActiveRuleSet(state.settings);
  }

  function renderAll() {
    renderSettingsControls();
    renderNotice();
    renderRuleSets();
    renderRules();
    renderHistory();
  }

  function renderSettingsControls() {
    const { settings } = state;
    elements.enabled.checked = settings.enabled;
    elements.modeSelect.value = settings.mode;
    elements.windowScopeSelect.value = settings.windowScope;
    elements.protectPinned.checked = settings.protectPinned;
    elements.historyEnabledInput.checked = settings.historyEnabled;
    elements.historySaveUrlsInput.checked = settings.historySaveTabUrls;
  }

  function renderNotice() {
    const { settings } = state;
    const mode = MODE_INFO[settings.mode];
    if (!settings.enabled) {
      elements.scopeNoticeTitle.textContent = "拡張機能は無効です";
      elements.scopeNoticeText.textContent = "有効にすると整理を実行できます。";
      return;
    }
    elements.scopeNoticeTitle.textContent = `${mode.label} / ${SCOPE_LABEL[settings.windowScope]}`;
    const pinned = settings.protectPinned ? "ピン留めタブは保護されます。" : "ピン留めタブも保護されません。";
    elements.scopeNoticeText.textContent = `${mode.summary}${pinned}`;
  }

  function uniqueRuleSetName(baseName, excludeId = "") {
    const names = new Set(
      state.settings.ruleSets
        .filter((set) => set.id !== excludeId)
        .map((set) => set.name)
    );
    const base = baseName.trim() || "新しいルールセット";
    if (!names.has(base)) return base;
    for (let index = 2; index < 100; index += 1) {
      const candidate = `${base} (${index})`;
      if (!names.has(candidate)) return candidate;
    }
    return `${base} ${createId().slice(0, 4)}`;
  }

  function renderRuleSets() {
    const { settings } = state;
    elements.ruleSetSelect.replaceChildren();
    for (const set of settings.ruleSets) {
      const option = document.createElement("option");
      option.value = set.id;
      option.textContent = `${set.name}（${set.rules.length} 件）`;
      elements.ruleSetSelect.append(option);
    }
    elements.ruleSetSelect.value = settings.activeRuleSetId;
    elements.ruleSetBadge.textContent = String(settings.ruleSets.length);
    elements.deleteRuleSetButton.disabled = settings.ruleSets.length <= 1;
    const active = activeSet();
    if (active && document.activeElement !== elements.ruleSetName) {
      elements.ruleSetName.value = active.name;
    }
  }

  function renderRules() {
    const { rules } = state.settings;
    elements.ruleList.replaceChildren();
    elements.ruleCount.textContent = String(rules.length);
    if (rules.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = "登録済みルールはありません。";
      elements.ruleList.append(empty);
      return;
    }
    for (const rule of rules) elements.ruleList.append(createRuleCard(rule));
  }

  function createRuleCard(rule) {
    const article = document.createElement("article");
    article.className = `rule-card${rule.enabled ? "" : " disabled"}`;

    const patternCode = document.createElement("code");
    patternCode.className = "rule-pattern";
    patternCode.textContent = `/${rule.pattern}/${rule.flags}`;

    const meta = document.createElement("p");
    meta.className = "rule-meta";
    meta.textContent = rule.enabled ? "このルールを使用中" : "このルールは停止中";

    const controls = document.createElement("div");
    controls.className = "rule-controls";

    const enableLabel = document.createElement("label");
    enableLabel.className = "inline-check";
    enableLabel.textContent = "有効 ";
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = rule.enabled;
    toggle.dataset.action = "toggle";
    toggle.dataset.id = rule.id;
    toggle.setAttribute("aria-label", `/${rule.pattern}/${rule.flags} を有効にする`);
    enableLabel.append(toggle);

    const buttonGroup = document.createElement("div");
    buttonGroup.className = "button-row";
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "text-button";
    edit.dataset.action = "edit";
    edit.dataset.id = rule.id;
    edit.textContent = "編集";

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "text-button danger-outline";
    remove.dataset.action = "delete";
    remove.dataset.id = rule.id;
    remove.textContent = "削除";

    buttonGroup.append(edit, remove);
    controls.append(enableLabel, buttonGroup);
    article.append(patternCode, meta, controls);
    return article;
  }

  function appendTabList(listElement, tabs) {
    listElement.replaceChildren();
    if (tabs.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty-state";
      empty.textContent = "該当するタブはありません。";
      listElement.append(empty);
      return;
    }
    for (const tab of tabs) {
      const item = document.createElement("li");
      const title = document.createElement("span");
      title.className = "tab-title";
      title.textContent = tab.title;
      title.title = tab.title;
      const meta = document.createElement("span");
      meta.className = "tab-url";
      const flags = [];
      if (Number.isInteger(tab.windowId)) flags.push(`W${tab.windowId}`);
      if (tab.pinned) flags.push("ピン留め");
      if (tab.reason) flags.push(tab.reason);
      meta.textContent = `${tab.url || "URL を取得できません"}${flags.length ? ` ・ ${flags.join(" / ")}` : ""}`;
      meta.title = meta.textContent;
      item.append(title, meta);
      listElement.append(item);
    }
  }

  function renderPreview(preview) {
    state.preview = preview;
    elements.keepCount.textContent = String(preview.keep.length);
    elements.closeCount.textContent = String(preview.close.length);
    appendTabList(elements.keepList, preview.keep);
    appendTabList(elements.closeList, preview.close);
    renderNotice();

    const info = MODE_INFO[preview.mode];
    const total = preview.keep.length + preview.close.length;
    const parts = [
      `${info.label} / ${SCOPE_LABEL[preview.windowScope]}`,
      `${preview.windowCount} ウィンドウ・${total} タブを確認`,
      `残す ${preview.keep.length} 件 / 閉じる ${preview.close.length} 件`
    ];
    if (preview.mode !== "dedupe-url") parts.push(`有効なルール ${preview.activeRuleCount} 件`);
    if (preview.invalidRuleCount > 0) parts.push(`無効なルール ${preview.invalidRuleCount} 件`);
    elements.previewSummary.textContent = `${parts.join(" ・ ")}。`;

    let runnable = preview.enabled && preview.close.length > 0;
    if (preview.mode !== "dedupe-url" && preview.activeRuleCount === 0) runnable = false;
    if (preview.windowScope === "current" && !Number.isInteger(preview.targetWindowId)) runnable = false;
    elements.closeButton.disabled = !runnable || state.busy;
    elements.closeButton.textContent = `${info.button}（${preview.close.length} 件）`;

    if (!preview.enabled) {
      elements.previewSummary.textContent = "拡張機能は無効です。有効にすると整理を実行できます。";
    } else if (preview.mode !== "dedupe-url" && preview.activeRuleCount === 0) {
      elements.previewSummary.textContent = "有効なルールがありません。安全のため実行できません。";
    } else if (preview.close.length === 0) {
      elements.previewSummary.textContent = "閉じる対象のタブはありません。";
    }
  }

  async function requestPreview({ silent = false } = {}) {
    elements.refreshPreviewButton.disabled = true;
    if (!silent) setMessage(elements.actionMessage, "タブを確認しています。", "");
    try {
      const windowId = await getCurrentWindowId();
      const response = await sendMessage({ type: "getPreview", windowId });
      renderPreview(response.preview);
      if (!silent) setMessage(elements.actionMessage, "確認結果を更新しました。", "success");
      return response.preview;
    } catch (error) {
      state.preview = null;
      elements.closeButton.disabled = true;
      elements.previewSummary.textContent = "タブ一覧を取得できませんでした。";
      setMessage(elements.actionMessage, error instanceof Error ? error.message : "タブ一覧を取得できませんでした。", "error");
      return null;
    } finally {
      elements.refreshPreviewButton.disabled = false;
    }
  }

  function setBusy(busy) {
    state.busy = busy;
    if (busy) {
      elements.closeButton.disabled = true;
      elements.restoreButton.disabled = true;
      elements.exportTabsButton.disabled = true;
      return;
    }
    elements.restoreButton.disabled = !state.restoreStatus.available;
    elements.exportTabsButton.disabled = false;
    if (state.preview) {
      renderPreview(state.preview);
    } else {
      elements.closeButton.disabled = true;
    }
  }

  async function persistAndRefresh(messageElement, successMessage) {
    try {
      await persistSettings();
      renderAll();
      setMessage(messageElement, successMessage, "success");
      await requestPreview({ silent: true });
    } catch (error) {
      setMessage(messageElement, `設定を保存できませんでした: ${error instanceof Error ? error.message : "不明なエラー"}`, "error");
    }
  }

  function resetForm() {
    elements.ruleForm.reset();
    elements.editingId.value = "";
    elements.ruleFormTitle.textContent = "残す URL 正規表現";
    elements.saveButton.textContent = "ルールを保存";
    elements.cancelButton.hidden = true;
  }

  function beginEdit(id) {
    const rule = state.settings.rules.find((item) => item.id === id);
    if (!rule) return;
    elements.editingId.value = rule.id;
    elements.pattern.value = rule.pattern;
    elements.flags.value = rule.flags;
    elements.ruleFormTitle.textContent = "URL 正規表現を編集";
    elements.saveButton.textContent = "変更を保存";
    elements.cancelButton.hidden = false;
    setMessage(elements.formMessage, "");
    elements.pattern.focus();
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const nextPattern = elements.pattern.value.trim();
    const nextFlags = elements.flags.value.trim();
    const validation = validateRuleInput(nextPattern, nextFlags);
    if (!validation.valid) {
      setMessage(elements.formMessage, validation.message, "error");
      elements.pattern.focus();
      return;
    }

    const rules = state.settings.rules.slice();
    const id = elements.editingId.value || createId();
    const index = rules.findIndex((rule) => rule.id === id);
    const nextRule = { id, pattern: nextPattern, flags: nextFlags, enabled: index >= 0 ? rules[index].enabled : true };
    if (index >= 0) {
      rules[index] = nextRule;
    } else {
      if (rules.length >= MAX_RULES) {
        setMessage(elements.formMessage, `ルールは最大 ${MAX_RULES} 件までです。`, "error");
        return;
      }
      rules.push(nextRule);
    }

    state.settings = updateActiveRuleSetRules(state.settings, rules);
    resetForm();
    await persistAndRefresh(elements.formMessage, index >= 0 ? "ルールを更新しました。" : "ルールを保存しました。");
  }

  async function handleRuleListChange(event) {
    const input = event.target.closest("input[data-action='toggle']");
    if (!input) return;
    const rule = state.settings.rules.find((item) => item.id === input.dataset.id);
    if (!rule) return;
    const rules = state.settings.rules.map((item) => (
      item.id === rule.id ? { ...item, enabled: input.checked } : item
    ));
    state.settings = updateActiveRuleSetRules(state.settings, rules);
    await persistAndRefresh(elements.formMessage, "ルールの有効状態を更新しました。");
  }

  async function handleRuleListClick(event) {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const { action, id } = button.dataset;
    if (action === "edit") {
      beginEdit(id);
      return;
    }
    if (action !== "delete") return;

    const rule = state.settings.rules.find((item) => item.id === id);
    if (!rule || !window.confirm(`/${rule.pattern}/${rule.flags} を削除しますか？`)) return;
    const rules = state.settings.rules.filter((item) => item.id !== id);
    state.settings = updateActiveRuleSetRules(state.settings, rules);
    if (elements.editingId.value === id) resetForm();
    await persistAndRefresh(elements.formMessage, "ルールを削除しました。");
  }

  async function switchToRuleSet(id) {
    const next = switchRuleSet(state.settings, id);
    if (!next) return;
    state.settings = next;
    try {
      await persistSettings();
      renderAll();
      setMessage(elements.ruleSetMessage, `「${activeSet().name}」に切り替えました。`, "success");
      await requestPreview({ silent: true });
    } catch (error) {
      setMessage(elements.ruleSetMessage, `切り替えを保存できませんでした: ${error.message}`, "error");
    }
  }

  async function createNewRuleSet({ duplicate = false } = {}) {
    if (state.settings.ruleSets.length >= MAX_RULE_SETS) {
      setMessage(elements.ruleSetMessage, `ルールセットは最大 ${MAX_RULE_SETS} 件までです。`, "error");
      return;
    }
    const current = activeSet();
    const requested = elements.ruleSetName.value.trim()
      || (duplicate ? `${current ? current.name : "ルールセット"} のコピー` : `ルールセット ${state.settings.ruleSets.length + 1}`);
    const name = uniqueRuleSetName(requested);
    const validation = validateRuleSetName(name);
    if (!validation.valid) {
      setMessage(elements.ruleSetMessage, validation.message, "error");
      return;
    }
    try {
      const set = duplicate
        ? duplicateRuleSet(current, name)
        : createRuleSet(name, state.settings.rules);
      state.settings.ruleSets.push(set);
      state.settings.activeRuleSetId = set.id;
      state.settings.rules = set.rules.map((rule) => ({ ...rule }));
      await persistSettings();
      renderAll();
      setMessage(elements.ruleSetMessage, `「${set.name}」を${duplicate ? "複製" : "作成"}しました。`, "success");
      await requestPreview({ silent: true });
    } catch (error) {
      setMessage(elements.ruleSetMessage, `作成できませんでした: ${error.message}`, "error");
    }
  }

  async function renameActiveRuleSet() {
    const current = activeSet();
    if (!current) return;
    const requested = elements.ruleSetName.value.trim();
    const validation = validateRuleSetName(requested);
    if (!validation.valid) {
      setMessage(elements.ruleSetMessage, validation.message, "error");
      return;
    }
    const name = uniqueRuleSetName(requested, current.id);
    try {
      state.settings.ruleSets = state.settings.ruleSets.map((set) => (
        set.id === current.id ? renameRuleSet(set, name) : set
      ));
      await persistSettings();
      renderAll();
      setMessage(elements.ruleSetMessage, `「${name}」に名前を変更しました。`, "success");
      await requestPreview({ silent: true });
    } catch (error) {
      setMessage(elements.ruleSetMessage, `名前を変更できませんでした: ${error.message}`, "error");
    }
  }

  async function deleteActiveRuleSet() {
    const current = activeSet();
    if (!current) return;
    if (state.settings.ruleSets.length <= 1) {
      setMessage(elements.ruleSetMessage, "ルールセットは最低1件必要です。", "error");
      return;
    }
    if (!window.confirm(`「${current.name}」を削除しますか？このルールセットのルールも削除されます。`)) return;
    try {
      state.settings = removeRuleSet(state.settings, current.id);
      await persistSettings();
      renderAll();
      resetForm();
      setMessage(elements.ruleSetMessage, `「${current.name}」を削除しました。`, "success");
      await requestPreview({ silent: true });
    } catch (error) {
      setMessage(elements.ruleSetMessage, `削除できませんでした: ${error.message}`, "error");
    }
  }

  async function refreshRestoreStatus() {
    try {
      const response = await sendMessage({ type: "getRestoreStatus" });
      state.restoreStatus = response.status;
    } catch {
      state.restoreStatus = { available: false, count: 0, closedAt: "" };
    }
    elements.restoreButton.disabled = state.busy || !state.restoreStatus.available;
    elements.restoreButton.title = state.restoreStatus.available
      ? `直前に閉じた ${state.restoreStatus.count} 件のタブを復元します`
      : "復元できるタブはありません";
  }

  async function runClose() {
    const preview = state.preview;
    if (!preview || elements.closeButton.disabled || state.busy) return;
    const info = MODE_INFO[preview.mode];
    const lines = [
      `${info.label}（${SCOPE_LABEL[preview.windowScope]}）で、${preview.close.length} 件のタブを閉じ、${preview.keep.length} 件を残します。`,
      preview.protectPinned ? "ピン留めタブは保護されます。" : "ピン留めタブは保護されません。",
      "",
      "閉じたタブは「直前に閉じたタブを復元」で戻せますが、完全な復元は保証されません。続行しますか？"
    ];
    if (!window.confirm(lines.join("\n"))) {
      setMessage(elements.actionMessage, "一括削除を取り消しました。", "");
      return;
    }

    setBusy(true);
    setMessage(elements.actionMessage, "タブを閉じています。", "");
    try {
      const response = await sendMessage({
        type: "closeNonMatchingTabs",
        windowId: preview.targetWindowId,
        expectedSettingsFingerprint: preview.settingsFingerprint,
        expectedTabsFingerprint: preview.tabsFingerprint
      });
      const result = response.result;
      const modeLabel = MODE_INFO[result.mode] ? MODE_INFO[result.mode].label : "整理";
      setMessage(elements.actionMessage, `${modeLabel}: ${result.closedCount} 件のタブを閉じ、${result.keptCount} 件を残しました。`, "success");
    } catch (error) {
      setMessage(elements.actionMessage, error instanceof Error ? error.message : "タブを閉じられませんでした。", "error");
    } finally {
      setBusy(false);
      await requestPreview({ silent: true });
      await refreshRestoreStatus();
      await loadHistory();
    }
  }

  async function runRestore() {
    if (!state.restoreStatus.available || state.busy) return;
    const text = `直前に閉じた ${state.restoreStatus.count} 件のタブを復元します。元のウィンドウと順序は可能な範囲で維持されます。続行しますか？`;
    if (!window.confirm(text)) return;

    setBusy(true);
    setMessage(elements.actionMessage, "タブを復元しています。", "");
    try {
      const response = await sendMessage({ type: "restoreLastClosedTabs" });
      const result = response.result;
      let message = `${result.restoredCount} 件のタブを復元しました。`;
      if (result.failedCount > 0) message += ` ${result.failedCount} 件は復元できませんでした。`;
      setMessage(elements.actionMessage, message, result.failedCount > 0 ? "warning" : "success");
    } catch (error) {
      setMessage(elements.actionMessage, error instanceof Error ? error.message : "タブを復元できませんでした。", "error");
    } finally {
      setBusy(false);
      await requestPreview({ silent: true });
      await refreshRestoreStatus();
    }
  }

  function formatTimestamp(isoString) {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return isoString;
    return date.toLocaleString("ja-JP", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  }

  function renderHistory() {
    const entries = Array.isArray(state.historyEntries) ? state.historyEntries : [];
    elements.historyBadge.textContent = String(entries.length);
    elements.historyList.replaceChildren();
    if (entries.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty-state";
      empty.textContent = "実行履歴はありません。";
      elements.historyList.append(empty);
      return;
    }
    for (const entry of [...entries].reverse()) {
      const item = document.createElement("li");
      item.className = "history-item";
      const head = document.createElement("div");
      head.className = "history-head";
      const time = document.createElement("span");
      time.className = "history-time";
      time.textContent = formatTimestamp(entry.timestamp);
      const mode = document.createElement("span");
      mode.className = "history-mode";
      mode.textContent = MODE_INFO[entry.mode] ? MODE_INFO[entry.mode].label : entry.mode;
      const status = document.createElement("span");
      status.className = `history-status ${entry.status}`;
      status.textContent = entry.status === "failed" ? "失敗" : "成功";
      head.append(time, mode, status);

      const detail = document.createElement("p");
      detail.className = "history-detail";
      detail.textContent = `${SCOPE_LABEL[entry.windowScope] || entry.windowScope} ・ 残す ${entry.keptCount} 件 / 閉じる ${entry.closedCount} 件`
        + (entry.error ? ` ・ ${entry.error}` : "");

      item.append(head, detail);
      elements.historyList.append(item);
    }
  }

  async function loadHistory() {
    try {
      const response = await sendMessage({ type: "getHistory" });
      state.historyEntries = response.entries;
      renderHistory();
    } catch (error) {
      setMessage(elements.historyMessage, `履歴を取得できませんでした: ${error instanceof Error ? error.message : "不明なエラー"}`, "error");
    }
  }

  async function clearHistory() {
    if (state.historyEntries.length === 0) {
      setMessage(elements.historyMessage, "削除する履歴はありません。", "");
      return;
    }
    if (!window.confirm("この端末に保存した実行履歴をすべて削除しますか？")) return;
    try {
      await sendMessage({ type: "clearHistory" });
      state.historyEntries = [];
      renderHistory();
      setMessage(elements.historyMessage, "実行履歴を削除しました。", "success");
    } catch (error) {
      setMessage(elements.historyMessage, `履歴を削除できませんでした: ${error instanceof Error ? error.message : "不明なエラー"}`, "error");
    }
  }

  function downloadJson(payload, fileName) {
    const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: "application/json" });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = fileName;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
  }

  function exportSettings() {
    const payload = createExportPayload(state.settings);
    downloadJson(payload, `regex-tab-keeper-settings-${new Date().toISOString().slice(0, 10)}.json`);
    setMessage(elements.transferMessage, "設定ファイルをエクスポートしました。", "success");
  }

  async function applySettings(imported, sourceLabel) {
    state.settings = imported;
    await persistSettings();
    renderAll();
    resetForm();
    await requestPreview({ silent: true });
    setMessage(
      elements.transferMessage,
      `${sourceLabel}を適用しました（ルール ${imported.rules.length} 件 / ${MODE_INFO[imported.mode].label} / ${SCOPE_LABEL[imported.windowScope]}）。`,
      "success"
    );
  }

  async function importSettings(file) {
    if (!file) return;
    try {
      if (file.size > MAX_CONFIG_BYTES) {
        throw new Error("設定ファイルが大きすぎます。1 MB 以下の JSON を選択してください。");
      }
      const imported = parseImportedSettings(JSON.parse(await file.text()));
      if (!window.confirm(`現在の設定を、ファイル内の設定（ルール ${imported.rules.length} 件）で置き換えます。続行しますか？`)) {
        setMessage(elements.transferMessage, "インポートを取り消しました。", "");
        return;
      }
      await applySettings(imported, "設定ファイル");
    } catch (error) {
      setMessage(elements.transferMessage, `インポートできませんでした: ${error instanceof Error ? error.message : "設定ファイルを読み込めませんでした。"}`, "error");
    } finally {
      elements.importInput.value = "";
    }
  }

  function collectExportFields() {
    return Object.entries(elements.exportFields)
      .filter(([, input]) => input && input.checked)
      .map(([field]) => field);
  }

  async function exportTabs() {
    const fields = collectExportFields();
    if (fields.length === 0) {
      setMessage(elements.tabExportMessage, "出力項目を1つ以上選んでください。", "error");
      return;
    }
    elements.exportTabsButton.disabled = true;
    setMessage(elements.tabExportMessage, "タブ一覧を作成しています。", "");
    try {
      const response = await sendMessage({
        type: "getTabList",
        scope: elements.tabExportScope.value,
        windowId: await getCurrentWindowId(),
        fields,
        stripQueryAndFragment: elements.stripQueryCheckbox.checked,
        domainOnly: elements.domainOnlyCheckbox.checked
      });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      downloadJson(response.payload, `regex-tab-keeper-tabs-${stamp}.json`);
      setMessage(elements.tabExportMessage, `${response.payload.tabCount} 件のタブを JSON で出力しました。`, "success");
    } catch (error) {
      setMessage(elements.tabExportMessage, `出力できませんでした: ${error instanceof Error ? error.message : "不明なエラー"}`, "error");
    } finally {
      elements.exportTabsButton.disabled = false;
    }
  }

  function renderTestResults(result) {
    elements.testUrlResults.replaceChildren();
    if (result.results.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty-state";
      empty.textContent = "ルールが登録されていません。";
      elements.testUrlResults.append(empty);
      return;
    }
    const statusLabels = {
      match: "一致",
      "no-match": "不一致",
      disabled: "停止中",
      invalid: "構文エラー"
    };
    for (const entry of result.results) {
      const item = document.createElement("li");
      item.className = `test-result ${entry.status}`;
      const code = document.createElement("code");
      code.className = "test-pattern";
      code.textContent = `/${entry.pattern}/${entry.flags}`;
      const status = document.createElement("span");
      status.className = `test-status ${entry.status}`;
      status.textContent = statusLabels[entry.status] || entry.status;
      const row = document.createElement("div");
      row.className = "test-head";
      row.append(code, status);
      item.append(row);
      if (entry.error) {
        const error = document.createElement("p");
        error.className = "test-error";
        error.textContent = entry.error;
        item.append(error);
      }
      elements.testUrlResults.append(item);
    }
  }

  function runUrlTest() {
    const input = elements.testUrlInput.value.trim();
    if (!input) {
      setMessage(elements.testUrlMessage, "テストする URL を入力してください。", "error");
      elements.testUrlInput.focus();
      return;
    }
    try {
      new URL(input);
    } catch {
      setMessage(elements.testUrlMessage, "URL の形式が正しくありません（例: https://example.com/）。", "error");
      elements.testUrlInput.focus();
      return;
    }

    const result = testUrlAgainstRules(input, state.settings.rules, { mode: state.settings.mode });
    renderTestResults(result);
    setMessage(elements.testUrlMessage, "");

    if (state.settings.mode === "dedupe-url") {
      elements.testUrlSummary.textContent = "重複URL整理モードではルールを使わないため、一致結果は分類に使われません。";
      return;
    }
    if (result.activeRuleCount === 0) {
      elements.testUrlSummary.textContent = "有効なルールがありません。この状態では整理を実行できません。";
      return;
    }
    const judgement = result.wouldKeep ? "「残す」" : "「閉じる」";
    elements.testUrlSummary.textContent = `${MODE_INFO[state.settings.mode].label}: 一致 ${result.matched ? "あり" : "なし"} → この URL のタブは${judgement}対象です。`;
  }

  function openConfigDb() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(RULE_SET_DB, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(RULE_SET_STORE)) db.createObjectStore(RULE_SET_STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("IndexedDB を開けませんでした。"));
    });
  }

  async function idbGet(key) {
    const db = await openConfigDb();
    return new Promise((resolve, reject) => {
      const request = db.transaction(RULE_SET_STORE, "readonly").objectStore(RULE_SET_STORE).get(key);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("保存したファイル情報を読み込めませんでした。"));
    });
  }

  async function idbPut(key, value) {
    const db = await openConfigDb();
    return new Promise((resolve, reject) => {
      const request = db.transaction(RULE_SET_STORE, "readwrite").objectStore(RULE_SET_STORE).put(value, key);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error || new Error("ファイル情報を保存できませんでした。"));
    });
  }

  async function idbDelete(key) {
    const db = await openConfigDb();
    return new Promise((resolve, reject) => {
      const request = db.transaction(RULE_SET_STORE, "readwrite").objectStore(RULE_SET_STORE).delete(key);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error || new Error("ファイル情報を削除できませんでした。"));
    });
  }

  async function saveConfigLink(handle) {
    await idbPut(CONFIG_HANDLE_KEY, { handle, fingerprint: state.lastConfigFingerprint });
  }

  async function loadConfigLink() {
    const stored = await idbGet(CONFIG_HANDLE_KEY);
    if (!stored) return null;
    if (stored.handle) {
      return { handle: stored.handle, fingerprint: typeof stored.fingerprint === "string" ? stored.fingerprint : "" };
    }
    return { handle: stored, fingerprint: "" };
  }

  function setConfigButtons() {
    const linked = Boolean(state.configHandle);
    elements.reloadConfigFileButton.disabled = !linked;
    elements.unlinkConfigFileButton.disabled = !linked;
    setBadge(elements.configFileBadge, linked ? "連携中" : "未連携", linked ? "ok" : "");
  }

  async function readConfigFile(handle, { interactive = false } = {}) {
    let permission = "granted";
    if (typeof handle.queryPermission === "function") {
      permission = await handle.queryPermission({ mode: "read" });
      if (permission !== "granted" && interactive && typeof handle.requestPermission === "function") {
        permission = await handle.requestPermission({ mode: "read" });
      }
    }
    if (permission !== "granted") {
      throw new Error("設定ファイルの読み取り許可が必要です。「再読み込み」から許可してください。");
    }
    const file = await handle.getFile();
    if (file.size > MAX_CONFIG_BYTES) {
      throw new Error("設定ファイルが大きすぎます。1 MB 以下の JSON を選択してください。");
    }
    return { text: await file.text(), name: file.name || handle.name || "設定ファイル" };
  }

  async function applyConfigText(text, { sourceLabel, silent = false } = {}) {
    let payload;
    try {
      payload = JSON.parse(text);
    } catch (error) {
      throw new Error(`JSON として読み込めません: ${error instanceof Error ? error.message : "構文エラー"}`);
    }

    const result = validateConfigPayload(payload);
    if (!result.valid || !result.settings) {
      throw new Error(`設定が正しくありません（現在の設定は変更していません）: ${result.errors.slice(0, 3).join(" / ")}`);
    }

    const fingerprint = fingerprintValue(payload);
    if (silent && fingerprint === state.lastConfigFingerprint) {
      return { applied: false, settings: result.settings };
    }

    state.settings = result.settings;
    await persistSettings();
    state.lastConfigFingerprint = fingerprint;
    if (state.configHandle) {
      try {
        await saveConfigLink(state.configHandle);
      } catch {
        // 連携情報を保存できなくても、適用自体は継続する。
      }
    }
    renderAll();
    resetForm();
    await requestPreview({ silent: true });

    const warnings = result.warnings.length > 0 ? ` ${result.warnings.join(" ")}` : "";
    if (!silent) {
      setMessage(
        elements.configFileMessage,
        `${sourceLabel} を適用しました（有効なルール ${result.enabledRuleCount} 件 / ${MODE_INFO[result.settings.mode].label} / ${SCOPE_LABEL[result.settings.windowScope]}）。${warnings}`,
        warnings ? "warning" : "success"
      );
    }
    return { applied: true, settings: result.settings };
  }

  async function syncLinkedConfigFile({ silent = true, interactive = false } = {}) {
    if (!state.configHandle) return false;
    try {
      const file = await readConfigFile(state.configHandle, { interactive });
      const outcome = await applyConfigText(file.text, { sourceLabel: file.name, silent });
      elements.configFileStatus.textContent = `連携中: ${file.name}`;
      if (outcome.applied && silent) {
        setMessage(elements.configFileMessage, `設定ファイル（${file.name}）の変更を反映しました。`, "success");
      }
      return outcome.applied;
    } catch (error) {
      const message = error instanceof Error ? error.message : "設定ファイルを読み込めませんでした。";
      setMessage(elements.configFileMessage, `${message}（現在の設定で続行します）`, "warning");
      if (state.configHandle) {
        elements.configFileStatus.textContent = `連携中: ${state.configHandle.name}（再読み込みが必要です）`;
      }
      return false;
    }
  }

  async function chooseConfigFile() {
    if (typeof window.showOpenFilePicker !== "function") {
      elements.configFileInput.click();
      return;
    }
    try {
      const [handle] = await window.showOpenFilePicker({
        multiple: false,
        types: [{ description: "JSON 設定ファイル", accept: { "application/json": [".json"] } }]
      });
      if (!handle) return;
      state.configHandle = handle;
      setConfigButtons();
      setMessage(elements.configFileMessage, "");
      const file = await readConfigFile(handle, { interactive: true });
      await applyConfigText(file.text, { sourceLabel: file.name });
      elements.configFileStatus.textContent = `連携中: ${file.name}`;
    } catch (error) {
      if (error && error.name === "AbortError") return;
      state.configHandle = null;
      setConfigButtons();
      elements.configFileStatus.textContent = "設定ファイルは未選択です。";
      setMessage(elements.configFileMessage, `設定ファイルを選択できませんでした: ${error instanceof Error ? error.message : "不明なエラー"}`, "error");
    }
  }

  async function reloadConfigFile() {
    if (!state.configHandle) return;
    await syncLinkedConfigFile({ silent: false, interactive: true });
  }

  async function unlinkConfigFile() {
    if (!state.configHandle) return;
    if (!window.confirm(`設定ファイル（${state.configHandle.name}）との連携を解除しますか？現在の設定はそのまま残ります。`)) return;
    try {
      await idbDelete(CONFIG_HANDLE_KEY);
    } catch {
      // 保存情報を消せなくても、画面上の連携は解除する。
    }
    state.configHandle = null;
    state.lastConfigFingerprint = "";
    setConfigButtons();
    elements.configFileStatus.textContent = "設定ファイルは未選択です。";
    setMessage(elements.configFileMessage, "設定ファイルとの連携を解除しました。", "success");
  }

  async function restoreConfigLink() {
    try {
      const stored = await loadConfigLink();
      if (!stored) return;
      state.configHandle = stored.handle;
      state.lastConfigFingerprint = stored.fingerprint;
      setConfigButtons();
      elements.configFileStatus.textContent = `連携中: ${stored.handle.name}`;
      if (typeof stored.handle.queryPermission === "function") {
        const permission = await stored.handle.queryPermission({ mode: "read" });
        if (permission !== "granted") {
          elements.configFileStatus.textContent = `連携中: ${stored.handle.name}（再読み込み時に読み取り許可が必要です）`;
          return;
        }
      }
      await syncLinkedConfigFile({ silent: true });
    } catch (error) {
      setMessage(elements.configFileMessage, `設定ファイルの連携情報を読み込めませんでした: ${error instanceof Error ? error.message : "不明なエラー"}`, "warning");
    }
  }

  async function handleConfigInput() {
    const file = elements.configFileInput.files && elements.configFileInput.files[0];
    if (!file) return;
    try {
      if (file.size > MAX_CONFIG_BYTES) throw new Error("設定ファイルが大きすぎます。1 MB 以下の JSON を選択してください。");
      await applyConfigText(await file.text(), { sourceLabel: file.name });
      elements.configFileStatus.textContent = `読み込み: ${file.name}（連携は保持されません）`;
    } catch (error) {
      setMessage(elements.configFileMessage, `${error instanceof Error ? error.message : "設定ファイルを読み込めませんでした。"}`, "error");
    } finally {
      elements.configFileInput.value = "";
    }
  }

  function bindEvents() {
    const isTabView = new URLSearchParams(window.location.search).get("view") === "tab";
    if (isTabView) {
      elements.openInTabButton.hidden = true;
    } else {
      elements.openInTabButton.addEventListener("click", () => {
        chrome.tabs.create({ url: chrome.runtime.getURL("popup.html?view=tab") });
        window.close();
      });
    }

    elements.enabled.addEventListener("change", async () => {
      const previous = state.settings.enabled;
      state.settings.enabled = elements.enabled.checked;
      try {
        await persistSettings();
        renderNotice();
        await requestPreview({ silent: true });
      } catch (error) {
        state.settings.enabled = previous;
        elements.enabled.checked = previous;
        setMessage(elements.actionMessage, `有効状態を保存できませんでした: ${error.message}`, "error");
      }
    });

    for (const control of [elements.modeSelect, elements.windowScopeSelect, elements.protectPinned]) {
      control.addEventListener("change", async () => {
        const previous = state.settings;
        state.settings = {
          ...state.settings,
          mode: elements.modeSelect.value,
          windowScope: elements.windowScopeSelect.value,
          protectPinned: elements.protectPinned.checked
        };
        try {
          await persistSettings();
          renderNotice();
          await requestPreview({ silent: true });
        } catch (error) {
          state.settings = previous;
          renderSettingsControls();
          renderNotice();
          setMessage(elements.actionMessage, `設定を保存できませんでした: ${error.message}`, "error");
        }
      });
    }

    elements.historyEnabledInput.addEventListener("change", async () => {
      state.settings.historyEnabled = elements.historyEnabledInput.checked;
      try {
        await persistSettings();
        await requestPreview({ silent: true });
      } catch (error) {
        setMessage(elements.historyMessage, `設定を保存できませんでした: ${error.message}`, "error");
      }
    });
    elements.historySaveUrlsInput.addEventListener("change", async () => {
      state.settings.historySaveTabUrls = elements.historySaveUrlsInput.checked;
      try {
        await persistSettings();
        await requestPreview({ silent: true });
      } catch (error) {
        setMessage(elements.historyMessage, `設定を保存できませんでした: ${error.message}`, "error");
      }
    });

    elements.ruleForm.addEventListener("submit", handleSubmit);
    elements.cancelButton.addEventListener("click", () => {
      resetForm();
      setMessage(elements.formMessage, "");
    });
    elements.ruleList.addEventListener("click", handleRuleListClick);
    elements.ruleList.addEventListener("change", handleRuleListChange);

    elements.ruleSetSelect.addEventListener("change", () => switchToRuleSet(elements.ruleSetSelect.value));
    elements.createRuleSetButton.addEventListener("click", () => createNewRuleSet({ duplicate: false }));
    elements.duplicateRuleSetButton.addEventListener("click", () => createNewRuleSet({ duplicate: true }));
    elements.renameRuleSetButton.addEventListener("click", renameActiveRuleSet);
    elements.deleteRuleSetButton.addEventListener("click", deleteActiveRuleSet);

    elements.refreshPreviewButton.addEventListener("click", async () => {
      await syncLinkedConfigFile({ silent: true });
      await requestPreview();
    });
    elements.closeButton.addEventListener("click", runClose);
    elements.restoreButton.addEventListener("click", runRestore);

    elements.chooseConfigFileButton.addEventListener("click", chooseConfigFile);
    elements.reloadConfigFileButton.addEventListener("click", reloadConfigFile);
    elements.unlinkConfigFileButton.addEventListener("click", unlinkConfigFile);
    elements.configFileInput.addEventListener("change", handleConfigInput);

    elements.testUrlButton.addEventListener("click", runUrlTest);
    elements.testUrlInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        runUrlTest();
      }
    });

    elements.clearHistoryButton.addEventListener("click", clearHistory);
    elements.exportButton.addEventListener("click", exportSettings);
    elements.importInput.addEventListener("change", () => importSettings(elements.importInput.files && elements.importInput.files[0]));
    elements.exportTabsButton.addEventListener("click", exportTabs);
  }

  async function init() {
    bindEvents();
    setConfigButtons();
    try {
      await loadSettings();
    } catch (error) {
      setMessage(elements.actionMessage, `設定を読み込めませんでした: ${error instanceof Error ? error.message : "不明なエラー"}`, "error");
    }
    renderAll();
    await restoreConfigLink();
    await requestPreview({ silent: true });
    await refreshRestoreStatus();
    await loadHistory();
  }

  init();
})();
