// IndexedDB dictionary storage and bundled source loading.
import {
  DEFAULT_DICTIONARY,
  LEGACY_DICT_KEY,
  STORAGE_TEXT_MODE,
  STORAGE_TEXT_SOURCE
} from "../config.js";
import { state } from "../state.js";
import { safeStorage } from "../core/storage.js";
import { buildGrammarIndex } from "./text.js";
import { dom, showToast } from "../dom.js";

let onDictionaryUpdated = null;
const MAX_CUSTOM_DICT_LINES = 500000;

export function setOnDictionaryUpdated(callback) {
  onDictionaryUpdated = typeof callback === "function" ? callback : null;
}

function notifyDictionaryUpdated() {
  if (onDictionaryUpdated) {
    onDictionaryUpdated();
  }
}

  const DB_NAME = "babylonMemeDb";
  const DB_STORE = "kv";

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) {
        reject(new Error("IndexedDB unavailable"));
        return;
      }
      const request = window.indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DB_STORE)) {
          db.createObjectStore(DB_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("IndexedDB error"));
      request.onblocked = () => reject(new Error("IndexedDB blocked"));
    });
  }

  async function idbGet(key) {
    let db = null;
    try {
      db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, "readonly");
        const request = tx.objectStore(DB_STORE).get(key);
        request.onsuccess = () => resolve(request.result === undefined ? null : request.result);
        request.onerror = () => reject(request.error || new Error("IndexedDB get error"));
        tx.onerror = () => reject(tx.error || new Error("IndexedDB tx error"));
      });
    } catch (error) {
      return null;
    } finally {
      if (db) {
        try {
          db.close();
        } catch (error) {
        }
      }
    }
  }

  async function idbSet(key, value) {
    let db = null;
    try {
      db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, "readwrite");
        tx.objectStore(DB_STORE).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error("IndexedDB write error"));
        tx.onabort = () => reject(tx.error || new Error("IndexedDB write abort"));
      });
      return true;
    } catch (error) {
      return false;
    } finally {
      if (db) {
        try {
          db.close();
        } catch (error) {
        }
      }
    }
  }

  async function idbDelete(key) {
    let db = null;
    try {
      db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, "readwrite");
        tx.objectStore(DB_STORE).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error("IndexedDB delete error"));
        tx.onabort = () => reject(tx.error || new Error("IndexedDB delete abort"));
      });
      return true;
    } catch (error) {
      return false;
    } finally {
      if (db) {
        try {
          db.close();
        } catch (error) {
        }
      }
    }
  }

  const BUNDLED_DICT_URL = "./10000-russian-words-cyrillic-only.txt";
  const TATOEBA_URL = "./tatoeba_phrases.txt";
  const GRAMMAR_URL = "./grammar_dict.json";
  const PUNS_URL = "./puns_dict.json";

  async function loadTatoebaPhrases() {
    if (Array.isArray(state.tatoebaPhrases) && state.tatoebaPhrases.length > 0) {
      return state.tatoebaPhrases;
    }
    if (state.tatoebaPromise) {
      return state.tatoebaPromise;
    }
    state.tatoebaPromise = (async () => {
      try {
        const response = await fetch(TATOEBA_URL, { cache: "no-cache" });
        if (!response.ok) {
          throw new Error("HTTP " + response.status);
        }
        const text = await response.text();
        const phrases = text
          .replace(/^\uFEFF/, "")
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.length > 0);
        if (phrases.length === 0) {
          throw new Error("empty dictionary");
        }
        state.tatoebaPhrases = phrases;
        return phrases;
      } catch (error) {
        state.tatoebaPhrases = null;
        return [];
      } finally {
        state.tatoebaPromise = null;
      }
    })();
    return state.tatoebaPromise;
  }

  async function loadGrammarDictionary() {
    if (state.grammarIndex) {
      return state.grammarIndex;
    }
    if (state.grammarPromise) {
      return state.grammarPromise;
    }
    state.grammarPromise = (async () => {
      try {
        const response = await fetch(GRAMMAR_URL, { cache: "no-cache" });
        if (!response.ok) {
          throw new Error("HTTP " + response.status);
        }
        const data = await response.json();
        const index = buildGrammarIndex(data);
        if (!index || index.verbs.length === 0) {
          throw new Error("invalid grammar dictionary");
        }
        state.grammarData = data;
        state.grammarIndex = index;
        return index;
      } catch (error) {
        state.grammarData = null;
        state.grammarIndex = null;
        return null;
      } finally {
        state.grammarPromise = null;
      }
    })();
    return state.grammarPromise;
  }

  async function loadPunsDictionary() {
    if (state.punsData) {
      return state.punsData;
    }
    if (state.punsPromise) {
      return state.punsPromise;
    }
    state.punsPromise = (async () => {
      try {
        const response = await fetch(PUNS_URL, { cache: "no-cache" });
        if (!response.ok) {
          throw new Error("HTTP " + response.status);
        }
        const data = await response.json();
        if (
          !data ||
          typeof data !== "object" ||
          !Array.isArray(data.paronyms) ||
          !Array.isArray(data.prefix_split) ||
          !Array.isArray(data.false_roots) ||
          !Array.isArray(data.homonyms) ||
          !Array.isArray(data.curated)
        ) {
          throw new Error("invalid puns dictionary");
        }
        state.punsData = data;
        return data;
      } catch (error) {
        state.punsData = null;
        return null;
      } finally {
        state.punsPromise = null;
      }
    })();
    return state.punsPromise;
  }

  async function ensureSourceData(source) {
    if (source === "tatoeba") {
      const phrases = await loadTatoebaPhrases();
      return Array.isArray(phrases) && phrases.length > 1;
    }
    if (source === "grammar") {
      const index = await loadGrammarDictionary();
      return Boolean(index && index.verbs.length > 0);
    }
    if (source === "puns") {
      const grammarPending = state.grammarIndex ? null : loadGrammarDictionary();
      const [data] = await Promise.all([
        loadPunsDictionary(),
        grammarPending || Promise.resolve(state.grammarIndex)
      ]);
      return Boolean(
        data &&
        Array.isArray(data.paronyms) &&
        Array.isArray(data.prefix_split) &&
        Array.isArray(data.false_roots) &&
        Array.isArray(data.homonyms) &&
        Array.isArray(data.curated)
      );
    }
    return true;
  }

  function updateDictInfo() {
    if (state.dictIsCustom) {
      dom.dictInfo.textContent = "Загружено: " + state.dictionary.length + " слов, кодировка " + state.dictEncoding + ".";
    } else if (state.dictionary.length > DEFAULT_DICTIONARY.length) {
      dom.dictInfo.textContent = "Встроенный словарь: " + state.dictionary.length + " слов.";
    } else {
      dom.dictInfo.textContent = "Встроенный словарь: " + state.dictionary.length + " фраз.";
    }
  }

  function parseDictionaryText(text) {
    const rawLines = text.replace(/^\uFEFF/, "").replace(/\r/g, "").split("\n");
    const words = [];
    for (let i = 0; i < rawLines.length; i += 1) {
      const line = rawLines[i].trim();
      if (line.length > 0 && line.length <= 30) {
        words.push(line);
      }
    }
    return words;
  }

  async function loadBundledDictionary() {
    if (state.dictIsCustom) {
      return;
    }
    try {
      const response = await fetch(BUNDLED_DICT_URL, { cache: "no-cache" });
      if (!response.ok) {
        throw new Error("HTTP " + response.status);
      }
      const buffer = await response.arrayBuffer();
      let text = null;
      let encoding = "UTF-8";
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
      } catch (error) {
        text = null;
      }
      if (text === null || text.includes("\uFFFD")) {
        text = new TextDecoder("windows-1251").decode(buffer);
        encoding = "Windows-1251";
      }
      const words = parseDictionaryText(text);
      if (words.length === 0) {
        return;
      }
      state.dictionary = words;
      state.dictIsCustom = false;
      state.dictEncoding = encoding;
      state.dictVersion += 1;
      updateDictInfo();
    } catch (error) {
      state.dictionary = DEFAULT_DICTIONARY.slice();
      state.dictIsCustom = false;
      state.dictEncoding = "встроенный";
      state.dictVersion += 1;
      updateDictInfo();
    }
  }

  async function activateBundledDictionary() {
    if (!state.dictIsCustom && state.dictionary.length > DEFAULT_DICTIONARY.length) {
      return true;
    }
    state.dictIsCustom = false;
    await loadBundledDictionary();
    return state.dictionary.length > 0;
  }

  function parseStoredDictionary(saved) {
    if (!saved) {
      return null;
    }
    let lines = null;
    let encoding = "UTF-8";
    if (Array.isArray(saved)) {
      lines = saved;
    } else if (saved && Array.isArray(saved.lines)) {
      lines = saved.lines;
      encoding = typeof saved.encoding === "string" ? saved.encoding : "UTF-8";
    }
    if (!lines) {
      return null;
    }
    const clean = lines
      .map((line) => String(line).trim())
      .filter((line) => line.length > 0 && line.length <= 30);
    if (clean.length === 0) {
      return null;
    }
    return { lines: clean, encoding };
  }

  async function activateCustomDictionary() {
    const parsed = parseStoredDictionary(await idbGet("dictionary"));
    if (!parsed) {
      return false;
    }
    state.dictionary = parsed.lines;
    state.dictIsCustom = true;
    state.dictEncoding = parsed.encoding;
    state.dictVersion += 1;
    updateDictInfo();
    return true;
  }

  async function restoreDictionary() {
    if (state.dictionaryTouched) {
      return;
    }
    const parsed = parseStoredDictionary(await idbGet("dictionary"));
    if (!parsed) {
      return;
    }
    state.dictionary = parsed.lines;
    state.dictIsCustom = true;
    state.dictEncoding = parsed.encoding;
    state.dictVersion += 1;
    updateDictInfo();
    notifyDictionaryUpdated();
  }

  async function importDictionary(file) {
    if (!file) {
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      showToast("Файл слишком большой (максимум ~25 МБ)", 3200);
      return;
    }

    state.dictionaryTouched = true;

    try {
      showToast("Чтение файла…", 0);
      const buffer = await file.arrayBuffer();
      let text = null;
      let encoding = "UTF-8";

      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
      } catch (error) {
        text = null;
      }

      if (text === null || text.includes("\uFFFD")) {
        text = new TextDecoder("windows-1251").decode(buffer);
        encoding = "Windows-1251";
      }

      text = text.replace(/^\uFEFF/, "").replace(/\r/g, "");

      showToast("Разбор словаря…", 0);
      await new Promise((resolve) => window.setTimeout(resolve, 0));

      const rawLines = text.split("\n");
      const words = [];
      let truncated = false;
      showToast("Загрузка… 0 слов", 0);

      for (let start = 0; start < rawLines.length; start += 50000) {
        const end = Math.min(rawLines.length, start + 50000);
        for (let i = start; i < end; i += 1) {
          const line = rawLines[i].trim();
          if (line.length > 0 && line.length <= 30) {
            if (words.length >= MAX_CUSTOM_DICT_LINES) {
              truncated = true;
              break;
            }
            words.push(line);
          }
        }
        if (truncated) {
          break;
        }
        showToast("Загрузка… " + words.length + " слов", 0);
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }

      if (words.length === 0) {
        showToast("В файле нет подходящих строк (до 30 символов)", 3400);
        return;
      }

      state.dictionary = words;
      state.dictIsCustom = true;
      state.dictEncoding = encoding;
      state.dictVersion += 1;
      updateDictInfo();
      idbSet("dictionary", { lines: state.dictionary, encoding: state.dictEncoding });
      safeStorage.remove(LEGACY_DICT_KEY);

      if (state.mode !== "dict") {
        state.mode = "dict";
        safeStorage.set(STORAGE_TEXT_MODE, state.mode);
      }

      state.textSource = "custom";
      safeStorage.set(STORAGE_TEXT_SOURCE, state.textSource);

      notifyDictionaryUpdated();
      if (truncated) {
        showToast("Словарь: первые " + words.length + " строк (лимит " + MAX_CUSTOM_DICT_LINES + "), кодировка " + encoding, 4200);
      } else {
        showToast("Словарь: " + words.length + " слов, кодировка " + encoding, 3600);
      }
    } catch (error) {
      showToast("Не удалось прочитать файл", 3200);
    }
  }

  async function resetDictionary() {
    state.dictIsCustom = false;
    state.dictEncoding = "встроенный";
    state.dictionaryTouched = false;
    state.dictionary = DEFAULT_DICTIONARY.slice();
    state.dictVersion += 1;
    await idbDelete("dictionary");
    safeStorage.remove(LEGACY_DICT_KEY);
    await loadBundledDictionary();
    if (state.textSource === "custom") {
      state.textSource = "dict";
      safeStorage.set(STORAGE_TEXT_SOURCE, state.textSource);
    }
    updateDictInfo();
    notifyDictionaryUpdated();
    showToast("Словарь сброшен к встроенному");
  }

  function idleDeleteDictionary() {
    idbDelete("dictionary");
  }

export {
  loadTatoebaPhrases,
  loadGrammarDictionary,
  loadPunsDictionary,
  ensureSourceData,
  updateDictInfo,
  loadBundledDictionary,
  activateBundledDictionary,
  activateCustomDictionary,
  restoreDictionary,
  importDictionary,
  resetDictionary
};
