# Бэкенд и Wikimedia

## Supabase (`www/js/config.js`, `www/js/core/auth.js`, `www/js/core/backend.js`)

- `SUPABASE_URL = "https://aqmgziorynbxmlzitiqb.supabase.co"`
- `SUPABASE_ANON_KEY = "sb_publishable_OYzle2C8VzbxSmlxQ9FADg_aGxoEOUJ"` (publishable/anon-ключ, предназначен для клиента).
- `backendAdapter.isRemote()` = `Boolean(SUPABASE_URL && SUPABASE_ANON_KEY)`; с текущими константами remote-ветка активна всегда. В адаптере остался `API_BASE_URL = null` и offline/mock-ветки (`babylon.community.v1`) для случая отсутствия констант.
- База REST: `remoteTableUrl(table)` → `<root>/rest/v1/<table>` (из `SUPABASE_URL` срезается хвост `/rest/v1`), `remoteRpcUrl(name)` → `<root>/rest/v1/rpc/<name>`.

### Anonymous Auth

- Сессия: `{access_token, refresh_token, user_id, expires_at}` в `babel_supa_session`.
- `authSessionValid(session)`: `session.expires_at - AUTH_EXPIRY_MARGIN_SEC (60) > Date.now()/1000`.
- `authRequest(path, body)` — `POST root + path`, headers `apikey: SUPABASE_ANON_KEY`, `Content-Type: application/json`; ответ `{ok, status, payload}`.
- `requestAuthSession(force)`:
  1. Если валидная текущая сессия и `!force` — возвращает её.
  2. При наличии `refresh_token`: `POST /auth/v1/token?grant_type=refresh_token` с `{refresh_token}`. Успех (`access_token` + `user.id`) → `authPayloadToSession(payload, fallbackRefreshToken)` (`expires_at` из ответа или `now + expires_in || 3600`) → `applyAuthSession`.
  3. Ошибка refresh: при сетевой ошибке / status `0` / `429` / `>=500` — сессия сохраняется, бросается `"auth refresh temporarily unavailable"`; при `400/401/403` — `applyAuthSession(null)`, разрешается новый signup; прочие статусы — бросок `"auth refresh failed"`.
  4. Если refresh-токена нет, но сессия есть — бросок `"auth session cannot be refreshed"` (UID не сбрасывается).
  5. Signup: `POST /auth/v1/signup` с `{}` → `authPayloadToSession(created, "")` → `applyAuthSession`. Ошибка → `"auth signup failed"`.
- `ensureAuthSession(force)` дедуплицирует параллельные запросы через `state.authInFlight`.
- `getDeviceId()` (`core/identity.js`): если `state.authSession.user_id` есть — возвращает его; иначе локальный UUID v4 из `babylon.deviceId.v1` (генерируется при отсутствии/невалидности). UID везде нормализуется `normalizeUid()` (trim, lower) и валидируется как UUID (`SAFE_UID_RE`).
- `applyAuthSession` записывает/удаляет `babel_supa_session` и обновляет поле «Мой UID» в messages, если страница открыта.

### REST-обёртка `restFetch(url, options)`

- По умолчанию `cache: "no-store"`; мутирующими считаются `POST/PATCH/PUT/DELETE`.
- Сначала `await ensureAuthSession()` (ошибка глотается), затем `currentAccessToken()`; для мутирующего запроса без токена — ошибка `"Нет связи с сервером, попробуйте позже"`.
- `restHeaders(extra)`: `apikey = SUPABASE_ANON_KEY`; `Authorization: Bearer <access_token>` из валидной сессии/`loadAuthSession()`; если токена нет и anon-ключ начинается с `eyJ` — `Bearer <anon>`; иначе заголовок `Authorization` удаляется.
- При HTTP `401`: один повтор. Если retry-токен отсутствует или совпадает с использованным — `ensureAuthSession(true)`, затем повторный запрос с пересобранными заголовками. Если нового токена нет: для мутирующего — ошибка сети, для чтения — возвращается исходный 401-ответ.

### Батчевая синхронизация статистики

