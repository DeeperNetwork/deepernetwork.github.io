const page = document.documentElement;
const menu = document.querySelector("details.lg");
const carousel = document.querySelector(".car");
const search = new URLSearchParams(location.search);
const invitation = (search.get("code") || "").trim().slice(0, 100).trimEnd();
const campaign = (search.get("registrationCode") || search.get("code") || search.get("referer") || "").trim().slice(0, 100);

// Match the official invitation variant without putting URL parameters into HTML.
if (invitation && !/[\u0000-\u001f\u007f]/.test(invitation)) {
  page.dataset.invitationCode = invitation;
  for (const item of document.querySelectorAll("[data-default-only]")) item.remove();
  for (const template of document.querySelectorAll("template[data-invitation]")) {
    template.replaceWith(template.content);
  }
  for (const item of document.querySelectorAll("[data-code]")) item.textContent = invitation;
  for (const button of document.querySelectorAll("[data-copy]")) {
    button.dataset.copy = invitation;
    if (button.hasAttribute("aria-label")) button.setAttribute("aria-label", "Скопировать код " + invitation);
  }
}
const code = document.querySelector(".hero [data-copy]").dataset.copy;
const guideCode = page.dataset.invitationCode || campaign;
if (guideCode) {
  const archive = document.querySelector(".archive a");
  const guide = document.createElement("a");
  const url = new URL(archive.href);
  url.searchParams.set("registrationCode", guideCode);
  url.hash = "download-code-guide";
  guide.href = url;
  guide.className = "more";
  guide.textContent = document.querySelector("#activation-code .helps summary").textContent;
  archive.before(guide, " · ");
}

function devicePlatform() {
  const agent = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(agent) || (/Mac/.test(agent) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/.test(agent)) return "android";
  if (/Mac/.test(agent)) return "mac";
  if (/Win/.test(agent)) return "win";
  if (/Linux/.test(agent)) return "linux";
  return "";
}

const platform = devicePlatform();
const card = document.querySelector(`.dl[data-os="${platform}"]`);
if (card) {
  card.classList.add("you");
  card.parentElement.prepend(card);
}

const apk = document.querySelector("a[data-yandex-share]");
const iphone = /iPhone|iPod/i.test(navigator.userAgent);
if (platform === "android" || iphone) {
  const target = iphone ? card.querySelector('a[data-platform="ios"]') : apk;
  const shortcuts = iphone
    ? 'header a[href="#downloads"], .strip a[href="#downloads"], .hero .btn[href="#downloads"], .bar .btn[href="#downloads"]'
    : 'a.btn[href="#downloads"], .strip a[href="#downloads"]';
  for (const link of document.querySelectorAll(shortcuts)) {
    link.href = target.href;
    link.dataset.platform = target.dataset.platform;
    link.dataset.storeShortcut = "";
  }
}

let resolvingApk = false;
async function downloadApk(link) {
  if (resolvingApk) return;
  resolvingApk = true;
  link.setAttribute("aria-busy", "true");
  const metadata = new URL("https://cloud-api.yandex.net/v1/disk/public/resources");
  metadata.searchParams.set("public_key", apk.dataset.yandexShare);
  metadata.searchParams.set("fields", "file,sha256");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  let destination = apk.href;
  try {
    const response = await fetch(metadata, { signal: controller.signal, credentials: "omit", cache: "no-store" });
    if (response.ok) {
      const file = await response.json();
      if (file.sha256 === apk.dataset.yandexSha256 && /^https:\/\/(?:[a-z0-9-]+\.)+yandex\.(?:ru|net|com)\//i.test(file.file)) {
        destination = file.file;
      }
    }
  } catch {
    // Keep the GitHub release URL if the Disk lookup fails.
  } finally {
    clearTimeout(timeout);
    resolvingApk = false;
    link.removeAttribute("aria-busy");
  }
  const download = document.createElement("a");
  download.href = destination;
  // Yandex Disk rejects external referrers on its public file URLs.
  download.referrerPolicy = "no-referrer";
  // The original click already handled the copy confirmation and download event.
  download.addEventListener("click", event => event.stopPropagation());
  document.body.append(download);
  download.click();
  download.remove();
}

