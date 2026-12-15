// Native/browser share and PNG saving helpers.
import {
  normalizeBgMode,
  normalizeTextMode,
  normalizeTextPos,
  deriveTextPos
} from "../config.js";
import { state } from "../state.js";
import { dom, showToast, copyText } from "../dom.js";
import { normalizeUid, getDeviceId, uidValidationMessage } from "../core/identity.js";
import { backendAdapter } from "../core/backend.js";
import { canonicalSeed, xmur3 } from "../engine/prng.js";
import { getMemeText, normalizeCaption } from "../engine/text.js";
import { shareUrl } from "../core/hash.js";
import { getContact, resolveDisplayName, renderDirectTargets } from "./contacts.js";
import { uiActions } from "../ui/actions.js";

const {
  imageOverlay,
  overlayImage,
  shareSeedCode,
  shareDialog,
  directShareContact,
  directShareUid,
  directShareSend,
  directShareError
} = dom;

async function sendDirectShare() {
  if (state.directShareBusy) {
    return;
  }
  const toUid = normalizeUid(directShareUid.value || directShareContact.value);
  directShareError.hidden = true;
  const uidError = uidValidationMessage(toUid);
  if (uidError) {
    const message = getContact(toUid) ? "Неверный формат UID, обновите контакт" : uidError;
    directShareError.textContent = message;
    directShareError.hidden = false;
    showToast(message);
    directShareUid.focus();
    return;
  }
  if (toUid === getDeviceId()) {
    directShareError.textContent = "Нельзя отправить мем самому себе";
    directShareError.hidden = false;
    showToast("Нельзя отправить мем самому себе");
    return;
  }
  directShareUid.value = toUid;
  if (!state.shareContext) {
    directShareError.textContent = "Нет выбранного мема";
    directShareError.hidden = false;
    return;
  }
  const seed = canonicalSeed(state.shareContext.seed);
  if (seed === null) {
    directShareError.textContent = "Некорректный seed";
    directShareError.hidden = false;
    return;
  }

  state.directShareBusy = true;
  directShareSend.disabled = true;
  try {
    await backendAdapter.postDirectShare({
      from_uid: getDeviceId(),
      to_uid: toUid,
      seed,
      bg_mode: state.shareContext.bg,
      text_mode: state.shareContext.textMode,
      text_pos: state.shareContext.textPos,
      top_text: state.shareContext.topText,
      bottom_text: state.shareContext.bottomText,
      meme_id: state.shareContext.memeId || null
    });
    showToast("Отправлено: " + resolveDisplayName(toUid));
    directShareUid.value = "";
    directShareContact.value = "";
    uiActions.refreshInboxBadge();
  } catch (error) {
    const message = error && error.message === "Нет связи с сервером, попробуйте позже"
      ? error.message
      : "Не удалось отправить. Проверьте UID и сеть.";
    directShareError.textContent = message;
    directShareError.hidden = false;
  } finally {
    state.directShareBusy = false;
    directShareSend.disabled = false;
  }
}

/* ============ SHARE / SAVE ============ */

async function shareLink(url, seedCode, seedValue) {
  const seedKey = seedValue || state.currentSeed;
  const code = seedCode || await backendAdapter.encodeShareSeed({
    seed: seedKey,
    bg: state.backgroundMode,
    text: state.mode
  });
  const native = isNativePlatform();
  const memeId = state.shareContext && state.shareContext.memeId ? String(state.shareContext.memeId) : "";
  const shareText = memeId ? "#m=" + memeId : code;
  const data = {
    title: "Вавилон мемов",
    text: native ? shareText : "Сид мема: " + code
  };
  if (!native) {
    data.url = url;
  }

  if (native) {
    const share = nativePlugin("Share");
    if (share) {
      try {
        await share.share({
          title: "Вавилонский мем",
          text: shareText
        });
        backendAdapter.recordAction("share", seedKey);
        showToast("Мем отправлен");
        return true;
      } catch (error) {
        const message = String(error && error.message ? error.message : error || "").toLowerCase();
        if (message.indexOf("cancel") >= 0 || message.indexOf("отмен") >= 0) {
          showToast("Шаринг отменён");
          return false;
        }
      }
    }
  }

  if (typeof navigator.share === "function") {
    try {
      await navigator.share(data);
      backendAdapter.recordAction("share", seedKey);
      showToast("Мем отправлен");
      return true;
    } catch (error) {
      if (error && error.name === "AbortError") {
        showToast("Шаринг отменён");
        return false;
      }
    }
  }

  const copied = await copyText(code);
  if (copied) {
    backendAdapter.recordAction("share", seedKey);
  }
  showToast(copied ? "Сид-код скопирован" : "Не удалось скопировать сид-код");
  return copied;
}

