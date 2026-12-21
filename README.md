# Owaikin Snow Chaos — backend starter

## Что уже реализовано
- Twitch OAuth login (после настройки Twitch app).
- SQLite база пользователей и постоянных балансов.
- Все 9 действий стоят ровно 1 ⭐.
- Списание звезды и создание записи в очереди выполняются одной транзакцией.
- API истории действий.
- Socket.IO событие `action:queued` для будущего OBS overlay.
- Heartbeat начисляет по 1 ⭐ за каждую полную минуту, только когда клиент сообщает, что встроенный Twitch-плеер играет, а Twitch API подтверждает, что канал в эфире.

## Важное ограничение просмотра
Twitch не предоставляет сайту надёжного серверного доказательства, что конкретный зритель действительно смотрит видео. Проверка playback в браузере + проверка live-статуса канала — практическая защита от случайного начисления, но не абсолютная защита от подделки клиента. Для строгого контроля нужны дополнительные правила/модерация.

## Запуск локально
1. Установи Node.js 20 или новее.
2. Скопируй `.env.example` в `.env`.
3. Создай Twitch Developer Application: https://dev.twitch.tv/console/apps
4. В OAuth Redirect URL укажи `http://localhost:3000/auth/twitch/callback`.
5. Заполни `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`, `TWITCH_CHANNEL`, `SESSION_SECRET`, `OBS_TOKEN`.
6. Выполни:
   ```bash
   npm install
   npm start
   ```
7. Открой `http://localhost:3000`.

## API
- `GET /api/health`
- `GET /api/actions`
- `GET /api/me` — авторизация обязательна
- `POST /api/actions/:key/activate` — авторизация обязательна, цена 1 ⭐
- `GET /api/actions/recent`
- `POST /api/watch/heartbeat` — `{ "playing": true }`, авторизация обязательна
- `GET /auth/twitch`

## Что ещё нужно перед публичным запуском
- Подключить текущую страницу сайта к API (заменить демо-баланс).
- Добавить Twitch Embed Player и отправлять heartbeat только в состоянии PLAYING.
- Сделать `overlay.html`, который слушает Socket.IO и проигрывает анимации.
- Для production заменить стандартное express-session memory store на постоянное хранилище сессий, включить HTTPS, настроить резервное копирование SQLite и rate limiting.
- Настроить хостинг и домен. Не публикуй `.env` и никогда не отправляй Twitch Client Secret в браузер.
