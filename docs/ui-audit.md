# Read-only UI-аудит Babel Memes (`www/`)

Аудит выполнен только на чтение: исходные файлы не изменялись, команды записи не запускались. Не читались `www/*.txt`, `www/grammar_dict.json`, `node_modules/` и `android/`. Дополнительно для контекста проверены `www/js/config.js`, `www/js/state.js`, `www/js/core/hash.js`, `www/js/core/identity.js`, `www/js/engine/background.js` и `docs/lore/01_architecture.md`, `docs/lore/03_invariants_and_rules.md`.

---

## 1. Карта экранов, вкладок и навигации

### 1.1 Верхний уровень

```mermaid
flowchart LR
  APP["#app"] --> GEN["generator / #feed"]
  APP --> COM["community / #communityFeed"]
  APP --> MSG["messages / #messagesPage"]
  GEN --> GEN_LAYERS["Диалоги, caption, comments, imageOverlay, memePreview"]
  COM --> COM_LAYERS["comments, caption edit, share"]
  MSG --> MSG_LIST["Список контактов"]
  MSG --> MSG_CHAT["Чат с activeMessagesPeer"]
  MSG_CHAT --> PREVIEW["memePreviewOverlay"]
```

| Вкладка | Основной контейнер | Что показывается | Что скрывается | URL / hash |
|---|---|---|---|---|
| `generator` | `#feed` | Лента мемов, `.action-rail`, `#canvasTools` | `#communityFeed`, `#communityFilters`, `#messagesPage` | `#seed=...&bg=...&text=...` через `history.replaceState` |
| `community` | `#communityFeed` | Лента находок, `#communityFilters`, `.card-rail` внутри карточек | `#feed`, `#messagesPage`; `.action-rail` и `.canvas-tools` скрываются классом `.is-community` | Обычно hash остаётся от генератора; при открытии/публикации мема — `#m=<id>` |
| `messages` | `#messagesPage` | Список контактов и чат | `#feed`, `#communityFeed`, `#communityFilters`; rails/tools скрываются `.is-messages` | Hash не меняется |

Переключение вкладок:

- **Клики** по `button[data-tab]` в `.tab-switch` → `switchTab(tab)` (`ui/tabs.js`).
- **Свайпы** по `#app` (`main.js:1004–1054`):
  - одно касание, старт не ближе 24 px к краю;
  - блокируются открытые слои (`imageOverlay`, `memePreviewOverlay`, `captionOverlay`, `commentsSheet`, любой `dialog[open]`);
  - игнорируются `input/textarea/select/button/a/[contenteditable]`, `.toolbar`, `.tab-switch`, `.action-rail`, `.canvas-tools`, `.segmented`, горизонтальные скроллеры;
  - порог: `|dx| > 64` и `|dx| > |dy| * 1.7`;
  - порядок `generator → community → messages`; правый свайп назад ограничен началом списка;
  - в мобильном чате (`messages`, `activeMessagesPeer`, ширина `<= 768`, `dx > 0`) правый свайп сначала закрывает чат к списку контактов.
- **Клавиатура** (`main.js:810–879`):
  - `ArrowDown`, `PageDown`, `Space` — следующий мем/находка;
  - `ArrowUp`, `PageUp` — предыдущий;
  - повтор (`event.repeat`) игнорируется;
  - в полях ввода и `contentEditable` навигация не перехватывается;
  - `Space` на кнопке/ссылке/лейбле не перехватывается;
  - на вкладке `messages` клавиатура ленты не работает; `Escape` закрывает ответ/чат.
- **Колесо мыши** (`main.js:762–804`):
  - `#feed`: порог `|deltaY| >= 15`, шаг на карточку, lock 350 мс;
  - `#communityFeed`: аналогичный шаг с `communityWheelLockUntil`;
  - дополнительно у лент включены CSS scroll-snap и нативный touch-скролл.
- **Hash / deep link** (`main.js:881–918`):
  - `#m=<id>` → `showCommunityMemeById(id, false)` (при старте — с `replaceState`);
  - иначе читаются `seed`, `bg`, `text`; при изменении перерисовываются карточки;
  - `updateHash()` пишет hash только когда `activeTab === "generator"`.

Особенности `switchTab`:

- нормализует значение: всё кроме `community`/`messages` считается `generator`;
- переключает классы `#app`: `is-community`, `is-messages`;
- меняет `hidden` у `#feed`, `#communityFeed`, `#messagesPage`, `#communityFilters`;
- обновляет `.active` и `aria-selected` у вкладок;
- вызывает `closeFilters()`;
- при уходе с генератора сбрасывает `settleTimer` и `isTouching`;
- вызывает обработчики: `onCommunity` → `loadCommunityMemes(true)`, `onMessages` → `openMessagesPage()`, `onFeed` → `handleFeedTabShown()`.

`handleFeedTabShown()` (`main.js:236–250`) при возврате на генератор:

1. ставит `state.isAdjustingScroll = true`;
2. в `requestAnimationFrame` выставляет `feed.scrollTop = state.activeIndex * feedHeight()`;
3. в следующем кадре снимает `isAdjustingScroll`;
4. фокусирует `feed` с `preventScroll: true`.

---

### 1.2 Кнопка «Назад»: браузер и Android/Capacitor

#### Веб-история (`ui/historyNav.js`)

`pushHistoryLayer(type)` добавляет запись `history.pushState({ babelLayer }, "", location.href)` с тем же URL. `popHistoryLayer()` вызывает `history.back()` и подавляет ближайший `popstate` на 700 мс через `consumeSuppressedPop()`.

`pushHistoryLayer` используется **только для трёх слоёв и только не на native-платформе**:

1. `captionOverlay` (`captionOverlay.js:54–56`);
2. мобильный чат сообщений (`messages.js:1376–1378`);
3. `memePreviewOverlay` (`messages.js:1777–1779`).

При закрытии не «из истории» эти слои вызывают `popHistoryLayer()`, а при закрытии из `popstate` — передают `fromHistory: true`, чтобы не вызывать `history.back()` повторно.

Обработчик `popstate` (`main.js:958–963`):

```js
if (consumeSuppressedPop()) return;
handleLayerBack();
```

`handleLayerBack()` (`main.js:363–372`):

1. `closeTopLayer({ fromHistory: true })`;
2. если слой не найден и открыт мобильный чат — `showMessagesList({ fromHistory: true })`;
3. иначе ничего.

Важно: браузерный Back **не переключает вкладки** и не закрывает приложение. Диалоги, `commentsSheet`, `imageOverlay`, `wordsPanel`, `filters` не делают `pushState`, поэтому браузерный Back может уйти со страницы, хотя обработчик `popstate` умеет закрыть их, если событие всё же пришло.

#### Точный порядок `closeTopLayer()` (`main.js:332–361`)

Слои закрываются строго в таком порядке:

1. `imageOverlay`;
2. `memePreviewOverlay`;
3. `captionOverlay`;
4. `commentsSheet` (вместе с `commentsBackdrop`);
5. верхний открытый `<dialog>`:
   - сначала `dialogStack` в обратном порядке;
   - затем резервный проход по `dialogElements` в порядке `[seedDialog, shareDialog, statsDialog, dictDialog]` с конца;
6. открытая панель слов на десктопе (`#app.words-open`);
7. открытая панель настроек (`#app.filters-open`).

#### Android / Capacitor `backButton`

В `main.js:1056–1061` регистрируется:

```js
nativeApp.addListener("backButton", () => handleBackNavigation());
```

`handleBackNavigation()` (`main.js:374–417`):

1. `closeTopLayer()` — тот же порядок, но без `fromHistory`;
2. если открыта вкладка `messages`:
   - есть `activeMessagesPeer` → `showMessagesList()`;
   - иначе → `switchTab("feed")`;
3. если открыта вкладка `community` → `switchTab("feed")`;
4. если активна вкладка `generator`:
   - первый Back в течение 2 секунд: тост «Нажмите ещё раз, чтобы выйти» и `exitArmedUntil = now + 2000`;
   - повторный Back до истечения: `App.exitApp()`, при отсутствии — `App.minimizeApp()`.

То есть на Android иерархия «Назад»:

```text
imageOverlay
→ memePreviewOverlay
→ captionOverlay
→ commentsSheet
→ dialog[open]
→ wordsPanel
→ filtersPanel
→ messagesChat
→ messagesList
→ generator
→ двойной Back для выхода/сворачивания
```

Если `community` открыт поверх generator, Back возвращает в generator, а не «назад по истории браузера».

#### Клавиатура `Escape`

Порядок в `main.js:810–879` отличается от `closeTopLayer`:

1. `captionOverlay` → закрыть;
2. `memePreviewOverlay` → закрыть;
3. `commentsSheet` → закрыть;
4. открыт любой `<dialog>` → `return` (нативному `<dialog>` дают обработать Escape сам);
5. `filters-open` → закрыть;
6. вкладка `messages` → если есть `messagesReplyTo`, снять ответ; иначе `showMessagesList()`;
7. иначе — стрелки/PageUp/PageDown/Space для ленты.

`imageOverlay` и `wordsPanel` по Escape отдельно не закрываются.

---

### 1.3 Capacitor Android, safe-area и viewport

- `index.html:5`: `viewport-fit=cover`; `theme-color=#121212`.
- В `base.css:5–8` определены:
  - `--safe-top/right/bottom/left: env(safe-area-inset-*, 0px)`;
  - `--header-h: calc(56px + var(--safe-top))`;
  - `--canvas-size` зависит от `100vw/100vh`, а при поддержке — от `100dvh`.
- `setupStatusBar()` (`nativeShare.js:243–263`), только если `Capacitor.isNativePlatform()`:
  - `StatusBar.setOverlaysWebView({ overlay: false })`;
  - `StatusBar.setBackgroundColor({ color: "#121212" })`;
  - `StatusBar.setStyle({ style: "DARK" })`.
- На native-платформе `historyNav` не используется для caption/чата/превью: вместо этого работает `backButton`.
- `isNativePlatform()` проверяется в `nativeShare.js`, `captionOverlay.js`, `messages.js`; на web это no-op.
- Safe-area применяется в:
  - `.topbar` (padding сверху и по бокам);
  - `.seed-pill` (снизу/слева);
  - `.action-rail`, `.canvas-tools`, `.card-rail` на мобильном;
  - `.community-filters`;
  - `.messages-page`/sidebar/chat/composer;
  - `.comments-sheet`, `.image-overlay`, `.meme-preview-overlay`, `.caption-overlay`.
- В `base.css` и `modals.css` есть `@supports (height: 100dvh)` для `--canvas-size`, высоты `.feed`, `.inbox-body`, `.comments-sheet`, `.stats-body`, `.share-body`.
- Мобильная и десктопная логика различаются не только CSS:
  - `messages.js` использует `matchMedia("(max-width: 768px)")` для решения «это мобильный чат?» и для push history;
  - `handleMessagesTextKeydown` отправляет сообщение по Enter только при `min-width: 769px`;
  - свайп по `app` проверяет `window.innerWidth <= 768` для закрытия чата.

---

## 2. Полная инвентаризация статических элементов (`www/index.html`)

### 2.1 Шапка `#topbar`

