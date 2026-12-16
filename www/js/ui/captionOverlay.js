// Compact caption overlay shared by publish and OP caption editing.
import { dom } from "../dom.js";
import { pushHistoryLayer, popHistoryLayer } from "./historyNav.js";

const CAPTION_MAX = 140;

let captionMode = "publish";
let captionContext = null;
let captionSubmitHandler = null;
let captionBusy = false;
let captionHistoryPushed = false;

function isNativePlatform() {
  const cap = window.Capacitor;
  return Boolean(cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform());
}

function normalizeCaptionValue(value) {
  return String(value == null ? "" : value).trim().slice(0, CAPTION_MAX);
}

function updateCaptionCounter() {
  const length = String(dom.captionInput.value || "").length;
  dom.captionCount.textContent = length + "/" + CAPTION_MAX;
}

function setCaptionBusy(value) {
  captionBusy = Boolean(value);
  dom.captionSubmit.disabled = captionBusy;
  dom.captionCancel.disabled = captionBusy;
  dom.captionClose.disabled = captionBusy;
}

function isCaptionOverlayOpen() {
  return Boolean(dom.captionOverlay && !dom.captionOverlay.hidden);
}

function openCaptionOverlay(options) {
  const opts = options && typeof options === "object" ? options : {};
  captionMode = opts.mode === "edit" ? "edit" : "publish";
  captionContext = opts.context && typeof opts.context === "object" ? opts.context : null;
  captionSubmitHandler = typeof opts.onSubmit === "function" ? opts.onSubmit : null;

  const initial = String(opts.caption == null ? "" : opts.caption).slice(0, CAPTION_MAX);
  dom.captionTitle.textContent = captionMode === "edit" ? "Изменить подпись" : "Опубликовать в Находки";
  dom.captionSubmit.textContent = captionMode === "edit" ? "Сохранить" : "Опубликовать";
  dom.captionInput.value = initial;
  dom.captionError.hidden = true;
  dom.captionError.textContent = "";
  updateCaptionCounter();
  setCaptionBusy(false);

  dom.captionOverlay.hidden = false;
  if (!isNativePlatform() && !captionHistoryPushed) {
    captionHistoryPushed = pushHistoryLayer("caption");
  }

  if (captionMode === "edit") {
    window.setTimeout(() => {
      try {
        dom.captionInput.focus();
        dom.captionInput.setSelectionRange(initial.length, initial.length);
      } catch (error) {
      }
    }, 40);
  }
  return true;
}

function closeCaptionOverlay(options) {
  const fromHistory = Boolean(options && options.fromHistory);
  if (dom.captionOverlay) {
    dom.captionOverlay.hidden = true;
  }
  captionContext = null;
  captionSubmitHandler = null;
  setCaptionBusy(false);
  if (captionHistoryPushed) {
    captionHistoryPushed = false;
    if (!fromHistory) {
      popHistoryLayer();
    }
  }
}

async function submitCaptionOverlay(event) {
  if (event) {
    event.preventDefault();
  }
  if (captionBusy || !captionSubmitHandler) {
    return;
  }
  const handler = captionSubmitHandler;
  const context = captionContext;
  const cleanCaption = normalizeCaptionValue(dom.captionInput.value);

  dom.captionError.hidden = true;
  dom.captionError.textContent = "";
  setCaptionBusy(true);
  try {
    const result = await handler(cleanCaption, context);
    if (result !== false) {
      closeCaptionOverlay();
    }
  } catch (error) {
    dom.captionError.textContent = "Не удалось сохранить подпись. Попробуйте ещё раз.";
    dom.captionError.hidden = false;
  } finally {
    if (captionBusy) {
      setCaptionBusy(false);
    }
  }
}

function initCaptionOverlay() {
  if (!dom.captionOverlay || dom.captionOverlay.dataset.bound === "1") {
    return;
  }
  dom.captionOverlay.dataset.bound = "1";
  dom.captionOverlay.addEventListener("click", (event) => {
    if (event.target === dom.captionOverlay) {
      closeCaptionOverlay();
    }
  });
  dom.captionClose.addEventListener("click", () => closeCaptionOverlay());
  dom.captionCancel.addEventListener("click", () => closeCaptionOverlay());
  dom.captionForm.addEventListener("submit", submitCaptionOverlay);
  dom.captionInput.addEventListener("input", () => {
    updateCaptionCounter();
    dom.captionError.hidden = true;
  });
  updateCaptionCounter();
}

initCaptionOverlay();

export {
  openCaptionOverlay,
  closeCaptionOverlay,
  isCaptionOverlayOpen,
  normalizeCaptionValue
};
