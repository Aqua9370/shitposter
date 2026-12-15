// Application/UI logic for the generator, community, messages and stats.
import {
  WIDTH,
  HEIGHT,
  MAX_DOM_CARDS,
  STORAGE_LIKES,
  STORAGE_TEXT_MODE,
  STORAGE_TEXT_SOURCE,
  STORAGE_TEXT_LINES,
  STORAGE_BG_MODE,
  STORAGE_LAST_SEED,
  STORAGE_STATS,
  STORAGE_DEVICE_ID,
  STORAGE_COMMUNITY,
  STORAGE_COMMUNITY_LIKES,
  STORAGE_CONTACTS,
  STORAGE_SUPA_SESSION,
  STORAGE_STATS_PENDING,
  STORAGE_NICKNAME,
  STORAGE_WORDS_TOP,
  STORAGE_WORDS_BOTTOM,
  LEGACY_DICT_KEY,
  STATS_CATEGORY_KEYS,
  STATS_CATEGORY_LABELS,
  BG_MODES,
  LEGACY_BG_MODES,
  TEXT_MODES,
  TEXT_SOURCES,
  TEXT_LINES,
  BG_LABELS,
  TEXT_LABELS,
  EMOJI_LIST,
  MESSAGES_HISTORY_LIMIT,
  DEFAULT_DICTIONARY,
  RAIL_ICONS,
  renderEmojiItem,
  setRailIcon
} from "./config.js";
import { state } from "./state.js";
import { dom, topSentinel, bottomSentinel, showToast, copyText } from "./dom.js";
import {
  safeStorage,
  loadLikes,
  saveLikes,
  loadCommunityLikes,
  saveCommunityLikes,
  saveLastSeed,
  saveLastSeedSoon
} from "./core/storage.js";
import {
  getDeviceId,
  normalizeUid,
  isSafeUid,
  uidValidationMessage
} from "./core/identity.js";
import { ensureAuthSession } from "./core/auth.js";
import { backendAdapter, statsCount } from "./core/backend.js";
import { xmur3, canonicalSeed, makeRandomSeed, randomFeedSeed, shortSeed } from "./engine/prng.js";
import { getMemeText, normalizeCaption, normalizeWordCount, isLongTextMode, layoutCaption, drawCaption } from "./engine/text.js";
import { drawBackground, cancelOnlinePhoto, startOnlinePhoto } from "./engine/background.js";
import {
  loadBundledDictionary,
  activateBundledDictionary,
  activateCustomDictionary,
  restoreDictionary,
  importDictionary,
  resetDictionary,
  ensureSourceData,
  updateDictInfo,
  setOnDictionaryUpdated
} from "./engine/dictionary.js";

