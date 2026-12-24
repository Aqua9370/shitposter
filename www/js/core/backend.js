// Supabase REST backend adapter and local stats storage.
import {
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  STORAGE_STATS,
  STORAGE_STATS_PENDING,
  STORAGE_COMMUNITY,
  STATS_SYNC_INTERVAL_MS,
  GLOBAL_STATS_CACHE_MS,
  NICKNAME_RE,
  STATS_CATEGORY_KEYS,
  BG_MODES,
  LEGACY_BG_MODES,
  TEXT_MODES,
  TEXT_LINES,
  MESSAGES_HISTORY_LIMIT,
  DIRECT_MSG_TYPES,
  DIRECT_E2EE_VERSION
} from "../config.js";
import { state } from "../state.js";
import { safeStorage, memeContentKey, getPublishedMeme, rememberPublishedMeme } from "./storage.js";
import { loadAuthSession, authSessionValid, ensureAuthSession } from "./auth.js";
import { normalizeUid, isSafeUid, getDeviceId, makeShortId } from "./identity.js";
import { canonicalSeed } from "../engine/prng.js";

  /* ============ BACKEND ADAPTER ============ */

  /*
   * Единая точка интеграции с будущим сервером.
   * Пока API_BASE_URL === null, все методы работают автономно через safeStorage.
   * Для сервера достаточно заменить тела методов на fetch(API_BASE_URL + ...):
   * каждый TODO отмечает точку замены. Формат ответов getStats уже совпадает
   * с тем, что будет отдавать сервер, поэтому UI менять не придётся.
   */

  const STATS_MAX_MEMES = 500;

  function emptyStats() {
    const bgViews = {};
    BG_MODES.forEach((value) => {
      bgViews[value] = 0;
    });
    const textViews = {};
    TEXT_MODES.forEach((value) => {
      textViews[value] = 0;
    });
    return {
      totalViews: 0,
      totalLikes: 0,
      totalDownloads: 0,
      totalShares: 0,
      bgViews,
      textViews,
      memes: {},
      order: []
    };
  }

  function statsCount(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) {
      return 0;
    }
    return Math.floor(number);
  }

  function normalizeStats(raw) {
    const next = emptyStats();
    if (!raw || typeof raw !== "object") {
      return next;
    }
    next.totalViews = statsCount(raw.totalViews);
    next.totalLikes = statsCount(raw.totalLikes);
    next.totalDownloads = statsCount(raw.totalDownloads);
    next.totalShares = statsCount(raw.totalShares);

    if (raw.bgViews && typeof raw.bgViews === "object") {
      BG_MODES.forEach((value) => {
        if (Object.prototype.hasOwnProperty.call(raw.bgViews, value)) {
          next.bgViews[value] = statsCount(raw.bgViews[value]);
        }
      });
    }
    if (raw.textViews && typeof raw.textViews === "object") {
      TEXT_MODES.forEach((value) => {
        if (Object.prototype.hasOwnProperty.call(raw.textViews, value)) {
          next.textViews[value] = statsCount(raw.textViews[value]);
        }
      });
    }

    if (raw.memes && typeof raw.memes === "object") {
      Object.keys(raw.memes).forEach((key) => {
        if (typeof key !== "string" || key.length === 0 || key.length > 128) {
          return;
        }
        if (Object.keys(next.memes).length >= STATS_MAX_MEMES) {
          return;
        }
        const record = raw.memes[key];
        if (!record || typeof record !== "object") {
          return;
        }
        next.memes[key] = {
          views: statsCount(record.views),
          likes: record.likes ? 1 : 0,
          downloads: statsCount(record.downloads),
          shares: statsCount(record.shares)
        };
      });
    }

    if (Array.isArray(raw.order)) {
      raw.order.forEach((key) => {
        if (typeof key === "string" && next.memes[key] && next.order.indexOf(key) === -1) {
          next.order.push(key);
        }
      });
    }
    Object.keys(next.memes).forEach((key) => {
      if (next.order.indexOf(key) === -1) {
        next.order.push(key);
      }
    });
    while (next.order.length > STATS_MAX_MEMES) {
      const oldKey = next.order.shift();
      delete next.memes[oldKey];
    }
    return next;
  }

  const backendAdapter = (() => {
    const API_BASE_URL = null; // TODO: указать URL сервера, например "https://api.example.com"
    let data = load();
    const uniqueViewed = new Set();
    const viewTokens = new Set();
    const viewTokenQueue = [];

    function load() {
      const raw = safeStorage.get(STORAGE_STATS);
      if (!raw) {
        return emptyStats();
      }
      try {
        return normalizeStats(JSON.parse(raw));
      } catch (error) {
        return emptyStats();
      }
    }

    function persist() {
      safeStorage.set(STORAGE_STATS, JSON.stringify(data));
    }

    function touch(key) {
      const index = data.order.indexOf(key);
      if (index !== -1) {
        data.order.splice(index, 1);
      }
      data.order.push(key);
      while (data.order.length > STATS_MAX_MEMES) {
        const oldKey = data.order.shift();
        delete data.memes[oldKey];
      }
    }

    function ensure(key) {
      if (!data.memes[key]) {
        data.memes[key] = { views: 0, likes: 0, downloads: 0, shares: 0 };
      }
      return data.memes[key];
    }

    function percent(part, total) {
      return total > 0 ? (part / total) * 100 : 0;
    }

    function markViewToken(token) {
      if (viewTokens.has(token)) {
        return false;
      }
      viewTokens.add(token);
      viewTokenQueue.push(token);
      if (viewTokenQueue.length > 2000) {
        viewTokens.delete(viewTokenQueue.shift());
      }
      return true;
    }

    async function recordView(memeKey, meta) {
      // TODO: заменить на fetch(API_BASE_URL + "/views", { method: "POST", body: JSON.stringify({ memeKey, meta }) })
      const key = String(memeKey == null ? "" : memeKey);
      if (!key) {
        return false;
      }
      const info = meta && typeof meta === "object" ? meta : {};
      const token = info.token == null ? key : String(info.token);
      if (!markViewToken(token)) {
        return false;
      }

      data.totalViews += 1;
      uniqueViewed.add(key);
      if (info.bg && Object.prototype.hasOwnProperty.call(data.bgViews, info.bg)) {
        data.bgViews[info.bg] += 1;
      }
      if (info.text && Object.prototype.hasOwnProperty.call(data.textViews, info.text)) {
        data.textViews[info.text] += 1;
      }

      const record = ensure(key);
      record.views += 1;
      touch(key);
      persist();
      const category = STATS_CATEGORY_KEYS.indexOf(info.cat) !== -1
        ? info.cat
        : statsCategoryFromTextMode(info.text);
      bumpPendingStats("gen", category);
      return true;
    }

    async function recordAction(type, memeKey) {
      // TODO: заменить на fetch(API_BASE_URL + "/actions", { method: "POST", body: JSON.stringify({ type, memeKey }) })
      const key = String(memeKey == null ? "" : memeKey);
      if (!key) {
        return false;
      }
      const record = ensure(key);

      if (type === "like") {
        if (!record.likes) {
          record.likes = 1;
          data.totalLikes += 1;
          bumpPendingStats("like");
        }
      } else if (type === "unlike") {
        if (record.likes) {
          record.likes = 0;
          data.totalLikes = Math.max(0, data.totalLikes - 1);
        }
      } else if (type === "download") {
        record.downloads += 1;
        data.totalDownloads += 1;
        bumpPendingStats("dl");
      } else if (type === "share") {
        record.shares += 1;
        data.totalShares += 1;
        bumpPendingStats("share");
      } else {
        return false;
      }

      touch(key);
      persist();
      return true;
    }

    async function getStats(currentMemeKey) {
      // TODO: заменить на fetch(API_BASE_URL + "/stats?meme=" + encodeURIComponent(currentMemeKey))
      const key = String(currentMemeKey == null ? "" : currentMemeKey);
      const record = data.memes[key] || { views: 0, likes: 0, downloads: 0, shares: 0 };
      const bgPercents = {};
      BG_MODES.forEach((value) => {
        bgPercents[value] = percent(data.bgViews[value], data.totalViews);
      });
      const textPercents = {};
      TEXT_MODES.forEach((value) => {
        textPercents[value] = percent(data.textViews[value], data.totalViews);
      });

      return {
        totalViews: data.totalViews,
        uniqueViews: uniqueViewed.size,
        likes: data.totalLikes,
        downloads: data.totalDownloads,
        shares: data.totalShares,
        likePercent: percent(data.totalLikes, data.totalViews),
        downloadPercent: percent(data.totalDownloads, data.totalViews),
        sharePercent: percent(data.totalShares, data.totalViews),
        current: {
          key,
          views: record.views,
          likes: record.likes,
          likePercent: percent(record.likes, record.views)
        },
        bgViews: Object.assign({}, data.bgViews),
        bgPercents,
        textViews: Object.assign({}, data.textViews),
        textPercents,
        source: "local"
      };
    }

    async function encodeShareSeed(payload) {
      // TODO: заменить на короткий ID с сервера: return await fetch(API_BASE_URL + "/share", ...)
      const source = payload && typeof payload === "object" ? payload : {};
      const seed = canonicalSeed(source.seed);
      if (seed === null) {
        return "";
      }
      const bg = BG_MODES.has(source.bg) ? source.bg : "standard";
      const text = TEXT_MODES.has(source.text) ? source.text : "dict";
      return "BABEL1|" + seed + "|" + bg + "|" + text;
    }

    async function decodeShareSeed(input) {
      // TODO: заменить на fetch(API_BASE_URL + "/share/" + encodeURIComponent(input))
      const raw = String(input == null ? "" : input).trim();
      if (!raw) {
        return null;
      }

      const memeMatch = /^#m=([A-Za-z0-9]{1,16})$/.exec(raw);
      if (memeMatch) {
        const meme = await getMemeByShortId(memeMatch[1]);
        if (!meme) {
          return null;
        }
        return { seed: meme.seed, bg: meme.bg_mode, text: meme.text_mode };
      }

      if (raw.indexOf("BABEL1|") === 0) {
        const parts = raw.split("|");
        if (parts.length < 4) {
          return null;
        }
        const seed = canonicalSeed(parts[1]);
        if (seed === null) {
          return null;
        }
        const bgRaw = parts[2];
        const bg = BG_MODES.has(bgRaw) ? bgRaw : (LEGACY_BG_MODES.has(bgRaw) ? "standard" : null);
        const textValue = parts.slice(3).join("|");
        const text = TEXT_MODES.has(textValue) ? textValue : null;
        return { seed, bg, text };
      }

      if (raw.indexOf("=") !== -1) {
        let query = raw;
        if (query.indexOf("#") !== -1) {
          query = query.slice(query.indexOf("#") + 1);
        } else if (query.indexOf("?") !== -1) {
          query = query.slice(query.indexOf("?") + 1);
        }
        try {
          const params = new URLSearchParams(query);
          const seed = canonicalSeed(params.get("seed"));
          if (seed === null) {
            return null;
          }
          const bg = params.get("bg");
          const text = params.get("text");
          return {
            seed,
            bg: BG_MODES.has(bg) ? bg : (LEGACY_BG_MODES.has(bg) ? "standard" : null),
            text: TEXT_MODES.has(text) ? text : null
          };
        } catch (error) {
          return null;
        }
      }

      const seed = canonicalSeed(raw.replace(/^#/, ""));
      return seed === null ? null : { seed, bg: null, text: null };
    }

    async function resetStats() {
      // TODO: заменить на fetch(API_BASE_URL + "/stats/reset", { method: "POST" })
      data = emptyStats();
      uniqueViewed.clear();
      persist();
      return true;
    }

    function remoteEnabled() {
      return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
    }

    function remoteTableUrl(table) {
      const root = String(SUPABASE_URL)
        .trim()
        .replace(/\/+$/, "")
        .replace(/\/rest\/v1$/i, "")
        .replace(/\/+$/, "");
      return root + "/rest/v1/" + (table ? String(table) : "memes");
    }

    function restHeaders(extra) {
      const headers = {};
      if (extra && typeof extra === "object") {
        Object.keys(extra).forEach((key) => {
          headers[key] = extra[key];
        });
      }
      headers["apikey"] = SUPABASE_ANON_KEY;
      if (!headers["Content-Type"]) {
        headers["Content-Type"] = "application/json";
      }
      const session = authSessionValid(state.authSession) ? state.authSession : (state.authSession || loadAuthSession());
      if (session && session.access_token) {
        headers["Authorization"] = "Bearer " + session.access_token;
      } else if (String(SUPABASE_ANON_KEY).indexOf("eyJ") === 0) {
        headers["Authorization"] = "Bearer " + SUPABASE_ANON_KEY;
      } else if (headers["Authorization"]) {
        delete headers["Authorization"];
      }
      return headers;
    }

    function currentAccessToken() {
      if (authSessionValid(state.authSession) && state.authSession.access_token) {
        return state.authSession.access_token;
      }
      const stored = loadAuthSession();
      if (authSessionValid(stored) && stored.access_token) {
        return stored.access_token;
      }
      return "";
    }

    function currentAuthUid() {
      const session = state.authSession || loadAuthSession();
      return session && session.user_id ? normalizeUid(session.user_id) : "";
    }

    function networkUnavailableError() {
      return new Error("Нет связи с сервером, попробуйте позже");
    }

    async function restFetch(url, options) {
      const requestOptions = Object.assign({}, options || {});
      if (!requestOptions.cache) {
        requestOptions.cache = "no-store";
      }
      const method = String(requestOptions.method || "GET").toUpperCase();
      const mutating = method === "POST" || method === "PATCH" || method === "PUT" || method === "DELETE";

      try {
        await ensureAuthSession();
      } catch (error) {
      }

      const usedToken = currentAccessToken();
      if (mutating && !usedToken) {
        throw networkUnavailableError();
      }

      requestOptions.headers = restHeaders(requestOptions.headers);
      let response = await fetch(url, requestOptions);
      if (!response || response.status !== 401) {
        return response;
      }

      let retryToken = currentAccessToken();
      if (!retryToken || retryToken === usedToken) {
        try {
          await ensureAuthSession(true);
        } catch (error) {
        }
        retryToken = currentAccessToken();
      }
      if (!retryToken || retryToken === usedToken) {
        if (mutating) {
          throw networkUnavailableError();
        }
        return response;
      }

      const retryOptions = Object.assign({}, requestOptions);
      retryOptions.headers = restHeaders(requestOptions.headers);
      return fetch(url, retryOptions);
    }

    /* ---- batched stats sync (rate-limit friendly) ---- */

    let pendingStatsDelta = loadPendingStatsDelta();
    let isSyncingStats = false;
    const globalStatsCache = { data: null, at: 0 };
    let isFetchingGlobalStats = false;

    function remoteRpcUrl(name) {
      const root = String(SUPABASE_URL)
        .trim()
        .replace(/\/+$/, "")
        .replace(/\/rest\/v1$/i, "")
        .replace(/\/+$/, "");
      return root + "/rest/v1/rpc/" + String(name);
    }

    function emptyPendingStatsDelta() {
      return { gen: 0, like: 0, dl: 0, share: 0, cats: {} };
    }

    function normalizeDeltaCount(value) {
      const number = Number(value);
      if (!Number.isFinite(number) || number <= 0) {
        return 0;
      }
      return Math.min(1000000, Math.floor(number));
    }

    function normalizePendingStatsDelta(raw) {
      const next = emptyPendingStatsDelta();
      if (!raw || typeof raw !== "object") {
        return next;
      }
      next.gen = normalizeDeltaCount(raw.gen);
      next.like = normalizeDeltaCount(raw.like);
      next.dl = normalizeDeltaCount(raw.dl);
      next.share = normalizeDeltaCount(raw.share);
      const cats = raw.cats && typeof raw.cats === "object" ? raw.cats : {};
      STATS_CATEGORY_KEYS.forEach((key) => {
        const value = normalizeDeltaCount(cats[key]);
        if (value > 0) {
          next.cats[key] = value;
        }
      });
      return next;
    }

    function loadPendingStatsDelta() {
      const raw = safeStorage.get(STORAGE_STATS_PENDING);
      if (!raw) {
        return emptyPendingStatsDelta();
      }
      try {
        return normalizePendingStatsDelta(JSON.parse(raw));
      } catch (error) {
        return emptyPendingStatsDelta();
      }
    }

    function persistPendingStatsDelta() {
      safeStorage.set(STORAGE_STATS_PENDING, JSON.stringify(pendingStatsDelta));
    }

    function hasPendingStatsDelta() {
      if (pendingStatsDelta.gen > 0 ||
        pendingStatsDelta.like > 0 ||
        pendingStatsDelta.dl > 0 ||
        pendingStatsDelta.share > 0) {
        return true;
      }
      return STATS_CATEGORY_KEYS.some((key) => pendingStatsDelta.cats[key] > 0);
    }

    function bumpPendingStats(field, categoryKey) {
      if (field === "gen" || field === "like" || field === "dl" || field === "share") {
        pendingStatsDelta[field] = Math.min(1000000, pendingStatsDelta[field] + 1);
      }
      if (STATS_CATEGORY_KEYS.indexOf(categoryKey) !== -1) {
        const current = pendingStatsDelta.cats[categoryKey] || 0;
        pendingStatsDelta.cats[categoryKey] = Math.min(1000000, current + 1);
      }
      persistPendingStatsDelta();
    }

    function snapshotPendingStatsDelta() {
      const snapshot = {
        gen: pendingStatsDelta.gen,
        like: pendingStatsDelta.like,
        dl: pendingStatsDelta.dl,
        share: pendingStatsDelta.share,
        cats: {}
      };
      STATS_CATEGORY_KEYS.forEach((key) => {
        const value = pendingStatsDelta.cats[key] || 0;
        if (value > 0) {
          snapshot.cats[key] = value;
        }
      });
      return snapshot;
    }

    function commitPendingSnapshot(snapshot) {
      if (!snapshot) {
        return;
      }
      pendingStatsDelta.gen = Math.max(0, pendingStatsDelta.gen - snapshot.gen);
      pendingStatsDelta.like = Math.max(0, pendingStatsDelta.like - snapshot.like);
      pendingStatsDelta.dl = Math.max(0, pendingStatsDelta.dl - snapshot.dl);
      pendingStatsDelta.share = Math.max(0, pendingStatsDelta.share - snapshot.share);
      STATS_CATEGORY_KEYS.forEach((key) => {
        const left = Math.max(0, (pendingStatsDelta.cats[key] || 0) - (snapshot.cats[key] || 0));
        if (left > 0) {
          pendingStatsDelta.cats[key] = left;
        } else {
          delete pendingStatsDelta.cats[key];
        }
      });
      persistPendingStatsDelta();
    }

    function statsCategoryFromTextMode(textMode) {
      if (textMode === "dict") {
        return "dict10k";
      }
      if (textMode === "letters") {
        return "noise";
      }
      if (textMode === "grammar" || textMode === "tatoeba" || textMode === "puns") {
        return textMode;
      }
      return "all";
    }

    async function syncStatsRequest(options) {
      if (!remoteEnabled()) {
        return { ok: false, reason: "offline" };
      }
      if (isSyncingStats) {
        return { ok: false, reason: "busy" };
      }

      const settings = options && typeof options === "object" ? options : {};
      const updateNickname = Boolean(settings.updateNickname);
      const nickname = String(settings.nickname == null ? "" : settings.nickname).trim().slice(0, 20);
      if (updateNickname && nickname && !NICKNAME_RE.test(nickname)) {
        return { ok: false, reason: "invalid_nickname" };
      }

      const snapshot = snapshotPendingStatsDelta();
      const hasDeltas = hasPendingStatsDelta();
      if (!hasDeltas && !updateNickname) {
        return { ok: true, skipped: true };
      }

      const body = {
        p_gen: snapshot.gen,
        p_like: snapshot.like,
        p_dl: snapshot.dl,
        p_share: snapshot.share,
        p_cats: snapshot.cats
      };
      if (updateNickname) {
        body.p_nickname = nickname;
        body.p_update_nick = true;
      }

      isSyncingStats = true;
      try {
        const response = await restFetch(remoteRpcUrl("sync_my_stats"), {
          method: "POST",
          headers: restHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify(body),
          keepalive: Boolean(settings.keepalive)
        });
        if (!response) {
          return { ok: false, reason: "network" };
        }
        const payload = await response.json().catch(() => null);
        if (response.ok && payload && payload.ok === true) {
          commitPendingSnapshot(snapshot);
          if (updateNickname) {
            globalStatsCache.data = null;
            globalStatsCache.at = 0;
          }
          return { ok: true };
        }
        const reason = payload && payload.reason
          ? String(payload.reason)
          : (response.status === 429 ? "rate_limited" : "error");
        return { ok: false, reason, status: Number(response.status) || 0 };
      } catch (error) {
        return { ok: false, reason: "network" };
      } finally {
        isSyncingStats = false;
      }
    }

    async function flushStats(options) {
      if (!remoteEnabled() || !hasPendingStatsDelta()) {
        return { ok: true, skipped: true };
      }
      return syncStatsRequest(options);
    }

    async function saveStatsNickname(nickname) {
      return syncStatsRequest({ updateNickname: true, nickname });
    }

    async function getGlobalStats(force) {
      const now = Date.now();
      if (!force && globalStatsCache.data && now - globalStatsCache.at < GLOBAL_STATS_CACHE_MS) {
        return { ok: true, data: globalStatsCache.data, cached: true, at: globalStatsCache.at };
      }
      if (isFetchingGlobalStats) {
        return { ok: false, reason: "busy" };
      }
      isFetchingGlobalStats = true;
      try {
        const response = await restFetch(remoteRpcUrl("get_global_stats"), {
          method: "POST",
          headers: restHeaders({ "Content-Type": "application/json" }),
          body: "{}"
        });
        if (!response) {
          return { ok: false, reason: "network" };
        }
        if (!response.ok) {
          return {
            ok: false,
            reason: response.status === 429 ? "rate_limited" : "error",
            status: Number(response.status) || 0
          };
        }
        const payload = await response.json().catch(() => null);
        if (!payload || typeof payload !== "object") {
          return { ok: false, reason: "invalid_response" };
        }
        globalStatsCache.data = payload;
        globalStatsCache.at = Date.now();
        return { ok: true, data: payload, cached: false, at: globalStatsCache.at };
      } catch (error) {
        return { ok: false, reason: "network" };
      } finally {
        isFetchingGlobalStats = false;
      }
    }

    function invalidateGlobalStats() {
      globalStatsCache.data = null;
      globalStatsCache.at = 0;
    }

    function startStatsSyncTimer() {
      window.setInterval(() => {
        void flushStats();
      }, STATS_SYNC_INTERVAL_MS);
    }

    function cloneMeme(row) {
      if (!row || typeof row !== "object") {
        return null;
      }
      return {
        id: String(row.id == null ? "" : row.id),
        device_id: String(row.device_id == null ? "" : row.device_id),
        seed: String(row.seed == null ? "" : row.seed),
        bg_mode: BG_MODES.has(row.bg_mode) ? row.bg_mode : "standard",
        text_mode: TEXT_MODES.has(row.text_mode) ? row.text_mode : "dict",
        top_text: String(row.top_text == null ? "" : row.top_text),
        bottom_text: String(row.bottom_text == null ? "" : row.bottom_text),
        caption: typeof row.caption === "string" ? row.caption : "",
        likes: statsCount(row.likes),
        views: statsCount(row.views),
        comments_count: statsCount(row.comments_count),
        created_at: typeof row.created_at === "string" ? row.created_at : new Date(0).toISOString()
      };
    }

    function cloneDirectShare(row) {
      if (!row || typeof row !== "object") {
        return null;
      }
      return {
        id: String(row.id == null ? "" : row.id),
        from_uid: String(row.from_uid == null ? "" : row.from_uid),
        to_uid: String(row.to_uid == null ? "" : row.to_uid),
        seed: String(row.seed == null ? "" : row.seed),
        bg_mode: BG_MODES.has(row.bg_mode) ? row.bg_mode : "standard",
        text_mode: TEXT_MODES.has(row.text_mode) ? row.text_mode : "dict",
        text_pos: TEXT_LINES.has(row.text_pos) ? row.text_pos : "both",
        top_text: String(row.top_text == null ? "" : row.top_text),
        bottom_text: String(row.bottom_text == null ? "" : row.bottom_text),
        meme_id: row.meme_id == null ? "" : String(row.meme_id),
        msg_type: DIRECT_MSG_TYPES.has(row.msg_type) ? row.msg_type : "meme",
        emoji: String(row.emoji == null ? "" : row.emoji),
        reaction_emoji: String(row.reaction_emoji == null ? "" : row.reaction_emoji),
        reply_to_id: row.reply_to_id == null ? null : String(row.reply_to_id),
        is_read: Boolean(row.is_read),
        ciphertext: String(row.ciphertext == null ? "" : row.ciphertext),
        iv: String(row.iv == null ? "" : row.iv),
        crypto_v: row.crypto_v == null || row.crypto_v === ""
          ? 0
          : (Number.isFinite(Number(row.crypto_v)) ? Number(row.crypto_v) : 0),
        sender_key_fp: String(row.sender_key_fp == null ? "" : row.sender_key_fp),
        recipient_key_fp: String(row.recipient_key_fp == null ? "" : row.recipient_key_fp),
        created_at: typeof row.created_at === "string" ? row.created_at : new Date().toISOString()
      };
    }

    function cloneComment(row) {
      if (!row || typeof row !== "object") {
        return null;
      }
      return {
        id: String(row.id == null ? "" : row.id),
        meme_id: String(row.meme_id == null ? "" : row.meme_id),
        device_id: String(row.device_id == null ? "" : row.device_id),
        text: String(row.text == null ? "" : row.text),
        parent_id: row?.parent_id ?? null,
        likes_count: Number(row?.likes_count) || 0,
        likedByMe: Boolean(row?.likedByMe),
        created_at: typeof row.created_at === "string" ? row.created_at : new Date().toISOString()
      };
    }

    function loadCommunityMock() {
      const raw = safeStorage.get(STORAGE_COMMUNITY);
      if (!raw) {
        return [];
      }
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) {
          return [];
        }
        return parsed.map(cloneMeme).filter(Boolean);
      } catch (error) {
        return [];
      }
    }

    function saveCommunityMock(list) {
      safeStorage.set(STORAGE_COMMUNITY, JSON.stringify(list.slice(0, 500)));
    }

    async function publishMeme(memeData) {
      await ensureAuthSession().catch(() => {
      });
      const myUid = currentAuthUid();
      const source = memeData && typeof memeData === "object" ? memeData : {};
      const requested = String(source.id == null ? "" : source.id);
      const id = /^[A-Za-z0-9]{6}$/.test(requested) ? requested : makeShortId();
      const caption = String(source.caption == null ? "" : source.caption).trim().slice(0, 140);
      const row = {
        id,
        device_id: myUid || String(getDeviceId()),
        seed: String(source.seed == null ? "" : source.seed),
        bg_mode: BG_MODES.has(source.bg_mode) ? source.bg_mode : "standard",
        text_mode: TEXT_MODES.has(source.text_mode) ? source.text_mode : "dict",
        top_text: String(source.top_text == null ? "" : source.top_text),
        bottom_text: String(source.bottom_text == null ? "" : source.bottom_text),
        caption,
        likes: statsCount(source.likes),
        views: statsCount(source.views),
        created_at: typeof source.created_at === "string" ? source.created_at : new Date().toISOString()
      };
      const contentKey = memeContentKey(row);

      const cached = getPublishedMeme(contentKey);
      if (cached) {
        return {
          id: cached.id,
          shortId: cached.shortId,
          duplicate: true,
          contentKey,
          meme: null,
          cached: true
        };
      }

      function duplicateResult(existing) {
        const meme = cloneMeme(existing);
        if (!meme || !meme.id) {
          return null;
        }
        rememberPublishedMeme(contentKey, { id: meme.id, shortId: meme.id });
        return {
          id: meme.id,
          shortId: meme.id,
          duplicate: true,
          contentKey,
          meme
        };
      }

      if (!remoteEnabled()) {
        const list = loadCommunityMock();
        const existing = list.find((item) => item && memeContentKey(item) === contentKey);
        if (existing) {
          const duplicate = duplicateResult(existing);
          if (duplicate) {
            return duplicate;
          }
        }
        let finalId = row.id;
        let guard = 0;
        while (list.some((item) => item && item.id === finalId) && guard < 25) {
          finalId = makeShortId();
          guard += 1;
        }
        row.id = finalId;
        list.unshift(row);
        saveCommunityMock(list);
        rememberPublishedMeme(contentKey, { id: finalId, shortId: finalId });
        return {
          id: finalId,
          shortId: finalId,
          duplicate: false,
          contentKey,
          meme: cloneMeme(row)
        };
      }

      if (!myUid) {
        throw networkUnavailableError();
      }

      try {
        const checkUrl = remoteTableUrl() +
          "?select=*" +
          "&seed=eq." + encodeURIComponent(row.seed) +
          "&bg_mode=eq." + encodeURIComponent(row.bg_mode) +
          "&text_mode=eq." + encodeURIComponent(row.text_mode) +
          "&top_text=eq." + encodeURIComponent(row.top_text) +
          "&bottom_text=eq." + encodeURIComponent(row.bottom_text) +
          "&limit=1";
        const checkResponse = await restFetch(checkUrl);
        if (checkResponse && checkResponse.ok) {
          const checkPayload = await checkResponse.json().catch(() => null);
          if (Array.isArray(checkPayload) && checkPayload[0]) {
            const duplicate = duplicateResult(checkPayload[0]);
            if (duplicate) {
              return duplicate;
            }
          }
        }
      } catch (error) {
      }

      const response = await restFetch(remoteTableUrl(), {
        method: "POST",
        headers: restHeaders({ "Prefer": "return=representation" }),
        body: JSON.stringify([row])
      });
      if (!response || !response.ok) {
        throw new Error("publish failed");
      }
      const payload = await response.json().catch(() => null);
      const created = Array.isArray(payload) && payload[0] ? cloneMeme(payload[0]) : null;
      const finalId = created && created.id ? created.id : row.id;
      rememberPublishedMeme(contentKey, { id: finalId, shortId: finalId });
      return {
        id: finalId,
        shortId: finalId,
        duplicate: false,
        contentKey,
        meme: created || cloneMeme(row)
      };
    }

    async function fetchCommunityMemes(limit, offset, options) {
      const lim = Math.max(1, Math.min(100, Math.floor(Number(limit) || 20)));
      const off = Math.max(0, Math.floor(Number(offset) || 0));
      const opts = options && typeof options === "object" ? options : {};
      const sort = opts.sort === "old" || opts.sort === "likes" ? opts.sort : "new";
      const period = opts.period === "week" || opts.period === "today" ? opts.period : "all";
      const order = sort === "old"
        ? "created_at.asc"
        : (sort === "likes" ? "likes.desc,created_at.desc" : "created_at.desc");
      const since = period === "today"
        ? (() => {
          const now = new Date();
          return new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
        })()
        : (period === "week" ? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString() : "");

      if (!remoteEnabled()) {
        let list = loadCommunityMock();
        if (since) {
          list = list.filter((item) => {
            const time = Date.parse(item && item.created_at ? item.created_at : "");
            return Number.isFinite(time) && time >= Date.parse(since);
          });
        }
        list.sort((a, b) => {
          if (sort === "likes") {
            const diff = statsCount(b && b.likes) - statsCount(a && a.likes);
            if (diff !== 0) {
              return diff;
            }
          }
          const left = Date.parse(a && a.created_at ? a.created_at : "");
          const right = Date.parse(b && b.created_at ? b.created_at : "");
          const leftTime = Number.isFinite(left) ? left : 0;
          const rightTime = Number.isFinite(right) ? right : 0;
          return sort === "old" ? leftTime - rightTime : rightTime - leftTime;
        });
        return list.slice(off, off + lim);
      }

      let url = remoteTableUrl() + "?select=*&order=" + order + "&limit=" + lim + "&offset=" + off;
      if (since) {
        url += "&created_at=gte." + encodeURIComponent(since);
      }
      const response = await restFetch(url);
      if (!response || !response.ok) {
        throw new Error("fetch failed");
      }
      const payload = await response.json().catch(() => null);
      return Array.isArray(payload) ? payload.map(cloneMeme).filter(Boolean) : [];
    }

    async function getMemeByShortId(shortId) {
      const id = String(shortId == null ? "" : shortId).trim();
      if (!/^[A-Za-z0-9]{1,16}$/.test(id)) {
        return null;
      }

      if (!remoteEnabled()) {
        const list = loadCommunityMock();
        return list.find((item) => item && item.id === id) || null;
      }

      const url = remoteTableUrl() + "?select=*&id=eq." + encodeURIComponent(id) + "&limit=1";
      const response = await restFetch(url);
      if (!response || !response.ok) {
        return null;
      }
      const payload = await response.json().catch(() => null);
      return Array.isArray(payload) && payload[0] ? cloneMeme(payload[0]) : null;
    }

    async function updateMeme(id, patch) {
      const memeId = String(id == null ? "" : id).trim();
      if (!/^[A-Za-z0-9]{1,16}$/.test(memeId)) {
        return false;
      }
      const source = patch && typeof patch === "object" ? patch : {};
      const body = {};
      if (Object.prototype.hasOwnProperty.call(source, "likes")) {
        body.likes = statsCount(source.likes);
      }
      if (Object.prototype.hasOwnProperty.call(source, "views")) {
        body.views = statsCount(source.views);
      }
      if (Object.prototype.hasOwnProperty.call(source, "comments_count")) {
        body.comments_count = statsCount(source.comments_count);
      }
      if (Object.keys(body).length === 0) {
        return false;
      }

      if (!remoteEnabled()) {
        const list = loadCommunityMock();
        const target = list.find((item) => item && item.id === memeId);
        if (!target) {
          return false;
        }
        if (Object.prototype.hasOwnProperty.call(body, "likes")) {
          target.likes = body.likes;
        }
        if (Object.prototype.hasOwnProperty.call(body, "views")) {
          target.views = body.views;
        }
        if (Object.prototype.hasOwnProperty.call(body, "comments_count")) {
          target.comments_count = body.comments_count;
        }
        saveCommunityMock(list);
        return true;
      }

      const response = await restFetch(remoteTableUrl() + "?id=eq." + encodeURIComponent(memeId), {
        method: "PATCH",
        headers: restHeaders({ "Prefer": "return=representation" }),
        body: JSON.stringify(body)
      });
      if (!response || !response.ok) {
        throw new Error("update failed");
      }
      return true;
    }

    async function updateMemeCaption(memeId, caption) {
      const id = String(memeId == null ? "" : memeId).trim();
      if (!/^[A-Za-z0-9]{1,16}$/.test(id)) {
        throw new Error("invalid meme id");
      }
      const cleanCaption = String(caption == null ? "" : caption).trim().slice(0, 140);

      if (!remoteEnabled()) {
        const list = loadCommunityMock();
        const target = list.find((item) => item && item.id === id);
        if (!target) {
          throw new Error("meme not found");
        }
        target.caption = cleanCaption;
        saveCommunityMock(list);
        return cloneMeme(target);
      }

      const response = await restFetch(remoteRpcUrl("update_meme_caption"), {
        method: "POST",
        headers: restHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ p_meme_id: id, p_caption: cleanCaption })
      });
      if (!response || !response.ok) {
        throw new Error("caption update failed");
      }
      const payload = await response.json().catch(() => null);
      const row = Array.isArray(payload) ? payload[0] : payload;
      return row ? cloneMeme(row) : null;
    }

    async function postDirectShare(payload) {
      await ensureAuthSession().catch(() => {
      });
      const myUid = currentAuthUid();
      if (!myUid) {
        throw networkUnavailableError();
      }
      const source = payload && typeof payload === "object" ? payload : {};
      const msgType = DIRECT_MSG_TYPES.has(source.msg_type) ? source.msg_type : "meme";
      const isText = msgType === "text";
      const row = {
        from_uid: myUid,
        to_uid: normalizeUid(source.to_uid),
        seed: isText ? "" : String(source.seed == null ? "" : source.seed),
        bg_mode: BG_MODES.has(source.bg_mode) ? source.bg_mode : "standard",
        text_mode: TEXT_MODES.has(source.text_mode) ? source.text_mode : "dict",
        text_pos: TEXT_LINES.has(source.text_pos) ? source.text_pos : "both",
        top_text: isText ? "" : String(source.top_text == null ? "" : source.top_text),
        bottom_text: isText ? "" : String(source.bottom_text == null ? "" : source.bottom_text),
        msg_type: msgType,
        emoji: msgType === "emoji" ? String(source.emoji == null ? "" : source.emoji).slice(0, 24) : "",
        reaction_emoji: "",
        is_read: Boolean(source.is_read)
      };
      if (msgType === "emoji" && !row.emoji) {
        throw new Error("emoji required");
      }
      if (isText) {
        const ciphertext = typeof source.ciphertext === "string" ? source.ciphertext : "";
        const iv = typeof source.iv === "string" ? source.iv : "";
        const senderFp = typeof source.sender_key_fp === "string" ? source.sender_key_fp : "";
        const recipientFp = typeof source.recipient_key_fp === "string" ? source.recipient_key_fp : "";
        if (!ciphertext || !iv) {
          throw new Error("ciphertext required");
        }
        if (source.crypto_v !== DIRECT_E2EE_VERSION) {
          throw new Error("crypto version required");
        }
        if (!/^[0-9a-f]{16}$/.test(senderFp) || !/^[0-9a-f]{16}$/.test(recipientFp)) {
          throw new Error("invalid key fingerprint");
        }
        row.ciphertext = ciphertext;
        row.iv = iv;
        row.crypto_v = DIRECT_E2EE_VERSION;
        row.sender_key_fp = senderFp;
        row.recipient_key_fp = recipientFp;
      }
      if (source.meme_id && !isText) {
        row.meme_id = String(source.meme_id);
      }
      if (source.reply_to_id != null && String(source.reply_to_id).trim() !== "") {
        const replyId = String(source.reply_to_id).trim();
        if (!/^[A-Za-z0-9-]{1,64}$/.test(replyId)) {
          throw new Error("invalid reply_to_id");
        }
        row.reply_to_id = replyId;
      }
      if (!row.to_uid) {
        throw new Error("recipient required");
      }
      if (!isSafeUid(row.from_uid) || !isSafeUid(row.to_uid)) {
        throw new Error("invalid uid");
      }
      if (!remoteEnabled()) {
        throw new Error("direct shares require network");
      }

      const response = await restFetch(remoteTableUrl("direct_shares"), {
        method: "POST",
        headers: restHeaders({ "Prefer": "return=representation" }),
        body: JSON.stringify([row])
      });
      if (!response || !response.ok) {
        let errorPayload = null;
        if (response) {
          try {
            errorPayload = await response.json();
          } catch (error) {
            errorPayload = null;
          }
        }
        const error = new Error("direct share failed");
        const status = response ? Number(response.status) || 0 : 0;
        const message = errorPayload && typeof errorPayload === "object"
          ? String(errorPayload.message || errorPayload.error_description || errorPayload.error || errorPayload.details || errorPayload.hint || "")
          : "";
        const code = errorPayload && typeof errorPayload === "object" && errorPayload.code != null
          ? String(errorPayload.code)
          : "";
        const haystack = (message + " " + code).toLowerCase();
        if (code === "42501" || status === 403 || haystack.indexOf("blocked") !== -1) {
          error.reason = "blocked";
        } else if (status === 429 || haystack.indexOf("rate limit") !== -1 || haystack.indexOf("rate_limit") !== -1) {
          error.reason = "rate_limited";
        }
        throw error;
      }
      const result = await response.json().catch(() => null);
      if (Array.isArray(result) && result[0]) {
        return cloneDirectShare(result[0]);
      }
      return Object.assign({ id: "", created_at: new Date().toISOString() }, cloneDirectShare(row));
    }

    async function fetchDirectShares(uid, limit) {
      const toUid = normalizeUid(uid);
      if (!toUid || !remoteEnabled()) {
        return [];
      }
      if (!isSafeUid(toUid)) {
        throw new Error("invalid uid");
      }
      const lim = Math.max(1, Math.min(200, Math.floor(Number(limit) || 100)));
      const url = remoteTableUrl("direct_shares") +
        "?select=*&to_uid=eq." + encodeURIComponent(toUid) +
        "&order=created_at.desc&limit=" + lim;
      const response = await restFetch(url);
      if (!response || !response.ok) {
        throw new Error("inbox fetch failed");
      }
      const payload = await response.json().catch(() => null);
      return Array.isArray(payload) ? payload.map(cloneDirectShare).filter(Boolean) : [];
    }

    async function fetchSentShares(uid, limit) {
      const fromUid = normalizeUid(uid);
      if (!fromUid || !remoteEnabled()) {
        return [];
      }
      if (!isSafeUid(fromUid)) {
        throw new Error("invalid uid");
      }
      const lim = Math.max(1, Math.min(200, Math.floor(Number(limit) || 100)));
      const url = remoteTableUrl("direct_shares") +
        "?select=*&from_uid=eq." + encodeURIComponent(fromUid) +
        "&order=created_at.desc&limit=" + lim;
      const response = await restFetch(url);
      if (!response || !response.ok) {
        throw new Error("sent fetch failed");
      }
      const payload = await response.json().catch(() => null);
      return Array.isArray(payload) ? payload.map(cloneDirectShare).filter(Boolean) : [];
    }

    async function fetchConversation(myUid, peerUid, limit) {
      const mine = normalizeUid(myUid);
      const peer = normalizeUid(peerUid);
      if (!mine || !peer || !remoteEnabled()) {
        return [];
      }
      if (!isSafeUid(mine) || !isSafeUid(peer)) {
        throw new Error("invalid uid");
      }
      const lim = Math.max(1, Math.min(MESSAGES_HISTORY_LIMIT, Math.floor(Number(limit) || MESSAGES_HISTORY_LIMIT)));
      const filter = "(and(from_uid.eq." + mine + ",to_uid.eq." + peer + "),and(from_uid.eq." + peer + ",to_uid.eq." + mine + "))";
      const url = remoteTableUrl("direct_shares") +
        "?select=*&or=" + encodeURIComponent(filter) +
        "&order=created_at.desc&limit=" + lim;
      const response = await restFetch(url);
      if (!response || !response.ok) {
        throw new Error("conversation fetch failed");
      }
      const payload = await response.json().catch(() => null);
      return Array.isArray(payload) ? payload.map(cloneDirectShare).filter(Boolean).reverse() : [];
    }

    async function fetchUnreadCount(uid) {
      const toUid = normalizeUid(uid);
      if (!toUid || !remoteEnabled()) {
        return 0;
      }
      if (!isSafeUid(toUid)) {
        return 0;
      }
      const url = remoteTableUrl("direct_shares") +
        "?select=id&to_uid=eq." + encodeURIComponent(toUid) +
        "&is_read=eq.false&limit=1000";
      const response = await restFetch(url);
      if (!response || !response.ok) {
        return 0;
      }
      const payload = await response.json().catch(() => null);
      return Array.isArray(payload) ? payload.length : 0;
    }

    async function markDirectShareRead(id) {
      const shareId = String(id == null ? "" : id).trim();
      if (!shareId || !remoteEnabled()) {
        return false;
      }
      const response = await restFetch(remoteTableUrl("direct_shares") + "?id=eq." + encodeURIComponent(shareId), {
        method: "PATCH",
        headers: restHeaders({ "Prefer": "return=minimal" }),
        body: JSON.stringify({ is_read: true })
      });
      return Boolean(response && response.ok);
    }

    async function markConversationRead(peerUid) {
      await ensureAuthSession().catch(() => {
      });
      const mine = normalizeUid(getDeviceId());
      const peer = normalizeUid(peerUid);
      if (!mine || !peer || !remoteEnabled()) {
        return false;
      }
      if (!isSafeUid(mine) || !isSafeUid(peer)) {
        return false;
      }
      const url = remoteTableUrl("direct_shares") +
        "?to_uid=eq." + encodeURIComponent(mine) +
        "&from_uid=eq." + encodeURIComponent(peer) +
        "&is_read=eq.false";
      const response = await restFetch(url, {
        method: "PATCH",
        headers: restHeaders({ "Prefer": "return=minimal" }),
        body: JSON.stringify({ is_read: true })
      });
      return Boolean(response && response.ok);
    }

    async function updateDirectShareReaction(id, emoji) {
      const shareId = String(id == null ? "" : id).trim();
      if (!shareId || !remoteEnabled()) {
        return false;
      }
      const response = await restFetch(remoteTableUrl("direct_shares") + "?id=eq." + encodeURIComponent(shareId), {
        method: "PATCH",
        headers: restHeaders({ "Prefer": "return=minimal" }),
        body: JSON.stringify({ reaction_emoji: String(emoji == null ? "" : emoji).slice(0, 24) })
      });
      return Boolean(response && response.ok);
    }

    async function upsertUserKey(payload) {
      await ensureAuthSession().catch(() => {
      });
      const source = payload && typeof payload === "object" ? payload : {};
      const uid = normalizeUid(source.uid);
      const publicKeySpki = typeof source.public_key_spki === "string" ? source.public_key_spki : "";
      const keyFp = typeof source.key_fp === "string" ? source.key_fp : "";
      const algo = String(source.algo == null ? "ECDH-P256" : source.algo);
      if (!uid || !isSafeUid(uid)) {
        throw new Error("invalid uid");
      }
      if (!publicKeySpki || !/^[0-9a-f]{16}$/.test(keyFp)) {
        throw new Error("invalid user key");
      }
      if (!remoteEnabled()) {
        throw new Error("user keys require network");
      }
      const response = await restFetch(remoteTableUrl("user_keys") + "?on_conflict=uid", {
        method: "POST",
        headers: restHeaders({
          "Prefer": "resolution=merge-duplicates,return=representation"
        }),
        body: JSON.stringify([{
          uid,
          public_key_spki: publicKeySpki,
          key_fp: keyFp,
          algo: algo || "ECDH-P256"
        }])
      });
      if (!response || !response.ok) {
        throw new Error("user key upsert failed");
      }
      const result = await response.json().catch(() => null);
      if (Array.isArray(result)) {
        return result[0] || null;
      }
      return result || null;
    }

    async function fetchUserKey(uid) {
      const target = normalizeUid(uid);
      if (!target || !isSafeUid(target) || !remoteEnabled()) {
        return null;
      }
      const url = remoteTableUrl("user_keys") +
        "?select=uid,public_key_spki,key_fp,algo,updated_at" +
        "&uid=eq." + encodeURIComponent(target) +
        "&limit=1";
      const response = await restFetch(url);
      if (!response || !response.ok) {
        return null;
      }
      const payload = await response.json().catch(() => null);
      const row = Array.isArray(payload) && payload[0] ? payload[0] : null;
      if (!row || typeof row !== "object") {
        return null;
      }
      return {
        uid: String(row.uid == null ? "" : row.uid),
        public_key_spki: String(row.public_key_spki == null ? "" : row.public_key_spki),
        key_fp: String(row.key_fp == null ? "" : row.key_fp),
        algo: String(row.algo == null ? "" : row.algo),
        updated_at: typeof row.updated_at === "string" ? row.updated_at : ""
      };
    }

    function currentBlockUid() {
      return currentAuthUid() || normalizeUid(getDeviceId());
    }

    async function fetchBlockedUsers() {
      await ensureAuthSession().catch(() => {
      });
      const myUid = currentBlockUid();
      if (!myUid || !isSafeUid(myUid) || !remoteEnabled()) {
        return [];
      }
      const url = remoteTableUrl("user_blocks") +
        "?select=blocked_uid&blocker_uid=eq." + encodeURIComponent(myUid) +
        "&limit=500";
      const response = await restFetch(url);
      if (!response || !response.ok) {
        throw new Error("blocked users fetch failed");
      }
      const payload = await response.json().catch(() => null);
      if (!Array.isArray(payload)) {
        return [];
      }
      const seen = new Set();
      const result = [];
      payload.forEach((row) => {
        const uid = normalizeUid(row && row.blocked_uid);
        if (uid && !seen.has(uid)) {
          seen.add(uid);
          result.push(uid);
        }
      });
      return result;
    }

    async function blockUser(peerUid) {
      await ensureAuthSession().catch(() => {
      });
      const myUid = currentBlockUid();
      const peer = normalizeUid(peerUid);
      if (!myUid || !peer || !isSafeUid(myUid) || !isSafeUid(peer) || myUid === peer) {
        throw new Error("invalid uid");
      }
      if (!remoteEnabled()) {
        return false;
      }
      const response = await restFetch(remoteTableUrl("user_blocks"), {
        method: "POST",
        headers: restHeaders({ "Prefer": "return=minimal" }),
        body: JSON.stringify([{ blocker_uid: myUid, blocked_uid: peer }])
      });
      return Boolean(response && response.ok);
    }

    async function unblockUser(peerUid) {
      await ensureAuthSession().catch(() => {
      });
      const myUid = currentBlockUid();
      const peer = normalizeUid(peerUid);
      if (!myUid || !peer || !isSafeUid(myUid) || !isSafeUid(peer)) {
        throw new Error("invalid uid");
      }
      if (!remoteEnabled()) {
        return false;
      }
      const url = remoteTableUrl("user_blocks") +
        "?blocker_uid=eq." + encodeURIComponent(myUid) +
        "&blocked_uid=eq." + encodeURIComponent(peer);
      const response = await restFetch(url, {
        method: "DELETE",
        headers: restHeaders({ "Prefer": "return=minimal" })
      });
      return Boolean(response && response.ok);
    }

    async function fetchComments(memeId) {
      const id = String(memeId == null ? "" : memeId).trim();
      if (!id) {
        return [];
      }
      if (!remoteEnabled()) {
        return [];
      }
      const url = remoteTableUrl("comments") +
        "?select=*&meme_id=eq." + encodeURIComponent(id) +
        "&order=created_at.desc&limit=150";
      const response = await restFetch(url);
      if (!response || !response.ok) {
        throw new Error("comments fetch failed");
      }
      const payload = await response.json().catch(() => null);
      const items = Array.isArray(payload) ? payload.map(cloneComment).filter(Boolean) : [];
      const myUid = currentAuthUid();
      if (items.length > 0 && myUid) {
        try {
          const ids = items
            .map((item) => (item && item.id != null ? String(item.id).trim() : ""))
            .filter((itemId) => /^[A-Za-z0-9-]+$/.test(itemId));
          if (ids.length > 0) {
            const likesUrl = remoteTableUrl("comment_likes") +
              "?select=comment_id" +
              "&device_id=eq." + encodeURIComponent(myUid) +
              "&comment_id=in.(" + ids.map((id) => encodeURIComponent(id)).join(",") + ")";
            const likesResponse = await restFetch(likesUrl);
            if (likesResponse && likesResponse.ok) {
              const rows = await likesResponse.json().catch(() => null);
              if (Array.isArray(rows)) {
                const likedIds = new Set(rows.map((row) => String(row && row.comment_id != null ? row.comment_id : "")).filter(Boolean));
                items.forEach((item) => {
                  if (likedIds.has(item.id)) {
                    item.likedByMe = true;
                  }
                });
              }
            }
          }
        } catch (error) {
        }
      }
      return items;
    }

    async function toggleCommentLike(commentId) {
      const id = String(commentId == null ? "" : commentId).trim();
      if (!id) {
        return null;
      }
      if (!remoteEnabled()) {
        throw new Error("comment likes require network");
      }
      await ensureAuthSession().catch(() => {
      });
      const response = await restFetch(remoteRpcUrl("toggle_comment_like"), {
        method: "POST",
        headers: restHeaders({ "Prefer": "return=representation" }),
        body: JSON.stringify({ p_comment_id: id })
      });
      if (!response || !response.ok) {
        throw new Error("comment like failed");
      }
      const payload = await response.json().catch(() => null);
      const row = Array.isArray(payload) ? payload[0] : payload;
      if (!row || typeof row !== "object") {
        throw new Error("comment like empty");
      }
      return {
        liked: Boolean(row.liked),
        likes_count: statsCount(row.likes_count)
      };
    }

    async function postComment(payload) {
      await ensureAuthSession().catch(() => {
      });
      const myUid = currentAuthUid();
      const source = payload && typeof payload === "object" ? payload : {};
      const row = {
        meme_id: String(source.meme_id == null ? "" : source.meme_id).trim(),
        device_id: myUid,
        text: String(source.text == null ? "" : source.text).slice(0, 500)
      };
      if (source.parent_id != null && String(source.parent_id).trim() !== "") {
        row.parent_id = source.parent_id;
      }
      if (!row.meme_id || !row.text.trim()) {
        throw new Error("comment required");
      }
      if (!remoteEnabled()) {
        throw new Error("comments require network");
      }
      if (!myUid) {
        throw networkUnavailableError();
      }

      const response = await restFetch(remoteTableUrl("comments"), {
        method: "POST",
        headers: restHeaders({ "Prefer": "return=representation" }),
        body: JSON.stringify([row])
      });
      if (!response || !response.ok) {
        throw new Error("comment failed");
      }
      const result = await response.json().catch(() => null);
      if (Array.isArray(result) && result[0]) {
        return cloneComment(result[0]);
      }
      return Object.assign({ id: "", created_at: new Date().toISOString() }, cloneComment(row));
    }

    return {
      API_BASE_URL,
      startStatsSyncTimer,
      isRemote: remoteEnabled,
      recordView,
      recordAction,
      getStats,
      encodeShareSeed,
      decodeShareSeed,
      resetStats,
      publishMeme,
      fetchCommunityMemes,
      getMemeByShortId,
      updateMeme,
      updateMemeCaption,
      postDirectShare,
      fetchDirectShares,
      fetchSentShares,
      fetchConversation,
      fetchUnreadCount,
      markDirectShareRead,
      markConversationRead,
      updateDirectShareReaction,
      upsertUserKey,
      fetchUserKey,
      fetchBlockedUsers,
      blockUser,
      unblockUser,
      fetchComments,
      postComment,
      toggleCommentLike,
      flushStats,
      saveStatsNickname,
      getGlobalStats,
      invalidateGlobalStats
    };
  })();

export { backendAdapter, statsCount };
