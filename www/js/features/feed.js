// Generator feed: card window, render queue and user actions.
import {
  WIDTH,
  HEIGHT,
  STORAGE_TEXT_MODE,
  STORAGE_TEXT_SOURCE,
  STORAGE_TEXT_LINES,
  STORAGE_BG_MODE,
  STORAGE_WORDS_TOP,
  STORAGE_WORDS_BOTTOM,
  STORAGE_GRAMMAR_NAMES,
  BG_MODES,
  LEGACY_BG_MODES,
  TEXT_MODES,
  TEXT_SOURCES,
  TEXT_LINES,
  TEXT_LABELS,
  RAIL_ICONS,
  setRailIcon
} from "../config.js";
import { state } from "../state.js";
import { dom, topSentinel, bottomSentinel, showToast } from "../dom.js";
import { safeStorage, saveLikes, saveLikeMeta, saveLastSeed, saveLastSeedSoon } from "../core/storage.js";
import { backendAdapter } from "../core/backend.js";
import { canonicalSeed, makeRandomSeed, randomFeedSeed, shortSeed } from "../engine/prng.js";
import { normalizeWordCount, getMemeText, isLongTextMode } from "../engine/text.js";
import { cancelOnlinePhoto } from "../engine/background.js";
import { activateBundledDictionary, activateCustomDictionary, ensureSourceData } from "../engine/dictionary.js";
import { renderKeyFor, renderMeme, clearIncomingOverride } from "../ui/render.js";
import { updateHash } from "../core/hash.js";
import { saveImage, memeDownloadName, openShareDialog } from "./nativeShare.js";
import { uiActions } from "../ui/actions.js";

const {
  app,
  feed,
  seedLabel,
  seedPill,
  likeButton,
  likeCount,
  modeButtons,
  textSourceSelect,
  linesButtons,
  wordsTopSelect,
  wordsBottomSelect,
  wordsToggle,
  grammarNamesToggle,
  grammarNamesCheckbox,
  backgroundModeSelect,
  likedFilterButton,
  likedFilterIcon,
  emptyState
} = dom;

function makeCard(seedString) {
  const el = document.createElement("section");
  el.className = "card";
  el.dataset.seed = seedString;
  el.setAttribute("aria-label", "Мем с seed " + seedString);

  const shell = document.createElement("div");
  shell.className = "canvas-shell";

  const canvas = document.createElement("canvas");
  canvas.className = "meme-canvas pending";
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Сгенерированный мем, seed " + seedString);

  shell.appendChild(canvas);
  el.appendChild(shell);

  const entry = {
    seed: seedString,
    el,
    canvas,
    viewToken: "card:" + (state.viewTokenCounter += 1),
    override: state.incomingOverride && state.incomingOverride.seed === seedString ? state.incomingOverride : null
  };
  enqueueRender(entry);
  return entry;
}

function captureLikeSnapshot(seed) {
  const snapshot = {
    bgMode: state.backgroundMode,
    mode: state.mode,
    textSource: state.textSource,
    textLines: state.textLines,
    wordsTop: state.wordsTop,
    wordsBottom: state.wordsBottom,
    grammarWithNames: state.grammarWithNames
  };
  if (state.textSource === "custom") {
    const captions = getMemeText(seed);
    snapshot.captions = {
      top: String(captions.top == null ? "" : captions.top),
      bottom: String(captions.bottom == null ? "" : captions.bottom)
    };
    snapshot.longText = isLongTextMode(state.mode);
  }
  return snapshot;
}

function normalizeLikedSnapshot(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  return {
    bgMode: BG_MODES.has(raw.bgMode) ? raw.bgMode : state.backgroundMode,
    mode: TEXT_MODES.has(raw.mode) ? raw.mode : state.mode,
    textSource: TEXT_SOURCES.has(raw.textSource) ? raw.textSource : state.textSource,
    textLines: TEXT_LINES.has(raw.textLines) ? raw.textLines : state.textLines,
    wordsTop: normalizeWordCount(raw.wordsTop),
    wordsBottom: normalizeWordCount(raw.wordsBottom),
    grammarWithNames: Boolean(raw.grammarWithNames),
    longText: typeof raw.longText === "boolean" ? raw.longText : null,
    captions: raw.captions && typeof raw.captions === "object"
      ? {
        top: String(raw.captions.top == null ? "" : raw.captions.top),
        bottom: String(raw.captions.bottom == null ? "" : raw.captions.bottom)
      }
      : null
  };
}