| Элемент | Назначение | Текст / id / data | Состояния |
|---|---|---|---|
| `#app` | Корневой контейнер приложения | `div#app` | Классы-состояния: `filters-open`, `words-open`, `is-empty`, `is-community`, `is-messages` |
| `.brand` | Логотип и название | `.brand-mark` = `B`, `.brand-name` = `ВАВИЛОН` | `.brand-name` скрывается при `max-width: 600px` и `430px`; `brand-mark` уменьшается на `370px` |
| `.tab-switch` | Переключатель разделов | `role="tablist" aria-label="Разделы"` | — |
| `[data-tab="generator"]` | Вкладка «Генератор» | Текст «Генератор», `role="tab"` | Изначально `.active`, `aria-selected="true"`; JS переключает `.active`/`aria-selected` |
| `[data-tab="community"]` | Вкладка «Находки» | Текст «Находки», `role="tab"` | `aria-selected="false"` |
| `[data-tab="messages"]` | Вкладка «Сообщения» | Текст + `#messagesTabBadge`, `role="tab"` | `aria-selected="false"`; бейдж `hidden`, текст `0`, JS показывает `1..99+` |
| `#messagesTabBadge` | Счётчик непрочитанных | `.tab-badge`, начальный текст `0` | `hidden` при 0; значения `1–99`, `99+`; `pointer-events: none` |
| `#statsButton` | Открыть статистику | `.tool-button.stats-button.icon-button`, `aria-haspopup="dialog"`, `title="Статистика просмотров"`, иконка `stats.png`, текст «Стата» | Нет `disabled`; `.stats-label` скрывается при `<= 430px`; размер кнопки уменьшается |
| `#filtersToggle` | Открыть/закрыть настройки на мобильном | `.filters-toggle.icon-button`, `aria-expanded="false"`, `aria-controls="toolbar"`, `title="Настройки"`, иконка `settings.png`, текст «Настройки» | На десктопе `display:none`; на `<= 768px` видна; `aria-expanded` меняет `filters-open`; при `<= 430px` текст скрыт через `font-size: 0` |
| `#toolbar` | Панель настроек | `div.toolbar` | На десктопе горизонтальный скролл в шапке; на мобильном fixed-панель, `display:none` до `.filters-open`; `z-index: 55` |
| `.segmented[role="radiogroup"]` в toolbar | Режим текста | `aria-label="Режим текста"` | Три кнопки `data-mode` |
| `[data-mode="babylon"]` | «Все подряд» | `role="radio"`, `title="Биективный перебор букв по seed"` | Статически `aria-checked="false"`, `.active` нет; JS выставляет по `state.mode` |
| `[data-mode="letters"]` | «Шум букв» | `role="radio"`, `title="Случайный шум букв"` | Аналогично |
| `[data-mode="dict"]` | «Словарь 10к» | `role="radio"`, `title="Слова из словаря"` | Аналогично; по умолчанию JS включает `dict` |
| `#textSourceSelect` | Источник текста/словаря | `select`, `aria-label="Источник текста и словаря"` | Опции: `dict` — «Словарь 10к (слова)», `grammar` — «Падежные фразы (абсурд)», `tatoeba` — «Предложения (Tatoeba)», `custom` — «Свой файл»; значение меняет JS |
| `#wordsToggle` | Показать/скрыть выбор количества слов | `tool-button words-toggle`, `aria-expanded="false"`, `aria-controls="wordsPanel"`, title обновляется JS | На мобильном `display:none`; на десктопе видна; `title`/`aria-label` содержат «сверху … снизу …» |
| `#wordsPanel` | Панель количества слов | `.words-controls`, `role="group" aria-label="Количество слов в верхней и нижней строках"` | На десктопе `display:none` до `.words-open`; на мобильном внутри toolbar показывается всегда; `.words-hint` |
| `#wordsTopSelect` | Слов в верхней строке | `select`, `aria-label="Количество слов сверху"` | Опции `0=Авто`, `1`, `2`, `3`, `4` |
| `#wordsBottomSelect` | Слов в нижней строке | `select`, `aria-label="Количество слов снизу"` | Опции `0=Авто`, `1`, `2`, `3`, `4` |
| `.words-hint` | Подсказка | «Работает для словарных режимов и согласованных фраз.» | — |
| `#grammarNamesToggle` | Добавлять имена в согласованные фразы | `label.toolbar-toggle`, `title="Добавлять имена в согласованные фразы"` | Изначально `hidden`; показывается JS только для `mode === "grammar"`; `.active` при включённых именах |
| `#grammarNamesCheckbox` | Чекбокс «С именами» | `input[type=checkbox]`, `aria-label="Согласованные фразы с именами"` | `checked` управляется JS |
| `#backgroundModeSelect` | Режим фона | `select`, `aria-label="Режим генерации фона"` | Опции: `standard` — «Стандартный (Modulo Overflow)», `online` — «Онлайн-фото» (`selected`), `collage` — «Щитпост-коллаж» |
| `#dictButton` | Импорт/сброс словаря | `tool-button`, inline SVG книги, текст «Словарь», `title="Импорт и сброс словаря"` | Открывает `#dictDialog`; закрывает фильтры |
| `#likedFilter` | Фильтр «только лайкнутые» | `tool-button toggle-button`, `aria-pressed="false"`, `title` меняется JS, иконка `#likedFilterIcon`, текст «Лайки» | `.active` и `aria-pressed` по `state.onlyLiked`; иконка `like_empty.png` ↔ `like.png` |
| `#likedFilterIcon` | Иконка фильтра | `img.ui-icon`, `alt=""`, `aria-hidden` | `src` меняется JS |
| `.toolbar-attribution` | Атрибуция Tatoeba | «Предложения: Tatoeba (CC-BY 2.0 FR)» | На десктопе fixed под шапкой справа, `z-index: 59`; на мобильном внизу панели |

### 2.2 Фильтры сообщества `#communityFilters`

Контейнер `div.community-filters#communityFilters`, `role="group"`, `aria-label="Сортировка и период находок"`, изначально `hidden`; показывается только на вкладке `community`.

- Сортировка `role="radiogroup" aria-label="Сортировка находок"`:
  - `[data-community-sort="new"]` — «Новые» — `.active`, `aria-checked="true"` по умолчанию;
  - `[data-community-sort="old"]` — «Старые»;
  - `[data-community-sort="likes"]` — «По лайкам».
- Период `role="radiogroup" aria-label="Период находок"`:
  - `[data-community-period="all"]` — «Всё время» — `.active`, `aria-checked="true"`;
  - `[data-community-period="week"]` — «7 дней»;
  - `[data-community-period="today"]` — «Сегодня».
- Все кнопки переключают `.active` и `aria-checked` из JS; на `<= 370px` уменьшены шрифты и отступы.

### 2.3 Основные области

| Элемент | Назначение | Состояния |
|---|---|---|
| `main#feed.feed` | Бесконечная лента генератора | `tabindex="0"`, `aria-label="Бесконечная лента мемов"`; `hidden` при уходе с генератора; скролл-контейнер для 5-карточного окна |
| `main#communityFeed.feed` | Лента находок | `aria-label="Находки сообщества"`; изначально `hidden`; при `.is-community` смещается вниз на 40px под `#communityFilters` |
| `main#messagesPage.messages-page` | Страница сообщений | `aria-label="Сообщения"`; изначально `hidden` |
| `#emptyState.empty-state` | Экран «нет лайкнутых мемов» | Изначально `hidden`; карточка `.empty-card`: inline SVG сердца, `h2` «Пока нет лайкнутых мемов», пояснение, кнопка `#emptyDisableLiked` «Показать все мемы»; показывается через `.is-empty` |
| `#emptyDisableLiked` | Выключить фильтр лайкнутых | Кнопка без `disabled`; вызывает `setOnlyLiked(false)` |
| `.action-rail` | Действия с текущим мемом генератора | `aside`, `aria-label="Действия с текущим мемом"`; скрывается при `.is-empty`, `.is-community`, `.is-messages` |
| `#likeButton` | Лайк текущего мема | `.rail-button`, `aria-label` «Поставить лайк»/«Убрать лайк», `aria-pressed="false"`; класс `.liked`, `.pop`; иконка `#likeIcon`; `#likeCount` (`0`/`1`) |
| `#likeIcon` | Иконка лайка | `img.ui-icon` внутри `.rail-icon`; `src` меняет `setRailIcon()` |
| `#likeCount` | Счётчик лайка | `.rail-count`, начальный `0`; фактически `1`/`0` (локальный лайк текущего seed) |
| `#publishButton` | Опубликовать текущий мем | `.rail-button`, иконка `upload.png`, «Опубликовать»; `disabled` на время публикации; `aria-label="Опубликовать текущий мем в находки"` |
| `#shareButton` | Поделиться мемом/отправить другу | `.rail-button`, иконка `share.png`, «Поделиться»; `disabled` нет |
| `#downloadButton` | Скачать текущий мем PNG | `.rail-button`, иконка `download.png`, «PNG», `aria-label="Скачать текущий мем в PNG"` |
| `#randomButton` | Случайный seed | `.rail-button`, иконка `update.png`, «Случайный» |
| `#canvasTools.canvas-tools` | Инструменты на канвасе | Скрывается вместе с rails на других вкладках/в empty state; на мобильном переносится под канвас, в landscape — влево |
| `#seedPill.seed-pill` | Переход к seed | `aria-label="Перейти к другому seed"`; `.seed-dot`, текст `Seed`, `#seedLabel` (`#0`), inline SVG карандаша; `title` обновляется JS |
| `#seedLabel` | Короткий seed | `strong`, начальный `#0`; JS ставит `#<shortSeed>` |
| `.lines-toggle` | Выбор строк текста на картинке | `role="radiogroup" aria-label="Текст на картинке"`; кнопки `data-lines`: `both` «Оба» (`aria-checked="true"`, `.active`), `top` «Верх», `bottom` «Низ»; JS обновляет `.active`/`aria-checked` |
| `#toast.toast` | Глобальный тост | `role="status" aria-live="polite"`; пустой; класс `.show`; `z-index: 120` |

### 2.4 Страница сообщений `#messagesPage`

#### Левая колонка / профиль

| Элемент | Назначение | Текст / id | Состояния |
|---|---|---|---|
| `.messages-sidebar` | Контейнер контактов | `aside aria-label="Контакты"` | На мобильном показывается вместо чата, пока нет `.chat-open` |
| `.messages-sidebar-scroll` | Скролл сайдбара | — | `overflow-y: auto`, нижний safe-area padding |
| `.messages-kicker` | Заголовок профиля | «Мой профиль» | — |
| `label[for="messagesMyUid"]` | Подпись UID | «Мой UID» | — |
| `#messagesMyUid` | Мой UID | `input[type=text]`, `readonly`, `spellcheck="false"`, `aria-label="Мой UID"` | Значение заполняет JS; не disabled, но readonly |
| `#messagesCopyUid` | Скопировать UID | «Скопировать UID» | Первая кнопка `.messages-uid-row` — белая; без disabled |
| `#messagesShareUid` | Поделиться UID | «Отправить мой UID» | Без disabled |
| `.messages-hint` | Пояснение про UID | «UID нужен, чтобы друзья могли отправлять вам мемы и эмодзи. Он хранится только на этом устройстве.» | — |
| `#messagesContactForm` | Форма добавления контакта | `form`, `novalidate` | Ошибки показываются тостом |
| `#messagesContactUid` | UID друга | `input`, `maxlength="128"`, placeholder «UID друга», `autocomplete="off"` | Без disabled |
| `#messagesContactName` | Имя контакта | `input`, `maxlength="40"`, placeholder «Имя (необязательно)» | Без disabled |
| Кнопка submit формы | Добавить контакт | «+ Добавить контакт» | Без disabled |
| `.messages-list-head` | Заголовок списка | `h2` «Контакты», `#messagesListCount` | Счётчик `0`; JS ставит число пиров |
| `#messagesContactList` | Контейнер контактов | `div` | Наполняется динамически |
| `#messagesContactsEmpty` | Пустое состояние | «Пока нет контактов и входящих. Добавьте UID друга.» | `hidden` при наличии пиров или загрузке |

