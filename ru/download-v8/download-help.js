// Always offer the site's existing support chats, even without analytics.
// Only the collector can attach a report to a real installer attempt.
(() => {
  "use strict";
  const open = document.getElementById("download-help");
  const panel = document.getElementById("download-report");
  const title = document.getElementById("report-title");
  const detail = document.getElementById("report-detail");
  const send = document.getElementById("report-send");
  const close = document.getElementById("report-close");
  const question = title.textContent;
  const chat = detail.textContent;
  const submit = send.textContent;
  const names = { windows: "Windows", mac_arm: "Mac (Apple Silicon)", mac_intel: "Mac (Intel)", android: "Android APK", linux: "Linux" };
  let current;
  let opener;

  function show(trigger) {
    opener = trigger;
    const source = current?.link;
    panel.classList.toggle("on-left", !!source && source.getBoundingClientRect().left > window.innerWidth / 2);
    panel.hidden = false;
    open.setAttribute("aria-expanded", "true");
  }

  function dismiss() {
    const restoreFocus = panel.contains(document.activeElement);
    panel.hidden = true;
    open.setAttribute("aria-expanded", "false");
    if (restoreFocus) opener.focus({ preventScroll: true });
  }

  open.setAttribute("aria-controls", panel.id);
  open.setAttribute("aria-expanded", "false");
  open.addEventListener("click", event => {
    event.preventDefault();
    show(open);
    panel.focus({ preventScroll: true });
  });
  close.addEventListener("click", dismiss);
  document.addEventListener("keydown", event => {
    if (!panel.hidden && event.key === "Escape") dismiss();
  });

  // Keep the selected card's other choices visible above the mobile panel.
  // A cold Disk lookup can change the panel's height after the first paint.
  function revealChoices(link) {
    const choices = link.closest(".acts");
    if (!choices || window.innerWidth > 820) return;
    requestAnimationFrame(() => {
      if (current.link !== link || panel.hidden || opener !== link) return;
      const rect = choices.getBoundingClientRect();
      const overlap = rect.bottom + 10 - panel.getBoundingClientRect().top;
      const room = rect.top - parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
      if (overlap > 0 && room > 0) window.scrollBy({ top: Math.min(overlap, room), behavior: "instant" });
    });
  }

  document.addEventListener("click", event => {
    const link = event.target.closest?.("a");
    if (!link?.dataset.platform) {
      if (link?.getAttribute("href") === "#downloads" && !panel.hidden) dismiss();
      return;
    }
    current = { link };
    title.textContent = question;
    detail.textContent = link.hasAttribute("aria-busy") ? "Готовим ссылку Яндекс Диска…" : chat;
    send.hidden = true;
    show(link);
    revealChoices(link);
  });

  document.addEventListener("dpn:disk-result", ({ detail: result }) => {
    if (current?.link !== result.link) return;
    detail.textContent = result.failure ? "Яндекс Диск недоступен. Попробуйте скачать с GitHub." : chat;
    revealChoices(result.link);
  });

  document.addEventListener("dpn:report-ready", ({ detail: { link, report } }) => {
    if (current?.link !== link) return;
    current.report = report;
    const platform = names[link.dataset.yandex || link.dataset.download];
    detail.textContent = platform + " · " + (link.dataset.yandex ? "Яндекс Диск" : "GitHub");
    send.textContent = submit;
    send.disabled = false;
    send.hidden = false;
  });

  send.addEventListener("click", async () => {
    const attempt = current;
    if (!attempt?.report || send.disabled || send.hidden) return;
    send.disabled = true;
    send.textContent = "Отправляем…";
    const accepted = await attempt.report();
    if (current !== attempt) return;
    if (accepted) {
      title.textContent = "Спасибо! Команда DPN получила отчёт.";
      send.hidden = true;
      attempt.report = null;
    } else {
      title.textContent = "Отправка не подтверждена";
      send.textContent = "Отправить ещё раз";
      send.disabled = false;
    }
  });
})();
