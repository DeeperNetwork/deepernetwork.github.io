// Offer help only after an attempt. Chat stays available without analytics.
// Only the collector can attach a report to a real installer attempt.
(() => {
  "use strict";
  const panel = document.getElementById("download-report");
  const title = document.getElementById("report-title");
  const detail = document.getElementById("report-detail");
  const note = document.getElementById("report-note");
  const comment = document.getElementById("report-comment");
  const count = document.getElementById("report-count");
  const send = document.getElementById("report-send");
  const close = document.getElementById("report-close");
  const question = title.textContent;
  const chat = detail.textContent;
  const submit = send.textContent;
  const names = { windows: "Windows", mac_arm: "Mac (Apple Silicon)", mac_intel: "Mac (Intel)", android: "Android APK", linux: "Linux" };
  let current;

  function updateCount() {
    count.textContent = comment.value.length + "/" + comment.maxLength;
  }
  comment.addEventListener("input", updateCount);

  // A draft belongs only to this download. Never carry it over to another link.
  function clearReport() {
    note.hidden = send.hidden = true;
    comment.value = "";
    comment.readOnly = false;
    updateCount();
  }

  function dismiss() {
    const trigger = current?.link;
    const restoreFocus = panel.contains(document.activeElement);
    panel.hidden = true;
    clearReport();
    current = null;
    if (restoreFocus) trigger?.focus({ preventScroll: true });
  }

  close.addEventListener("click", dismiss);
  document.addEventListener("keydown", event => {
    if (!panel.hidden && event.key === "Escape") dismiss();
  });

  // Keep the selected card's other choices visible above the mobile panel.
  function show(link, failure) {
    title.textContent = question;
    detail.textContent = failure ? "Яндекс Диск недоступен. Попробуйте скачать с GitHub." : chat;
    panel.classList.toggle("on-left", link.getBoundingClientRect().left > window.innerWidth / 2);
    panel.hidden = false;
    const choices = link.closest(".acts");
    if (!choices || window.innerWidth > 820) return;
    requestAnimationFrame(() => {
      if (current?.link !== link || panel.hidden) return;
      const rect = choices.getBoundingClientRect();
      const overlap = rect.bottom + 10 - panel.getBoundingClientRect().top;
      const room = rect.top - parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
      if (overlap > 0 && room > 0) window.scrollBy({ top: Math.min(overlap, room), behavior: "instant" });
    });
  }

  document.addEventListener("click", event => {
    const link = event.target.closest?.("a");
    if (!link?.dataset.platform) {
      if (link?.getAttribute("href") === "#downloads" && current) dismiss();
      return;
    }
    // A pending lookup already has an inline progress indicator on its card.
    const pending = link.hasAttribute("aria-busy");
    current = { link, pending };
    clearReport();
    if (pending) panel.hidden = true;
    else show(link);
  });

  document.addEventListener("dpn:disk-result", ({ detail: result }) => {
    if (current?.link !== result.link || !current.pending) return;
    current.pending = false;
    show(result.link, result.failure);
  });

  document.addEventListener("dpn:report-ready", ({ detail: { link, report, failure } }) => {
    if (current?.link !== link) return;
    current.report = report;
    if (failure) {
      title.textContent = failure === "offline" ? "Нет подключения к интернету" : "Не удалось начать загрузку";
    }
    const platform = names[link.dataset.yandex || link.dataset.download];
    detail.textContent = platform + " · " + (link.dataset.yandex ? "Яндекс Диск" : "GitHub");
    send.textContent = submit;
    send.disabled = false;
    note.hidden = send.hidden = false;
  });

  send.addEventListener("click", async () => {
    const attempt = current;
    if (!attempt?.report || send.disabled || send.hidden) return;
    comment.readOnly = send.disabled = true;
    send.textContent = "Отправляем…";
    const accepted = await attempt.report(comment.value.trim());
    if (current !== attempt) return;
    if (accepted) {
      title.textContent = "Спасибо! Команда DPN получила отчёт.";
      clearReport();
      attempt.report = null;
    } else {
      title.textContent = "Отправка не подтверждена";
      send.textContent = "Отправить ещё раз";
      comment.readOnly = send.disabled = false;
    }
  });
})();