#### Правая колонка / чат

| Элемент | Назначение | Текст / id | Состояния |
|---|---|---|---|
| `#messagesChatEmpty` | Заглушка «выберите контакт» | `.messages-chat-emoji` `💬`, `h2` «Выберите контакт», пояснение | Показывается, когда нет active peer; JS управляет `hidden` |
| `#messagesChatPanel` | Панель активного чата | `div.messages-chat-panel` | Изначально `hidden` |
| `#messagesBack` | Назад к контактам | Кнопка `← Назад`, `aria-label="Назад к контактам"` | Видна только при `<= 768px`; на десктопе `display:none` |
| `#messagesChatName` | Имя собеседника | `strong`, начальный «Контакт» | Заполняется JS |
| `#messagesChatUid` | UID собеседника | `span` | Заполняется JS; моноширинный, обрезается |
| `#messagesE2eeBadge` | Бейдж шифрования | `🔒 E2EE` | Изначально `hidden`; показывается при `keyReady`; `title` содержит отпечаток ключа |
| `#messagesChatBlock` | Блокировка/разблокировка | Кнопка «Заблокировать» | Текст меняется на «Разблокировать»; `aria-pressed`; `disabled` без peer |
| `#messagesChatAddContact` | Добавить собеседника в контакты | «+ В контакты» | Изначально `hidden`; скрыт, если контакт уже сохранён |
| `#messagesThread` | Лента сообщений | `div.messages-thread`, `aria-live="polite"` | Пустой контейнер; состояния загрузки/пустоты/ошибки рендерятся JS |
| `#messagesBlockedBanner` | Баннер блокировки | «Вы заблокировали этого пользователя» + кнопка `#messagesUnblockBtn` «Разблокировать» | Изначально `hidden`; `#messagesUnblockBtn.disabled` управляется JS |
| `#messagesKeyNotice` | Предупреждение о ключе | «Собеседник ещё не активировал шифрование — пока доступны мемы и эмодзи» | Изначально `hidden`; показывается при `status === "missing"` |
| `#messagesReplyBar` | Панель ответа на сообщение | `.messages-reply-bar`, текст `#messagesReplyBarText`, кнопка `#messagesReplyCancel` `✕` | Изначально `hidden`; `#messagesReplyBarText` заполняется «Автор: сниппет» |
| `#messagesEmojiQuick` | Быстрые эмодзи | `div`, `aria-label="Быстрая отправка эмодзи"` | Изначально `hidden`; наполняется JS кнопками `.emoji-item` |
| `#messagesEmojiToggle` | Показать/скрыть быстрые эмодзи | Кнопка `😀`, `aria-expanded="false"`, `aria-controls="messagesEmojiQuick"`, `aria-label="Показать эмодзи"` | `aria-expanded` переключается; `disabled` без peer/при блокировке |
| `#messagesSendMeme` | Отправить текущий мем из генератора | Кнопка «Мем» | `disabled` без peer, при блокировке, во время отправки |
| `#messagesTextInput` | Поле текста | `textarea`, `maxlength="1000"`, `rows="1"`, placeholder «Сообщение…», `aria-label="Текст сообщения"` | Автовысота 34–110px; Enter отправляет только на `>=769px` |
| `#messagesCharCount` | Счётчик символов | `span.messages-char-count` | Изначально `hidden`; показывается при длине `> 800`, формат `N/1000` |
| `#messagesTextSend` | Отправить текст | Кнопка `➤`, `aria-label="Отправить сообщение"` | `disabled`, если нет peer, блокировка, ключ не готов или идёт отправка |

### 2.5 Все `<dialog>`

#### `#seedDialog` — переход к seed

- `aria-labelledby="seedDialogTitle"`.
- `form#seedForm` (`novalidate`):
  - `.dialog-kicker` «Навигация по библиотеке»;
  - `h2#seedDialogTitle` «Перейти к seed»;
  - `label[for="seedInput"]` «Номер seed или сид-код»;
  - `input#seedInput[type=text]` `maxlength="8000"`, `autocomplete="off"`, placeholder `1234567890 или BABEL1|1234567890|standard|dict`;
  - `p#seedError.field-error` — изначально `hidden`, текст про формат seed/код/ссылку;
  - `.dialog-hint` — описание форматов и BigInt;
  - кнопки: `#seedCancel` «Отмена», submit `.primary` «Перейти».
- Состояния: `#seedInput.invalid` при ошибке; `#seedError.hidden`; открытие фокусирует и выделяет input; закрытие по Cancel, клику по backdrop `event.target === dialog`, успешному submit.

#### `#shareDialog` — шаринг

- `aria-labelledby="shareDialogTitle"`.
- `p.dialog-kicker` «Шаринг», `h2#shareDialogTitle` «Поделиться мемом».
- `label[for="shareSeedCode"]` «Сид-код»; `input#shareSeedCode[readonly]`.
- `.dialog-hint` про копирование кода.
- `.direct-share-block`:
  - `h3` «Отправить другу в приложении»;
  - `label[for="directShareContact"]` «Контакт»; `select#directShareContact` — пустой, наполняется JS;
  - `label[for="directShareUid"]` «UID получателя»; `input#directShareUid[maxlength="128"]`, placeholder «Выберите контакт или вставьте UID»;
  - `p#directShareError.field-error` — `hidden`;
  - `#directShareSend` `.primary` «Отправить» — `disabled` на время отправки.
- Общие действия: `#shareCopySeed` «Копировать сид-код» (primary), `#shareCopyUrl` «Копировать ссылку», `#shareNative` «Отправить…», `#shareClose` с иконкой `close.png` и текстом «Закрыть».

#### `#statsDialog` — статистика

- `aria-labelledby="statsDialogTitle"`.
- `.dialog-kicker` «Аналитика», `h2#statsDialogTitle` «Статистика».
- `#statsSource.stats-source` — «Локально · мгновенно» (с зелёной точкой через `::before`).
- `.stats-tabs[role="tablist"]`:
  - `#statsTabMine.stats-tab.active` — «Моя», `aria-selected="true"`, `aria-controls="statsMinePanel"`;
  - `#statsTabWorld.stats-tab` — «Мир и Топ», `aria-selected="false"`, `aria-controls="statsWorldPanel"`.
- `#statsMinePanel[role="tabpanel"]`:
  - `.stats-profile`: подпись «Профиль», `#statsProfileTag` (`#—`), `#statsNicknameInput` (`maxlength="20"`, placeholder «Ник (2–20 символов)»), `#statsNicknameSave` «Сохранить ник», `#statsNicknameError.stats-profile-error` (`hidden`);
  - `#statsContent` — контейнер локальной статистики.
- `#statsWorldPanel[role="tabpanel"]` — изначально `hidden`:
  - `#statsWorldStatus.stats-world-status` — «Топ обновится автоматически»;
  - `#statsWorldRefresh` — «Обновить»; `disabled` на время cooldown, текст «Обновить (N)»;
  - `#statsWorldContent` — контейнер глобальной статистики/топа.
- Нижние действия: `#statsReset` «Сбросить статистику», `#statsClose` с `close.png` «Закрыть».

#### `#dictDialog` — импорт словаря

- `aria-labelledby="dictDialogTitle"`.
- `.dialog-kicker` «Словарь», `h2#dictDialogTitle` «Импорт словаря».
- `#dictInfo.dialog-hint` — «Встроенный словарь» (текст обновляет JS).
- `label[for="dictFile"]` «Текстовый файл (.txt, 3–20 МБ)».
- `input#dictFile[type=file]`, `accept=".txt,text/plain"`.
- `.dialog-hint` про UTF-8/Windows-1251, строки >30 символов, localStorage.
- `#dictReset` «Сбросить словарь», `#dictClose` с иконкой «Готово».

### 2.6 Оверлеи и шиты

#### `#captionOverlay` — шит подписи

- `div.caption-overlay[hidden]` → `#captionPanel.caption-panel[role="dialog"][aria-modal="true"][aria-labelledby="captionTitle"]`.
- Заголовок `h2#captionTitle` — «Опубликовать в Находки» / JS меняет на «Изменить подпись».
- `#captionClose` — `✕`, `aria-label="Закрыть"`.
- `form#captionForm`:
  - label «Подпись»;
  - `textarea#captionInput[maxlength="140"][rows="3"]`, placeholder «Подпись или заголовок (необязательно, до 140 символов)»;
  - `#captionCount` — `0/140`;
  - `#captionError.field-error` — `hidden`;
  - `#captionCancel` «Отмена»;
  - `#captionSubmit.primary` — «Опубликовать» / «Сохранить».
- Состояния: `captionSubmit/Cancel/Close.disabled` на время сохранения; ошибка показывается в `#captionError`; overlay закрывается по backdrop, кнопкам, Escape, `backButton`.

#### `#commentsBackdrop` + `#commentsSheet`

- `#commentsBackdrop.sheet-backdrop[hidden]` — затемнение, `z-index: 150`, закрывает комментарии по клику.
- `section#commentsSheet.comments-sheet[hidden]`:
  - заголовок `h3` «💬 Комментарии» + `#commentsCountLabel` (`0`);
  - `#commentsClose` с `close.png`, `aria-label="Закрыть комментарии"`;
  - `#commentsList.comments-list`;
  - `#commentsEmpty.comments-empty` — `hidden`, текст «Пока нет комментариев. Будьте первым.»;
  - `#replyBar.reply-bar` — `hidden`, `#replyBarText`, `#replyCancel` `✕` `aria-label="Отменить ответ"`;
  - `form#commentForm.comment-form`:
    - `textarea#commentInput[maxlength="500"]`, placeholder «Написать комментарий…»;
    - `#commentSend.primary.mini-button` «Отправить», `disabled` на время отправки.
- На десктопе (`>=769px`) шит прижат справа внизу, ширина 390px; на мобильном — полноширинный нижний шит.

#### `#imageOverlay` — просмотр/сохранение PNG fallback

- `div.image-overlay[hidden]`, `z-index: 140`.
- `p#overlayHint` — «Долгое нажатие на картинку → “Сохранить изображение”.»
- `img#overlayImage[alt="Сгенерированный мем"]` — `src` задаёт JS.
- `#overlayClose` с `close.png` + «Закрыть».
- Нет backdrop-клика и отдельной обработки Escape; на native закрывается через `backButton`, на web — только кнопкой.

#### `#memePreviewOverlay` — превью мема из сообщений

