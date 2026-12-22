// Messages page: contacts list, thread, emoji and meme sharing.
import {
  EMOJI_LIST,
  MESSAGES_HISTORY_LIMIT,
  DIRECT_TEXT_MAX_CHARS,
  BG_LABELS,
  TEXT_LABELS,
  renderEmojiItem,
  normalizeBgMode,
  normalizeTextMode,
  normalizeTextPos,
  deriveTextPos,
  LEGACY_WIKIMEDIA_BEFORE_MS
} from "../config.js";
import { state } from "../state.js";
import { dom, showToast, copyText } from "../dom.js";
import { safeStorage, saveLikes } from "../core/storage.js";
import { ensureAuthSession } from "../core/auth.js";
import { getDeviceId, normalizeUid, isSafeUid, uidValidationMessage } from "../core/identity.js";
import { backendAdapter, statsCount } from "../core/backend.js";
import {
  isE2eeSupported,
  ensureIdentityKey,
  fetchPeerKey,
  encryptTextMessage,
  decryptTextMessage,
  getCachedDecrypted,
  primeDecryptedCache,
  resetE2eeSessionCaches
} from "../core/e2ee.js";
import { canonicalSeed, shortSeed } from "../engine/prng.js";
import { getMemeText, normalizeCaption, isLongTextMode } from "../engine/text.js";
import { cancelOnlinePhoto } from "../engine/background.js";
import { renderMeme } from "../ui/render.js";
import { shareUrl } from "../core/hash.js";
import {
  defaultContactName,
  getContact,
  upsertContact,
  removeContact,
  resolveDisplayName,
  formatWhen,
  contactInitial,
  renderDirectTargets
} from "./contacts.js";
import { isNativePlatform, nativePlugin, saveImage, memeFileId, shareLink } from "./nativeShare.js";
import { getLikedOrder, entryRenderInfo } from "./feed.js";
import { pushHistoryLayer, popHistoryLayer } from "../ui/historyNav.js";

const {
  messagesTabBadge,
  messagesContactList,
  messagesContactsEmpty,
  messagesListCount,
  messagesMyUid,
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
  messagesPage,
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
  directShareUid,
  memePreviewOverlay,
  memePreviewPanel,
  memePreviewBadge,
  memePreviewSeed,
  memePreviewCanvas,
  memePreviewClose,
  memePreviewLike,
  memePreviewLikeIcon,
  memePreviewDownload,
  memePreviewShare
} = dom;

const PEER_KEY_FP_STORAGE = "babylon.peerKeyFp.v1";
const PEER_KEY_FP_LIMIT = 300;
const PEER_KEY_FP_RE = /^[0-9a-f]{16}$/;

let activePeerKeyFp = "";
let lastE2eeUid = "";
const transientDecryptErrors = new Map();

function decryptViewFor(shareId) {
  const cached = getCachedDecrypted(shareId);
  if (cached) {
    return cached;
  }
  const id = shareId == null ? "" : String(shareId);
  const reason = id ? transientDecryptErrors.get(id) : "";
  if (reason) {
    return { ok: false, text: "", reason };
  }
  return null;
}

function noteDecryptResult(shareId, result) {
  const id = shareId == null ? "" : String(shareId);
  if (!id) {
    return;
  }
  if (result && !result.ok && result.reason === "peer_fetch_failed") {
    transientDecryptErrors.set(id, result.reason);
  } else {
    transientDecryptErrors.delete(id);
  }
}

function loadPeerKeyFingerprints() {
  const map = new Map();
  const raw = safeStorage.get(PEER_KEY_FP_STORAGE);
  if (!raw) {
    return map;
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return map;
    }
    Object.keys(parsed).forEach((key) => {
      const uid = normalizeUid(key);
      const keyFp = parsed[key];
      if (uid && typeof keyFp === "string" && PEER_KEY_FP_RE.test(keyFp)) {
        map.set(uid, keyFp);
      }
    });
  } catch (error) {
  }
  return map;
}

function savePeerKeyFingerprints(map) {
  const payload = {};
  const entries = Array.from(map.entries());
  entries.slice(-PEER_KEY_FP_LIMIT).forEach(([uid, keyFp]) => {
    payload[uid] = keyFp;
  });
  safeStorage.set(PEER_KEY_FP_STORAGE, JSON.stringify(payload));
}

function rememberPeerKeyFingerprint(uid, keyFp) {
  const peer = normalizeUid(uid);
  if (!peer || typeof keyFp !== "string" || !PEER_KEY_FP_RE.test(keyFp)) {
    return { changed: false, previous: "" };
  }
  const map = loadPeerKeyFingerprints();
  const previous = map.get(peer) || "";
  if (previous === keyFp) {
    return { changed: false, previous };
  }
  map.delete(peer);
  map.set(peer, keyFp);
  while (map.size > PEER_KEY_FP_LIMIT) {
    const oldest = map.keys().next();
    if (oldest.done) {
      break;
    }
    map.delete(oldest.value);
  }
  savePeerKeyFingerprints(map);
  return { changed: Boolean(previous), previous };
}

function shortKeyFingerprint(keyFp) {
  const value = String(keyFp == null ? "" : keyFp);
  if (value.length <= 8) {
    return value;
  }
  return value.slice(0, 4) + "…" + value.slice(-4);
}

