# Применение патчей (PowerShell)

Если вы **уже запускали проект раньше**, у вас в Docker остаётся volume Postgres.
В этом случае init-скрипты из `docker/db/init` **не выполняются повторно**.

Чтобы обновить структуру демо-таблиц и VIEW (и убрать ошибки вида `No field named social_status`), примените патчи ниже.

## PowerShell

```powershell
cd C:\Users\Admin\Desktop\WrenAI-main\docker

# 1) Запускаем сервисы (если ещё не запущены)
docker compose --env-file .env -f docker-compose.yaml -f docker-compose.local-ui.yaml up -d

# 2) Применяем патч переименования колонок (без удаления volume)
docker compose --env-file .env -f docker-compose.yaml -f docker-compose.local-ui.yaml exec postgres \
  psql -U demo -d demo -f /docker/db/patch/020_rename_customer_columns.sql

# 3) Пересоздаём VIEW с дружественными алиасами (новые + совместимые имена)
docker compose --env-file .env -f docker-compose.yaml -f docker-compose.local-ui.yaml exec postgres \
  psql -U demo -d demo -f /docker/db/patch/010_views_named.sql
```

После этого:
- В UI открой **Modeling → Deploy** (если нужно обновить схему).
- Повтори вопрос/запрос — теперь поле `social_status` будет доступно (как алиас).

## Если хотите «чистый старт»

Если не жалко демо-данных, самый простой вариант — пересоздать базу полностью:

```powershell
cd C:\Users\Admin\Desktop\WrenAI-main\docker

docker compose --env-file .env -f docker-compose.yaml -f docker-compose.local-ui.yaml down -v

docker compose --env-file .env -f docker-compose.yaml -f docker-compose.local-ui.yaml up --build
```
