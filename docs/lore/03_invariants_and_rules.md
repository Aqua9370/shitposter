# Инварианты: «Запрещено ломать»

## PRNG и seed
- [ ] `xmur3` + `mulberry32` и соли неизменны; `hashSeed(seed, salt) = xmur3(String(salt >>> 0) + "|" + String(seed))()`.
- [ ] `randInt(a,b)` включает верхнюю границу; порядок вызовов PRNG строгий.
- [ ] Seed — только цифры, канон `BigInt(raw).toString()`; только строка/`BigInt`; **никогда** `Number`/`parseInt`/`+seed`.

## Фон `standard` (`renderStandardImage`)
- [ ] Соль `0x53544e44`, цикл `600×600`, Modulo Overflow; ровно 3 вызова `randInt` на пиксель внутри двойного цикла в порядке `r → g → b`; не выносить/кэшировать/переставлять, не менять модули/диапазоны.

## 5-карточное окно
- [ ] Активная в позиции 2, ±2 соседа; компенсация `scrollTop` под `isAdjustingScroll`.
- [ ] Уход с `generator`: отмена `settleTimer`, сброс `isTouching`, игнор scroll/IO/`finalizeWindow` через `feedIsInactive()` — защита от отката на −2 поста.
- [ ] Возврат: `scrollTop = activeIndex * feedHeight` под `isAdjustingScroll` (снять флаг в RAF), затем фокус.

## Текст и снимки лайков
- [ ] `custom` = `textSource === "custom"` при `mode === "dict"` (отдельного режима нет).
- [ ] `wordsTop/Bottom` (`babel_words_top/bottom`): `0` (авто) или `1..4`; `letters`/`tatoeba`/`puns` игнорируют; `grammarWithNames` (`babel_grammar_names`) — только `grammar`, смена сбрасывает кэши/историю и перерисовывает.
- [ ] `puns` («Каламбуры»): `www/puns_dict.json` (5 секций `paronyms`/`prefix_split`/`false_roots`/`homonyms`/`curated`, генератор `scripts/build_puns.py`, исходные словари не изменяются); `textSource === "puns"` → `mode === "puns"`, режим в `LONG_TEXT_MODES`; `punsPhrasePair(seed)` детерминирован (`createRandInt`, без `Math.random()`), кэш `state.punsPhraseCache`, антиповтор через `state.punsRecent`, фолбэк `dictionaryLine`; шаблоны используют `state.grammarIndex`; текст ≤ `MAX_CAPTION_CHARS`, без точки на конце.
- [ ] Снимок лайка в `likeMeta`: `bgMode`, `mode`, `textSource`, `textLines`, `wordsTop/Bottom`, `grammarWithNames` (+ `captions`/`longText` для custom); для `puns` сохраняются `mode: "puns"` и `textSource: "puns"`; снятие удаляет; `onlyLiked` рендерит по снимку (`likedRenderKey`), `likedOrder` — BigInt.
- [ ] Статистика: `puns` в `STATS_CATEGORY_KEYS`/`STATS_CATEGORY_LABELS`; `statsCategoryKey()` и `statsCategoryFromTextMode()` возвращают `puns`; просмотры/лайки в «Каламбурах» учитываются в «Моя».

## Публикация и лайки
- [ ] `memeContentKey` (canonical seed + bg + text + top_text + bottom_text через `\u0001`) — единая формула кэша, ленты и pre-check; не менять.
- [ ] Антидубль: `publishedMemesMap` + серверный pre-check до `POST`; дубль не открывает подпись/не создаёт строку.
- [ ] Перенос лайка: `PATCH +1` (дубль — `existing.likes+1`), ровно `±1`, ошибка не ломает публикацию; дабл-тап никогда не снимает лайк (только анимация).
- [ ] В `publish` автофокус запрещён (только `edit`); caption ≤140 только через `update_meme_caption`, прямой `PATCH caption` запрещён.

## Безопасность и сборка
- [ ] Пользовательские строки — строго `textContent`/`createElement`/`setAttribute`; `innerHTML`/`insertAdjacentHTML`/`document.write`/`eval` запрещены (XSS).
- [ ] Не трогать Auth/UUID (`core/auth.js`, `core/identity.js`, `getDeviceId`, `SAFE_UID_RE`), RLS/триггеры (`guard_memes_insert`, `protect_memes_update`, `guard_comments_insert`, `block_bulk_insert`) и RPC-контракты; не обходить PATCH/массовыми вставками/подменой счётчиков.
- [ ] Не трогать `release.keystore` и `upload-artifact` в `.github/workflows/build-apk.yml`; секреты не коммитить.

## Среда и проверка
- [ ] Windows: `npm.cmd`/`npx.cmd`; после правок `www/` — `npx.cmd cap sync android`.
- [ ] Тест только через локальный HTTP-сервер (не `file://`) на `390×844` и `1440×900`: консоль, скролл, hash/`#m=`, рендер, настройки.
- [ ] Без бандлера/CDN/новых зависимостей в `www/`; импорты относительные с `.js`; без циклов — фичи ↔ `main.js` через `uiActions`.
