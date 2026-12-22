# Бэкенд и Wikimedia

## Supabase и Anonymous Auth

- `config.js`: `SUPABASE_URL = "https://aqmgziorynbxmlzitiqb.supabase.co"`, `SUPABASE_ANON_KEY = "sb_publishable_OYzle2C8VzbxSmlxQ9FADg_aGxoEOUJ"` (публичный publishable-ключ клиента).
- REST `/rest/v1/<table>` и `/rest/v1/rpc/<name>`; `apikey` + `Authorization: Bearer <access_token>` (мутациям нужен токен); 401 → один retry после `ensureAuthSession(true)`.
- Anonymous Auth: `babel_supa_session` `{access_token, refresh_token, user_id, expires_at}`; refresh `/auth/v1/token?grant_type=refresh_token`, signup `/auth/v1/signup {}`; сеть/429/5xx сессию сохраняют, 400/401/403 сбрасывают; дедуп `state.authInFlight`.
- `getDeviceId() === authSession.user_id` при сессии, иначе UUID v4 из `babylon.deviceId.v1`; UID нормализуется и валидируется как UUID. Сброс auth/UUID ломает RLS/владение.

## Контракт БД

SQL-миграций, схемы, RLS и триггеров в репозитории нет.

| Таблица | Поля | Операции |
|---|---|---|
| `memes` | `id`, `device_id`, `seed`, `bg_mode`, `text_mode`, `top_text`, `bottom_text`, `caption`, `likes`, `views`, `comments_count`, `created_at` | `GET` список/период, pre-check дубля, `POST [row]` (`return=representation`), `PATCH ?id=` только `{likes,views,comments_count}`, `GET ?id=` |
| `comments` | `id`, `meme_id`, `device_id`, `text` (≤500), `parent_id`, `likes_count`, `created_at` | `GET` по `meme_id`, `POST [row]` |
| `comment_likes` | `comment_id`, `device_id` | `GET` своих для `likedByMe`; только RPC |
| `direct_shares` | `id`, `from_uid`, `to_uid`, `seed`, `bg_mode`, `text_mode`, `text_pos`, `top_text`, `bottom_text`, `meme_id`, `msg_type` (`meme`\|`emoji`\|`text`), `emoji` (≤24), `reaction_emoji` (≤24), `reply_to_id`, `is_read`, `ciphertext`, `iv`, `crypto_v`, `sender_key_fp`, `recipient_key_fp`, `created_at` | `POST [row]`; для `text` только `ciphertext`/`iv`/`crypto_v=1`/hex-`*_key_fp`, пустые `seed`/`top_text`/`bottom_text`/`emoji`; ошибки `42501`/`blocked` → `error.reason="blocked"`, `429`/`rate limit` → `"rate_limited"`; `GET` inbox/sent/conversation (последние `limit`, `desc`→`reverse()`)/unread; `PATCH` `is_read`/`reaction_emoji`; UID через `isSafeUid` |
| `user_keys` | `uid`, `public_key_spki`, `key_fp` (`^[0-9a-f]{16}$`), `algo` (`ECDH-P256`), `updated_at` | `POST ?on_conflict=uid` (`Prefer: resolution=merge-duplicates,return=representation`); `GET ?uid=eq.&limit=1` |
| `user_blocks` | `blocker_uid`, `blocked_uid` | `GET` своих `blocked_uid` (≤500); `POST [{blocker_uid,blocked_uid}]`; `DELETE ?blocker_uid=eq.&blocked_uid=eq.` |
| `user_stats` | `gen`, `like`, `dl`, `share`, `cats`, `nickname` (auth UID) | Только RPC `sync_my_stats`/`get_global_stats` |

### E2EE ЛС (`core/e2ee.js`)

