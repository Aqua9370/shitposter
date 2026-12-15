// Persistence helpers built on a safe localStorage wrapper.
import { STORAGE_LIKES, STORAGE_COMMUNITY_LIKES, STORAGE_LAST_SEED } from "../config.js";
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

export {
  safeStorage,
  loadLikes,
  saveLikes,
  loadCommunityLikes,
  saveCommunityLikes,
  saveLastSeed,
  saveLastSeedSoon
};
