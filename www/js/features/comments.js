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
  commentInput,
  commentSend
} = dom;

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
  uiActions.closeFilters();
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

export {
  openComments,
  closeComments,
  createCommentNode,
  renderComments,
  loadComments,
  submitComment
};
