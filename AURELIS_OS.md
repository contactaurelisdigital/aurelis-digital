# Aurelis OS

Aurelis OS is Aurelis Digital's internal CRM, sales, and business operations system. It lives in the same codebase as the public Aurelis Digital website and is deployed as part of the same app, mounted at `/admin`.

## Architecture

```
Vite/React SPA (public site, unchanged)  ──┐
React SPA (Aurelis OS, new — /admin/*)   ──┼──►  same index.html / bundle
                                            │
                                            ▼
                                    Express API (server/)
                                            │
                              ┌─────────────┼─────────────┐
                              ▼                            ▼
                       SQLite (better-sqlite3)     SSE push (server/lib/events.ts)
```

- **Public site** (`src/pages.tsx`, `src/components/*`) is untouched except the contact form, which posts to the real API with real validation, loading, error, and success states.
- **Aurelis OS frontend** (`src/admin/*`) is a self-contained React app mounted by `AppShell` (in `src/pages.tsx`) whenever the URL is `/admin` or `/admin/*`. It reuses the existing `NavigationProvider`/router (`src/lib/navigation.tsx`) so there's only one client-side router in the app, but renders its own shell (sidebar/topbar) instead of the public `Navbar`/`Footer`.
- **Backend** (`server/*`) is a small Express app with its own SQLite database, session-cookie auth, and a permission layer that both the API and the client import from a **shared** module (`shared/permissions.ts`, `shared/types.ts`) so the vocabulary of roles/resources/statuses never drifts between frontend and backend.
- **Authorization is enforced server-side only.** The client uses `shared/permissions.ts` purely to decide what to render — every API route re-derives the caller's role from their session and independently checks + scopes the query.
- **Real-time**: every notification-worthy event (new lead, follow-up due, handoff submitted, etc.) is written to the database and, in the same call, pushed live over Server-Sent Events (`GET /api/notifications/stream`) to that user's open tab. A 60-second poll is kept as a fallback for dropped connections or buffering proxies.

In development, `npm run dev` runs the Vite dev server (port 5173) and the API (port 4000) concurrently; Vite proxies `/api/*` to the API. In production, the API serves the built SPA directly (`server/app.ts`) so it's a single process/deployment.

## Roles

Aurelis OS has exactly four roles, defined in `shared/types.ts`:

- **CEO** — complete, unrestricted visibility across every part of the business, including system administration (Team, Audit Logs, Settings).
- **SALES** — leads, cold calls, follow-ups, sales pipeline, meetings, and a redacted commercial view of clients/projects they originated.
- **KNOWLEDGE** — the knowledge base, requirements, and a read-only view of clients/projects/delivery for documentation purposes. No sales data.
- **TECHNICAL** — clients, projects, delivery pipeline, tasks, requirements. No cold-call or sales-activity data.

There is no separate system-admin role — the CEO owns both business oversight and system administration.

### Bootstrap accounts

A brand-new database creates exactly five accounts (`server/db/migrate.ts`), configured via env vars (see `.env.example`) and defaulting to:

| Role | Login | Password |
|---|---|---|
| CEO | `aditya kale` | `aditya@aurelis` |
| CEO | `soham kale` | `soham@aurelis` |
| SALES | `sales` | `sales@aurelis` |
| KNOWLEDGE | `knowledge` | `knowledge@aurelis` |
| TECHNICAL | `technical` | `technical@aurelis` |

This runs exactly once — if the `users` table already has rows, it's a no-op. Accounts are identified by a **login** string, not necessarily an email address (stored in the `email` column, which has no format constraint — just uniqueness). Change every password immediately after first login via the account's Change Password flow.

## Files created