- Локальные дельты (`pendingStatsDelta`): `{gen, like, dl, share, cats}`; категории `["dict10k","all","noise","grammar","tatoeba","custom"]`; значения нормализуются до `[0, 1 000 000]`, хранятся в `babylon.statsPending.v1` (persist на каждый `bumpPendingStats`).
- `bumpPendingStats(field, categoryKey)` вызывается из `recordView` (`gen` + категория), `recordAction` (`like` без `unlike` → `like`; `download` → `dl`; `share` → `share`). Категория просмотра: `custom` при `textSource === "custom"`, иначе `dict10k`/`noise`/`grammar`/`tatoeba`/`all`.
- `startStatsSyncTimer()`: `window.setInterval(() => flushStats(), STATS_SYNC_INTERVAL_MS)`; `STATS_SYNC_INTERVAL_MS = 45000`.
- `main.js` дополнительно вызывает `flushStats({keepalive: true})` на `document.visibilitychange` (`hidden`) и `window.pagehide`.
- `syncStatsRequest(options)`: гард `isSyncingStats` (`busy`), `remoteEnabled` (`offline`); снапшот дельт; если нет дельт и нет `updateNickname` — `{ok:true, skipped:true}`. Тело: `p_gen`, `p_like`, `p_dl`, `p_share`, `p_cats`, опционально `p_nickname` (trim, slice 20) и `p_update_nick: true`. Дельты коммитятся (`commitPendingSnapshot`) только при `response.ok && payload.ok === true`. При `429` reason `rate_limited`, иначе `error`/`network`.
- `flushStats(options)` — только если есть pending-дельты.
- `saveStatsNickname(nickname)` → `syncStatsRequest({updateNickname:true, nickname})`; валидация `NICKNAME_RE = /^[A-Za-zА-Яа-яЁё0-9 _]{2,20}$/` (пустой ник допустим — сброс в «Аноним»). Успех сбрасывает `globalStatsCache` и кэш ника.
- `getGlobalStats(force)`: кэш в памяти `globalStatsCache {data, at}`, TTL `GLOBAL_STATS_CACHE_MS = 90000` (при `!force && data && now-at < TTL` → `{ok:true, data, cached:true, at}`); гард `isFetchingGlobalStats` (`busy`); `POST rpc/get_global_stats` с телом `"{}"`; ошибки `network`, `invalid_response`, `rate_limited` (429), `error`. `invalidateGlobalStats()` сбрасывает кэш.
- UI (`features/stats.js`): ручное обновление ограничено `GLOBAL_STATS_REFRESH_COOLDOWN_MS = 10000` (`state.globalRefreshCooldownUntil`, обратный отсчёт в кнопке), кэш клиента дублирует `state.globalStatsData/globalStatsAt`.

## Схема таблиц (по `clone*` и запросам `backend.js`)

SQL-миграций в репозитории нет: схема/RLS/триггеры живут на стороне Supabase (см. ниже архитектурный контракт).