function withSnapshotTextState(meta, callback) {
  const previous = {
    mode: state.mode,
    wordsTop: state.wordsTop,
    wordsBottom: state.wordsBottom,
    grammarWithNames: state.grammarWithNames
  };
  state.mode = meta.mode;
  state.wordsTop = meta.wordsTop;
  state.wordsBottom = meta.wordsBottom;
  state.grammarWithNames = meta.grammarWithNames;
  try {
    return callback();
  } finally {
    state.mode = previous.mode;
    state.wordsTop = previous.wordsTop;
    state.wordsBottom = previous.wordsBottom;
    state.grammarWithNames = previous.grammarWithNames;
  }
}

function snapshotCaptions(seed, meta) {
  let captions;
  if (meta.textSource === "custom" && meta.captions) {
    captions = meta.captions;
  } else {
    captions = withSnapshotTextState(meta, () => getMemeText(seed));
  }
  let top = String(captions && captions.top != null ? captions.top : "");
  let bottom = String(captions && captions.bottom != null ? captions.bottom : "");
  if (meta.textLines === "top") {
    bottom = "";
  } else if (meta.textLines === "bottom") {
    top = "";
  }
  return { top, bottom };
}

function likedRenderInfo(entry) {
  if (!entry || !state.onlyLiked) {
    return null;
  }
  const meta = normalizeLikedSnapshot(state.likedMeta.get(entry.seed));
  if (!meta) {
    return null;
  }
  return Object.assign({}, meta, {
    captions: snapshotCaptions(entry.seed, meta),
    longText: meta.longText == null ? isLongTextMode(meta.mode) : meta.longText
  });
}

function entryRenderInfo(entry) {
  return likedRenderInfo(entry);
}

function likedRenderKey(seed, info) {
  return [
    "liked",
    String(seed),
    info.bgMode,
    info.mode,
    info.textSource,
    info.textLines,
    String(info.wordsTop),
    String(info.wordsBottom),
    info.grammarWithNames ? "names" : "plain",
    info.longText ? "long" : "short",
    info.textSource === "custom" ? info.captions.top + "\u0001" + info.captions.bottom : ""
  ].join("|");
}

function paintEntry(entry) {
  if (!entry || !entry.canvas) {
    return false;
  }
  const override = entry.override || null;
  if (override) {
    const key = renderKeyFor(entry.seed) + "|ov:" + override.id;
    if (entry.canvas.dataset.renderKey === key) {
      entry.canvas.classList.remove("pending");
      return false;
    }
    renderMeme(entry.canvas, entry.seed, {
      bgMode: override.bg,
      captions: { top: override.top, bottom: override.bottom },
      key
    });
    entry.canvas.dataset.renderKey = key;
    entry.canvas.classList.remove("pending");
    return true;
  }

  const likedInfo = likedRenderInfo(entry);
  if (likedInfo) {
    const key = likedRenderKey(entry.seed, likedInfo);
    if (entry.canvas.dataset.renderKey === key) {
      entry.canvas.classList.remove("pending");
      return false;
    }
    renderMeme(entry.canvas, entry.seed, {
      bgMode: likedInfo.bgMode,
      captions: likedInfo.captions,
      longText: likedInfo.longText,
      key
    });
    entry.canvas.dataset.renderKey = key;
    entry.canvas.classList.remove("pending");
    return true;
  }

  const key = renderKeyFor(entry.seed);
  if (entry.canvas.dataset.renderKey === key) {
    entry.canvas.classList.remove("pending");
    return false;
  }
  renderMeme(entry.canvas, entry.seed);
  entry.canvas.dataset.renderKey = key;
  entry.canvas.classList.remove("pending");
  return true;
}

function enqueueRender(entry) {
  if (!entry) {
    return;
  }
  if (!state.renderQueue.includes(entry)) {
    state.renderQueue.push(entry);
  }
  if (!state.renderFrame) {
    state.renderFrame = window.requestAnimationFrame(processRenderQueue);
  }
}

