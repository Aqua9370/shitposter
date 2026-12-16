// Community feed: filters, cards, publish and single-meme view.
import {
  WIDTH,
  HEIGHT,
  RAIL_ICONS,
  setRailIcon,
  normalizeBgMode,
  normalizeTextMode,
  deriveTextPos,
  LEGACY_WIKIMEDIA_BEFORE_MS
} from "../config.js";
import { state } from "../state.js";
import { dom, showToast, copyText } from "../dom.js";
import { saveCommunityLikes, memeContentKey, getPublishedMeme, rememberPublishedMeme } from "../core/storage.js";
import { backendAdapter, statsCount } from "../core/backend.js";
import { getDeviceId } from "../core/identity.js";
import { shortSeed } from "../engine/prng.js";
import { getMemeText, normalizeCaption, isLongTextMode } from "../engine/text.js";
import { renderMeme } from "../ui/render.js";
import { openCaptionOverlay } from "../ui/captionOverlay.js";
import { switchTab } from "../ui/tabs.js";
import { attachDoubleTapLike } from "../ui/doubleTapLike.js";
import { cancelCanvasLoads, entryRenderInfo } from "./feed.js";
import { openComments } from "./comments.js";
import { memeFileId, saveImage, openShareDialog } from "./nativeShare.js";