function syncE2eeSessionUid() {
  const uid = normalizeUid(getDeviceId());
  if (lastE2eeUid && uid && lastE2eeUid !== uid) {
    resetE2eeSessionCaches();
    transientDecryptErrors.clear();
    state.messagesBlockedUids = new Set();
    state.activeMessagesPeer = "";
    state.messagesThreadRows = [];
    state.messagesThreadLoading = false;
    state.messagesThreadRequestId += 1;
    state.messagesOpenReactionFor = "";
    state.messagesReactionSelection = "";
    state.messagesReplyTo = null;
    state.messagesPeerKeyStatus = "unknown";
    activePeerKeyFp = "";
    if (messagesPage) {
      messagesPage.classList.remove("chat-open");
    }
    updateMessagesChatHeader();
    renderMessagesThread();
  }
  if (uid) {
    lastE2eeUid = uid;
  }
  return uid;
}

function setUnreadBadge(count) {
  const value = Math.max(0, statsCount(count));
  const text = value > 99 ? "99+" : String(value);
  if (messagesTabBadge) {
    messagesTabBadge.textContent = text;
    messagesTabBadge.hidden = value === 0;
  }
}

function blockedUidSet() {
  if (!(state.messagesBlockedUids instanceof Set)) {
    state.messagesBlockedUids = new Set();
  }
  return state.messagesBlockedUids;
}

function isPeerBlocked(uid) {
  const value = normalizeUid(uid);
  return Boolean(value) && blockedUidSet().has(value);
}

function truncateSnippet(value, max) {
  const clean = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  if (!clean) {
    return "";
  }
  if (clean.length <= max) {
    return clean;
  }
  return clean.slice(0, Math.max(1, max - 1)) + "…";
}

function replyPreviewText(share) {
  if (!share) {
    return "";
  }
  if (share.msg_type === "emoji") {
    return share.emoji || "эмодзи";
  }
  if (share.msg_type === "text") {
    const cached = decryptViewFor(share.id);
    if (cached && cached.ok) {
      return cached.text;
    }
    return "🔒 Зашифрованное сообщение";
  }
  const snippet = [share.top_text, share.bottom_text].filter(Boolean).join(" / ");
  return snippet || "Мем · seed #" + shortSeed(share.seed);
}

function updateMessagesReplyBar() {
  if (!messagesReplyBar) {
    return;
  }
  const reply = state.messagesReplyTo;
  if (!reply || !reply.id) {
    messagesReplyBar.hidden = true;
    if (messagesReplyBarText) {
      messagesReplyBarText.textContent = "";
    }
    return;
  }
  messagesReplyBar.hidden = false;
  if (messagesReplyBarText) {
    const author = resolveDisplayName(reply.from_uid || state.activeMessagesPeer);
    messagesReplyBarText.textContent = author + ": " + truncateSnippet(replyPreviewText(reply), 80);
  }
}

function syncMessagesEmojiDrawer() {
  const peer = state.activeMessagesPeer;
  const open = Boolean(state.messagesEmojiDrawerOpen) && Boolean(peer) && !isPeerBlocked(peer);
  if (messagesEmojiQuick) {
    messagesEmojiQuick.hidden = !open;
  }
  if (messagesEmojiToggle) {
    messagesEmojiToggle.setAttribute("aria-expanded", String(open));
  }
}

function toggleMessagesEmojiDrawer() {
  if (!state.activeMessagesPeer) {
    return;
  }
  state.messagesEmojiDrawerOpen = !state.messagesEmojiDrawerOpen;
  syncMessagesEmojiDrawer();
}

function updateComposerState() {
  const peer = state.activeMessagesPeer;
  const hasPeer = Boolean(peer);
  const blocked = hasPeer && isPeerBlocked(peer);
  const supported = isE2eeSupported();
  const status = state.messagesPeerKeyStatus;
  const keyReady = supported && status === "ready";
  if (messagesBlockedBanner) {
    messagesBlockedBanner.hidden = !blocked;
  }
  if (messagesUnblockBtn) {
    messagesUnblockBtn.disabled = !blocked;
  }
  if (messagesKeyNotice) {
    messagesKeyNotice.hidden = !(hasPeer && supported && !blocked && status === "missing");
  }
  if (messagesE2eeBadge) {
    messagesE2eeBadge.hidden = !(hasPeer && keyReady);
    if (hasPeer && keyReady && activePeerKeyFp) {
      messagesE2eeBadge.title = "E2EE · " + shortKeyFingerprint(activePeerKeyFp);
    } else {
      messagesE2eeBadge.title = "E2EE";
    }
  }
  if (messagesChatBlock) {
    messagesChatBlock.textContent = blocked ? "Разблокировать" : "Заблокировать";
    messagesChatBlock.disabled = !hasPeer;
    messagesChatBlock.setAttribute("aria-pressed", String(blocked));
  }
  const textDisabled = !hasPeer || blocked || !keyReady || Boolean(state.messagesSendBusy);
  if (messagesTextSend) {
    messagesTextSend.disabled = textDisabled;
  }
  if (messagesEmojiToggle) {
    messagesEmojiToggle.disabled = !hasPeer || blocked;
  }
  if (messagesSendMeme) {
    messagesSendMeme.disabled = !hasPeer || blocked || Boolean(state.messagesSendBusy);
  }
  syncMessagesEmojiDrawer();
  updateMessagesReplyBar();
}