| Таблица | Поля (клиентский контракт) | Операции клиента |
|---|---|---|
| `memes` | `id` (строка `A-Za-z0-9` 1–16; при публикации 6 символов из `makeShortId()`), `device_id`, `seed` (строка-число), `bg_mode` (`standard/online/collage`), `text_mode` (`babylon/letters/dict/grammar/tatoeba`; `custom` не входит в `TEXT_MODES`), `top_text`, `bottom_text`, `caption` (строка, при публикации trim+slice 140; читается `typeof row.caption === "string" ? row.caption : ""`), `likes` (int), `views` (int), `comments_count` (int), `created_at` (ISO). `cloneMeme` нормализует режимы/пустые строки/счётчики. | `GET /memes?select=*&order=created_at.desc|created_at.asc|likes.desc,created_at.desc&limit=1..100&offset=&created_at=gte.<ISO>`; pre-check дубля `GET ?select=*&seed=eq.&bg_mode=eq.&text_mode=eq.&top_text=eq.&bottom_text=eq.&limit=1`; `POST` массивом `[row]` (`Prefer: return=representation`); `PATCH ?id=eq.<id>` телом из подмножества `{likes, views, comments_count}` (`Prefer: return=representation`); поиск `GET ?select=*&id=eq.<id>&limit=1`. |
| `comments` | `id`, `meme_id`, `device_id`, `text` (POST slice 500), `parent_id` (nullable; передаётся при ответе), `likes_count` (int, клиент: `Number(...) || 0`), `created_at` (ISO). `cloneComment` добавляет локальный `likedByMe` (по `comment_likes`). | `GET /comments?select=*&meme_id=eq.<id>&order=created_at.desc&limit=150`; `POST /comments` массивом `[row]` (`Prefer: return=representation`). |
| `comment_likes` | `comment_id`, `device_id` (минимум эти поля читаются). Связь лайка пользователя с комментарием; изменение только через RPC. | `GET /comment_likes?select=comment_id&device_id=eq.<myUid>&comment_id=in.(<id1>,<id2>,...)`; результат → `likedByMe = true` для совпавших `comment_id`. |
| `direct_shares` | `id`, `from_uid`, `to_uid`, `seed`, `bg_mode`, `text_mode`, `text_pos` (`both/top/bottom`), `top_text`, `bottom_text`, `meme_id` (опционально), `msg_type` (`meme`|`emoji`), `emoji` (slice 24, обязателен для `emoji`), `reaction_emoji` (slice 24), `reply_to_id` (nullable), `is_read` (bool), `created_at` (ISO, `new Date()` на клиенте для локального клона). `cloneDirectShare` нормализует поля. | `POST /direct_shares` массивом `[row]` (`Prefer: return=representation`); `GET` inbox `to_uid=eq.&order=created_at.desc&limit<=200`, sent `from_uid=eq.`, conversation через `or=(and(from_uid.eq.A,to_uid.eq.B),and(from_uid.eq.B,to_uid.eq.A))&order=created_at.asc&limit<=100`, unread `select=id&to_uid=eq.&is_read=eq.false&limit=1000` (клиент берёт `payload.length`); `PATCH ?id=eq.` `{is_read:true}` или `{reaction_emoji}`, `PATCH ?to_uid=eq.&from_uid=eq.&is_read=eq.false` `{is_read:true}` (`Prefer: return=minimal`). Все UID проверяются `isSafeUid`. |
| `user_stats` | Прямых REST-запросов `clone*` нет: запись и чтение только через RPC `sync_my_stats` / `get_global_stats`. Клиентские ключи статистики — `gen`, `like`, `dl`, `share`, `cats` (и `nickname`; идентификация по auth UID). | Только `POST rpc/sync_my_stats`, `POST rpc/get_global_stats`. |

### RPC-функции

| RPC | Запрос | Параметры | Ответ / использование |
|---|---|---|---|
| `sync_my_stats` | `POST /rest/v1/rpc/sync_my_stats` | `p_gen`, `p_like`, `p_dl`, `p_share` (int), `p_cats` (JSON-объект категорий), опционально `p_nickname` (строка ≤20), `p_update_nick` (bool). | Дельты коммитятся только при `{ok: true}`; иначе `{ok:false, reason}`/HTTP 429 → `rate_limited`. |
| `get_global_stats` | `POST /rest/v1/rpc/get_global_stats`, тело `"{}"` | Нет. | JSON-объект: `totals {total_users, total_generated, total_liked, total_downloaded}`, `categories {<key>: count}`, `top_users` (массив; UI берёт первые 15, поля `nickname`, `tag`, `generated_count`, `liked_count`, `downloaded_count`, `is_me`), `me {nickname}`. |
| `update_meme_caption` | `POST /rest/v1/rpc/update_meme_caption` (`Prefer: return=representation`) | `p_meme_id` (ID `^[A-Za-z0-9]{1,16}$`), `p_caption` (trim + slice 140). | Строка или `payload[0]` — обновлённая запись мема; клиент клонирует `cloneMeme` (используется `updated.caption`). |
| `toggle_comment_like` | `POST /rest/v1/rpc/toggle_comment_like` (`Prefer: return=representation`) | `p_comment_id`. | Строка/`payload[0]` с `{liked: bool, likes_count: int}` (клиент: `liked`, `statsCount(likes_count)`). |

## Ограничения и триггеры БД (архитектурный контракт)

SQL объектов в репозитории нет; менять их/обходить клиентскими обходами нельзя.