- `div.meme-preview-overlay[hidden]`, `z-index: 130`.
- `#memePreviewPanel.meme-preview-panel[role="dialog"][aria-modal="true"][aria-label="Просмотр мема из сообщений"]`.
- Шапка:
  - `#memePreviewBadge.meme-preview-badge` — `hidden`, текст `#m=—`;
  - `#memePreviewSeed.meme-preview-seed` — `SEED #—`;
  - `#memePreviewClose` с `close.png` + «Закрыть», `aria-label="Закрыть просмотр мема"`.
- `#memePreviewCanvas[width="600"][height="600"][role="img"]`.
- `#memePreviewHint` — «Свайп вправо или вниз — закрыть».
- Действия:
  - `#memePreviewLike` — `aria-pressed="false"`, иконка `#memePreviewLikeIcon`, текст «Лайк»/«Убрать»;
  - `#memePreviewDownload` — `download.png`, «Скачать PNG»;
  - `#memePreviewShare` — `share.png`, «Поделиться».
- Свайп-закрытие: вправо >65px при `dx > |dy| * 1.4` или вниз >85px; жест работает на `#memePreviewPanel`, кроме кнопок.

---

## 3. Динамический UI: что создаётся и обновляется из JS

### 3.1 Карточка мема в «Генераторе» (`feed.js`)

Структура, создаваемая `makeCard(seed)`:

```html
<section class="card" data-seed="<seed>" aria-label="Мем с seed <seed>">
  <div class="canvas-shell">
    <canvas class="meme-canvas pending" width="600" height="600"
            role="img" aria-label="Сгенерированный мем, seed <seed>"></canvas>
  </div>
</section>
```

- Подписи мема **не являются DOM-элементами**: они рисуются на canvas через `renderMeme`/`drawCaption`.
- `pending` снимается после первого синхронного рендера; CSS даёт shimmer-фон. Отдельного полноценного loading/error overlay у карточки нет.
- Онлайн-фон: сначала рисуется коллаж-заглушка, затем асинхронно подгружается фото (`startOnlinePhoto`), без отдельного индикатора загрузки/ошибки. `data-photo-url`, `data-pending-key`, `data-render-key` хранятся на canvas.
- 5-карточное окно (MAX_DOM_CARDS = 5):
  - при сбросе создаются карточки с индексами `-2..2`; активная — в позиции `2`;
  - `state.cards` всегда стремится держать активную в центре и ±2 соседей;
  - `finalizeWindow()` удаляет лишние карточки и добавляет недостающие, компенсируя `scrollTop`;
  - `onlyLiked`: окно строится вокруг позиции seed в `likedOrder`;
  - в `#feed` дополнительно лежат `topSentinel` и `bottomSentinel` (`div.sentinel.sentinel-top/bottom`, `aria-hidden`, 1×1px, создаются в `dom.js`).
- Двойной тап:
  - `attachDoubleTapLike` вешается на `#feed`;
  - блокируются `button, a, input, textarea, select, label, .meme-badge, .meme-caption-row, .community-meta, [contenteditable='true']`;
  - реагирует только на `.card`, совпадающий с активной карточкой;
  - создаётся `span.tap-heart` с `♥` в `document.body`, координаты `left/top`, удаляется по `animationend` или через 900 мс;
  - лайк не снимается повторным дабл-тапом: если уже лайкнуто, проигрывается только `.pop`-анимация.
- Действия рельса:
  - `updateCurrentUI()` обновляет `#seedLabel`, `#seedPill.title`, `.liked`, `aria-pressed`, `aria-label`, иконку `like_empty/like`, `#likeCount` (`1/0`), `document.title`;
  - `replayLikePop()` добавляет / снимает класс `.pop` на `#likeButton`;
  - `publishButton.disabled` на время публикации.
- Empty state:
  - при `onlyLiked` без сохранённых seed `feed` очищается до sentinel'ов, `#emptyState` показывается, `#app` получает `.is-empty`, rails/tools скрываются.

### 3.2 Карточка мема в «Находках» (`community.js`)

Структура `makeCommunityCard(meme)`:

```text
section.card.community-card[data-seed][data-meme-id][aria-label="Мем #<id>"]
  div.card-stage
    div.canvas-shell
      canvas.meme-canvas[width=600][height=600][role=img]
    div.meme-badge[title="Ссылка: #m=... · seed ..."]
      strong "#m=<id>"
      span.meme-badge-seed "#<shortSeed>"
    div.meme-caption-row   // только если есть подпись или пользователь — OP
      p.meme-caption[hidden если пусто]   // текст подписи
      button.meme-caption-edit "✎"        // только для OP
  aside.card-rail[aria-label="Действия с находкой #<id>"]
    button.rail-button (like)  + span.rail-count
    button.rail-button (comments) + span.rail-count
    button.rail-button (share)
    button.rail-button (download)
```

Детали:

- **Автор/метка**: имя автора и явная метка OP в карточке не отображаются. Для владельца (`device_id === getDeviceId()`) появляется только кнопка `✎` редактирования подписи. Бейдж показывает `#m=<id>` и короткий seed.
- **Подпись**: `.meme-caption` создаётся как `<p>`, текст через `textContent`; при пустой подписи скрыта; при наличии подписи или OP добавляется `.meme-caption-row`.
- **OP-редактирование**: кнопка `✎` открывает `captionOverlay` в режиме `edit`; после успеха обновляет DOM подписи, `title`/`aria-label` кнопки и тост «Подпись обновлена».
- **Счётчики**:
  - лайки: `rail-count` у кнопки лайка, `statsCount(data.likes)`; при лайке оптимистично ±1 и откат при ошибке;
  - комментарии: `rail-count` у кнопки комментов, обновляется через callback `openComments`;
  - **просмотры не выводятся** — поле `views` в UI не рендерится.
- **Действия**:
  - лайк: `.liked`, `aria-pressed`, смена иконки, `.pop`;
  - комментарии: `openComments(data, callback)` открывает шит;
  - поделиться: формирует `#m=<id>` и открывает `shareDialog` с контекстом;
  - скачать: `saveImage(canvas, "babylon-meme-<fileId>.png")`;
  - отдельной кнопки «открыть превью» у карточки сообщества нет — превью доступно в сообщениях.
- Двойной тап по `.card-stage` ставит лайк (или проигрывает анимацию, если уже лайкнуто).
- Загрузка/пустота:
  - `state.communityLoading` → `div.community-empty` с текстом «Загрузка находок…»;
  - пусто → `div.community-empty` с текстом, зависящим от периода (`Сегодня…`, `7 дней…`, `Пока нет находок…`);
  - ошибка загрузки проглатывается и приводит к тому же пустому состоянию.
- `showCommunityMemeById(id)` загружает один мем, кладёт его в `state.communityMemes = [meme]`, рендерит ленту, переключает вкладку без загрузки и при необходимости делает `#m=<id>`.

### 3.3 Комментарии (`comments.js`)

- `openComments(meme, onCountChange)`:
  - создаёт `state.commentsContext = { id, count, onCountChange, items }`;
  - сбрасывает ответ, очищает список, показывает `commentsBackdrop` и `commentsSheet`, закрывает фильтры;
  - рендерит в `#commentsList` `<p class="comments-empty">Загрузка…</p>`, скрывая `#commentsEmpty`.
- Дерево:
  - корневые комментарии сортируются по времени вниз (новые сверху), ответы — по времени вверх;
  - ответы строятся по `parent_id`, ищется корень цепочки; циклы/битые ссылки → `is-orphan-reply`;
  - `.comment-item.is-reply` получает отступ и левую линию; `.comment-item.is-orphan-reply` добавляется, но отдельного CSS для него нет.
- Узел комментария:
  - `.comment-meta`: `.comment-author` (через `resolveDisplayName`), `.comment-when` (`formatWhen`), `.comment-actions` (лайк + «Ответить»);
  - `.comment-like-button`: `♥`, `.comment-like-count`, `.liked`, `aria-pressed`, `aria-label`; `disabled` при отправке/без id; лайк через `backendAdapter.toggleCommentLike`;
  - `.comment-reply-button` «Ответить»;
  - `.comment-reply-to` «→ Имя» или «→ ответ на комментарий»;
  - `.comment-text` — `textContent`, `white-space: pre-wrap`.
- Ответ:
  - `#replyBar` показывает «Ответ <автор>: «сниппет до 48 символов»»;
  - `#replyCancel` очищает ответ;
  - отправка из `#commentForm`: пустой текст не отправляется, >500 — тост; `#commentSend.disabled` на время запроса; после успеха инкремент счётчика, очистка поля, обновление списка и тост.
- Пустое состояние: `#commentsEmpty` — «Пока нет комментариев. Будьте первым.»; ошибка загрузки — «Не удалось загрузить комментарии».

### 3.4 Сообщения и контакты (`messages.js`, `contacts.js`)

#### Профиль и контакты

- `#messagesMyUid` заполняется `getDeviceId()` при `openMessagesPage()`.
- `renderDirectTargets(preferred)` (`contacts.js`) наполняет `#directShareContact` опциями «Выберите контакта…» / «Нет контактов — введите UID» и контактами вида `Имя · uid.slice(0, 8)`.
- `renderMessagesContacts()`:
  - `#messagesListCount` = число пиров;
  - `#messagesContactsEmpty.hidden = peers.length > 0 || loading`;
  - при загрузке и пустом списке добавляет `<p class="messages-empty-hint">Загрузка контактов…</p>`;
  - каждый пир — `div.messages-contact-item` с `role="button"` и `tabIndex = 0`, классами:
    - `.unread` — есть непрочитанные;
    - `.blocked` — UID в `state.messagesBlockedUids`;
    - `.active` — совпадает с `activeMessagesPeer`;
  - содержимое:
    - `.messages-contact-top`: `.messages-contact-avatar` (первая буква UID), `.messages-contact-meta` → `.messages-contact-name`, `.messages-contact-uid`;
    - `.messages-blocked-tag` «Заблокирован»;
    - `.messages-unread-badge` (`peer.unread`, `99+`);
    - `.messages-contact-last` — превью последнего сообщения через `describeDirectShare` (до 2 строк);
    - `.messages-contact-actions`:
      - для известного контакта: `.mini-action` «Переименовать» и `.mini-action.danger` «Удалить»;
      - для незнакомого: «+ В контакты».
  - `describeDirectShare` превью:
    - исходящие: префикс «Вы: »;
    - эмодзи: символ;
    - текст: расшифрованный текст, либо «🔒 Зашифрованное сообщение», «🔒 Временно не удалось проверить ключ», «🔒 Сообщение для старого ключа»;
    - мем: `top / bottom`, иначе фон · режим текста · seed.
- `addMessagesContact`, `renameMessagesContact`, `deleteMessagesContact`:
  - переименование — через `window.prompt`;
  - удаление/блокировка — через `window.confirm`;
  - после изменений перерисовываются контакты, direct targets, шапка чата.

#### Шапка чата

- `updateMessagesChatHeader()`:
  - `#messagesChatEmpty.hidden = hasPeer`;
  - `#messagesChatPanel.hidden = !hasPeer`;
  - `#messagesChatName` = имя, `#messagesChatUid` = UID;
  - `#messagesChatAddContact.hidden = known`;
  - вызывает `updateComposerState()`.
