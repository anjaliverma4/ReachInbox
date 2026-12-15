# ReachInbox — Production-Grade Email Scheduler & Dashboard

A full-stack email scheduling service and dashboard built with **TypeScript**, **Express.js**, **BullMQ + Redis**, **PostgreSQL**, **Elasticsearch**, **Ethereal Email (SMTP)**, **Google OAuth 2.0**, **Slack OAuth 2.0**, and **React + Vite + Tailwind CSS**.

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

---

## Prerequisites

- **Node.js** 20+ (tested on Node v26)
- **Docker & Docker Compose** (for PostgreSQL 16, Redis 7 with AOF persistence, and Elasticsearch 8)
- **Google OAuth 2.0 Credentials** (Web application OAuth Client ID & Secret)
- **Slack App OAuth Credentials** (`incoming-webhook` and `chat:write` bot scopes)

---

## Quick Start

### 1. Start Infrastructure (PostgreSQL, Redis, Elasticsearch)
```powershell
docker compose up -d
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` in the repository root and fill in your Google and Slack OAuth credentials:
```powershell
Copy-Item .env.example .env
```

Required OAuth callback URLs to configure in Google Cloud Console & Slack App Dashboard:
- **Google Authorized Redirect URI:** `http://localhost:4000/api/auth/google/callback`
- **Slack OAuth Redirect URL:** `http://localhost:4000/api/integrations/slack/callback`

### 3. Install Dependencies & Run Database Migrations
```powershell
cd backend
npm install
npm run db:migrate
```

```powershell
cd ../frontend
npm install
```

### 4. Start Backend + Worker & Frontend
In terminal 1 (`backend/`):
```powershell
npm run dev
```
In terminal 2 (`frontend/`):
```powershell
npm run dev
```

- **Frontend Dashboard:** http://localhost:5173
- **Backend API & Health Check:** http://localhost:4000/health
- **Live BullMQ Dashboard (Bull Board):** http://localhost:4000/admin/queues

---

## Rate Limiting, Delays, Concurrency & Behavior Under Load

### 1. Minimum Delay Between Individual Email Sends
- Default minimum delay is **2 seconds (`MIN_DELAY_BETWEEN_EMAILS_MS=2000`)**, configurable globally via `.env` and overridden upward per campaign in the Compose form (`Delay between 2 emails`).
- Enforced across parallel workers using a per-sender Redis key (`rl:spacing:<senderId>`) inside the atomic Lua script in [rateLimiterService.ts](backend/src/services/rateLimiterService.ts). If two concurrent workers pick up jobs for the same sender within `minDelayMs`, the second worker reschedules via `job.moveToDelayed(nextAllowedMs, token)` + `DelayedError` without sleeping/blocking a worker slot.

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

### 4. Trade-Offs
- **Redis Lua + `moveToDelayed` vs. BullMQ built-in global limiter:** BullMQ's built-in `limiter` applies globally to a queue, whereas email outreach requires **per-sender** hourly windows plus **global** safety caps and cross-hour FIFO overflow rescheduling. Using an atomic Redis Lua script gives per-sender isolation and exact hour-window alignment across multiple worker instances.
- **UTC hour buckets:** Window keys (`YYYY-MM-DDTHH`) align cleanly to fixed UTC hours with 2-hour Redis TTLs, keeping memory bounded and behavior deterministic.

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

## Real-Time Slack Alerts on Rate-Limit Hit

- Click **Connect Slack** in the dashboard sidebar or header to run the real Slack OAuth v2 flow (`/api/integrations/slack/authorize` -> `/api/integrations/slack/callback`).
- Tokens/webhooks are persisted per user in PostgreSQL (`slack_integrations`).
- The moment a sender hits its hourly limit, `sendSlackRateLimitAlert()` posts a live message to the authorized Slack channel (deduplicated once per sender per hour via `rate_limit_events`).
- **Disconnect / Reconnect:** Every check reads directly from PostgreSQL—unconnected users do not crash (`{ notified: false }`), and connecting/disconnecting takes effect immediately without redeploying.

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
