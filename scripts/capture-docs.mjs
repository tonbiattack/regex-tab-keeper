// Capture documentation screenshots from the real extension loaded in Chromium.
// Usage: node scripts/capture-docs.mjs <port> <extensionId> <outDir>
import fs from "node:fs";
import path from "node:path";

const [, , port = "9335", extensionId = "fdmmpicpbbekhgdadanaplcnjfmjpfkg", outDir = "docs/screenshots"] = process.argv;
const popupUrl = `chrome-extension://${extensionId}/popup.html`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function connect(url) {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  let target = targets.find((item) => item.type === "page" && item.url === url);
  if (!target) {
    target = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: "PUT" })).json();
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const entry = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(message.error.message));
      else entry.resolve(message.result);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    id += 1;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 420, height: 900, deviceScaleFactor: 1, mobile: false });
  return { ws, send };
}

async function evaluate(send, expression) {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || "evaluate failed");
  return result.result.value;
}

async function shot(send, file, clip) {
  const result = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, ...(clip ? { clip: { ...clip, scale: 2 } } : {}) });
  fs.writeFileSync(file, Buffer.from(result.data, "base64"));
  console.log(`saved ${file}`);
}

async function newTab(url) {
  await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
  await sleep(700);
}

const settings = {
  enabled: true,
  mode: "keep-matching",
  windowScope: "all",
  protectPinned: true,
  historyEnabled: true,
  historySaveTabUrls: false,
  protectedGroupIds: [],
  ruleSets: [
    {
      id: "work",
      name: "仕事",
      rules: [
        { id: "w1", pattern: "^https://(mail|calendar|docs)\\.google\\.com/", flags: "", enabled: true },
        { id: "w2", pattern: "^https://github\\.com/", flags: "", enabled: true }
      ]
    },
    {
      id: "research",
      name: "調べもの",
      rules: [
        { id: "r1", pattern: "^https://(developer\\.mozilla\\.org|stackoverflow\\.com)/", flags: "", enabled: true }
      ]
    }
  ],
  activeRuleSetId: "work",
  rules: [
    { id: "w1", pattern: "^https://(mail|calendar|docs)\\.google\\.com/", flags: "", enabled: true },
    { id: "w2", pattern: "^https://github\\.com/", flags: "", enabled: true }
  ]
};

const configDiff = {
  format: "regex-tab-keeper",
  version: 2,
  settings: {
    ...settings,
    enabledRuleCount: 3,
    rules: [
      ...settings.rules,
      { id: "w3", pattern: "^https://notion\\.so/", flags: "", enabled: true }
    ],
    ruleSets: [
      {
        id: "work",
        name: "仕事",
        rules: [
          ...settings.rules,
          { id: "w3", pattern: "^https://notion\\.so/", flags: "", enabled: true }
        ]
      },
      settings.ruleSets[1]
    ]
  }
};

async function main() {
  console.log("main start");
  fs.mkdirSync(outDir, { recursive: true });
  const existing = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  for (const target of existing) {
    if (target.type === "page" && target.url !== popupUrl) {
      await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`);
    }
  }
  console.log("tabs closed");
  const page = await connect(popupUrl);
  console.log("connected");
  const { send } = page;

  console.log("seeding");
  await evaluate(send, `(async () => {
    await chrome.storage.local.clear();
    await chrome.storage.local.set(${JSON.stringify(settings)});
  })()`);
  console.log("reload 1");
  await send("Page.reload", { ignoreCache: true });
  await sleep(1800);
  console.log("reloaded");
  await shot(send, path.join(outDir, "01-rules.png"), { x: 0, y: 0, width: 420, height: 900 });
  const listRect = await evaluate(send, `(() => {
    const el = document.querySelector('[aria-labelledby="rules-title"]');
    const rect = el.getBoundingClientRect();
    return { x: 0, y: Math.max(0, rect.top + window.scrollY - 12), width: 420, height: Math.min(900, rect.height + 24) };
  })()`);
  await shot(send, path.join(outDir, "02-rules-list.png"), listRect);

  await newTab("https://example.com/");
  await newTab("https://github.com/trending");
  await newTab("https://developer.mozilla.org/en-US/docs/Web/JavaScript");
  await newTab("https://news.ycombinator.com/");
  await newTab("https://example.com/");
  console.log("tabs ready");
  await evaluate(send, `(() => { document.getElementById('refreshPreviewButton').click(); return true; })()`);
  await sleep(2000);
  console.log("preview refreshed");

  const previewTop = await evaluate(send, `(() => {
    const el = document.querySelector('[aria-labelledby="execute-title"]');
    const rect = el.getBoundingClientRect();
    return { x: 0, y: Math.max(0, rect.top + window.scrollY - 12), width: 420, height: Math.min(460, rect.height + 24) };
  })()`);
  await shot(send, path.join(outDir, "03-preview.png"), previewTop);

  const diffRect = await evaluate(send, `(async () => {
    const details = document.querySelector('[aria-labelledby="config-file-title"]');
    details.open = true;
    const input = document.getElementById('configFileInput');
    const file = new File([${JSON.stringify(JSON.stringify(configDiff, null, 2))}], 'config.json', { type: 'application/json' });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const panel = document.getElementById('configDiffPanel');
    const rect = (panel.hidden ? details : panel).getBoundingClientRect();
    return { x: 0, y: Math.max(0, rect.top + window.scrollY - 20), width: 420, height: Math.min(900, rect.height + 44) };
  })()`);
  await shot(send, path.join(outDir, "04-config-diff.png"), diffRect);

  await evaluate(send, `(() => {
    const details = document.querySelector('[aria-labelledby="test-url-title"]');
    details.open = true;
    const input = document.getElementById('testUrlInput');
    input.value = 'https://github.com/openai/openai-node';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('testUrlButton').click();
    return true;
  })()`);
  await sleep(2500);
  const testRect = await evaluate(send, `(() => {
    const details = document.querySelector('[aria-labelledby="test-url-title"]');
    const rect = details.getBoundingClientRect();
    return { x: 0, y: Math.max(0, rect.top + window.scrollY - 12), width: 420, height: Math.min(800, rect.height + 24) };
  })()`);
  await shot(send, path.join(outDir, "05-regex-tester.png"), testRect);

  page.ws.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