function processRenderQueue() {
  state.renderFrame = 0;
  const entry = state.renderQueue.shift();

  if (entry && entry.el.isConnected) {
    try {
      paintEntry(entry);
    } catch (error) {
      entry.canvas.classList.remove("pending");
    }
  }

  if (state.renderQueue.length > 0) {
    state.renderFrame = window.requestAnimationFrame(processRenderQueue);
  }
}

function redrawAllCards() {
  if (state.cards.length === 0) {
    return;
  }
  state.renderQueue = [];
  if (state.renderFrame) {
    window.cancelAnimationFrame(state.renderFrame);
    state.renderFrame = 0;
  }

  const ordered = [];
  if (state.cards[state.activeIndex]) {
    ordered.push(state.cards[state.activeIndex]);
  }
  state.cards.forEach((entry) => {
    if (entry !== state.cards[state.activeIndex]) {
      ordered.push(entry);
    }
  });

  ordered.forEach((entry) => {
    cancelOnlinePhoto(entry.canvas);
    delete entry.canvas.dataset.pendingKey;
    entry.canvas.dataset.renderKey = "";
    enqueueRender(entry);
  });
}

function cancelCanvasLoads(root) {
  if (!root || typeof root.querySelectorAll !== "function") {
    return;
  }
  root.querySelectorAll("canvas").forEach((canvas) => {
    cancelOnlinePhoto(canvas);
    delete canvas.dataset.pendingKey;
  });
}

function feedHeight() {
  return feed.clientHeight || 1;
}

function feedIsInactive() {
  return state.activeTab !== "generator" || feed.hidden || feed.clientHeight < 10;
}

function syncDom() {
  const fragment = document.createDocumentFragment();
  fragment.appendChild(topSentinel);
  state.cards.forEach((entry) => fragment.appendChild(entry.el));
  fragment.appendChild(bottomSentinel);
  feed.replaceChildren(fragment);
}

function getLikedOrder() {
  return Array.from(state.likedSeeds)
    .filter((seed) => /^\d+$/.test(seed))
    .sort((a, b) => {
      if (a.length !== b.length) {
        return a.length - b.length;
      }
      return a < b ? -1 : a > b ? 1 : 0;
    });
}

function chooseLikedStart(seed) {
  if (state.likedOrder.length === 0) {
    return null;
  }
  if (state.likedSeeds.has(seed)) {
    return seed;
  }
  const target = BigInt(seed);
  for (let i = 0; i < state.likedOrder.length; i += 1) {
    if (BigInt(state.likedOrder[i]) >= target) {
      return state.likedOrder[i];
    }
  }
  return state.likedOrder[state.likedOrder.length - 1];
}

function prevSeedFor(seedString) {
  if (state.onlyLiked) {
    const index = state.likedOrder.indexOf(seedString);
    return index > 0 ? state.likedOrder[index - 1] : null;
  }
  try {
    const value = BigInt(seedString);
    return value > 0n ? (value - 1n).toString() : null;
  } catch (error) {
    return null;
  }
}

function nextSeedFor(seedString) {
  if (state.onlyLiked) {
    const index = state.likedOrder.indexOf(seedString);
    return index >= 0 && index < state.likedOrder.length - 1 ? state.likedOrder[index + 1] : null;
  }
  try {
    return (BigInt(seedString) + 1n).toString();
  } catch (error) {
    return null;
  }
}

function addCardBefore(seedString) {
  const entry = makeCard(seedString);
  const first = state.cards[0];
  if (first) {
    feed.insertBefore(entry.el, first.el);
  } else {
    feed.insertBefore(entry.el, bottomSentinel);
  }
  state.cards.unshift(entry);
  return entry;
}

function addCardAfter(seedString) {
  const entry = makeCard(seedString);
  feed.insertBefore(entry.el, bottomSentinel);
  state.cards.push(entry);
  return entry;
}