- `updateComposerState()` управляет:
  - `#messagesBlockedBanner.hidden = !blocked`;
  - `#messagesUnblockBtn.disabled = !blocked`;
  - `#messagesKeyNotice.hidden = !(hasPeer && supported && !blocked && status === "missing")`;
  - `#messagesE2eeBadge.hidden = !(hasPeer && keyReady)`; `title` «E2EE · fingerprint» при наличии отпечатка;
  - `#messagesChatBlock.textContent` «Заблокировать»/«Разблокировать», `aria-pressed`, `disabled`;
  - `#messagesTextSend.disabled`, `#messagesEmojiToggle.disabled`, `#messagesSendMeme.disabled`;
  - `#messagesReplyBar` и `#messagesEmojiQuick`.

#### Лента сообщений

`renderMessagesThread()` полностью пересоздаёт `#messagesThread`:

- состояния:
  - `.messages-thread-state` «Загрузка переписки…»;
  - `.messages-thread-state` «Пока нет сообщений. Отправьте эмодзи или мем.»;
  - ошибка: `renderMessagesThreadState("Не удалось загрузить переписку. Проверьте сеть.")`.
- строка сообщения:
  - `div.messages-msg-row[data-msg-id][.outgoing]`;
  - `.messages-msg-line` (у исходящих `flex-direction: row-reverse`);
  - `.messages-bubble`;
  - кнопка ответа `↩` `.messages-reply-btn` с `.active`, если это выбранный target; `title/aria-label` «Ответить»;
  - `.messages-msg-time` — `formatWhen(created_at)`.
- цитата ответа:
  - если `share.reply_to_id`, сверху пузыря кнопка `.messages-reply-note`;
  - `.messages-reply-note-author` — имя автора или «Сообщение»;
  - `.messages-reply-note-text` — сниппет до 80 символов или «Ответ на сообщение»;
  - клик скроллит к исходному сообщению `scrollToMessageById` и кратко подсвечивает `.highlighted`.
- типы содержимого:
  1. **E2EE-текст** (`msg_type === "text"`):
     - `.messages-text-body` — расшифрованный текст;
     - `.messages-text-locked` — «🔒 Расшифровка…»;
     - ошибка старого ключа — «🔒 Не удалось расшифровать (сообщение для старого ключа)»;
     - временная ошибка сети — «🔒 Нет связи — нажмите для повтора» + класс `.messages-text-retry`, `role="button"`, `tabIndex=0`, клик/Enter/Space повторяют расшифровку (CSS для `.messages-text-retry` отсутствует);
  2. **эмодзи** (`msg_type === "emoji"`):
     - `.messages-emoji-body` с крупным символом (fallback `🙂`);
  3. **мем** (`msg_type === "meme"`):
     - `.messages-meme` (min-width 190px, на мобильном 160px);
     - `.messages-meme-top` и `.messages-meme-bottom` — подписи; если обе пустые — `.messages-meme-bottom` «Мем · seed #…»;
     - `.messages-meme-modes` → два `.messages-chip` (фон и режим текста);
     - `.messages-meme-actions`:
       - `button.primary` «Открыть мем» → `openMemePreview`;
       - если есть `reaction_emoji` — `span.messages-reaction` с эмодзи;
       - для входящих с `id` — кнопка «Ответить эмодзи» с `aria-pressed`;
     - если открыт picker для этого сообщения — блок `.messages-reaction-picker`.
- `renderMessagesReactionPicker(share)`:
  - заголовок `h4` «Реакция на мем»;
  - `.messages-emoji-grid` с 12 кнопками `renderEmojiItem` (`.emoji-item` с `data-emoji-id`, `data-emoji-char`, `title`, `aria-label`);
  - выбранный эмодзи получает `.active` и `aria-pressed="true"`, но **CSS для `.emoji-item.active` отсутствует**;
  - footer: `.messages-reaction-status` («Выбрано: …» / «Текущая реакция: …» / «Выберите эмодзи») и `.messages-reaction-send` («Ответить … в чат» или «Сначала выберите эмодзи»), `disabled` без выбора/busy.

#### Панель ввода

- `#messagesEmojiQuick` наполняется `renderMessagesEmojiQuick()` 12 эмодзи из `EMOJI_LIST`; клик отправляет эмодзи.
- `#messagesEmojiToggle` открывает/закрывает панель (`aria-expanded`, `hidden`); при блокировке `disabled`.
- `#messagesSendMeme` отправляет текущий активный мем генератора (если он есть), с `reply_to_id` при выбранном ответе.
- `#messagesTextInput`:
  - `input` → `updateMessagesTextInputState()`: счётчик `N/1000` показывается после 800 символов; авто-высота `clamp(scrollHeight, 34, 110)`;
  - Enter отправляет только при ширине `>=769px` и без Shift; на мобильном Enter остаётся переносом строки;
  - `maxlength="1000"`;
  - ошибка отправки восстанавливает текст в поле.
- `#messagesReplyBar` показывает автора и сниппет (до 80 символов) выбранного сообщения.
- Все отправки используют `state.messagesSendBusy`, обновляя disabled-состояния через `updateComposerState()`.

### 3.5 Статистика (`stats.js`)

- `openStatsDialog`:
  - закрывает фильтры, сбрасывает `statsNicknameDirty`, очищает ошибку ника;
  - `renderStatsProfile()`: `#statsProfileTag` = `#<последние 4 символа UID>` или `#—`; заполняет `#statsNicknameInput` из кэша, если пользователь не редактирует;
  - `setStatsTab("mine")`;
  - `await renderStats()` → открывает `#statsDialog`;
  - в фоне `refreshStatsIdentity()` и `loadGlobalStats(false)`.
- Личная статистика (`#statsContent`):
  - `.stats-block` со строками `.stats-row`:
    - «Всего просмотрено мемов»;
    - «Уникальных в сессии»;
    - «Лайкнуто от просмотренных» — `N (X.XXXX%)`;
    - «Скачано от просмотренных» — `N (X.XXXX%)`;
  - `.stats-current`: заголовок «Текущий мем #…», строки «Просмотров», «Лайков», «Лайков от просмотров мема»;
  - блок «Фон · % от всех просмотров» — `.stats-mode-grid` из `BG_MODES`;
  - блок «Текст · % от всех просмотров» — `.stats-mode-grid` из `TEXT_MODES`.
- Ник:
  - `NICKNAME_RE = /^[A-Za-zА-Яа-яЁё0-9 _]{2,20}$/`; пустое значение допустимо как сброс;
  - ошибка: `.stats-profile-error#statsNicknameError` + класс `.invalid` на input, авто-скрытие через 4.2 с;
  - на время сохранения `#statsNicknameSave.disabled = true`, текст «Сохраняем…»;
  - успех — тост, обновление кэша, сброс глобального кэша и при необходимости перезагрузка топа.
- Глобальная статистика (`#statsWorldPanel`):
  - статус `#statsWorldStatus`: «Загружаем…», «Кэш · обновлено HH:MM:SS», «Обновлено HH:MM:SS», «Слишком часто, попробуйте позже», «Не удалось загрузить»;
  - `#statsWorldRefresh`: cooldown 10 с, `disabled`, текст «Обновить (N)»;
  - пустые/ошибочные состояния: `.stats-empty` с текстами «Пока нет глобальной статистики. Нажмите “Обновить”.», «Загружаем мировую статистику…», «Лимит запросов. Повторите через минуту.», «Проверьте связь и нажмите “Обновить”.»;
  - блок «Общие показатели»: всего пользователей, всего мемов, лайков (с %), скачиваний;
  - блок «Категории»: ключи из `STATS_CATEGORY_KEYS` + дополнительные до 32 символов;
  - блок «Топ-15 активных»:
    - `.stats-top` → `.stats-top-row` (`.is-me` для строки с `is_me: true`);
    - `.stats-top-rank` (1..15), `.stats-top-name` → `.stats-top-nick` (или «Аноним») + `.stats-top-tag`;
    - `.stats-top-counts` — три `.stats-top-count`: `Мемы`, `Лайки`, `Скач.`; CSS-сетка при этом задаёт **4 колонки** (`repeat(4, ...)`) — четвёртая остаётся пустой;
    - при отсутствии — `.stats-empty` «Пока нет участников в топе.».
- Сброс: `#statsReset` → `backendAdapter.resetStats()`, перерисовка, тост «Статистика сброшена».

### 3.6 Оверлеи и подписи

#### `imageOverlay`

- `showImageOverlay(url)` используется как fallback при сохранении PNG в браузере, когда `download` не сработал/нет `toBlob`/`createObjectURL`.
- Устанавливает `#overlayImage.src = url`, снимает `hidden`; `#overlayClose` скрывает и удаляет `src` (в обработчике `main.js`).
- Не является `<dialog>`, не имеет истории, focus trap, закрытия по фону и Escape.

#### `memePreviewOverlay`

- Открывается из сообщения кнопкой «Открыть мем» (`openMemeFromMessage` → `openMemePreview`).
- Заполняет:
  - `#memePreviewSeed` = `SEED #<shortSeed>`;
  - `#memePreviewBadge` = `#m=<memeId или shortSeed>`, `hidden` если нет `memeId`;
  - рендерит `#memePreviewCanvas` с `renderMeme`, `longText`, `legacyWikimedia`, `skipSeenDedup`;
  - синхронизирует лайк: `.liked`, `aria-pressed`, текст `Лайк`/`Убрать`, иконку.
- Закрытие: кнопка, клик по фону (target === overlay), Escape, свайп вправо/вниз, `backButton`, `popstate`.
- Действия:
  - лайк — меняет `state.likedSeeds`, сохраняет `saveLikes()`, обновляет `likedOrder`, тост; `likeMeta` и community-синхронизация здесь не обновляются;
  - скачать — `saveImage(memePreviewCanvas, "babylon-meme-preview-<...>.png")`;
  - поделиться — `shareLink` с контекстом превью.

#### `captionOverlay`

- Открывается:
  - из `publishCurrent()` в режиме `publish` (без автофокуса);
  - из OP-кнопки `✎` в `.meme-caption-edit` в режиме `edit` (автофокус + курсор в конец).
- Режимы:
  - `publish`: заголовок «Опубликовать в Находки», кнопка «Опубликовать»;
  - `edit`: заголовок «Изменить подпись», кнопка «Сохранить».
- Счётчик `#captionCount` обновляется на `input`; лимит 140; значение нормализуется `trim().slice(0, 140)`.
- Ошибка обработчика: `#captionError` + `hidden=false`, текст «Не удалось сохранить подпись. Попробуйте ещё раз.».
- Busy-состояние: `#captionSubmit`, `#captionCancel`, `#captionClose` disabled.
- Закрытие: кнопки, клик по фону, Escape, `backButton`, `popstate`.

---

## 4. Стили, тема, адаптивность и ассеты

### 4.1 CSS-переменные и дизайн-токены

В `base.css:1–28` объявлены только 9 переменных:

```css
--accent: #fe2c55;
--cyan: #25f4ee;
--header-bg: #121212;
--safe-top: env(safe-area-inset-top, 0px);
--safe-right: env(safe-area-inset-right, 0px);
--safe-bottom: env(safe-area-inset-bottom, 0px);
--safe-left: env(safe-area-inset-left, 0px);
--header-h: calc(56px + var(--safe-top));
--canvas-size: min(...);
```

