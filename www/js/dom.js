// DOM snapshot and general UI utilities.
import { state } from "./state.js";


  const app = document.getElementById("app");
  const topbar = document.getElementById("topbar");
  const statsButton = document.getElementById("statsButton");
  const tabButtons = Array.from(document.querySelectorAll("[data-tab]"));
  const messagesTabBadge = document.getElementById("messagesTabBadge");
  const feed = document.getElementById("feed");
  const communityFeed = document.getElementById("communityFeed");
  const messagesPage = document.getElementById("messagesPage");
  const messagesContactList = document.getElementById("messagesContactList");
  const messagesContactsEmpty = document.getElementById("messagesContactsEmpty");
  const messagesListCount = document.getElementById("messagesListCount");
  const messagesMyUid = document.getElementById("messagesMyUid");
  const messagesCopyUid = document.getElementById("messagesCopyUid");
  const messagesShareUid = document.getElementById("messagesShareUid");
  const messagesContactForm = document.getElementById("messagesContactForm");
  const messagesContactUid = document.getElementById("messagesContactUid");
  const messagesContactName = document.getElementById("messagesContactName");
  const messagesChatEmpty = document.getElementById("messagesChatEmpty");
  const messagesChatPanel = document.getElementById("messagesChatPanel");
  const messagesChatName = document.getElementById("messagesChatName");
  const messagesChatUid = document.getElementById("messagesChatUid");
  const messagesChatAddContact = document.getElementById("messagesChatAddContact");
  const messagesE2eeBadge = document.getElementById("messagesE2eeBadge");
  const messagesChatBlock = document.getElementById("messagesChatBlock");
  const messagesBack = document.getElementById("messagesBack");
  const messagesThread = document.getElementById("messagesThread");
  const messagesEmojiQuick = document.getElementById("messagesEmojiQuick");
  const messagesSendMeme = document.getElementById("messagesSendMeme");
  const messagesBlockedBanner = document.getElementById("messagesBlockedBanner");
  const messagesUnblockBtn = document.getElementById("messagesUnblockBtn");
  const messagesKeyNotice = document.getElementById("messagesKeyNotice");
  const messagesReplyBar = document.getElementById("messagesReplyBar");
  const messagesReplyBarText = document.getElementById("messagesReplyBarText");
  const messagesReplyCancel = document.getElementById("messagesReplyCancel");
  const messagesEmojiToggle = document.getElementById("messagesEmojiToggle");
  const messagesTextInput = document.getElementById("messagesTextInput");
  const messagesTextSend = document.getElementById("messagesTextSend");
  const messagesCharCount = document.getElementById("messagesCharCount");
  const communityFilters = document.getElementById("communityFilters");
  const communitySortButtons = Array.from(document.querySelectorAll("[data-community-sort]"));
  const communityPeriodButtons = Array.from(document.querySelectorAll("[data-community-period]"));
  const toolbar = document.getElementById("toolbar");
  const filtersToggle = document.getElementById("filtersToggle");
  const modeButtons = Array.from(document.querySelectorAll("[data-mode]"));
  const linesButtons = Array.from(document.querySelectorAll("[data-lines]"));
  const textSourceSelect = document.getElementById("textSourceSelect");
  const wordsTopSelect = document.getElementById("wordsTopSelect");
  const wordsBottomSelect = document.getElementById("wordsBottomSelect");
  const wordsToggle = document.getElementById("wordsToggle");
  const wordsPanel = document.getElementById("wordsPanel");
  const grammarNamesToggle = document.getElementById("grammarNamesToggle");
  const grammarNamesCheckbox = document.getElementById("grammarNamesCheckbox");
  const backgroundModeSelect = document.getElementById("backgroundModeSelect");
  const dictButton = document.getElementById("dictButton");
  const likedFilterButton = document.getElementById("likedFilter");
  const likedFilterIcon = document.getElementById("likedFilterIcon");
  const emptyState = document.getElementById("emptyState");
  const emptyDisableLiked = document.getElementById("emptyDisableLiked");
  const likeButton = document.getElementById("likeButton");
  const likeCount = document.getElementById("likeCount");
  const downloadButton = document.getElementById("downloadButton");
  const shareButton = document.getElementById("shareButton");
  const publishButton = document.getElementById("publishButton");
  const randomButton = document.getElementById("randomButton");
  const seedPill = document.getElementById("seedPill");
  const seedLabel = document.getElementById("seedLabel");
  const toast = document.getElementById("toast");
  const seedDialog = document.getElementById("seedDialog");
  const seedForm = document.getElementById("seedForm");
  const seedInput = document.getElementById("seedInput");
  const seedError = document.getElementById("seedError");
  const seedCancel = document.getElementById("seedCancel");
  const shareDialog = document.getElementById("shareDialog");
  const shareSeedCode = document.getElementById("shareSeedCode");
  const shareCopySeed = document.getElementById("shareCopySeed");
  const shareCopyUrl = document.getElementById("shareCopyUrl");
  const shareNativeButton = document.getElementById("shareNative");
  const shareClose = document.getElementById("shareClose");
  const statsDialog = document.getElementById("statsDialog");
  const statsContent = document.getElementById("statsContent");
  const statsSource = document.getElementById("statsSource");
  const statsReset = document.getElementById("statsReset");
  const statsClose = document.getElementById("statsClose");
  const statsTabMine = document.getElementById("statsTabMine");
  const statsTabWorld = document.getElementById("statsTabWorld");
  const statsMinePanel = document.getElementById("statsMinePanel");
  const statsWorldPanel = document.getElementById("statsWorldPanel");
  const statsProfileTag = document.getElementById("statsProfileTag");
  const statsNicknameInput = document.getElementById("statsNicknameInput");
  const statsNicknameSave = document.getElementById("statsNicknameSave");
  const statsNicknameError = document.getElementById("statsNicknameError");
  const statsWorldContent = document.getElementById("statsWorldContent");
  const statsWorldStatus = document.getElementById("statsWorldStatus");
  const statsWorldRefresh = document.getElementById("statsWorldRefresh");
  const dictDialog = document.getElementById("dictDialog");
  const dictFileInput = document.getElementById("dictFile");
  const dictResetButton = document.getElementById("dictReset");
  const dictCloseButton = document.getElementById("dictClose");
  const dictInfo = document.getElementById("dictInfo");
  const imageOverlay = document.getElementById("imageOverlay");
  const overlayImage = document.getElementById("overlayImage");
  const overlayClose = document.getElementById("overlayClose");
  const memePreviewOverlay = document.getElementById("memePreviewOverlay");
  const memePreviewPanel = document.getElementById("memePreviewPanel");
  const memePreviewBadge = document.getElementById("memePreviewBadge");
  const memePreviewSeed = document.getElementById("memePreviewSeed");
  const memePreviewCanvas = document.getElementById("memePreviewCanvas");
  const memePreviewClose = document.getElementById("memePreviewClose");
  const memePreviewHint = document.getElementById("memePreviewHint");
  const memePreviewLike = document.getElementById("memePreviewLike");
  const memePreviewLikeIcon = document.getElementById("memePreviewLikeIcon");
  const memePreviewDownload = document.getElementById("memePreviewDownload");
  const memePreviewShare = document.getElementById("memePreviewShare");
  const captionOverlay = document.getElementById("captionOverlay");
  const captionPanel = document.getElementById("captionPanel");
  const captionTitle = document.getElementById("captionTitle");
  const captionClose = document.getElementById("captionClose");
  const captionForm = document.getElementById("captionForm");
  const captionInput = document.getElementById("captionInput");
  const captionCount = document.getElementById("captionCount");
  const captionError = document.getElementById("captionError");
  const captionCancel = document.getElementById("captionCancel");
  const captionSubmit = document.getElementById("captionSubmit");
  const directShareContact = document.getElementById("directShareContact");
  const directShareUid = document.getElementById("directShareUid");
  const directShareSend = document.getElementById("directShareSend");
  const directShareError = document.getElementById("directShareError");
  const commentsBackdrop = document.getElementById("commentsBackdrop");
  const commentsSheet = document.getElementById("commentsSheet");
  const commentsClose = document.getElementById("commentsClose");
  const commentsList = document.getElementById("commentsList");
  const commentsEmpty = document.getElementById("commentsEmpty");
  const commentsCountLabel = document.getElementById("commentsCountLabel");
  const replyBar = document.getElementById("replyBar");
  const replyBarText = document.getElementById("replyBarText");
  const replyCancel = document.getElementById("replyCancel");
  const commentForm = document.getElementById("commentForm");
  const commentInput = document.getElementById("commentInput");
  const commentSend = document.getElementById("commentSend");

  const topSentinel = document.createElement("div");
