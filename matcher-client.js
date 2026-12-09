(() => {
  "use strict";

  const DEFAULT_TIMEOUT_MS = 1500;

  function getWorkerUrl() {
    try {
      if (typeof chrome !== "undefined" && chrome.runtime && typeof chrome.runtime.getURL === "function") {
        return chrome.runtime.getURL("matcher-worker.js");
      }
    } catch {
      // ブラウザ外では相対パスへフォールバックする。
    }
    return "matcher-worker.js";
  }

  function toMatcherRules(rules) {
    return (Array.isArray(rules) ? rules : []).map((rule) => ({
      pattern: rule && typeof rule.pattern === "string" ? rule.pattern : "",
      flags: rule && typeof rule.flags === "string" ? rule.flags : ""
    }));
  }

  function matchUrlsSync(rules, urls) {
    const compiled = toMatcherRules(rules).map((rule) => new RegExp(rule.pattern, rule.flags));
    return (Array.isArray(urls) ? urls : []).map((url) => compiled.some((regex) => {
      regex.lastIndex = 0;
      return regex.test(url);
    }));
  }

  /**
   * URL の配列をルールで評価する。
   * ワーカーが使える場合は時間上限つきで評価し、超過時は terminate して timedOut を返す。
   * timedOut のとき matched は null。呼び出し側は「評価できなかった＝閉じない」に倒すこと。
   */
  function matchUrls(rules, urls, options = {}) {
    const matcherRules = toMatcherRules(rules);
    const targets = (Array.isArray(urls) ? urls : []).map((url) => (typeof url === "string" ? url : ""));
    const timeoutMs = Number.isInteger(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
    const canUseWorker = matcherRules.length > 0 && targets.length > 0;
    const factory = typeof options.workerFactory === "function"
      ? options.workerFactory
      : (typeof Worker === "function" ? () => new Worker(getWorkerUrl()) : null);

    if (!canUseWorker || !factory) {
      try {
        return Promise.resolve({ matched: matchUrlsSync(matcherRules, targets), timedOut: false });
      } catch (error) {
        return Promise.resolve({
          matched: null,
          timedOut: false,
          error: error instanceof Error ? error.message : "正規表現を評価できませんでした。"
        });
      }
    }

    return new Promise((resolve) => {
      let worker = null;
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (worker) {
          try {
            worker.terminate();
          } catch {
            // terminate できなくても結果は返す。
          }
        }
        resolve(result);
      };
      const timer = setTimeout(() => finish({ matched: null, timedOut: true }), timeoutMs);

      try {
        worker = factory();
        if (!worker || typeof worker.postMessage !== "function") throw new Error("ワーカーを作成できませんでした。");
        worker.onmessage = (event) => {
          const data = event && event.data ? event.data : {};
          if (data.ok === false) {
            finish({ matched: null, timedOut: false, error: data.error || "正規表現を評価できませんでした。" });
            return;
          }
          finish({ matched: Array.isArray(data.matched) ? data.matched : null, timedOut: false });
        };
        worker.onerror = () => finish({ matched: null, timedOut: false, error: "正規表現の評価に失敗しました。" });
        worker.postMessage({ rules: matcherRules, urls: targets });
      } catch (error) {
        finish({ matched: null, timedOut: false, error: error instanceof Error ? error.message : "正規表現を評価できませんでした。" });
      }
    });
  }

  function matchRulesForUrlSync(rules, url) {
    const compiled = toMatcherRules(rules).map((rule) => new RegExp(rule.pattern, rule.flags));
    return compiled.map((regex) => {
      regex.lastIndex = 0;
      return regex.test(url);
    });
  }

  function runInWorker(payload, { timeoutMs, workerFactory }) {
    const factory = typeof workerFactory === "function"
      ? workerFactory
      : (typeof Worker === "function" ? () => new Worker(getWorkerUrl()) : null);
    return new Promise((resolve) => {
      let worker = null;
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (worker) {
          try {
            worker.terminate();
          } catch {
            // terminate できなくても結果は返す。
          }
        }
        resolve(result);
      };
      const timer = setTimeout(() => finish({ matched: null, timedOut: true }), timeoutMs);
      try {
        worker = factory();
        if (!worker || typeof worker.postMessage !== "function") throw new Error("ワーカーを作成できませんでした。");
        worker.onmessage = (event) => {
          const data = event && event.data ? event.data : {};
          if (data.ok === false) {
            finish({ matched: null, timedOut: false, error: data.error || "正規表現を評価できませんでした。" });
            return;
          }
          finish({ matched: Array.isArray(data.matched) ? data.matched : null, timedOut: false });
        };
        worker.onerror = () => finish({ matched: null, timedOut: false, error: "正規表現の評価に失敗しました。" });
        worker.postMessage(payload);
      } catch (error) {
        finish({ matched: null, timedOut: false, error: error instanceof Error ? error.message : "正規表現を評価できませんでした。" });
      }
    });
  }

  function matchRulesForUrl(rules, url, options = {}) {
    const matcherRules = toMatcherRules(rules);
    const target = typeof url === "string" ? url : "";
    const timeoutMs = Number.isInteger(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
    const factory = options.workerFactory
      || (typeof Worker === "function" ? () => new Worker(getWorkerUrl()) : null);

    if (matcherRules.length === 0) return Promise.resolve({ matched: [], timedOut: false });
    if (!factory) {
      try {
        return Promise.resolve({ matched: matchRulesForUrlSync(matcherRules, target), timedOut: false });
      } catch (error) {
        return Promise.resolve({ matched: null, timedOut: false, error: error instanceof Error ? error.message : "正規表現を評価できませんでした。" });
      }
    }
    return runInWorker({ rules: matcherRules, url: target }, { timeoutMs, workerFactory: factory });
  }

  const api = { matchUrls, matchUrlsSync, matchRulesForUrl, matchRulesForUrlSync, DEFAULT_TIMEOUT_MS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof globalThis !== "undefined") globalThis.RegexTabKeeperMatcher = api;
})();