function ensureFeedSeed(index) {
  if (state.feedSeeds.has(index)) {
    return state.feedSeeds.get(index);
  }
  const before = state.feedSeeds.get(index - 1);
  const after = state.feedSeeds.get(index + 1);
  let seed = randomFeedSeed(before);
  let guard = 0;
  while ((seed === before || seed === after) && guard < 8) {
    seed = randomFeedSeed(before);
    guard += 1;
  }
  state.feedSeeds.set(index, seed);
  return seed;
}

function addCardBack() {
  if (state.cards.length === 0) {
    return false;
  }
  if (state.onlyLiked) {
    const next = nextSeedFor(state.cards[state.cards.length - 1].seed);
    if (next === null) {
      return false;
    }
    addCardAfter(next);
    return true;
  }
  const index = state.feedStartIndex + state.cards.length;
  addCardAfter(ensureFeedSeed(index));
  return true;
}

function addCardFront() {
  if (state.cards.length === 0) {
    return false;
  }
  if (state.onlyLiked) {
    const previous = prevSeedFor(state.cards[0].seed);
    if (previous === null) {
      return false;
    }
    addCardBefore(previous);
    return true;
  }
  const index = state.feedStartIndex - 1;
  addCardBefore(ensureFeedSeed(index));
  state.feedStartIndex = index;
  return true;
}

function updateActiveFromScroll() {
  if (feedIsInactive() || state.emptyMode || state.cards.length === 0) {
    return;
  }
  const height = feedHeight();
  const index = Math.max(0, Math.min(state.cards.length - 1, Math.round(feed.scrollTop / height)));
  if (index !== state.activeIndex) {
    state.activeIndex = index;
    state.currentSeed = state.cards[index].seed;
    updateCurrentUI();
    updateHash();
    saveLastSeedSoon();
  }
}

function releaseNavLock() {
  state.navLock = false;
  window.clearTimeout(state.navLockTimer);
  state.navLockTimer = 0;
}

function lockNav(duration) {
  state.navLock = true;
  window.clearTimeout(state.navLockTimer);
  state.navLockTimer = window.setTimeout(() => {
    state.navLockTimer = 0;
    state.navLock = false;
  }, duration);
}

function finalizeWindow() {
  if (feedIsInactive()) {
    return;
  }
  window.clearTimeout(state.settleTimer);
  state.settleTimer = 0;

  if (state.emptyMode || state.cards.length === 0 || state.isTouching || state.isAdjustingScroll) {
    return;
  }

  const height = feedHeight();
  let index = Math.max(0, Math.min(state.cards.length - 1, Math.round(feed.scrollTop / height)));
  const activeEntry = state.cards[index];

  if (index !== state.activeIndex || state.currentSeed !== activeEntry.seed) {
    state.activeIndex = index;
    state.currentSeed = activeEntry.seed;
    updateCurrentUI();
    updateHash();
    saveLastSeedSoon();
  }

  while (state.cards.length - 1 - index > 2) {
    const entry = state.cards.pop();
    if (entry) {
      entry.el.remove();
    }
  }

  const canStepBack = state.onlyLiked ? prevSeedFor(state.cards[0].seed) !== null : true;
  const needsFrontWork = index > 2 || (index < 2 && canStepBack);

  if (!needsFrontWork) {
    while (state.cards.length - 1 - index < 2 && addCardBack()) {
    }
    state.activeIndex = index;
    return;
  }

  state.isAdjustingScroll = true;
  feed.style.scrollSnapType = "none";

  let removedFront = 0;
  while (index > 2) {
    const entry = state.cards.shift();
    if (entry) {
      entry.el.remove();
    }
    state.feedStartIndex += 1;
    index -= 1;
    removedFront += 1;
  }

  let addedFront = 0;
  while (index < 2 && addCardFront()) {
    index += 1;
    addedFront += 1;
  }

  while (state.cards.length - 1 - index < 2 && addCardBack()) {
  }

  state.activeIndex = index;

  const delta = (addedFront - removedFront) * height;
  if (delta !== 0) {
    feed.scrollTop = Math.max(0, feed.scrollTop + delta);
  }

  window.requestAnimationFrame(() => {
    feed.style.scrollSnapType = "";
    window.requestAnimationFrame(() => {
      state.isAdjustingScroll = false;
    });
  });

  window.setTimeout(() => {
    if (state.isAdjustingScroll) {
      feed.style.scrollSnapType = "";
      state.isAdjustingScroll = false;
    }
  }, 160);
}

