# Запуск проекта (пошагово) + демо БД банка

Этот репозиторий уже содержит **PostgreSQL демо‑БД банка** по ТЗ: ~100k клиентов, регионы/города РК, филиалы, сегменты клиентов, текущие счета и остатки, карты и операции, мобильный банкинг, кредиты/платежи, депозиты/движения.

Данные создаются автоматически при старте Postgres через SQL‑инициализацию:
`docker/db/init/001_bank_schema.sql` + `docker/db/init/002_bank_seed.sql`.

## 0) Требования

- Docker Desktop (Windows/Mac) или Docker Engine (Linux)
- Для локального UI (если хочешь именно твою кастомизацию): Node.js 18+ и pnpm (или npm)

---

## 1) Быстрый старт (рекомендовано): backend в Docker + UI локально

### 1.1 Подготовка env и config

1) Перейди в папку `docker/`.
2) Скопируй env:

```bash
cp .env.example .env
```

3) Открой `docker/.env` и заполни минимум:

- `OPENAI_API_KEY=...`
- `USER_UUID=...` (UUID v4)

Команда для генерации UUID (любой вариант):

**PowerShell:**
```powershell
[guid]::NewGuid().ToString()
```

**Linux/Mac:**
```bash
python - << 'PY'
import uuid
print(uuid.uuid4())
PY
```

4) Скопируй конфиг AI‑сервиса:

```bash
cp config.example.yaml config.yaml
```

> `docker/config.yaml` будет использоваться контейнером `wren-ai-service`.

### 1.2 Запуск backend сервисов (включая Postgres c демо‑БД)

Из папки `docker/`:

```bash
docker compose -f docker-compose.yaml up -d postgres qdrant bootstrap wren-engine ibis-server wren-ai-service
```

Проверка Postgres:

```bash
docker compose -f docker-compose.yaml ps
```

Postgres поднимется на `localhost:5432`:

- host: `localhost`
- port: `5432`
- db: `demo`
- user: `demo`
- password: `demo`

### 1.3 Запуск UI локально (с твоими правками)

Из корня репозитория:

```bash
cd wren-ui
pnpm i
pnpm dev
```

UI откроется на:

- `http://localhost:3000/home`

---

## 2) Подключение Postgres в Wren UI

В UI:

1) **Settings** → **Connections** → **Add connection**
2) Выбери **PostgreSQL**
3) Заполни:

- Host: `localhost` (или `postgres`, если UI тоже в docker‑сети)
- Port: `5432`
- Database: `demo`
- User: `demo`
- Password: `demo`

После подключения Wren увидит схему `bank` и сможет строить SQL/графики.

---

## 3) Схема данных (кратко)

Все таблицы в схеме `bank`:

- `bank.regions`, `bank.cities`, `bank.branches`
- `bank.customers` (segment, age, income_band, risk_score, привязка к филиалу)
- `bank.current_accounts`, `bank.account_balance_snapshot` (остатки по месяцам)
- `bank.cards`, `bank.card_transactions`
- `bank.mobile_sessions`
- `bank.loans`, `bank.loan_payments`
- `bank.deposits`, `bank.deposit_movements`

Готовый view под твой вопрос:

- `bank.v_customer_risk_profile`

---

## 4) Готовые вопросы для проверки (прям копируй в UI)

### 4.1 ТОП‑20 клиентов с самым высоким risk_score (как в ТЗ)

> Покажи топ-20 клиентов с самым высоким risk_score и их характеристики: возраст, регион, income_band, количество кредитов, общий principal и статус кредитов. Построй график сравнения risk_score по клиентам с группировкой по региону.

### 4.2 Кредитный портфель и просрочки

> Сделай дэшборд из 3 графиков: (1) выданный principal по продуктам кредитов, (2) доля статусов кредитов (active/closed/default/restructured), (3) средняя просрочка days_late по регионам.

### 4.3 Депозитный портфель

> Покажи депозитный портфель: сумму депозитов по сегментам клиентов и топ-10 городов по сумме активных депозитов.

### 4.4 Карточные операции

> Сделай 2 графика: количество транзакций по каналам (pos/ecom/atm/p2p) и сумма транзакций по категориям merchant_category за последние 90 дней.

### 4.5 Мобильный банкинг

> Покажи активность мобильного банка: количество сессий по дням за последние 30 дней и распределение device_os.

---

## 5) Что уже поправлено в UI по твоим скринам

- Убрано `Chart Beta` и вспомогательный текст — оставлен только вывод графика.
- Убрана “птичка/лого” и текст `Know more about your data` на пустом экране Home.