- Ключи: `ECDH P-256` (private `extractable:false`, `usages:["deriveKey"]`), публичный — `spki` base64; `key_fp` = первые 8 байт `SHA-256(spki)` lowercase hex (16 символов); Identity-ключ в `babelE2eeDb/keys` `identity:<uid>`, публикация через `upsertUserKey` один раз за сессию.
- Сообщение: `payload = JSON.stringify({v:1, text})`, случайный `iv` 12 байт на сообщение, `AES-GCM-256` (derived ECDH, non-extractable), AAD `BABEL-DM-V1|<fromUid>|<toUid>|<sender_key_fp>|<recipient_key_fp>`.
- Расшифровка: проверка `msg_type="text"`, `crypto_v=1`, hex-отпечатков, лимитов (`public_key_spki` ≤512, `ciphertext` ≤6000, `iv` ≤64, после base64 `iv.length === 12`); `key_mismatch` / `peer_key_mismatch` / `peer_fetch_failed` (временная сетевая ошибка не кэшируется) / `invalid_format` / `decrypt_failed`; без логирования ключей и текста, без фолбэка на открытый текст. Кэши LRU (`decryptedCache` ≤500, `peerKeyCache` ≤200) сбрасываются `resetE2eeSessionCaches()`, TOFU-отпечатки собеседников — `babylon.peerKeyFp.v1` (≤300).
- Блокировка: `messagesBlockedUids` из `fetchBlockedUsers()`, `blockUser`/`unblockUser`, RLS/триггер должен возвращать `42501`/`blocked` при отправке заблокированному.

| RPC | Параметры | Ответ |
|---|---|---|
| `sync_my_stats` | `p_gen`, `p_like`, `p_dl`, `p_share`, `p_cats`; опц. `p_nickname` (≤20), `p_update_nick` | `{ok:true}` коммитит дельты; 429 → `rate_limited`; ник `NICKNAME_RE = /^[A-Za-zА-Яа-яЁё0-9 _]{2,20}$/`; дельты в `babylon.statsPending.v1`, flush 45 с + `visibilitychange`/`pagehide` (`keepalive`) |
| `get_global_stats` | `"{}"` | `totals`, `categories`, `top_users` (UI: 15; `nickname`, `tag`, `generated_count`, `liked_count`, `downloaded_count`, `is_me`), `me.nickname` |
| `update_meme_caption` | `p_meme_id` (`^[A-Za-z0-9]{1,16}$`), `p_caption` (trim+slice 140) | Обновлённый мем (`return=representation`) |
| `toggle_comment_like` | `p_comment_id` | `{liked, likes_count}` (`return=representation`) |

## Триггеры, RLS и следствия

- **RLS по `auth.uid()`**: `device_id`/`from_uid`/`to_uid` = `getDeviceId()`.
- **`guard_memes_insert`** (≤10/мин, счётчики при `INSERT` не принимаются) и **`protect_memes_update`** (запрет `PATCH` `caption`, `seed`, `bg_mode`, `text_mode`, `top_text`, `bottom_text`, `device_id`, `id`, `created_at`; счётчики только `±1`): `caption` только через RPC `update_meme_caption`, перенос лайка — `PATCH likes:1`.
- **`guard_comments_insert`** (≤15/мин, `parent_id` из того же `meme_id`) и **`block_bulk_insert`** (`[row]`).
- **`protect_direct_shares_update`**: `PATCH` `direct_shares` разрешён только для `is_read`/`reaction_emoji` получателю, с проверкой `to_uid = auth.uid()` (нельзя менять `to_uid`/`from_uid`/шифротекст); `postDirectShare` валидирует `reply_to_id` (`^[A-Za-z0-9-]{1,64}$`) и трактует `code === "42501"`, `status === 403` или `blocked` как `error.reason = "blocked"`.
- Следствия: `updateMeme` — только `{likes,views,comments_count}` (±1); дубль ищется до `POST`; при ошибке счётчик/UI откатываются.

## Онлайн-фоны

- `standard` — `renderStandardImage`; `collage`/`online` — `drawCollage`; `online` заменяет коллаж фото, дедлайн **4 с** (таймаут/ошибка/смена `seq` → коллаж).
- `xmur3("photo-source|"+seed) % 5 < 4` → Wikimedia (Commons `allimages`), иначе Picsum (**80%/20%**).
- `LEGACY_WIKIMEDIA_BEFORE_MS = 1797435405000` (`35e0325`): в «Находках»/превью `created_at` раньше — legacy-алгоритм, позже — новый. `skipSeenDedup: true` («Находки»/превью, ключ `|skip:1`): не учитывается в seen-list, кэшируется отдельно (`photoCacheKey`: legacy/new, fixed/dedup) — то же фото в ленте и превью.
