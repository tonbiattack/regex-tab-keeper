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
    addPresetSites,
    SITE_PRESETS,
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
    testUrlAgainstRules,
    createRuleSetExport,
    parseRuleSetPayload,
    mergeRuleSet,
    diffSettings,
    MAX_MATCHABLE_URL_LENGTH
  } = core;
  const matcher = globalThis.RegexTabKeeperMatcher;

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
    pendingConfig: null,
    tabGroups: [],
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
    presetSiteList: $("#presetSiteList"),
    addPresetSitesButton: $("#addPresetSitesButton"),
    presetMessage: $("#presetMessage"),
    ruleSetSelect: $("#ruleSetSelect"),
    ruleSetName: $("#ruleSetName"),
    ruleSetBadge: $("#ruleSetBadge"),
    createRuleSetButton: $("#createRuleSetButton"),
    duplicateRuleSetButton: $("#duplicateRuleSetButton"),
    renameRuleSetButton: $("#renameRuleSetButton"),
    deleteRuleSetButton: $("#deleteRuleSetButton"),
    exportRuleSetButton: $("#exportRuleSetButton"),
    importRuleSetButton: $("#importRuleSetButton"),
    importRuleSetInput: $("#importRuleSetInput"),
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
    configDiffPanel: $("#configDiffPanel"),
    configDiffSummary: $("#configDiffSummary"),
    configDiffList: $("#configDiffList"),
    applyConfigDiffButton: $("#applyConfigDiffButton"),
    cancelConfigDiffButton: $("#cancelConfigDiffButton"),
    tabGroupsBadge: $("#tabGroupsBadge"),
    tabGroupsList: $("#tabGroupsList"),
    refreshTabGroupsButton: $("#refreshTabGroupsButton"),
    tabGroupsMessage: $("#tabGroupsMessage"),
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
    renderPresetSites();
    renderTabGroups();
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

  function renderPresetSites() {
    const existing = new Set(state.settings.rules.map((rule) => rule.pattern));
    elements.presetSiteList.replaceChildren();
    for (const preset of SITE_PRESETS) {
      const label = document.createElement("label");
      label.className = "preset-item";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = preset.id;
      const registered = existing.has(preset.pattern);
      checkbox.disabled = registered;
      const text = document.createElement("span");
      text.textContent = registered ? `${preset.name}（登録済み）` : preset.name;
      label.append(checkbox, text);
      elements.presetSiteList.append(label);
    }
  }

  async function handleAddPresetSites() {
    const checked = [...elements.presetSiteList.querySelectorAll("input[type='checkbox']:checked")];
    if (checked.length === 0) {
      setMessage(elements.presetMessage, "追加するサイトを選択してください。", "error");
      return;
    }
    const before = state.settings.rules.length;
    let next;
    try {
      next = addPresetSites(state.settings, checked.map((item) => item.value));
    } catch (error) {
      setMessage(elements.presetMessage, error.message, "error");
      return;
    }
    const added = next.rules.length - before;
    if (added === 0) {
      setMessage(elements.presetMessage, "選択したサイトはすでに登録されています。", "info");
      return;
    }
    await persistSettings(next);
    renderAll();
    setMessage(elements.presetMessage, `${added} 件のサイトを追加しました。`, "ok");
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
    if (preview.unsafeRuleCount > 0) parts.push(`危険なため評価しないルール ${preview.unsafeRuleCount} 件`);
    if (preview.protectedGroupIds && preview.protectedGroupIds.length > 0) parts.push(`保護グループ ${preview.protectedGroupIds.length} 件`);
    elements.previewSummary.textContent = `${parts.join(" ・ ")}。`;

    let runnable = preview.enabled && preview.close.length > 0;
    if (preview.mode !== "dedupe-url" && preview.activeRuleCount === 0) runnable = false;
    if (preview.windowScope === "current" && !Number.isInteger(preview.targetWindowId)) runnable = false;
    if (preview.matchingTimedOut) runnable = false;
    if (preview.blockedByUnsafe) runnable = false;
    elements.closeButton.disabled = !runnable || state.busy;
    elements.closeButton.textContent = `${info.button}（${preview.close.length} 件）`;

    if (preview.matchingTimedOut) {
      elements.previewSummary.textContent = "正規表現の評価が時間内に終わらなかったため、安全のため実行できません。ルールを見直してください。";
    } else if (preview.blockedByUnsafe) {
      elements.previewSummary.textContent = "危険な正規表現（過剰なバックトラッキング）が含まれているため、安全のため実行できません。ルールを見直してください。";
    } else if (!preview.enabled) {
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

  function sanitizeFileName(name) {
    return String(name || "rule-set")
      .replace(/[\\/:*?"<>|\s]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "rule-set";
  }

  function exportRuleSet() {
    const set = activeSet();
    if (!set) {
      setMessage(elements.ruleSetMessage, "書き出すルールセットがありません。", "error");
      return;
    }
    const date = new Date().toISOString().slice(0, 10);
    downloadJson(createRuleSetExport(set), `regex-tab-keeper-ruleset-${sanitizeFileName(set.name)}-${date}.json`);
    setMessage(elements.ruleSetMessage, `ルールセット「${set.name}」を書き出しました（${set.rules.length} 件）。`, "success");
  }

  async function importRuleSet(file) {
    if (!file) return;
    try {
      if (file.size > MAX_CONFIG_BYTES) throw new Error("設定ファイルが大きすぎます。1 MB 以下の JSON を選択してください。");
      const incoming = parseRuleSetPayload(JSON.parse(await file.text()));
      const outcome = mergeRuleSet(state.settings, incoming);
      state.settings = outcome.settings;
      await persistSettings();
      renderAll();
      resetForm();
      await requestPreview({ silent: true });
      setMessage(
        elements.ruleSetMessage,
        outcome.renamed
          ? `ルールセット「${incoming.name}」を「${outcome.ruleSet.name}」として追加しました（名前が重複したため）。`
          : `ルールセット「${outcome.ruleSet.name}」を追加しました（${outcome.ruleSet.rules.length} 件）。`,
        "success"
      );
    } catch (error) {
      setMessage(elements.ruleSetMessage, `ルールセットを読み込めませんでした: ${error instanceof Error ? error.message : "不明なエラー"}`, "error");
    } finally {
      elements.importRuleSetInput.value = "";
    }
  }

  async function loadTabGroups() {
    try {
      const response = await sendMessage({ type: "getTabGroups" });
      state.tabGroups = Array.isArray(response.groups) ? response.groups : [];
      renderTabGroups();
      return true;
    } catch (error) {
      state.tabGroups = [];
      renderTabGroups();
      setMessage(elements.tabGroupsMessage, `グループ一覧を取得できませんでした: ${error instanceof Error ? error.message : "不明なエラー"}`, "warning");
      return false;
    }
  }

  function groupDisplayName(group) {
    return group.title && group.title.trim() ? group.title : "（名前のないグループ）";
  }

  function renderTabGroups() {
    const { settings, tabGroups } = state;
    const protectedIds = new Set(settings.protectedGroupIds);
    elements.tabGroupsBadge.textContent = `${settings.protectedGroupIds.length}`;
    elements.tabGroupsList.replaceChildren();

    if (tabGroups.length === 0 && protectedIds.size === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = "タブグループはありません。Chrome でグループを作ると、ここに表示されます。";
      elements.tabGroupsList.append(empty);
      return;
    }

    for (const group of tabGroups) {
      const label = document.createElement("label");
      label.className = "group-item";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = protectedIds.has(group.id);
      checkbox.dataset.groupId = String(group.id);
      const text = document.createElement("span");
      text.className = "group-text";
      const dot = document.createElement("span");
      dot.className = `group-dot ${group.color || "grey"}`;
      const name = document.createElement("span");
      name.className = "group-name";
      name.textContent = groupDisplayName(group);
      const meta = document.createElement("span");
      meta.className = "group-meta";
      meta.textContent = `${group.tabCount} タブ ・ W${group.windowId}`;
      text.append(dot, name, meta);
      label.append(checkbox, text);
      elements.tabGroupsList.append(label);
    }

    const knownIds = new Set(tabGroups.map((group) => group.id));
    const missingIds = settings.protectedGroupIds.filter((id) => !knownIds.has(id));
    if (missingIds.length > 0) {
      const note = document.createElement("p");
      note.className = "hint warning-text";
      note.textContent = `閉じた、または見つからないグループが ${missingIds.length} 件保護されています。該当グループがないため、その保護は現在効果がありません。`;
      elements.tabGroupsList.append(note);
    }
  }

  async function toggleProtectedGroup(groupId, checked) {
    const ids = new Set(state.settings.protectedGroupIds);
    if (checked) ids.add(groupId);
    else ids.delete(groupId);
    state.settings = {
      ...state.settings,
      protectedGroupIds: [...ids]
    };
    try {
      await persistSettings();
      renderTabGroups();
      setMessage(elements.tabGroupsMessage, checked ? "グループを保護しました。プレビューにも反映されます。" : "グループの保護を解除しました。", "success");
      await requestPreview({ silent: true });
    } catch (error) {
      renderTabGroups();
      setMessage(elements.tabGroupsMessage, `保護の設定を保存できませんでした: ${error instanceof Error ? error.message : "不明なエラー"}`, "error");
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
      invalid: "構文エラー",
      unsafe: "危険（評価しない）",
      "too-long": "URL が長すぎる",
      timeout: "タイムアウト",
      error: "評価エラー"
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

  async function runUrlTest() {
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

    const tooLong = input.length > MAX_MATCHABLE_URL_LENGTH;
    const entries = state.settings.rules.map((rule) => {
      const pattern = typeof rule.pattern === "string" ? rule.pattern.trim() : "";
      const flags = typeof rule.flags === "string" ? rule.flags.trim() : "";
      const enabled = rule.enabled !== false;
      const base = { id: typeof rule.id === "string" ? rule.id : null, pattern, flags, enabled };
      if (!enabled) return { ...base, status: "disabled" };
      const validation = validateRuleInput(pattern, flags);
      if (!validation.valid) return { ...base, status: "invalid", error: validation.message };
      const risk = core.analyzeRegexRisk(pattern);
      if (risk.level === "high") {
        return { ...base, status: "unsafe", error: `危険な正規表現のため評価しません（${risk.reasons.join(" / ")}）。` };
      }
      if (tooLong) {
        return { ...base, status: "too-long", error: `URL が ${MAX_MATCHABLE_URL_LENGTH} 文字を超えるため評価しません。` };
      }
      return { ...base, risk };
    });

    const evaluable = entries.filter((entry) => !entry.status);
    let timedOut = false;
    if (evaluable.length > 0) {
      setMessage(elements.testUrlMessage, "正規表現を評価しています。", "");
      const outcome = await matcher.matchRulesForUrl(evaluable, input, { timeoutMs: 1000 });
      if (outcome.timedOut) {
        timedOut = true;
        for (const entry of evaluable) {
          entry.status = "timeout";
          entry.error = "評価が 1 秒以内に終わらなかったため中断しました。";
        }
      } else if (outcome.error || !outcome.matched) {
        for (const entry of evaluable) {
          entry.status = "error";
          entry.error = outcome.error || "正規表現を評価できませんでした。";
        }
      } else {
        evaluable.forEach((entry, index) => {
          entry.status = outcome.matched[index] ? "match" : "no-match";
        });
      }
    }

    const matched = entries.some((entry) => entry.status === "match");
    const activeRuleCount = entries.filter((entry) => entry.status === "match" || entry.status === "no-match").length;
    const unsafeRuleCount = entries.filter((entry) => entry.status === "unsafe").length;
    const result = {
      url: input,
      matched,
      tooLong,
      timedOut,
      activeRuleCount,
      unsafeRuleCount,
      results: entries
    };
    result.wouldKeep = activeRuleCount > 0 && !tooLong && !timedOut
      ? (state.settings.mode === "close-matching" ? !matched : matched)
      : null;

    renderTestResults(result);
    setMessage(elements.testUrlMessage, "");

    if (timedOut) {
      elements.testUrlSummary.textContent = "評価が時間内に終わらなかったため中断しました（UI は停止していません）。危険なルールを見直してください。";
      return;
    }
    if (state.settings.mode === "dedupe-url") {
      elements.testUrlSummary.textContent = "重複URL整理モードではルールを使わないため、一致結果は分類に使われません。";
      return;
    }
    if (tooLong) {
      elements.testUrlSummary.textContent = `URL が ${MAX_MATCHABLE_URL_LENGTH} 文字を超えるため、この URL のタブは安全のため残されます。`;
      return;
    }
    if (unsafeRuleCount > 0 && activeRuleCount === 0) {
      elements.testUrlSummary.textContent = "危険な正規表現が含まれているため、この状態では整理を実行できません。ルールを見直してください。";
      return;
    }
    if (activeRuleCount === 0) {
      elements.testUrlSummary.textContent = "有効なルールがありません。この状態では整理を実行できません。";
      return;
    }
    const judgement = result.wouldKeep ? "「残す」" : "「閉じる」";
    const caution = unsafeRuleCount > 0 ? "（危険なルールは評価から除外。実行は不可）" : "";
    elements.testUrlSummary.textContent = `${MODE_INFO[state.settings.mode].label}: 一致 ${result.matched ? "あり" : "なし"} → この URL のタブは${judgement}対象です。${caution}`;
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

  function describeMode(value) {
    return MODE_INFO[value] ? MODE_INFO[value].label : String(value);
  }

  function describeScope(value) {
    return SCOPE_LABEL[value] || String(value);
  }

  function describeValue(key, value) {
    if (key === "mode") return describeMode(value);
    if (key === "windowScope") return describeScope(value);
    return value;
  }

  function formatDiffRule(rule) {
    const label = `/${rule.pattern}/${rule.flags}`;
    return rule.enabled === false ? `${label}（停止中）` : label;
  }

  function appendDiffItem(kind, text) {
    const item = document.createElement("li");
    item.className = `diff-item ${kind}`;
    item.textContent = text;
    elements.configDiffList.append(item);
  }

  function renderConfigDiff(diff, sourceLabel) {
    elements.configDiffList.replaceChildren();
    let changeCount = 0;

    for (const change of diff.scalarChanges || []) {
      appendDiffItem("change", `${change.label}: ${describeValue(change.key, change.from)} → ${describeValue(change.key, change.to)}`);
      changeCount += 1;
    }

    const ruleSetDiff = diff.ruleSets || {};
    for (const set of ruleSetDiff.added || []) {
      appendDiffItem("add", `ルールセットを追加: 「${set.name}」（${set.ruleCount} 件）`);
      changeCount += 1;
    }
    for (const set of ruleSetDiff.removed || []) {
      appendDiffItem("remove", `ルールセットを削除: 「${set.name}」（${set.ruleCount} 件）`);
      changeCount += 1;
    }
    for (const rename of ruleSetDiff.renamed || []) {
      appendDiffItem("change", `ルールセット名を変更: 「${rename.from}」→「${rename.to}」`);
      changeCount += 1;
    }
    for (const entry of ruleSetDiff.changed || []) {
      const { added = [], removed = [], modified = [] } = entry;
      appendDiffItem(
        "change",
        `ルールセット「${entry.name}」: 追加 ${added.length} 件 / 削除 ${removed.length} 件 / 変更 ${modified.length} 件`
      );
      changeCount += added.length + removed.length + modified.length;
      for (const rule of added) appendDiffItem("add", `+ ${formatDiffRule(rule)}（「${entry.name}」）`);
      for (const rule of removed) appendDiffItem("remove", `- ${formatDiffRule(rule)}（「${entry.name}」）`);
      for (const change of modified) {
        appendDiffItem("change", `~ ${formatDiffRule(change.before)} → ${formatDiffRule(change.after)}（「${entry.name}」）`);
      }
    }
    if (diff.activeRuleSet) {
      appendDiffItem("change", `使用するルールセット: 「${diff.activeRuleSet.from}」→「${diff.activeRuleSet.to}」`);
      changeCount += 1;
    }
    if (diff.protectedGroups) {
      appendDiffItem("change", `保護するタブグループ: ${diff.protectedGroups.from} 件 → ${diff.protectedGroups.to} 件`);
      changeCount += 1;
    }

    const warnings = diff.warnings && diff.warnings.length > 0 ? ` 注意: ${diff.warnings.join(" ")}` : "";
    elements.configDiffSummary.textContent = `${sourceLabel} の内容を反映すると ${changeCount} 件の変更があります。適用前に内容を確認してください。${warnings}`;
    elements.configDiffSummary.className = `diff-summary${warnings ? " warning" : ""}`;
  }

  function clearConfigDiff() {
    state.pendingConfig = null;
    elements.configDiffPanel.hidden = true;
    elements.configDiffList.replaceChildren();
    elements.configDiffSummary.textContent = "";
  }

  function showConfigDiff(prepared) {
    const diff = diffSettings(state.settings, prepared.result.settings);
    if (!diff.changed) {
      clearConfigDiff();
      return false;
    }
    state.pendingConfig = prepared;
    renderConfigDiff(diff, prepared.sourceLabel);
    elements.configDiffPanel.hidden = false;
    return true;
  }

  async function applyPreparedConfig() {
    const prepared = state.pendingConfig;
    if (!prepared) return { applied: false };
    const result = prepared.result;
    state.settings = result.settings;
    await persistSettings();
    state.lastConfigFingerprint = prepared.fingerprint;
    if (state.configHandle) {
      try {
        await saveConfigLink(state.configHandle);
      } catch {
        // 連携情報を保存できなくても、適用自体は継続する。
      }
    }
    clearConfigDiff();
    renderAll();
    resetForm();
    await requestPreview({ silent: true });

    const warnings = result.warnings.length > 0 ? ` ${result.warnings.join(" ")}` : "";
    setMessage(
      elements.configFileMessage,
      `${prepared.sourceLabel} を適用しました（有効なルール ${result.enabledRuleCount} 件 / ${MODE_INFO[result.settings.mode].label} / ${SCOPE_LABEL[result.settings.windowScope]}）。${warnings}`,
      warnings ? "warning" : "success"
    );
    return { applied: true, settings: result.settings };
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
      return { applied: false, unchanged: true, settings: result.settings };
    }

    const prepared = { result, fingerprint, sourceLabel };
    if (!showConfigDiff(prepared)) {
      state.lastConfigFingerprint = fingerprint;
      if (state.configHandle) {
        try {
          await saveConfigLink(state.configHandle);
        } catch {
          // 変更なしの連携情報保存失敗は無視する。
        }
      }
      return { applied: false, unchanged: true, settings: result.settings };
    }
    return { applied: false, pending: true, settings: result.settings };
  }

  async function syncLinkedConfigFile({ silent = true, interactive = false } = {}) {
    if (!state.configHandle) return false;
    try {
      const file = await readConfigFile(state.configHandle, { interactive });
      const outcome = await applyConfigText(file.text, { sourceLabel: file.name, silent });
      if (outcome.pending) {
        elements.configFileStatus.textContent = `連携中: ${file.name}（未適用の変更あり）`;
        setMessage(
          elements.configFileMessage,
          `設定ファイル（${file.name}）に変更があります。差分を確認して「変更内容を適用」を押してください。`,
          "warning"
        );
      } else if (outcome.applied) {
        elements.configFileStatus.textContent = `連携中: ${file.name}`;
        if (silent) setMessage(elements.configFileMessage, `設定ファイル（${file.name}）の変更を反映しました。`, "success");
      } else {
        elements.configFileStatus.textContent = `連携中: ${file.name}`;
        if (!silent) setMessage(elements.configFileMessage, `設定ファイル（${file.name}）に変更はありません。`, "");
      }
      return Boolean(outcome.applied);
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
      const outcome = await applyConfigText(file.text, { sourceLabel: file.name });
      if (outcome.pending) {
        elements.configFileStatus.textContent = `連携中: ${file.name}（未適用の変更あり）`;
        setMessage(elements.configFileMessage, "ファイルの内容を確認し、差分を確認してから適用してください。", "warning");
      } else {
        elements.configFileStatus.textContent = `連携中: ${file.name}`;
        setMessage(elements.configFileMessage, "選択した設定ファイルに変更はありませんでした。", "");
      }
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
    clearConfigDiff();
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
      const outcome = await applyConfigText(await file.text(), { sourceLabel: file.name });
      if (outcome.pending) {
        elements.configFileStatus.textContent = `読み込み: ${file.name}（未適用の変更あり）`;
        setMessage(elements.configFileMessage, "差分を確認して「変更内容を適用」を押してください。", "warning");
      } else {
        elements.configFileStatus.textContent = `読み込み: ${file.name}（連携は保持されません）`;
        setMessage(elements.configFileMessage, "選択した設定ファイルに変更はありませんでした。", "");
      }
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
    elements.addPresetSitesButton.addEventListener("click", handleAddPresetSites);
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
    elements.exportRuleSetButton.addEventListener("click", exportRuleSet);
    elements.importRuleSetButton.addEventListener("click", () => elements.importRuleSetInput.click());
    elements.importRuleSetInput.addEventListener("change", () => importRuleSet(elements.importRuleSetInput.files && elements.importRuleSetInput.files[0]));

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
    elements.applyConfigDiffButton.addEventListener("click", applyPreparedConfig);
    elements.cancelConfigDiffButton.addEventListener("click", () => {
      clearConfigDiff();
      setMessage(elements.configFileMessage, "設定ファイルの変更を適用せずに取り消しました。", "");
    });

    elements.refreshTabGroupsButton.addEventListener("click", loadTabGroups);
    elements.tabGroupsList.addEventListener("change", (event) => {
      const checkbox = event.target.closest("input[data-group-id]");
      if (!checkbox) return;
      const groupId = Number.parseInt(checkbox.dataset.groupId, 10);
      if (Number.isFinite(groupId)) toggleProtectedGroup(groupId, checkbox.checked);
    });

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
    await loadTabGroups();
  }

  init();
})();
