# ElectroLens — AI распознавание электротоваров

Мобильное PWA-приложение:
1. пользователь фотографирует электротовар;
2. AI анализирует видимые надписи, форму, клеммы и тип устройства;
3. показывает назначение и основные характеристики;
4. отдельно ищет точное или ближайшее техническое совпадение только на `fega-schmitt.de`;
5. на телефоне/планшете приложение можно установить на главный экран;
6. в установленном PWA кнопка «Установить приложение» скрывается автоматически.

## Почему проект состоит из двух частей

GitHub Pages — статический хостинг. Нельзя класть `OPENAI_API_KEY` в `app.js`: любой посетитель сможет его увидеть.

Поэтому:
- `/` — frontend для GitHub Pages;
- `/cloudflare-worker/worker.js` — backend для Cloudflare Workers;
- API-ключ хранится только в секрете Worker.

## 1. Развернуть frontend на GitHub Pages

Создай новый GitHub repository и загрузи в корень:
- `index.html`
- `styles.css`
- `app.js`
- `config.js`
- `manifest.webmanifest`
- `sw.js`
- папку `icons`
- `.nojekyll`

GitHub:
`Settings → Pages → Build and deployment → Deploy from a branch → main / root`

После этого получится адрес примерно:
`https://YOUR-USER.github.io/REPOSITORY/`

## 2. Создать Cloudflare Worker

Самый простой вариант:
1. Cloudflare Dashboard → Workers & Pages → Create Worker.
2. Вставь содержимое `cloudflare-worker/worker.js`.
3. Settings → Variables and Secrets.
4. Создай **Secret**:
   - `OPENAI_API_KEY` = твой OpenAI API key.
5. Создай обычную переменную:
   - `OPENAI_MODEL` = `gpt-5.6-terra`
   - `ALLOWED_ORIGIN` = точный origin GitHub Pages, например `https://YOUR-USER.github.io`
6. Deploy.

Можно использовать Wrangler:
```bash
cd cloudflare-worker
npx wrangler secret put OPENAI_API_KEY
npx wrangler deploy
```

## 3. Соединить GitHub Pages с Worker

Открой `config.js` и замени:
```js
API_BASE_URL: "PASTE_YOUR_WORKER_URL_HERE"
```

на:
```js
API_BASE_URL: "https://electrolens-api.YOUR-SUBDOMAIN.workers.dev"
```

Сохрани/commit.

## 4. Установка на телефон / планшет

### Android / Chrome
На веб-версии будет кнопка **«Установить приложение»**. Если браузер уже разрешил PWA-install, откроется системное окно установки.

### iPhone / iPad
Safari не всегда даёт программное окно установки. Кнопка покажет инструкцию:
`Поделиться → На экран Домой → Добавить`.

После запуска установленной версии:
- интерфейс работает в standalone-режиме;
- кнопка «Установить приложение» скрывается;
- оболочка приложения кэшируется;
- для AI-распознавания всё равно нужен интернет.

## Как AI сопоставляет товар

Совпадение не требует одинаковой фотографии или ракурса. В prompt заложены:
- производитель;
- модель / серия;
- EAN / артикул, если виден;
- надписи;
- количество полюсов и клемм;
- форм-фактор / DIN;
- номинальное напряжение и ток, только если они действительно видимы или модель точно определена;
- функциональный тип устройства.

Второй AI-запрос использует web-search, разрешённый только для домена `fega-schmitt.de`.

## Ограничения MVP

- Это не официальный продукт FEGA & Schmitt.
- Закрытые страницы B2B-shop могут требовать логин. В таком случае AI использует доступные публичные страницы/каталоги и сообщает, если точное совпадение подтвердить нельзя.
- Одна фотография не гарантирует точную модель. Для сложных устройств следующий хороший шаг — добавить режим 2–4 фото: фронт + бок + задняя часть + маркировка.
- Для публичного приложения желательно добавить rate limiting / Cloudflare Turnstile, чтобы посторонние не расходовали API-бюджет.
- Любые электротехнические характеристики перед заказом и монтажом нужно сверять с маркировкой и документацией производителя.

## Структура

```text
electrolens_fega_ai/
├── index.html
├── styles.css
├── app.js
├── config.js
├── manifest.webmanifest
├── sw.js
├── .nojekyll
├── icons/
│   ├── icon-192.png
│   └── icon-512.png
└── cloudflare-worker/
    ├── worker.js
    └── wrangler.toml
```
