// Community comments bottom sheet.
import { state } from "../state.js";
import { dom, showToast } from "../dom.js";
import { getDeviceId } from "../core/identity.js";
import { backendAdapter, statsCount } from "../core/backend.js";
import { resolveDisplayName, formatWhen } from "./contacts.js";
import { uiActions } from "../ui/actions.js";

const {
  commentsBackdrop,
  commentsSheet,
  commentsList,
  commentsEmpty,
  commentsCountLabel,
  replyBar,
  replyBarText,
  commentInput,
  commentSend
} = dom;

const REPLY_SNIPPET_MAX = 48;

function normalizeId(value) {
  return value == null ? "" : String(value).trim();
}

function commentTime(comment) {
  const time = Date.parse(comment && comment.created_at ? comment.created_at : "");
  return Number.isNaN(time) ? 0 : time;
}

function sortRoots(a, b) {
  return commentTime(b) - commentTime(a);
}

function sortReplies(a, b) {
  return commentTime(a) - commentTime(b);
}

function replySnippet(value) {
  const text = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  if (text.length <= REPLY_SNIPPET_MAX) {
    return text;
  }
  return text.slice(0, REPLY_SNIPPET_MAX) + "…";
}

function renderReplyBar() {
  const target = state.replyTarget;
  if (!replyBar || !replyBarText) {
    return;
  }
  if (!target) {
    replyBar.hidden = true;
    replyBarText.textContent = "";
    return;
  }
  replyBarText.textContent = "Ответ " + target.authorName + ": «" + replySnippet(target.text) + "»";
  replyBar.hidden = false;
}

function cancelReply() {
  state.replyTarget = null;
  renderReplyBar();
  commentInput.focus();
}

function startReply(comment) {
  const id = normalizeId(comment && comment.id);
  if (!id) {
    return;
  }
  state.replyTarget = {
    id,
    authorName: resolveDisplayName(comment.device_id),
    text: String(comment && comment.text == null ? "" : comment.text)
  };
  renderReplyBar();
  commentInput.focus();
}

function openComments(meme, onCountChange) {
  const id = String(meme && meme.id ? meme.id : "");
  if (!id) {
    return;
  }
  state.commentsContext = {
    id,
    count: statsCount(meme.comments_count),
    onCountChange: typeof onCountChange === "function" ? onCountChange : null,
    items: []
  };
  state.replyTarget = null;
  renderReplyBar();
  commentsCountLabel.textContent = String(state.commentsContext.count);
  commentsList.replaceChildren();
  commentsEmpty.hidden = true;
  commentInput.value = "";
  commentsBackdrop.hidden = false;
  commentsSheet.hidden = false;
  uiActions.closeFilters();
  state.commentsRequestId += 1;
  loadComments(state.commentsRequestId);
}

function closeComments() {
  state.commentsRequestId += 1;
  state.commentsContext = null;
  state.replyTarget = null;
  renderReplyBar();
  commentsBackdrop.hidden = true;
  commentsSheet.hidden = true;
  commentInput.value = "";
}

function createCommentNode(comment, options) {
  const settings = options && typeof options === "object" ? options : {};
  const item = document.createElement("div");
  item.className = "comment-item";
  if (settings.isReply) {
    item.classList.add("is-reply");
  }
  if (settings.orphanReply) {
    item.classList.add("is-orphan-reply");
  }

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

  const replyButton = document.createElement("button");
  replyButton.type = "button";
  replyButton.className = "comment-reply-button";
  replyButton.textContent = "Ответить";
  replyButton.addEventListener("click", () => startReply(comment));

  const likeButton = document.createElement("button");
  likeButton.type = "button";
  likeButton.className = "comment-like-button";
  const likeIcon = document.createElement("span");
  likeIcon.className = "comment-like-icon";
  likeIcon.textContent = "♥";
  likeIcon.setAttribute("aria-hidden", "true");
  const likeCount = document.createElement("span");
  likeCount.className = "comment-like-count";
  likeButton.appendChild(likeIcon);
  likeButton.appendChild(likeCount);

  let likeBusy = false;

  function renderCommentLike() {
    const liked = Boolean(comment.likedByMe);
    likeButton.classList.toggle("liked", liked);
    likeButton.setAttribute("aria-pressed", String(liked));
    likeButton.setAttribute("aria-label", liked ? "Убрать лайк с комментария" : "Лайкнуть комментарий");
    likeCount.textContent = String(statsCount(comment.likes_count));
    likeButton.disabled = likeBusy || !normalizeId(comment.id);
  }

  likeButton.addEventListener("click", async () => {
    const id = normalizeId(comment.id);
    if (!id || likeBusy) {
      return;
    }
    likeBusy = true;
    renderCommentLike();
    try {
      const result = await backendAdapter.toggleCommentLike(id);
      if (result) {
        comment.likedByMe = Boolean(result.liked);
        comment.likes_count = statsCount(result.likes_count);
      }
    } catch (error) {
      showToast("Не удалось изменить лайк");
    } finally {
      likeBusy = false;
      renderCommentLike();
    }
  });

  renderCommentLike();

  const actions = document.createElement("div");
  actions.className = "comment-actions";
  actions.appendChild(likeButton);
  actions.appendChild(replyButton);
  meta.appendChild(actions);

  item.appendChild(meta);

  if (settings.parentAuthorName) {
    const replyTo = document.createElement("span");
    replyTo.className = "comment-reply-to";
    replyTo.textContent = "→ " + settings.parentAuthorName;
    item.appendChild(replyTo);
  } else if (settings.orphanReply) {
    const replyTo = document.createElement("span");
    replyTo.className = "comment-reply-to";
    replyTo.textContent = "→ ответ на комментарий";
    item.appendChild(replyTo);
  }

  const text = document.createElement("div");
  text.className = "comment-text";
  text.textContent = comment.text;

  item.appendChild(text);
  return item;
}

