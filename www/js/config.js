// Shared constants and pure UI helpers.

  const WIDTH = 600;
  const HEIGHT = 600;
  const FONT_STACK = 'Impact, "Anton", "Arial Black", sans-serif';
  const TEXT_MAX_WIDTH = 540;
  const LETTERS = "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ";
  const ALPHABET = LETTERS + " ";
  const BASE = BigInt(ALPHABET.length);
  const LOWER_OFFSET = 1000003n;
  const MAX_CAPTION_CHARS = 120;
  const MAX_DOM_CARDS = 5;

  const SUPABASE_URL = "https://aqmgziorynbxmlzitiqb.supabase.co";
  const SUPABASE_ANON_KEY = "sb_publishable_OYzle2C8VzbxSmlxQ9FADg_aGxoEOUJ";

  const STORAGE_LIKES = "babylon.likes.v1";
  const STORAGE_LIKE_META = "babylon.likeMeta.v1";
  const STORAGE_TEXT_MODE = "babylon.textMode.v1";
  const STORAGE_TEXT_SOURCE = "babylon.textSource.v1";
  const STORAGE_TEXT_LINES = "babylon.textLines.v1";
  const STORAGE_BG_MODE = "babylon.bgMode.v1";
  const STORAGE_LAST_SEED = "babylon.lastSeed.v1";
  const STORAGE_STATS = "babylon.stats.v1";
  const STORAGE_DEVICE_ID = "babylon.deviceId.v1";
  const STORAGE_COMMUNITY = "babylon.community.v1";
  const STORAGE_COMMUNITY_LIKES = "babylon.communityLikes.v1";
  const STORAGE_CONTACTS = "babel_contacts";
  const STORAGE_SUPA_SESSION = "babel_supa_session";
  const STORAGE_STATS_PENDING = "babylon.statsPending.v1";
  const STORAGE_NICKNAME = "babylon.nickname.v1";
  const STORAGE_PUBLISHED_MEMES = "babylon.publishedMemes.v1";
  const STORAGE_WORDS_TOP = "babel_words_top";
  const STORAGE_WORDS_BOTTOM = "babel_words_bottom";
  const STORAGE_GRAMMAR_NAMES = "babel_grammar_names";
  const AUTH_EXPIRY_MARGIN_SEC = 60;
  const LEGACY_DICT_KEY = "babylonMemeDictionary.v1";
  const LEGACY_WIKIMEDIA_BEFORE_MS = 1797435405000;

  const STATS_SYNC_INTERVAL_MS = 45000;
  const GLOBAL_STATS_CACHE_MS = 90000;
  const GLOBAL_STATS_REFRESH_COOLDOWN_MS = 10000;
  const NICKNAME_RE = /^[A-Za-zА-Яа-яЁё0-9 _]{2,20}$/;
  const STATS_CATEGORY_KEYS = Object.freeze(["dict10k", "all", "noise", "grammar", "tatoeba", "puns", "custom"]);
  const STATS_CATEGORY_LABELS = Object.freeze({
    "dict10k": "Словарь 10к",
    "all": "Все подряд",
    "noise": "Шум букв",
    "grammar": "Согласованные фразы",
    "tatoeba": "Tatoeba",
    "puns": "Каламбуры",
    "custom": "Свой словарь"
  });

  const BG_MODES = new Set(["standard", "online", "collage"]);
  const LEGACY_BG_MODES = new Set(["white-noise", "nearest", "bilinear", "bicubic", "gaussian"]);
  const TEXT_MODES = new Set(["babylon", "letters", "dict", "grammar", "tatoeba", "puns"]);
  const TEXT_SOURCES = new Set(["dict", "grammar", "tatoeba", "puns", "custom"]);
  const LONG_TEXT_MODES = new Set(["grammar", "tatoeba", "puns"]);
  const TEXT_LINES = new Set(["both", "top", "bottom"]);
  const WORD_COUNTS = new Set([1, 2, 3, 4]);

  const BG_LABELS = Object.freeze({
    "standard": "Стандартный",
    "online": "Онлайн-фото",
    "collage": "Щитпост-коллаж"
  });

  const TEXT_LABELS = Object.freeze({
    "babylon": "Все подряд",
    "letters": "Шум букв",
    "dict": "Словарь 10к",
    "grammar": "Падежные фразы",
    "tatoeba": "Предложения Tatoeba",
    "puns": "Каламбуры"
  });

  function normalizeBgMode(value) {
    return BG_MODES.has(value) ? value : "standard";
  }

  function normalizeTextMode(value) {
    return TEXT_MODES.has(value) ? value : "dict";
  }

  function deriveTextPos(top, bottom) {
    const hasTop = String(top == null ? "" : top).trim() !== "";
    const hasBottom = String(bottom == null ? "" : bottom).trim() !== "";
    if (hasTop && hasBottom) {
      return "both";
    }
    if (hasTop) {
      return "top";
    }
    if (hasBottom) {
      return "bottom";
    }
    return "both";
  }

  function normalizeTextPos(value, top, bottom) {
    return TEXT_LINES.has(value) ? value : deriveTextPos(top, bottom);
  }

  const EMOJI_LIST = Object.freeze([
    { id: "joy", char: "😂", customImg: null },
    { id: "skull", char: "💀", customImg: null },
    { id: "fire", char: "🔥", customImg: null },
    { id: "heart", char: "❤️", customImg: null },
    { id: "moai", char: "🗿", customImg: null },
    { id: "clown", char: "🤡", customImg: null },
    { id: "cry", char: "😭", customImg: null },
    { id: "thumbs-up", char: "👍", customImg: null },
    { id: "mind-blown", char: "🤯", customImg: null },
    { id: "eyes", char: "👀", customImg: null },
    { id: "banana", char: "🍌", customImg: null },
    { id: "alien", char: "👽", customImg: null }
  ]);

  const MESSAGES_HISTORY_LIMIT = 100;
  const DIRECT_TEXT_MAX_CHARS = 1000;
  const DIRECT_MSG_TYPES = new Set(["meme", "emoji", "text"]);
  const DIRECT_E2EE_VERSION = 1;
  const DIRECT_E2EE_DB_NAME = "babelE2eeDb";
  const DIRECT_E2EE_STORE = "keys";