function scheduleSettle() {
  if (feedIsInactive()) {
    return;
  }
  window.clearTimeout(state.settleTimer);
  state.settleTimer = window.setTimeout(() => {
    state.settleTimer = 0;
    finalizeWindow();
  }, 140);
}

function stepFeed(direction) {
  if (state.emptyMode || state.cards.length === 0 || state.navLock || state.isAdjustingScroll) {
    return;
  }

  const height = feedHeight();
  let index = Math.max(0, Math.min(state.cards.length - 1, Math.round(feed.scrollTop / height)));
  let targetIndex = index + direction;

  if (targetIndex < 0) {
    if (!addCardFront()) {
      return;
    }
    index += 1;
    targetIndex = 0;
    feed.scrollTop = Math.max(0, feed.scrollTop + height);
  } else if (targetIndex > state.cards.length - 1) {
    if (!addCardBack()) {
      return;
    }
  }

  lockNav(350);
  state.activeIndex = targetIndex;
  state.currentSeed = state.cards[targetIndex].seed;
  feed.scrollTo({ top: targetIndex * height, behavior: "auto" });
  updateCurrentUI();
  updateHash();
  saveLastSeedSoon();
}

function setEmptyMode(value) {
  state.emptyMode = value;
  app.classList.toggle("is-empty", value);
  emptyState.hidden = !value;
  if (value) {
    state.renderQueue = [];
    if (state.renderFrame) {
      window.cancelAnimationFrame(state.renderFrame);
      state.renderFrame = 0;
    }
  }
}

function resetFeed(seedValue) {
  const parsed = canonicalSeed(seedValue);
  const seed = parsed === null ? makeRandomSeed() : parsed;

  window.clearTimeout(state.settleTimer);
  state.settleTimer = 0;
  releaseNavLock();
  state.isTouching = false;
  state.isAdjustingScroll = false;
  state.wheelLockUntil = 0;
  feed.style.scrollSnapType = "";
  state.renderQueue = [];
  if (state.renderFrame) {
    window.cancelAnimationFrame(state.renderFrame);
    state.renderFrame = 0;
  }
  state.cards.forEach((entry) => {
    cancelOnlinePhoto(entry.canvas);
    delete entry.canvas.dataset.pendingKey;
    entry.canvas.dataset.renderKey = "";
  });

  state.cards = [];
  state.activeIndex = 0;
  state.currentSeed = seed;
  setEmptyMode(false);

  if (state.onlyLiked) {
    state.likedOrder = getLikedOrder();
    const start = chooseLikedStart(seed);

    if (start === null) {
      feed.replaceChildren(topSentinel, bottomSentinel);
      setEmptyMode(true);
      updateCurrentUI();
      updateHash();
      return;
    }

    state.currentSeed = start;
    const startIndex = state.likedOrder.indexOf(start);
    const from = Math.max(0, startIndex - 2);
    const to = Math.min(state.likedOrder.length - 1, startIndex + 2);

    for (let i = from; i <= to; i += 1) {
      state.cards.push(makeCard(state.likedOrder[i]));
    }
    state.activeIndex = startIndex - from;
  } else {
    state.feedSeeds = new Map([[0, seed]]);
    state.feedStartIndex = -2;
    for (let index = -2; index <= 2; index += 1) {
      const value = index === 0 ? seed : ensureFeedSeed(index);
      state.cards.push(makeCard(value));
    }
    state.activeIndex = 2;
  }

  syncDom();

  state.renderQueue = [];
  if (state.renderFrame) {
    window.cancelAnimationFrame(state.renderFrame);
    state.renderFrame = 0;
  }
  const ordered = [];
  if (state.cards[state.activeIndex]) {
    ordered.push(state.cards[state.activeIndex]);
  }
  state.cards.forEach((entry) => {
    if (entry !== state.cards[state.activeIndex]) {
      ordered.push(entry);
    }
  });
  ordered.forEach(enqueueRender);

  feed.scrollTop = state.activeIndex * feedHeight();
  updateCurrentUI();
  updateHash();
  saveLastSeed();
}