// Send the phone to the published address of this build, even in a local preview.
const desktop = matchMedia("(min-width: 821px)");
function loadDesktopQr() {
  if (!desktop.matches) return;
  desktop.removeEventListener("change", loadDesktopQr);
  const url = new URL(document.querySelector('meta[property="og:url"]').content);
  url.searchParams.set("lang", "ru");
  if (page.dataset.invitationCode) url.searchParams.set("code", page.dataset.invitationCode);
  if (campaign && campaign !== page.dataset.invitationCode) url.searchParams.set("registrationCode", campaign);

  const script = document.createElement("script");
  script.src = "download-v8/vendor/qrcode.js";
  script.onload = () => {
    const qr = window.qrcode(0, "M");
    qr.addData(url.href);
    qr.make();
    const tile = document.querySelector(".download-qr");
    const image = tile.querySelector(".download-qr__image");
    // Only the encoder's fixed SVG markup and module coordinates are inserted.
    image.innerHTML = qr.createSvgTag({ cellSize: 1, margin: 4 });
    const svg = image.querySelector("svg");
    svg.setAttribute("width", "152");
    svg.setAttribute("height", "152");
    svg.setAttribute("aria-hidden", "true");
    tile.hidden = false;
  };
  document.head.append(script);
}
if (!iphone && !/Android.*Mobile/i.test(navigator.userAgent)) {
  desktop.addEventListener("change", loadDesktopQr);
  loadDesktopQr();
}

const resetCopy = new WeakMap();
const copyStatus = document.querySelector(".copy-status");
let statusTimer;

function fallbackCopy(value) {
  const field = document.createElement("textarea");
  field.value = value;
  field.readOnly = true;
  field.style.cssText = "position:fixed;top:0;opacity:0;pointer-events:none";
  const previousFocus = document.activeElement;
  document.body.append(field);
  try {
    field.select();
    field.setSelectionRange(0, value.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}

async function copyCode(item) {
  try {
    await navigator.clipboard.writeText(code);
  } catch {
    if (!fallbackCopy(code)) {
      const label = item.matches("[data-copy]") && item.parentElement.querySelector("b");
      if (label) window.getSelection()?.selectAllChildren(label);
      document.dispatchEvent(new CustomEvent("dpn:copy-failed"));
      return;
    }
  }
  confirmCopy(item);
}

function confirmCopy(item) {
  if (item.matches("button.copy")) {
    item.dataset.originalLabel ||= item.textContent;
    item.textContent = page.dataset.copied;
    clearTimeout(resetCopy.get(item));
    resetCopy.set(item, setTimeout(() => { item.textContent = item.dataset.originalLabel; }, 1600));
  } else {
    clearTimeout(statusTimer);
    copyStatus.textContent = page.dataset.copied;
    statusTimer = setTimeout(() => { copyStatus.textContent = ""; }, 2000);
  }
  document.dispatchEvent(new CustomEvent("dpn:copy-success", { detail: { item } }));
}

function plainClick(event) {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

function handleDownload(event, item) {
  const directApk = item.dataset.platform === "android-apk" && plainClick(event) &&
    apk.dataset.yandexShare && apk.dataset.yandexSha256 && window.fetch && window.AbortController;
  if (directApk) {
    event.preventDefault();
    if (resolvingApk) return;
    downloadApk(item);
  }
  // Start copying before a store handoff can unload the page. Never hold up the APK request.
  if (item.dataset.platform && fallbackCopy(code)) {
    confirmCopy(item);
    return;
  }
  const copied = copyCode(item);
  if (item.dataset.platform && !item.target && !item.hasAttribute("download") && plainClick(event)) {
    event.preventDefault();
    const deadline = new Promise(resolve => setTimeout(resolve, 350));
    Promise.race([copied, deadline]).then(() => location.assign(item.href));
  }
}

for (const link of document.querySelectorAll("a[data-lang]")) {
  const url = new URL(link.href);
  url.search = location.search;
  url.searchParams.delete("locale");
  url.searchParams.set("lang", link.dataset.lang);
  link.href = url;
}

document.addEventListener("click", event => {
  if (menu.open && !menu.contains(event.target)) menu.open = false;
  const item = event.target.closest("a,button");
  if (!item) return;
  copyStatus.textContent = "";
  if (item.hasAttribute("data-copy")) {
    copyCode(item);
  } else if (item.dataset.platform || item.matches('.btn[href="#downloads"]')) {
    handleDownload(event, item);
  } else if (item.dataset.lang) {
    item.hash = location.hash;
    const preference = item.dataset.preference;
    try { localStorage.setItem("manualLocale", preference); } catch {}
    try { document.cookie = "dpn_download_locale=" + preference + "; Path=/; Max-Age=31536000; SameSite=Lax"; } catch {}
  } else if (item.dataset.car) {
    carousel.scrollBy({
      left: Number(item.dataset.car) * carousel.clientWidth * 0.9,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && menu.open) {
    menu.open = false;
    menu.querySelector("summary").focus();
  }
});

function revealGuide() {
  const target = document.getElementById(location.hash.slice(1));
  const guide = target?.closest("details");
  if (guide) guide.open = true;
  if (target?.id !== "video-guide") document.querySelector("#video-guide video").pause();
}
window.addEventListener("hashchange", revealGuide);
revealGuide();