const GRAMMAR_RECENT_LIMIT = 64;
const GRAMMAR_CACHE_LIMIT = 500;

  function renderEmojiItem(item) {
    const source = item && typeof item === "object" ? item : { char: String(item || "") };
    const button = document.createElement("button");
    button.type = "button";
    button.className = "emoji-item";
    button.dataset.emojiId = String(source.id == null ? "" : source.id);
    button.dataset.emojiChar = String(source.char == null ? "" : source.char);
    button.title = String(source.char == null ? "" : source.char);
    button.setAttribute("aria-label", "Эмодзи " + button.title);
    if (source.customImg) {
      const image = document.createElement("img");
      image.src = String(source.customImg);
      image.alt = button.title;
      image.loading = "lazy";
      button.appendChild(image);
    } else {
      button.textContent = button.title;
    }
    return button;
  }

  const DEFAULT_DICTIONARY = Object.freeze([
    "ПОДПИСЧИКИ НАШЕГО КАНАЛА",
    "В СРЕДНЕМ НА 24%",
    "ОН БЕЗУМЕН",
    "Я НЕ ПОНЯЛ, НО ОДОБРЯЮ",
    "ЭТО НЕ БАГ, ЭТО ФИЧА",
    "ЗАВТРА БУДЕТ ЛУЧШЕ",
    "ПРОВЕРЕНО ВРЕМЕНЕМ",
    "МАМА, Я В ТЕЛЕВИЗОРЕ",
    "СЛОЖНО, НО МОЖНО",
    "НЕ ПАНИКУЙ",
    "ТАКОВ ПУТЬ",
    "СИЛА В ПРАВДЕ",
    "Я ПРОСТО МИМО ШЁЛ",
    "ВЫ ВСЁ ЕЩЁ ЗДЕСЬ?",
    "НЕ ОЖИДАЛ ТАКОГО ПОВОРОТА",
    "КОТ СМОТРИТ ОСУЖДАЮЩЕ",
    "ЭТО НОРМАЛЬНО",
    "ВСЁ ПО ПЛАНУ",
    "ДЕНЬГИ ЛЮБЯТ ТИШИНУ",
    "Я УЖЕ ВЫШЕЛ",
    "СТАВЬ ЛАЙК, ЕСЛИ УЗНАЛ",
    "ПОДПИШИСЬ НА БУДУЩЕЕ",
    "ТУТ БЫЛ ВАВИЛОН",
    "100% РАБОТАЕТ",
    "БЕЗ САХАРА",
    "МЫ НЕ ИЩЕМ ЛЁГКИХ ПУТЕЙ",
    "СЛУШАЙ СЮДА",
    "ЭТО ЗНАК",
    "ПОТОМ ПОЙМЁШЬ",
    "ТАК И НАДО",
    "НЕ СУДИ, А ТО СУДИМ БУДЕШЬ",
    "СМОТРИ ДО КОНЦА",
    "БУКВЫ СЛУЧАЙНЫ, СМЫСЛ ВЕЧЕН",
    "ЭТОТ МЕМ НАШЁЛ ТЕБЯ",
    "ХОРОШО, ЧТО ВЫ ЗДЕСЬ",
    "ТИХО, ИДЁТ ГЕНЕРАЦИЯ",
    "ВСЁ БУДЕТ ХОРОШО",
    "ОДОБРЕНО СОВЕТОМ ДРЕВНИХ",
    "СЛЕДУЙ ЗА БЕЛЫМ КРОЛИКОМ",
    "ПРОКРУТИ ЕЩЁ НЕМНОГО"
  ]);

  const RAIL_ICONS = Object.freeze({
    like: "icons/like_empty.png",
    likeActive: "icons/like.png",
    comment: "icons/comments.png",
    share: "icons/share.png",
    download: "icons/download.png"
  });

  function setRailIcon(button, src) {
    const img = button && button.querySelector(".rail-icon img");
    if (img && src) {
      img.src = src;
    }
  }

