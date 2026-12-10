(() => {
  "use strict";

  // ポップアップから選んで追加できるサイトのプリセット。
  // chrome-tab-organizer のグループ定義を参考にしている。
  const SITE_PRESETS = Object.freeze([
    Object.freeze({ id: "github", name: "GitHub", pattern: "^https://(?:[^/]+\\.)?github\\.com(?:/|$)" }),
    Object.freeze({ id: "google-workspace", name: "Google ドライブ・ドキュメント", pattern: "^https://(?:docs|drive|sheets|slides)\\.google\\.com/" }),
    Object.freeze({ id: "gmail", name: "Gmail", pattern: "^https://mail\\.google\\.com/" }),
    Object.freeze({ id: "google-calendar", name: "Google カレンダー", pattern: "^https://calendar\\.google\\.com/" }),
    Object.freeze({ id: "google-maps", name: "Google マップ", pattern: "^https://(?:www\\.)?google\\.com/maps" }),
    Object.freeze({ id: "notion", name: "Notion", pattern: "^https://(?:[^/]+\\.)?notion\\.(?:so|site)/" }),
    Object.freeze({ id: "slack", name: "Slack", pattern: "^https://app\\.slack\\.com/" }),
    Object.freeze({ id: "youtube", name: "YouTube", pattern: "^https://(?:[^/]+\\.)?(?:youtube\\.com|youtu\\.be)/" }),
    Object.freeze({ id: "x", name: "X（Twitter）", pattern: "^https://(?:[^/]+\\.)?(?:x\\.com|twitter\\.com|t\\.co)/" }),
    Object.freeze({ id: "qiita", name: "Qiita", pattern: "^https://qiita\\.com/" }),
    Object.freeze({ id: "zenn", name: "Zenn", pattern: "^https://zenn\\.dev/" }),
    Object.freeze({ id: "note", name: "note", pattern: "^https://note\\.com/" }),
    Object.freeze({ id: "hatena", name: "はてな", pattern: "^https://(?:[^/]+\\.)?(?:hatena\\.ne\\.jp|hatenablog\\.com)/" }),
    Object.freeze({ id: "amazon", name: "Amazon（.co.jp）", pattern: "^https://(?:[^/]+\\.)?amazon\\.co\\.jp/" }),
    Object.freeze({ id: "chatgpt", name: "ChatGPT", pattern: "^https://(?:chatgpt\\.com|chat\\.openai\\.com)/" }),
    Object.freeze({ id: "claude", name: "Claude", pattern: "^https://claude\\.ai/" }),
    Object.freeze({ id: "deepseek", name: "DeepSeek", pattern: "^https://(?:chat\\.)?deepseek\\.com/" }),
    Object.freeze({ id: "gemini", name: "Gemini", pattern: "^https://gemini\\.google\\.com/" }),
    Object.freeze({ id: "figma", name: "Figma", pattern: "^https://(?:[^/]+\\.)?figma\\.com/" }),
    Object.freeze({ id: "stackoverflow", name: "Stack Overflow", pattern: "^https://stackoverflow\\.com/" }),
    Object.freeze({ id: "atlassian", name: "Jira / Confluence", pattern: "^https://(?:[^/]+\\.)?atlassian\\.net/" }),
    Object.freeze({ id: "discord", name: "Discord", pattern: "^https://(?:[^/]+\\.)?discord\\.com/" })
  ]);

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    rules: [],
    mode: "keep-matching",
    windowScope: "all",
    protectPinned: true,
    protectedGroupIds: [],
    ruleSets: [],
    activeRuleSetId: null,
    historyEnabled: true,
    historySaveTabUrls: false
  });
  const MAX_RULES = 100;
  const MAX_PATTERN_LENGTH = 500;
  const MAX_MATCHABLE_URL_LENGTH = 16384;
  const MAX_PROTECTED_GROUPS = 50;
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
  const RULE_SET_FORMAT = "regex-tab-keeper-rule-set";
  const RULE_SET_VERSION = 1;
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

  function analyzeRegexRisk(pattern) {
    const text = typeof pattern === "string" ? pattern : "";
    const reasons = [];
    let level = "low";
    const rank = { low: 0, medium: 1, high: 2 };
    const raise = (nextLevel, reason) => {
      if (rank[nextLevel] > rank[level]) level = nextLevel;
      if (!reasons.includes(reason)) reasons.push(reason);
    };

    // 量化子を含むグループを、さらに量化している（(a+)+ のような指数的バックトラッキングの典型）。
    const nestedQuantifierPatterns = [
      /\((?:[^()\\]|\\.)*[*+]\)\s*[*+]/,
      /\((?:[^()\\]|\\.)*[*+]\)\s*\{\d+(?:,\d*)?\}/,
      /\((?:[^()\\]|\\.)*\)\{\d+(?:,\d*)?\}\s*[*+]/
    ];
    for (const candidate of nestedQuantifierPatterns) {
      if (candidate.test(text)) {
        raise("high", "量化子の入れ子（例: (a+)+）");
        break;
      }
    }

    // 選択肢を含むグループの繰り返し（(a|a)+ など）。安全なものも含むため警告扱い。
    if (/\((?:\\.|[^()\\])*\|(?:\\.|[^()\\])*\)\s*[*+{]/.test(text)) {
      raise("medium", "選択肢を含むグループの繰り返し");
    }
    // 後方参照は一致位置の探索が増えやすい。
    if (/\\[1-9]/.test(text)) {
      raise("medium", "後方参照");
    }

    return { level, reasons };
  }

  function compileEnabledRules(rules) {
    const compiled = [];
    const invalid = [];
    const unsafe = [];
    for (const rule of normalizeRules(rules)) {
      if (!rule.enabled) continue;
      const risk = analyzeRegexRisk(rule.pattern);
      if (risk.level === "high") {
        unsafe.push({ rule, risk });
        continue;
      }
      try {
        compiled.push({ ...rule, risk, regex: new RegExp(rule.pattern, rule.flags) });
      } catch (error) {
        invalid.push({ rule, error });
      }
    }
    return { compiled, invalid, unsafe };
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

  function normalizeProtectedGroupIds(value, { strict = false } = {}) {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) {
      if (strict) throw new Error("保護するタブグループの形式が正しくありません。");
      return [];
    }
    const ids = [];
    for (const id of value) {
      if (!Number.isInteger(id) || id < 0) {
        if (strict) throw new Error("保護するタブグループの ID が正しくありません。");
        continue;
      }
      if (!ids.includes(id)) ids.push(id);
      if (ids.length >= MAX_PROTECTED_GROUPS) break;
    }
    return ids;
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
    const protectedGroupIds = normalizeProtectedGroupIds(raw.protectedGroupIds, { strict });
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
      protectedGroupIds,
      historyEnabled,
      historySaveTabUrls,
      activeRuleSetId,
      ruleSets: ruleSets.map((set) => ({ ...set, rules: cloneRules(set.rules) })),
      rules: cloneRules(activeSet ? activeSet.rules : topRules)
    };
  }

  // 選択したサイトプリセットを、使用中ルールセットへ重複なく追加する。
  function addPresetSites(settings, presetIds) {
    const normalized = normalizeSettings(settings);
    const byId = new Map(SITE_PRESETS.map((preset) => [preset.id, preset]));
    const patterns = new Set(normalized.rules.map((rule) => rule.pattern));
    const rules = cloneRules(normalized.rules);
    for (const presetId of Array.isArray(presetIds) ? presetIds : []) {
      const preset = byId.get(presetId);
      if (!preset || patterns.has(preset.pattern)) continue;
      if (rules.length >= MAX_RULES) {
        throw new Error(`ルールは最大 ${MAX_RULES} 件までです。`);
      }
      patterns.add(preset.pattern);
      rules.push({ id: createId(), pattern: preset.pattern, flags: "i", enabled: true });
    }
    return updateActiveRuleSetRules(normalized, rules);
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

  function uniqueRuleSetNameIn(ruleSets, baseName, excludeId = "") {
    const names = new Set(
      (Array.isArray(ruleSets) ? ruleSets : [])
        .filter((set) => set && set.id !== excludeId)
        .map((set) => set.name)
    );
    const base = typeof baseName === "string" && baseName.trim() ? baseName.trim() : "インポートしたルールセット";
    const clipped = base.length > MAX_RULE_SET_NAME_LENGTH - 8 ? base.slice(0, MAX_RULE_SET_NAME_LENGTH - 8) : base;
    if (!names.has(clipped)) return clipped;
    for (let index = 2; index < 100; index += 1) {
      const suffix = ` (${index})`;
      const candidate = `${clipped.slice(0, MAX_RULE_SET_NAME_LENGTH - suffix.length)}${suffix}`;
      if (!names.has(candidate)) return candidate;
    }
    return `${clipped.slice(0, MAX_RULE_SET_NAME_LENGTH - 6)} ${createId().slice(0, 4)}`;
  }

  function createRuleSetExport(set) {
    const normalizedSets = normalizeRuleSets([set], { strict: true });
    const normalized = normalizedSets[0];
    return {
      format: RULE_SET_FORMAT,
      version: RULE_SET_VERSION,
      exportedAt: new Date().toISOString(),
      ruleSet: { name: normalized.name, rules: cloneRules(normalized.rules) }
    };
  }

  function parseRuleSetPayload(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("JSON の最上位はオブジェクトである必要があります。");
    }

    // 全設定ファイルを渡された場合は、使用中のルールセットを 1 件として読み込む。
    if (payload.format === EXPORT_FORMAT) {
      const settings = parseImportedSettings(payload);
      const active = getActiveRuleSet(settings);
      if (!active) throw new Error("使用中のルールセットが見つかりません。");
      return { name: active.name, rules: cloneRules(active.rules) };
    }
    if (payload.format && payload.format !== RULE_SET_FORMAT) {
      throw new Error("このファイルはルールセットのファイルではありません。");
    }
    if (payload.version !== undefined && payload.version !== RULE_SET_VERSION) {
      throw new Error(`未対応のルールセット形式バージョンです: ${String(payload.version)}`);
    }

    const source = payload.ruleSet && typeof payload.ruleSet === "object" && !Array.isArray(payload.ruleSet)
      ? payload.ruleSet
      : payload;
    const nameValidation = validateRuleSetName(source.name);
    if (!nameValidation.valid) throw new Error(nameValidation.message);
    if (!Array.isArray(source.rules)) throw new Error("ルール配列が見つかりません。");
    if (source.rules.length > MAX_RULES) throw new Error(`ルールは最大 ${MAX_RULES} 件までです。`);
    return { name: source.name.trim(), rules: normalizeRules(source.rules, { strict: true }) };
  }

  function mergeRuleSet(settings, incoming, options = {}) {
    const normalized = normalizeSettings(settings);
    if (normalized.ruleSets.length >= MAX_RULE_SETS) {
      throw new Error(`ルールセットは最大 ${MAX_RULE_SETS} 件までです。`);
    }
    if (!incoming || typeof incoming !== "object" || !Array.isArray(incoming.rules)) {
      throw new Error("読み込むルールセットの形式が正しくありません。");
    }
    const nameValidation = validateRuleSetName(incoming.name);
    if (!nameValidation.valid) throw new Error(nameValidation.message);
    const requested = typeof options.name === "string" && options.name.trim() ? options.name.trim() : incoming.name.trim();
    const finalName = uniqueRuleSetNameIn(normalized.ruleSets, requested);
    const rules = normalizeRules(incoming.rules, { strict: true });
    const ruleSet = { id: createId(), name: finalName, rules };
    return {
      settings: normalizeSettings({ ...normalized, ruleSets: [...normalized.ruleSets, ruleSet] }),
      ruleSet,
      renamed: finalName !== requested
    };
  }

  function diffPreviewTab(tab) {
    return {
      pattern: tab && typeof tab.pattern === "string" ? tab.pattern : "",
      flags: tab && typeof tab.flags === "string" ? tab.flags : "",
      enabled: !tab || tab.enabled !== false
    };
  }

  function diffRuleKey(rule) {
    return rule && typeof rule.id === "string" && rule.id ? `id:${rule.id}` : `pattern:${rule.pattern}/${rule.flags}`;
  }

  function diffRules(beforeRules, afterRules) {
    const before = new Map(normalizeRules(beforeRules).map((rule) => [diffRuleKey(rule), rule]));
    const after = new Map(normalizeRules(afterRules).map((rule) => [diffRuleKey(rule), rule]));
    const added = [];
    const removed = [];
    const modified = [];
    for (const [id, rule] of after) {
      if (!before.has(id)) {
        added.push(diffPreviewTab(rule));
        continue;
      }
      const previous = before.get(id);
      if (previous.pattern !== rule.pattern || previous.flags !== rule.flags || previous.enabled !== rule.enabled) {
        modified.push({ id, before: diffPreviewTab(previous), after: diffPreviewTab(rule) });
      }
    }
    for (const [id, rule] of before) {
      if (!after.has(id)) removed.push(diffPreviewTab(rule));
    }
    return { added, removed, modified };
  }

  function diffSettings(previous, next) {
    const before = normalizeSettings(previous);
    const after = normalizeSettings(next);
    const scalarDefinitions = [
      ["enabled", "有効状態", (value) => (value ? "有効" : "無効")],
      ["mode", "モード", (value) => normalizeMode(value)],
      ["windowScope", "対象ウィンドウ", (value) => normalizeWindowScope(value)],
      ["protectPinned", "ピン留め保護", (value) => (value ? "あり" : "なし")],
      ["historyEnabled", "履歴保存", (value) => (value ? "有効" : "無効")],
      ["historySaveTabUrls", "履歴へのURL保存", (value) => (value ? "保存する" : "保存しない")]
    ];
    const scalarChanges = [];
    for (const [key, label, format] of scalarDefinitions) {
      if (before[key] !== after[key]) {
        scalarChanges.push({ key, label, from: format(before[key]), to: format(after[key]) });
      }
    }

    const beforeSets = new Map(before.ruleSets.map((set) => [set.id, set]));
    const afterSets = new Map(after.ruleSets.map((set) => [set.id, set]));
    const addedSets = [];
    const removedSets = [];
    const renamedSets = [];
    const changedSets = [];
    for (const [id, set] of afterSets) {
      const previousSet = beforeSets.get(id);
      if (!previousSet) {
        addedSets.push({ name: set.name, ruleCount: set.rules.length });
        continue;
      }
      if (previousSet.name !== set.name) renamedSets.push({ id, from: previousSet.name, to: set.name });
      const setDiff = diffRules(previousSet.rules, set.rules);
      if (setDiff.added.length || setDiff.removed.length || setDiff.modified.length) {
        changedSets.push({ id, name: set.name, ...setDiff });
      }
    }
    for (const [id, set] of beforeSets) {
      if (!afterSets.has(id)) removedSets.push({ name: set.name, ruleCount: set.rules.length });
    }

    const activeRuleSet = before.activeRuleSetId === after.activeRuleSetId
      ? null
      : {
        from: beforeSets.has(before.activeRuleSetId) ? beforeSets.get(before.activeRuleSetId).name : before.activeRuleSetId,
        to: afterSets.has(after.activeRuleSetId) ? afterSets.get(after.activeRuleSetId).name : after.activeRuleSetId
      };

    const protectedGroupIdsChanged = JSON.stringify(before.protectedGroupIds) !== JSON.stringify(after.protectedGroupIds);

    const changed = scalarChanges.length > 0
      || addedSets.length > 0 || removedSets.length > 0 || renamedSets.length > 0 || changedSets.length > 0
      || Boolean(activeRuleSet) || protectedGroupIdsChanged;

    return {
      changed,
      scalarChanges,
      ruleSets: { added: addedSets, removed: removedSets, renamed: renamedSets, changed: changedSets },
      activeRuleSet,
      protectedGroups: protectedGroupIdsChanged
        ? { from: before.protectedGroupIds.length, to: after.protectedGroupIds.length }
        : null
    };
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
      protectedGroupIds: normalized.protectedGroupIds,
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
    const { compiled, invalid, unsafe } = compileEnabledRules(rules);
    const mode = normalizeMode(options.mode);
    const protectPinned = options.protectPinned !== false;
    const protectedGroupIds = normalizeProtectedGroupIds(options.protectedGroupIds);
    const matchedUrls = Array.isArray(options.matchedUrls) ? options.matchedUrls : null;
    const skipMatching = options.skipMatching === true;
    // 危険と判定したルールが 1 件でもあれば、そのルールの一致結果を推測せず、
    // ルール依存のモードでは一切閉じない（安全側に倒す）。
    const blockedByUnsafe = unsafe.length > 0 && mode !== "dedupe-url";
    const effectiveSkipMatching = skipMatching || blockedByUnsafe;
    const keep = [];
    const close = [];
    const decisions = [];
    const input = Array.isArray(tabs) ? tabs : [];

    function record(tab, decision, reason) {
      (decision === "keep" ? keep : close).push(tab);
      decisions.push({ tab, decision, reason });
    }

    function isProtectedGroup(tab) {
      return Boolean(tab && Number.isInteger(tab.groupId) && protectedGroupIds.includes(tab.groupId));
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
        if (isProtectedGroup(tab)) {
          record(tab, "keep", "保護されたタブグループ");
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
      return { keep, close, invalid, unsafe, blockedByUnsafe, activeRuleCount: compiled.length, unsafeRuleCount: unsafe.length, decisions };
    }

    input.forEach((tab, order) => {
      if (protectPinned && tab && tab.pinned === true) {
        record(tab, "keep", "ピン留めタブを保護");
        return;
      }
      if (isProtectedGroup(tab)) {
        record(tab, "keep", "保護されたタブグループ");
        return;
      }
      const url = getTabUrl(tab);
      if (url.length > MAX_MATCHABLE_URL_LENGTH) {
        record(tab, "keep", "URL が長すぎるため保護");
        return;
      }
      if (effectiveSkipMatching) {
        record(tab, "keep", blockedByUnsafe ? "危険な正規表現のため評価を中止して保護" : "正規表現の評価を中止したため保護");
        return;
      }
      const matched = matchedUrls ? Boolean(matchedUrls[order]) : matchesAnyRule(url, compiled);
      if (mode === "close-matching") {
        if (matched) record(tab, "close", "一致したタブ（逆マッチモード）");
        else record(tab, "keep", "一致しないタブ（逆マッチモード）");
      } else if (matched) {
        record(tab, "keep", "ルールに一致");
      } else {
        record(tab, "close", "ルールに不一致");
      }
    });

    return { keep, close, invalid, unsafe, blockedByUnsafe, activeRuleCount: compiled.length, unsafeRuleCount: unsafe.length, decisions };
  }

  function testUrlAgainstRules(url, rules, options = {}) {
    const mode = normalizeMode(options.mode);
    const targetUrl = typeof url === "string" ? url : "";
    const tooLong = targetUrl.length > MAX_MATCHABLE_URL_LENGTH;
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
      const risk = analyzeRegexRisk(pattern);
      if (risk.level === "high") {
        return { ...base, status: "unsafe", risk, error: `危険な正規表現のため評価しません（${risk.reasons.join(" / ")}）。` };
      }
      if (tooLong) {
        return { ...base, status: "too-long", error: `URL が ${MAX_MATCHABLE_URL_LENGTH} 文字を超えるため評価しません。` };
      }
      let matched = false;
      try {
        const regex = new RegExp(pattern, flags);
        regex.lastIndex = 0;
        matched = regex.test(targetUrl);
      } catch (error) {
        return { ...base, status: "invalid", error: error instanceof Error ? error.message : "構文エラー" };
      }
      return { ...base, status: matched ? "match" : "no-match", risk };
    });
    const matched = results.some((result) => result.status === "match");
    const activeRuleCount = results.filter((result) => result.enabled && result.status !== "invalid" && result.status !== "unsafe").length;
    let wouldKeep = null;
    if (activeRuleCount > 0 && mode !== "dedupe-url" && !tooLong) {
      wouldKeep = mode === "close-matching" ? !matched : matched;
    }
    return {
      url: targetUrl,
      matched,
      wouldKeep,
      tooLong,
      activeRuleCount,
      unsafeRuleCount: results.filter((result) => result.status === "unsafe").length,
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
        protectedGroupIds: normalized.protectedGroupIds,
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
    const unsafeRuleCount = settings.rules.filter((rule) => rule.enabled && analyzeRegexRisk(rule.pattern).level === "high").length;
    if (unsafeRuleCount > 0) {
      warnings.push(`危険な正規表現と判定されたルールが ${unsafeRuleCount} 件あります。実行時に評価しません。`);
    }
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

  function validateUrlForMatching(url) {
    if (typeof url !== "string" || url.trim() === "") {
      return { ok: false, url: "", reason: "URL が空のため評価しません。" };
    }
    if (url.length > MAX_MATCHABLE_URL_LENGTH) {
      return { ok: false, url, reason: `URL が ${MAX_MATCHABLE_URL_LENGTH} 文字を超えるため評価しません。` };
    }
    return { ok: true, url, reason: "" };
  }

  function matchUrlAgainstRule(url, rule) {
    if (!rule || typeof rule !== "object" || rule.enabled === false) {
      return { status: "disabled", matched: false, risk: null, error: "" };
    }
    const validation = validateRuleInput(rule.pattern, rule.flags);
    if (!validation.valid) {
      return { status: "invalid", matched: false, risk: null, error: validation.message };
    }
    const risk = analyzeRegexRisk(rule.pattern);
    if (risk.level === "high") {
      return { status: "unsafe", matched: false, risk, error: `危険な正規表現のため評価しません（${risk.reasons.join(" / ")}）。` };
    }
    const validity = validateUrlForMatching(url);
    if (!validity.ok) {
      return { status: "too-long", matched: false, risk, error: validity.reason };
    }
    try {
      const regex = new RegExp(rule.pattern, rule.flags);
      regex.lastIndex = 0;
      return { status: regex.test(url) ? "match" : "no-match", matched: regex.test(url), risk, error: "" };
    } catch (error) {
      return { status: "error", matched: false, risk, error: error.message };
    }
  }

  const api = {
    DEFAULT_SETTINGS,
    SITE_PRESETS,
    addPresetSites,
    MAX_RULES,
    MAX_PATTERN_LENGTH,
    MAX_RULE_SETS,
    MAX_RULE_SET_NAME_LENGTH,
    MAX_HISTORY_ENTRIES,
    MAX_CLOSED_BATCH,
    MAX_CONFIG_BYTES,
    MAX_MATCHABLE_URL_LENGTH,
    MAX_PROTECTED_GROUPS,
    MODES,
    WINDOW_SCOPES,
    TAB_LIST_FIELDS,
    EXPORT_VERSION,
    RULE_SET_VERSION,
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
    uniqueRuleSetNameIn,
    createRuleSetExport,
    parseRuleSetPayload,
    mergeRuleSet,
    diffSettings,
    analyzeRegexRisk,
    validateUrlForMatching,
    matchUrlAgainstRule,
    normalizeProtectedGroupIds,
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
