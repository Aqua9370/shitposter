// Statistics dialog: local overview, global top and nickname.
import {
  BG_MODES,
  TEXT_MODES,
  STATS_CATEGORY_KEYS,
  STATS_CATEGORY_LABELS,
  BG_LABELS,
  TEXT_LABELS,
  STORAGE_NICKNAME,
  GLOBAL_STATS_REFRESH_COOLDOWN_MS,
  NICKNAME_RE
} from "../config.js";
import { state } from "../state.js";
import { dom, showToast } from "../dom.js";
import { safeStorage } from "../core/storage.js";
import { ensureAuthSession } from "../core/auth.js";
import { getDeviceId, normalizeUid } from "../core/identity.js";
import { backendAdapter } from "../core/backend.js";
import { shortSeed } from "../engine/prng.js";
import { uiActions } from "../ui/actions.js";

const {
  statsDialog,
  statsContent,
  statsSource,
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
  statsWorldRefresh
} = dom;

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
  uiActions.closeFilters();
  state.statsNicknameDirty = false;
  clearNicknameError();
  renderStatsProfile();
  setStatsTab("mine");
  await renderStats();
  uiActions.openDialog(statsDialog);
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

export {
  renderStats,
  renderStatsProfile,
  setStatsTab,
  loadGlobalStats,
  renderGlobalStats,
  openStatsDialog,
  handleSaveNickname,
  resetStatistics,
  clearNicknameError
};
