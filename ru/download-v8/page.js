const menu = document.querySelector("details.lg");
const carousel = document.querySelector(".car");

function devicePlatform() {
  const agent = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(agent) || (/Mac/.test(agent) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/.test(agent)) return "android";
  if (/Mac/.test(agent)) return "mac";
  if (/Windows/.test(agent)) return "win";
  if (/Linux/.test(agent)) return "linux";
  return "";
}

const card = document.querySelector(`.dl[data-os="${devicePlatform()}"]`);
if (card) {
  card.classList.add("you");
  card.parentElement.prepend(card);
}

const apk = document.querySelector("a[data-yandex-share]");
if (apk?.dataset.yandexShare && window.fetch && window.AbortController) {
  const metadata = new URL("https://cloud-api.yandex.net/v1/disk/public/resources");
  metadata.searchParams.set("public_key", apk.dataset.yandexShare);
  metadata.searchParams.set("fields", "file,sha256");
  const label = apk.textContent;
  apk.addEventListener("click", async event => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (apk.getAttribute("aria-busy") === "true") return;
    apk.setAttribute("aria-busy", "true");
    apk.textContent = "Получаем ссылку…";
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
      apk.removeAttribute("aria-busy");
      apk.textContent = label;
    }
    const download = document.createElement("a");
    download.href = destination;
    // Yandex Disk rejects external referrers on its public file URLs.
    download.referrerPolicy = "no-referrer";
    document.body.append(download);
    download.click();
    download.remove();
  });
}

const search = new URLSearchParams(location.search);
const code = (search.get("registrationCode") || search.get("code") || search.get("referer") || "").trim().slice(0, 100);
if (code) {
  const archive = document.querySelector(".archive a");
  const guide = document.createElement("a");
  const url = new URL(archive.href);
  url.searchParams.set("registrationCode", code);
  url.hash = "download-code-guide";
  guide.href = url;
  guide.className = "more";
  guide.textContent = "Как применить код " + code;
  archive.before(guide, " · ");
}

const resetCopy = new WeakMap();
async function copyCode(button) {
  try {
    await navigator.clipboard.writeText(button.dataset.copy);
  } catch {
    const field = document.createElement("textarea");
    field.value = button.dataset.copy;
    field.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    document.body.append(field);
    field.select();
    const copied = document.execCommand("copy");
    field.remove();
    button.focus({ preventScroll: true });
    if (!copied) {
      const range = document.createRange();
      range.selectNodeContents(button.parentElement.querySelector("b"));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new CustomEvent("dpn:copy-failed"));
      return;
    }
  }
  document.dispatchEvent(new CustomEvent("dpn:copy-success"));
  button.dataset.originalLabel ||= button.textContent;
  button.textContent = document.documentElement.dataset.copied;
  clearTimeout(resetCopy.get(button));
  resetCopy.set(button, setTimeout(() => { button.textContent = button.dataset.originalLabel; }, 1600));
}

for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", () => copyCode(button));
}
for (const button of document.querySelectorAll("[data-car]")) {
  button.addEventListener("click", () => carousel.scrollBy({
    left: Number(button.dataset.car) * carousel.clientWidth * 0.9,
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
  }));
}
for (const link of document.querySelectorAll("a[data-lang]")) {
  const url = new URL(link.href);
  for (const key of ["registrationCode", "code", "referer"]) {
    if (search.has(key)) url.searchParams.set(key, search.get(key));
  }
  link.href = url;
}
document.addEventListener("click", event => {
  if (menu.open && !menu.contains(event.target)) menu.open = false;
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
}
window.addEventListener("hashchange", revealGuide);
revealGuide();

const viewer = document.querySelector(".image-viewer");
const fullImage = viewer.querySelector("img");
for (const link of document.querySelectorAll(".guide-image")) {
  link.addEventListener("click", event => {
    if (!viewer.showModal || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    fullImage.src = link.href;
    fullImage.alt = link.querySelector("img").alt;
    viewer.showModal();
    viewer.scrollTop = 0;
  });
}
viewer.addEventListener("click", event => {
  if (event.target === viewer || event.target === fullImage) viewer.close();
});