```
shared/types.ts            Domain vocabulary (roles, statuses, sources, payment methods…) shared by client + server
shared/permissions.ts      The ROLE + ASSIGNMENT access matrix, resource list, nav generation

server/env.ts               Env loading/validation, bootstrap account configuration
server/app.ts                Express app wiring (routes, middleware, static SPA serving)
server/index.ts              Process entry point (migrate, cron sweep, listen)
server/db/schema.sql         Full relational schema, incl. `payments`
server/db/index.ts           SQLite connection + schema application
server/db/migrate.ts         Idempotent migration + reference data + bootstrap accounts (zero business data)
server/auth/password.ts      scrypt password hashing
server/auth/session.ts       Session cookie issuing/reading, CSRF cookie
server/auth/middleware.ts    requireAuth / requirePermission / CSRF guard
server/lib/http.ts           Error types, async handler wrapper, zod parsing helpers
server/lib/rateLimit.ts      In-process rate limiter (login, contact form)
server/lib/scope.ts          Row-level SQL scoping + field redaction per role
server/lib/audit.ts          Append-only audit log writer
server/lib/events.ts         In-process pub/sub for real-time notification push
server/lib/notifications.ts  Per-user notification writer (+ role fan-out), publishes to the event bus
server/lib/crm.ts            Company/contact/lead upsert helpers, activity logging
server/lib/ids.ts            Human-readable reference generator (LD-2026-0001…)
server/lib/csv.ts            Minimal CSV serializer for exports
server/lib/followups.ts      Reverse-call cadence engine + due/overdue sweep
server/email/index.ts        Email provider abstraction (console dev fallback / Resend)
server/routes/*.ts           REST API (see below)

src/admin/*                  Aurelis OS React app (api client, auth, shell, all pages)

.claude/launch.json, vite.config.ts, package.json, tsconfig.json  — dev/build wiring
.env.example, AURELIS_OS.md, README.md — documentation
```

## Files modified

- `src/pages.tsx` — `AppShell` now branches on `/admin*` to render `AdminApp` instead of the public Navbar/Footer; `ContactPage` now posts to `/api/contact` with real loading/error/success states and a honeypot field.
- `package.json` — added backend dependencies, `dev`/`start`/`db:migrate` scripts.
- `vite.config.ts` — proxies `/api` to the Express server in development.
- `.gitignore` — ignores the local SQLite data directory.

## Database tables

`users`, `sessions`, `companies`, `contacts`, `lead_sources`, `call_strategies`, `leads`, `call_activities`, `follow_ups`, `meetings`, `proposals`, `clients`, `handoffs`, `projects`, `project_members`, `project_milestones`, `project_tasks`, `requirements`, `documents`, `payments`, `activities`, `notifications`, `audit_logs`, `contact_submissions`, `settings`.

Companies are the reusable central entity — contacts, leads, clients, and projects all key off `company_id`, so a business Aurelis has cold-called before, submitted a website enquiry, and eventually became a client all resolve to one company record with one shared timeline.

**Finance**: `payments` is an append-only ledger (`client_id`, optional `project_id`, `amount`, `method`, `note`, `received_at`, `recorded_by`). Amount paid/pending are always computed by summing this table at query time — never stored as a column on `clients`/`projects` — so they can never drift out of sync. Only the CEO can record a payment (`payments` resource: `full` for CEO, `limited` read-only for Sales/Technical, none for Knowledge).

## API endpoints

```
POST   /api/contact                          public — contact form submission
GET    /api/health                           public — health check

POST   /api/auth/login | /logout             session cookie + CSRF cookie (login by name/email string)
GET    /api/auth/me
POST   /api/auth/change-password

GET/POST/PATCH   /api/companies[/:id][/contacts]
GET/POST/PATCH   /api/leads[/:id]             GET /api/leads/export.csv (CEO/Sales)
POST             /api/leads/:id/status | /assign | /notes | /calls | /convert

GET/PATCH/POST   /api/follow-ups[/:id][/complete]
GET              /api/pipeline
GET/POST/PATCH   /api/meetings[/:id]
GET/POST/PATCH   /api/proposals[/:id]
GET/POST         /api/call-strategies

GET/PATCH        /api/clients[/:id]           GET /api/clients/export.csv (CEO)
POST             /api/clients/:id/payments    CEO only
GET/POST         /api/handoffs
POST             /api/handoffs/:id/accept
GET/POST/PATCH   /api/projects[/:id][/milestones/:id][/requirements[/:id]]
GET              /api/projects/board
GET/POST/PATCH   /api/tasks[/:id]

GET/POST/PATCH   /api/documents[/:id]          the knowledge base (search via ?q=, filter via ?category=)
GET/POST         /api/notifications[/:id/read] | /read-all
GET              /api/notifications/stream     Server-Sent Events, live push
GET/POST/PATCH   /api/users[/:id]
GET              /api/audit-logs
GET/PUT          /api/settings
GET              /api/search
GET              /api/reference
GET              /api/dashboard        role-branched snapshot
GET              /api/analytics        role-branched deeper metrics
```

