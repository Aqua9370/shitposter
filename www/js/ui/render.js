// Canvas rendering for a single meme entry.
import { BG_MODES } from "../config.js";
import { state } from "../state.js";
import { getMemeText, isLongTextMode, layoutCaption, drawCaption } from "../engine/text.js";
import { drawBackground, cancelOnlinePhoto, startOnlinePhoto } from "../engine/background.js";

function renderMeme(canvas, seedString, options) {
  const opts = options && typeof options === "object" ? options : {};
  const bg = opts.bgMode && BG_MODES.has(opts.bgMode) ? opts.bgMode : state.backgroundMode;
  const captions = opts.captions || getMemeText(seedString);
  const exactCaptions = Boolean(opts.captions);
  const longText = typeof opts.longText === "boolean" ? opts.longText : isLongTextMode(state.mode);
  const showTop = exactCaptions ? String(captions.top == null ? "" : captions.top).trim() !== "" : state.textLines !== "bottom";
  const showBottom = exactCaptions ? String(captions.bottom == null ? "" : captions.bottom).trim() !== "" : state.textLines !== "top";
  const key = opts.key || renderKeyFor(seedString);
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) {
    return;
  }

  const seq = cancelOnlinePhoto(canvas);
  if (canvas.dataset.photoUrl) {
    delete canvas.dataset.photoUrl;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.filter = "none";

  drawBackground(ctx, seedString, bg);

  ctx.globalAlpha = 1;
  ctx.filter = "none";
  if (showTop) {
    drawCaption(ctx, layoutCaption(ctx, captions.top, { longText }), "top");
  }
  if (showBottom) {
    drawCaption(ctx, layoutCaption(ctx, captions.bottom, { longText }), "bottom");
  }

  if (bg === "online") {
    canvas.dataset.pendingKey = key;
    canvas.dataset.renderKey = key;
    startOnlinePhoto(canvas, seedString, key, captions, seq, { top: showTop, bottom: showBottom, longText }, {
      legacyWikimedia: Boolean(opts.legacyWikimedia),
      skipSeenDedup: Boolean(opts.skipSeenDedup)
    });
  } else if (canvas.dataset.pendingKey) {
    delete canvas.dataset.pendingKey;
  }
}

function renderKeyFor(seedString) {
  return seedString + "|" + state.backgroundMode + "|" + state.mode + "|" + state.textSource + "|" + state.textLines +
    "|" + String(state.wordsTop) + "|" + String(state.wordsBottom) + "|" + String(state.dictVersion) +
    "|" + (state.grammarWithNames ? "names" : "plain");
}

function clearIncomingOverride() {
  state.incomingOverride = null;
  state.cards.forEach((entry) => {
    if (entry && entry.override) {
      entry.override = null;
    }
  });
}

export { renderKeyFor, renderMeme, clearIncomingOverride };