function statsCategoryKey() {
  if (state.textSource === "custom") {
    return "custom";
  }
  if (state.mode === "dict") {
    return "dict10k";
  }
  if (state.mode === "letters") {
    return "noise";
  }
  if (state.mode === "grammar" || state.mode === "tatoeba" || state.mode === "puns") {
    return state.mode;
  }
  return "all";
}

function recordActiveView() {
  const entry = state.cards[state.activeIndex];
  if (!entry || state.emptyMode) {
    return;
  }
  backendAdapter.recordView(entry.seed, {
    token: entry.viewToken,
    bg: state.backgroundMode,
    text: state.mode,
    cat: statsCategoryKey()
  });
}

function updateCurrentUI() {
  if (!state.currentSeed) {
    return;
  }
  seedLabel.textContent = "#" + shortSeed(state.currentSeed);
  seedPill.title = "Seed " + state.currentSeed + ". Нажмите, чтобы перейти.";
  const liked = state.likedSeeds.has(state.currentSeed);
  likeButton.classList.toggle("liked", liked);
  likeButton.setAttribute("aria-pressed", String(liked));
  likeButton.setAttribute("aria-label", liked ? "Убрать лайк" : "Поставить лайк");
  setRailIcon(likeButton, liked ? RAIL_ICONS.likeActive : RAIL_ICONS.like);
  likeCount.textContent = liked ? "1" : "0";
  document.title = "Seed #" + shortSeed(state.currentSeed) + " — Вавилон мемов";
  recordActiveView();
}

function updateModeUI() {
  modeButtons.forEach((button) => {
    const active = button.dataset.mode === state.mode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-checked", String(active));
  });
  updateGrammarNamesUI();
}

function updateGrammarNamesUI() {
  const available = state.mode === "grammar";
  if (grammarNamesToggle) {
    grammarNamesToggle.hidden = !available;
    grammarNamesToggle.classList.toggle("active", available && state.grammarWithNames);
  }
  if (grammarNamesCheckbox) {
    grammarNamesCheckbox.checked = Boolean(state.grammarWithNames);
  }
}

function updateTextSourceUI() {
  if (textSourceSelect && textSourceSelect.value !== state.textSource) {
    textSourceSelect.value = state.textSource;
  }
}

function updateLinesUI() {
  linesButtons.forEach((button) => {
    const active = button.dataset.lines === state.textLines;
    button.classList.toggle("active", active);
    button.setAttribute("aria-checked", String(active));
  });
}

function updateWordsUI() {
  if (wordsTopSelect) {
    wordsTopSelect.value = String(state.wordsTop);
  }
  if (wordsBottomSelect) {
    wordsBottomSelect.value = String(state.wordsBottom);
  }
  if (wordsToggle) {
    const topLabel = state.wordsTop ? String(state.wordsTop) : "Авто";
    const bottomLabel = state.wordsBottom ? String(state.wordsBottom) : "Авто";
    wordsToggle.title = "Слов сверху: " + topLabel + ", снизу: " + bottomLabel;
    wordsToggle.setAttribute("aria-label", "Количество слов: сверху " + topLabel + ", снизу " + bottomLabel);
  }
}

function updateLikedFilterUI() {
  likedFilterButton.classList.toggle("active", state.onlyLiked);
  likedFilterButton.setAttribute("aria-pressed", String(state.onlyLiked));
  likedFilterButton.title = state.onlyLiked
    ? "Показаны только лайкнутые. Нажмите, чтобы показать все."
    : "Показывать только лайкнутые мемы";
  if (likedFilterIcon) {
    likedFilterIcon.src = state.onlyLiked ? "icons/like.png" : "icons/like_empty.png";
  }
}

function setMode(nextMode) {
  if (!TEXT_MODES.has(nextMode) || nextMode === state.mode) {
    uiActions.closeFilters();
    return;
  }
  state.mode = nextMode;
  safeStorage.set(STORAGE_TEXT_MODE, state.mode);
  clearIncomingOverride();
  updateModeUI();
  redrawAllCards();
  updateHash();
  uiActions.closeFilters();
  showToast("Режим: " + (TEXT_LABELS[nextMode] || nextMode));
}