const {
  app,
  topbar,
  statsButton,
  tabButtons,
  messagesTabBadge,
  feed,
  communityFeed,
  messagesPage,
  messagesContactList,
  messagesContactsEmpty,
  messagesListCount,
  messagesMyUid,
  messagesCopyUid,
  messagesShareUid,
  messagesContactForm,
  messagesContactUid,
  messagesContactName,
  messagesChatEmpty,
  messagesChatPanel,
  messagesChatName,
  messagesChatUid,
  messagesChatAddContact,
  messagesBack,
  messagesThread,
  messagesEmojiQuick,
  messagesSendMeme,
  communityFilters,
  communitySortButtons,
  communityPeriodButtons,
  toolbar,
  filtersToggle,
  modeButtons,
  linesButtons,
  textSourceSelect,
  wordsTopSelect,
  wordsBottomSelect,
  wordsToggle,
  wordsPanel,
  backgroundModeSelect,
  dictButton,
  likedFilterButton,
  likedFilterIcon,
  emptyState,
  emptyDisableLiked,
  likeButton,
  likeCount,
  downloadButton,
  shareButton,
  publishButton,
  randomButton,
  seedPill,
  seedLabel,
  toast,
  seedDialog,
  seedForm,
  seedInput,
  seedError,
  seedCancel,
  shareDialog,
  shareSeedCode,
  shareCopySeed,
  shareCopyUrl,
  shareNativeButton,
  shareClose,
  statsDialog,
  statsContent,
  statsSource,
  statsReset,
  statsClose,
  statsTabMine,
  statsTabWorld,
  statsMinePanel,
  statsWorldPanel,
  statsProfileTag,
  statsNicknameInput,
  statsNicknameSave,
  statsNicknameError,
  statsWorldContent,
  statsWorldStatus,
  statsWorldRefresh,
  dictDialog,
  dictFileInput,
  dictResetButton,
  dictCloseButton,
  dictInfo,
  imageOverlay,
  overlayImage,
  overlayClose,
  directShareContact,
  directShareUid,
  directShareSend,
  directShareError,
  commentsBackdrop,
  commentsSheet,
  commentsClose,
  commentsList,
  commentsEmpty,
  commentsCountLabel,
  commentForm,
  commentInput,
  commentSend
} = dom;

  /* ============ RENDER ============ */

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
      startOnlinePhoto(canvas, seedString, key, captions, seq, { top: showTop, bottom: showBottom, longText });
    } else if (canvas.dataset.pendingKey) {
      delete canvas.dataset.pendingKey;
    }
  }

  /* ============ FEED ============ */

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

  function renderKeyFor(seedString) {
    return seedString + "|" + state.backgroundMode + "|" + state.mode + "|" + state.textSource + "|" + state.textLines +
      "|" + String(state.wordsTop) + "|" + String(state.wordsBottom) + "|" + String(state.dictVersion);
  }

  function paintEntry(entry) {
    if (!entry || !entry.canvas) {
      return false;
    }
    const override = entry.override || null;
    const key = renderKeyFor(entry.seed) + (override ? "|ov:" + override.id : "");
    if (entry.canvas.dataset.renderKey === key) {
      entry.canvas.classList.remove("pending");
      return false;
    }
    if (override) {
      renderMeme(entry.canvas, entry.seed, {
        bgMode: override.bg,
        captions: { top: override.top, bottom: override.bottom },
        key
      });
    } else {
      renderMeme(entry.canvas, entry.seed);
    }
    entry.canvas.dataset.renderKey = key;
    entry.canvas.classList.remove("pending");
    return true;
  }

  function clearIncomingOverride() {
    state.incomingOverride = null;
    state.cards.forEach((entry) => {
      if (entry && entry.override) {
        entry.override = null;
      }
    });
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
    if (state.emptyMode || state.cards.length === 0) {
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
    if (state.mode === "grammar" || state.mode === "tatoeba") {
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


  /* ============ TABS / COMMUNITY ============ */

  function updateTabUI() {
    tabButtons.forEach((button) => {
      const active = button.dataset.tab === state.activeTab;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", String(active));
    });
  }

  function switchTab(tab, options) {
    const next = tab === "community" ? "community" : (tab === "messages" ? "messages" : "generator");
    const changed = next !== state.activeTab;
    state.activeTab = next;
    const communityOpen = next === "community";
    const messagesOpen = next === "messages";

    app.classList.toggle("is-community", communityOpen);
    app.classList.toggle("is-messages", messagesOpen);
    feed.hidden = next !== "generator";
    communityFeed.hidden = !communityOpen;
    messagesPage.hidden = !messagesOpen;
    communityFilters.hidden = !communityOpen;
    updateTabUI();
    closeFilters();

    if (communityOpen) {
      if (!(options && options.skipLoad)) {
        loadCommunityMemes(true);
      }
    } else if (messagesOpen) {
      openMessagesPage();
    } else if (changed) {
      updateHash();
      window.requestAnimationFrame(() => {
        if (state.cards.length > 0) {
          feed.scrollTop = state.activeIndex * feedHeight();
        }
        try {
          feed.focus({ preventScroll: true });
        } catch (error) {
        }
      });
    }
  }

  function communityEmptyText() {
    if (state.communityPeriod === "today") {
      return "Сегодня пока нет находок. Попробуйте «7 дней» или «Всё время».";
    }
    if (state.communityPeriod === "week") {
      return "За последние 7 дней пока нет находок. Попробуйте «Всё время».";
    }
    return "Пока нет находок. Опубликуйте мем из генератора.";
  }

  function updateCommunityFilterUI() {
    communitySortButtons.forEach((button) => {
      const active = button.dataset.communitySort === state.communitySort;
      button.classList.toggle("active", active);
      button.setAttribute("aria-checked", String(active));
    });
    communityPeriodButtons.forEach((button) => {
      const active = button.dataset.communityPeriod === state.communityPeriod;
      button.classList.toggle("active", active);
      button.setAttribute("aria-checked", String(active));
    });
  }

  function applyCommunityFilters() {
    state.communityMemes = [];
    state.communityWheelLockUntil = 0;
    communityFeed.scrollTop = 0;
    updateCommunityFilterUI();
    loadCommunityMemes(true);
  }

  function setCommunitySort(value) {
    const next = value === "old" || value === "likes" ? value : "new";
    if (next === state.communitySort) {
      return;
    }
    state.communitySort = next;
    applyCommunityFilters();
  }

  function setCommunityPeriod(value) {
    const next = value === "week" || value === "today" ? value : "all";
    if (next === state.communityPeriod) {
      return;
    }
    state.communityPeriod = next;
    applyCommunityFilters();
  }

  async function loadCommunityMemes(force) {
    if (!force && !state.communityLoading && state.communityMemes.length > 0) {
      renderCommunityFeed();
      return;
    }
    const requestId = state.communityRequestId += 1;
    state.communityLoading = true;
    renderCommunityFeed();
    try {
      const memes = await backendAdapter.fetchCommunityMemes(30, 0, {
        sort: state.communitySort,
        period: state.communityPeriod
      });
      if (requestId !== state.communityRequestId) {
        return;
      }
      state.communityMemes = Array.isArray(memes) ? memes : [];
    } catch (error) {
      if (requestId !== state.communityRequestId) {
        return;
      }
      state.communityMemes = [];
    } finally {
      if (requestId === state.communityRequestId) {
        state.communityLoading = false;
        renderCommunityFeed();
      }
    }
  }

  function normalizeBgMode(value) {
    return BG_MODES.has(value) ? value : "standard";
  }

  function normalizeTextMode(value) {
    return TEXT_MODES.has(value) ? value : "dict";
  }

  function deriveTextPos(top, bottom) {
    const hasTop = String(top == null ? "" : top).trim() !== "";
    const hasBottom = String(bottom == null ? "" : bottom).trim() !== "";
    if (hasTop && hasBottom) {
      return "both";
    }
    if (hasTop) {
      return "top";
    }
    if (hasBottom) {
      return "bottom";
    }
    return "both";
  }

  function normalizeTextPos(value, top, bottom) {
    return TEXT_LINES.has(value) ? value : deriveTextPos(top, bottom);
  }

  function makeRailButton(src, label, ariaLabel, options) {
    const opts = options && typeof options === "object" ? options : {};
    const button = document.createElement("button");
    button.type = "button";
    button.className = "rail-button";
    if (opts.compact) {
      button.classList.add("rail-compact");
    }
    button.setAttribute("aria-label", ariaLabel);
    const icon = document.createElement("span");
    icon.className = "rail-icon";
    const img = document.createElement("img");
    img.className = "ui-icon";
    img.src = src;
    img.alt = "";
    img.setAttribute("aria-hidden", "true");
    icon.appendChild(img);
    const text = document.createElement("span");
    text.className = "rail-label";
    text.textContent = label;
    button.appendChild(icon);
    button.appendChild(text);
    return button;
  }

  function communityHeight() {
    return communityFeed.clientHeight || 1;
  }

  function scrollCommunityTo(index) {
    if (state.communityMemes.length === 0) {
      return;
    }
    const target = Math.max(0, Math.min(state.communityMemes.length - 1, index));
    communityFeed.scrollTo({ top: target * communityHeight(), behavior: "auto" });
  }

  function stepCommunity(direction) {
    if (state.communityMemes.length === 0 || state.isAdjustingScroll) {
      return;
    }
    const index = Math.max(0, Math.min(state.communityMemes.length - 1, Math.round(communityFeed.scrollTop / communityHeight())));
    const target = index + direction;
    if (target < 0 || target > state.communityMemes.length - 1) {
      return;
    }
    state.communityWheelLockUntil = performance.now() + 350;
    scrollCommunityTo(target);
  }

  function renderCommunityFeed() {
    cancelCanvasLoads(communityFeed);
    communityFeed.replaceChildren();
    if (state.communityLoading) {
      const loading = document.createElement("div");
      loading.className = "community-empty";
      loading.textContent = "Загрузка находок…";
      communityFeed.appendChild(loading);
      return;
    }
    if (state.communityMemes.length === 0) {
      const empty = document.createElement("div");
      empty.className = "community-empty";
      empty.textContent = communityEmptyText();
      communityFeed.appendChild(empty);
      return;
    }
    state.communityMemes.forEach((meme) => {
      communityFeed.appendChild(makeCommunityCard(meme));
    });
    communityFeed.scrollTop = 0;
  }

  function makeCommunityCard(meme) {
    const data = meme && typeof meme === "object" ? meme : {};
    const id = String(data.id == null ? "" : data.id);
    const seedString = String(data.seed == null ? "" : data.seed);
    const bg = normalizeBgMode(data.bg_mode);
    const textMode = normalizeTextMode(data.text_mode);
    const captions = {
      top: String(data.top_text == null ? "" : data.top_text),
      bottom: String(data.bottom_text == null ? "" : data.bottom_text)
    };
    data.likes = statsCount(data.likes);
    data.comments_count = statsCount(data.comments_count);

    const el = document.createElement("section");
    el.className = "card community-card";
    el.dataset.seed = seedString;
    el.dataset.memeId = id;
    el.setAttribute("aria-label", "Мем #" + id);

    const stage = document.createElement("div");
    stage.className = "card-stage";

    const shell = document.createElement("div");
    shell.className = "canvas-shell";

    const canvas = document.createElement("canvas");
    canvas.className = "meme-canvas";
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "Мем сообщества #" + id);

    shell.appendChild(canvas);

    const badge = document.createElement("div");
    badge.className = "meme-badge";
    badge.title = "Ссылка: #m=" + id + " · seed " + seedString;
    const badgeId = document.createElement("strong");
    badgeId.textContent = "#m=" + id;
    const badgeSeed = document.createElement("span");
    badgeSeed.className = "meme-badge-seed";
    badgeSeed.textContent = "#" + shortSeed(seedString);
    badge.appendChild(badgeId);
    badge.appendChild(badgeSeed);

    stage.appendChild(shell);
    stage.appendChild(badge);
    el.appendChild(stage);

    const rail = document.createElement("aside");
    rail.className = "card-rail";
    rail.setAttribute("aria-label", "Действия с находкой #" + id);

    const likeBtn = makeRailButton(RAIL_ICONS.like, "Лайк", "Поставить лайк");
    const likeCount = document.createElement("span");
    likeCount.className = "rail-count";
    likeBtn.appendChild(likeCount);

    const commentBtn = makeRailButton(RAIL_ICONS.comment, "Комменты", "Открыть комментарии");
    const commentCount = document.createElement("span");
    commentCount.className = "rail-count";
    commentBtn.appendChild(commentCount);

    const downloadBtn = makeRailButton(RAIL_ICONS.download, "PNG", "Скачать PNG");
    const shareBtn = makeRailButton(RAIL_ICONS.share, "Поделиться", "Поделиться находкой");

    function renderCommentsState(value) {
      data.comments_count = statsCount(value);
      commentCount.textContent = String(data.comments_count);
    }

    function renderLikeState() {
      const liked = state.communityLikedIds.has(id);
      likeBtn.classList.toggle("liked", liked);
      likeBtn.setAttribute("aria-pressed", String(liked));
      likeBtn.setAttribute("aria-label", liked ? "Убрать лайк" : "Поставить лайк");
      setRailIcon(likeBtn, liked ? RAIL_ICONS.likeActive : RAIL_ICONS.like);
      likeCount.textContent = String(statsCount(data.likes));
    }

    renderCommentsState(data.comments_count);

    commentBtn.addEventListener("click", () => {
      openComments(data, (next) => {
        renderCommentsState(next);
      });
    });

    let likeBusy = false;

    likeBtn.addEventListener("click", async () => {
      if (!id || likeBusy) {
        return;
      }
      const liked = state.communityLikedIds.has(id);
      const previousLikes = statsCount(data.likes);
      const nextLikes = liked ? Math.max(0, previousLikes - 1) : previousLikes + 1;
      likeBusy = true;

      if (liked) {
        state.communityLikedIds.delete(id);
      } else {
        state.communityLikedIds.add(id);
      }
      saveCommunityLikes();
      data.likes = nextLikes;
      renderLikeState();

      likeBtn.classList.remove("pop");
      void likeBtn.offsetWidth;
      likeBtn.classList.add("pop");
      window.setTimeout(() => likeBtn.classList.remove("pop"), 360);

      try {
        await backendAdapter.updateMeme(id, { likes: nextLikes });
      } catch (error) {
        if (liked) {
          state.communityLikedIds.add(id);
        } else {
          state.communityLikedIds.delete(id);
        }
        saveCommunityLikes();
        data.likes = previousLikes;
        renderLikeState();
        showToast("Не удалось синхронизировать лайк");
      } finally {
        likeBusy = false;
      }
    });

    downloadBtn.addEventListener("click", () => {
      if (!id) {
        showToast("Нет изображения для сохранения");
        return;
      }
      const fileId = memeFileId(id);
      if (!fileId) {
        showToast("Нет изображения для сохранения");
        return;
      }
      saveImage(canvas, "babylon-meme-" + fileId + ".png");
    });

    shareBtn.addEventListener("click", async () => {
      const code = await backendAdapter.encodeShareSeed({
        seed: seedString,
        bg,
        text: textMode
      });
      const url = location.href.split("#")[0] + "#m=" + encodeURIComponent(id);
      openShareDialog({
        url,
        seed: seedString,
        bg,
        textMode,
        code,
        memeId: id,
        textPos: deriveTextPos(captions.top, captions.bottom),
        top: captions.top,
        bottom: captions.bottom
      });
    });

    rail.appendChild(likeBtn);
    rail.appendChild(commentBtn);
    rail.appendChild(shareBtn);
    rail.appendChild(downloadBtn);
    el.appendChild(rail);

    renderLikeState();

    const key = "cm:" + id + "|" + bg + "|" + seedString;
    try {
      renderMeme(canvas, seedString, {
        bgMode: bg,
        captions,
        key,
        longText: isLongTextMode(textMode)
      });
    } catch (error) {
    }
    canvas.dataset.renderKey = key;
    return el;
  }

  async function showCommunityMemeById(id, updateLocation) {
    try {
      const meme = await backendAdapter.getMemeByShortId(id);
      if (!meme) {
        showToast("Мем #" + id + " не найден");
        return false;
      }
      state.communityMemes = [meme];
      renderCommunityFeed();
      switchTab("community", { skipLoad: true });
      if (updateLocation) {
        try {
          history.replaceState(null, "", "#m=" + String(meme.id || id));
        } catch (error) {
        }
      }
      return true;
    } catch (error) {
      return false;
    }
  }

  async function publishCurrent() {
    if (state.emptyMode || state.cards.length === 0 || !state.currentSeed) {
      showToast("Нет активного мема");
      return;
    }
    const entry = state.cards[state.activeIndex];
    if (!entry) {
      showToast("Нет активного мема");
      return;
    }

    const source = entry.captions || getMemeText(entry.seed);
    const payload = {
      device_id: getDeviceId(),
      seed: entry.seed,
      bg_mode: entry.bgMode || state.backgroundMode,
      text_mode: state.mode,
      top_text: state.textLines === "bottom" ? "" : normalizeCaption(source.top),
      bottom_text: state.textLines === "top" ? "" : normalizeCaption(source.bottom),
      likes: 0,
      views: 0
    };

    publishButton.disabled = true;
    try {
      const id = await backendAdapter.publishMeme(payload);
      if (!id) {
        throw new Error("no id");
      }
      const code = "#m=" + id;
      try {
        history.replaceState(null, "", code);
      } catch (error) {
      }
      const copied = await copyText(code);
      const published = Object.assign({ id, created_at: new Date().toISOString() }, payload);
      state.communityMemes = [published].concat(state.communityMemes.filter((item) => item && item.id !== id));
      if (state.activeTab === "community") {
        renderCommunityFeed();
      }
      showToast(copied ? "Опубликовано! Код " + code + " скопирован" : "Опубликовано! Код " + code);
    } catch (error) {
      showToast("Не удалось опубликовать мем");
    } finally {
      publishButton.disabled = false;
    }
  }

  /* ============ HASH ============ */

  function hashQuery() {
    const params = new URLSearchParams();
    params.set("seed", state.currentSeed);
    params.set("bg", state.backgroundMode);
    params.set("text", state.mode);
    return "#" + params.toString();
  }

  function shareUrl() {
    return location.href.split("#")[0] + hashQuery();
  }

  function updateHash() {
    if (!state.currentSeed || state.activeTab !== "generator") {
      return;
    }
    const next = hashQuery();
    if (location.hash === next) {
      return;
    }
    try {
      history.replaceState(null, "", next);
    } catch (error) {
    }
  }

  function readHash() {
    const raw = location.hash.replace(/^#/, "");
    const result = {};
    if (!raw) {
      return result;
    }
    if (!raw.includes("=") && /^\d+$/.test(raw)) {
      const seed = canonicalSeed(raw);
      if (seed !== null) {
        result.seed = seed;
      }
      return result;
    }
    const params = new URLSearchParams(raw);
    const seed = canonicalSeed(params.get("seed"));
    if (seed !== null) {
      result.seed = seed;
    }
    const bg = params.get("bg");
    if (BG_MODES.has(bg)) {
      result.bg = bg;
    } else if (LEGACY_BG_MODES.has(bg)) {
      result.bg = "standard";
    }
    const text = params.get("text");
    if (TEXT_MODES.has(text)) {
      result.text = text;
    }
    return result;
  }

  function readMemeHash() {
    const match = /^#m=([A-Za-z0-9]{1,16})$/.exec(location.hash || "");
    return match ? match[1] : null;
  }

  /* ============ CONTACTS / INBOX / COMMENTS ============ */

  function defaultContactName(uid) {
    return "User #" + String(uid == null ? "" : uid).slice(0, 6);
  }

  function loadContacts() {
    const raw = safeStorage.get(STORAGE_CONTACTS);
    if (!raw) {
      return [];
    }
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return [];
      }
      const seen = new Set();
      const result = [];
      parsed.forEach((item) => {
        const uid = normalizeUid(item && item.uid ? item.uid : "");
        if (!uid || seen.has(uid)) {
          return;
        }
        seen.add(uid);
        const name = String(item && item.name ? item.name : "").trim().slice(0, 40) || defaultContactName(uid);
        result.push({ uid, name });
      });
      return result.slice(0, 200);
    } catch (error) {
      return [];
    }
  }

  function saveContacts() {
    safeStorage.set(STORAGE_CONTACTS, JSON.stringify(state.contacts));
  }

  function getContact(uid) {
    const value = normalizeUid(uid);
    for (let i = 0; i < state.contacts.length; i += 1) {
      if (state.contacts[i].uid === value) {
        return state.contacts[i];
      }
    }
    return null;
  }

  function upsertContact(uid, name) {
    const value = normalizeUid(uid);
    if (!value) {
      return false;
    }
    const clean = String(name == null ? "" : name).trim().slice(0, 40) || defaultContactName(value);
    const existing = getContact(value);
    if (existing) {
      existing.name = clean;
    } else {
      state.contacts.unshift({ uid: value, name: clean });
      if (state.contacts.length > 200) {
        state.contacts.length = 200;
      }
    }
    saveContacts();
    return true;
  }

  function removeContact(uid) {
    const value = normalizeUid(uid);
    state.contacts = state.contacts.filter((contact) => contact.uid !== value);
    saveContacts();
  }

  function resolveDisplayName(uid) {
    const value = normalizeUid(uid);
    if (!value) {
      return "Гость";
    }
    if (value === getDeviceId()) {
      return "Вы";
    }
    const contact = getContact(value);
    if (contact && contact.name) {
      return contact.name;
    }
    return defaultContactName(value);
  }

  function formatWhen(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return "";
    }
    try {
      return date.toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
      });
    } catch (error) {
      return date.toLocaleString();
    }
  }

  function setUnreadBadge(count) {
    const value = Math.max(0, statsCount(count));
    const text = value > 99 ? "99+" : String(value);
    if (messagesTabBadge) {
      messagesTabBadge.textContent = text;
      messagesTabBadge.hidden = value === 0;
    }
  }

  async function refreshInboxBadge() {
    if (!backendAdapter.isRemote()) {
      setUnreadBadge(0);
      return;
    }
    try {
      await ensureAuthSession().catch(() => {
      });
      const count = await backendAdapter.fetchUnreadCount(getDeviceId());
      setUnreadBadge(count);
    } catch (error) {
    }
  }

  function startUnreadPolling() {
    window.clearInterval(state.unreadTimer);
    refreshInboxBadge();
    state.unreadTimer = window.setInterval(() => {
      if (!document.hidden) {
        refreshInboxBadge();
        if (state.activeTab === "messages" && !state.messagesOverviewLoading) {
          loadMessagesOverview(true);
        }
      }
    }, 30000);
  }

  function renderDirectTargets(preferred) {
    if (!directShareContact) {
      return;
    }
    directShareContact.replaceChildren();
    const none = document.createElement("option");
    none.value = "";
    none.textContent = state.contacts.length ? "Выберите контакта…" : "Нет контактов — введите UID";
    directShareContact.appendChild(none);

    state.contacts.forEach((contact) => {
      const option = document.createElement("option");
      option.value = contact.uid;
      option.textContent = contact.name + " · " + contact.uid.slice(0, 8);
      directShareContact.appendChild(option);
    });

    const preferredUid = normalizeUid(preferred);
    if (preferredUid) {
      const known = state.contacts.some((contact) => contact.uid === preferredUid);
      directShareContact.value = known ? preferredUid : "";
      directShareUid.value = preferredUid;
    } else {
      directShareContact.value = "";
      directShareUid.value = "";
    }
    directShareError.hidden = true;
  }

  function contactInitial(uid) {
    const value = normalizeUid(uid);
    return value ? value.slice(0, 1).toUpperCase() : "?";
  }

  function messageTimestamp(share) {
    const time = Date.parse(share && share.created_at ? share.created_at : "");
    return Number.isFinite(time) ? time : 0;
  }

  function describeDirectShare(share, viewerUid) {
    if (!share) {
      return "Нет сообщений";
    }
    const prefix = share.from_uid === viewerUid ? "Вы: " : "";
    if (share.msg_type === "emoji") {
      return prefix + (share.emoji || "эмодзи");
    }
    const snippet = [share.top_text, share.bottom_text].filter(Boolean).join(" / ");
    if (snippet) {
      return prefix + snippet;
    }
    const bg = BG_LABELS[share.bg_mode] || share.bg_mode;
    const text = TEXT_LABELS[share.text_mode] || share.text_mode;
    return prefix + bg + " · " + text + " · seed #" + shortSeed(share.seed);
  }

  function messagesPeerEntry(uid) {
    const value = normalizeUid(uid);
    if (!value) {
      return null;
    }
    for (let index = 0; index < state.messagesOverviewPeers.length; index += 1) {
      if (state.messagesOverviewPeers[index].uid === value) {
        return state.messagesOverviewPeers[index];
      }
    }
    return null;
  }

  function sortMessagesPeers() {
    state.messagesOverviewPeers.sort((left, right) => {
      if (right.lastTime !== left.lastTime) {
        return right.lastTime - left.lastTime;
      }
      if (right.unread !== left.unread) {
        return right.unread - left.unread;
      }
      return String(left.name || "").localeCompare(String(right.name || ""), "ru");
    });
  }

  function messagesUnreadTotal() {
    return state.messagesOverviewPeers.reduce((sum, peer) => sum + Math.max(0, statsCount(peer.unread)), 0);
  }

  function renderMessagesThreadState(text) {
    messagesThread.replaceChildren();
    const stateEl = document.createElement("p");
    stateEl.className = "messages-thread-state";
    stateEl.textContent = text;
    messagesThread.appendChild(stateEl);
  }

  function renderMessagesContacts() {
    if (!messagesContactList) {
      return;
    }
    const previousScroll = messagesContactList.parentElement
      ? messagesContactList.parentElement.scrollTop
      : 0;
    messagesContactList.replaceChildren();
    if (messagesListCount) {
      messagesListCount.textContent = String(state.messagesOverviewPeers.length);
    }
    messagesContactsEmpty.hidden = state.messagesOverviewPeers.length > 0 || state.messagesOverviewLoading;

    if (state.messagesOverviewLoading && state.messagesOverviewPeers.length === 0) {
      const loading = document.createElement("p");
      loading.className = "messages-empty-hint";
      loading.textContent = "Загрузка контактов…";
      messagesContactList.appendChild(loading);
      return;
    }

    state.messagesOverviewPeers.forEach((peer) => {
      const item = document.createElement("div");
      item.className = "messages-contact-item" +
        (peer.unread > 0 ? " unread" : "") +
        (peer.uid === state.activeMessagesPeer ? " active" : "");
      item.setAttribute("role", "button");
      item.tabIndex = 0;
      item.addEventListener("click", () => selectMessagesPeer(peer.uid));
      item.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          selectMessagesPeer(peer.uid);
        }
      });

      const top = document.createElement("div");
      top.className = "messages-contact-top";

      const avatar = document.createElement("span");
      avatar.className = "messages-contact-avatar";
      avatar.setAttribute("aria-hidden", "true");
      avatar.textContent = contactInitial(peer.uid);

      const meta = document.createElement("div");
      meta.className = "messages-contact-meta";
      const name = document.createElement("div");
      name.className = "messages-contact-name";
      name.textContent = resolveDisplayName(peer.uid);
      const uid = document.createElement("div");
      uid.className = "messages-contact-uid";
      uid.textContent = peer.uid;
      meta.appendChild(name);
      meta.appendChild(uid);

      top.appendChild(avatar);
      top.appendChild(meta);

      if (peer.unread > 0) {
        const badge = document.createElement("span");
        badge.className = "messages-unread-badge";
        badge.textContent = peer.unread > 99 ? "99+" : String(peer.unread);
        top.appendChild(badge);
      }

      const last = document.createElement("div");
      last.className = "messages-contact-last";
      last.textContent = describeDirectShare(peer.last, getDeviceId());

      const actions = document.createElement("div");
      actions.className = "messages-contact-actions";
      const known = getContact(peer.uid);
      if (known) {
        const rename = document.createElement("button");
        rename.type = "button";
        rename.className = "mini-action";
        rename.textContent = "Переименовать";
        rename.addEventListener("click", (event) => {
          event.stopPropagation();
          renameMessagesContact(peer);
        });
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "mini-action danger";
        remove.textContent = "Удалить";
        remove.addEventListener("click", (event) => {
          event.stopPropagation();
          deleteMessagesContact(peer);
        });
        actions.appendChild(rename);
        actions.appendChild(remove);
      } else {
        const add = document.createElement("button");
        add.type = "button";
        add.className = "mini-action";
        add.textContent = "+ В контакты";
        add.addEventListener("click", (event) => {
          event.stopPropagation();
          addMessagesContact(peer.uid);
        });
        actions.appendChild(add);
      }

      item.appendChild(top);
      item.appendChild(last);
      item.appendChild(actions);
      messagesContactList.appendChild(item);
    });

    if (previousScroll && messagesContactList.parentElement) {
      messagesContactList.parentElement.scrollTop = previousScroll;
    }
  }

  function updateMessagesChatHeader() {
    const peer = messagesPeerEntry(state.activeMessagesPeer);
    const hasPeer = Boolean(state.activeMessagesPeer && peer);
    if (messagesChatEmpty) {
      messagesChatEmpty.hidden = hasPeer;
    }
    if (messagesChatPanel) {
      messagesChatPanel.hidden = !hasPeer;
    }
    if (!hasPeer) {
      return;
    }
    messagesChatName.textContent = resolveDisplayName(peer.uid);
    messagesChatUid.textContent = peer.uid;
    const known = Boolean(getContact(peer.uid));
    messagesChatAddContact.hidden = known;
  }

  function renderMessagesThread() {
    if (!messagesThread) {
      return;
    }
    const previousTop = messagesThread.scrollTop;
    const wasNearBottom = messagesThread.scrollHeight - previousTop - messagesThread.clientHeight < 48;
    messagesThread.replaceChildren();
    if (state.messagesThreadLoading) {
      const stateEl = document.createElement("p");
      stateEl.className = "messages-thread-state";
      stateEl.textContent = "Загрузка переписки…";
      messagesThread.appendChild(stateEl);
      return;
    }
    if (state.messagesThreadRows.length === 0) {
      const stateEl = document.createElement("p");
      stateEl.className = "messages-thread-state";
      stateEl.textContent = "Пока нет сообщений. Отправьте эмодзи или мем.";
      messagesThread.appendChild(stateEl);
      return;
    }
    state.messagesThreadRows.forEach((share) => {
      messagesThread.appendChild(createMessageNode(share));
    });
    window.requestAnimationFrame(() => {
      if (wasNearBottom) {
        messagesThread.scrollTop = messagesThread.scrollHeight;
      } else {
        messagesThread.scrollTop = previousTop;
      }
    });
  }

  function renderMessagesReactionPicker(share) {
    const picker = document.createElement("div");
    picker.className = "messages-reaction-picker";
    const title = document.createElement("h4");
    title.textContent = "Реакция на мем";
    picker.appendChild(title);

    const grid = document.createElement("div");
    grid.className = "messages-emoji-grid";
    EMOJI_LIST.forEach((item) => {
      const button = renderEmojiItem(item);
      if (item.char === state.messagesReactionSelection) {
        button.classList.add("active");
        button.setAttribute("aria-pressed", "true");
      }
      button.addEventListener("click", () => setMessagesReaction(share, item.char));
      grid.appendChild(button);
    });
    picker.appendChild(grid);

    const footer = document.createElement("div");
    footer.className = "messages-reaction-footer";
    const status = document.createElement("span");
    status.className = "messages-reaction-status";
    status.textContent = state.messagesReactionSelection
      ? "Выбрано: " + messagesReactionSelection
      : (share.reaction_emoji ? "Текущая реакция: " + share.reaction_emoji : "Выберите эмодзи");
    footer.appendChild(status);

    const send = document.createElement("button");
    send.type = "button";
    send.className = "messages-reaction-send";
    send.textContent = state.messagesReactionSelection
      ? "Ответить " + state.messagesReactionSelection + " в чат"
      : "Сначала выберите эмодзи";
    send.disabled = !state.messagesReactionSelection || state.messagesSendBusy;
    send.addEventListener("click", () => {
      if (state.messagesReactionSelection) {
        sendEmojiReply(share, state.messagesReactionSelection);
      }
    });
    footer.appendChild(send);
    picker.appendChild(footer);
    return picker;
  }

  function createMessageNode(share) {
    const myUid = getDeviceId();
    const outgoing = share.from_uid === myUid;
    const row = document.createElement("div");
    row.className = "messages-msg-row" + (outgoing ? " outgoing" : "");

    const bubble = document.createElement("div");
    bubble.className = "messages-bubble";

    if (share.reply_to_id) {
      const note = document.createElement("span");
      note.className = "messages-reply-note";
      const replied = state.messagesThreadRows.find((item) => item.id === share.reply_to_id);
      note.textContent = replied && replied.msg_type !== "emoji"
        ? "Ответ на мем: " + ([replied.top_text, replied.bottom_text].filter(Boolean).join(" / ") || "seed #" + shortSeed(replied.seed))
        : "Ответ на мем";
      bubble.appendChild(note);
    }

    if (share.msg_type === "emoji") {
      const emoji = document.createElement("div");
      emoji.className = "messages-emoji-body";
      emoji.textContent = share.emoji || "🙂";
      bubble.appendChild(emoji);
    } else {
      const card = document.createElement("div");
      card.className = "messages-meme";

      const hasTop = String(share.top_text || "").trim() !== "";
      const hasBottom = String(share.bottom_text || "").trim() !== "";
      if (hasTop) {
        const top = document.createElement("div");
        top.className = "messages-meme-top";
        top.textContent = share.top_text;
        card.appendChild(top);
      }
      if (hasBottom) {
        const bottom = document.createElement("div");
        bottom.className = "messages-meme-bottom";
        bottom.textContent = share.bottom_text;
        card.appendChild(bottom);
      }
      if (!hasTop && !hasBottom) {
        const fallback = document.createElement("div");
        fallback.className = "messages-meme-bottom";
        fallback.textContent = "Мем · seed #" + shortSeed(share.seed);
        card.appendChild(fallback);
      }

      const modes = document.createElement("div");
      modes.className = "messages-meme-modes";
      const bgChip = document.createElement("span");
      bgChip.className = "messages-chip";
      bgChip.textContent = BG_LABELS[share.bg_mode] || share.bg_mode;
      const textChip = document.createElement("span");
      textChip.className = "messages-chip";
      textChip.textContent = TEXT_LABELS[share.text_mode] || share.text_mode;
      modes.appendChild(bgChip);
      modes.appendChild(textChip);
      card.appendChild(modes);

      const actions = document.createElement("div");
      actions.className = "messages-meme-actions";

      const open = document.createElement("button");
      open.type = "button";
      open.className = "primary";
      open.textContent = "Открыть мем";
      open.addEventListener("click", () => openMemeFromMessage(share));
      actions.appendChild(open);

      if (share.reaction_emoji) {
        const reaction = document.createElement("span");
        reaction.className = "messages-reaction";
        reaction.title = "Эмодзи-реакция";
        reaction.textContent = share.reaction_emoji;
        actions.appendChild(reaction);
      }

      if (!outgoing && share.id) {
        const reply = document.createElement("button");
        reply.type = "button";
        reply.textContent = share.reaction_emoji ? "Ответить эмодзи" : "Ответить эмодзи";
        reply.setAttribute("aria-pressed", String(state.messagesOpenReactionFor === share.id));
        reply.addEventListener("click", () => toggleMessagesReactionPicker(share));
        actions.appendChild(reply);
      }

      card.appendChild(actions);

      if (!outgoing && state.messagesOpenReactionFor === share.id) {
        card.appendChild(renderMessagesReactionPicker(share));
      }

      bubble.appendChild(card);
    }

    row.appendChild(bubble);
    const time = document.createElement("span");
    time.className = "messages-msg-time";
    time.textContent = formatWhen(share.created_at);
    row.appendChild(time);
    return row;
  }

  function renderMessagesEmojiQuick() {
    if (!messagesEmojiQuick) {
      return;
    }
    messagesEmojiQuick.replaceChildren();
    EMOJI_LIST.forEach((item) => {
      const button = renderEmojiItem(item);
      button.addEventListener("click", () => sendEmojiMessage(item.char));
      messagesEmojiQuick.appendChild(button);
    });
  }

  function scrollMessagesToBottom() {
    window.requestAnimationFrame(() => {
      if (messagesThread) {
        messagesThread.scrollTop = messagesThread.scrollHeight;
      }
    });
  }

  function updateOverviewAfterSent(share, peerUid) {
    if (!share || !peerUid) {
      return;
    }
    let peer = messagesPeerEntry(peerUid);
    if (!peer) {
      const contact = getContact(peerUid);
      peer = {
        uid: normalizeUid(peerUid),
        name: contact ? contact.name : defaultContactName(peerUid),
        isContact: Boolean(contact),
        unread: 0,
        last: null,
        lastTime: 0
      };
      state.messagesOverviewPeers.push(peer);
    }
    const time = messageTimestamp(share);
    if (!peer.last || time >= peer.lastTime) {
      peer.last = share;
      peer.lastTime = time;
    }
    peer.unread = 0;
    sortMessagesPeers();
    renderMessagesContacts();
    setUnreadBadge(messagesUnreadTotal());
  }

  async function loadMessagesOverview(force) {
    if (!messagesContactList || state.messagesOverviewLoading) {
      return;
    }
    if (!force && state.messagesOverviewPeers.length > 0) {
      renderMessagesContacts();
      return;
    }
    const token = state.messagesOverviewRequestId += 1;
    await ensureAuthSession().catch(() => {
    });
    const myUid = getDeviceId();
    state.messagesOverviewLoading = true;
    renderMessagesContacts();
    try {
      const results = await Promise.allSettled([
        backendAdapter.fetchDirectShares(myUid, 200),
        backendAdapter.fetchSentShares(myUid, 200)
      ]);
      if (token !== state.messagesOverviewRequestId) {
        return;
      }
      const incoming = results[0].status === "fulfilled" && Array.isArray(results[0].value) ? results[0].value : [];
      const outgoing = results[1].status === "fulfilled" && Array.isArray(results[1].value) ? results[1].value : [];
      const map = new Map();

      function ensurePeer(uid) {
        const value = normalizeUid(uid);
        if (!value || value === myUid) {
          return null;
        }
        if (map.has(value)) {
          return map.get(value);
        }
        const contact = getContact(value);
        const peer = {
          uid: value,
          name: contact ? contact.name : defaultContactName(value),
          isContact: Boolean(contact),
          unread: 0,
          last: null,
          lastTime: 0
        };
        map.set(value, peer);
        return peer;
      }

      state.contacts.forEach((contact) => {
        ensurePeer(contact.uid);
      });

      incoming.forEach((share) => {
        const peer = ensurePeer(share.from_uid);
        if (!peer) {
          return;
        }
        const time = messageTimestamp(share);
        if (!peer.last || time >= peer.lastTime) {
          peer.last = share;
          peer.lastTime = time;
        }
        if (!share.is_read) {
          peer.unread += 1;
        }
      });

      outgoing.forEach((share) => {
        const peer = map.get(normalizeUid(share.to_uid));
        if (!peer) {
          return;
        }
        const time = messageTimestamp(share);
        if (!peer.last || time >= peer.lastTime) {
          peer.last = share;
          peer.lastTime = time;
        }
      });

      state.messagesOverviewPeers = Array.from(map.values());
      state.contacts.forEach((contact) => {
        const peer = map.get(contact.uid);
        if (peer) {
          peer.isContact = true;
          peer.name = contact.name;
        }
      });
      sortMessagesPeers();
      state.messagesOverviewLoading = false;
      renderMessagesContacts();
      updateMessagesChatHeader();
      setUnreadBadge(messagesUnreadTotal());
    } catch (error) {
      if (token !== state.messagesOverviewRequestId) {
        return;
      }
      state.messagesOverviewLoading = false;
      renderMessagesContacts();
    }
  }

  async function openMessagesPage() {
    await ensureAuthSession().catch(() => {
    });
    if (messagesMyUid) {
      messagesMyUid.value = getDeviceId();
    }
    renderMessagesEmojiQuick();
    renderMessagesContacts();
    updateMessagesChatHeader();
    loadMessagesOverview(true);
    if (state.activeMessagesPeer) {
      loadMessagesThread(state.activeMessagesPeer);
    }
  }

  function showMessagesList() {
    messagesPage.classList.remove("chat-open");
    updateMessagesChatHeader();
  }

  async function loadMessagesThread(peerUid) {
    const peer = normalizeUid(peerUid);
    if (!peer) {
      return;
    }
    const token = state.messagesThreadRequestId += 1;
    await ensureAuthSession().catch(() => {
    });
    const myUid = getDeviceId();
    state.messagesThreadLoading = true;
    state.messagesThreadRows = [];
    state.messagesOpenReactionFor = "";
    state.messagesReactionSelection = "";
    renderMessagesThread();
    try {
      const rows = await backendAdapter.fetchConversation(myUid, peer, MESSAGES_HISTORY_LIMIT);
      if (token !== state.messagesThreadRequestId || state.activeMessagesPeer !== peer) {
        return;
      }
      state.messagesThreadRows = Array.isArray(rows) ? rows : [];
      state.messagesThreadLoading = false;
      renderMessagesThread();
      scrollMessagesToBottom();

      const unreadRows = state.messagesThreadRows.filter((share) => share.to_uid === myUid && !share.is_read);
      if (unreadRows.length > 0) {
        backendAdapter.markConversationRead(peer).then((ok) => {
          if (!ok || token !== state.messagesThreadRequestId) {
            return;
          }
          unreadRows.forEach((share) => {
            share.is_read = true;
          });
          const entry = messagesPeerEntry(peer);
          if (entry) {
            entry.unread = 0;
            renderMessagesContacts();
          }
          refreshInboxBadge();
        }).catch(() => {
        });
      }
    } catch (error) {
      if (token !== state.messagesThreadRequestId || state.activeMessagesPeer !== peer) {
        return;
      }
      state.messagesThreadLoading = false;
      state.messagesThreadRows = [];
      renderMessagesThreadState("Не удалось загрузить переписку. Проверьте сеть.");
    }
  }

  function selectMessagesPeer(uid) {
    const peer = normalizeUid(uid);
    if (!peer) {
      return;
    }
    state.activeMessagesPeer = peer;
    messagesPage.classList.add("chat-open");
    state.messagesOpenReactionFor = "";
    state.messagesReactionSelection = "";
    renderMessagesContacts();
    updateMessagesChatHeader();
    loadMessagesThread(peer);
  }

  async function sendEmojiMessage(char) {
    const emoji = String(char == null ? "" : char);
    if (!emoji || !state.activeMessagesPeer || state.messagesSendBusy) {
      return;
    }
    const peer = state.activeMessagesPeer;
    state.messagesSendBusy = true;
    try {
      const created = await backendAdapter.postDirectShare({
        from_uid: getDeviceId(),
        to_uid: peer,
        msg_type: "emoji",
        emoji
      });
      if (!created) {
        throw new Error("empty response");
      }
      state.messagesThreadRows.push(created);
      renderMessagesThread();
      scrollMessagesToBottom();
      updateOverviewAfterSent(created, peer);
      showToast("Эмодзи отправлено");
    } catch (error) {
      showToast("Не удалось отправить эмодзи");
    } finally {
      state.messagesSendBusy = false;
    }
  }

  function currentMemeSharePayload() {
    if (!state.currentSeed || state.emptyMode) {
      return null;
    }
    const entry = state.cards[state.activeIndex];
    const override = entry && entry.override ? entry.override : null;
    const source = override
      ? { top: String(override.top == null ? "" : override.top), bottom: String(override.bottom == null ? "" : override.bottom) }
      : getMemeText(state.currentSeed);
    const bg = override ? normalizeBgMode(override.bg) : state.backgroundMode;
    const pos = override ? deriveTextPos(source.top, source.bottom) : state.textLines;
    return {
      seed: state.currentSeed,
      bg_mode: bg,
      text_mode: state.mode,
      text_pos: pos,
      top_text: pos === "bottom" ? "" : normalizeCaption(source.top),
      bottom_text: pos === "top" ? "" : normalizeCaption(source.bottom)
    };
  }

  async function sendCurrentMemeFromMessages() {
    if (!state.activeMessagesPeer || state.messagesSendBusy) {
      return;
    }
    const payload = currentMemeSharePayload();
    if (!payload) {
      showToast("Нет активного мема в генераторе");
      return;
    }
    const peer = state.activeMessagesPeer;
    state.messagesSendBusy = true;
    messagesSendMeme.disabled = true;
    try {
      const created = await backendAdapter.postDirectShare(Object.assign({
        from_uid: getDeviceId(),
        to_uid: peer,
        msg_type: "meme"
      }, payload));
      if (!created) {
        throw new Error("empty response");
      }
      state.messagesThreadRows.push(created);
      renderMessagesThread();
      scrollMessagesToBottom();
      updateOverviewAfterSent(created, peer);
      showToast("Мем отправлен");
    } catch (error) {
      showToast("Не удалось отправить мем");
    } finally {
      state.messagesSendBusy = false;
      messagesSendMeme.disabled = false;
    }
  }

  async function sendEmojiReply(share, char) {
    if (!share || !state.activeMessagesPeer || state.messagesSendBusy) {
      return;
    }
    const emoji = String(char == null ? "" : char);
    if (!emoji) {
      return;
    }
    const peer = state.activeMessagesPeer;
    state.messagesSendBusy = true;
    renderMessagesThread();
    try {
      const created = await backendAdapter.postDirectShare({
        from_uid: getDeviceId(),
        to_uid: peer,
        msg_type: "emoji",
        emoji,
        reply_to_id: share.id || null
      });
      if (!created) {
        throw new Error("empty response");
      }
      state.messagesThreadRows.push(created);
      state.messagesOpenReactionFor = "";
      state.messagesReactionSelection = "";
      renderMessagesThread();
      scrollMessagesToBottom();
      updateOverviewAfterSent(created, peer);
      showToast("Эмодзи-ответ отправлен");
    } catch (error) {
      showToast("Не удалось отправить ответ");
    } finally {
      state.messagesSendBusy = false;
      renderMessagesThread();
    }
  }

  async function setMessagesReaction(share, char) {
    if (!share || !share.id || !state.activeMessagesPeer) {
      return;
    }
    const emoji = String(char == null ? "" : char);
    const previous = share.reaction_emoji || "";
    state.messagesReactionSelection = emoji;
    share.reaction_emoji = emoji;
    renderMessagesThread();
    try {
      const ok = await backendAdapter.updateDirectShareReaction(share.id, emoji);
      if (!ok) {
        throw new Error("reaction failed");
      }
      showToast("Реакция обновлена");
    } catch (error) {
      share.reaction_emoji = previous;
      state.messagesReactionSelection = previous;
      renderMessagesThread();
      showToast("Не удалось обновить реакцию");
    }
  }

  function toggleMessagesReactionPicker(share) {
    if (!share || !share.id) {
      return;
    }
    if (state.messagesOpenReactionFor === share.id) {
      state.messagesOpenReactionFor = "";
      state.messagesReactionSelection = "";
    } else {
      state.messagesOpenReactionFor = share.id;
      state.messagesReactionSelection = share.reaction_emoji || "";
    }
    renderMessagesThread();
  }

  function openMemeFromMessage(share) {
    if (!share || share.msg_type === "emoji") {
      return;
    }
    const seed = canonicalSeed(share.seed);
    if (seed === null) {
      showToast("В этом меме некорректный seed");
      return;
    }
    const bg = normalizeBgMode(share.bg_mode);
    const textMode = normalizeTextMode(share.text_mode);
    const pos = normalizeTextPos(share.text_pos, share.top_text, share.bottom_text);

    state.backgroundMode = bg;
    state.mode = textMode;
    state.textLines = pos;
    if (textMode === "grammar" || textMode === "tatoeba") {
      state.textSource = textMode;
    } else if (textMode === "dict" && (state.textSource === "grammar" || state.textSource === "tatoeba")) {
      state.textSource = state.dictIsCustom ? "custom" : "dict";
    }
    safeStorage.set(STORAGE_BG_MODE, bg);
    safeStorage.set(STORAGE_TEXT_MODE, textMode);
    safeStorage.set(STORAGE_TEXT_SOURCE, state.textSource);
    safeStorage.set(STORAGE_TEXT_LINES, pos);
    backgroundModeSelect.value = bg;
    updateModeUI();
    updateTextSourceUI();
    updateLinesUI();

    state.incomingOverride = {
      id: String(share.id || seed),
      seed,
      bg,
      top: String(share.top_text == null ? "" : share.top_text),
      bottom: String(share.bottom_text == null ? "" : share.bottom_text)
    };

    if (state.onlyLiked) {
      state.onlyLiked = false;
      updateLikedFilterUI();
    }
    switchTab("generator", { skipLoad: true });
    resetFeed(seed);
    showToast("Мем открыт в Генераторе");
  }

  function addMessagesContact(uid) {
    const value = normalizeUid(uid);
    if (!value) {
      return;
    }
    if (!isSafeUid(value)) {
      showToast(getContact(value) ? "Неверный формат UID, обновите контакт" : uidValidationMessage(value));
      return;
    }
    if (value === getDeviceId()) {
      showToast("Это ваш собственный UID");
      return;
    }
    upsertContact(value);
    const peer = messagesPeerEntry(value);
    if (peer) {
      const contact = getContact(value);
      peer.isContact = true;
      peer.name = contact ? contact.name : peer.name;
    }
    renderMessagesContacts();
    renderDirectTargets(directShareUid.value);
    updateMessagesChatHeader();
    showToast("Контакт добавлен");
  }

  function renameMessagesContact(peer) {
    if (!peer) {
      return;
    }
    const current = getContact(peer.uid);
    const next = window.prompt("Новое имя для контакта", (current && current.name) || resolveDisplayName(peer.uid));
    if (next === null) {
      return;
    }
    const clean = next.trim().slice(0, 40) || defaultContactName(peer.uid);
    upsertContact(peer.uid, clean);
    if (current) {
      current.name = clean;
    }
    const entry = messagesPeerEntry(peer.uid);
    if (entry) {
      entry.name = clean;
      entry.isContact = true;
    }
    renderMessagesContacts();
    renderDirectTargets(directShareUid.value);
    updateMessagesChatHeader();
    showToast("Имя обновлено");
  }

  function deleteMessagesContact(peer) {
    if (!peer) {
      return;
    }
    if (!window.confirm("Удалить контакт «" + resolveDisplayName(peer.uid) + "»?")) {
      return;
    }
    removeContact(peer.uid);
    const entry = messagesPeerEntry(peer.uid);
    if (entry) {
      entry.isContact = false;
      entry.name = defaultContactName(peer.uid);
    }
    renderMessagesContacts();
    renderDirectTargets(directShareUid.value);
    updateMessagesChatHeader();
    loadMessagesOverview(true);
    showToast("Контакт удалён");
  }

  function submitMessagesContact(event) {
    event.preventDefault();
    const uid = normalizeUid(messagesContactUid.value);
    const name = messagesContactName.value.trim();
    const uidError = uidValidationMessage(uid);
    if (uidError) {
      showToast(uidError);
      messagesContactUid.focus();
      return;
    }
    if (uid === getDeviceId()) {
      showToast("Это ваш собственный UID");
      messagesContactUid.focus();
      return;
    }
    upsertContact(uid, name);
    messagesContactUid.value = "";
    messagesContactName.value = "";
    const peer = messagesPeerEntry(uid);
    if (peer) {
      const contact = getContact(uid);
      peer.isContact = true;
      peer.name = contact ? contact.name : peer.name;
    }
    renderMessagesContacts();
    renderDirectTargets(directShareUid.value);
    updateMessagesChatHeader();
    showToast("Контакт сохранён");
  }

  async function copyMyUidValue() {
    const copied = await copyText(getDeviceId());
    showToast(copied ? "Ваш UID скопирован" : "Не удалось скопировать UID");
  }

  async function shareMyUidValue() {
    const myDeviceId = getDeviceId();
    const payload = { title: "Мой UID в Вавилонских мемах", text: myDeviceId };
    if (isNativePlatform()) {
      const share = nativePlugin("Share");
      if (share) {
        try {
          await share.share(payload);
          showToast("UID отправлен");
          return;
        } catch (error) {
          const message = String(error && error.message ? error.message : error || "").toLowerCase();
          if (message.indexOf("cancel") >= 0 || message.indexOf("отмен") >= 0) {
            showToast("Шаринг отменён");
            return;
          }
        }
      }
    }
    if (typeof navigator.share === "function") {
      try {
        await navigator.share(payload);
        showToast("UID отправлен");
        return;
      } catch (error) {
        if (error && error.name === "AbortError") {
          showToast("Шаринг отменён");
          return;
        }
      }
    }
    const copied = await copyText(myDeviceId);
    showToast(copied ? "Ваш UID скопирован" : "Не удалось скопировать UID");
  }

  function openComments(meme, onCountChange) {
    const id = String(meme && meme.id ? meme.id : "");
    if (!id) {
      return;
    }
    state.commentsContext = {
      id,
      count: statsCount(meme.comments_count),
      onCountChange: typeof onCountChange === "function" ? onCountChange : null
    };
    commentsCountLabel.textContent = String(state.commentsContext.count);
    commentsList.replaceChildren();
    commentsEmpty.hidden = true;
    commentInput.value = "";
    commentsBackdrop.hidden = false;
    commentsSheet.hidden = false;
    closeFilters();
    state.commentsRequestId += 1;
    loadComments(state.commentsRequestId);
  }

  function closeComments() {
    state.commentsRequestId += 1;
    state.commentsContext = null;
    commentsBackdrop.hidden = true;
    commentsSheet.hidden = true;
    commentInput.value = "";
  }

  function createCommentNode(comment) {
    const item = document.createElement("div");
    item.className = "comment-item";

    const meta = document.createElement("div");
    meta.className = "comment-meta";
    const author = document.createElement("span");
    author.className = "comment-author";
    author.textContent = resolveDisplayName(comment.device_id);
    const when = document.createElement("span");
    when.className = "comment-when";
    when.textContent = formatWhen(comment.created_at);
    meta.appendChild(author);
    meta.appendChild(when);

    const text = document.createElement("div");
    text.className = "comment-text";
    text.textContent = comment.text;

    item.appendChild(meta);
    item.appendChild(text);
    return item;
  }

  function renderComments(list) {
    commentsList.replaceChildren();
    commentsEmpty.hidden = list.length > 0;
    commentsEmpty.textContent = "Пока нет комментариев. Будьте первым.";
    list.forEach((comment) => {
      commentsList.appendChild(createCommentNode(comment));
    });
  }

  async function loadComments(token) {
    const context = state.commentsContext;
    if (!context) {
      return;
    }
    const loading = document.createElement("p");
    loading.className = "comments-empty";
    loading.textContent = "Загрузка…";
    commentsList.replaceChildren(loading);
    commentsEmpty.hidden = true;

    try {
      const list = await backendAdapter.fetchComments(context.id);
      if (token !== state.commentsRequestId || state.commentsContext !== context) {
        return;
      }
      renderComments(list);
    } catch (error) {
      if (token !== state.commentsRequestId || state.commentsContext !== context) {
        return;
      }
      commentsList.replaceChildren();
      commentsEmpty.textContent = "Не удалось загрузить комментарии";
      commentsEmpty.hidden = false;
    }
  }

  async function submitComment(event) {
    event.preventDefault();
    const context = state.commentsContext;
    if (!context || state.commentsBusy) {
      return;
    }
    const text = commentInput.value.trim();
    if (!text) {
      commentInput.focus();
      return;
    }
    if (text.length > 500) {
      showToast("Комментарий не длиннее 500 символов");
      return;
    }

    state.commentsBusy = true;
    commentSend.disabled = true;
    try {
      const created = await backendAdapter.postComment({
        meme_id: context.id,
        device_id: getDeviceId(),
        text
      });
      context.count = statsCount(context.count) + 1;
      if (typeof context.onCountChange === "function") {
        context.onCountChange(context.count);
      }
      const patch = backendAdapter.updateMeme(context.id, { comments_count: context.count })
        .then(() => true)
        .catch(() => false);
      if (state.commentsContext !== context) {
        await patch;
        return;
      }
      commentsCountLabel.textContent = String(context.count);
      commentInput.value = "";
      commentsEmpty.hidden = true;
      const first = commentsList.firstElementChild;
      if (first && first.classList.contains("comments-empty")) {
        commentsList.replaceChildren();
      }
      commentsList.prepend(createCommentNode(created));
      showToast("Комментарий добавлен");

      if (!(await patch)) {
        showToast("Комментарий добавлен, но счётчик не синхронизирован");
      }
    } catch (error) {
      showToast("Не удалось отправить комментарий");
    } finally {
      state.commentsBusy = false;
      commentSend.disabled = false;
    }
  }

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
      refreshInboxBadge();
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
    closeFilters();
    openDialog(shareDialog);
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

  /* ============ STATS UI ============ */

  function formatPercent(value) {
    const number = Number(value);
    return (Number.isFinite(number) ? number : 0).toFixed(4) + "%";
  }

  function makeStatsElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) {
      element.className = className;
    }
    if (text != null) {
      element.textContent = String(text);
    }
    return element;
  }

  function globalCount(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) {
      return 0;
    }
    return Math.floor(number);
  }

  function formatClock(timestamp) {
    try {
      return new Date(timestamp).toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
      });
    } catch (error) {
      return "";
    }
  }

  function readNicknameCache() {
    const raw = safeStorage.get(STORAGE_NICKNAME);
    if (!raw) {
      return { uid: "", nickname: "" };
    }
    try {
      const parsed = JSON.parse(raw);
      return {
        uid: normalizeUid(parsed && parsed.uid),
        nickname: String(parsed && parsed.nickname == null ? "" : parsed.nickname).slice(0, 20)
      };
    } catch (error) {
      return { uid: "", nickname: "" };
    }
  }

  function writeNicknameCache(nickname, uidValue) {
    const uid = normalizeUid(uidValue || getDeviceId());
    safeStorage.set(STORAGE_NICKNAME, JSON.stringify({
      uid,
      nickname: String(nickname == null ? "" : nickname).slice(0, 20)
    }));
  }

  function cachedNicknameForCurrentUid() {
    const uid = normalizeUid(getDeviceId());
    const cache = readNicknameCache();
    if (!cache.nickname) {
      return "";
    }
    if (cache.uid && uid && cache.uid !== uid) {
      return "";
    }
    return cache.nickname;
  }

  function renderStatsProfile() {
    const uid = normalizeUid(getDeviceId());
    statsProfileTag.textContent = uid ? "#" + uid.slice(-4) : "#—";
    if (!state.statsNicknameDirty) {
      statsNicknameInput.value = cachedNicknameForCurrentUid();
    }
  }

  function clearNicknameError() {
    if (state.statsNicknameErrorTimer) {
      window.clearTimeout(state.statsNicknameErrorTimer);
      state.statsNicknameErrorTimer = 0;
    }
    statsNicknameError.hidden = true;
    statsNicknameError.textContent = "";
    statsNicknameInput.classList.remove("invalid");
  }

  function showNicknameError(message) {
    if (state.statsNicknameErrorTimer) {
      window.clearTimeout(state.statsNicknameErrorTimer);
    }
    statsNicknameError.textContent = String(message);
    statsNicknameError.hidden = false;
    statsNicknameInput.classList.add("invalid");
    state.statsNicknameErrorTimer = window.setTimeout(() => {
      state.statsNicknameErrorTimer = 0;
      statsNicknameError.hidden = true;
      statsNicknameError.textContent = "";
      statsNicknameInput.classList.remove("invalid");
    }, 4200);
  }

  function appendStatsRow(parent, label, value) {
    const row = makeStatsElement("div", "stats-row");
    row.appendChild(makeStatsElement("span", "", label));
    row.appendChild(makeStatsElement("strong", "", value));
    parent.appendChild(row);
    return row;
  }

  function appendStatsModeGrid(parent, values, percents) {
    const grid = makeStatsElement("div", "stats-mode-grid");
    Array.from(values).forEach((value) => {
      const row = makeStatsElement("div", "stats-mode");
      row.appendChild(makeStatsElement(
        "span",
        "",
        BG_LABELS[value] || TEXT_LABELS[value] || value
      ));
      row.appendChild(makeStatsElement("span", "", formatPercent(percents[value])));
      grid.appendChild(row);
    });
    parent.appendChild(grid);
  }

  async function renderStats() {
    const stats = await backendAdapter.getStats(state.currentSeed || "");
    const currentLabel = state.currentSeed ? "#" + shortSeed(state.currentSeed) : "—";

    statsSource.textContent = "Локально · мгновенно";
    statsContent.textContent = "";

    const summary = makeStatsElement("div", "stats-block");
    appendStatsRow(summary, "Всего просмотрено мемов", String(stats.totalViews));
    appendStatsRow(summary, "Уникальных в сессии", String(stats.uniqueViews));
    appendStatsRow(summary, "Лайкнуто от просмотренных", stats.likes + " (" + formatPercent(stats.likePercent) + ")");
    appendStatsRow(summary, "Скачано от просмотренных", stats.downloads + " (" + formatPercent(stats.downloadPercent) + ")");
    appendStatsRow(summary, "Поделено от просмотренных", stats.shares + " (" + formatPercent(stats.sharePercent) + ")");
    statsContent.appendChild(summary);

    const current = makeStatsElement("div", "stats-block stats-current");
    current.appendChild(makeStatsElement("h3", "", "Текущий мем " + currentLabel));
    appendStatsRow(current, "Просмотров", String(stats.current.views));
    appendStatsRow(current, "Лайков", String(stats.current.likes));
    appendStatsRow(current, "Лайков от просмотров мема", formatPercent(stats.current.likePercent));
    statsContent.appendChild(current);

    const bgBlock = makeStatsElement("div", "stats-block");
    bgBlock.appendChild(makeStatsElement("h3", "", "Фон · % от всех просмотров"));
    appendStatsModeGrid(bgBlock, BG_MODES, stats.bgPercents);
    statsContent.appendChild(bgBlock);

    const textBlock = makeStatsElement("div", "stats-block");
    textBlock.appendChild(makeStatsElement("h3", "", "Текст · % от всех просмотров"));
    appendStatsModeGrid(textBlock, TEXT_MODES, stats.textPercents);
    statsContent.appendChild(textBlock);
  }

  function setStatsTab(tab) {
    state.statsTab = tab === "world" ? "world" : "mine";
    const mine = state.statsTab === "mine";
    statsTabMine.classList.toggle("active", mine);
    statsTabWorld.classList.toggle("active", !mine);
    statsTabMine.setAttribute("aria-selected", String(mine));
    statsTabWorld.setAttribute("aria-selected", String(!mine));
    statsMinePanel.hidden = !mine;
    statsWorldPanel.hidden = mine;
    if (!mine) {
      void loadGlobalStats(false);
    }
  }

  function updateGlobalRefreshButton() {
    const left = Math.ceil((state.globalRefreshCooldownUntil - Date.now()) / 1000);
    if (left > 0) {
      statsWorldRefresh.disabled = true;
      statsWorldRefresh.textContent = "Обновить (" + left + ")";
    } else {
      statsWorldRefresh.disabled = false;
      statsWorldRefresh.textContent = "Обновить";
    }
  }

  function startGlobalCooldown() {
    updateGlobalRefreshButton();
    if (state.globalCooldownTimer) {
      return;
    }
    state.globalCooldownTimer = window.setInterval(() => {
      const left = Math.ceil((state.globalRefreshCooldownUntil - Date.now()) / 1000);
      if (left <= 0) {
        window.clearInterval(state.globalCooldownTimer);
        state.globalCooldownTimer = 0;
      }
      updateGlobalRefreshButton();
    }, 1000);
  }

  function renderGlobalEmpty(message) {
    statsWorldContent.textContent = "";
    statsWorldContent.appendChild(makeStatsElement("p", "stats-empty", message));
  }

  function renderGlobalStats() {
    const data = state.globalStatsData && typeof state.globalStatsData === "object" ? state.globalStatsData : null;
    statsWorldContent.textContent = "";
    if (!data) {
      renderGlobalEmpty("Пока нет глобальной статистики. Нажмите «Обновить».");
      return;
    }

    const totals = data.totals && typeof data.totals === "object" ? data.totals : {};
    const totalUsers = globalCount(totals.total_users);
    const totalGenerated = globalCount(totals.total_generated);
    const totalLiked = globalCount(totals.total_liked);
    const totalDownloaded = globalCount(totals.total_downloaded);
    const totalShared = globalCount(totals.total_shared);
    const likedPercent = totalGenerated > 0 ? formatPercent((totalLiked / totalGenerated) * 100) : formatPercent(0);

    const summary = makeStatsElement("div", "stats-block");
    summary.appendChild(makeStatsElement("h3", "", "Общие показатели"));
    appendStatsRow(summary, "Всего пользователей", String(totalUsers));
    appendStatsRow(summary, "Всего мемов (сгенерировано)", String(totalGenerated));
    appendStatsRow(summary, "Лайков (от мемов)", totalLiked + " (" + likedPercent + ")");
    appendStatsRow(summary, "Скачиваний", String(totalDownloaded));
    appendStatsRow(summary, "Репостов", String(totalShared));
    statsWorldContent.appendChild(summary);

    const categories = data.categories && typeof data.categories === "object" ? data.categories : {};
    const categoryKeys = STATS_CATEGORY_KEYS.slice();
    Object.keys(categories)
      .filter((key) => typeof key === "string" && key.length > 0 && key.length <= 32 && categoryKeys.indexOf(key) === -1)
      .sort()
      .forEach((key) => categoryKeys.push(key));

    const categoriesBlock = makeStatsElement("div", "stats-block");
    categoriesBlock.appendChild(makeStatsElement("h3", "", "Категории"));
    categoryKeys.forEach((key) => {
      const label = STATS_CATEGORY_LABELS[key] || key;
      appendStatsRow(categoriesBlock, label, String(globalCount(categories[key])));
    });
    statsWorldContent.appendChild(categoriesBlock);

    const topBlock = makeStatsElement("div", "stats-block");
    topBlock.appendChild(makeStatsElement("h3", "", "Топ-15 активных"));
    const topUsers = Array.isArray(data.top_users) ? data.top_users.slice(0, 15) : [];
    if (topUsers.length === 0) {
      topBlock.appendChild(makeStatsElement("p", "stats-empty", "Пока нет участников в топе."));
    } else {
      const list = makeStatsElement("div", "stats-top");
      topUsers.forEach((entry, index) => {
        const user = entry && typeof entry === "object" ? entry : {};
        const row = makeStatsElement("div", "stats-top-row" + (user.is_me === true ? " is-me" : ""));
        row.appendChild(makeStatsElement("span", "stats-top-rank", String(index + 1)));

        const main = makeStatsElement("div", "stats-top-main");
        const nameRow = makeStatsElement("div", "stats-top-name");
        const nickname = String(user.nickname == null ? "" : user.nickname).trim() || "Аноним";
        nameRow.appendChild(makeStatsElement("span", "stats-top-nick", nickname));
        const tag = String(user.tag == null ? "" : user.tag).trim();
        if (tag) {
          nameRow.appendChild(makeStatsElement("span", "stats-top-tag", "#" + tag));
        }
        main.appendChild(nameRow);

        const counts = makeStatsElement("div", "stats-top-counts");
        [
          ["Мемы", user.generated_count],
          ["Лайки", user.liked_count],
          ["Скач.", user.downloaded_count],
          ["Репосты", user.shared_count]
        ].forEach((pair) => {
          const cell = makeStatsElement("span", "stats-top-count");
          cell.appendChild(makeStatsElement("strong", "", String(globalCount(pair[1]))));
          cell.appendChild(makeStatsElement("span", "", pair[0]));
          counts.appendChild(cell);
        });
        main.appendChild(counts);
        row.appendChild(main);
        list.appendChild(row);
      });
      topBlock.appendChild(list);
    }
    statsWorldContent.appendChild(topBlock);
  }

  async function loadGlobalStats(force, manual) {
    if (state.globalStatsLoading) {
      return;
    }
    const now = Date.now();
    if (manual) {
      const left = Math.ceil((state.globalRefreshCooldownUntil - now) / 1000);
      if (left > 0) {
        showToast("Обновить можно через " + left + " с");
        return;
      }
      state.globalRefreshCooldownUntil = now + GLOBAL_STATS_REFRESH_COOLDOWN_MS;
      startGlobalCooldown();
    }

    state.globalStatsLoading = true;
    if (!state.globalStatsData) {
      statsWorldStatus.textContent = "Загружаем…";
      renderGlobalEmpty("Загружаем мировую статистику…");
    }

    const result = await backendAdapter.getGlobalStats(Boolean(force));
    state.globalStatsLoading = false;

    if (result.ok) {
      state.globalStatsData = result.data;
      state.globalStatsAt = result.at || Date.now();
      renderGlobalStats();
      const me = result.data && result.data.me && typeof result.data.me === "object" ? result.data.me : {};
      if (!state.statsNicknameDirty && (me.nickname === null || typeof me.nickname === "string")) {
        writeNicknameCache(me.nickname || "");
        statsNicknameInput.value = cachedNicknameForCurrentUid();
      }
      renderStatsProfile();
      statsWorldStatus.textContent = result.cached
        ? "Кэш · обновлено " + formatClock(state.globalStatsAt)
        : "Обновлено " + formatClock(state.globalStatsAt);
      return;
    }

    if (result.reason === "rate_limited") {
      statsWorldStatus.textContent = "Слишком часто, попробуйте позже";
      if (!state.globalStatsData) {
        renderGlobalEmpty("Лимит запросов. Повторите через минуту.");
      }
      return;
    }
    if (result.reason === "busy") {
      return;
    }
    statsWorldStatus.textContent = "Не удалось загрузить";
    if (!state.globalStatsData) {
      renderGlobalEmpty("Проверьте связь и нажмите «Обновить».");
    }
  }

  async function refreshStatsIdentity() {
    try {
      await ensureAuthSession();
    } catch (error) {
    }
    renderStatsProfile();
  }

  async function openStatsDialog() {
    closeFilters();
    state.statsNicknameDirty = false;
    clearNicknameError();
    renderStatsProfile();
    setStatsTab("mine");
    await renderStats();
    openDialog(statsDialog);
    void refreshStatsIdentity();
    void loadGlobalStats(false);
  }

  async function handleSaveNickname() {
    const value = String(statsNicknameInput.value == null ? "" : statsNicknameInput.value).trim();
    if (value && !NICKNAME_RE.test(value)) {
      const message = "Ник: 2–20 символов — буквы, цифры, пробел или _";
      showNicknameError(message);
      showToast(message);
      return;
    }

    statsNicknameSave.disabled = true;
    const previousLabel = statsNicknameSave.textContent;
    statsNicknameSave.textContent = "Сохраняем…";
    const result = await backendAdapter.saveStatsNickname(value);
    statsNicknameSave.disabled = false;
    statsNicknameSave.textContent = previousLabel;

    if (result.ok) {
      writeNicknameCache(value);
      state.statsNicknameDirty = false;
      statsNicknameInput.value = value;
      clearNicknameError();
      showToast(value ? "Ник сохранён" : "Ник сброшен: Аноним");
      state.globalStatsData = null;
      state.globalStatsAt = 0;
      backendAdapter.invalidateGlobalStats();
      if (state.statsTab === "world") {
        void loadGlobalStats(false);
      }
      return;
    }
    if (result.reason === "rate_limited") {
      showToast("Слишком часто. Ник не сохранён, попробуйте позже.");
      return;
    }
    if (result.reason === "busy") {
      showToast("Синхронизация уже идёт, повторите через секунду.");
      return;
    }
    if (result.reason === "invalid_nickname") {
      showNicknameError("Ник не подходит по формату");
      showToast("Ник не подходит по формату");
      return;
    }
    showToast("Не удалось сохранить ник. Проверьте связь.");
  }

  async function resetStatistics() {
    await backendAdapter.resetStats();
    await renderStats();
    showToast("Статистика сброшена");
  }

  /* ============ ACTIONS ============ */

  function setMode(nextMode) {
    if (!TEXT_MODES.has(nextMode) || nextMode === state.mode) {
      closeFilters();
      return;
    }
    state.mode = nextMode;
    safeStorage.set(STORAGE_TEXT_MODE, state.mode);
    clearIncomingOverride();
    updateModeUI();
    redrawAllCards();
    updateHash();
    closeFilters();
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
    closeFilters();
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
      closeFilters();
      return;
    }
    state.backgroundMode = requested;
    backgroundModeSelect.value = requested;
    safeStorage.set(STORAGE_BG_MODE, requested);
    clearIncomingOverride();
    redrawAllCards();
    updateHash();
    closeFilters();
    const option = backgroundModeSelect.options[backgroundModeSelect.selectedIndex];
    showToast("Фон: " + (option ? option.textContent : requested));
  }

  function setTextLines(nextLines) {
    if (!TEXT_LINES.has(nextLines)) {
      nextLines = "both";
    }
    if (nextLines === state.textLines) {
      closeFilters();
      return;
    }
    state.textLines = nextLines;
    safeStorage.set(STORAGE_TEXT_LINES, state.textLines);
    clearIncomingOverride();
    updateLinesUI();
    redrawAllCards();
    closeFilters();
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

  function setOnlyLiked(value) {
    if (state.onlyLiked === value) {
      closeFilters();
      return;
    }
    state.onlyLiked = value;
    state.likedOrder = getLikedOrder();
    updateLikedFilterUI();
    resetFeed(state.currentSeed);
    closeFilters();
    showToast(value ? "Только лайкнутые" : "Показаны все мемы");
  }

  function toggleLike() {
    if (state.emptyMode || state.cards.length === 0 || !state.currentSeed) {
      return;
    }
    const wasLiked = state.likedSeeds.has(state.currentSeed);
    if (wasLiked) {
      state.likedSeeds.delete(state.currentSeed);
    } else {
      state.likedSeeds.add(state.currentSeed);
    }
    saveLikes();
    state.likedOrder = getLikedOrder();
    updateCurrentUI();
    backendAdapter.recordAction(wasLiked ? "unlike" : "like", state.currentSeed);

    likeButton.classList.remove("pop");
    void likeButton.offsetWidth;
    likeButton.classList.add("pop");
    window.setTimeout(() => likeButton.classList.remove("pop"), 360);

    showToast(wasLiked ? "Убрано из лайкнутых" : "Сохранено в лайкнутые");

    if (state.onlyLiked && wasLiked) {
      resetFeed(state.currentSeed);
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
      ? ["override", String(entry.seed), top, bottom, textPos, bg, state.wordsTop, state.wordsBottom].join("\u0001")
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
          state.wordsBottom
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
    closeFilters();
    showToast("Новый seed: #" + shortSeed(state.currentSeed));
  }

  /* ============ FILTERS PANEL ============ */

  function setFilters(open) {
    app.classList.toggle("filters-open", open);
    filtersToggle.setAttribute("aria-expanded", String(open));
    if (!open) {
      setWordsPanel(false);
    }
  }

  function closeFilters() {
    setFilters(false);
  }

  function setWordsPanel(open) {
    if (!app || !wordsToggle) {
      return;
    }
    app.classList.toggle("words-open", open);
    wordsToggle.setAttribute("aria-expanded", String(open));
  }

  /* ============ DIALOGS ============ */

  function openDialog(dialog) {
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else {
      dialog.setAttribute("open", "");
    }
  }

  function closeDialog(dialog) {
    if (typeof dialog.close === "function" && dialog.open) {
      dialog.close();
    } else {
      dialog.removeAttribute("open");
    }
  }

  function closeTopLayer() {
    if (!imageOverlay.hidden) {
      imageOverlay.hidden = true;
      overlayImage.removeAttribute("src");
      return true;
    }
    if (!commentsSheet.hidden) {
      closeComments();
      return true;
    }
    const dialogs = [shareDialog, seedDialog, statsDialog, dictDialog];
    for (let index = 0; index < dialogs.length; index += 1) {
      if (dialogs[index].open) {
        closeDialog(dialogs[index]);
        return true;
      }
    }
    if (app.classList.contains("words-open")) {
      setWordsPanel(false);
      return true;
    }
    if (app.classList.contains("filters-open")) {
      closeFilters();
      return true;
    }
    return false;
  }

  function openSeedDialog() {
    if (!state.currentSeed) {
      return;
    }
    seedInput.value = state.currentSeed;
    seedError.hidden = true;
    seedInput.classList.remove("invalid");
    openDialog(seedDialog);
    window.setTimeout(() => {
      seedInput.focus();
      seedInput.select();
    }, 40);
  }

  function closeSeedDialog() {
    closeDialog(seedDialog);
    feed.focus({ preventScroll: true });
  }

  async function jumpToSeed(value) {
    const decoded = value && typeof value === "object"
      ? value
      : await backendAdapter.decodeShareSeed(value);
    if (!decoded) {
      return false;
    }
    const seed = canonicalSeed(decoded.seed);
    if (seed === null) {
      return false;
    }

    if (decoded.bg && BG_MODES.has(decoded.bg)) {
      state.backgroundMode = decoded.bg;
      backgroundModeSelect.value = state.backgroundMode;
      safeStorage.set(STORAGE_BG_MODE, state.backgroundMode);
    }
    if (decoded.text && TEXT_MODES.has(decoded.text)) {
      let nextMode = decoded.text;
      if (nextMode === "grammar" || nextMode === "tatoeba") {
        if (await ensureSourceData(nextMode)) {
          state.textSource = nextMode;
        } else {
          nextMode = "dict";
          state.textSource = state.dictIsCustom ? "custom" : "dict";
          showToast("Источник недоступен, включён словарь 10к");
        }
      } else if (nextMode === "dict" && (state.textSource === "grammar" || state.textSource === "tatoeba")) {
        state.textSource = state.dictIsCustom ? "custom" : "dict";
      }
      state.mode = nextMode;
      safeStorage.set(STORAGE_TEXT_MODE, state.mode);
      safeStorage.set(STORAGE_TEXT_SOURCE, state.textSource);
      updateModeUI();
      updateTextSourceUI();
    }

    if (state.onlyLiked && !state.likedSeeds.has(seed)) {
      state.onlyLiked = false;
      updateLikedFilterUI();
      showToast("Фильтр лайкнутых выключен для перехода");
    }
    closeSeedDialog();
    clearIncomingOverride();
    resetFeed(seed);
    return true;
  }

  async function handleSeedSubmit(event) {
    event.preventDefault();
    const decoded = await backendAdapter.decodeShareSeed(seedInput.value);
    if (!decoded) {
      seedError.textContent = "Введите seed цифрами, код BABEL1|... или ссылку #seed=...";
      seedError.hidden = false;
      seedInput.classList.add("invalid");
      seedInput.focus();
      return;
    }
    jumpToSeed(decoded);
  }

  function openDictDialog() {
    closeFilters();
    updateDictInfo();
    openDialog(dictDialog);
  }

  /* ============ EVENTS ============ */

  function bindEvents() {
    tabButtons.forEach((button) => {
      button.addEventListener("click", () => switchTab(button.dataset.tab));
    });

    communitySortButtons.forEach((button) => {
      button.addEventListener("click", () => setCommunitySort(button.dataset.communitySort));
    });

    communityPeriodButtons.forEach((button) => {
      button.addEventListener("click", () => setCommunityPeriod(button.dataset.communityPeriod));
    });

    modeButtons.forEach((button) => {
      button.addEventListener("click", () => {
        const nextMode = button.dataset.mode;
        if (nextMode === "dict") {
          applyTextSource(state.textSource === "custom" ? "custom" : "dict");
          return;
        }
        setMode(nextMode);
      });
    });

    textSourceSelect.addEventListener("change", () => {
      applyTextSource(textSourceSelect.value);
    });

    wordsTopSelect.addEventListener("change", () => {
      setWordsCount("top", wordsTopSelect.value);
    });

    wordsBottomSelect.addEventListener("change", () => {
      setWordsCount("bottom", wordsBottomSelect.value);
    });

    linesButtons.forEach((button) => {
      button.addEventListener("click", () => setTextLines(button.dataset.lines));
    });

    backgroundModeSelect.addEventListener("change", () => {
      setBackground(backgroundModeSelect.value);
    });

    likedFilterButton.addEventListener("click", () => setOnlyLiked(!state.onlyLiked));
    emptyDisableLiked.addEventListener("click", () => setOnlyLiked(false));

    likeButton.addEventListener("click", toggleLike);
    downloadButton.addEventListener("click", downloadCurrent);
    shareButton.addEventListener("click", shareCurrent);
    publishButton.addEventListener("click", publishCurrent);
    statsButton.addEventListener("click", openStatsDialog);
    randomButton.addEventListener("click", goRandom);

    seedPill.addEventListener("click", openSeedDialog);
    dictButton.addEventListener("click", openDictDialog);
    filtersToggle.addEventListener("click", () => {
      setFilters(!app.classList.contains("filters-open"));
    });
    wordsToggle.addEventListener("click", () => {
      setWordsPanel(!app.classList.contains("words-open"));
    });

    seedForm.addEventListener("submit", handleSeedSubmit);
    seedInput.addEventListener("input", () => {
      seedInput.classList.remove("invalid");
      seedError.hidden = true;
    });
    seedCancel.addEventListener("click", closeSeedDialog);
    seedDialog.addEventListener("click", (event) => {
      if (event.target === seedDialog) {
        closeSeedDialog();
      }
    });

    shareCopySeed.addEventListener("click", copyShareSeedCode);
    shareCopyUrl.addEventListener("click", copyShareUrl);
    shareNativeButton.addEventListener("click", async () => {
      const url = state.shareContext && state.shareContext.url ? state.shareContext.url : shareUrl();
      const seed = state.shareContext && state.shareContext.seed ? state.shareContext.seed : state.currentSeed;
      const ok = await shareLink(url, shareSeedCode.value, seed);
      if (ok) {
        closeDialog(shareDialog);
      }
    });
    shareClose.addEventListener("click", () => closeDialog(shareDialog));
    shareDialog.addEventListener("click", (event) => {
      if (event.target === shareDialog) {
        closeDialog(shareDialog);
      }
    });

    messagesCopyUid.addEventListener("click", copyMyUidValue);
    messagesShareUid.addEventListener("click", shareMyUidValue);
    messagesContactForm.addEventListener("submit", submitMessagesContact);
    messagesChatAddContact.addEventListener("click", () => {
      if (state.activeMessagesPeer) {
        addMessagesContact(state.activeMessagesPeer);
      }
    });
    messagesSendMeme.addEventListener("click", sendCurrentMemeFromMessages);
    messagesBack.addEventListener("click", showMessagesList);

    directShareContact.addEventListener("change", () => {
      const value = directShareContact.value;
      if (value) {
        directShareUid.value = value;
      }
      directShareError.hidden = true;
    });
    directShareUid.addEventListener("input", () => {
      directShareError.hidden = true;
    });
    directShareSend.addEventListener("click", sendDirectShare);

    commentsClose.addEventListener("click", closeComments);
    commentsBackdrop.addEventListener("click", closeComments);
    commentForm.addEventListener("submit", submitComment);
    commentInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        commentForm.requestSubmit();
      }
    });

    statsReset.addEventListener("click", resetStatistics);
    statsClose.addEventListener("click", () => closeDialog(statsDialog));
    statsDialog.addEventListener("click", (event) => {
      if (event.target === statsDialog) {
        closeDialog(statsDialog);
      }
    });
    statsTabMine.addEventListener("click", () => setStatsTab("mine"));
    statsTabWorld.addEventListener("click", () => setStatsTab("world"));
    statsWorldRefresh.addEventListener("click", () => {
      void loadGlobalStats(true, true);
    });
    statsNicknameInput.addEventListener("input", () => {
      state.statsNicknameDirty = true;
      clearNicknameError();
    });
    statsNicknameSave.addEventListener("click", () => {
      void handleSaveNickname();
    });
    statsNicknameInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void handleSaveNickname();
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        void backendAdapter.flushStats({ keepalive: true });
      }
    });
    window.addEventListener("pagehide", () => {
      void backendAdapter.flushStats({ keepalive: true });
    });

    dictFileInput.addEventListener("change", () => {
      const file = dictFileInput.files && dictFileInput.files[0];
      dictFileInput.value = "";
      if (file) {
        importDictionary(file);
      }
    });
    dictResetButton.addEventListener("click", resetDictionary);
    dictCloseButton.addEventListener("click", () => closeDialog(dictDialog));
    dictDialog.addEventListener("click", (event) => {
      if (event.target === dictDialog) {
        closeDialog(dictDialog);
      }
    });

    overlayClose.addEventListener("click", () => {
      imageOverlay.hidden = true;
      overlayImage.removeAttribute("src");
    });

    feed.addEventListener("scroll", () => {
      if (state.isAdjustingScroll) {
        return;
      }
      if (!state.scrollFrame) {
        state.scrollFrame = window.requestAnimationFrame(() => {
          state.scrollFrame = 0;
          if (state.isAdjustingScroll) {
            return;
          }
          updateActiveFromScroll();
        });
      }
      scheduleSettle();
    }, { passive: true });

    feed.addEventListener("scrollend", () => {
      if (state.isAdjustingScroll) {
        return;
      }
      releaseNavLock();
      if (state.isTouching) {
        return;
      }
      finalizeWindow();
    }, { passive: true });

    feed.addEventListener("touchstart", () => {
      state.isTouching = true;
      window.clearTimeout(state.settleTimer);
      state.settleTimer = 0;
    }, { passive: true });

    const endTouch = () => {
      state.isTouching = false;
      scheduleSettle();
    };

    feed.addEventListener("touchend", endTouch, { passive: true });
    feed.addEventListener("touchcancel", endTouch, { passive: true });

    feed.addEventListener("wheel", (event) => {
      if (Math.abs(event.deltaY) < 15) {
        return;
      }
      event.preventDefault();
      const now = performance.now();
      const locked = now < state.wheelLockUntil;
      state.wheelLockUntil = now + 350;
      if (locked || state.isTouching || state.isAdjustingScroll || state.navLock) {
        return;
      }
      stepFeed(event.deltaY > 0 ? 1 : -1);
    }, { passive: false });

    communityFeed.addEventListener("wheel", (event) => {
      if (Math.abs(event.deltaY) < 15) {
        return;
      }
      event.preventDefault();
      const now = performance.now();
      if (now < state.communityWheelLockUntil) {
        return;
      }
      state.communityWheelLockUntil = now + 350;
      stepCommunity(event.deltaY > 0 ? 1 : -1);
    }, { passive: false });

    communityFeed.addEventListener("touchstart", () => {
      state.communityWheelLockUntil = 0;
    }, { passive: true });

    window.addEventListener("keydown", (event) => {
      if (!commentsSheet.hidden) {
        if (event.key === "Escape") {
          closeComments();
        }
        return;
      }
      if (seedDialog.open || shareDialog.open || statsDialog.open || dictDialog.open) {
        return;
      }
      if (event.key === "Escape" && app.classList.contains("filters-open")) {
        closeFilters();
        return;
      }
      if (state.activeTab === "messages") {
        if (event.key === "Escape") {
          showMessagesList();
        }
        return;
      }

      const target = event.target;
      if (target instanceof HTMLElement) {
        if (target.matches("input, textarea, select") || target.isContentEditable) {
          return;
        }
        if (event.key === " " && target.closest("button, a, label")) {
          return;
        }
      }

      if (event.key === "ArrowDown" || event.key === "PageDown" || event.key === " ") {
        event.preventDefault();
        if (event.repeat) {
          return;
        }
        if (state.activeTab === "community") {
          stepCommunity(1);
        } else {
          stepFeed(1);
        }
      } else if (event.key === "ArrowUp" || event.key === "PageUp") {
        event.preventDefault();
        if (event.repeat) {
          return;
        }
        if (state.activeTab === "community") {
          stepCommunity(-1);
        } else {
          stepFeed(-1);
        }
      }
    });

    window.addEventListener("hashchange", () => {
      const memeId = readMemeHash();
      if (memeId) {
        showCommunityMemeById(memeId, false);
        return;
      }

      const hash = readHash();
      let changed = false;

      if (hash.bg && hash.bg !== state.backgroundMode) {
        state.backgroundMode = hash.bg;
        backgroundModeSelect.value = state.backgroundMode;
        safeStorage.set(STORAGE_BG_MODE, state.backgroundMode);
        changed = true;
      }

      if (hash.text && hash.text !== state.mode) {
        state.mode = hash.text;
        safeStorage.set(STORAGE_TEXT_MODE, state.mode);
        updateModeUI();
        changed = true;
      }

      if (hash.seed && hash.seed !== state.currentSeed) {
        if (state.onlyLiked && !state.likedSeeds.has(hash.seed)) {
          state.onlyLiked = false;
          updateLikedFilterUI();
        }
        resetFeed(hash.seed);
        return;
      }

      if (changed) {
        redrawAllCards();
        updateHash();
      }
    });

    window.addEventListener("resize", () => {
      window.clearTimeout(state.resizeTimer);
      state.resizeTimer = window.setTimeout(() => {
        if (state.cards.length === 0) {
          return;
        }
        feed.scrollTop = state.activeIndex * feedHeight();
      }, 140);
    });

    document.addEventListener("pointerdown", (event) => {
      if (!app.classList.contains("words-open")) {
        return;
      }
      if (wordsPanel.contains(event.target) || wordsToggle.contains(event.target)) {
        return;
      }
      setWordsPanel(false);
    });

    document.addEventListener("pointerdown", (event) => {
      if (!app.classList.contains("filters-open")) {
        return;
      }
      if (topbar.contains(event.target)) {
        return;
      }
      closeFilters();
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        closeFilters();
      } else {
        refreshInboxBadge();
      }
    });

    const nativeApp = isNativePlatform() ? nativePlugin("App") : null;
    if (nativeApp && typeof nativeApp.addListener === "function") {
      nativeApp.addListener("backButton", (event) => {
        if (closeTopLayer()) {
          return;
        }
        if (event && event.canGoBack) {
          window.history.back();
          return;
        }
        try {
          if (typeof nativeApp.minimizeApp === "function") {
            nativeApp.minimizeApp();
          }
        } catch (error) {
        }
      });
    }

    window.addEventListener("pagehide", () => {
      saveLastSeed();
    });
  }

  /* ============ OBSERVERS ============ */

  const feedObserver = typeof IntersectionObserver === "function"
    ? new IntersectionObserver((entries) => {
      if (state.isAdjustingScroll || state.isTouching) {
        return;
      }
      if (entries.some((entry) => entry.isIntersecting)) {
        scheduleSettle();
      }
    }, {
      root: feed,
      rootMargin: "150% 0px 150% 0px",
      threshold: 0
    })
    : { observe() {}, disconnect() {} };

