// Messages page: contacts list, thread, emoji and meme sharing.
import {
  EMOJI_LIST,
  MESSAGES_HISTORY_LIMIT,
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
import { saveLikes } from "../core/storage.js";
import { ensureAuthSession } from "../core/auth.js";
import { getDeviceId, normalizeUid, isSafeUid, uidValidationMessage } from "../core/identity.js";
import { backendAdapter, statsCount } from "../core/backend.js";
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
  messagesPage,
  messagesThread,
  messagesEmojiQuick,
  messagesSendMeme,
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
  if (!isNativePlatform() && isMobileChatLayout() && !chatHistoryPushed) {
    chatHistoryPushed = pushHistoryLayer("messagesChat");
  }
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
  sendEmojiReply,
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