async function applyTextSource(source) {
  const requested = TEXT_SOURCES.has(source) ? source : "dict";
  let nextSource = requested;
  let nextMode = "dict";

  if (requested === "custom") {
    if (!(await activateCustomDictionary())) {
      showToast("Сначала импортируйте свой файл");
      updateTextSourceUI();
      return false;
    }
  } else if (requested === "dict") {
    await activateBundledDictionary();
  } else {
    const loaded = await ensureSourceData(requested);
    if (!loaded) {
      showToast("Файл не загрузился, включён словарь 10к");
      nextSource = "dict";
      nextMode = "dict";
      await activateBundledDictionary();
    } else {
      nextMode = requested;
    }
  }

  state.textSource = nextSource;
  state.mode = nextMode;
  safeStorage.set(STORAGE_TEXT_MODE, state.mode);
  safeStorage.set(STORAGE_TEXT_SOURCE, state.textSource);
  updateModeUI();
  updateTextSourceUI();
  clearIncomingOverride();
  redrawAllCards();
  updateHash();
  uiActions.closeFilters();
  const label = nextSource === "custom"
    ? "Свой файл"
    : nextSource === "dict"
      ? "Словарь 10к"
      : (TEXT_LABELS[nextSource] || nextSource);
  showToast("Текст: " + label);
  return true;
}

function setBackground(nextMode) {
  const requested = LEGACY_BG_MODES.has(nextMode) || !BG_MODES.has(nextMode) ? "standard" : nextMode;
  if (requested === state.backgroundMode) {
    backgroundModeSelect.value = state.backgroundMode;
    safeStorage.set(STORAGE_BG_MODE, state.backgroundMode);
    uiActions.closeFilters();
    return;
  }
  state.backgroundMode = requested;
  backgroundModeSelect.value = requested;
  safeStorage.set(STORAGE_BG_MODE, requested);
  clearIncomingOverride();
  redrawAllCards();
  updateHash();
  uiActions.closeFilters();
  const option = backgroundModeSelect.options[backgroundModeSelect.selectedIndex];
  showToast("Фон: " + (option ? option.textContent : requested));
}

function setTextLines(nextLines) {
  if (!TEXT_LINES.has(nextLines)) {
    nextLines = "both";
  }
  if (nextLines === state.textLines) {
    uiActions.closeFilters();
    return;
  }
  state.textLines = nextLines;
  safeStorage.set(STORAGE_TEXT_LINES, state.textLines);
  clearIncomingOverride();
  updateLinesUI();
  redrawAllCards();
  uiActions.closeFilters();
  showToast(
    nextLines === "top"
      ? "Текст: только верх"
      : nextLines === "bottom"
        ? "Текст: только низ"
        : "Текст: верх и низ"
  );
}

function setWordsCount(side, value) {
  const count = normalizeWordCount(value);
  if (side === "top") {
    if (state.wordsTop === count) {
      updateWordsUI();
      return;
    }
    state.wordsTop = count;
    safeStorage.set(STORAGE_WORDS_TOP, String(count));
  } else {
    if (state.wordsBottom === count) {
      updateWordsUI();
      return;
    }
    state.wordsBottom = count;
    safeStorage.set(STORAGE_WORDS_BOTTOM, String(count));
  }
  updateWordsUI();
  redrawAllCards();
  showToast(
    (side === "top" ? "Слов сверху: " : "Слов снизу: ") +
    (count ? String(count) : "авто")
  );
}

function setGrammarWithNames(value) {
  const next = Boolean(value);
  if (state.grammarWithNames === next) {
    updateGrammarNamesUI();
    return;
  }
  state.grammarWithNames = next;
  safeStorage.set(STORAGE_GRAMMAR_NAMES, next ? "1" : "0");
  state.grammarPhraseCache.clear();
  state.grammarFixedPhraseCache.clear();
  state.grammarRecentFirst.length = 0;
  state.grammarFixedRecentFirst.length = 0;
  updateGrammarNamesUI();
  redrawAllCards();
  showToast(next ? "С именами: включено" : "С именами: выключено");
}