Отдельных переменных для отступов, радиусов, теней, шрифтов, размеров текста и z-index **нет** — всё остальное захардкожено.

Фактическая палитра и типографика разбросаны по файлам:

- Тёмный фон: `#000`, `#0a0a0d`, `#0e0e12`, `#09090c`, `#0c0c10`, `#101014`, `#111116`, `#15151a`, `#17171c`, `#17171d`.
- Текст: `#fff`, `#f2f2f5`, `#ececf1`, `#e9e9ee`, `#e5e5eb`, `#d9d9e0`, `#c9c9d2`, `#b8b8c2`, `#b4b4be`, `#aaaab4`, `#9c9ca8`, `#85858f`, `#7f7f8a`, `#777782`.
- Границы: в основном `rgba(255,255,255,0.07–0.22)`, акцентные — `rgba(254,44,85,...)`, `rgba(37,244,238,...)`.
- Шрифты:
  - основной: `"Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
  - заголовки/бренд/мемы: `Impact, "Arial Black", sans-serif` (на canvas — `Impact, "Anton", "Arial Black", sans-serif`);
  - моноширинные seed/UID/счётчики: `Consolas, "Cascadia Code", monospace`.
- Радиусы: pills `999px`, диалоги/шиты `20px`, панели `14–20px`, инпуты/карточки `10–14px`, пузыри `14px` с углом `4px`, иконки-круги `50%`.
- Тени: тяжёлые тёмные `0 30px 100px rgba(0,0,0,.7)`, `0 36px 110px rgba(0,0,0,.76)`, `0 18px 40px rgba(0,0,0,.55)` и т.п.
- Размеры текста очень мелкие: массово `8–10px` для подписей/кнопок/лейблов, `11–13px` для контента, `16–21px` для заголовков.
- `backdrop-filter: blur(...)` используется на rail-кнопках, seed pill, мем-бейджах, подписях, шитах и диалоговом backdrop.
- Анимации: `shimmer` (pending-канвас), `likePop`, `tapHeartPop`; `prefers-reduced-motion` не обработан.
- Тема только тёмная; `prefers-color-scheme`/`color-scheme` отсутствуют.

### 4.2 z-index-слои

| z-index | Элемент | Файл |
|---:|---|---|
| `-1` | `.canvas-shell::before` (свечение) | `feed.css` |
| `2` | `.canvas-shell::after` (рамка/тень) | `feed.css` |
| `40` | `#emptyState` | `base.css` |
| `42` | `.action-rail`, `.card-rail` | `feed.css` |
| `44` | `#communityFilters` | `feed.css` |
| `46` | `.seed-pill`, `.canvas-tools` | `feed.css` |
| `55` | `.toolbar` на мобильном | `modals.css` |
| `59` | `.toolbar-attribution` на десктопе | `base.css` |
| `60` | `.topbar` | `base.css` |
| `70` | `.tap-heart`, `.words-controls` (desktop popup) | `feed.css`, `base.css` |
| `120` | `.toast` | `base.css` |
| `130` | `.meme-preview-overlay` | `modals.css` |
| `140` | `.image-overlay` | `base.css` |
| `150` | `.sheet-backdrop` | `modals.css` |
| `151` | `.comments-sheet` | `modals.css` |
| `160` | `.caption-overlay` | `modals.css` |
| top layer | `<dialog>` (`showModal`) | браузерный top layer, без z-index |

Следствие: тост `z-index: 120` находится **ниже** превью, image overlay, комментариев, caption и нативных `<dialog>`; тост во время этих слоёв может быть перекрыт фоном/шитом/диалогом.

### 4.3 Брейкпоинты

| Условие | Где | Что меняет |
|---|---|---|
| `@supports (height: 100dvh)` | `base.css`, `feed.css`, `modals.css` | `--canvas-size`, height `.feed`, max-height dialogs/sheets |
| `min-width: 769px` | `base.css`, `modals.css` | Десктоп: `--canvas-size` до 600px, `wordsToggle` видим, `wordsPanel` — popup, attribution fixed, комментарии — правый шит 390px, фильтры-toggle скрыт |
| `max-width: 768px` | `modals.css`, `messages.css` | Мобильный: фильтры-toggle виден, `.toolbar` — fixed-дропдаун, `.feed .card` — выравнивание вверх, rails — grid внизу справа, `canvas-tools` под канвасом, сообщения — одна колонка, `messagesBack` видна, чат скрыт без `.chat-open`, уменьшены элементы шапки чата |
| `max-width: 768px and orientation: landscape` | `modals.css` | `.canvas-tools` уходит влево вертикальной колонкой |
| `max-width: 600px` | `modals.css` | Скрывает `.brand-name` |
| `max-width: 430px` | `modals.css` | Скрывает `.brand-name`, `.stats-label`, делает filters icon-only (`font-size: 0`), сжимает topbar, brand-mark 28px, кнопки 36/40px |
| `max-width: 370px` | `feed.css`, `modals.css` | Compact `communityFilters`; topbar gap 4, brand-mark 26px, tab buttons 8px, stats/filters width 36px |
| `max-height: 640px` | `modals.css` | Скрывает `.rail-label`, уменьшает min-height rail-кнопок до 48px |

Медиазапросы частично дублируются (`max-width: 768`, `max-width: 430` в разных местах `modals.css`) и переопределяют друг друга.

### 4.4 Чем `390×844` отличается от `1440×900`

| Аспект | `390×844` (мобильный) | `1440×900` (десктоп) |
|---|---|---|
| `--header-h` | `56px + safe-top` | `56px + safe-top` |
| `--canvas-size` | `min(390px, 844 - 56 - 12 = 776px) = 390px` | `min(600px, 900 - 56 - 48 = 796px, 1440 - 180 = 1260px) = 600px` |
| Шапка | `filtersToggle` видна; `toolbar` — выпадающая панель под шапкой, `wordsToggle` скрыт; `wordsPanel` всегда развёрнут внутри toolbar; brand-name скрыт; stats label скрыт; filters icon-only; компактные вкладки | Горизонтальный toolbar в шапке; `filtersToggle` скрыт; `wordsToggle` видим, `wordsPanel` — popup справа под шапкой; attribution fixed под шапкой; бренд и подписи видны |
| Лента | `#feed` / `#communityFeed` высота `788px` (community — `748px` из-за фильтров 40px); карточка выровнена вверх (`padding-top: 6px`); канвас 390×390 | Лента 844px; канвас 600×600 по центру; вокруг есть место под вертикальный rail |
| Rails | `.action-rail` и `.card-rail` — grid 3×54px внизу справа, 2 ряда кнопок; подписи 8px; на `max-height: 640` подписи скрываются | Вертикальный rail справа от канваса, кнопки 58×60, иконки 46px |
| Canvas tools | Под канвасом слева; seed pill и lines toggle компактнее; в landscape — слева вертикально | Под канвасом слева, привязаны к геометрии `--canvas-size`; seed pill шире |
| Сообщения | Одна колонка; sidebar и chat переключаются классом `.chat-open`; `messagesBack` видна; при выборе пира пушится history-слой; свайп вправо закрывает чат; `messages-msg-line` до 84%, мем min-width 160px; textarea 13px | Двухколоночная сетка `minmax(300px, 360px) 1fr`; chat и sidebar видны одновременно; `messagesBack` скрыта; history-слой не пушится; bubble до 76%/540px; мем min-width 190px; textarea 12px |
| Комментарии | Нижний полноширинный шит `max-height: min(78dvh, 640px)`, скруглён только сверху | Правый нижний шит 390px, `right: 22px; bottom: 22px`, `max-height: min(78vh, 680px)`, скруглён со всех сторон |
| Настройки | Открываются как fixed-панель поверх ленты; `pointerdown` вне `#topbar` закрывает | Панель слов открывается popup; фильтры-toggle нет |
| Safe-area | Активно влияет на шапку, rails, seed pill, messages, overlays | Обычно `env()` = 0, значения не влияют |
| Клавиатура | Enter в сообщениях не отправляет, только перенос строки | Enter отправляет сообщение |
| Скролл | Нативный touch-скролл + scroll-snap; свайпы вкладок | Колесо мыши перехватывается и переводится в шаговую навигацию; свайпы вкладок работают только на touch-устройствах |

### 4.5 Иконки `www/icons/`

Размеры — размер файла в байтах из метаданных; PNG-содержимое не читалось. В интерфейсе все `.ui-icon` отображаются через CSS `width/height: 26px` (в rail-круге 46px, в preview-actions — 18px) с `object-fit: contain` и `mix-blend-mode: screen`.

| Файл | Байт | Назначение / использование |
|---|---:|---|
| `close.png` | 1045 | Закрытие диалогов `share/stats/dict`, комментариев, `imageOverlay`, `memePreviewOverlay`; кнопки с текстом «Закрыть»/«Готово» |
| `comments.png` | 736 | Кнопка «Комменты» в `.card-rail` находок (`RAIL_ICONS.comment`) |
| `down.png` | 662 | **Не найден в `www`** (ни HTML, ни JS, ни CSS) |
| `download.png` | 608 | Скачать PNG: action-rail генератора, card-rail находок, preview-actions |
| `friends.png` | 1426 | **Не найден в `www`** |
| `inmsg.png` | 1040 | **Не найден в `www`** |
| `like.png` | 889 | Активный лайк: генератор, фильтр лайкнутых, карточка находок, preview |
| `like_empty.png` | 756 | Неактивный лайк: генератор, фильтр, находки, preview |
| `settings.png` | 1656 | Кнопка `#filtersToggle` «Настройки» |
| `share.png` | 842 | Поделиться: генератор, находки, preview |
| `stats.png` | 1034 | Кнопка `#statsButton` «Стата» |
| `up.png` | 582 | **Не найден в `www`** |
| `update.png` | 1023 | Кнопка «Случайный» в генераторе |
| `upload.png` | 562 | Кнопка «Опубликовать» в генераторе |

Итого: 13 PNG; 4 (`up.png`, `down.png`, `friends.png`, `inmsg.png`) не используются в веб-части. В `www/` нет app-иконки 1024×1024, manifest или favicon-файла: в `index.html` стоит `<link rel="icon" href="data:,">`. Launcher-иконка Android в `android/` не проверялась по условию задачи.

### 4.6 Inline SVG, эмодзи и текст вместо иконок

Inline SVG есть **только в `index.html`**, всего 7 штук; в JS `createElementNS`/`<svg>` не используются:

1. Шеврон выпадающего списка `#textSourceSelect` (`path d="m6 9 6 6 6-6"`).
2. Шеврон `#wordsTopSelect`.
3. Шеврон `#wordsBottomSelect`.
4. Шеврон `#backgroundModeSelect`.
5. Иконка книги у `#dictButton` (2 path).
6. Сердце в `#emptyState` (1 path).
7. Карандаш у `#seedPill` (1 path).

При этом в CSS остались правила `.tool-button svg`, `.rail-button svg`, `.rail-button.liked svg`, но динамические rail-кнопки используют `<img>`, а не SVG — эти правила фактически не участвуют в отрисовке rails.

