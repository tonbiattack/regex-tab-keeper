(() => {
  "use strict";

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    rules: [],
    mode: "keep-matching",
    windowScope: "all",
    protectPinned: true,
    ruleSets: [],
    activeRuleSetId: null,
    historyEnabled: true,
    historySaveTabUrls: false
  });
  const MAX_RULES = 100;
  const MAX_PATTERN_LENGTH = 500;
  const VALID_FLAGS = new Set(["d", "g", "i", "m", "s", "u", "v", "y"]);
  const MODES = Object.freeze(["keep-matching", "close-matching", "dedupe-url"]);
  const WINDOW_SCOPES = Object.freeze(["all", "current"]);
  const MAX_RULE_SETS = 20;
  const MAX_RULE_SET_NAME_LENGTH = 50;
  const MAX_HISTORY_ENTRIES = 50;
  const MAX_CLOSED_BATCH = 200;
  const MAX_CONFIG_BYTES = 1024 * 1024;
  const DEFAULT_RULE_SET_ID = "default-rule-set";
  const DEFAULT_RULE_SET_NAME = "既定のルールセット";
  const EXPORT_FORMAT = "regex-tab-keeper";
  const EXPORT_VERSION = 2;
  const SUPPORTED_EXPORT_VERSIONS = Object.freeze([1, 2]);
  const TAB_LIST_FORMAT = "regex-tab-keeper-tabs";
  const TAB_LIST_FIELDS = Object.freeze(["title", "url", "windowId", "pinned", "index", "active"]);

  function createId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function normalizeFlags(value) {
    if (typeof value !== "string") return "";
    return value.trim();
  }

  function validateFlags(flags) {
    const used = new Set();
    for (const flag of flags) {
      if (!VALID_FLAGS.has(flag) || used.has(flag)) {
        return { valid: false, message: "フラグには JavaScript 正規表現で使える重複のない文字だけを指定してください。" };
      }
      used.add(flag);
    }
    return { valid: true };
  }

  function validateRuleInput(pattern, flags = "") {
    if (typeof pattern !== "string" || !pattern.trim()) {
      return { valid: false, message: "URL 正規表現を入力してください。" };
    }
    if (pattern.trim().length > MAX_PATTERN_LENGTH) {
      return { valid: false, message: `URL 正規表現は ${MAX_PATTERN_LENGTH} 文字以内にしてください。` };
    }

    const normalizedFlags = normalizeFlags(flags);
    const flagValidation = validateFlags(normalizedFlags);
    if (!flagValidation.valid) return flagValidation;

    try {
      new RegExp(pattern.trim(), normalizedFlags);
      return { valid: true };
    } catch (error) {
      return {
        valid: false,
        message: `正規表現の形式が正しくありません: ${error instanceof Error ? error.message : "構文エラー"}`
      };
    }
  }

  function normalizeRules(value, { strict = false } = {}) {
    if (!Array.isArray(value)) return [];

    const ids = new Set();
    const rules = [];
    for (const rule of value.slice(0, MAX_RULES)) {
      if (!rule || typeof rule !== "object" || Array.isArray(rule)) {
        if (strict) throw new Error("ルールの形式が正しくありません。");
        continue;
      }

      const pattern = typeof rule.pattern === "string" ? rule.pattern.trim() : "";
      const flags = normalizeFlags(rule.flags);
      const validation = validateRuleInput(pattern, flags);
      if (!validation.valid) {
        if (strict) throw new Error(validation.message);
        continue;
      }

      let id = typeof rule.id === "string" && rule.id.trim() ? rule.id.trim() : createId();
      while (ids.has(id)) id = createId();
      ids.add(id);
      rules.push({
        id,
        pattern,
        flags,
        enabled: rule.enabled !== false
      });
    }
    return rules;
  }

  function compileEnabledRules(rules) {
    const compiled = [];
    const invalid = [];
    for (const rule of normalizeRules(rules)) {
      if (!rule.enabled) continue;
      try {
        compiled.push({ ...rule, regex: new RegExp(rule.pattern, rule.flags) });
      } catch (error) {
        invalid.push({ rule, error });
      }
    }
    return { compiled, invalid };
  }

  function getTabUrl(tab) {
    if (!tab || typeof tab !== "object") return "";
    return typeof tab.url === "string" && tab.url ? tab.url : (typeof tab.pendingUrl === "string" ? tab.pendingUrl : "");
  }

  function matchesAnyRule(url, compiledRules) {
    if (!url) return false;
    return compiledRules.some(({ regex }) => {
      regex.lastIndex = 0;
      return regex.test(url);
    });
  }

  function normalizeMode(value, { strict = false } = {}) {
    if (value === undefined || value === null) return DEFAULT_SETTINGS.mode;
    if (MODES.includes(value)) return value;
    if (strict) throw new Error(`モードの値が正しくありません: ${String(value)}`);
    return DEFAULT_SETTINGS.mode;
  }

  function normalizeWindowScope(value, { strict = false } = {}) {
    if (value === undefined || value === null) return DEFAULT_SETTINGS.windowScope;
    if (WINDOW_SCOPES.includes(value)) return value;
    if (strict) throw new Error(`ウィンドウ範囲の値が正しくありません: ${String(value)}`);
    return DEFAULT_SETTINGS.windowScope;
  }

  function normalizeBoolean(value, fallback, { strict = false, label = "設定値" } = {}) {
    if (value === undefined || value === null) return fallback;
    if (typeof value === "boolean") return value;
    if (strict) throw new Error(`${label}の値が正しくありません。`);
    return fallback;
  }

  function validateRuleSetName(name) {
    if (typeof name !== "string" || !name.trim()) {
      return { valid: false, message: "ルールセット名を入力してください。" };
    }
    if (name.trim().length > MAX_RULE_SET_NAME_LENGTH) {
      return { valid: false, message: `ルールセット名は ${MAX_RULE_SET_NAME_LENGTH} 文字以内にしてください。` };
    }
    return { valid: true };
  }

  function normalizeRuleSets(value, { strict = false } = {}) {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) {
      if (strict) throw new Error("ルールセットの形式が正しくありません。");
      return [];
    }
    if (strict && value.length > MAX_RULE_SETS) {
      throw new Error(`ルールセットは最大 ${MAX_RULE_SETS} 件までです。`);
    }

    const ids = new Set();
    const names = new Set();
    const sets = [];
    for (const entry of value.slice(0, MAX_RULE_SETS)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        if (strict) throw new Error("ルールセットの形式が正しくありません。");
        continue;
      }
      const nameValidation = validateRuleSetName(entry.name);
      if (!nameValidation.valid) {
        if (strict) throw new Error(nameValidation.message);
        continue;
      }
      const name = entry.name.trim();
      if (names.has(name)) {
        if (strict) throw new Error(`ルールセット名が重複しています: ${name}`);
      }
      names.add(name);

      let id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : createId();
      if (ids.has(id)) {
        if (strict) throw new Error(`ルールセットのIDが重複しています: ${id}`);
        id = createId();
      }
      ids.add(id);

      if (!Array.isArray(entry.rules)) {
        if (strict) throw new Error(`ルールセット「${name}」にルール配列がありません。`);
        sets.push({ id, name, rules: [] });
        continue;
      }
      if (strict && entry.rules.length > MAX_RULES) {
        throw new Error(`ルールセット「${name}」のルールは最大 ${MAX_RULES} 件までです。`);
      }
      sets.push({ id, name, rules: normalizeRules(entry.rules, { strict }) });
    }
    return sets;
  }

  function createRuleSet(name, rules = []) {
    const validation = validateRuleSetName(name);
    if (!validation.valid) throw new Error(validation.message);
    return { id: createId(), name: name.trim(), rules: normalizeRules(rules) };
  }

  function duplicateRuleSet(set, name) {
    const baseName = set && typeof set.name === "string" && set.name.trim() ? set.name.trim() : DEFAULT_RULE_SET_NAME;
    return createRuleSet(name || `${baseName} のコピー`, set && Array.isArray(set.rules) ? set.rules : []);
  }

  function renameRuleSet(set, name) {
    const validation = validateRuleSetName(name);
    if (!validation.valid) throw new Error(validation.message);
    return {
      ...(set && typeof set === "object" ? set : {}),
      name: name.trim(),
      rules: cloneRules(set && set.rules)
    };
  }

  function removeRuleSet(settings, ruleSetId) {
    const normalized = normalizeSettings(settings);
    if (normalized.ruleSets.length <= 1) {
      throw new Error("ルールセットは最低1件必要です。");
    }
    const remaining = normalized.ruleSets.filter((set) => set.id !== ruleSetId);
    if (remaining.length === normalized.ruleSets.length) {
      throw new Error("削除するルールセットが見つかりません。");
    }
    const activeRuleSetId = remaining.some((set) => set.id === normalized.activeRuleSetId)
      ? normalized.activeRuleSetId
      : remaining[0].id;
    return normalizeSettings({
      ...normalized,
      ruleSets: remaining,
      activeRuleSetId,
      rules: []
    });
  }

  function cloneRules(rules) {
    return (Array.isArray(rules) ? rules : []).map((rule) => ({ ...rule }));
  }

  function normalizeSettings(rawValue, { strict = false } = {}) {
    const raw = rawValue && typeof rawValue === "object" && !Array.isArray(rawValue) ? rawValue : {};
    if (strict && (!rawValue || typeof rawValue !== "object" || Array.isArray(rawValue))) {
      throw new Error("設定オブジェクトの形式が正しくありません。");
    }

    const enabled = normalizeBoolean(raw.enabled, DEFAULT_SETTINGS.enabled, { strict, label: "有効・無効の設定値" });
    const mode = normalizeMode(raw.mode, { strict });
    const windowScope = normalizeWindowScope(raw.windowScope, { strict });
    const protectPinned = normalizeBoolean(raw.protectPinned, DEFAULT_SETTINGS.protectPinned, { strict, label: "ピン留め保護の設定値" });
    const historyEnabled = normalizeBoolean(raw.historyEnabled, DEFAULT_SETTINGS.historyEnabled, { strict, label: "履歴保存の設定値" });
    const historySaveTabUrls = normalizeBoolean(raw.historySaveTabUrls, DEFAULT_SETTINGS.historySaveTabUrls, { strict, label: "履歴へのURL保存の設定値" });

    if (strict && "rules" in raw && !Array.isArray(raw.rules)) {
      throw new Error("ルール配列が見つかりません。");
    }
    if (strict && Array.isArray(raw.rules) && raw.rules.length > MAX_RULES) {
      throw new Error(`ルールは最大 ${MAX_RULES} 件までです。`);
    }
    const topRules = Array.isArray(raw.rules) ? normalizeRules(raw.rules, { strict }) : [];

    let ruleSets = normalizeRuleSets(raw.ruleSets, { strict });
    if (ruleSets.length === 0) {
      ruleSets = [{ id: DEFAULT_RULE_SET_ID, name: DEFAULT_RULE_SET_NAME, rules: cloneRules(topRules) }];
    }

    let activeRuleSetId = ruleSets[0].id;
    if (typeof raw.activeRuleSetId === "string" && raw.activeRuleSetId.trim()) {
      const requested = raw.activeRuleSetId.trim();
      if (ruleSets.some((set) => set.id === requested)) {
        activeRuleSetId = requested;
      } else if (strict) {
        throw new Error(`使用中のルールセットが見つかりません: ${requested}`);
      }
    } else if (strict && raw.activeRuleSetId !== undefined && raw.activeRuleSetId !== null) {
      throw new Error("使用中ルールセットの値が正しくありません。");
    }

    const activeSet = ruleSets.find((set) => set.id === activeRuleSetId);
    return {
      enabled,
      mode,
      windowScope,
      protectPinned,
      historyEnabled,
      historySaveTabUrls,
      activeRuleSetId,
      ruleSets: ruleSets.map((set) => ({ ...set, rules: cloneRules(set.rules) })),
      rules: cloneRules(activeSet ? activeSet.rules : topRules)
    };
  }

  function getActiveRuleSet(settings) {
    const normalized = normalizeSettings(settings);
    return normalized.ruleSets.find((set) => set.id === normalized.activeRuleSetId) || null;
  }

  function switchRuleSet(settings, ruleSetId) {
    const normalized = normalizeSettings(settings);
    const target = normalized.ruleSets.find((set) => set.id === ruleSetId);
    if (!target) return null;
    return {
      ...normalized,
      activeRuleSetId: target.id,
      rules: cloneRules(target.rules)
    };
  }

  function updateActiveRuleSetRules(settings, rules) {
    const normalized = normalizeSettings(settings);
    const activeId = normalized.activeRuleSetId;
    const ruleSets = normalized.ruleSets.map((set) => (
      set.id === activeId ? { ...set, rules: cloneRules(rules) } : set
    ));
    return normalizeSettings({ ...normalized, ruleSets });
  }

  function stableStringify(value) {
    if (value === null || typeof value !== "object") return JSON.stringify(value) || "null";
    if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  }

  function fingerprintValue(value) {
    const text = stableStringify(value);
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193);
    }
    return `${(hash >>> 0).toString(16).padStart(8, "0")}-${text.length}`;
  }

  function fingerprintSettings(settings) {
    const normalized = normalizeSettings(settings && typeof settings === "object" ? settings : {});
    return fingerprintValue({
      enabled: normalized.enabled,
      mode: normalized.mode,
      windowScope: normalized.windowScope,
      protectPinned: normalized.protectPinned,
      rules: normalized.rules
    });
  }

  function priorityTuple(tab, order) {
    const index = tab && Number.isInteger(tab.index) ? tab.index : order;
    return [tab && tab.pinned === true ? 0 : 1, tab && tab.active === true ? 0 : 1, index, order];
  }

  function comparePriority(left, right) {
    for (let index = 0; index < left.length; index += 1) {
      if (left[index] !== right[index]) return left[index] - right[index];
    }
    return 0;
  }

  function chooseDuplicateKeeper(groupTabs) {
    if (!Array.isArray(groupTabs) || groupTabs.length === 0) return -1;
    let bestIndex = 0;
    let bestPriority = priorityTuple(groupTabs[0], 0);
    for (let index = 1; index < groupTabs.length; index += 1) {
      const priority = priorityTuple(groupTabs[index], index);
      if (comparePriority(priority, bestPriority) < 0) {
        bestIndex = index;
        bestPriority = priority;
      }
    }
    return bestIndex;
  }

  function classifyTabs(tabs, rules, options = {}) {
    const { compiled, invalid } = compileEnabledRules(rules);
    const mode = normalizeMode(options.mode);
    const protectPinned = options.protectPinned !== false;
    const keep = [];
    const close = [];
    const decisions = [];
    const input = Array.isArray(tabs) ? tabs : [];

    function record(tab, decision, reason) {
      (decision === "keep" ? keep : close).push(tab);
      decisions.push({ tab, decision, reason });
    }

    if (mode === "dedupe-url") {
      const groups = new Map();
      input.forEach((tab, order) => {
        const url = getTabUrl(tab);
        if (!url) return;
        if (!groups.has(url)) groups.set(url, []);
        groups.get(url).push(order);
      });
      const keeperOrders = new Set();
      for (const orders of groups.values()) {
        const groupTabs = orders.map((order) => input[order]);
        keeperOrders.add(orders[chooseDuplicateKeeper(groupTabs)]);
      }

      input.forEach((tab, order) => {
        if (protectPinned && tab && tab.pinned === true) {
          record(tab, "keep", "ピン留めタブを保護");
          return;
        }
        const url = getTabUrl(tab);
        if (!url) {
          record(tab, "keep", "URLを取得できないため保護");
          return;
        }
        if (keeperOrders.has(order)) {
          record(tab, "keep", groups.get(url).length > 1 ? "重複URLの保持対象" : "重複なし");
        } else {
          record(tab, "close", "同一URLの重複");
        }
      });
      return { keep, close, invalid, activeRuleCount: compiled.length, decisions };
    }

    for (const tab of input) {
      if (protectPinned && tab && tab.pinned === true) {
        record(tab, "keep", "ピン留めタブを保護");
        continue;
      }
      const matched = matchesAnyRule(getTabUrl(tab), compiled);
      if (mode === "close-matching") {
        if (matched) record(tab, "close", "一致したタブ（逆マッチモード）");
        else record(tab, "keep", "一致しないタブ（逆マッチモード）");
      } else if (matched) {
        record(tab, "keep", "ルールに一致");
      } else {
        record(tab, "close", "ルールに不一致");
      }
    }

    return { keep, close, invalid, activeRuleCount: compiled.length, decisions };
  }

  function testUrlAgainstRules(url, rules, options = {}) {
    const mode = normalizeMode(options.mode);
    const targetUrl = typeof url === "string" ? url : "";
    const results = (Array.isArray(rules) ? rules : []).map((rule) => {
      if (!rule || typeof rule !== "object" || Array.isArray(rule)) {
        return { id: null, pattern: "", flags: "", enabled: false, status: "invalid", error: "ルールの形式が正しくありません。" };
      }
      const pattern = typeof rule.pattern === "string" ? rule.pattern.trim() : "";
      const flags = normalizeFlags(rule.flags);
      const enabled = rule.enabled !== false;
      const base = { id: typeof rule.id === "string" ? rule.id : null, pattern, flags, enabled };
      if (!enabled) return { ...base, status: "disabled" };
      const validation = validateRuleInput(pattern, flags);
      if (!validation.valid) return { ...base, status: "invalid", error: validation.message };
      let matched = false;
      try {
        const regex = new RegExp(pattern, flags);
        regex.lastIndex = 0;
        matched = regex.test(targetUrl);
      } catch (error) {
        return { ...base, status: "invalid", error: error instanceof Error ? error.message : "構文エラー" };
      }
      return { ...base, status: matched ? "match" : "no-match" };
    });
    const matched = results.some((result) => result.status === "match");
    const activeRuleCount = results.filter((result) => result.enabled && result.status !== "invalid").length;
    let wouldKeep = null;
    if (activeRuleCount > 0 && mode !== "dedupe-url") {
      wouldKeep = mode === "close-matching" ? !matched : matched;
    }
    return {
      url: targetUrl,
      matched,
      wouldKeep,
      activeRuleCount,
      results
    };
  }

  function sanitizeClosedTabs(value) {
    if (!Array.isArray(value)) return [];
    const sanitized = [];
    for (const entry of value.slice(0, MAX_CLOSED_BATCH)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      if (typeof entry.url !== "string" || !entry.url || entry.url.length > 8192) continue;
      sanitized.push({
        url: entry.url,
        title: typeof entry.title === "string" ? entry.title.slice(0, 500) : "",
        windowId: Number.isInteger(entry.windowId) ? entry.windowId : null,
        index: Number.isInteger(entry.index) ? entry.index : null,
        pinned: entry.pinned === true
      });
    }
    return sanitized;
  }

  function sanitizeHistoryEntry(entry, { isNew = false } = {}) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const timestamp = typeof entry.timestamp === "string" && !Number.isNaN(Date.parse(entry.timestamp))
      ? entry.timestamp
      : (isNew ? new Date().toISOString() : null);
    if (!timestamp) return null;
    const status = entry.status === "failed" ? "failed" : "success";
    const sanitized = {
      id: typeof entry.id === "string" && entry.id ? entry.id : createId(),
      timestamp,
      mode: normalizeMode(entry.mode),
      windowScope: normalizeWindowScope(entry.windowScope),
      activeRuleCount: Number.isInteger(entry.activeRuleCount) && entry.activeRuleCount >= 0 ? entry.activeRuleCount : 0,
      keptCount: Number.isInteger(entry.keptCount) && entry.keptCount >= 0 ? entry.keptCount : 0,
      closedCount: Number.isInteger(entry.closedCount) && entry.closedCount >= 0 ? entry.closedCount : 0,
      status
    };
    if (typeof entry.error === "string" && entry.error) sanitized.error = entry.error.slice(0, 500);
    if (Array.isArray(entry.closedTabs)) {
      const closedTabs = sanitizeClosedTabs(entry.closedTabs);
      if (closedTabs.length > 0) sanitized.closedTabs = closedTabs;
    }
    return sanitized;
  }

  function sanitizeHistory(value) {
    if (!Array.isArray(value)) return [];
    return value.map((entry) => sanitizeHistoryEntry(entry)).filter(Boolean).slice(-MAX_HISTORY_ENTRIES);
  }

  function appendHistoryEntry(history, entry) {
    const sanitized = sanitizeHistoryEntry(entry, { isNew: true });
    if (!sanitized) return sanitizeHistory(history);
    return [...sanitizeHistory(history), sanitized].slice(-MAX_HISTORY_ENTRIES);
  }

  function transformExportUrl(rawUrl, { stripQueryAndFragment = false, domainOnly = false } = {}) {
    if (!rawUrl) return "";
    try {
      const parsed = new URL(rawUrl);
      if (domainOnly) return parsed.origin && parsed.origin !== "null" ? parsed.origin : `${parsed.protocol}//${parsed.host}`;
      if (stripQueryAndFragment) {
        parsed.search = "";
        parsed.hash = "";
        return parsed.toString();
      }
      return parsed.toString();
    } catch {
      let transformed = rawUrl;
      if (domainOnly) {
        const match = transformed.match(/^[^/]+:\/\/[^/]+/i);
        return match ? match[0] : transformed;
      }
      if (stripQueryAndFragment) transformed = transformed.split("#")[0].split("?")[0];
      return transformed;
    }
  }

  function normalizeTabListFields(value) {
    if (!Array.isArray(value) || value.length === 0) return [...TAB_LIST_FIELDS];
    const selected = new Set(value.filter((field) => TAB_LIST_FIELDS.includes(field)));
    if (selected.size === 0) return [...TAB_LIST_FIELDS];
    return TAB_LIST_FIELDS.filter((field) => selected.has(field));
  }

  function buildTabListExport(tabs, options = {}) {
    const scope = normalizeWindowScope(options.scope);
    const fields = normalizeTabListFields(options.fields);
    const list = (Array.isArray(tabs) ? tabs : []).map((tab) => {
      const entry = {};
      if (fields.includes("title")) entry.title = tab && typeof tab.title === "string" && tab.title ? tab.title : "（タイトルなし）";
      if (fields.includes("url")) {
        entry.url = transformExportUrl(getTabUrl(tab), {
          stripQueryAndFragment: options.stripQueryAndFragment === true,
          domainOnly: options.domainOnly === true
        });
      }
      if (fields.includes("windowId")) entry.windowId = tab && Number.isInteger(tab.windowId) ? tab.windowId : null;
      if (fields.includes("pinned")) entry.pinned = Boolean(tab && tab.pinned === true);
      if (fields.includes("index")) entry.index = tab && Number.isInteger(tab.index) ? tab.index : null;
      if (fields.includes("active")) entry.active = Boolean(tab && tab.active === true);
      return entry;
    });
    return {
      format: TAB_LIST_FORMAT,
      version: 1,
      exportedAt: typeof options.exportedAt === "string" ? options.exportedAt : new Date().toISOString(),
      scope,
      fields,
      stripQueryAndFragment: options.stripQueryAndFragment === true,
      domainOnly: options.domainOnly === true,
      tabCount: list.length,
      tabs: list
    };
  }

  function createExportPayload(settings) {
    const normalized = normalizeSettings(settings && typeof settings === "object" ? settings : {});
    return {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      settings: {
        enabled: normalized.enabled,
        mode: normalized.mode,
        windowScope: normalized.windowScope,
        protectPinned: normalized.protectPinned,
        historyEnabled: normalized.historyEnabled,
        historySaveTabUrls: normalized.historySaveTabUrls,
        activeRuleSetId: normalized.activeRuleSetId,
        ruleSets: normalized.ruleSets.map((set) => ({ ...set, rules: cloneRules(set.rules) })),
        rules: cloneRules(normalized.rules)
      }
    };
  }

  function parseImportedSettings(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("JSON の最上位は設定オブジェクトである必要があります。");
    }
    if (payload.format && payload.format !== EXPORT_FORMAT) {
      throw new Error("このファイルは Regex Tab Keeper の設定ファイルではありません。");
    }
    if (payload.version !== undefined && !SUPPORTED_EXPORT_VERSIONS.includes(payload.version)) {
      throw new Error(`未対応の設定ファイル形式バージョンです: ${String(payload.version)}`);
    }

    const source = payload.settings && typeof payload.settings === "object" && !Array.isArray(payload.settings) ? payload.settings : payload;
    const hasRules = Array.isArray(source.rules);
    const hasRuleSets = Array.isArray(source.ruleSets) && source.ruleSets.length > 0;
    if (!hasRules && !hasRuleSets) {
      throw new Error("ルール配列が見つかりません。");
    }
    if ("enabled" in source && typeof source.enabled !== "boolean") {
      throw new Error("有効・無効の設定値が正しくありません。");
    }
    if (hasRules && source.rules.length > MAX_RULES) {
      throw new Error(`ルールは最大 ${MAX_RULES} 件までです。`);
    }

    return normalizeSettings(source, { strict: true });
  }

  function validateConfigPayload(payload) {
    const errors = [];
    const warnings = [];
    let settings = null;
    try {
      settings = parseImportedSettings(payload);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "設定ファイルを解釈できませんでした。");
      return { valid: false, settings: null, errors, warnings };
    }
    const enabledRuleCount = settings.rules.filter((rule) => rule.enabled).length;
    if (!settings.enabled) {
      warnings.push("拡張機能の設定が無効です。このままではタブを閉じません。");
    }
    if (settings.mode === "dedupe-url") {
      warnings.push("重複URL整理モードではルールは使いません。");
      if (enabledRuleCount === 0) warnings.push("有効なルールがありません（重複整理では問題ありません）。");
    } else if (enabledRuleCount === 0) {
      const message = "有効なルールが0件です。そのままではタブを閉じられません。";
      if (settings.enabled) errors.push(message);
      else warnings.push(message);
    }
    return { valid: errors.length === 0, settings, errors, warnings, enabledRuleCount };
  }

  const api = {
    DEFAULT_SETTINGS,
    MAX_RULES,
    MAX_PATTERN_LENGTH,
    MAX_RULE_SETS,
    MAX_RULE_SET_NAME_LENGTH,
    MAX_HISTORY_ENTRIES,
    MAX_CLOSED_BATCH,
    MAX_CONFIG_BYTES,
    MODES,
    WINDOW_SCOPES,
    TAB_LIST_FIELDS,
    EXPORT_VERSION,
    DEFAULT_RULE_SET_NAME,
    createId,
    validateRuleInput,
    normalizeRules,
    compileEnabledRules,
    getTabUrl,
    matchesAnyRule,
    normalizeMode,
    normalizeWindowScope,
    validateRuleSetName,
    normalizeRuleSets,
    createRuleSet,
    duplicateRuleSet,
    renameRuleSet,
    removeRuleSet,
    normalizeSettings,
    getActiveRuleSet,
    switchRuleSet,
    updateActiveRuleSetRules,
    stableStringify,
    fingerprintValue,
    fingerprintSettings,
    chooseDuplicateKeeper,
    classifyTabs,
    testUrlAgainstRules,
    sanitizeClosedTabs,
    sanitizeHistory,
    appendHistoryEntry,
    buildTabListExport,
    createExportPayload,
    parseImportedSettings,
    validateConfigPayload
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof globalThis !== "undefined") globalThis.RegexTabKeeperCore = api;
})();
