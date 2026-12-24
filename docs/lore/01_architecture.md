# Архитектура Babel Memes

## Стек и сборка

- `www/`: нативные ES-модули (относительные `import` `.js`), без сборщика/CDN; `index.html` → `css/{base,feed,messages,modals}.css` + `js/main.js`; canvas 600×600.
- Словари `www/`: `10000-russian-words-cyrillic-only.txt`, `grammar_dict.json`, `tatoeba_phrases.txt`, `puns_dict.json` (5 секций: `paronyms`, `prefix_split`, `false_roots`, `homonyms`, `curated`; собирает `scripts/build_puns.py` через `pymorphy3` из `grammar_dict.json` и базы 10к без изменения исходников).
- Android: Capacitor 7 (`capacitor.config.json`, `allowMixedContent:false`, `allowBackup=false`, `usesCleartextTraffic=false`); плагины только `window.Capacitor?.Plugins` (`StatusBar`, `Filesystem`, `Share`, `App`), JS-импортов `@capacitor/*` нет.
- CI `.github/workflows/build-apk.yml`: push `main`/`workflow_dispatch`; с `RELEASE_KEYSTORE_BASE64` — release (`assembleRelease -PversionCode=${{ github.run_number }}`, `babel-memes-release-apk`), иначе debug (`babel-memes-debug-apk`).

## Модули `www/` (27 JS + 4 CSS)

| Путь | Ответственность |
|---|---|
| `js/config.js` | Константы, режимы (`puns`/«Каламбуры» в `TEXT_MODES`/`TEXT_SOURCES`/`LONG_TEXT_MODES`/`STATS_CATEGORY_*`), Supabase, storage, лимиты/E2EE-константы |
| `js/state.js` | Общий мутабельный `state` |
| `js/dom.js` | DOM-кэш, тосты, копирование |
| `js/main.js` | `init`, `uiActions`, ввод, диалоги, `backButton`, hash, IO |
| `js/core/storage.js` | `safeStorage`, лайки/`likeMeta`, антидубль |
| `js/core/identity.js` | UUID/UID, `getDeviceId`, `makeShortId` |
| `js/core/hash.js` | `#seed=&bg=&text=`, `#m=<id>` |
| `js/core/auth.js` | Anonymous Auth, `babel_supa_session` |
| `js/core/backend.js` | `backendAdapter`: REST/RPC, статистика, публикации, community, ЛС, комменты, ключи/блокировки |
| `js/core/e2ee.js` | E2EE-текст: ECDH P-256 + AES-GCM-256 (Web Crypto), IndexedDB `babelE2eeDb`, кэши ключей/расшифровки |
| `js/engine/prng.js` | `xmur3`/`mulberry32`, seed |
| `js/engine/background.js` | `standard`/`collage`/`online` |
| `js/engine/text.js` | Текст/пары, caption draw; `punsPhrasePair` (детерминированный выбор из 5 типов `puns_dict.json`, кэш/антиповтор, фолбэк `dictionaryLine`) |
| `js/engine/dictionary.js` | Словари, IndexedDB, импорт; `ensureSourceData("puns")` параллельно грузит `puns_dict.json` и `grammar_dict.json` |
| `js/ui/render.js` | `renderKeyFor`, `renderMeme` |
| `js/ui/tabs.js` | `switchTab` (3 вкладки) |
| `js/ui/historyNav.js` | Веб-слои «Назад» |
| `js/ui/doubleTapLike.js` | Двойной тап-лайк |
| `js/ui/captionOverlay.js` | Шит подписи (publish/edit, 140) |
| `js/ui/actions.js` | `uiActions` (late-bound) |
| `js/features/feed.js` | Генератор: окно, RAF, лайки/`onlyLiked`, download/share |
| `js/features/community.js` | «Находки», публикация, фильтры |
| `js/features/comments.js` | Комменты/ответы, лайки |
| `js/features/contacts.js` | Контакты (`babel_contacts`) |
| `js/features/messages.js` | «Сообщения» (`direct_shares`), E2EE-текст, ответы цитатой, блокировка, превью |
| `js/features/stats.js` | Статистика, ник |
| `js/features/nativeShare.js` | StatusBar, сохранение/шаринг |
| `css/base.css` | Тема, лейаут |
| `css/feed.css` | Лента, canvas, rail |
| `css/messages.css` | Сообщения |
| `css/modals.css` | Диалоги, шиты |

