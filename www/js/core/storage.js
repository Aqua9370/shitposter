// Persistence helpers built on a safe localStorage wrapper.
import {
  STORAGE_LIKES,
  STORAGE_LIKE_META,
  STORAGE_COMMUNITY_LIKES,
  STORAGE_LAST_SEED,
  STORAGE_PUBLISHED_MEMES,
  BG_MODES,
  TEXT_MODES,
  TEXT_SOURCES,
  TEXT_LINES,
  WORD_COUNTS
} from "../config.js";
import { state } from "../state.js";
import { canonicalSeed } from "../engine/prng.js";


  const safeStorage = (() => {
    let available = true;
    const memory = new Map();

    try {
      const probe = "__babylon_probe__";
      window.localStorage.setItem(probe, "1");
      window.localStorage.removeItem(probe);
    } catch (error) {
      available = false;
    }

    return {
      get(key) {
        if (available) {
          try {
            return window.localStorage.getItem(key);
          } catch (error) {
            available = false;
          }
        }
        return memory.has(key) ? memory.get(key) : null;
      },
      set(key, value) {
        const text = String(value);
        memory.set(key, text);
        if (available) {
          try {
            window.localStorage.setItem(key, text);
            return true;
          } catch (error) {
            available = false;
          }
        }
        return false;
      },
      remove(key) {
        memory.delete(key);
        if (available) {
          try {
            window.localStorage.removeItem(key);
          } catch (error) {
            available = false;
          }
        }
      },
      get available() {
        return available;
      }
    };
  })();

  function loadLikes() {
    const raw = safeStorage.get(STORAGE_LIKES);
    const result = new Set();
    if (!raw) {
      return result;
    }
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((item) => {
          const seed = canonicalSeed(item);
          if (seed !== null) {
            result.add(seed);
          }
        });
      }
    } catch (error) {
    }
    return result;
  }

  function saveLikes() {
    safeStorage.set(STORAGE_LIKES, JSON.stringify(Array.from(state.likedSeeds)));
  }

  function sanitizeLikeSnapshot(raw) {
    if (!raw || typeof raw !== "object") {
      return null;
    }
    const wordsTop = Number(raw.wordsTop);
    const wordsBottom = Number(raw.wordsBottom);
    const snapshot = {
      bgMode: BG_MODES.has(raw.bgMode) ? raw.bgMode : "standard",
      mode: TEXT_MODES.has(raw.mode) ? raw.mode : "dict",
      textSource: TEXT_SOURCES.has(raw.textSource) ? raw.textSource : "dict",
      textLines: TEXT_LINES.has(raw.textLines) ? raw.textLines : "both",
      wordsTop: WORD_COUNTS.has(wordsTop) ? wordsTop : 0,
      wordsBottom: WORD_COUNTS.has(wordsBottom) ? wordsBottom : 0,
      grammarWithNames: Boolean(raw.grammarWithNames)
    };
    if (snapshot.textSource === "custom" && raw.captions && typeof raw.captions === "object") {
      snapshot.captions = {
        top: String(raw.captions.top == null ? "" : raw.captions.top),
        bottom: String(raw.captions.bottom == null ? "" : raw.captions.bottom)
      };
      snapshot.longText = Boolean(raw.longText);
    }
    return snapshot;
  }

  function loadLikeMeta() {
    const map = new Map();
    const raw = safeStorage.get(STORAGE_LIKE_META);
    if (!raw) {
      return map;
    }
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return map;
      }
      Object.keys(parsed).forEach((key) => {
        const seed = canonicalSeed(key);
        if (seed === null) {
          return;
        }
        const snapshot = sanitizeLikeSnapshot(parsed[key]);
        if (snapshot) {
          map.set(seed, snapshot);
        }
      });
    } catch (error) {
    }
    return map;
  }

  function saveLikeMeta() {
    const payload = {};
    state.likedMeta.forEach((snapshot, seed) => {
      if (!snapshot || typeof snapshot !== "object") {
        return;
      }
      payload[String(seed)] = snapshot;
    });
    safeStorage.set(STORAGE_LIKE_META, JSON.stringify(payload));
  }

  function loadCommunityLikes() {
    const raw = safeStorage.get(STORAGE_COMMUNITY_LIKES);
    const result = new Set();
    if (!raw) {
      return result;
    }
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((item) => {
          const id = String(item == null ? "" : item).trim();
          if (/^[A-Za-z0-9]{1,16}$/.test(id)) {
            result.add(id);
          }
        });
      }
    } catch (error) {
    }
    return result;
  }

  function saveCommunityLikes() {
    safeStorage.set(STORAGE_COMMUNITY_LIKES, JSON.stringify(Array.from(state.communityLikedIds)));
  }

  function saveLastSeed() {
    if (state.currentSeed) {
      safeStorage.set(STORAGE_LAST_SEED, state.currentSeed);
    }
  }

  function saveLastSeedSoon() {
    window.clearTimeout(state.seedSaveTimer);
    state.seedSaveTimer = window.setTimeout(saveLastSeed, 350);
  }

  /* ============ PUBLISHED MEMES CACHE ============ */

  const PUBLISHED_MEMES_LIMIT = 500;

  function memeContentKey(meme) {
    const source = meme && typeof meme === "object" ? meme : {};
    const rawSeed = String(source.seed == null ? "" : source.seed).trim();
    const seed = canonicalSeed(rawSeed);
    const bgRaw = source.bg_mode != null ? source.bg_mode : source.bgMode;
    const textRaw = source.text_mode != null ? source.text_mode : source.textMode;
    const bg = BG_MODES.has(bgRaw) ? bgRaw : "standard";
    const text = TEXT_MODES.has(textRaw) ? textRaw : "dict";
    const top = String(source.top_text == null ? "" : source.top_text);
    const bottom = String(source.bottom_text == null ? "" : source.bottom_text);
    return [seed === null ? rawSeed : seed, bg, text, top, bottom].join("\u0001");
  }

  function loadPublishedMemesMap() {
    const map = new Map();
    const raw = safeStorage.get(STORAGE_PUBLISHED_MEMES);
    if (!raw) {
      return map;
    }
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return map;
      }
      Object.keys(parsed).forEach((key) => {
        const value = parsed[key];
        const id = String(value && value.id != null ? value.id : "").trim();
        if (!key || !/^[A-Za-z0-9]{1,16}$/.test(id)) {
          return;
        }
        const shortId = String(value && value.shortId != null ? value.shortId : id).trim();
        map.set(key, { id, shortId: /^[A-Za-z0-9]{1,16}$/.test(shortId) ? shortId : id });
      });
    } catch (error) {
    }
    return map;
  }

  const publishedMemesMap = loadPublishedMemesMap();

  function savePublishedMemesMap() {
    const payload = {};
    const entries = Array.from(publishedMemesMap.entries());
    entries.slice(-PUBLISHED_MEMES_LIMIT).forEach(([key, value]) => {
      payload[key] = value;
    });
    safeStorage.set(STORAGE_PUBLISHED_MEMES, JSON.stringify(payload));
  }

  function rememberPublishedMeme(contentKey, data) {
    const key = String(contentKey == null ? "" : contentKey);
    const source = data && typeof data === "object" ? data : {};
    const id = String(source.id == null ? "" : source.id).trim();
    if (!key || !/^[A-Za-z0-9]{1,16}$/.test(id)) {
      return null;
    }
    const shortIdRaw = String(source.shortId == null ? id : source.shortId).trim();
    const shortId = /^[A-Za-z0-9]{1,16}$/.test(shortIdRaw) ? shortIdRaw : id;
    const entry = { id, shortId };
    publishedMemesMap.delete(key);
    publishedMemesMap.set(key, entry);
    while (publishedMemesMap.size > PUBLISHED_MEMES_LIMIT) {
      const oldest = publishedMemesMap.keys().next();
      if (oldest.done) {
        break;
      }
      publishedMemesMap.delete(oldest.value);
    }
    savePublishedMemesMap();
    return entry;
  }

  function getPublishedMeme(contentKey) {
    return publishedMemesMap.get(String(contentKey == null ? "" : contentKey)) || null;
  }

export {
  safeStorage,
  loadLikes,
  saveLikes,
  loadLikeMeta,
  saveLikeMeta,
  loadCommunityLikes,
  saveCommunityLikes,
  saveLastSeed,
  saveLastSeedSoon,
  memeContentKey,
  publishedMemesMap,
  rememberPublishedMeme,
  getPublishedMeme
};