function updateMessagesTextInputState() {
  if (!messagesTextInput) {
    return;
  }
  const value = String(messagesTextInput.value == null ? "" : messagesTextInput.value);
  if (messagesCharCount) {
    const length = value.length;
    messagesCharCount.hidden = length <= 800;
    messagesCharCount.textContent = length + "/" + DIRECT_TEXT_MAX_CHARS;
  }
  messagesTextInput.style.height = "auto";
  const scrollHeight = Number(messagesTextInput.scrollHeight) || 0;
  const nextHeight = Math.max(34, Math.min(scrollHeight, 110));
  messagesTextInput.style.height = nextHeight + "px";
}

function handleMessagesTextKeydown(event) {
  if (!event || event.key !== "Enter" || event.shiftKey || event.isComposing) {
    return;
  }
  if (typeof window.matchMedia !== "function" || !window.matchMedia("(min-width: 769px)").matches) {
    return;
  }
  event.preventDefault();
  void sendTextMessage();
}

function setReplyTarget(share) {
  if (!share || !share.id) {
    return;
  }
  state.messagesReplyTo = share;
  updateMessagesReplyBar();
  if (messagesTextInput) {
    try {
      messagesTextInput.focus();
    } catch (error) {
    }
  }
}

function clearMessagesReply() {
  state.messagesReplyTo = null;
  updateMessagesReplyBar();
}

function directSendErrorMessage(error, fallback) {
  const reason = error && error.reason ? String(error.reason) : "";
  if (reason === "rate_limited") {
    return "Слишком часто, попробуйте позже";
  }
  if (reason === "blocked") {
    return "Вы заблокированы этим пользователем";
  }
  return fallback;
}

