# Статус, ограничения и планы

## Актуальный статус

- Ветка `main`; E2EE-текстовый чат в «Сообщениях» (ECDH P-256 + AES-GCM-256, `core/e2ee.js`, IndexedDB `babelE2eeDb`, таблицы `user_keys`/`user_blocks`) добавлен поверх предыдущих фич (`bcfce60`).
- Аудит безопасности (SEC-01, SEC-02, SEC-04, SEC-05, SEC-06, SEC-07) исправлен: ошибка чтения IndexedDB не перезаписывает identity-ключ; лимиты размеров и LRU-кэши E2EE; нормализация UID и `resetE2eeSessionCaches()` при смене анонимной сессии; TOFU-отпечатки `babylon.peerKeyFp.v1` с предупреждением о смене ключа; `reply_to_id`/`fetchComments` фильтрация; лимит импорта словаря 500 000 строк; проверка хоста `.wikimedia.org`; `permissions: contents: read` и удаление `release.keystore` в CI.
- Версии: `package.json` `babel-memes@1.0.0`; `android/app/build.gradle` `0.2.0` (`versionCode` `-PversionCode`/2); `capacitor.config.json` `com.babelmemes.app`, `Babel Memes`, `webDir "www"`; minSdk 23, SDK 35.
- `www/` — нативные ES-модули; **SQL-миграции/схема/RLS/триггеры внешние (не в репо).** Для E2EE-чата нужны таблицы `user_keys`/`user_blocks` и колонки шифротекста в `direct_shares` (миграция выполняется отдельно).

## Ограничения

- Нет SQL в репо; нет лицензионного файла кода и подтверждённой лицензии словаря `www/10000-russian-words-cyrillic-only.txt`; словари собирает `scripts/build_dicts.py`.
- Тестовые PNG-иконки (`www/icons/`), нет иконки APK 1024×1024.

## Бэклог

- Редизайн UI, иконки/стикеры, иконка APK 1024×1024; полноценные профили (аватары/настройки, расширение БД/RPC/RLS).
- Настоящие репосты; расширение ЛС поверх E2EE-тредов/эмодзи/реакций/ответов/цитат/блокировок/превью.
- Перенос SQL-миграций/триггеров/RLS в репо; лицензии и автоматизация проверок.