Every route except `/api/contact`, `/api/health`, and `/api/auth/login` requires a valid session; every mutating route additionally requires a matching CSRF header (double-submit cookie) and passes through `requirePermission(resource, action)` before the handler runs.

## Roles & permissions

Each resource/role pair resolves to one of, via `shared/permissions.ts` (`ACCESS_MATRIX`):

- `full` — sees and edits every row
- `assigned` — sees/edits only rows they own or are assigned to (e.g. Sales sees their own leads; CEO sees all)
- `limited` — sees every row but with sensitive fields redacted server-side (e.g. Sales gets a commercial-only view of projects with technical fields stripped; Technical gets delivery-only meetings, never sales conversations)
- `none` — resource is invisible

This is enforced in two layers on the server:
1. `requirePermission(resource, action)` middleware — a route-level yes/no gate.
2. `server/lib/scope.ts` — row-level SQL `WHERE` filters (`leadFilter`, `projectFilter`, `clientFilter`, …) and field redaction (`redactForRole`) applied inside every handler, so "assigned" and "limited" access bands are enforced in the query itself, not filtered client-side after the fact.

The React sidebar (`shared/permissions.ts#navigationFor`) uses the same matrix purely to decide what to show — it is not a security boundary, since the API independently re-checks everything on every request.

## Cold-call automation (reverse-call strategy)

`call_strategies` stores named cadences as a JSON array of day-gaps between calls — e.g. **Standard** = `[15, 30]` (Call 1 → +15 days → Call 2 → +30 days → Call 3, then the sequence is complete). Aggressive and Long-term cadences ship as well; a CEO can add more via `POST /api/call-strategies`.

When a salesperson documents a call (`POST /api/leads/:id/calls`) with outcome, interest, notes, and next action, `server/lib/followups.ts#scheduleNextCall`:

1. Looks up the lead's strategy and the gap for the call number just completed.
2. Computes the next call's date **on the server** and inserts a `follow_ups` row — the client never calculates or is trusted for this date.
3. If the salesperson checked "prospect asked for a specific date," that override replaces the computed date, while the original computed date, who changed it, when, and why are preserved on the same row (`original_scheduled_for`, `overridden_by`, `overridden_at`, `override_reason`).
4. Outcomes like `WRONG_NUMBER`, `NOT_INTERESTED`, or `CONVERTED` end the sequence instead of scheduling another call; running out of configured intervals also ends it (`sequence_done`).

An hourly sweep (`sweepFollowUps`, run on boot and every hour from `server/index.ts`) turns due/overdue follow-ups into per-user notifications (deduplicated per day via a unique index on `(user_id, dedupe_key)`), pushed live via SSE, and separately flags approaching/overdue project deadlines and same-day meetings.

The Follow-up Centre (`/admin/follow-ups`) reads this straight from the database with Today/Upcoming/Overdue/Completed tabs.

## Lead → client → project workflow

Sales pipeline: `NEW → CONTACTED → QUALIFIED → PROPOSAL → NEGOTIATION → CONVERTED / LOST`
Delivery pipeline (separate board): `PLANNING → IN_PROGRESS → REVIEW → CLIENT_FEEDBACK → COMPLETED`