function scrollToMessageById(messageId) {
  const targetId = String(messageId == null ? "" : messageId);
  if (!messagesThread || !targetId) {
    return;
  }
  const nodes = messagesThread.querySelectorAll("[data-msg-id]");
  let target = null;
  for (let index = 0; index < nodes.length; index += 1) {
    if (nodes[index].dataset && nodes[index].dataset.msgId === targetId) {
      target = nodes[index];
      break;
    }
  }
  if (!target) {
    return;
  }
  try {
    if (typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  } catch (error) {
    try {
      target.scrollIntoView();
    } catch (innerError) {
    }
  }
  target.classList.add("highlighted");
  window.setTimeout(() => {
    target.classList.remove("highlighted");
  }, 1200);
}

let messagesPeerKeyRequestId = 0;

async function refreshPeerKeyStatus(peerUid) {
  const peer = normalizeUid(peerUid);
  syncE2eeSessionUid();
  const token = messagesPeerKeyRequestId += 1;
  if (!peer || peer !== state.activeMessagesPeer) {
    return null;
  }
  if (!isE2eeSupported()) {
    state.messagesPeerKeyStatus = "unsupported";
    activePeerKeyFp = "";
    updateComposerState();
    return null;
  }
  state.messagesPeerKeyStatus = "checking";
  updateComposerState();
  let peerKey = null;
  try {
    peerKey = await fetchPeerKey(peer, backendAdapter, false);
  } catch (error) {
    peerKey = null;
  }
  if (token !== messagesPeerKeyRequestId || peer !== state.activeMessagesPeer) {
    return null;
  }
  if (peerKey) {
    const trust = rememberPeerKeyFingerprint(peer, peerKey.keyFp);
    if (trust.changed) {
      showToast("Внимание: ключ шифрования собеседника изменился", 4200);
    }
    activePeerKeyFp = peerKey.keyFp;
  } else {
    activePeerKeyFp = "";
  }
  state.messagesPeerKeyStatus = peerKey ? "ready" : "missing";
  updateComposerState();
  return peerKey;
}

async function decryptThreadMessages(peerUid, token) {
  if (!isE2eeSupported()) {
    return false;
  }
  const myUid = syncE2eeSessionUid();
  const pending = state.messagesThreadRows.filter((share) =>
    share && share.msg_type === "text" && share.id && !getCachedDecrypted(share.id)
  );
  if (pending.length === 0) {
    return false;
  }
  await Promise.all(pending.map((share) =>
    decryptTextMessage({ share, myUid, backendAdapter })
      .then((result) => {
        noteDecryptResult(share.id, result);
        return result;
      })
      .catch(() => null)
  ));
  if (token !== state.messagesThreadRequestId || state.activeMessagesPeer !== peerUid) {
    return false;
  }
  renderMessagesThread();
  return true;
}

async function decryptOverviewPreviews(token) {
  if (!isE2eeSupported()) {
    return;
  }
  const myUid = syncE2eeSessionUid();
  const pending = state.messagesOverviewPeers
    .map((peer) => (peer && peer.last ? peer.last : null))
    .filter((share) =>
      share && share.msg_type === "text" && share.id && !getCachedDecrypted(share.id)
    );
  if (pending.length === 0) {
    return;
  }
  await Promise.all(pending.map((share) =>
    decryptTextMessage({ share, myUid, backendAdapter })
      .then((result) => {
        noteDecryptResult(share.id, result);
        return result;
      })
      .catch(() => null)
  ));
  if (token !== state.messagesOverviewRequestId) {
    return;
  }
  renderMessagesContacts();
}

async function silentRefreshThread(peerUid) {
  const peer = normalizeUid(peerUid);
  if (!peer || peer !== state.activeMessagesPeer || state.messagesThreadLoading || state.messagesSendBusy) {
    return;
  }
  const token = state.messagesThreadRequestId;
  const myUid = syncE2eeSessionUid();
  try {
    await ensureAuthSession().catch(() => {
    });
    const rows = await backendAdapter.fetchConversation(myUid, peer, MESSAGES_HISTORY_LIMIT);
    if (token !== state.messagesThreadRequestId || state.activeMessagesPeer !== peer ||
      state.messagesThreadLoading || state.messagesSendBusy) {
      return;
    }
    const nextRows = Array.isArray(rows) ? rows : [];
    const currentIds = state.messagesThreadRows
      .map((share) => String(share && share.id ? share.id : ""))
      .join("|");
    const nextIds = nextRows
      .map((share) => String(share && share.id ? share.id : ""))
      .join("|");
    if (currentIds === nextIds) {
      return;
    }
    state.messagesThreadRows = nextRows;
    renderMessagesThread();
    await decryptThreadMessages(peer, token);
    if (token !== state.messagesThreadRequestId || state.activeMessagesPeer !== peer) {
      return;
    }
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
    const myUid = syncE2eeSessionUid();
    const count = await backendAdapter.fetchUnreadCount(myUid);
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
      if (state.activeTab === "messages") {
        if (!state.messagesOverviewLoading) {
          loadMessagesOverview(true);
        }
        if (state.activeMessagesPeer && !state.messagesThreadLoading && !state.messagesSendBusy) {
          void silentRefreshThread(state.activeMessagesPeer);
        }
      }
    }
  }, 30000);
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
  if (share.msg_type === "text") {
    const cached = decryptViewFor(share.id);
    if (cached && cached.ok) {
      return prefix + cached.text;
    }
    if (cached && cached.reason === "peer_fetch_failed") {
      return prefix + "🔒 Временно не удалось проверить ключ";
    }
    if (cached && (cached.reason === "key_mismatch" || cached.reason === "peer_key_mismatch")) {
      return prefix + "🔒 Сообщение для старого ключа";
    }
    return prefix + "🔒 Зашифрованное сообщение";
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
    const blocked = isPeerBlocked(peer.uid);
    const item = document.createElement("div");
    item.className = "messages-contact-item" +
      (peer.unread > 0 ? " unread" : "") +
      (blocked ? " blocked" : "") +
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

    if (blocked) {
      const blockedTag = document.createElement("span");
      blockedTag.className = "messages-blocked-tag";
      blockedTag.textContent = "Заблокирован";
      top.appendChild(blockedTag);
    }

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
    updateComposerState();
    return;
  }
  messagesChatName.textContent = resolveDisplayName(peer.uid);
  messagesChatUid.textContent = peer.uid;
  const known = Boolean(getContact(peer.uid));
  messagesChatAddContact.hidden = known;
  updateComposerState();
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
    ? "Выбрано: " + state.messagesReactionSelection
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
  row.dataset.msgId = share.id == null ? "" : String(share.id);

  const bubble = document.createElement("div");
  bubble.className = "messages-bubble";

  if (share.reply_to_id) {
    const replied = state.messagesThreadRows.find((item) => item && item.id === share.reply_to_id) || null;
    const note = document.createElement("button");
    note.type = "button";
    note.className = "messages-reply-note";
    const author = document.createElement("span");
    author.className = "messages-reply-note-author";
    author.textContent = replied ? resolveDisplayName(replied.from_uid) : "Сообщение";
    const snippet = document.createElement("span");
    snippet.className = "messages-reply-note-text";
    snippet.textContent = replied ? truncateSnippet(replyPreviewText(replied), 80) : "Ответ на сообщение";
    note.appendChild(author);
    note.appendChild(snippet);
    note.addEventListener("click", (event) => {
      event.preventDefault();
      scrollToMessageById(share.reply_to_id);
    });
    bubble.appendChild(note);
  }

  if (share.msg_type === "text") {
    const body = document.createElement("div");
    body.className = "messages-text-body";
    const cached = decryptViewFor(share.id);
    if (cached && cached.ok) {
      body.textContent = cached.text;
    } else if (cached) {
      body.className = "messages-text-body messages-text-locked";
      if (cached.reason === "peer_fetch_failed") {
        body.textContent = "🔒 Нет связи — нажмите для повтора";
        body.classList.add("messages-text-retry");
        body.setAttribute("role", "button");
        body.tabIndex = 0;
        const retryDecrypt = () => {
          decryptTextMessage({
            share,
            myUid: getDeviceId(),
            backendAdapter
          }).then((result) => {
            noteDecryptResult(share.id, result);
          }).catch(() => null).then(() => {
            renderMessagesThread();
          });
        };
        body.addEventListener("click", retryDecrypt);
        body.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            retryDecrypt();
          }
        });
      } else {
        body.textContent = "🔒 Не удалось расшифровать (сообщение для старого ключа)";
      }
    } else {
      body.className = "messages-text-body messages-text-locked";
      body.textContent = "🔒 Расшифровка…";
    }
    bubble.appendChild(body);
  } else if (share.msg_type === "emoji") {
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

  const line = document.createElement("div");
  line.className = "messages-msg-line";
  line.appendChild(bubble);
  if (share.id) {
    const replyButton = document.createElement("button");
    replyButton.type = "button";
    replyButton.className = "messages-reply-btn" +
      (state.messagesReplyTo && state.messagesReplyTo.id === share.id ? " active" : "");
    replyButton.textContent = "↩";
    replyButton.title = "Ответить";
    replyButton.setAttribute("aria-label", "Ответить на сообщение");
    replyButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      setReplyTarget(share);
    });
    line.appendChild(replyButton);
  }
  row.appendChild(line);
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
  const myUid = syncE2eeSessionUid();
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
    void decryptOverviewPreviews(token);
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
  const myUid = syncE2eeSessionUid();
  if (messagesMyUid) {
    messagesMyUid.value = myUid || getDeviceId();
  }
  renderMessagesEmojiQuick();
  renderMessagesContacts();
  updateMessagesChatHeader();
  const keyTask = isE2eeSupported() && myUid
    ? ensureIdentityKey(myUid, backendAdapter).then((identity) => {
      if (identity && identity.published === false) {
        showToast("Ключ шифрования не удалось опубликовать — попробуем при следующем открытии «Сообщений»", 4200);
      }
      return identity;
    }).catch(() => null)
    : Promise.resolve(null);
  const blockedTask = backendAdapter.fetchBlockedUsers()
    .then((list) => {
      const next = new Set();
      if (Array.isArray(list)) {
        list.forEach((uid) => {
          const value = normalizeUid(uid);
          if (value) {
            next.add(value);
          }
        });
      }
      state.messagesBlockedUids = next;
      renderMessagesContacts();
      updateMessagesChatHeader();
      updateComposerState();
      return list;
    })
    .catch(() => []);
  loadMessagesOverview(true);
  if (state.activeMessagesPeer) {
    loadMessagesThread(state.activeMessagesPeer);
  }
  await Promise.allSettled([keyTask, blockedTask]);
  updateComposerState();
}

