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

const iphone = /iPhone|iPod/i.test(navigator.userAgent);

// Disk shares are identifiers only. Never navigate to the web viewer.
async function diskUrl(link) {
  const metadata = new URL("https://cloud-api.yandex.net/v1/disk/public/resources");
  metadata.searchParams.set("public_key", link.dataset.yandexShare);
  metadata.searchParams.set("fields", "file,sha256");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);
  try {
    const response = await fetch(metadata, {
      signal: controller.signal, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
    });
    if (!response.ok) return { failure: [429, 509].includes(response.status) ? "limit" : "api" };
    const file = await response.json();
    if (!file || typeof file.sha256 !== "string") return { failure: "metadata" };
    if (file.sha256 !== link.dataset.yandexSha256) {
      link.hidden = true;
      link.removeAttribute("href");
      return { failure: "checksum" };
    }
    return typeof file.file === "string" && /^https:\/\/downloader\.disk\.yandex\.(?:ru|net|com)\/disk\//i.test(file.file)
      ? { url: file.file } : { failure: "invalid_link" };
  } catch (error) {
    if (controller.signal.aborted) return { failure: "timeout" };
    return { failure: error instanceof SyntaxError ? "metadata" : "network" };
  } finally {
    clearTimeout(timeout);
  }
}

function enableDiskDownload(link) {
  const github = link.closest(".acts").querySelector(`a[data-download="${link.dataset.yandex}"]`);
  let pending;
  let expires = 0;
  const ready = () => Date.now() < expires;
  function prepare() {
    if (link.hidden || ready()) return;
    if (!pending) {
      pending = diskUrl(link).then(({ url, failure }) => {
        if (link.hidden) github.classList.remove("backup");
        if (url) {
          link.href = url;
          expires = Date.now() + 60000;
          setTimeout(() => { if (!ready()) link.href = "#downloads"; }, 60000);
        }
        return failure;
      }).finally(() => { pending = null; });
    }
    return pending;
  }

  link.href = "#downloads";
  link.hidden = false;
  github.classList.add("backup");
  link.addEventListener("pointerenter", prepare);
  link.addEventListener("focus", prepare);
  link.addEventListener("click", async event => {
    // A warm link uses the browser's native click, including on mobile.
    if (link.hasAttribute("aria-busy")) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const card = link.closest(".dl");
    card.querySelector(".disk-status")?.remove();
    if (ready()) return;
    event.preventDefault();
    link.setAttribute("aria-busy", "true");
    const status = document.createElement("div");
    status.className = "disk-status";
    status.setAttribute("role", "status");
    status.textContent = "Готовим загрузку…";
    card.append(status);
    const failure = await prepare();
    link.removeAttribute("aria-busy");
    // The user may have chosen GitHub or another installer during the lookup.
    if (!status.isConnected) return;
    const finish = reason => document.dispatchEvent(new CustomEvent("dpn:disk-result", {
      detail: { link, failure: reason },
    }));
    if (!ready()) {
      status.textContent = link.hidden
        ? "Эта копия недоступна. Скачайте файл с GitHub."
        : "Яндекс Диск не отвечает. Попробуйте ещё раз или скачайте файл с GitHub.";
      finish(failure || "invalid_link");
      return;
    }
    status.remove();
    // A cold or expired link completes the same click, without opening a new tab.
    const download = document.createElement("a");
    download.href = link.href;
    download.referrerPolicy = "no-referrer";
    try {
      download.click();
    } catch {
      status.textContent = "Не удалось начать загрузку. Скачайте файл с GitHub.";
      card.append(status);
      finish("launch");
      return;
    }
    finish("");
  });

  if (window.IntersectionObserver) {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        prepare();
      }
    }, { rootMargin: "160px" });
    observer.observe(link);
  }
}

if (window.fetch && window.AbortController) {
  for (const link of document.querySelectorAll("a[data-yandex-share][data-yandex-sha256]")) {
    enableDiskDownload(link);
  }
}

// Send the phone to the published address of this build, even in a local preview.
const desktop = matchMedia("(min-width: 821px)");
function loadDesktopQr() {
  if (!desktop.matches) return;
  desktop.removeEventListener("change", loadDesktopQr);
  const url = new URL(document.querySelector('meta[property="og:url"]').content);
  url.searchParams.set("lang", "ru");
  // A scan from the dashboard test visit must stay out of live traffic.
  if (search.get("dpn_test") === "1") url.searchParams.set("dpn_test", "1");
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
  } else if (item.dataset.platform) {
    if (!item.hasAttribute("data-yandex")) item.closest(".dl")?.querySelector(".disk-status")?.remove();
    // Preserve invitation attribution without cancelling the user's native click.
    if (fallbackCopy(code)) confirmCopy(item);
    else copyCode(item);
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