/* ============ INIT ============ */

async function init() {
  backendAdapter.startStatsSyncTimer();
  setOnDictionaryUpdated(() => {
    updateModeUI();
    updateTextSourceUI();
    if (state.cards.length > 0) {
      redrawAllCards();
    }
    updateHash();
    updateDictInfo();
  });

  function reportError(message) {
    try {
      showToast(message);
    } catch (error) {
    }
  }

  window.addEventListener("error", (event) => {
    reportError("Ошибка: " + (event.message || "неизвестная"));
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    const message = reason && reason.message ? reason.message : "неизвестная";
    reportError("Ошибка: " + message);
  });

  state.likedSeeds = loadLikes();
  state.likedOrder = getLikedOrder();
  state.communityLikedIds = loadCommunityLikes();
  state.contacts = loadContacts();

  const storedMode = safeStorage.get(STORAGE_TEXT_MODE);
  if (TEXT_MODES.has(storedMode)) {
    state.mode = storedMode;
  }
  const storedSource = safeStorage.get(STORAGE_TEXT_SOURCE);
  if (TEXT_SOURCES.has(storedSource)) {
    state.textSource = storedSource;
  }
  if (state.mode === "grammar" || state.mode === "tatoeba") {
    state.textSource = state.mode;
  } else if (state.mode === "dict" && (state.textSource === "grammar" || state.textSource === "tatoeba")) {
    state.mode = state.textSource;
  }
  const storedLines = safeStorage.get(STORAGE_TEXT_LINES);
  if (TEXT_LINES.has(storedLines)) {
    state.textLines = storedLines;
  }
  state.wordsTop = normalizeWordCount(safeStorage.get(STORAGE_WORDS_TOP));
  state.wordsBottom = normalizeWordCount(safeStorage.get(STORAGE_WORDS_BOTTOM));
  const storedBg = safeStorage.get(STORAGE_BG_MODE);
  if (BG_MODES.has(storedBg)) {
    state.backgroundMode = storedBg;
  } else if (storedBg) {
    state.backgroundMode = "standard";
    safeStorage.set(STORAGE_BG_MODE, "standard");
  }

  const initialMemeId = readMemeHash();
  const initialHash = readHash();
  if (initialHash.text) {
    state.mode = initialHash.text;
    if (state.mode === "grammar" || state.mode === "tatoeba") {
      state.textSource = state.mode;
    } else if (state.mode === "dict" && (state.textSource === "grammar" || state.textSource === "tatoeba")) {
      state.textSource = "dict";
    }
  }
  if (initialHash.bg) {
    state.backgroundMode = initialHash.bg;
  }

  let initialSeed = initialHash.seed;
  if (!initialSeed) {
    const storedSeed = canonicalSeed(safeStorage.get(STORAGE_LAST_SEED));
    initialSeed = storedSeed || makeRandomSeed();
  }

  safeStorage.remove(LEGACY_DICT_KEY);

  bindEvents();
  setupStatusBar();
  updateModeUI();
  updateTextSourceUI();
  updateLinesUI();
  updateWordsUI();
  updateLikedFilterUI();
  updateTabUI();
  updateCommunityFilterUI();
  messagesMyUid.value = getDeviceId();
  ensureAuthSession().catch(() => {
  });
  backgroundModeSelect.value = state.backgroundMode;
  updateDictInfo();

  if (state.textSource === "custom") {
    await restoreDictionary();
    if (!state.dictIsCustom) {
      await loadBundledDictionary();
    }
  } else {
    await loadBundledDictionary();
  }

  if (state.textSource === "custom" && !state.dictIsCustom) {
    state.textSource = "dict";
    safeStorage.set(STORAGE_TEXT_SOURCE, state.textSource);
  }
  if ((state.textSource === "grammar" || state.textSource === "tatoeba") && (state.mode === "dict" || state.mode === "grammar" || state.mode === "tatoeba")) {
    if (await ensureSourceData(state.textSource)) {
      state.mode = state.textSource;
      safeStorage.set(STORAGE_TEXT_MODE, state.mode);
    } else {
      state.textSource = "dict";
      state.mode = "dict";
      safeStorage.set(STORAGE_TEXT_SOURCE, state.textSource);
      safeStorage.set(STORAGE_TEXT_MODE, state.mode);
      showToast("Источник недоступен, включён словарь 10к");
    }
  } else if (state.mode === "grammar" || state.mode === "tatoeba") {
    state.mode = "dict";
    safeStorage.set(STORAGE_TEXT_MODE, state.mode);
  }
  safeStorage.set(STORAGE_TEXT_SOURCE, state.textSource);
  updateModeUI();
  updateTextSourceUI();

  resetFeed(initialSeed);
  feedObserver.observe(topSentinel);
  feedObserver.observe(bottomSentinel);

  startUnreadPolling();

  if (initialMemeId) {
    showCommunityMemeById(initialMemeId, true);
  }
}

init();