function setOnlyLiked(value) {
  if (state.onlyLiked === value) {
    uiActions.closeFilters();
    return;
  }
  state.onlyLiked = value;
  state.likedOrder = getLikedOrder();
  updateLikedFilterUI();
  resetFeed(state.currentSeed);
  uiActions.closeFilters();
  showToast(value ? "Только лайкнутые" : "Показаны все мемы");
}

function replayLikePop() {
  likeButton.classList.remove("pop");
  void likeButton.offsetWidth;
  likeButton.classList.add("pop");
  window.setTimeout(() => likeButton.classList.remove("pop"), 360);
}

function toggleLike() {
  if (state.emptyMode || state.cards.length === 0 || !state.currentSeed) {
    return;
  }
  const wasLiked = state.likedSeeds.has(state.currentSeed);
  if (wasLiked) {
    state.likedSeeds.delete(state.currentSeed);
    state.likedMeta.delete(state.currentSeed);
  } else {
    state.likedSeeds.add(state.currentSeed);
    state.likedMeta.set(state.currentSeed, captureLikeSnapshot(state.currentSeed));
  }
  saveLikes();
  saveLikeMeta();
  state.likedOrder = getLikedOrder();
  updateCurrentUI();
  backendAdapter.recordAction(wasLiked ? "unlike" : "like", state.currentSeed);
  uiActions.syncCommunityLike(state.currentSeed, !wasLiked);

  replayLikePop();

  showToast(wasLiked ? "Убрано из лайкнутых" : "Сохранено в лайкнутые");

  if (state.onlyLiked && wasLiked) {
    resetFeed(state.currentSeed);
  }
}

function likeFromDoubleTap() {
  if (state.emptyMode || state.cards.length === 0 || !state.currentSeed) {
    return false;
  }
  if (state.likedSeeds.has(state.currentSeed)) {
    replayLikePop();
  } else {
    toggleLike();
  }
  return true;
}

function downloadCurrent() {
  const entry = state.cards[state.activeIndex];
  if (!entry) {
    showToast("Нет активного мема");
    return;
  }
  try {
    paintEntry(entry);
  } catch (error) {
  }
  backendAdapter.recordAction("download", entry.seed);
  saveImage(entry.canvas, memeDownloadName(entry));
}

function shareCurrent() {
  if (!state.currentSeed || state.emptyMode) {
    showToast("Нет активного мема");
    return;
  }
  const entry = state.cards[state.activeIndex];
  const info = entryRenderInfo(entry);
  if (info) {
    openShareDialog({
      seed: entry.seed,
      bg: info.bgMode,
      textMode: info.mode,
      textPos: info.textLines,
      top: info.captions.top,
      bottom: info.captions.bottom
    });
    return;
  }
  openShareDialog();
}

function goRandom() {
  clearIncomingOverride();
  if (state.onlyLiked) {
    state.likedOrder = getLikedOrder();
    if (state.likedOrder.length === 0) {
      showToast("Нет лайкнутых мемов");
      return;
    }
    const index = Math.floor(Math.random() * state.likedOrder.length);
    resetFeed(state.likedOrder[index]);
  } else {
    resetFeed(makeRandomSeed());
  }
  uiActions.closeFilters();
  showToast("Новый seed: #" + shortSeed(state.currentSeed));
}

export {
  makeCard,
  paintEntry,
  entryRenderInfo,
  enqueueRender,
  processRenderQueue,
  redrawAllCards,
  cancelCanvasLoads,
  syncDom,
  feedHeight,
  getLikedOrder,
  releaseNavLock,
  prevSeedFor,
  nextSeedFor,
  addCardBefore,
  addCardAfter,
  addCardBack,
  addCardFront,
  updateActiveFromScroll,
  finalizeWindow,
  scheduleSettle,
  stepFeed,
  setEmptyMode,
  resetFeed,
  statsCategoryKey,
  recordActiveView,
  updateCurrentUI,
  updateModeUI,
  updateGrammarNamesUI,
  updateTextSourceUI,
  updateLinesUI,
  updateWordsUI,
  updateLikedFilterUI,
  setMode,
  applyTextSource,
  setBackground,
  setTextLines,
  setWordsCount,
  setGrammarWithNames,
  setOnlyLiked,
  toggleLike,
  likeFromDoubleTap,
  downloadCurrent,
  shareCurrent,
  goRandom
};
