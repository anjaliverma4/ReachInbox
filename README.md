# ReachInbox — Production-Grade Email Scheduler & Dashboard

A full-stack email scheduling service and dashboard built with **TypeScript**, **Express.js**, **BullMQ + Redis**, **PostgreSQL**, **Elasticsearch**, **Ethereal Email (SMTP)**, **Google OAuth 2.0**, **Slack OAuth 2.0**, and **React + Vite + Tailwind CSS**.

---

## Features Implemented (Mapped to Backend & Frontend)

### Backend (`backend/`)
- **Scheduler (`POST /api/emails/schedule`, [emails.ts](backend/src/routes/emails.ts)):**
  - Accepts JSON payloads or `multipart/form-data` CSV/TXT lead uploads (`multer` + `csv-parse`).
  - Bulk-inserts campaigns and recipient records inside a PostgreSQL transaction (`UNNEST` 500-row chunks) and bulk-enqueues **BullMQ delayed jobs** (`emailQueue.addBulk`)—**zero cron jobs**.
- **Persistence & Idempotency ([emailWorker.ts](backend/src/workers/emailWorker.ts), [docker-compose.yml](docker-compose.yml)):**
  - Redis runs with AOF persistence (`--appendonly yes --appendfsync everysec`) so delayed jobs survive restarts.
  - PostgreSQL stores every email's `scheduled_at`, `status`, `bullmq_job_id`, and `idempotency_key` (`UNIQUE`).
  - `reconcilePendingEmailsOnStartup()` re-enqueues any pending DB rows missing from Redis on boot; worker checks `status === 'sent'` and claims via `WHERE id = $1 AND status != 'sent'` so sent emails are never duplicated.
- **Rate Limiting & Concurrency ([rateLimiterService.ts](backend/src/services/rateLimiterService.ts), [emailWorker.ts](backend/src/workers/emailWorker.ts)):**
  - Configurable BullMQ worker concurrency (`WORKER_CONCURRENCY`).
  - Atomic Redis Lua script (`acquireSendSlot`) enforces **per-sender hourly limits**, **global hourly limits**, and **minimum delay between emails** (`MIN_DELAY_BETWEEN_EMAILS_MS=2000`, i.e., 2 seconds) safely across parallel workers/instances.
  - Overflow jobs are never dropped or permanently failed: `job.moveToDelayed()` + `DelayedError` reschedules them into staggered slots in the next available UTC hour window while preserving FIFO order.
- **Multi-Sender Ethereal SMTP ([etherealService.ts](backend/src/services/etherealService.ts), [senders.ts](backend/src/routes/senders.ts)):**
  - Automatically provisions Ethereal test accounts (`nodemailer.createTestAccount()` with `ETHEREAL_CACHE=false`) and pools `nodemailer` transports per sender.
  - Captures `ethereal_message_id` and `ethereal_preview_url` for every sent email.
- **Elasticsearch Search ([elasticsearchService.ts](backend/src/services/elasticsearchService.ts)):**
  - Indexes emails on schedule, rate-limit reschedule, send, fail, and delete (with startup backfill `syncAllEmailsToElasticsearch()` and Elasticsearch v8 header compatibility).
  - Supports full-text `phrase_prefix`, fuzzy `AUTO`, and wildcard search across `recipientEmail`, `subject`, `body`, and `senderEmail` (with automatic PostgreSQL `ILIKE` fallback if ES is offline).
- **Live BullMQ Dashboard ([bullBoard.ts](backend/src/queues/bullBoard.ts)):**
  - Exposes Bull Board at `/admin/queues` for real-time visibility into `wait`, `active`, `delayed`, `completed`, and `failed` jobs.