1. **Contact form or cold call** creates a `lead` against a `company` (reused if it already exists) via `findOrCreateCompany`/`findOrCreateContact`. Website leads are auto-assigned round-robin to an active Sales user; the CEO and the assignee get notified immediately (DB write + live SSE push).
2. Sales works the lead through the pipeline, logging calls, meetings, and proposals, all timestamped into `activities` for the company/lead timeline.
3. Marking a lead **Converted** offers a **Convert to Client** flow (`POST /api/leads/:id/convert`), which creates a `clients` row and, optionally, a structured **sales handoff** (`handoffs`) — scope, requirements, client expectations, deliverables, timeline, commercial summary.
4. Delivery roles see the handoff in their queue and **Accept** it (`POST /api/handoffs/:id/accept`, Technical/CEO only), which creates the `projects` row (stage `PLANNING`), seeds a standard milestone set, copies requirements across, and moves the client to `ACTIVE`.
5. The project then moves through the delivery pipeline above, visible to CEO/Technical/Knowledge.
6. Historical cold-call notes and sales activity (`visibility = 'SALES'`) stay out of reach for Technical/Knowledge even after conversion — only `SHARED`/`DELIVERY`-banded activity carries over into the delivery-side timeline (`server/lib/scope.ts#activityVisibilityFilter`).
7. The CEO records payments against the client (and optionally a specific project) as money comes in; amount collected/pending are always live-computed, never stale.

## No fake security

Every privileged check happens in `server/`, never only in the React tree:

- `requirePermission()` gates each route by resource + action before the handler runs.
- `server/lib/scope.ts` adds row-level `WHERE` scoping and field redaction inside each query — an "assigned" or "limited" role literally cannot receive rows/fields outside their band in the JSON response.
- The CSRF double-submit cookie is checked on every mutating request.
- Passwords are hashed with `scrypt` (Node's built-in, no native dependency); session tokens are stored hashed (`HMAC-SHA256`) so a database dump alone can't be replayed as a live session.
- Every login attempt (success/failure/blocked), password change, role/status change, lead/client/project mutation, and payment is recorded to the append-only `audit_logs` table, visible only to the CEO.

## Real-time system

`server/lib/events.ts` is a Node `EventEmitter` singleton (single-instance deployments — swap for Redis pub/sub to scale horizontally). `notify()` in `server/lib/notifications.ts` writes the notification row and, in the same call, emits it on the bus. `GET /api/notifications/stream` subscribes the requesting user to their own channel and streams each event as SSE, with a 25-second heartbeat comment to keep proxies from timing out the connection.

On the client, `Shell.tsx` opens one `EventSource` per session and updates the notification bell instantly; it also dispatches a `window` `CustomEvent` (`aurelis:notification`) that any open page can listen for via `useLiveNotifications()` to refresh its own data — this is how the CEO dashboard picks up a new website lead without a manual refresh. The existing 60-second poll remains as a fallback for dropped connections or buffering proxies.

## Environment variables

See [`.env.example`](.env.example) for the full list with descriptions: `DATABASE_URL`, `AUTH_SECRET`, `SESSION_TTL_HOURS`, `APP_URL`, `PORT`, `EMAIL_PROVIDER`, `EMAIL_API_KEY`, `EMAIL_FROM`, `ADMIN_NOTIFICATION_EMAIL`, the five `SEED_*` bootstrap-account variables, `GEMINI_API_KEY`.

## Local development

```bash
cp .env.example .env.local
# edit .env.local — at minimum set AUTH_SECRET to a random 32+ char string
npm install
npm run db:migrate   # applies schema + reference data + bootstraps the 5 required accounts
npm run dev            # Vite (5173) + API (4000) concurrently, proxied
```

Useful scripts: `npm run lint` (`tsc --noEmit`), `npm run build`.

## Production deployment

The API serves the built SPA directly, so this is a single Node process:

```bash
npm run build          # builds the React app into dist/
npm run db:migrate      # applies schema (idempotent) and bootstraps the 5 accounts
                         # from the SEED_* env vars if the users table is empty
npm start                # NODE_ENV=production, serves dist/ + the API on $PORT
```

Set every variable in `.env.example` as real environment variables in production (never commit `.env.local`). In production `AUTH_SECRET` is required and validated at boot; `DATABASE_URL` should point at a persistent volume (SQLite is a single file — mount `./data` on durable storage). If `EMAIL_API_KEY`/`ADMIN_NOTIFICATION_EMAIL` are unset, contact-form notifications are logged to the server console instead of sent — leads still persist to the database regardless, since the database is always the source of truth.

Change every bootstrap account's password immediately after first login (`/admin` → account menu, or `POST /api/auth/change-password`).
