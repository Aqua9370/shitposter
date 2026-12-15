# Вавилон / Babel Memes

Детерминированный генератор мемов 600×600 на HTML5 Canvas: текст и фон строятся из seed, режим онлайн-фото дополнительно зависит от внешнего источника изображений. Есть общая лента «Находки», личные сообщения, лайки, комментарии, скачивание и шаринг. Веб-версия работает как статические файлы, Android-приложение собрано с помощью Capacitor.

## Стек и архитектура

- `www/` — HTML, CSS и JavaScript. Нативные ES-модули без сборщика и CDN. Canvas 600×600, детерминированный PRNG (`xmur3` + `mulberry32`), seed, режим фона и режим текста хранятся в URL hash.
- `android/` — Android-проект Capacitor 7 (`com.babelmemes.app`), плагины `@capacitor/app`, `filesystem`, `share`, `status-bar`.
- Supabase — Anonymous Auth (`/auth/v1/signup`), Postgres-таблицы `memes`, `direct_shares`, `comments` через REST и RPC `sync_my_stats`, `get_global_stats`. Схема Postgres и RLS-политики находятся вне репозитория: SQL-миграций в нём нет.
- GitHub Actions — `.github/workflows/build-apk.yml`: сборка и загрузка APK-артефакта. При наличии keystore собирается signed Release APK, иначе — debug APK.

Ключ Supabase в `www/js/config.js` — publishable/anon-ключ, предназначенный для клиента. Release-keystore и `keystore_base64.txt` исключены через `.gitignore`.

## Режимы

Фон:

- `standard` — «Стандартный (Modulo Overflow)»: детерминированный паттерн из seed.
- `online` — «Онлайн-фото»: изображение 600×600 из Wikimedia Commons, резерв — Picsum. До загрузки фото и при ошибке остаётся коллаж.
- `collage` — «Щитпост-коллаж»: градиент, геометрические фигуры и эмодзи.

Текст:

- `babylon` — «Все подряд»: биективный перебор букв по seed.
- `letters` — «Шум букв»: случайные буквы.
- `dict` — «Словарь 10к»: слова из встроенного словаря или своего файла.
- `grammar` — падежные фразы из `www/grammar_dict.json`.
- `tatoeba` — предложения из `www/tatoeba_phrases.txt`.
- `custom` — источник «Свой файл»: пользовательский текстовый словарь.

Для словарных режимов и согласованных фраз можно задать 1–4 слова в верхней и нижней строках или оставить «Авто». Для режима `grammar` есть переключатель «С именами».

## Структура репозитория

```
www/                 статическое веб-приложение
  js/core/           auth, backend, hash, identity, storage
  js/engine/         prng, text, background, dictionary
  js/features/       feed, community, messages, comments, stats, nativeShare, contacts
  js/ui/             render, tabs, historyNav, actions
  css/               стили
  icons/             PNG-иконки
  10000-russian-words-cyrillic-only.txt
  grammar_dict.json
  tatoeba_phrases.txt
scripts/
  build_dicts.py     генерация словарей и фраз
android/             Android-проект Capacitor 7
.github/workflows/
  build-apk.yml      сборка APK в GitHub Actions
capacitor.config.json
package.json
```

## Запуск веб-версии

Запустить любой локальный HTTP-сервер из каталога `www/`, например:

```
python -m http.server 8080 --directory www
```

Открыть `http://localhost:8080/`. Открывать через `file://` нельзя: ES-модули и загрузка данных работают только по HTTP.

## Обновление словарей

Скрипт использует `pymorphy3` и читает исходный TSV Tatoeba на месте; сам TSV в репозиторий не входит.

```
python -m pip install pymorphy3
python scripts/build_dicts.py "C:\path\to\rus_sentences.tsv"
```

Путь можно передать аргументом или через переменную окружения `TATOEBA_TSV`. Если путь не указан, скрипт ищет `%USERPROFILE%\Downloads\Telegram Desktop\rus_sentences.tsv`.

Скрипт перезаписывает:

- `www/tatoeba_phrases.txt` — 100 000 предложений;
- `www/grammar_dict.json` — существительные, прилагательные, наречия, глаголы и имена, построенные из `www/10000-russian-words-cyrillic-only.txt`.

## Android

```
npm ci
npx.cmd cap sync android
```

`cap sync` копирует `www/` в `android/app/src/main/assets/public` (каталог исключён из git). Сборка APK выполняется в GitHub Actions при push в `main` или вручную через `workflow_dispatch`.

Для signed Release APK в GitHub Secrets должны быть заданы:

- `RELEASE_KEYSTORE_BASE64`
- `RELEASE_KEYSTORE_PASSWORD`
- `RELEASE_KEY_ALIAS`
- `RELEASE_KEY_PASSWORD`

Готовый файл публикуется как артефакт `babel-memes-release-apk`. Если `RELEASE_KEYSTORE_BASE64` не задан, workflow собирает debug APK и публикует артефакт `babel-memes-debug-apk`.

## Данные и атрибуция

- `www/tatoeba_phrases.txt` — производный набор из 100 000 русских предложений Tatoeba. В интерфейсе указана атрибуция: «Предложения: Tatoeba (CC-BY 2.0 FR)». Скрипт заменяет имена и города шаблонных персонажей Tatoeba на случайные и убирает конечные точки; исходный TSV в репозитории не хранится.
- `www/grammar_dict.json` — генерируется `scripts/build_dicts.py` с помощью `pymorphy3` из `www/10000-russian-words-cyrillic-only.txt`. Списки имён и городов заданы непосредственно в скрипте; отдельный источник и лицензия для них в репозитории не зафиксированы.
- `www/10000-russian-words-cyrillic-only.txt` — список из 10 000 русских слов в кириллице, добавлен в `www/` коммитом `0113e8a`. Точный источник и лицензия этого файла в репозитории и истории git не зафиксированы.

Отдельный файл лицензии для кода проекта в репозитории отсутствует.