## Поток данных

1. **Инициализация**: `init()`: storage/hash/state → слушатели, `setupStatusBar`, `ensureAuthSession`, словари (`ensureSourceData("puns")` → `puns_dict.json` + `grammar_dict.json`), `resetFeed`, IO sentinels, stats/unread таймеры.
2. **Связи**: `state`/`dom`; `uiActions` разрывает циклы (фичи → `main.js`: `closeFilters/openDialog/closeDialog/refreshInboxBadge/syncCommunityLike`).
3. **Рендер**: `makeCard` → `enqueueRender` (RAF, 1/кадр) → `paintEntry`; ключ override `renderKeyFor(seed)+"|ov:"+id`, `onlyLiked` — `likedRenderKey`, иначе `renderKeyFor = seed|backgroundMode|mode|textSource|textLines|wordsTop|wordsBottom|dictVersion|names|plain`; совпал `dataset.renderKey` → skip. `renderMeme`: фон/подписи; `online` — `cancelOnlinePhoto`→`startOnlinePhoto` (`__onlineSeq`/`pendingKey`/`renderKey`); `redrawAllCards` первой ставит активную.
4. **Окно**: активная в позиции 2, ±2 соседа (`onlyLiked` — вокруг старта в `likedOrder`); `finalizeWindow` компенсирует `scrollTop` под `isAdjustingScroll`. Уход с `generator`: отмена `settleTimer`/`isTouching`, блок `feedIsInactive()`; возврат `handleFeedTabShown`: `scrollTop` под `isAdjustingScroll`.
5. **Ввод/вкладки**: scroll/wheel/клавиатура/touch, свайпы `generator ↔ community ↔ messages` (чат ≤768px), Escape; `switchTab` — классы/`hidden`, `closeFilters`, `onFeed`/`onCommunity`/`onMessages`, hash только на generator.
6. **«Назад»**: веб-слои `caption`/`messagesChat`/`memePreview`; `popstate` → `closeTopLayer`: `imageOverlay → memePreviewOverlay → captionOverlay → commentsSheet → dialog[open] → words → filters`; `backButton` — тот же порядок → messages (чат→список→generator) → community→generator; на generator двойное нажатие (тост → `App.exitApp()`/`minimizeApp()`).

## Локальное хранение

`safeStorage` — `localStorage` + memory-фолбэк (`available=false` при ошибке).

- `babylon.likes.v1` — canonical seed; `babylon.likeMeta.v1` — `seed → snapshot` для `onlyLiked` (+`captions`/`longText` custom); `babel_supa_session` — сессия; `babylon.deviceId.v1` — UUID v4 (fallback).
- `babylon.publishedMemes.v1` — `memeContentKey → {id, shortId}` (≤500); `babylon.statsPending.v1` — дельты `{gen,like,dl,share,cats}`; `babel_contacts` — `{uid, name}` (≤200).
- IndexedDB `babylonMemeDb` v1: store `kv`, ключ `dictionary` = `{lines, encoding}`.
- IndexedDB `babelE2eeDb` v1: store `keys`, ключ `identity:<uid>` = `{privateKey (CryptoKey, non-extractable), publicKeySpki, keyFp, algo}` (отдельно от `babylonMemeDb`; в `localStorage` ключи/plaintext не пишутся; `peerKeyCache` TTL 3 мин, `derivedKeyCache`, `decryptedCache` — только память).
