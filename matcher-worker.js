"use strict";

// 正規表現の評価だけを行う専用ワーカー。呼び出し側は時間切れで terminate できる。
self.onmessage = (event) => {
  const data = event.data || {};
  const rules = Array.isArray(data.rules) ? data.rules : [];
  const urls = Array.isArray(data.urls) ? data.urls : [];
  try {
    const compiled = rules.map((rule) => new RegExp(rule.pattern, rule.flags));
    if (typeof data.url === "string") {
      // 1 つの URL をルールごとに評価する（URL 一致テスト用）。
      const matched = compiled.map((regex) => {
        regex.lastIndex = 0;
        return regex.test(data.url);
      });
      self.postMessage({ ok: true, matched });
      return;
    }
    const matched = urls.map((url) => compiled.some((regex) => {
      regex.lastIndex = 0;
      return regex.test(url);
    }));
    self.postMessage({ ok: true, matched });
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : "正規表現を評価できませんでした。" });
  }
};