Эмодзи/текстовые символы вместо иконок:

- `😀` — переключатель эмодзи в сообщениях;
- `➤` — отправить текст;
- `← Назад` — возврат к контактам;
- `🔒 E2EE`, `🔒 Расшифровка…`, `🔒 Нет связи…`, `🔒 Не удалось расшифровать…` — статусы E2EE;
- `💬` — пустой чат и заголовок комментариев;
- `✕` — закрытие caption/reply bar;
- `↩` — ответ на сообщение;
- `♥` — дабл-тап сердце, лайк комментария;
- `✎` — редактирование подписи OP;
- `😂 💀 🔥 ❤️ 🗿 🤡 😭 👍 🤯 👀 🍌 👽` — `EMOJI_LIST` для быстрых эмодзи и реакций;
- `B` + `ВАВИЛОН` — бренд-марка текстом;
- счётчики/бейджи — только текст (`0`, `1`, `99+`, `0/140`, `N/1000`).

---

## 5. Жёсткий контракт «DOM ↔ JS» и инварианты

### 5.1 Все `id`, которые обязаны существовать

`dom.js` кэширует элементы при импорте модуля; если `id` исчезнет, соответствующий элемент станет `null` и логика сломается. Обязательные `id` по группам:

- **Каркас**: `app`, `topbar`, `statsButton`, `filtersToggle`, `toolbar`, `feed`, `communityFeed`, `messagesPage`, `communityFilters`, `toast`, `emptyState`, `emptyDisableLiked`, `seedPill`, `seedLabel`.
- **Вкладки/шапка**: `messagesTabBadge`, `statsButton`, `filtersToggle`.
- **Настройки**: `textSourceSelect`, `wordsToggle`, `wordsPanel`, `wordsTopSelect`, `wordsBottomSelect`, `grammarNamesToggle`, `grammarNamesCheckbox`, `backgroundModeSelect`, `dictButton`, `likedFilter`, `likedFilterIcon`.
- **Генератор**: `likeButton`, `likeIcon`, `likeCount`, `publishButton`, `shareButton`, `downloadButton`, `randomButton`, `canvasTools`, `seedPill`, `seedLabel`.
- **Диалоги**:
  - `seedDialog`, `seedForm`, `seedInput`, `seedError`, `seedCancel`, `seedDialogTitle`;
  - `shareDialog`, `shareDialogTitle`, `shareSeedCode`, `directShareContact`, `directShareUid`, `directShareError`, `directShareSend`, `shareCopySeed`, `shareCopyUrl`, `shareNative`, `shareClose`;
  - `statsDialog`, `statsDialogTitle`, `statsSource`, `statsTabMine`, `statsTabWorld`, `statsMinePanel`, `statsWorldPanel`, `statsProfileTag`, `statsNicknameInput`, `statsNicknameSave`, `statsNicknameError`, `statsContent`, `statsWorldStatus`, `statsWorldRefresh`, `statsWorldContent`, `statsReset`, `statsClose`;
  - `dictDialog`, `dictDialogTitle`, `dictInfo`, `dictFile`, `dictReset`, `dictClose`.
- **Caption**: `captionOverlay`, `captionPanel`, `captionTitle`, `captionClose`, `captionForm`, `captionInput`, `captionCount`, `captionError`, `captionCancel`, `captionSubmit`.
- **Комментарии**: `commentsBackdrop`, `commentsSheet`, `commentsClose`, `commentsList`, `commentsEmpty`, `commentsCountLabel`, `replyBar`, `replyBarText`, `replyCancel`, `commentForm`, `commentInput`, `commentSend`.
- **Image overlay**: `imageOverlay`, `overlayImage`, `overlayClose`, `overlayHint`.
- **Meme preview**: `memePreviewOverlay`, `memePreviewPanel`, `memePreviewBadge`, `memePreviewSeed`, `memePreviewCanvas`, `memePreviewClose`, `memePreviewHint`, `memePreviewLike`, `memePreviewLikeIcon`, `memePreviewDownload`, `memePreviewShare`.
- **Сообщения**: `messagesMyUid`, `messagesCopyUid`, `messagesShareUid`, `messagesContactForm`, `messagesContactUid`, `messagesContactName`, `messagesListCount`, `messagesContactList`, `messagesContactsEmpty`, `messagesChatEmpty`, `messagesChatPanel`, `messagesChatName`, `messagesChatUid`, `messagesE2eeBadge`, `messagesChatBlock`, `messagesChatAddContact`, `messagesBack`, `messagesThread`, `messagesBlockedBanner`, `messagesUnblockBtn`, `messagesKeyNotice`, `messagesReplyBar`, `messagesReplyBarText`, `messagesReplyCancel`, `messagesEmojiQuick`, `messagesEmojiToggle`, `messagesSendMeme`, `messagesTextInput`, `messagesCharCount`, `messagesTextSend`.

### 5.2 Data-атрибуты

Статические:

- `data-tab` ∈ `generator | community | messages`;
- `data-mode` ∈ `babylon | letters | dict`;
- `data-community-sort` ∈ `new | old | likes`;
- `data-community-period` ∈ `all | week | today`;
- `data-lines` ∈ `both | top | bottom`.

Динамические/внутренние:

- `.card[data-seed]`;
- `.community-card[data-meme-id]`;
- `.messages-msg-row[data-msg-id]` — используется для поиска и скролла к цитате;
- `canvas[data-render-key]`, `[data-pending-key]`, `[data-photo-url]` — контракт перерисовки/онлайн-фото;
- `captionOverlay[data-bound="1"]`, `memePreviewOverlay[data-bound="1"]` — защита от повторной привязки обработчиков;
- `.emoji-item[data-emoji-id]`, `[data-emoji-char]`.

### 5.3 CSS-классы состояний и контейнерные правила

- `[hidden] { display: none !important; }` — критично: почти все переключения JS идут через `.hidden = true/false`.
- Состояния `#app`: `.filters-open`, `.words-open`, `.is-empty`, `.is-community`, `.is-messages`.
- Вкладки/сегменты: `.active` + `aria-selected` / `aria-checked`.
- Кнопки: `#likedFilter.active`/`aria-pressed`, `.rail-button.liked`, `.rail-button.pop`, `.messages-block-btn[aria-pressed="true"]`, `.comment-like-button.liked`, `.meme-preview-action.liked`.
- Состояния загрузки/ошибок: `.meme-canvas.pending`, `.community-empty`, `.messages-thread-state`, `.messages-empty-hint`, `.stats-empty`, `.comments-empty`, `.toast.show`.
- Сообщения: `.messages-page.chat-open`, `.messages-contact-item.unread/.blocked/.active`, `.messages-msg-row.outgoing/.highlighted`, `.messages-reply-btn.active`, `.messages-text-locked`, `.messages-text-retry` (класс есть, CSS нет), `.messages-emoji-quick.blocked` (CSS есть, JS не ставит).
- Комментарии: `.comment-item.is-reply`, `.comment-item.is-orphan-reply` (CSS для orphan нет), `.comment-like-button.liked`.
- Статистика: `.stats-tab.active`, `.stats-top-row.is-me`.
- Ошибки/валидация: `.invalid` на `#seedInput`, `#statsNicknameInput`; `.field-error`, `.stats-profile-error`.
- Контейнеры, на которые опирается CSS/JS:
  - `.feed` и `.card` — геометрия скролла;
  - `.canvas-shell` / `.meme-canvas` — канвас;
  - `.card-stage` / `.card-rail` / `.action-rail` — позиционирование рельсов;
  - `.community-filters` — высота 40px и отступ `.is-community #communityFeed`;
  - `.messages-page`, `.messages-sidebar`, `.messages-chat`, `.messages-thread`, `.messages-composer`;
  - `dialog`, `.caption-overlay`, `.comments-sheet`, `.image-overlay`, `.meme-preview-overlay`.

### 5.4 Геометрия 5-карточного окна и скролл-инварианты

Нельзя ломать следующие правила:

1. **`feed.clientHeight` = высота одной карточки.**  
   `.feed` фиксирован от `top: var(--header-h)` до низа, `.card` имеет `height: 100%`. Индексация идёт как `Math.round(feed.scrollTop / feedHeight())`. Любые padding/margin/gap/border у `.feed`, `.card`, `scroll-snap-align`, `scroll-snap-stop`, `overflow-anchor`, `scroll-padding` могут сдвинуть расчёт активной карточки.

2. **Sentinel'ы.**  
   `topSentinel` и `bottomSentinel` — 1×1px с отрицательными margin (`-1px`), чтобы не добавлять высоту в scroll-контейнер. Они обязательны для `IntersectionObserver`; `syncDom()` заменяет содержимое `#feed` через `replaceChildren` с этими sentinel'ами.

3. **Активная карточка в позиции 2.**  
   При `resetFeed` создаётся окно `-2..2`, `state.activeIndex = 2`. При `onlyLiked` окно строится вокруг стартового liked seed.

4. **`finalizeWindow`.**  
   - удаляет карточки дальше ±2;
   - при необходимости удаляет спереди и добавляет новые;
   - компенсирует `scrollTop` на `(addedFront - removedFront) * height`;
   - на время компенсации выставляет `state.isAdjustingScroll = true`, снимает `scrollSnapType = "none"` и возвращает snap в RAF;
   - `scroll`/`scrollend`/IO/`stepFeed`/`scheduleSettle` обязаны игнорировать события при `isAdjustingScroll`.

5. **`feedIsInactive()`.**  
   Возвращает `true`, если `activeTab !== "generator"` или `feed.hidden` или `feed.clientHeight < 10`. Это защита от отката на −2 при уходе с вкладки. Нельзя убирать проверки `feedIsInactive()` из scroll/IO/finalize.

6. **Возврат на вкладку.**  
   `handleFeedTabShown()` обязан выставить `scrollTop = activeIndex * feedHeight()` до снятия `isAdjustingScroll`, затем сфокусировать `feed`.

7. **Wheel/step.**  
   `stepFeed` использует `feed.scrollTo({ top: targetIndex * height, behavior: "auto" })`, lock 350 мс. При добавлении карточки спереди корректирует `scrollTop` на `+height`.

8. **Resize.**  
   Через 140 мс после `resize` выставляется `feed.scrollTop = state.activeIndex * feedHeight()`. Если менять высоту шапки/отступы, нужно менять `--header-h` и синхронно пересчитывать геометрию.

9. **Community.**  
   `communityFeed` использует ту же формулу `Math.round(scrollTop / communityHeight())`, но без 5-карточного окна. `.is-community #communityFeed` должен оставаться согласованным с высотой `#communityFilters` (`40px`); иначе шаг по карточкам собьётся.

10. **Breakpoints и JS.**  
    `768px`/`769px` зашиты и в CSS, и в JS (`messages.js`, `main.js`). Если менять мобильный брейкпоинт, нужно менять:
    - `isMobileChatLayout()` (`max-width: 768px`);
    - `handleMessagesTextKeydown` (`min-width: 769px`);
    - свайп-закрытие чата (`window.innerWidth <= 768`);
    - CSS-медиазапросы.

### 5.5 Безопасность и запрет `innerHTML`

Проверка по `www/js/**/*.js`: вхождений `innerHTML`, `insertAdjacentHTML`, `document.write`, `outerHTML` нет. Весь пользовательский контент (подписи, имена, комментарии, сообщения, UID, ошибки) выводится через:

