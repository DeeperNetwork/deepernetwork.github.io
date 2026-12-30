/* DPN's first-party collector. Both Russian sites measure page views and installer attempts.
   No remote script is needed to render or use the download page. */
(() => {
  "use strict";
  if (window.__dpnSelfhostTracker || navigator.globalPrivacyControl || navigator.doNotTrack === "1") return;
  const github = location.origin === "https://deepernetwork.github.io" && /^\/ru\/?$/.test(location.pathname.replace(/\/index\.html$/, "/"));
  const mirror = location.origin === "https://deepernetwork.sourcecraft.site" && /^\/(?:dpn\/?)?$/.test(location.pathname.replace(/\/index\.html$/, "/"));
  const alias = location.origin === "https://dpn--deepernetwork.sourcecraft.site" && ["/", "/index.html"].includes(location.pathname);
  if (!github && !mirror && !alias) return;
  window.__dpnSelfhostTracker = true;
  const endpoint = "https://stats.sustainableprojectsportfolio.space:8443/collect";
  const testing = new URLSearchParams(location.search).get("dpn_test") === "1";
  const key = testing ? "dpn_analytics_test_v1" : "dpn_analytics_v1";
  const installers = document.querySelector('meta[name="dpn-installers"]')?.content;
  const incoming = new URLSearchParams(location.search).get("s") || "";
  const source = /^[a-z0-9][a-z0-9_-]{0,31}$/.test(incoming) ? incoming : "";
  let memory;
  function id() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  }

  // Per-origin random visitor ID. Use tab memory if storage is unavailable.
  function state() {
    const now = Date.now();
    let value = memory;
    try { value = JSON.parse(localStorage.getItem(key)) || value; } catch {}
    if (!value || typeof value.visitor !== "string" || !Number.isFinite(value.born) || now - value.born > 30 * 86400000) {
      value = { visitor: id(), born: now };
    }
    if (!value.session || !Number.isFinite(value.last) || now - value.last > 1800000 || (source && source !== value.channel)) {
      value.session = id();
      value.channel = source;
    }
    value.last = now;
    memory = value;
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
    return value;
  }

  function device() {
    const ua = navigator.userAgent || "";
    if (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "ios";
    if (/Android/i.test(ua)) return "android";
    if (/Windows/i.test(ua)) return "windows";
    if (/Macintosh|Mac OS X/i.test(ua)) return "mac";
    if (/Linux|X11/i.test(ua)) return "linux";
    return "other";
  }

  // An offline click can be delivered when this tab reconnects. Never persist
  // the queue, stall navigation, or request an installer just to test a link.
  const waiting = new Map();
  async function transmit(payload, attempt = 0) {
    const manual = payload.failure === "reported";
    try {
      if (navigator.onLine === false) {
        // A visible report has its own retry button. Do not silently queue it.
        if (manual) return false;
        if (waiting.size >= 32) waiting.delete(waiting.keys().next().value);
        waiting.set(payload.event_id, payload);
        return false;
      }
      const body = JSON.stringify(payload);
      if (window.fetch) {
        const response = await fetch(endpoint, {
          method: "POST", body, headers: { "Content-Type": "text/plain" },
          keepalive: true, credentials: "omit", referrerPolicy: "strict-origin",
          signal: payload.provider ? window.AbortSignal?.timeout?.(manual ? 5000 : 10000) : undefined,
        });
        if (!(response.status >= 500 || response.status === 408)) return response.status === 204;
      } else {
        navigator.sendBeacon?.(endpoint, body);
        return false;
      }
    } catch { /* The collector may be unreachable even when the installer works. */ }
    // Retry only transient telemetry errors. Preserve the click ID even if
    // the response was lost after a successful write. Never retry a download.
    if ((payload.provider || payload.event === "page_view") && attempt < (manual ? 1 : 2) && window.setTimeout) {
      await new Promise(resolve => window.setTimeout(resolve, attempt ? 8000 : 1500));
      return transmit(payload, attempt + 1);
    }
    return false;
  }
  window.addEventListener("online", () => {
    const pending = Array.from(waiting.values());
    waiting.clear();
    pending.forEach(payload => transmit(payload));
  });

  function send(event, provider) {
    try {
      const value = state();
      let referrer = "";
      if (github) {
        try { referrer = new URL(document.referrer).hostname.toLowerCase(); } catch {}
      }
      const payload = {
        event_id: id(), visitor_id: value.visitor, session_id: value.session,
        event, provider, channel: value.channel || "", path: location.pathname, referrer, device: device(),
      };
      if (testing) payload.test = true;
      transmit(payload);
      // A correction uses the same ID and attribution, even if another tab
      // has since changed the campaign. The server also deduplicates retries.
      return (reason, comment) => {
        const correction = { ...payload, failure: reason };
        if (reason === "reported") {
          if (/^[a-f0-9]{32}$/.test(installers)) correction.installers = installers;
          if (comment) correction.comment = comment;
        }
        return transmit(correction);
      };
    } catch { return null; }
  }

  const pending = new WeakMap();
  function offerFeedback(link, fail, failure = "") {
    // A detected error and an explicit report refer to the same attempt.
    if (failure) fail(failure);
    if (!window.fetch) return;
    document.dispatchEvent(new CustomEvent("dpn:report-ready", {
      detail: { link, failure, report: comment => fail("reported", comment) },
    }));
  }

  document.addEventListener("dpn:disk-result", ({ detail }) => {
    const fail = pending.get(detail.link);
    if (!fail) return;
    pending.delete(detail.link);
    offerFeedback(detail.link, fail, detail.failure);
  });

  const platforms = new Set(["windows", "mac_arm", "mac_intel", "android", "linux"]);
  document.addEventListener("click", event => {
    const link = event.target.closest?.("a");
    if (!link) return;
    const platform = link.dataset.yandex || link.dataset.download;
    if (platforms.has(platform)) {
      const disk = Boolean(link.dataset.yandex);
      const fail = send("download_" + platform, disk ? "yandex" : "github");
      if (!fail) return;
      if (disk && link.hasAttribute("aria-busy")) {
        // The link handler suppresses repeated busy clicks. A lookup that
        // the user leaves for another installer is not a download failure.
        pending.set(link, fail);
      } else if (!disk && !link.href.startsWith("https://github.com/DeeperNetwork/dpn-app/releases/download/")) {
        offerFeedback(link, fail, "invalid_link");
      } else if (navigator.onLine === false) {
        offerFeedback(link, fail, "offline");
      } else {
        offerFeedback(link, fail);
      }
      return;
    }
    if (!github || !link.href) return;
    const url = new URL(link.href, location.href);
    if (url.hostname === "apps.apple.com") {
      if (url.pathname.includes("/id6748636811")) send("download_ios_appstore");
      else if (url.pathname.includes("/id899247664")) send("download_testflight_app");
    } else if (url.hostname === "testflight.apple.com" && url.pathname === "/join/2QrTm6P9") send("download_ios_testflight");
    else if (url.hostname === "t.me" && url.pathname === "/DPNVPN2") send("contact_telegram");
    else if (url.hostname === "vk.cc" && url.pathname === "/d2nvkB") send("contact_vk");
  });

  send("page_view");
  if (!github) return;
  document.addEventListener("dpn:copy-success", () => send("copy_code_success"));
  document.addEventListener("dpn:copy-failed", () => send("copy_code_failed"));
  document.addEventListener("toggle", event => {
    if (!event.target.open) return;
    const goals = { "activation-panel": "guide_activation_open", "appstore-guide": "guide_appstore_open", "testflight-guide": "guide_testflight_open" };
    if (Object.hasOwn(goals, event.target.id)) send(goals[event.target.id]);
  }, true);
  for (const [type, goal] of [["playing", "video_started"], ["ended", "video_ended"]]) {
    let sent = false;
    document.addEventListener(type, event => {
      if (sent || event.target.id !== "quickStartVideo") return;
      sent = true;
      send(goal);
    }, true);
  }
  const image = document.querySelector("#activation-panel.activation-always-visible img");
  if (image && window.IntersectionObserver) {
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting && entry.intersectionRatio >= 0.25)) return;
      observer.disconnect();
      send("guide_activation_view");
    }, { threshold: 0.25 });
    observer.observe(image);
  }
})();