let chatHistoryPushed = false;

function isMobileChatLayout() {
  return window.matchMedia("(max-width: 768px)").matches;
}

function showMessagesList(options) {
  const fromHistory = Boolean(options && options.fromHistory);
  messagesPage.classList.remove("chat-open");
  state.activeMessagesPeer = "";
  state.messagesOpenReactionFor = "";
  state.messagesReactionSelection = "";
  state.messagesReplyTo = null;
  state.messagesEmojiDrawerOpen = false;
  state.messagesPeerKeyStatus = "unknown";
  activePeerKeyFp = "";
  updateMessagesChatHeader();
  renderMessagesContacts();
  if (chatHistoryPushed) {
    chatHistoryPushed = false;
    if (!fromHistory) {
      popHistoryLayer();
    }
  }
}

async function loadMessagesThread(peerUid) {
  const peer = normalizeUid(peerUid);
  if (!peer) {
    return;
  }
  const token = state.messagesThreadRequestId += 1;
  await ensureAuthSession().catch(() => {
  });
  const myUid = syncE2eeSessionUid();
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
    await decryptThreadMessages(peer, token);
    if (token !== state.messagesThreadRequestId || state.activeMessagesPeer !== peer) {
      return;
    }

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
  syncE2eeSessionUid();
  state.activeMessagesPeer = peer;
  messagesPage.classList.add("chat-open");
  state.messagesOpenReactionFor = "";
  state.messagesReactionSelection = "";
  state.messagesReplyTo = null;
  state.messagesEmojiDrawerOpen = false;
  state.messagesPeerKeyStatus = isE2eeSupported() ? "checking" : "unsupported";
  activePeerKeyFp = "";
  renderMessagesContacts();
  updateMessagesChatHeader();
  updateComposerState();
  void refreshPeerKeyStatus(peer);
  loadMessagesThread(peer);
  if (!isNativePlatform() && isMobileChatLayout() && !chatHistoryPushed) {
    chatHistoryPushed = pushHistoryLayer("messagesChat");
  }
}

async function sendEmojiMessage(char) {
  const emoji = String(char == null ? "" : char);
  const peer = state.activeMessagesPeer;
  if (!emoji || !peer || state.messagesSendBusy) {
    return;
  }
  if (isPeerBlocked(peer)) {
    showToast("Вы заблокировали этого пользователя");
    return;
  }
  const replyId = state.messagesReplyTo && state.messagesReplyTo.id ? String(state.messagesReplyTo.id) : null;
  state.messagesSendBusy = true;
  updateComposerState();
  try {
    const created = await backendAdapter.postDirectShare({
      from_uid: getDeviceId(),
      to_uid: peer,
      msg_type: "emoji",
      emoji,
      reply_to_id: replyId || null
    });
    if (!created) {
      throw new Error("empty response");
    }
    state.messagesThreadRows.push(created);
    state.messagesReplyTo = null;
    updateMessagesReplyBar();
    renderMessagesThread();
    scrollMessagesToBottom();
    updateOverviewAfterSent(created, peer);
    showToast("Эмодзи отправлено");
  } catch (error) {
    showToast(directSendErrorMessage(error, "Не удалось отправить эмодзи"));
  } finally {
    state.messagesSendBusy = false;
    updateComposerState();
  }
}

