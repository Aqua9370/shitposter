// Application shell: panels, dialogs, event wiring and startup.
import {
  STORAGE_TEXT_MODE,
  STORAGE_TEXT_SOURCE,
  STORAGE_TEXT_LINES,
  STORAGE_BG_MODE,
  STORAGE_LAST_SEED,
  STORAGE_WORDS_TOP,
  STORAGE_WORDS_BOTTOM,
  STORAGE_GRAMMAR_NAMES,
  LEGACY_DICT_KEY,
  BG_MODES,
  TEXT_MODES,
  TEXT_SOURCES,
  TEXT_LINES
} from "./config.js";
import { state } from "./state.js";
import { dom, showToast, topSentinel, bottomSentinel } from "./dom.js";
import { safeStorage, loadLikes, loadLikeMeta, loadCommunityLikes, saveLastSeed } from "./core/storage.js";
import { getDeviceId } from "./core/identity.js";
import { ensureAuthSession } from "./core/auth.js";
import { backendAdapter } from "./core/backend.js";
import { canonicalSeed, makeRandomSeed } from "./engine/prng.js";
import { normalizeWordCount } from "./engine/text.js";
import {
  loadBundledDictionary,
  restoreDictionary,
  ensureSourceData,
  importDictionary,
  resetDictionary,
  updateDictInfo,
  setOnDictionaryUpdated
} from "./engine/dictionary.js";
import { updateHash, readHash, readMemeHash, shareUrl } from "./core/hash.js";
import { clearIncomingOverride } from "./ui/render.js";
import { updateTabUI, switchTab, registerTabHandlers } from "./ui/tabs.js";
import { attachDoubleTapLike } from "./ui/doubleTapLike.js";
import { uiActions } from "./ui/actions.js";
import {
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
  goRandom,
  redrawAllCards,
  resetFeed,
  stepFeed,
  updateActiveFromScroll,
  finalizeWindow,
  scheduleSettle,
  releaseNavLock,
  updateModeUI,
  updateTextSourceUI,
  updateLinesUI,
  updateWordsUI,
  updateLikedFilterUI,
  getLikedOrder,
  feedHeight
} from "./features/feed.js";
import {
  setCommunitySort,
  setCommunityPeriod,
  stepCommunity,
  publishCurrent,
  loadCommunityMemes,
  showCommunityMemeById,
  syncCommunityLike,
  updateCommunityFilterUI
} from "./features/community.js";
import { loadContacts } from "./features/contacts.js";
import {
  refreshInboxBadge,
  startUnreadPolling,
  openMessagesPage,
  showMessagesList,
  submitMessagesContact,
  addMessagesContact,
  sendCurrentMemeFromMessages,
  sendTextMessage,
  clearMessagesReply,
  toggleBlockActivePeer,
  toggleMessagesEmojiDrawer,
  updateMessagesTextInputState,
  handleMessagesTextKeydown,
  copyMyUidValue,
  shareMyUidValue,
  closeMemePreview,
  initMemePreview
} from "./features/messages.js";
import { closeComments, cancelReply, submitComment } from "./features/comments.js";
import { consumeSuppressedPop } from "./ui/historyNav.js";
import { closeCaptionOverlay, isCaptionOverlayOpen } from "./ui/captionOverlay.js";
import {
  openStatsDialog,
  setStatsTab,
  loadGlobalStats,
  handleSaveNickname,
  resetStatistics,
  clearNicknameError
} from "./features/stats.js";
import {
  setupStatusBar,
  isNativePlatform,
  nativePlugin,
  copyShareSeedCode,
  copyShareUrl,
  shareLink,
  sendDirectShare
} from "./features/nativeShare.js";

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
  messagesChatBlock,
  messagesBack,
  messagesThread,
  messagesEmojiQuick,
  messagesSendMeme,
  messagesBlockedBanner,
  messagesUnblockBtn,
  messagesKeyNotice,
  messagesReplyBar,
  messagesReplyBarText,
  messagesReplyCancel,
  messagesEmojiToggle,
  messagesTextInput,
  messagesTextSend,
  messagesCharCount,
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
  grammarNamesCheckbox,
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
  memePreviewOverlay,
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
  replyCancel,
  commentForm,
  commentInput,
  commentSend
} = dom;

  function handleFeedTabShown() {
    state.isAdjustingScroll = true;
    window.requestAnimationFrame(() => {
      if (state.cards.length > 0) {
        feed.scrollTop = state.activeIndex * feedHeight();
      }
      window.requestAnimationFrame(() => {
        state.isAdjustingScroll = false;
      });
      try {
        feed.focus({ preventScroll: true });
      } catch (error) {
      }
    });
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

  const dialogStack = [];
  const dialogElements = [seedDialog, shareDialog, statsDialog, dictDialog];
  let exitArmedUntil = 0;

  function openDialog(dialog) {
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else {
      dialog.setAttribute("open", "");
    }
    const index = dialogStack.indexOf(dialog);
    if (index >= 0) {
      dialogStack.splice(index, 1);
    }
    dialogStack.push(dialog);
  }

  function closeDialog(dialog) {
    if (typeof dialog.close === "function" && dialog.open) {
      dialog.close();
    } else {
      dialog.removeAttribute("open");
    }
    const index = dialogStack.indexOf(dialog);
    if (index >= 0) {
      dialogStack.splice(index, 1);
    }
  }

  function closeImageOverlay() {
    if (imageOverlay.hidden) {
      return false;
    }
    imageOverlay.hidden = true;
    overlayImage.removeAttribute("src");
    return true;
  }

  function closeTopDialog() {
    for (let index = dialogStack.length - 1; index >= 0; index -= 1) {
      if (dialogStack[index].open) {
        closeDialog(dialogStack[index]);
        return true;
      }
    }
    for (let index = dialogElements.length - 1; index >= 0; index -= 1) {
      if (dialogElements[index].open) {
        closeDialog(dialogElements[index]);
        return true;
      }
    }
    return false;
  }

  function closeTopLayer(options) {
    const fromHistory = Boolean(options && options.fromHistory);
    if (closeImageOverlay()) {
      return true;
    }
    if (!memePreviewOverlay.hidden) {
      closeMemePreview({ fromHistory });
      return true;
    }
    if (isCaptionOverlayOpen()) {
      closeCaptionOverlay({ fromHistory });
      return true;
    }
    if (!commentsSheet.hidden) {
      closeComments();
      return true;
    }
    if (closeTopDialog()) {
      return true;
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

  function handleLayerBack() {
    if (closeTopLayer({ fromHistory: true })) {
      return true;
    }
    if (state.activeTab === "messages" && state.activeMessagesPeer) {
      showMessagesList({ fromHistory: true });
      return true;
    }
    return false;
  }

  function handleBackNavigation() {
    if (closeTopLayer()) {
      return true;
    }
    if (state.activeTab === "messages") {
      if (state.activeMessagesPeer) {
        showMessagesList();
      } else {
        switchTab("feed");
      }
      return true;
    }
    if (state.activeTab === "community") {
      switchTab("feed");
      return true;
    }

    const now = Date.now();
    if (now < exitArmedUntil) {
      exitArmedUntil = 0;
      const nativeApp = isNativePlatform() ? nativePlugin("App") : null;
      if (nativeApp) {
        try {
          if (typeof nativeApp.exitApp === "function") {
            nativeApp.exitApp();
            return true;
          }
        } catch (error) {
        }
        try {
          if (typeof nativeApp.minimizeApp === "function") {
            nativeApp.minimizeApp();
            return true;
          }
        } catch (error) {
        }
      }
      return true;
    }

    exitArmedUntil = now + 2000;
    showToast("Нажмите ещё раз, чтобы выйти", 2000);
    return true;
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
      if (nextMode === "grammar" || nextMode === "tatoeba" || nextMode === "puns") {
        if (await ensureSourceData(nextMode)) {
          state.textSource = nextMode;
        } else {
          nextMode = "dict";
          state.textSource = state.dictIsCustom ? "custom" : "dict";
          showToast("Источник недоступен, включён словарь 10к");
        }
      } else if (nextMode === "dict" && (state.textSource === "grammar" || state.textSource === "tatoeba" || state.textSource === "puns")) {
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
    dialogElements.forEach((dialog) => {
      dialog.addEventListener("close", () => {
        const index = dialogStack.indexOf(dialog);
        if (index >= 0) {
          dialogStack.splice(index, 1);
        }
      });
    });

    initMemePreview();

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

    grammarNamesCheckbox.addEventListener("change", () => {
      setGrammarWithNames(grammarNamesCheckbox.checked);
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
    messagesEmojiToggle.addEventListener("click", toggleMessagesEmojiDrawer);
    messagesTextInput.addEventListener("input", updateMessagesTextInputState);
    messagesTextInput.addEventListener("keydown", handleMessagesTextKeydown);
    messagesTextSend.addEventListener("click", () => {
      void sendTextMessage();
    });
    messagesReplyCancel.addEventListener("click", clearMessagesReply);
    messagesChatBlock.addEventListener("click", () => {
      void toggleBlockActivePeer();
    });
    messagesUnblockBtn.addEventListener("click", () => {
      void toggleBlockActivePeer();
    });
    messagesBack.addEventListener("click", () => showMessagesList());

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
    replyCancel.addEventListener("click", cancelReply);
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
      if (state.activeTab !== "generator" || feed.hidden || feed.clientHeight < 10) {
        return;
      }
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
      if (state.activeTab !== "generator" || feed.hidden || feed.clientHeight < 10) {
        return;
      }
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

    attachDoubleTapLike(feed, {
      isBlocked: (target) => {
        if (!(target instanceof Element)) {
          return true;
        }
        return Boolean(target.closest("button, a, input, textarea, select, label, .meme-badge, .meme-caption-row, .community-meta, [contenteditable='true']"));
      },
      canReact: (target) => {
        const card = target instanceof Element ? target.closest(".card") : null;
        const active = state.cards[state.activeIndex];
        return Boolean(card && active && active.el === card);
      },
      onDoubleTap: () => {
        likeFromDoubleTap();
      }
    });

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
      if (isCaptionOverlayOpen()) {
        if (event.key === "Escape") {
          event.preventDefault();
          closeCaptionOverlay();
        }
        return;
      }
      if (!memePreviewOverlay.hidden) {
        if (event.key === "Escape") {
          closeMemePreview();
        }
        return;
      }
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
          if (state.messagesReplyTo) {
            clearMessagesReply();
            return;
          }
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

    window.addEventListener("hashchange", async () => {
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
        let nextMode = hash.text;
        if (nextMode === "grammar" || nextMode === "tatoeba" || nextMode === "puns") {
          if (await ensureSourceData(nextMode)) {
            state.textSource = nextMode;
          } else {
            nextMode = "dict";
            state.textSource = state.dictIsCustom ? "custom" : "dict";
            showToast("Источник недоступен, включён словарь 10к");
          }
        } else if (nextMode === "dict" && (state.textSource === "grammar" || state.textSource === "tatoeba" || state.textSource === "puns")) {
          state.textSource = state.dictIsCustom ? "custom" : "dict";
        }
        state.mode = nextMode;
        safeStorage.set(STORAGE_TEXT_MODE, state.mode);
        safeStorage.set(STORAGE_TEXT_SOURCE, state.textSource);
        updateModeUI();
        updateTextSourceUI();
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

    window.addEventListener("popstate", () => {
      if (consumeSuppressedPop()) {
        return;
      }
      handleLayerBack();
    });

    const tabOrder = ["generator", "community", "messages"];
    let tabSwipe = null;

    function hasBlockingLayer() {
      if (!imageOverlay.hidden || !memePreviewOverlay.hidden || !commentsSheet.hidden) {
        return true;
      }
      if (isCaptionOverlayOpen()) {
        return true;
      }
      return Boolean(document.querySelector("dialog[open]"));
    }

    function isHorizontalScroller(node) {
      let current = node;
      while (current && current !== app) {
        const style = window.getComputedStyle(current);
        if ((style.overflowX === "auto" || style.overflowX === "scroll") &&
          current.scrollWidth > current.clientWidth + 2) {
          return true;
        }
        current = current.parentElement;
      }
      return false;
    }

    function isBlockedSwipeTarget(target) {
      if (!(target instanceof Element)) {
        return true;
      }
      if (target.closest("input, textarea, select, button, a, [contenteditable='true']")) {
        return true;
      }
      if (target.closest(".toolbar, .tab-switch, .action-rail, .canvas-tools, .segmented")) {
        return true;
      }
      return isHorizontalScroller(target);
    }

    app.addEventListener("touchstart", (event) => {
      tabSwipe = null;
      if (event.touches.length !== 1 || hasBlockingLayer()) {
        return;
      }
      const touch = event.touches[0];
      const startX = touch.clientX;
      if (startX < 24 || startX > window.innerWidth - 24) {
        return;
      }
      if (isBlockedSwipeTarget(event.target)) {
        return;
      }
      tabSwipe = { x: startX, y: touch.clientY };
    }, { passive: true });

    app.addEventListener("touchend", (event) => {
      if (!tabSwipe) {
        return;
      }
      const start = tabSwipe;
      tabSwipe = null;
      if (hasBlockingLayer()) {
        return;
      }
      const touch = event.changedTouches && event.changedTouches[0];
      if (!touch) {
        return;
      }
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (Math.abs(dx) <= 64 || Math.abs(dx) <= Math.abs(dy) * 1.7) {
        return;
      }
      if (state.activeTab === "messages" &&
        state.activeMessagesPeer &&
        dx > 0 &&
        window.innerWidth <= 768) {
        showMessagesList();
        return;
      }
      const index = tabOrder.indexOf(state.activeTab);
      const nextIndex = index + (dx < 0 ? 1 : -1);
      if (index >= 0 && nextIndex >= 0 && nextIndex < tabOrder.length) {
        switchTab(tabOrder[nextIndex]);
      }
    }, { passive: true });

    app.addEventListener("touchcancel", () => {
      tabSwipe = null;
    }, { passive: true });

    const nativeApp = isNativePlatform() ? nativePlugin("App") : null;
    if (nativeApp && typeof nativeApp.addListener === "function") {
      nativeApp.addListener("backButton", () => {
        handleBackNavigation();
      });
    }

    window.addEventListener("pagehide", () => {
      saveLastSeed();
    });
  }

  /* ============ OBSERVERS ============ */

  const feedObserver = typeof IntersectionObserver === "function"
    ? new IntersectionObserver((entries) => {
      if (state.activeTab !== "generator" || feed.hidden || feed.clientHeight < 10) {
        return;
      }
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
  state.likedMeta = loadLikeMeta();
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
  if (state.mode === "grammar" || state.mode === "tatoeba" || state.mode === "puns") {
    state.textSource = state.mode;
  } else if (state.mode === "dict" && (state.textSource === "grammar" || state.textSource === "tatoeba" || state.textSource === "puns")) {
    state.mode = state.textSource;
  }
  const storedLines = safeStorage.get(STORAGE_TEXT_LINES);
  if (TEXT_LINES.has(storedLines)) {
    state.textLines = storedLines;
  }
  state.wordsTop = normalizeWordCount(safeStorage.get(STORAGE_WORDS_TOP));
  state.wordsBottom = normalizeWordCount(safeStorage.get(STORAGE_WORDS_BOTTOM));
  state.grammarWithNames = safeStorage.get(STORAGE_GRAMMAR_NAMES) === "1";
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
    if (state.mode === "grammar" || state.mode === "tatoeba" || state.mode === "puns") {
      state.textSource = state.mode;
    } else if (state.mode === "dict" && (state.textSource === "grammar" || state.textSource === "tatoeba" || state.textSource === "puns")) {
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

  registerTabHandlers({
    onFeed: handleFeedTabShown,
    onCommunity: () => loadCommunityMemes(true),
    onMessages: () => openMessagesPage()
  });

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
  if ((state.textSource === "grammar" || state.textSource === "tatoeba" || state.textSource === "puns") && (state.mode === "dict" || state.mode === "grammar" || state.mode === "tatoeba" || state.mode === "puns")) {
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
  } else if (state.mode === "grammar" || state.mode === "tatoeba" || state.mode === "puns") {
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

uiActions.closeFilters = closeFilters;
uiActions.openDialog = openDialog;
uiActions.closeDialog = closeDialog;
uiActions.refreshInboxBadge = refreshInboxBadge;
uiActions.syncCommunityLike = syncCommunityLike;

export { handleBackNavigation };

init();