- **Real Google OAuth & Live Slack OAuth Alerts ([auth.ts](backend/src/routes/auth.ts), [slack.ts](backend/src/routes/slack.ts), [slackService.ts](backend/src/services/slackService.ts)):**
  - Real Google OAuth 2.0 login issuing HTTP-only JWT session cookies.
  - Real Slack OAuth v2 (`incoming-webhook`, `chat:write`) sending live Slack Block Kit alerts the moment an hourly limit is hit (deduplicated once per sender per UTC hour in `rate_limit_events`), with immediate disconnect/reconnect support without redeploying.

### Frontend (`frontend/`)
- **Google OAuth Login ([LoginPage.tsx](frontend/src/pages/LoginPage.tsx)):** Matches the Figma login screen and routes directly to `/api/auth/google`.
- **Dashboard Shell ([DashboardPage.tsx](frontend/src/pages/DashboardPage.tsx), [Sidebar.tsx](frontend/src/components/Sidebar.tsx), [TopBar.tsx](frontend/src/components/TopBar.tsx)):**
  - Displays user avatar, name, email, and **Logout** in both the sidebar profile menu and top header.
  - Includes **Scheduled** and **Sent** tabs with live counts, status filter, refresh button, **Slack Alerts** (`Connect Slack`, `Test Alert`, `Disconnect`), and link to the **BullMQ Queue Dashboard**.
- **Compose New Email ([ComposeView.tsx](frontend/src/components/ComposeView.tsx), [SendLaterPopover.tsx](frontend/src/components/SendLaterPopover.tsx)):**
  - Select or create multiple Ethereal senders (`From`), type or upload `.csv` / `.txt` recipient lists (`↑ Upload List`) with instant detected email count and chip preview (`3` + `+N`), set **Send Later** date/time presets, **Delay between 2 emails**, **Hourly Limit**, rich-formatting body editor, and file attachment previews.
- **Scheduled & Sent Tables ([EmailList.tsx](frontend/src/components/EmailList.tsx), [EmailDetailModal.tsx](frontend/src/components/EmailDetailModal.tsx)):**
  - Shows loading skeletons, empty states, pagination, status badges (`Scheduled`, `Rate Limited → ...`, `Sent`, `Failed`), cancel action for pending emails, detail modal, and clickable **Preview** links to Ethereal Email.
  - Debounced search bar displaying whether results came from **`Indexed via Elasticsearch`** or PostgreSQL.

---

## Architecture Overview

```
┌───────────────────────────┐        HTTP + Cookies        ┌──────────────────────────────────┐
│  React + Tailwind UI      │ ◄──────────────────────────► │  Express.js API (TypeScript)     │
│  - Google OAuth Login     │                              │  - /api/auth (Google OAuth)      │
│  - Compose & CSV Upload   │                              │  - /api/integrations/slack       │
│  - Scheduled & Sent Tabs  │                              │  - /api/senders (Multi-Sender)   │
│  - Live Search Bar        │                              │  - /api/emails (Schedule/Search) │
└───────────────────────────┘                              │  - /admin/queues (Bull Board)    │
                                                           └────────┬───────────┬─────────────┘
                                                                    │           │
                       ┌────────────────────────────────────────────┘           │
                       ▼                                                        ▼
        ┌──────────────────────────────┐                         ┌──────────────────────────────┐
        │ PostgreSQL 16 (Source Truth) │                         │ Redis 7 (AOF Persistence)    │
        │ - users, slack_integrations  │                         │ - BullMQ delayed jobs        │
        │ - senders, email_campaigns   │                         │ - Atomic Lua rate limiters   │
        │ - emails (idempotency_key)   │                         └──────────────┬───────────────┘
        │ - rate_limit_events          │                                        │
        └──────────────▲───────────────┘                                        ▼
                       │                                         ┌──────────────────────────────┐
                       └─────────────────────────────────────────│ BullMQ Worker (Configurable) │
                                                                 │ - Concurrency & Min Delay    │
                       ┌──────────────────────────────┐          │ - Ethereal SMTP Multi-Sender │
                       │ Elasticsearch 8              │ ◄────────│ - Live Slack Rate-Limit Alert│
                       │ - Full-text email search     │          └──────────────────────────────┘
                       └──────────────────────────────┘
```