const {
  communityFeed,
  communitySortButtons,
  communityPeriodButtons,
  publishButton
} = dom;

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
  const createdAt = Date.parse(data.created_at == null ? "" : String(data.created_at));
  const legacyWikimedia = Number.isFinite(createdAt) && createdAt < LEGACY_WIKIMEDIA_BEFORE_MS;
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

  const myUid = getDeviceId();
  const isOp = Boolean(myUid && data.device_id && data.device_id === myUid);
  let currentCaption = typeof data.caption === "string" ? data.caption : "";

  const captionRow = document.createElement("div");
  captionRow.className = "meme-caption-row";

  const captionText = document.createElement("p");
  captionText.className = "meme-caption";
  captionText.textContent = currentCaption;
  captionText.hidden = !currentCaption;
  captionRow.appendChild(captionText);

  let editCaptionBtn = null;
  if (isOp) {
    editCaptionBtn = document.createElement("button");
    editCaptionBtn.type = "button";
    editCaptionBtn.className = "meme-caption-edit";
    editCaptionBtn.textContent = "✎";
    editCaptionBtn.title = currentCaption ? "Изменить подпись" : "Добавить подпись";
    editCaptionBtn.setAttribute("aria-label", editCaptionBtn.title);
    captionRow.appendChild(editCaptionBtn);

    editCaptionBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openCaptionOverlay({
        mode: "edit",
        caption: currentCaption,
        onSubmit: async (cleanCaption) => {
          let nextCaption = cleanCaption;
          try {
            const updated = await backendAdapter.updateMemeCaption(id, cleanCaption);
            if (updated && typeof updated.caption === "string") {
              nextCaption = updated.caption;
            }
          } catch (error) {
            showToast("Не удалось обновить подпись");
            return false;
          }
          currentCaption = nextCaption;
          data.caption = nextCaption;
          const stored = state.communityMemes.find((item) => item && String(item.id) === id);
          if (stored) {
            stored.caption = nextCaption;
          }
          captionText.textContent = nextCaption;
          captionText.hidden = !nextCaption;
          editCaptionBtn.title = nextCaption ? "Изменить подпись" : "Добавить подпись";
          editCaptionBtn.setAttribute("aria-label", editCaptionBtn.title);
          showToast("Подпись обновлена");
          return true;
        }
      });
    });
  }

  if (currentCaption || isOp) {
    stage.appendChild(captionRow);
  }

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

  function replayLikePop() {
    likeBtn.classList.remove("pop");
    void likeBtn.offsetWidth;
    likeBtn.classList.add("pop");
    window.setTimeout(() => likeBtn.classList.remove("pop"), 360);
  }

  async function performLike() {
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

    replayLikePop();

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
  }

  likeBtn.addEventListener("click", performLike);

  attachDoubleTapLike(stage, {
    isBlocked: (target) => {
      if (!(target instanceof Element)) {
        return true;
      }
      return Boolean(target.closest("button, a, input, textarea, select, label, .meme-badge, .meme-caption-row, .community-meta, [contenteditable='true']"));
    },
    onDoubleTap: () => {
      if (!id) {
        return;
      }
      if (state.communityLikedIds.has(id)) {
        replayLikePop();
      } else {
        void performLike();
      }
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

  const key = "cm:" + id + "|" + bg + "|" + seedString +
    "|legacy:" + (legacyWikimedia ? "1" : "0") + "|skip:1";
  try {
    renderMeme(canvas, seedString, {
      bgMode: bg,
      captions,
      key,
      longText: isLongTextMode(textMode),
      legacyWikimedia,
      skipSeenDedup: true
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

function communityPayloadFor(entry) {
  const info = entryRenderInfo(entry);
  if (info) {
    return {
      device_id: getDeviceId(),
      seed: entry.seed,
      bg_mode: info.bgMode,
      text_mode: info.mode,
      top_text: info.captions.top ? normalizeCaption(info.captions.top) : "",
      bottom_text: info.captions.bottom ? normalizeCaption(info.captions.bottom) : "",
      likes: 0,
      views: 0
    };
  }
  const source = entry.captions || getMemeText(entry.seed);
  return {
    device_id: getDeviceId(),
    seed: entry.seed,
    bg_mode: entry.bgMode || state.backgroundMode,
    text_mode: state.mode,
    top_text: state.textLines === "bottom" ? "" : normalizeCaption(source.top),
    bottom_text: state.textLines === "top" ? "" : normalizeCaption(source.bottom),
    likes: 0,
    views: 0
  };
}

function publishedMemeIdForSeed(seed) {
  const value = String(seed == null ? "" : seed);
  if (!value) {
    return "";
  }
  const entry = state.cards.find((item) => item && item.seed === value) || null;
  const info = entryRenderInfo(entry);
  const source = info ? info.captions : (entry && entry.captions) || getMemeText(value);
  const keyMeme = {
    seed: value,
    bg_mode: info ? info.bgMode : (entry && entry.bgMode) || state.backgroundMode,
    text_mode: info ? info.mode : state.mode,
    top_text: info
      ? (info.captions.top ? normalizeCaption(info.captions.top) : "")
      : (state.textLines === "bottom" ? "" : normalizeCaption(source.top)),
    bottom_text: info
      ? (info.captions.bottom ? normalizeCaption(info.captions.bottom) : "")
      : (state.textLines === "top" ? "" : normalizeCaption(source.bottom))
  };
  const contentKey = memeContentKey(keyMeme);
  const cached = getPublishedMeme(contentKey);
  if (cached && cached.id) {
    return cached.id;
  }
  const match = state.communityMemes.find((item) => item && memeContentKey(item) === contentKey);
  if (match && match.id) {
    const id = String(match.id);
    rememberPublishedMeme(contentKey, { id, shortId: id });
    return id;
  }
  return "";
}

function syncCommunityLike(seed, liked) {
  const id = publishedMemeIdForSeed(seed);
  if (!id) {
    return;
  }
  if (liked) {
    state.communityLikedIds.add(id);
  } else {
    state.communityLikedIds.delete(id);
  }
  saveCommunityLikes();
  const meme = state.communityMemes.find((item) => item && String(item.id) === id);
  if (meme) {
    const current = statsCount(meme.likes);
    meme.likes = Math.max(0, liked ? current + 1 : current - 1);
  }
  if (state.activeTab === "community" && state.communityMemes.length > 0) {
    renderCommunityFeed();
  }
}

async function publishCurrent() {
  if (state.isPublishing) {
    return;
  }
  if (state.emptyMode || state.cards.length === 0 || !state.currentSeed) {
    showToast("Нет активного мема");
    return;
  }
  const entry = state.cards[state.activeIndex];
  if (!entry) {
    showToast("Нет активного мема");
    return;
  }

  const contentKey = memeContentKey(communityPayloadFor(entry));
  const cached = getPublishedMeme(contentKey);
  const localMatch = state.communityMemes.find((item) => item && memeContentKey(item) === contentKey);

  if (cached || localMatch) {
    await performPublish(entry, "", contentKey);
    return;
  }

  openCaptionOverlay({
    mode: "publish",
    caption: "",
    onSubmit: async (caption) => performPublish(entry, caption, contentKey)
  });
}

async function performPublish(entry, caption, contentKey) {
  if (state.isPublishing) {
    return false;
  }

  const payload = communityPayloadFor(entry);
  const publishPayload = Object.assign({}, payload, { caption });
  const likedInGenerator = state.likedSeeds.has(entry.seed);

  state.isPublishing = true;
  publishButton.disabled = true;
  try {
    const cached = getPublishedMeme(contentKey);
    const result = cached
      ? { id: cached.id, shortId: cached.shortId, duplicate: true, contentKey, meme: null, cached: true }
      : await backendAdapter.publishMeme(publishPayload);
    if (!result || !result.id) {
      throw new Error("no id");
    }
    const id = String(result.id);
    const shortId = String(result.shortId || id);
    rememberPublishedMeme(contentKey, { id, shortId });
    const code = "#m=" + shortId;

    if (result.duplicate) {
      let existing = result.meme || null;
      if (likedInGenerator && !state.communityLikedIds.has(id)) {
        if (!existing) {
          existing = await backendAdapter.getMemeByShortId(id).catch(() => null);
        }
        if (existing) {
          const nextLikes = statsCount(existing.likes) + 1;
          try {
            await backendAdapter.updateMeme(id, { likes: nextLikes });
            existing = Object.assign({}, existing, { likes: nextLikes });
            state.communityLikedIds.add(id);
            saveCommunityLikes();
          } catch (error) {
          }
        }
      }
      try {
        history.replaceState(null, "", code);
      } catch (error) {
      }
      const copied = await copyText(code);
      if (existing) {
        state.communityMemes = [existing].concat(
          state.communityMemes.filter((item) => item && String(item.id) !== id)
        );
        if (state.activeTab === "community") {
          renderCommunityFeed();
        }
      }
      showToast(
        copied
          ? "Этот мем уже есть в Находках (" + code + "). Ссылка скопирована"
          : "Этот мем уже есть в Находках (" + code + ")"
      );
      return true;
    }

    if (likedInGenerator) {
      try {
        await backendAdapter.updateMeme(id, { likes: 1 });
      } catch (error) {
      }
      state.communityLikedIds.add(id);
      saveCommunityLikes();
    }

    const base = result.meme && typeof result.meme === "object" ? result.meme : publishPayload;
    const published = Object.assign({}, base, {
      id,
      caption: typeof base.caption === "string" ? base.caption : caption,
      likes: likedInGenerator ? 1 : 0,
      comments_count: statsCount(base.comments_count)
    });
    try {
      history.replaceState(null, "", code);
    } catch (error) {
    }
    const copied = await copyText(code);
    state.communityMemes = [published].concat(
      state.communityMemes.filter((item) => item && String(item.id) !== id)
    );
    if (state.activeTab === "community") {
      renderCommunityFeed();
    }
    showToast(copied ? "Опубликовано! Код " + code + " скопирован" : "Опубликовано! Код " + code);
    return true;
  } catch (error) {
    showToast("Не удалось опубликовать мем");
    return false;
  } finally {
    state.isPublishing = false;
    publishButton.disabled = false;
  }
}

export {
  setCommunitySort,
  setCommunityPeriod,
  loadCommunityMemes,
  updateCommunityFilterUI,
  applyCommunityFilters,
  renderCommunityFeed,
  makeCommunityCard,
  stepCommunity,
  showCommunityMemeById,
  publishCurrent,
  syncCommunityLike
};