function currentMemeSharePayload() {
  if (!state.currentSeed || state.emptyMode) {
    return null;
  }
  const entry = state.cards[state.activeIndex];
  const override = entry && entry.override ? entry.override : null;
  if (!override) {
    const info = entryRenderInfo(entry);
    if (info) {
      return {
        seed: state.currentSeed,
        bg_mode: info.bgMode,
        text_mode: info.mode,
        text_pos: info.textLines,
        top_text: info.captions.top ? normalizeCaption(info.captions.top) : "",
        bottom_text: info.captions.bottom ? normalizeCaption(info.captions.bottom) : ""
      };
    }
  }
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
  const peer = state.activeMessagesPeer;
  if (!peer || state.messagesSendBusy) {
    return;
  }
  if (isPeerBlocked(peer)) {
    showToast("Вы заблокировали этого пользователя");
    return;
  }
  const payload = currentMemeSharePayload();
  if (!payload) {
    showToast("Нет активного мема в генераторе");
    return;
  }
  const replyId = state.messagesReplyTo && state.messagesReplyTo.id ? String(state.messagesReplyTo.id) : null;
  state.messagesSendBusy = true;
  updateComposerState();
  try {
    const created = await backendAdapter.postDirectShare(Object.assign({
      from_uid: getDeviceId(),
      to_uid: peer,
      msg_type: "meme",
      reply_to_id: replyId || null
    }, payload));
    if (!created) {
      throw new Error("empty response");
    }
    state.messagesThreadRows.push(created);
    state.messagesReplyTo = null;
    updateMessagesReplyBar();
    renderMessagesThread();
    scrollMessagesToBottom();
    updateOverviewAfterSent(created, peer);
    showToast("Мем отправлен");
  } catch (error) {
    showToast(directSendErrorMessage(error, "Не удалось отправить мем"));
  } finally {
    state.messagesSendBusy = false;
    updateComposerState();
  }
}

async function sendTextMessage() {
  const peer = state.activeMessagesPeer;
  if (!peer || state.messagesSendBusy) {
    return;
  }
  const raw = messagesTextInput ? String(messagesTextInput.value == null ? "" : messagesTextInput.value) : "";
  if (raw.trim() === "") {
    return;
  }
  if (raw.length > DIRECT_TEXT_MAX_CHARS) {
    showToast("Сообщение длиннее " + DIRECT_TEXT_MAX_CHARS + " символов");
    return;
  }
  if (isPeerBlocked(peer)) {
    showToast("Вы заблокировали этого пользователя");
    return;
  }
  if (!isE2eeSupported()) {
    showToast("Шифрование недоступно в этом браузере");
    return;
  }
  const myUid = syncE2eeSessionUid();
  let peerKey = null;
  try {
    peerKey = await fetchPeerKey(peer, backendAdapter, false);
  } catch (error) {
    peerKey = null;
  }
  if (!peerKey) {
    state.messagesPeerKeyStatus = "missing";
    updateComposerState();
    showToast("Собеседник ещё не активировал шифрование");
    return;
  }
  if (state.activeMessagesPeer !== peer) {
    return;
  }
  const trust = rememberPeerKeyFingerprint(peer, peerKey.keyFp);
  if (trust.changed) {
    showToast("Внимание: ключ шифрования собеседника изменился", 4200);
  }
  activePeerKeyFp = peerKey.keyFp;
  state.messagesPeerKeyStatus = "ready";
  state.messagesSendBusy = true;
  updateComposerState();
  const replyId = state.messagesReplyTo && state.messagesReplyTo.id ? String(state.messagesReplyTo.id) : null;
  try {
    const encrypted = await encryptTextMessage({
      fromUid: myUid,
      toUid: peer,
      plaintext: raw,
      peerKey,
      backendAdapter
    });
    const created = await backendAdapter.postDirectShare(Object.assign({
      from_uid: myUid,
      to_uid: peer,
      msg_type: "text",
      reply_to_id: replyId || null
    }, encrypted));
    if (!created) {
      throw new Error("empty response");
    }
    primeDecryptedCache(created.id, raw);
    state.messagesThreadRows.push(created);
    state.messagesReplyTo = null;
    updateMessagesReplyBar();
    if (messagesTextInput) {
      messagesTextInput.value = "";
    }
    updateMessagesTextInputState();
    renderMessagesThread();
    scrollMessagesToBottom();
    updateOverviewAfterSent(created, peer);
    showToast("Сообщение отправлено");
  } catch (error) {
    if (messagesTextInput) {
      messagesTextInput.value = raw;
    }
    updateMessagesTextInputState();
    showToast(directSendErrorMessage(error, "Не удалось отправить сообщение. Проверьте сеть"));
  } finally {
    state.messagesSendBusy = false;
    updateComposerState();
  }
}

async function sendEmojiReply(share, char) {
  if (!share || !state.activeMessagesPeer || state.messagesSendBusy) {
    return;
  }
  const peer = state.activeMessagesPeer;
  if (isPeerBlocked(peer)) {
    showToast("Вы заблокировали этого пользователя");
    return;
  }
  const emoji = String(char == null ? "" : char);
  if (!emoji) {
    return;
  }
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
    showToast(directSendErrorMessage(error, "Не удалось отправить ответ"));
  } finally {
    state.messagesSendBusy = false;
    updateComposerState();
    renderMessagesThread();
  }
}