- **RLS по `auth.uid()`**: пользовательские операции привязаны к анонимной auth-сессии; `device_id`/`from_uid`/`to_uid` в клиенте берутся из `authSession.user_id` (`getDeviceId()`), поэтому сброс auth-сессии/UUID ломает права и владение.
- **`guard_memes_insert`**: не более 10 мемов/мин на пользователя; при `INSERT` счётчики (`likes`, `views`, `comments_count`) сбрасываются/не принимаются произвольными значениями (клиент после публикации отдельно делает `PATCH likes:1` при переносе лайка).
- **`protect_memes_update`**: запрещает прямой `PATCH` полей `caption` и метаданных мема (`seed`, `bg_mode`, `text_mode`, `top_text`, `bottom_text`, `device_id`, `id`, `created_at` — редактирование подписи только через `update_meme_caption`); для счётчиков (`likes`, `views`, `comments_count`) допускается только дельта `±1` за `PATCH` (поэтому клиент передаёт новое значение, отличающееся на 1). 
- **`guard_comments_insert`**: не более 15 комментариев/мин; если задан `parent_id`, родительский комментарий обязан принадлежать тому же `meme_id`.
- **`block_bulk_insert`**: блокирует массовую вставку; клиент отправляет PostgREST-массив из одной строки (`[row]`).
- Известные следствия для клиента: `updateMeme` умеет слать только `{likes, views, comments_count}`; `caption` не проходит через `PATCH`; при публикации дубль ищется до `POST`; `comments_count` и `likes` инкрементируются осторожно (`PATCH` с итоговым значением ±1) и не синхронизируются, если сервер вернул ошибку (UI показывает тост/откатывает).

## Сиды

- `canonicalSeed(value)`: только `^\d+$`; `BigInt(raw).toString()` — каноническая десятичная строка без ведущих нулей; иначе `null`. Длинные seed хранятся как строка/BigInt (ввод в `seedDialog` ограничен `maxlength="8000"`, реальные значения — до ~2000 цифр); приведение к `Number` запрещено (потеря точности).
- `makeRandomSeed()`: `Uint32Array(2)` из `crypto.getRandomValues` → `(BigInt(buffer[0]) << 32n) | BigInt(buffer[1])` → строка; фолбэк `BigInt(Date.now()) * 1000003n + BigInt(floor(random*1e9))`.
- `randomFeedSeed(avoid)`: до 12 попыток; через `crypto.getRandomValues`: `meta = Uint8Array(2)`, `length = 18 + (meta[0] % 7)` → 18–24 цифры; первая цифра `1 + digits[0]%9` (1–9), остальные `digits[i] % 10`; результат не равен `avoid`. Фолбэк — `Date.now()*1e12 + random` с длиной 18–24; финальный fallback с суффиксом `7` при совпадении.
- `babylonText(seedValue)`: `BigInt(seed) + 1n`, 24 итерации деления на `BASE = 34n` (`ALPHABET` = 33 русские буквы + пробел), индексы `(value-1) % BASE`, реверс, trim, пусто → `"А"`.
- Формат seed: `#seed=<digits>`/`BABEL1|seed|bg|text`/URL `seed=&bg=&text=`/`#m=<id>` декодируются в `backendAdapter.decodeShareSeed(input)`; `encodeShareSeed({seed,bg,text})` → `"BABEL1|" + seed + "|" + bg + "|" + text`.

## Онлайн-фоны (`www/js/engine/background.js`)