export {
  WIDTH,
  HEIGHT,
  FONT_STACK,
  TEXT_MAX_WIDTH,
  LETTERS,
  ALPHABET,
  BASE,
  LOWER_OFFSET,
  MAX_CAPTION_CHARS,
  MAX_DOM_CARDS,
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  STORAGE_LIKES,
  STORAGE_LIKE_META,
  STORAGE_TEXT_MODE,
  STORAGE_TEXT_SOURCE,
  STORAGE_TEXT_LINES,
  STORAGE_BG_MODE,
  STORAGE_LAST_SEED,
  STORAGE_STATS,
  STORAGE_DEVICE_ID,
  STORAGE_COMMUNITY,
  STORAGE_COMMUNITY_LIKES,
  STORAGE_CONTACTS,
  STORAGE_SUPA_SESSION,
  STORAGE_STATS_PENDING,
  STORAGE_NICKNAME,
  STORAGE_PUBLISHED_MEMES,
  STORAGE_WORDS_TOP,
  STORAGE_WORDS_BOTTOM,
  STORAGE_GRAMMAR_NAMES,
  AUTH_EXPIRY_MARGIN_SEC,
  LEGACY_DICT_KEY,
  LEGACY_WIKIMEDIA_BEFORE_MS,
  STATS_SYNC_INTERVAL_MS,
  GLOBAL_STATS_CACHE_MS,
  GLOBAL_STATS_REFRESH_COOLDOWN_MS,
  NICKNAME_RE,
  STATS_CATEGORY_KEYS,
  STATS_CATEGORY_LABELS,
  BG_MODES,
  LEGACY_BG_MODES,
  TEXT_MODES,
  TEXT_SOURCES,
  LONG_TEXT_MODES,
  TEXT_LINES,
  WORD_COUNTS,
  BG_LABELS,
  TEXT_LABELS,
  EMOJI_LIST,
  MESSAGES_HISTORY_LIMIT,
  DIRECT_TEXT_MAX_CHARS,
  DIRECT_MSG_TYPES,
  DIRECT_E2EE_VERSION,
  DIRECT_E2EE_DB_NAME,
  DIRECT_E2EE_STORE,
  GRAMMAR_RECENT_LIMIT,
  GRAMMAR_CACHE_LIMIT,
  DEFAULT_DICTIONARY,
  RAIL_ICONS,
  normalizeBgMode,
  normalizeTextMode,
  deriveTextPos,
  normalizeTextPos,
  renderEmojiItem,
  setRailIcon
};