async function toggleBlockActivePeer() {
  const peer = state.activeMessagesPeer;
  if (!peer) {
    return;
  }
  const blocked = isPeerBlocked(peer);
  if (!blocked) {
    const confirmed = window.confirm(
      "Заблокировать пользователя «" + resolveDisplayName(peer) + "»? Он не сможет отправлять вам сообщения."
    );
    if (!confirmed) {
      return;
    }
  }
  try {
    const ok = blocked
      ? await backendAdapter.unblockUser(peer)
      : await backendAdapter.blockUser(peer);
    if (!ok) {
      throw new Error("block action failed");
    }
    const set = blockedUidSet();
    if (blocked) {
      set.delete(peer);
    } else {
      set.add(peer);
    }
    renderMessagesContacts();
    updateMessagesChatHeader();
    updateComposerState();
    showToast(blocked ? "Пользователь разблокирован" : "Пользователь заблокирован");
  } catch (error) {
    showToast(blocked ? "Не удалось разблокировать" : "Не удалось заблокировать");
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

let previewMeme = null;
let previewHistoryPushed = false;
let previewGesture = null;

function previewPayloadFromShare(share) {
  if (!share || share.msg_type === "emoji") {
    return null;
  }
  const seed = canonicalSeed(share.seed);
  if (seed === null) {
    return null;
  }
  const pos = normalizeTextPos(share.text_pos, share.top_text, share.bottom_text);
  return {
    seed,
    bg: normalizeBgMode(share.bg_mode),
    textMode: normalizeTextMode(share.text_mode),
    pos,
    top: pos === "bottom" ? "" : String(share.top_text == null ? "" : share.top_text),
    bottom: pos === "top" ? "" : String(share.bottom_text == null ? "" : share.bottom_text),
    memeId: share.id ? String(share.id) : ""
  };
}

function syncPreviewLikeButton(liked) {
  if (!memePreviewLike) {
    return;
  }
  memePreviewLike.classList.toggle("liked", liked);
  memePreviewLike.setAttribute("aria-pressed", String(liked));
  const label = memePreviewLike.querySelector("span");
  if (label) {
    label.textContent = liked ? "Убрать" : "Лайк";
  }
  if (memePreviewLikeIcon) {
    memePreviewLikeIcon.src = liked ? "icons/like.png" : "icons/like_empty.png";
  }
}

function resetPreviewGesture() {
  previewGesture = null;
  if (memePreviewPanel) {
    memePreviewPanel.style.transition = "";
    memePreviewPanel.style.transform = "";
    memePreviewPanel.style.opacity = "";
  }
}

function openMemePreview(share) {
  const payload = previewPayloadFromShare(share);
  if (!payload) {
    showToast("В этом меме некорректный seed");
    return false;
  }
  previewMeme = payload;
  if (memePreviewSeed) {
    memePreviewSeed.textContent = "SEED #" + shortSeed(payload.seed);
  }
  if (memePreviewBadge) {
    memePreviewBadge.textContent = "#m=" + (payload.memeId || shortSeed(payload.seed));
    memePreviewBadge.hidden = !payload.memeId;
  }
  resetPreviewGesture();
  const previewCreatedAt = Date.parse(share && share.created_at ? share.created_at : "");
  const legacyWikimedia = Number.isFinite(previewCreatedAt) && previewCreatedAt < LEGACY_WIKIMEDIA_BEFORE_MS;
  try {
    renderMeme(memePreviewCanvas, payload.seed, {
      bgMode: payload.bg,
      captions: { top: payload.top, bottom: payload.bottom },
      key: "preview|" + payload.seed + "|" + payload.bg + "|" + payload.textMode + "|" + payload.pos + "|" + payload.top + "|" + payload.bottom +
        "|legacy:" + (legacyWikimedia ? "1" : "0") + "|skip:1",
      longText: isLongTextMode(payload.textMode),
      legacyWikimedia,
      skipSeenDedup: true
    });
  } catch (error) {
  }
  syncPreviewLikeButton(state.likedSeeds.has(payload.seed));
  memePreviewOverlay.hidden = false;
  if (!isNativePlatform() && !previewHistoryPushed) {
    previewHistoryPushed = pushHistoryLayer("memePreview");
  }
  return true;
}

function closeMemePreview(options) {
  const fromHistory = Boolean(options && options.fromHistory);
  if (!memePreviewOverlay.hidden) {
    memePreviewOverlay.hidden = true;
    cancelOnlinePhoto(memePreviewCanvas);
    delete memePreviewCanvas.dataset.pendingKey;
    delete memePreviewCanvas.dataset.renderKey;
    delete memePreviewCanvas.dataset.photoUrl;
  }
  previewMeme = null;
  resetPreviewGesture();
  if (previewHistoryPushed) {
    previewHistoryPushed = false;
    if (!fromHistory) {
      popHistoryLayer();
    }
  }
}

function togglePreviewLike() {
  if (!previewMeme) {
    return;
  }
  const seed = previewMeme.seed;
  const wasLiked = state.likedSeeds.has(seed);
  if (wasLiked) {
    state.likedSeeds.delete(seed);
  } else {
    state.likedSeeds.add(seed);
  }
  saveLikes();
  state.likedOrder = getLikedOrder();
  syncPreviewLikeButton(!wasLiked);
  showToast(wasLiked ? "Убрано из лайкнутых" : "Сохранено в лайкнутые");
}

function downloadPreviewMeme() {
  if (!previewMeme) {
    return;
  }
  const seed = previewMeme.seed.length > 26
    ? previewMeme.seed.slice(0, 13) + "-" + previewMeme.seed.slice(-9)
    : previewMeme.seed;
  saveImage(memePreviewCanvas, "babylon-meme-preview-" + (memeFileId(seed) || "meme") + ".png");
}

async function sharePreviewMeme() {
  if (!previewMeme) {
    return;
  }
  const payload = previewMeme;
  const url = shareUrl();
  let code = "";
  try {
    code = await backendAdapter.encodeShareSeed({ seed: payload.seed, bg: payload.bg, text: payload.textMode });
  } catch (error) {
    code = "";
  }
  state.shareContext = {
    url,
    seed: payload.seed,
    code,
    memeId: payload.memeId || null,
    bg: payload.bg,
    textMode: payload.textMode,
    textPos: payload.pos,
    topText: payload.top,
    bottomText: payload.bottom
  };
  await shareLink(url, code, payload.seed);
}

function initMemePreview() {
  if (!memePreviewOverlay || memePreviewOverlay.dataset.bound === "1") {
    return;
  }
  memePreviewOverlay.dataset.bound = "1";

  memePreviewClose.addEventListener("click", () => closeMemePreview());
  memePreviewLike.addEventListener("click", togglePreviewLike);
  memePreviewDownload.addEventListener("click", downloadPreviewMeme);
  memePreviewShare.addEventListener("click", () => {
    void sharePreviewMeme();
  });
  memePreviewOverlay.addEventListener("click", (event) => {
    if (event.target === memePreviewOverlay) {
      closeMemePreview();
    }
  });

  memePreviewPanel.addEventListener("touchstart", (event) => {
    if (event.touches.length !== 1) {
      return;
    }
    if (event.target instanceof Element && event.target.closest("button")) {
      return;
    }
    const touch = event.touches[0];
    previewGesture = { x: touch.clientX, y: touch.clientY, dx: 0, dy: 0 };
    memePreviewPanel.style.transition = "none";
  }, { passive: true });

  memePreviewPanel.addEventListener("touchmove", (event) => {
    if (!previewGesture || event.touches.length !== 1) {
      return;
    }
    const touch = event.touches[0];
    const dx = touch.clientX - previewGesture.x;
    const dy = touch.clientY - previewGesture.y;
    previewGesture.dx = dx;
    previewGesture.dy = dy;
    const moveX = Math.min(Math.max(0, dx), 190);
    const moveY = Math.min(Math.max(0, dy), 230);
    memePreviewPanel.style.transform = "translate(" + moveX + "px, " + moveY + "px)";
    memePreviewPanel.style.opacity = String(Math.max(0.4, 1 - Math.max(moveX / 340, moveY / 440)));
  }, { passive: true });

  const finishGesture = (event) => {
    if (!previewGesture) {
      return;
    }
    const gesture = previewGesture;
    previewGesture = null;
    let dx = gesture.dx;
    let dy = gesture.dy;
    if (event.changedTouches && event.changedTouches.length > 0) {
      dx = event.changedTouches[0].clientX - gesture.x;
      dy = event.changedTouches[0].clientY - gesture.y;
    }
    const shouldClose = (dx > 65 && dx > Math.abs(dy) * 1.4) || dy > 85;
    if (shouldClose) {
      closeMemePreview();
      return;
    }
    resetPreviewGesture();
  };

  memePreviewPanel.addEventListener("touchend", finishGesture, { passive: true });
  memePreviewPanel.addEventListener("touchcancel", finishGesture, { passive: true });
}

function openMemeFromMessage(share) {
  return openMemePreview(share);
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

export {
  setUnreadBadge,
  refreshInboxBadge,
  startUnreadPolling,
  loadMessagesOverview,
  openMessagesPage,
  showMessagesList,
  loadMessagesThread,
  selectMessagesPeer,
  renderMessagesContacts,
  updateMessagesChatHeader,
  renderMessagesThread,
  renderMessagesReactionPicker,
  createMessageNode,
  renderMessagesEmojiQuick,
  sendEmojiMessage,
  sendCurrentMemeFromMessages,
  sendTextMessage,
  sendEmojiReply,
  setReplyTarget,
  clearMessagesReply,
  toggleBlockActivePeer,
  toggleMessagesEmojiDrawer,
  updateMessagesTextInputState,
  handleMessagesTextKeydown,
  refreshPeerKeyStatus,
  describeDirectShare,
  setMessagesReaction,
  toggleMessagesReactionPicker,
  openMemeFromMessage,
  openMemePreview,
  closeMemePreview,
  togglePreviewLike,
  downloadPreviewMeme,
  sharePreviewMeme,
  initMemePreview,
  addMessagesContact,
  renameMessagesContact,
  deleteMessagesContact,
  submitMessagesContact,
  copyMyUidValue,
  shareMyUidValue
};