- `drawBackground(ctx, seed, bgOverride)`: для `collage` и `online` сначала рисуется `drawCollage` (заглушка/базовый слой); для `standard` — `putImageData(renderStandardImage(...))`.
- `photoSourceFor(seed)`: `xmur3("photo-source|" + seed)() % 5 < 4 ? "wikimedia" : "picsum"` — **80% Wikimedia / 20% Picsum**.
- `picsumPhotoUrl(seed)`: `https://picsum.photos/seed/<shortHashFor(seed)>/600/600`, где `shortHashFor` — 12 hex-символов из `xmur3("photo|" + seed)`.
- `startOnlinePhoto(...)`:
  - общий дедлайн **4000 мс** (`deadline = now() + 4000`, таймер-предохранитель `canvas.__onlineTimer`); при истечении/ошибке/несоответствии `seq`/`key` фото не рисуется, остаётся коллаж;
  - `tryWikimedia`: `wikimediaPhotoUrl(seed, min(remaining, 2200), {legacyWikimedia, skipSeenDedup})`; затем `loadOnlineImage(url, remaining())`; при неудаче — запасной источник; порядок: для `wikimedia` сначала Wikimedia→Picsum, для `picsum` сначала Picsum→Wikimedia;
  - `loadOnlineImage(url, timeoutMs)`: `Image` с `crossOrigin="anonymous"`, `decoding="async"`, таймаут/ошибка → `null`;
  - успех: `drawPhotoCover` (cover-кроп по `max(W/iw, H/ih)` с чёрной подложкой) → подписи `drawCaption(layoutCaption(...))` → `canvas.dataset.photoUrl = url`.
- `fetchWikimediaCandidates(prefix, timeoutMs, limit)`:
  - `https://commons.wikimedia.org/w/api.php?action=query&generator=allimages&gaifrom=<prefix>&gailimit=<limit>&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=600&format=json&origin=*`;
  - `fetch(url, {mode:"cors", cache:"no-store", signal})`, `AbortController` по таймауту; в цикле `wikimediaPhotoUrl` на каждую попытку префикса таймаут `min(left, 2000)` мс, общий для вызова — `min(remaining, 2200)` в `startOnlinePhoto`;
  - фильтр: `mime` только `image/jpeg` или `image/png`; `width >= 300`; `thumburl || url`; URL только `https://`; из URL срезается `?`-часть.
- Алгоритм префиксов нового формата (`prefixes` из `photoPrefixFor(seed, salt, legacy=false)` для солей `0x57494b31`, `0x57494b32`, `0x57494b33`):
  - первый символ `[A-Z]` (`PHOTO_PREFIX_UPPER`), хвост длиной 1–2 из `[a-z0-9]` (`PHOTO_PREFIX_LOWER`) → шаблон `[A-Z][a-z0-9]{1,2}`;
  - `limit = 30` (`gailimit=30`, по умолчанию в `fetchWikimediaCandidates` тоже 30).
- Legacy-формат (`legacyWikimedia: true`): префиксы `photoPrefixFor(seed, 0x57494b31, true)` (алфавит `0-9A-Za-z`, длина 3–4) + fallback `"Aaa"`; `limit = 12`. Выбор кандидата: `createRandInt(seed, 0x50484f54 + attempt)` → стартовый индекс, затем циклический проход по кандидатам с пропуском уже увиденных URL (если `!skipSeenDedup`).
- Дедуп и кэши:
  - `photoSeenUrls`/`photoSeenOrder` — FIFO на `PHOTO_SEEN_LIMIT = 1500` URL; `photoBySeed` — кэш `cacheKey → url` на `PHOTO_SEED_LIMIT = 500`;
  - `photoCacheKey(seed, options)` = `(legacy ? "legacy:" : "new:") + (skipSeenDedup ? "fixed:" : "dedup:") + seed` — legacy- и fixed-варианты не смешиваются с обычным кэшем;
  - `skipSeenDedup: true`: URL не добавляется в `photoSeenUrls` (`rememberPhotoUrl(..., trackSeen=false)`) и не отбрасывается как «уже виденный», но кладётся в `photoBySeed`;
  - `skipSeenDedup` используется для карточек «Находок» и превью мема из сообщений (`features/community.js`, `features/messages.js` — ключ рендера содержит `|skip:1`), чтобы один и тот же мем в ленте и превью показывал то же фото;
  - `legacyWikimedia` включается, когда `created_at` мема в «Находках»/превью раньше `LEGACY_WIKIMEDIA_BEFORE_MS = 1797435405000` (2026-12-16 15:36:45 UTC, соответствует коммиту `35e0325` — граница смены алгоритма префиксов Wikimedia). Старые «Находки» до этой границы рендерятся с legacy-префиксами, новые — с новым `[A-Z][a-z0-9]{1,2}` и `gailimit=30`.
