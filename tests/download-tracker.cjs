const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { webcrypto } = require("node:crypto");
const vm = require("node:vm");

const code = readFileSync(join(__dirname, "../ru/download-v8/tracker.js"), "utf8");
const sites = [
  "https://deepernetwork.github.io/ru/",
  "https://deepernetwork.sourcecraft.site/",
  "https://deepernetwork.sourcecraft.site/dpn/",
  "https://dpn--deepernetwork.sourcecraft.site/",
];
function boot(site, settings = {}) {
  const requests = [], listeners = {}, storage = new Map();
  let feedback;
  const navigator = { userAgent: "Android", onLine: true, ...settings };
  const document = {
    addEventListener(name, handler) { listeners[name] = handler; },
    createElement() { return {
      addEventListener(_, handler) { this.press = handler; },
      remove() { feedback = null; },
    }; },
    referrer: "https://vk.com/private?code=not_sent",
    querySelector: () => null,
  };
  const card = { append(button) { feedback = button; }, querySelector: () => feedback };
  const fetch = (url, options) => {
    requests.push({ url, ...options, payload: JSON.parse(options.body) });
    return Promise.resolve();
  };
  const context = vm.createContext({
    window: { addEventListener: document.addEventListener, fetch },
    navigator, fetch, document, location: new URL(site + "?s=vk&code=not_sent"),
    localStorage: { setItem: (k,v) => storage.set(k,v), getItem: k => storage.get(k) },
    URL, URLSearchParams, crypto: webcrypto,
  });
  vm.runInContext(code, context);
  vm.runInContext(code, context);
  return {
    requests, listeners, navigator, storage, context,
    events: () => requests.map(r => r.payload),
    feedback: () => feedback,
    click(dataset, busy = false, href = "https://github.com/DeeperNetwork/dpn-app/releases/download/v/installer.exe") {
      const link = { dataset, href, closest: () => card, hasAttribute: name => name === "aria-busy" && busy };
      listeners.click?.({ target: { closest: () => link } });
      return link;
    },
  };
}

test("four published entry points × five platforms × two providers, with no double instrumentation", () => {
  for (const site of sites) {
    const b = boot(site);
    for (const platform of ["windows", "mac_arm", "mac_intel", "android", "linux"]) {
      b.click({ yandex: platform }, false, "https://downloader.disk.yandex.ru/disk/not_sent");
      b.click({ download: platform });
      const [disk, github] = b.events().slice(-2);
      assert.equal(disk.event, "download_" + platform);
      assert.equal(github.event, disk.event);
      assert.equal(disk.provider, "yandex");
      assert.equal(github.provider, "github");
      assert.equal(github.session_id, disk.session_id);
      assert.notEqual(github.event_id, disk.event_id);
      assert.equal(disk.path, new URL(site).pathname);
      assert.equal(disk.channel, "vk");
    }
    assert.equal(b.requests.length, site === sites[0] ? 11 : 10);
    if (site !== sites[0]) assert.equal(b.storage.size, 0);
    for (const r of b.requests) {
      assert.equal(r.url, "https://stats.sustainableprojectsportfolio.space:8443/collect");
      assert.equal(r.credentials, "omit");
      assert.equal(r.keepalive, true);
      assert.doesNotMatch(r.body, /not_sent|https:|\?code=/);
    }
  }
});

test("failed cold lookup and user-reported failure both update only the original click", () => {
  const b = boot(sites[1]);
  const link = b.click({ yandex: "android" }, true, "#downloads");
  assert.equal(b.feedback(), undefined);
  const failed = { detail: { link, failure: "timeout" } };
  b.listeners["dpn:disk-result"](failed);
  b.listeners["dpn:disk-result"](failed);
  b.click({ download: "android" });
  b.feedback().press();
  const [first, timeout, second, reported] = b.events();
  assert.equal(b.requests.length, 4);
  assert.deepEqual(timeout, { ...first, failure: "timeout" });
  assert.deepEqual(reported, { ...second, failure: "reported" });
  assert.notEqual(first.event_id, second.event_id);
  assert.equal(b.feedback().disabled, true);
});

test("shortcuts, store links, preloads and aborted lookups do not generate mirror failures", () => {
  const b = boot(sites[2]);
  b.click({}, false, "#downloads");
  b.click({ platform: "android-play" }, false, "https://play.google.com/store");
  b.listeners["dpn:disk-result"]({ detail: { link: {}, failure: "checksum" } });
  assert.equal(b.requests.length, 0);
  b.click({ yandex: "linux" }, true, "#downloads");
  b.click({ download: "linux" });
  assert.equal(b.requests.length, 2);
  assert.ok(b.events().every(e => !e.failure));
});

test("offline attempt flushes one correction on reconnect and analytics errors never block click handlers", () => {
  const b = boot(sites[3], { onLine: false });
  b.click({ download: "windows" });
  assert.equal(b.requests.length, 0);
  b.navigator.onLine = true;
  b.listeners.online();
  b.listeners.online();
  assert.equal(b.requests.length, 1);
  assert.equal(b.events()[0].failure, "offline");
  b.context.fetch = () => { throw Error("blocked"); };
  assert.doesNotThrow(() => b.click({ download: "windows" }));
});

test("opt outs, local previews and English pages stay out of production", () => {
  for (const b of [boot(sites[0], { doNotTrack: "1" }), boot(sites[1], { globalPrivacyControl: true }),
    boot("https://deepernetwork.github.io/"), boot("http://localhost:8000/ru/"), boot(sites[1]+"other/")]) {
    b.click({ download: "linux" });
    assert.equal(b.requests.length, 0);
  }
});

test("transient collection errors retry only the same event, with a fixed upper bound", async () => {
  for (const [status, attempts] of [[503, 3], [408, 3], [0, 3], [204, 1], [400, 1], [429, 1]]) {
    const b = boot(sites[1]);
    const sends = [];
    b.context.window.setTimeout = callback => queueMicrotask(callback);
    b.context.fetch = async (url, options) => {
      sends.push([url, options.body]);
      if (!status) throw Error("network");
      return { status };
    };
    b.click({ download: "windows" });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(sends.length, attempts);
    assert.equal(new Set(sends.map(([,body]) => body)).size, 1);
    assert.ok(sends.every(([url]) => url.endsWith("/collect")));
  }
});