async function openShareDialog(context) {
  const ctx = context && typeof context === "object" ? context : null;
  const seed = canonicalSeed(ctx && ctx.seed ? ctx.seed : state.currentSeed);
  if (!seed) {
    showToast("Нет активного мема");
    return;
  }
  const bg = normalizeBgMode(ctx && ctx.bg ? ctx.bg : state.backgroundMode);
  const textMode = normalizeTextMode(ctx && ctx.textMode ? ctx.textMode : state.mode);
  const hasExplicitCaptions = Boolean(ctx && (ctx.top != null || ctx.bottom != null));
  const pos = normalizeTextPos(
    ctx && ctx.textPos ? ctx.textPos : (hasExplicitCaptions ? deriveTextPos(ctx.top, ctx.bottom) : state.textLines),
    hasExplicitCaptions ? ctx.top : "",
    hasExplicitCaptions ? ctx.bottom : ""
  );
  const source = hasExplicitCaptions
    ? { top: String(ctx.top == null ? "" : ctx.top), bottom: String(ctx.bottom == null ? "" : ctx.bottom) }
    : getMemeText(seed);
  const topText = pos === "bottom" ? "" : normalizeCaption(source.top);
  const bottomText = pos === "top" ? "" : normalizeCaption(source.bottom);
  const code = ctx && ctx.code
    ? ctx.code
    : await backendAdapter.encodeShareSeed({ seed, bg, text: textMode });

  shareSeedCode.value = code;
  state.shareContext = {
    url: ctx && ctx.url ? ctx.url : shareUrl(),
    seed,
    code,
    memeId: ctx && ctx.memeId ? ctx.memeId : null,
    bg,
    textMode,
    textPos: pos,
    topText,
    bottomText
  };
  renderDirectTargets(ctx && ctx.directUid ? ctx.directUid : "");
  uiActions.closeFilters();
  uiActions.openDialog(shareDialog);
  window.setTimeout(() => {
    try {
      if (ctx && ctx.directUid) {
        directShareUid.focus();
      } else {
        shareSeedCode.focus();
        shareSeedCode.select();
      }
    } catch (error) {
    }
  }, 40);
}

async function copyShareSeedCode() {
  const seed = state.shareContext && state.shareContext.seed ? state.shareContext.seed : state.currentSeed;
  const code = shareSeedCode.value || await backendAdapter.encodeShareSeed({
    seed,
    bg: state.backgroundMode,
    text: state.mode
  });
  const copied = await copyText(code);
  if (copied) {
    backendAdapter.recordAction("share", seed);
  }
  showToast(copied ? "Сид-код скопирован" : "Не удалось скопировать сид-код");
}

async function copyShareUrl() {
  const url = state.shareContext && state.shareContext.url ? state.shareContext.url : shareUrl();
  const seed = state.shareContext && state.shareContext.seed ? state.shareContext.seed : state.currentSeed;
  const copied = await copyText(url);
  if (copied) {
    backendAdapter.recordAction("share", seed);
  }
  showToast(copied ? "Ссылка скопирована" : "Не удалось скопировать ссылку");
}

function isNativePlatform() {
  const cap = window.Capacitor;
  return Boolean(cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform());
}

function nativePlugin(name) {
  const cap = window.Capacitor;
  const plugins = cap && cap.Plugins;
  return plugins && plugins[name] ? plugins[name] : null;
}

async function setupStatusBar() {
  if (!isNativePlatform()) {
    return;
  }
  const statusBar = nativePlugin("StatusBar");
  if (!statusBar) {
    return;
  }
  try {
    await statusBar.setOverlaysWebView({ overlay: false });
  } catch (error) {
  }
  try {
    await statusBar.setBackgroundColor({ color: "#121212" });
  } catch (error) {
  }
  try {
    await statusBar.setStyle({ style: "DARK" });
  } catch (error) {
  }
}

function showImageOverlay(url) {
  overlayImage.src = url;
  imageOverlay.hidden = false;
}

async function saveImageNative(canvas, filename) {
  const filesystem = nativePlugin("Filesystem");
  let base64 = "";
  try {
    const dataUrl = canvas.toDataURL("image/png");
    base64 = dataUrl.indexOf(",") >= 0 ? dataUrl.slice(dataUrl.indexOf(",") + 1) : "";
  } catch (error) {
    showToast("Не удалось сохранить PNG");
    return;
  }
  if (!base64) {
    showToast("Не удалось сохранить PNG");
    return;
  }

  try {
    await filesystem.writeFile({
      path: "BabelMemes/" + filename,
      data: base64,
      directory: "DOCUMENTS",
      recursive: true
    });
    showToast("Сохранено в Документы/BabelMemes");
    return;
  } catch (error) {
  }

  try {
    const result = await filesystem.writeFile({
      path: filename,
      data: base64,
      directory: "CACHE",
      recursive: true
    });
    const share = nativePlugin("Share");
    if (share && result && result.uri) {
      try {
        await share.share({ title: filename, files: [result.uri] });
      } catch (error) {
      }
    }
    showToast("Сохранено в кэш — выберите «Сохранить в галерею»");
  } catch (error) {
    showToast("Не удалось сохранить PNG");
  }
}