### How Scheduling Works
1. User submits recipients, subject, body, start time, delay (`sec`), and hourly limit from the UI or `POST /api/emails/schedule`.
2. Backend validates/deduplicates recipients and persists the campaign + individual email rows (`scheduled_at = startTime + index * delayMs`) in PostgreSQL inside a transaction.
3. Backend bulk-enqueues persistent BullMQ delayed jobs (`delay = Math.max(0, scheduledAt - Date.now())`) with deterministic `jobId = email-<id>` and bulk-indexes the emails into Elasticsearch.
4. When a job's delay elapses, the BullMQ worker checks idempotency (`status !== 'sent'`), acquires an atomic Redis Lua slot, sends via the sender's pooled Ethereal SMTP transport, updates PostgreSQL (`sent_at`, `ethereal_preview_url`), and updates Elasticsearch.

---

## Project Structure

```
.
├── docker-compose.yml          # PostgreSQL 16, Redis 7 (AOF), Elasticsearch 8
├── sample-leads-50.csv         # Sample 50-email CSV for Compose testing
├── backend/
│   ├── src/
│   │   ├── config/env.ts       # Zod-validated environment configuration
│   │   ├── db/                 # PG pool, schema.sql, migrate.ts
│   │   ├── lib/redis.ts        # ioredis client & BullMQ connection options
│   │   ├── middleware/auth.ts  # JWT cookie/Bearer auth middleware
│   │   ├── queues/             # BullMQ emailQueue & Bull Board adapter
│   │   ├── routes/             # auth, slack, senders, emails REST APIs
│   │   ├── services/           # ethereal, elasticsearch, rateLimiter, slack
│   │   ├── workers/            # BullMQ emailWorker & startup reconciliation
│   │   ├── app.ts              # Express app, CORS, /health, routes, Bull Board
│   │   └── server.ts           # Bootstraps ES index, reconciliation, worker, HTTP
│   └── package.json
└── frontend/
    ├── src/
    │   ├── components/         # Sidebar, TopBar, EmailList, ComposeView, UI
    │   ├── context/            # AuthContext, ToastContext
    │   ├── lib/                # api.ts, csvParser.ts
    │   ├── pages/              # LoginPage, DashboardPage
    │   └── types/              # Shared TypeScript interfaces
    ├── vercel.json             # SPA rewrite rules for production deployment
    └── package.json
```

---

## Prerequisites

- **Node.js** 20+ (tested on Node v26)
- **Docker & Docker Compose** (for PostgreSQL 16, Redis 7 with AOF persistence, and Elasticsearch 8)
- **Google OAuth 2.0 Credentials** (Web application OAuth Client ID & Secret)
- **Slack App OAuth Credentials** (`incoming-webhook` and `chat:write` Bot Token Scopes)

---

## Ethereal Email Setup

**No manual Ethereal signup is required.**
- [etherealService.ts](backend/src/services/etherealService.ts) uses `nodemailer.createTestAccount()` (with `ETHEREAL_CACHE=false`) to automatically provision isolated fake SMTP mailboxes (`smtp.ethereal.email:587`) and stores their credentials in PostgreSQL (`senders`).
- A default Ethereal sender is created automatically on your first Google login, and you can create additional senders at any time using **`+ New Ethereal Sender`** (in the sidebar profile menu or Compose `From` selector) or `POST /api/senders`.
- After an email is sent, click **Preview** in the **Sent** tab (or open the email detail modal) to view the captured message on `ethereal.email`.

---

## Environment Variables

Create a root `.env` file (both `backend/` and `docker-compose.yml` read from the root `.env`):

