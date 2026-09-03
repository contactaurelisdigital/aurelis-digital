# Deploying Aurelis OS for free

Frontend on Cloudflare Pages, Express API on Render Free in Singapore, and
durable PostgreSQL data on Supabase Free in Mumbai.

```text
browser
  ├── https://aurelis-digital.com        Cloudflare Pages (static React build)
  └── https://api.aurelis-digital.com    Render Free (Express API)
                                                │
                                                └── Supabase Postgres
```

## Free-tier limitations

Render Free sleeps after inactivity. Requests wake it again, but SSE
notifications disconnect during sleep and the hourly follow-up sweep runs only
while the service is awake. Supabase Free projects can pause after a week with
no activity. This is suitable for a small, low-traffic installation, but not an
always-on production SLA.

## Supabase

Create the project in `ap-south-1` (Mumbai). Use its **Session pooler** URL on
port 5432 for the long-running Render process. Store that URL only in Render as
`DATABASE_URL`; never expose it through a `VITE_*` variable.

The server applies `server/db/schema.sql` and reference data idempotently at
boot. All application tables have RLS enabled and access revoked from
Supabase's `anon` and `authenticated` Data API roles because browsers access
the data only through the authenticated Express API.

## Render backend

Deploy `render.yaml` via **New → Blueprint**.

| Setting | Value |
|---|---|
| Plan | Free |
| Region | Singapore |
| Build command | `npm ci` |
| Start command | `npm start` |
| Health check | `/api/health` |
| Node | 22 |

Set these secret values during Blueprint creation:

- `DATABASE_URL` — Supabase Session pooler connection string
- `APP_URL` — the public frontend URL
- `SEED_CEO1_LOGIN` and all five `SEED_*_PASSWORD` variables
- `CORS_ORIGINS` — the exact Cloudflare frontend origin when calling Render directly
- Optional email settings: `EMAIL_API_KEY`, `EMAIL_FROM`, `ADMIN_NOTIFICATION_EMAIL`

`AUTH_SECRET` is generated once by Render. The seed passwords are used only
when the database has no users; later password changes happen in Team → Manage.

## Frontend connection

The preferred setup proxies `/api/*` from Cloudflare to Render. Requests then
remain same-origin, so leave `CORS_ORIGINS` and `VITE_API_BASE_URL` unset.

If the frontend calls Render directly, set:

- Cloudflare: `VITE_API_BASE_URL=https://api.aurelis-digital.com`
- Render: `CORS_ORIGINS=https://aurelis-digital.com`

Both values are required for cookie authentication and CSRF protection.

## Verify

```bash
curl https://api.aurelis-digital.com/api/health
```

Then sign in, confirm `/api/notifications/stream` stays connected while the
service is awake, and verify a mutation succeeds. A 403 on every mutation means
the CSRF cookie is not reaching the API; check the two origin settings above.