function buildCommentEntries(list) {
  const byId = new Map();
  list.forEach((comment) => {
    const id = normalizeId(comment && comment.id);
    if (id) {
      byId.set(id, comment);
    }
  });

  function findRoot(comment) {
    let current = comment;
    const visited = new Set();
    let depth = 0;
    while (current && normalizeId(current.parent_id) && depth < 50) {
      const parentId = normalizeId(current.parent_id);
      if (visited.has(parentId)) {
        return null;
      }
      visited.add(parentId);
      const parent = byId.get(parentId);
      if (!parent) {
        return null;
      }
      current = parent;
      depth += 1;
    }
    return current;
  }

  const rootEntries = [];
  const repliesByRoot = new Map();

  list.forEach((comment) => {
    if (!normalizeId(comment.parent_id)) {
      rootEntries.push({ comment, isReply: false, orphanReply: false });
      return;
    }
    const root = findRoot(comment);
    if (!root) {
      rootEntries.push({ comment, isReply: false, orphanReply: true });
      return;
    }
    const rootId = normalizeId(root.id);
    if (!repliesByRoot.has(rootId)) {
      repliesByRoot.set(rootId, []);
    }
    repliesByRoot.get(rootId).push(comment);
  });

  rootEntries.sort((a, b) => sortRoots(a.comment, b.comment));

  const entries = [];
  rootEntries.forEach((entry) => {
    entries.push(entry);
    if (entry.orphanReply) {
      return;
    }
    const replies = repliesByRoot.get(normalizeId(entry.comment.id));
    if (!replies) {
      return;
    }
    replies.sort(sortReplies).forEach((reply) => {
      const parent = byId.get(normalizeId(reply.parent_id));
      entries.push({
        comment: reply,
        isReply: true,
        parentAuthorName: parent ? resolveDisplayName(parent.device_id) : "",
        orphanReply: false
      });
    });
  });
  return entries;
}

function renderComments(list) {
  const items = Array.isArray(list) ? list : [];
  commentsList.replaceChildren();
  commentsEmpty.hidden = items.length > 0;
  commentsEmpty.textContent = "Пока нет комментариев. Будьте первым.";
  buildCommentEntries(items).forEach((entry) => {
    commentsList.appendChild(createCommentNode(entry.comment, entry));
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
    context.items = Array.isArray(list) ? list : [];
    renderComments(context.items);
  } catch (error) {
    if (token !== state.commentsRequestId || state.commentsContext !== context) {
      return;
    }
    context.items = [];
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

  const replyTarget = state.replyTarget;
  const parentId = replyTarget && replyTarget.id ? replyTarget.id : null;

  state.commentsBusy = true;
  commentSend.disabled = true;
  try {
    const created = await backendAdapter.postComment({
      meme_id: context.id,
      device_id: getDeviceId(),
      text,
      parent_id: parentId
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
    state.replyTarget = null;
    renderReplyBar();
    const items = Array.isArray(context.items) ? context.items.slice() : [];
    items.push(created);
    context.items = items;
    renderComments(items);
    showToast(parentId ? "Ответ добавлен" : "Комментарий добавлен");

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

export {
  openComments,
  closeComments,
  cancelReply,
  createCommentNode,
  renderComments,
  loadComments,
  submitComment
};
