const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { webcrypto } = require("node:crypto");
const vm = require("node:vm");

const code = readFileSync(join(__dirname, "../ru/download-v8/tracker.js"), "utf8");
const help = readFileSync(join(__dirname, "../ru/download-v8/download-help.js"), "utf8");
const sites = [
  "https://deepernetwork.github.io/ru/",
  "https://deepernetwork.sourcecraft.site/",
  "https://deepernetwork.sourcecraft.site/dpn/",
  "https://dpn--deepernetwork.sourcecraft.site/",
];
function boot(site, settings = {}) {
  const requests = [], views = [], listeners = {}, storage = settings.storage || new Map();
  const navigator = { userAgent: "Android", onLine: true, ...settings };
  const elements = {};
  function element(id) {
    return elements[id] ||= {
      id, hidden: ["download-report", "report-send", "report-note"].includes(id),
      value: "", maxLength: 500,
      textContent: id, classList: { toggle() {} },
      getBoundingClientRect: () => ({ left: 0 }),
      setAttribute(name, value) { this[name] = value; },
      addEventListener(name, handler) {
        if (name === "click") this.press = () => handler({ preventDefault() {} });
        if (name === "input") this.input = handler;
      },
      focus() { document.activeElement = this; },
      contains(child) { return this === child; },
    };
  }
  const document = {
    addEventListener(name, handler) {
      const previous = listeners[name];
      listeners[name] = event => { previous?.(event); handler(event); };
    },
    dispatchEvent(event) { listeners[event.type]?.(event); },
    getElementById: id => id === "download-help" ? null : element(id),
    referrer: "https://vk.com/private?code=not_sent",
    querySelector: selector => selector === 'meta[name="dpn-installers"]' ? {content: settings.catalog} : null,
  };
  const fetch = (url, options) => {
    const payload = JSON.parse(options.body);
    (payload.event === "page_view" ? views : requests).push({ url, ...options, payload });
    return Promise.resolve({ status: 204 });
  };
  const context = vm.createContext({
    window: { addEventListener: document.addEventListener, fetch, innerWidth: 390 },
    CustomEvent: class { constructor(type, {detail}) { this.type = type; this.detail = detail; } },
    navigator, fetch, document, location: new URL(site + "?s=vk&code=not_sent" + (settings.testing ? "&dpn_test=1" : "")),
    localStorage: { setItem: (k,v) => storage.set(k,v), getItem: k => storage.get(k) },
    URL, URLSearchParams, crypto: webcrypto,
  });
  vm.runInContext(help, context);
  vm.runInContext(code, context);
  vm.runInContext(code, context);
  return {
    requests, views, listeners, navigator, storage, context,
    events: () => requests.map(r => r.payload),
    element,
    feedback: () => !element("report-send").hidden ? element("report-send") : undefined,
    click(dataset, busy = false, href = "https://github.com/DeeperNetwork/dpn-app/releases/download/v/installer.exe") {
      if (dataset.yandex || dataset.download) dataset.platform ||= dataset.yandex || dataset.download;
      const link = {
        dataset, href, closest: () => null, getAttribute: () => href,
        getBoundingClientRect: () => ({ left: 0 }),
        hasAttribute: name => name === "aria-busy" && busy,
      };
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
    assert.equal(b.requests.length, 10);
    assert.equal(b.views.length, 1);
    assert.equal(b.views[0].payload.visitor_id, b.events()[0].visitor_id);
    assert.equal(b.storage.size, 1);
    for (const r of [...b.views, ...b.requests]) {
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
    assert.equal(b.requests.length + b.views.length, 0);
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

test("no prompt on arrival or section shortcuts, chat fallback only after a platform attempt", () => {
  for (const settings of [{}, {doNotTrack: "1"}, {globalPrivacyControl: true}]) {
    const b = boot(sites[1], settings);
    const panel = b.element("download-report");
    assert.equal(panel.hidden, true);
    b.click({}, false, "#downloads");
    assert.equal(panel.hidden, true);
    assert.equal(b.feedback(), undefined);
    assert.equal(b.events().length, 0);
    b.click({download: "android"});
    assert.equal(panel.hidden, false);
    if (settings.doNotTrack || settings.globalPrivacyControl) {
      assert.equal(b.feedback(), undefined);
      assert.equal(b.element("report-note").hidden, true);
      assert.equal(b.events().length, 0);
    }
    b.listeners.keydown({key:"Escape"});
    assert.equal(panel.hidden, true);
    assert.ok(b.events().every(event => !event.failure));
  }
});

test("a mobile report appears after link preparation, submits once and waits for acknowledgement", async () => {
  const b = boot(sites[1]);
  const link = b.click({yandex: "android"}, true, "#downloads");
  assert.equal(b.element("download-report").hidden, true);
  assert.equal(b.feedback(), undefined);
  b.listeners["dpn:disk-result"]({detail: {link, failure: ""}});
  assert.equal(b.element("download-report").hidden, false);
  assert.match(b.element("report-detail").textContent, /Android APK · Яндекс Диск/);
  assert.equal(b.events().length, 1);
  const first = b.feedback().press();
  b.feedback().press();
  assert.equal(b.events().length, 2);
  assert.equal(b.feedback().disabled, true);
  await first;
  assert.equal(b.feedback(), undefined);
  assert.match(b.element("report-title").textContent, /Спасибо/);
  assert.deepEqual(b.events()[1], { ...b.events()[0], failure: "reported" });
});

test("a comment is optional and only sent on a deliberate report for the current download", async () => {
  for (const site of sites) {
    const b = boot(site);
    const field = b.element("report-comment");
    const note = b.element("report-note");
    const text = "Ошибка 503\nЗагрузка остановилась на 50 % 📱";
    const link = b.click({yandex: "android"}, true, "#downloads");
    assert.equal(note.hidden, true);
    b.listeners["dpn:disk-result"]({detail: {link, failure:"timeout"}});
    assert.equal(note.hidden, false);
    field.value = " " + text + " ";
    field.input();
    assert.equal(b.element("report-count").textContent, field.value.length + "/500");
    assert.ok(b.events().every(event => !("comment" in event)));
    assert.ok(!JSON.stringify([...b.storage]).includes("Ошибка"));
    const sent = b.feedback().press();
    assert.equal(field.readOnly, true);
    await sent;
    assert.deepEqual(b.events().at(-1), {...b.events().at(-3), failure:"reported", comment:text});
    assert.equal(field.value, "");
    assert.equal(note.hidden, true);
    b.click({download:"windows"});
    field.value = "discard";
    b.element("report-close").press();
    assert.equal(field.value, "");
    b.click({download:"mac_arm"});
    field.value = " \n ";
    await b.feedback().press();
    assert.equal(b.events().at(-1).comment, undefined);
    assert.equal(b.events().filter(e => e.comment).length, 1);
  }
});

test("failed reports can be retried against the original ID and stale results leave the new choice alone", async () => {
  const b = boot(sites[1]);
  b.click({download: "mac_arm"});
  const field = b.element("report-comment");
  field.value = "Ошибка при скачивании";
  const sent = [];
  b.context.fetch = async (_, options) => {
    sent.push(JSON.parse(options.body));
    return {status: sent.length === 1 ? 429 : 204};
  };
  await b.feedback().press();
  assert.doesNotMatch(b.element("report-title").textContent, /Спасибо/);
  assert.equal(b.feedback().disabled, false);
  assert.equal(field.readOnly, false);
  assert.equal(field.value, sent[0].comment);
  const retry = b.feedback().press();
  b.click({yandex: "linux"});
  assert.equal(field.value, "");
  field.value = "Linux";
  await retry;
  assert.equal(field.value, "Linux");
  assert.equal(sent[0].event_id, b.events()[0].event_id);
  assert.deepEqual(sent[0], sent[1]);
  assert.equal(b.feedback().disabled, false);
  assert.match(b.element("report-detail").textContent, /Linux · Яндекс Диск/);
  b.click({platform: "ios"}, false, "https://apps.apple.com/us/app/dpn-beyond-vpn/id6748636811");
  assert.equal(b.feedback(), undefined);
  assert.equal(b.element("report-note").hidden, true);
  assert.equal(field.value, "");
});

test("a late Yandex result never replaces feedback for a newer GitHub click", async () => {
  const b = boot(sites[1]);
  const early = b.click({yandex: "windows"}, true, "#downloads");
  b.click({download: "mac_intel"});
  b.listeners["dpn:disk-result"]({detail: {link: early, failure: ""}});
  assert.match(b.element("report-detail").textContent, /Intel.*GitHub/);
  await b.feedback().press();
  assert.deepEqual(b.events()[2], {...b.events()[1], failure: "reported"});
});

test("only an explicit report includes the build's public installer catalog ID", async () => {
  for (const catalog of ["cdc2845642b874854ee8549814ef731d", "https://not_sent/?secret"]) {
    const b = boot(sites[1], {catalog});
    b.click({yandex:"android"}, false, "https://downloader.disk.yandex.ru/disk/not_sent");
    await b.feedback().press();
    assert.equal(b.events()[0].installers, undefined);
    assert.equal(b.events()[1].installers, catalog.length === 32 ? catalog : undefined);
    assert.equal(b.events()[0].event_id, b.events()[1].event_id);
    assert.ok(b.requests.every(r => !r.body.includes("not_sent")));
    const link = b.click({yandex:"linux"},true,"#downloads");
    b.listeners["dpn:disk-result"]({detail:{link, failure:"timeout"}});
    assert.equal(b.events().at(-1).installers, undefined);
  }
});

test("an observed Yandex failure can be explicitly reported on the same click", async () => {
  for (const failure of ["timeout","limit","network","api","metadata","checksum","invalid_link","launch"]) {
    const catalog = "a".repeat(32);
    const b = boot(sites[1], {catalog});
    const link = b.click({yandex:"android"}, true, "#downloads");
    assert.equal(b.element("download-report").hidden, true);
    b.listeners["dpn:disk-result"]({detail: {link, failure}});
    assert.equal(b.element("download-report").hidden, false);
    assert.match(b.element("report-detail").textContent, /Android APK · Яндекс Диск/);
    const [first, automatic] = b.events();
    assert.deepEqual(automatic, {...first, failure});
    assert.equal(b.events().length, 2);
    await b.feedback().press();
    assert.deepEqual(b.events()[2], {...first, failure:"reported", installers:catalog});
    b.element("report-close").press();
    assert.equal(b.element("download-report").hidden, true);
    assert.equal(b.events().length,3);
  }
});

test("dismissing a prompt or returning to the list never submits or reopens a stale report", () => {
  const b = boot(sites[1]);
  b.click({download:"windows"});
  b.element("report-close").press();
  assert.equal(b.feedback(), undefined);
  const link = b.click({yandex:"android"}, true, "#downloads");
  b.click({},false,"#downloads");
  b.listeners["dpn:disk-result"]({detail:{link, failure:""}});
  assert.equal(b.element("download-report").hidden, true);
  assert.equal(b.feedback(), undefined);
  assert.equal(b.events().length, 2);
  assert.ok(b.events().every(event=>!event.failure));
});

test("views, installer clicks and corrections have a consistent, isolated test identity", () => {
  for (const site of sites) {
    const storage = new Map();
    const regular = boot(site, {storage}).views[0].payload;
    const testTab = boot(site, {storage, testing: true});
    const testView = testTab.views[0].payload;
    const revisit = boot(site, {storage}).views[0].payload;
    assert.equal(revisit.visitor_id, regular.visitor_id);
    assert.notEqual(revisit.event_id, regular.event_id);
    assert.equal(revisit.test, undefined);
    assert.notEqual(testView.visitor_id, regular.visitor_id);
    assert.equal(testView.test, true);
    testTab.click({ download: "linux" });
    testTab.feedback().press();
    assert.equal(testTab.events().length, 2);
    for (const e of testTab.events()) {
      assert.equal(e.test, true);
      assert.equal(e.visitor_id, testView.visitor_id);
    }
  }
});

test("VK handoff only counts eligible opens and never waits for telemetry or accepts a target parameter", () => {
  const html = readFileSync(join(__dirname, "../ru/download-v8/vk-yandex.html"), "utf8");
  const target = "https://disk.yandex.com/d/nkIT88gJoZLv2A";
  assert.ok(html.includes('content="0;url=' + target + '"'));
  assert.ok(html.includes('href="' + target + '"'));
  for (const [navigator, count] of [[{},1], [{doNotTrack:"1"},0], [{globalPrivacyControl:true},0],
    [{userAgent:"VKShare; +https://vk.com/"},0], [{userAgent:"Googlebot/2.1"},0], [{blocked:true},0]]) {
    const sent = [], redirected = [];
    const fetch = (url, options) => {
      if (navigator.blocked) throw Error("blocked");
      sent.push(options);
      return new Promise(() => {});
    };
    vm.runInNewContext(html.match(/<script>([\s\S]+?)<\/script>/)[1], {
      location:{origin: new URL(sites[1]).origin, pathname:"/download-v8/vk-yandex.html",
        search:"?dpn_test=1&url=not_sent", replace:url => redirected.push(url)},
      document:{getElementById:() => ({href:target})}, window:{fetch}, fetch, navigator, URLSearchParams, crypto:webcrypto,
    });
    assert.deepEqual(redirected,[target]);
    assert.equal(sent.length,count);
    if (count) {
      assert.equal(sent[0].keepalive,true);
      assert.equal(sent[0].credentials,"omit");
      const e = JSON.parse(sent[0].body);
      assert.equal(e.test,true);
      assert.equal(e.event,"vk_yandex");
      assert.deepEqual(Object.keys(e).sort(),["event","event_id","path","test"]);
    }
  }
});

test("desktop QR scans preserve explicit test mode without carrying other query fields", () => {
  const pageJS = readFileSync(join(__dirname, "../ru/download-v8/page.js"), "utf8");
  for (const site of sites.slice(0,2)) {
    for (const [query, expected] of [["", ""], ["&dpn_test=0", ""], ["&dpn_test=1", "&dpn_test=1"]]) {
      let encoded;
      const element = { dataset: {copy:"code"}, content:site, querySelector:()=>element, setAttribute(){}, pause(){} };
      const document = {
        documentElement:element, head:{append:s => s.onload()},
        createElement:()=>({}), addEventListener(){}, getElementById:()=>null,
        querySelectorAll:()=>[], querySelector:selector => selector.startsWith(".dl[") ? null : element,
      };
      vm.runInNewContext(pageJS, {
        document, navigator:{userAgent:"Desktop"}, location:new URL(site+"?s=vk&extra=not_sent"+query),
        matchMedia:()=>({matches:true,addEventListener(){},removeEventListener(){}}), URL, URLSearchParams,
        window:{addEventListener(){}, qrcode:()=>({addData:url=>{encoded=url;}, make(){}, createSvgTag(){return "";}})},
      });
      assert.equal(encoded, site+"?lang=ru"+expected);
    }
  }
});
