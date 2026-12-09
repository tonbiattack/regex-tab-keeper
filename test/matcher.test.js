"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

globalThis.RegexTabKeeperCore = require("../core.js");
const matcher = require("../matcher-client.js");

const RULES = [
  { pattern: "^https://docs\\.example\\.com/", flags: "", enabled: true },
  { pattern: "^https://off\\.example\\.test/", flags: "", enabled: false }
];

class FakeWorker {
  constructor(mode) {
    this.mode = mode;
    this.onmessage = null;
    this.onerror = null;
    this.terminated = false;
  }

  postMessage(payload) {
    if (this.mode === "silent") return;
    const reply = this.mode === "error"
      ? { ok: false, error: "evaluation failed" }
      : { ok: true, matched: (payload.rules || []).map((rule) => new RegExp(rule.pattern, rule.flags).test(payload.url)) };
    setImmediate(() => {
      if (!this.terminated && typeof this.onmessage === "function") {
        this.onmessage({ data: reply });
      }
    });
  }

  terminate() {
    this.terminated = true;
  }
}

test("evaluates a single URL synchronously and skips disabled rules", () => {
  assert.deepEqual(matcher.matchRulesForUrlSync(RULES, "https://docs.example.com/guide"), [true, false]);
  assert.deepEqual(matcher.matchRulesForUrlSync(RULES, "https://other.test/"), [false, false]);
});

test("returns per-rule matches from the worker", async () => {
  const result = await matcher.matchRulesForUrl(RULES, "https://docs.example.com/guide", {
    timeoutMs: 1000,
    workerFactory: () => new FakeWorker("ok")
  });
  assert.deepEqual(result, { matched: [true, false], timedOut: false });
});

test("interrupts a worker that exceeds the timeout", async () => {
  const worker = new FakeWorker("silent");
  const started = Date.now();
  const result = await matcher.matchRulesForUrl(RULES, "https://docs.example.com/guide", {
    timeoutMs: 30,
    workerFactory: () => worker
  });
  assert.equal(result.matched, null);
  assert.equal(result.timedOut, true);
  assert.equal(worker.terminated, true);
  assert.ok(Date.now() - started < 1000);
});

test("reports worker evaluation errors without matching", async () => {
  const result = await matcher.matchRulesForUrl(RULES, "https://docs.example.com/guide", {
    timeoutMs: 1000,
    workerFactory: () => new FakeWorker("error")
  });
  assert.equal(result.matched, null);
  assert.equal(result.timedOut, false);
  assert.match(result.error, /evaluation failed/);
});

test("returns an empty result when no rules are provided", async () => {
  const result = await matcher.matchRulesForUrl([], "https://docs.example.com/guide", { timeoutMs: 10 });
  assert.deepEqual(result, { matched: [], timedOut: false });
});