```env
# Server
PORT=4000
NODE_ENV=development
FRONTEND_URL=http://localhost:5173
BACKEND_URL=http://localhost:4000
JWT_SECRET=replace-with-a-long-random-secret

# PostgreSQL (Docker defaults)
POSTGRES_USER=reachinbox
POSTGRES_PASSWORD=reachinbox_pass
POSTGRES_DB=reachinbox_scheduler
POSTGRES_PORT=5432
DATABASE_URL=postgresql://reachinbox:reachinbox_pass@localhost:5432/reachinbox_scheduler

# Redis (Docker defaults)
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=

# Elasticsearch (Docker defaults)
ELASTICSEARCH_URL=http://localhost:9200
ELASTICSEARCH_EMAIL_INDEX=emails

# BullMQ Worker & Rate Limiting
WORKER_CONCURRENCY=5
MIN_DELAY_BETWEEN_EMAILS_MS=2000
MAX_EMAILS_PER_HOUR_PER_SENDER=200
MAX_EMAILS_PER_HOUR_GLOBAL=1000

# Google OAuth 2.0
GOOGLE_CLIENT_ID=your-google-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-google-client-secret
GOOGLE_CALLBACK_URL=http://localhost:4000/api/auth/google/callback

# Slack OAuth 2.0
SLACK_CLIENT_ID=your-slack-client-id
SLACK_CLIENT_SECRET=your-slack-client-secret
SLACK_REDIRECT_URI=http://localhost:4000/api/integrations/slack/callback

# Ethereal SMTP Defaults
ETHEREAL_HOST=smtp.ethereal.email
ETHEREAL_PORT=587
```

*(Optional for separate frontend deployment: set `VITE_API_URL=https://your-backend-url` in `frontend/` build settings.)*

### OAuth Callback URLs to Configure
- **Google Cloud Console:**
  - Authorized JavaScript origins: `http://localhost:5173`, `http://localhost:4000`
  - Authorized redirect URIs: `http://localhost:4000/api/auth/google/callback`
- **Slack App (`api.slack.com/apps` → OAuth & Permissions):**
  - Bot Token Scopes: `incoming-webhook`, `chat:write`
  - Redirect URLs: `http://localhost:4000/api/integrations/slack/callback`

---

## Running Locally

### 1. Start Docker Infrastructure (PostgreSQL, Redis, Elasticsearch)
```powershell
docker compose up -d
```

### 2. Install Backend Dependencies, Migrate DB & Start Express + BullMQ Worker
```powershell
cd backend
npm install
npm run db:migrate
npm run verify:stack   # Optional: confirms Postgres, Redis, and ES are reachable
npm run dev
```

### 3. Install Frontend Dependencies & Start Vite Dev Server
In a second terminal:
```powershell
cd frontend
npm install
npm run dev
```

### Local URLs
- **Frontend Dashboard:** http://localhost:5173
- **Backend API & Health Check:** http://localhost:4000/health
- **Live BullMQ Dashboard (Bull Board):** http://localhost:4000/admin/queues

---

## Rate Limiting, Delays, Concurrency & Behavior Under Load

### 1. Minimum Delay Between Individual Email Sends
- Default minimum delay is **2 seconds (`MIN_DELAY_BETWEEN_EMAILS_MS=2000`)**, configurable via `.env` and adjustable per campaign in Compose (`Delay between 2 emails`).
- Enforced across parallel workers using a per-sender Redis key (`rl:spacing:<senderId>`) inside the atomic Lua script in [rateLimiterService.ts](backend/src/services/rateLimiterService.ts). If concurrent workers pick up jobs for the same sender within `minDelayMs`, the second job is moved via `job.moveToDelayed(nextAllowedMs, token)` + `DelayedError` without blocking a worker thread.