export { topSentinel };
  topSentinel.className = "sentinel sentinel-top";
  topSentinel.setAttribute("aria-hidden", "true");

  const bottomSentinel = document.createElement("div");
export { bottomSentinel };
  bottomSentinel.className = "sentinel sentinel-bottom";
  bottomSentinel.setAttribute("aria-hidden", "true");

export const dom = {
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
  messagesE2eeBadge,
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
  grammarNamesToggle,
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
  memePreviewPanel,
  memePreviewBadge,
  memePreviewSeed,
  memePreviewCanvas,
  memePreviewClose,
  memePreviewHint,
  memePreviewLike,
  memePreviewLikeIcon,
  memePreviewDownload,
  memePreviewShare,
  captionOverlay,
  captionPanel,
  captionTitle,
  captionClose,
  captionForm,
  captionInput,
  captionCount,
  captionError,
  captionCancel,
  captionSubmit,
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
  replyBar,
  replyBarText,
  replyCancel,
  commentForm,
  commentInput,
  commentSend
};



  function showToast(message, duration) {
    if (!dom.toast) {
      return;
    }
    dom.toast.textContent = message;
    dom.toast.classList.add("show");
    window.clearTimeout(state.toastTimer);
    if (typeof duration === "number" && duration <= 0) {
      state.toastTimer = 0;
      return;
    }
    state.toastTimer = window.setTimeout(() => {
      dom.toast.classList.remove("show");
    }, duration || 2400);
  }

  function copyViaTextarea(text) {
    try {
      const helper = document.createElement("textarea");
      helper.value = text;
      helper.setAttribute("readonly", "");
      helper.style.position = "fixed";
      helper.style.top = "-9999px";
      helper.style.left = "-9999px";
      document.body.appendChild(helper);
      helper.select();
      helper.setSelectionRange(0, helper.value.length);
      const copied = document.execCommand("copy");
      helper.remove();
      return copied;
    } catch (error) {
      return false;
    }
  }

  async function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await Promise.race([
          navigator.clipboard.writeText(text),
          new Promise((resolve, reject) => {
            window.setTimeout(() => reject(new Error("clipboard timeout")), 1200);
          })
        ]);
        return true;
      } catch (error) {
      }
    }
    return copyViaTextarea(text);
  }

export { showToast, copyViaTextarea, copyText };