- `textContent`;
- `document.createElement`;
- `setAttribute`;
- `value` для полей ввода;
- canvas-отрисовку для текста мема.

При редизайне это нужно сохранить: любые шаблоны с интерполяцией пользовательских строк в HTML недопустимы по инварианту `docs/lore/03_invariants_and_rules.md`.

### 5.6 Прочие важные связи

- `setRailIcon(button, src)` ищет `button.querySelector(".rail-icon img")` — структура `.rail-button > .rail-icon > img.ui-icon` обязательна для лайка.
- `feedObserver` наблюдает именно `topSentinel` и `bottomSentinel`.
- `attachDoubleTapLike` для ленты проверяет `target.closest(".card")` и сравнивает `active.el === card`; для сообщества — по `.card-stage`.
- `#communityFilters` и `#communityFeed` связаны CSS-классом `.is-community`.
- `#messagesPage.chat-open` управляет показом чата на мобильном; JS также добавляет/удаляет его в `selectMessagesPeer`/`showMessagesList`.
- `document.title` живого генератора переписывается в `Seed #… — Вавилон мемов`.
- `openStatsDialog` ожидает нативный `<dialog>` и `uiActions.openDialog`.

---

## 6. Итоговый чеклист: «Что уже есть vs Что нужно доделать / учесть при редизайне»

### 6.1 Уже есть и должно остаться

- [x] Трёхвкладочная структура `generator / community / messages` с классами `is-community`, `is-messages`, `hidden` и корректным переключением.
- [x] Бесконечная лента генератора с 5-карточным окном, scroll-snap, колесом, клавиатурой, touch-скроллом, дабл-тапом-лайком и стабилизацией скролла через `isAdjustingScroll`.
- [x] Все настройки генератора: режимы текста, источник текста, количество слов в строках, строки «верх/низ», фон, импорт/сброс словаря, фильтр «только лайкнутые» и снимки лайков.
- [x] Публикация в «Находки» с антидублем, подписью, OP-редактированием подписи, лайками, комментариями, шарингом и скачиванием PNG.
- [x] Комментарии с корнями/ответами, цитатой ответа, лайками, пустыми состояниями и ошибками загрузки.
- [x] Сообщения: UID-профиль, копирование/шаринг UID, контакты, непрочитанные и бейдж вкладки, direct share из диалога шаринга, E2EE-текст, эмодзи, отправка текущего мема, ответы, реакции, блокировка, предупреждения о ключе.
- [x] Просмотр мема из сообщений (`memePreviewOverlay`) с лайком, PNG, шарингом и свайп-закрытием.
- [x] Статистика: локальная сводка, ник, глобальные показатели, категории, топ-15, cooldown обновления.
- [x] Иерархия `backButton` для Android, веб-слои истории для caption/чата/превью, Escape-закрытие, двойной Back для выхода.
- [x] Safe-area (`env(safe-area-inset-*)`), `100dvh`, `viewport-fit=cover`, настройка `StatusBar` на native.
- [x] Базовая доступность: `role="tablist"`, `role="radiogroup"`, `aria-selected`, `aria-checked`, `aria-pressed`, `aria-expanded`, `aria-live`, подписи у большинства кнопок.
- [x] Безопасный рендер пользовательского текста без `innerHTML`.

### 6.2 Что нужно доделать и учесть при редизайне

#### Дизайн-система и визуал

- [ ] Ввести единые токены для цветов, отступов, радиусов, теней, типографики и z-index: сейчас есть только 9 CSS-переменных, остальное захардкожено.
- [ ] Убрать «микрошрифты» 8–10px и слишком мелкие touch-targets: в комментариях, контактах, шапке сообщений и dialog mini-кнопках много кнопок высотой 22–38px вместо 44px.
- [ ] Заменить/дополнить PNG-иконки единым SVG-набором: текущие PNG — 562–1656 байт, с `mix-blend-mode: screen`, из-за чего они зависят от тёмного фона; 4 иконки (`up/down/friends/inmsg`) вообще не используются.
- [ ] Убрать смесь эмодзи и текстовых символов (`↩`, `✕`, `➤`, `😀`, `♥`, `✎`) там, где нужен предсказуемый вид на разных платформах.
- [ ] Добавить нормальную favicon/app-иконку и manifest, если требуется PWA/установка; сейчас `link rel="icon"` пустой. Launcher-иконка 1024×1024 в `www/` отсутствует и в этом аудите не проверялась (из-за запрета на `android/`).
- [ ] Добавить `prefers-reduced-motion`, `focus-visible`, `color-scheme` и продумать контраст серых текстов (`#777782` на `#0e0e12` и подобные пары выглядят рискованно).
- [ ] Почистить мёртвый/устаревший CSS: `.inbox-*`, `.inline-badge`, `.uid-row`, `.section-head`, `.rail-compact`, `.rail-button svg`, `.messages-emoji-quick.blocked`; добавить стили для `.messages-text-retry` и `.emoji-item.active` или убрать эти состояния.

#### Навигация и слои

- [ ] Решить, должен ли браузерный Back защищать **все** слои, а не только caption/чат/превью. Сейчас диалоги, комментарии, `imageOverlay`, `wordsPanel`, `filters` не добавляют запись истории; на web Back может уйти со страницы.
- [ ] Для `imageOverlay` добавить закрытие по фону/Escape и focus management; сейчас только кнопка и native-back.
- [ ] Для `captionOverlay`, `memePreviewOverlay`, `commentsSheet` и `imageOverlay` продумать focus trap/inert фона: нативные `<dialog>` это делают, кастомные `role="dialog" aria-modal="true"` — нет. У `commentsSheet` и `imageOverlay` нет даже `role="dialog"`.
- [ ] Добавить roving focus/стрелки для `role="tablist"` и `role="radiogroup"` (вкладки и сегменты сейчас переключаются только кликом/тапом).
- [ ] Учитывать, что `<dialog>` — top layer: тост с `z-index: 120` может оказаться под backdrop/диалогом; стоит либо поднимать тост, либо рендерить его внутри активного слоя.
- [ ] Проверить порядок закрытия: `closeTopLayer` закрывает `imageOverlay` раньше `captionOverlay`, хотя у caption `z-index` выше; Escape не закрывает `imageOverlay` и `wordsPanel`.

#### Мобильный UX и адаптивность

- [ ] На `390×844` интерфейс помещается, но плотный: в шапке чата одновременно имя, UID, E2EE-бейдж, «Заблокировать» и «+ В контакты»; на узких экранах это легко переполняется. Нужно продумать overflow/меню действий.
- [ ] На мобильном `wordsPanel` всегда развёрнут внутри toolbar, тогда как на десктопе это popup; при открытых настройках панель занимает заметную часть экрана. Стоит унифицировать поведение или сделать сворачиваемый блок.
- [ ] Нет обработки экранной клавиатуры через `visualViewport`/insets: при открытии клавиатуры в чате/комментариях/подписи composer или нижний шит может быть перекрыт, особенно на Android WebView.
- [ ] Нижние rails (`action-rail`/`card-rail`) и `canvas-tools` на коротких экранах и в landscape могут сближаться; нужна проверка на `390×667`, `844×390` и `320×568`.
- [ ] Safe-area применена не ко всем контейнерам: у `.empty-state` и `.feed` нет боковых отступов под вырезы, хотя канвас ограничен `--canvas-size`; стоит проверить landscape с вырезом.
- [ ] Учитывать, что `filters-toggle` при `<=430px` скрывает текст через `font-size: 0`, а `stats-label` — через `display: none`; у иконочной кнопки статистики доступное имя может зависеть от `title`. Лучше явные `aria-label`.

#### Сообщения, контакты, доступность

- [ ] Контактный элемент — `div[role="button"]` с вложенными `<button>` (переименовать/удалить/+ в контакты). Это вложенная интерактивность и риск двойного срабатывания с клавиатуры; лучше разделить строку и действия.
- [ ] Переименование/удаление/блокировка используют `window.prompt`/`window.confirm` — выглядят чужеродно и не стилизуются; заменить на собственные диалоги/шиты.
- [ ] Нет явного индикатора «сообщение доставлено/прочитано», статуса отправки, а также постоянного индикатора смены ключа (сейчас только тост).
- [ ] Кнопка «Мем» отправляет текущий активный мем генератора без превью/подписи — пользователь может не понимать, что именно уйдёт.
- [ ] `.messages-text-retry` имеет `role="button"` и `tabindex=0`, но не имеет визуального стиля; `.emoji-item.active` не подсвечивается.
- [ ] `aria-live="polite"` на всей ленте сообщений при полном `replaceChildren()` может заставлять скринридер перечитывать всю переписку; лучше announce только новых сообщений.
- [ ] `messagesThread` и `commentsList` не имеют явной загрузки-скелетона; только текстовые заглушки.
- [ ] На мобильном Enter в поле сообщения не отправляет (это осознанно), но стоит визуально объяснить поведение или дать кнопку отправки с понятным состоянием.

#### Генератор и «Находки»

- [ ] У карточки генератора нет DOM-подписей/описаний: доступное имя — только seed. Для доступности и SEO/шеринга стоит давать текстовое описание мема или `aria-label` с подписями.
- [ ] Онлайн-фон не имеет явного loading/error/retry-состояния: `.pending` снимается после первого рендера, а фото догружается без индикатора; при ошибке остаётся коллаж-заглушка без объяснения.
- [ ] Ошибка загрузки «Находок» превращается в то же пустое состояние, что и «нет мемов»; нужно различать пустоту и сетевую ошибку.
- [ ] В карточке находки не показываются автор, метка OP (кроме иконки редактирования), просмотры и дата; если это нужно продукту, предусмотреть места в новой вёрстке.
- [ ] Нет пагинации/подгрузки «Находок» (фиксированные 30 записей); при редизайне стоит заложить место под load-more/бесконечную ленту.
- [ ] Счётчик лайков в генераторе показывает `1/0` (личный статус), а не общее число — это стоит явно обозначить в UI, чтобы не путать с community-лайками.
- [ ] В `stats.js` сетка `.stats-top-counts` рассчитана на 4 колонки, а выводит 3 метрики; визуально остаётся пустая ячейка.
- [ ] `MAX_CAPTION_CHARS = 120` (подпись, рисуемая на меме) и `CAPTION_MAX = 140` (пользовательская подпись публикации) — два разных лимита; в новом UI нужно не перепутать их и явно показывать лимит 140 только для поля публикации.

#### Нативные и платформенные детали

- [ ] На web и native отличаются правила истории и закрытия; при редизайне нужно сохранить `backButton`-иерархию и не сломать `historyNav` для трёх слоёв.
- [ ] `StatusBar` настраивается только на native и только в `setupStatusBar`; при смене темы/цвета шапки нужно синхронно менять `theme-color`, `--header-bg` и цвет StatusBar.
- [ ] В `www/` нет ресурса app-иконки 1024×1024; если редизайн включает брендинг, нужно отдельно проверить/обновить launcher-иконки в `android/` (в этом аудите не проверялось).
- [ ] Стоит проверить поведение `window.confirm`/`prompt` в WebView Android и заменить их, если они выглядят неконсистентно.