### 2. Hourly Rate Limiting (Per-Sender & Global)
- Configured via `MAX_EMAILS_PER_HOUR_PER_SENDER=200`, `MAX_EMAILS_PER_HOUR_GLOBAL=1000`, per-sender DB overrides, or campaign-level `Hourly Limit`.
- Enforced atomically across multiple workers/instances with Redis Lua counters keyed by UTC hour window (`rl:sender:<senderId>:<YYYY-MM-DDTHH>` and `rl:global:<YYYY-MM-DDTHH>`).
- **Zero drops or permanent failures:** When a limit is reached, counters are **not** incremented. Instead, `reserveOverflowTimestamp()` atomically assigns a staggered slot (`rl:overflow:<senderId>:<hourWindow>`) in the next available hour window (`nextHourStartMs + extraHours * 3600000 + slotOffset`), preserving FIFO order and preventing thundering-herd spikes at the top of the hour.
- PostgreSQL (`emails.status = 'rate_limited'`, updated `scheduled_at`) and Elasticsearch are updated immediately so the dashboard displays the rescheduled send time.

### 3. Behavior Under 1,000+ Concurrent Scheduled Emails
- `POST /api/emails/schedule` inserts campaigns and recipient rows in 500-row PostgreSQL `UNNEST` batches inside a single transaction, bulk-enqueues BullMQ delayed jobs via `emailQueue.addBulk`, and bulk-indexes documents into Elasticsearch via `bulkIndexEmailDocuments`.
- Suppose 1,000 emails are scheduled for the same start time with `Hourly Limit = 200` and `Delay = 2s`:
  - Emails `1..200` dispatch in the current hour window spaced by `>= 2s`.
  - On email `201`, the Redis Lua script detects `senderCount >= 200`, triggers a single deduplicated live Slack alert for that `(sender_id, hour_window)`, and slots emails `201..400` into `Hour +1`, `401..600` into `Hour +2`, `601..800` into `Hour +3`, and `801..1000` into `Hour +4`.

### 4. Trade-Offs & Assumptions
- **Redis Lua + `moveToDelayed` vs. BullMQ built-in global limiter:** BullMQ's built-in `limiter` applies globally to a queue, whereas email outreach requires **per-sender** hourly windows plus **global** safety caps and cross-hour FIFO overflow rescheduling. Using an atomic Redis Lua script gives per-sender isolation and exact hour-window alignment across multiple worker instances.
- **UTC hour buckets:** Window keys (`YYYY-MM-DDTHH`) align cleanly to fixed UTC hours with 2-hour Redis TTLs, keeping memory bounded and behavior deterministic.
- **Elasticsearch optional fallback:** If Elasticsearch is unavailable in a minimal cloud deployment, `GET /api/emails` automatically falls back to PostgreSQL `ILIKE` search so core scheduling and sending continue uninterrupted.

---

## Persistence, Restart Safety & Idempotency (Zero Cron Jobs)

- **No Cron:** All scheduling uses BullMQ delayed jobs (`delay = Math.max(0, scheduledAt - Date.now())`). No `node-cron`, `agenda`, or OS crontab is used anywhere.
- **Survives Server & Container Restarts:**
  - Redis runs with `--appendonly yes` (`appendfsync everysec`), persisting delayed jobs across restarts.
  - PostgreSQL stores every email's `scheduled_at` and `status`. On boot, `reconcilePendingEmailsOnStartup()` in [emailWorker.ts](backend/src/workers/emailWorker.ts) re-enqueues any `scheduled`, `rate_limited`, or `processing` rows missing from Redis at their persisted `scheduled_at`.
- **Idempotency:**
  - Each email row has a unique `idempotency_key` (`ON CONFLICT DO NOTHING`) and deterministic `bullmq_job_id` (`email-<uuid>`).
  - The worker checks `status === 'sent'` before claiming and runs `UPDATE emails SET status = 'processing' ... WHERE id = $1 AND status != 'sent'`, guaranteeing an already-sent email is never sent twice.

---

## Testing & Verification Commands

Run backend unit tests, typechecks, and production builds:
```powershell
cd backend
npm test
npm run typecheck
npm run build
```

Verify live Docker stack connectivity (requires `docker compose up -d`):
```powershell
cd backend
npm run verify:stack
```

Run frontend typecheck and production build:
```powershell
cd frontend
npm run typecheck
npm run build
```
