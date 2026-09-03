<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/aadc9a01-edba-4479-8175-4868200f33c6

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`
# aurelis-digital

---

## Aurelis OS — internal CRM / operations system

The same codebase also serves **Aurelis OS**, a role-based internal CRM at `/admin`, backed by an Express + PostgreSQL API. Business data always starts at zero — there is no demo data. See [`AURELIS_OS.md`](AURELIS_OS.md) for architecture, roles/permissions, environment variables, and deployment notes.

Quick start:

```bash
cp .env.example .env.local   # fill in AUTH_SECRET at minimum
npm install
npm run db:migrate           # creates schema + bootstraps the 5 required accounts
npm run dev                  # runs Vite (5173) and the API (4000) together
```

Open `http://localhost:5173/admin` and sign in with `aditya kale` / `aditya@aurelis` (CEO) — see [`.env.example`](.env.example) for the other four bootstrap accounts (a second CEO, Sales, Knowledge, Technical). Change every password after first login.
