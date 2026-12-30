// The same download events and attribution window as the official download page.
// Keep local builds and previews out of the production reports.
(() => {
  if (location.origin !== "https://deepernetwork.github.io" || new URLSearchParams(location.search).get("dpn_test") === "1") return;

  const primary = "G-KR12C2KFB9";
  const company = "G-09H8P7XDTY";
  const conversions = new Set(["download_click", "download_button_click", "copy_code", "language_change"]);
  const language = document.documentElement.dataset.downloadLanguage;
  const os = document.querySelector(".dl.you")?.dataset.os;
  const platform = os === "win" ? "windows" : os || "unknown";
  window.dataLayer ||= [];
  window.gtag ||= function () { window.dataLayer.push(arguments); };
  const tag = document.createElement("script");
  tag.async = true;
  tag.src = "https://www.googletagmanager.com/gtag/js?id=" + primary;
  document.head.append(tag);
  window.gtag("set", { send_page_view: false, page_location: location.origin + location.pathname });
  window.gtag("js", new Date());
  window.gtag("config", primary, { send_page_view: false });
  window.gtag("config", company, { groups: "downloadConversions", send_page_view: false });

  function placeOf(item) {
    if (item.dataset.place || item.dataset.shop) return item.dataset.place || item.dataset.shop;
    if (item.closest("header, .strip")) return "menu";
    if (item.closest("footer")) return "footer";
    return item.closest("section[id]")?.id || (item.closest(".hero") ? "hero" : "page");
  }

  function report(name, item, fields = {}) {
    window.gtag("event", name, {
      language, platform, place: placeOf(item), transport_type: "beacon",
      send_to: conversions.has(name) ? [primary, company] : primary, ...fields,
    });
  }

  const storageKey = "dpn.codeTracking.registrationCode.v1";
  function attribution() {
    const query = new URLSearchParams(location.search);
    const code = (query.get("registrationCode") || query.get("code") || query.get("referer") || "").trim().slice(0, 100);
    try {
      if (code) {
        const expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000;
        localStorage.setItem(storageKey, JSON.stringify({ code, expiresAt }));
      } else {
        const saved = JSON.parse(localStorage.getItem(storageKey));
        if (saved?.expiresAt > Date.now()) return saved.code;
        localStorage.removeItem(storageKey);
      }
    } catch {
      try {
        if (code) sessionStorage.setItem(storageKey, code);
        else return sessionStorage.getItem(storageKey);
      } catch { /* Storage may be disabled. */ }
    }
    return code;
  }

  const referral = attribution();
  function trackCode(event, platform) {
    if (!referral || !window.fetch) return;
    fetch("https://dpn.deeper.network/api/user/code/tracking", {
      method: "POST", credentials: "omit", keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: referral, event, platform }),
    }).catch(() => {});
  }

  report("page_view", document.body, { page_path: location.pathname });
  trackCode("page_view");
  document.addEventListener("dpn:copy-success", event => {
    const item = event.detail.item;
    const fields = document.documentElement.dataset.invitationCode ? {} : { code: document.querySelector(".hero [data-copy]").dataset.copy };
    report("copy_code", item, fields);
  });
  document.addEventListener("click", event => {
    const item = event.target.closest("a");
    if (!item) return;
    const variant = item.dataset.platform;
    if (variant) {
      report("download_click", item, { platform: variant.split("-")[0], download_variant: variant });
      trackCode("download", variant);
    }
    if (item.dataset.lang) report("language_change", item, { language: item.dataset.lang, previous_language: language });
    if (item.dataset.shop) report("shop_click", item);
    if (item.matches(".rev")) report("review_click", item, { url: item.href });
    if (!variant && item.getAttribute("href") === "#downloads") {
      report("download_button_click", item);
    }
  });
})();
