# Deploying Aurelis OS

Frontend on Cloudflare Pages, Express + SQLite API on a single Render instance
with a persistent disk.

```
browser
  ├── https://aurelis-digital.com        Cloudflare Pages (static React build)
  └── https://api.aurelis-digital.com    Render (Express + SQLite on a disk)
```

## The single-instance constraint

Three parts of the system assume exactly one process:

- **SSE notifications** use an in-process `EventEmitter` (`server/lib/events.ts`).
- **Rate limiting** keeps its buckets in memory (`server/lib/rateLimit.ts`).
- **The follow-up sweep** runs on an interval inside the server process.

A second instance would each get its own emitter, its own rate-limit counters,
and would run the sweep twice. **Keep the Render service at one instance.**
Scaling out means moving the bus to Redis and the sweep to a scheduled job
first. SQLite on a single mounted disk carries the same constraint.

## Two ways to connect the frontend to the API

**A — Cloudflare proxies `/api/*` to Render** (recommended)

Requests stay same-origin, so there is no CORS and cookies keep the stricter
`SameSite=Lax`. Leave `CORS_ORIGINS` and `VITE_API_BASE_URL` unset.

**B — Frontend calls the API origin directly**

Set `VITE_API_BASE_URL` on Cloudflare and `CORS_ORIGINS` on Render. This
requires `SameSite=None` cookies, which the code switches to automatically when
`CORS_ORIGINS` is set. Both values must be set or auth breaks — the frontend
would call a cross-origin API that rejects it, or the browser would refuse to
send the session cookie.

## Render (backend)

Deploy from `render.yaml` via **New → Blueprint**, or configure manually:

| Setting | Value |
|---|---|
| Build command | `npm ci` |
| Start command | `npm start` |
| Health check path | `/api/health` |
| Instances | **1** (see above) |
| Disk | `aurelis-data`, 1 GB, mount `/var/data` |

The disk requires a paid instance. Render's free tier has ephemeral storage, so
the SQLite file would be wiped on every deploy and restart.

Set from `render.yaml`: `DATABASE_URL`, `NODE_VERSION`, `SERVE_STATIC=false`,
`TRUST_PROXY=true`, `SESSION_TTL_HOURS`, `AUTH_SECRET` (generated once and held
stable — rotating it invalidates every live session).

Set in the dashboard:

| Variable | Notes |
|---|---|
| `CORS_ORIGINS` | Option B only. Comma-separated frontend origins. |
| `APP_URL` | Frontend URL, used in notification email links. |
| `SEED_CEO1_LOGIN` / `SEED_CEO1_PASSWORD` | |
| `SEED_CEO2_LOGIN` / `SEED_CEO2_PASSWORD` | |
| `SEED_SALES_PASSWORD` | |
| `SEED_KNOWLEDGE_PASSWORD` | |
| `SEED_TECHNICAL_PASSWORD` | |
| `EMAIL_API_KEY`, `EMAIL_FROM`, `ADMIN_NOTIFICATION_EMAIL` | Optional. Without them leads still persist; the notification is logged instead of sent. |

The server refuses to boot in production without the `SEED_*_PASSWORD` values.
They apply **only** on first boot against an empty database — later changes go
through Team → Manage.

## Cloudflare Pages (frontend)

| Setting | Value |
|---|---|
| Build command | `npm run build` |
| Output directory | `dist` |
| `NODE_VERSION` | `20` |
| `VITE_API_BASE_URL` | Option B only, e.g. `https://api.aurelis-digital.com` |

`VITE_*` values are inlined into the bundle at build time: changing one needs a
rebuild, and none of them may hold a secret.

A client-side router serves every path from one HTML file, so Pages needs a
`public/_redirects` containing:

```
/*    /index.html   200
```

Without it every route except `/` returns 404 on a hard refresh.

## Database

SQLite at `DATABASE_URL`, which must point inside the mounted disk
(`file:/var/data/aurelis.sqlite`). Pragmas set on connect
(`server/db/index.ts`): WAL, `foreign_keys=ON`, `busy_timeout=5000`,
`synchronous=NORMAL`.

Migrations run automatically on boot and are idempotent — every statement is
`IF NOT EXISTS`, and the account bootstrap is skipped once any user exists.
`npm run db:migrate` runs the same thing standalone.

Back up by copying `/var/data/aurelis.sqlite` — but take it from a
`VACUUM INTO` or with the service stopped, since WAL means recent commits may
still live in the `-wal` sidecar.

## Verifying a deployment

```bash
curl https://api.aurelis-digital.com/api/health
```

Then in the browser: sign in, confirm the notification bell connects (a
`/api/notifications/stream` request that stays open), and confirm a mutation
succeeds. A 403 on every mutation means the CSRF cookie is not reaching the
API — check `CORS_ORIGINS` and that the frontend origin matches exactly,
including scheme and subdomain.