function sanitizeFileName(filename) {
  let name = String(filename == null ? "" : filename).replace(/\\/g, "/");
  const slash = name.lastIndexOf("/");
  if (slash !== -1) {
    name = name.slice(slash + 1);
  }
  name = name
    .replace(/\.\./g, "")
    .replace(/[^A-Za-z0-9._-]/g, "")
    .replace(/^\.+/, "");
  if (!name || name === ".") {
    name = "babylon-meme.png";
  }
  if (!/\.png$/i.test(name)) {
    name += ".png";
  }
  return name;
}

function memeFileId(id) {
  const value = String(id == null ? "" : id).trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : "";
}

function saveImage(canvas, filename) {
  if (!canvas) {
    showToast("Нет изображения для сохранения");
    return;
  }

  const safeFileName = sanitizeFileName(filename);

  if (isNativePlatform() && nativePlugin("Filesystem")) {
    saveImageNative(canvas, safeFileName);
    return;
  }

  function fallbackOverlay() {
    try {
      showImageOverlay(canvas.toDataURL("image/png"));
      showToast("Долгое нажатие на картинку → «Сохранить изображение»", 4000);
    } catch (error) {
      showToast("Не удалось сохранить PNG");
    }
  }

  try {
    if (typeof canvas.toBlob !== "function") {
      fallbackOverlay();
      return;
    }

    canvas.toBlob((blob) => {
      if (!blob) {
        fallbackOverlay();
        return;
      }

      let objectUrl = null;
      try {
        objectUrl = URL.createObjectURL(blob);
      } catch (error) {
        fallbackOverlay();
        return;
      }

      const anchor = document.createElement("a");
      const supportsDownload = "download" in anchor;
      anchor.href = objectUrl;
      anchor.download = safeFileName;
      anchor.rel = "noopener";
      document.body.appendChild(anchor);

      try {
        anchor.click();
      } catch (error) {
      }
      anchor.remove();

      if (supportsDownload) {
        window.setTimeout(() => {
          try {
            URL.revokeObjectURL(objectUrl);
          } catch (error) {
          }
        }, 4000);
        showToast("PNG сохранён");
      } else {
        showImageOverlay(objectUrl);
        showToast("Долгое нажатие на картинку → «Сохранить изображение»", 4000);
      }
    }, "image/png");
  } catch (error) {
    fallbackOverlay();
  }
}

function cardVariantHash(entry) {
  const override = entry && entry.override ? entry.override : null;
  const source = override
    ? {
        top: String(override.top == null ? "" : override.top),
        bottom: String(override.bottom == null ? "" : override.bottom)
      }
    : getMemeText(entry.seed);
  const bg = override ? normalizeBgMode(override.bg) : state.backgroundMode;
  const textPos = override ? deriveTextPos(source.top, source.bottom) : state.textLines;
  const top = textPos === "bottom" ? "" : normalizeCaption(source.top);
  const bottom = textPos === "top" ? "" : normalizeCaption(source.bottom);
  const stateEl = override
    ? ["override", String(entry.seed), top, bottom, textPos, bg, state.wordsTop, state.wordsBottom, state.grammarWithNames].join("\u0001")
    : [
        "card",
        String(entry.seed),
        top,
        bottom,
        textPos,
        bg,
        state.mode,
        state.textSource,
        String(state.dictVersion),
        state.wordsTop,
        state.wordsBottom,
        state.grammarWithNames
      ].join("\u0001");
  const next = xmur3("meme-file|" + stateEl);
  const first = (next() >>> 0).toString(36).padStart(7, "0");
  const second = (next() >>> 0).toString(36).padStart(7, "0");
  return (first + second).slice(0, 8);
}

function memeDownloadName(entry) {
  const safeSeed = entry.seed.length > 26
    ? entry.seed.slice(0, 13) + "-" + entry.seed.slice(-9)
    : entry.seed;
  return "babylon-meme-" +
    (memeFileId(safeSeed) || "meme") +
    "-" +
    cardVariantHash(entry) +
    ".png";
}

export {
  isNativePlatform,
  nativePlugin,
  setupStatusBar,
  showImageOverlay,
  saveImageNative,
  sanitizeFileName,
  memeFileId,
  saveImage,
  cardVariantHash,
  memeDownloadName,
  shareLink,
  openShareDialog,
  copyShareSeedCode,
  copyShareUrl,
  sendDirectShare
};
