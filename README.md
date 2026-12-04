# Shifts → Google Calendar

Keeps your **Microsoft Teams Shifts** in your **Google Calendar**. There are two ways
to run it — pick one:

| | Needs UCSD IT approval? | Background sync? | For others too? | Setup |
|---|---|---|---|---|
| **Run-it-yourself tool** → [`local/README.md`](local/README.md) | **No** | Only while your computer is awake | Each person runs it on their own machine | Easiest |
| **Shared website** (this README) | **Yes** — one admin approval | Yes, fully in the background | One site everyone uses | More involved |

**If you just want your own shifts synced without involving IT, use the tool in
[`local/`](local/README.md). The rest of this file is only for the shared website.**

---

## The shared website

A website for the UCSD community. Sign in with your UCSD Microsoft account, connect
Google, done. New, changed and deleted shifts sync every 15 minutes — but it can only
read everyone's shifts in the background after a UCSD admin approves it once.

```
Browser ──▶ Vercel (public/ + api/) ──▶ Microsoft Graph (read shifts, UCSD only)
                    │                ──▶ Google Calendar (own "Shifts" calendar)
                    ▼
               Supabase (users + encrypted refresh tokens, pg_cron every 15 min → /api/cron)
```

| Path | What it does |
|---|---|
| `public/` | The website (plain HTML/CSS/JS) |
| `api/auth/*` | Microsoft sign-in, sign-out |
| `api/google/*` | Connect Google Calendar |
| `api/me`, `api/sync`, `api/disconnect` | Status, sync now, stop syncing + delete data |
| `api/cron` | Background sync for everyone (called by Supabase pg_cron) |
| `api/admin-consent` | Approval link for UCSD IT |
| `lib/sync.js` | The sync logic (diff shifts vs. events → create/update/delete) |
| `cli/` | Original single-user Python script (optional, runs on your Mac) |

## Setup

### 0. Deploy once to get your domain
Import this repo in Vercel (framework preset: **Other**). Note the domain, e.g.
`shifts-to-gcal.vercel.app`. That's `APP_DOMAIN` below. It won't work until the env vars are set.

### 1. Microsoft app registration (needs UCSD IT)
Reading Shifts requires `Schedule.Read.All`, which only a UCSD admin can approve.

1. In <https://entra.microsoft.com> → **App registrations** → **New registration**
   - Account types: *Single tenant* (if registered in UCSD's directory) or *Multitenant*
     (if you register it in your own directory). Either way the app only lets UCSD accounts in.
   - Redirect URI (platform **Web**): `https://APP_DOMAIN/api/auth/callback`
2. **Authentication** → add a second Web redirect URI: `https://APP_DOMAIN/admin-consent-done`
3. **Certificates & secrets** → New client secret → copy the *value* → `AZURE_CLIENT_SECRET`
4. **API permissions** → Microsoft Graph → Delegated: `User.Read`, `Team.ReadBasic.All`,
   `Schedule.Read.All`, `offline_access`, `openid`, `profile`, `email`
5. Copy **Application (client) ID** → `AZURE_CLIENT_ID`, and UCSD's **Directory (tenant) ID** → `AZURE_TENANT_ID`
6. Send UCSD IT the link `https://APP_DOMAIN/api/admin-consent` (or have them click
   *Grant admin consent* in the portal). One approval covers everyone.

> Students usually can't register apps in UCSD's directory. If you can't, register it in a
> free personal Microsoft Entra directory as *Multitenant*. Admin consent still has to come from UCSD IT.

### 2. Google OAuth client
1. <https://console.cloud.google.com> → new project → enable **Google Calendar API**
2. **OAuth consent screen**: External; app name, support email; homepage `https://APP_DOMAIN`,
   privacy policy `https://APP_DOMAIN/privacy`; scopes: `openid`, `email`,
   `https://www.googleapis.com/auth/calendar.app.created`
3. **Credentials** → OAuth client ID → *Web application* → redirect URI
   `https://APP_DOMAIN/api/google/callback` → copy ID/secret → `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`
4. While in **Testing** mode, add each user as a test user, and note Google expires their access
   after 7 days. For real use, **Publish** the app and submit for verification (free; calendar
   scopes are "sensitive", so expect a review of a few weeks). Unverified apps show a warning and cap at 100 users.

> The `calendar.app.created` scope means the site can only see the "Shifts" calendar it makes,
> not anyone's other calendars. That keeps permissions minimal and makes verification easier.

### 3. Supabase
1. Create a project (or reuse an existing one; the table name is unique).
2. SQL editor → run `supabase/schema.sql`.
3. Settings → API → copy URL → `SUPABASE_URL`, `service_role` key → `SUPABASE_SERVICE_KEY`.

### 4. Environment variables
Generate two secrets with `npm run gen:key` (one for `TOKEN_ENCRYPTION_KEY`, one for `CRON_SECRET`).
Add everything from `.env.example` in Vercel → Settings → Environment Variables, then redeploy.

> Never change `TOKEN_ENCRYPTION_KEY` after people sign up, or their stored tokens become unreadable.

### 5. Background sync
Vercel's free plan only runs cron jobs daily, so Supabase triggers the sync instead. Uncomment the
`pg_cron` block at the bottom of `supabase/schema.sql`, fill in your domain + `CRON_SECRET`, and run it.
(On Vercel Pro you could use a `crons` entry in `vercel.json` instead. Vercel sends the same
`Authorization: Bearer $CRON_SECRET` header.)

## Development
```bash
npm install
npm test           # unit tests for the sync diff + crypto
npx vercel dev     # needs .env.local; OAuth redirects must point at a registered URL
```

## How syncing works
- Only **published** shifts assigned to you are synced (not drafts or open shifts), 7 days back to 90 days ahead.
- Events are tagged with the shift ID and a hash of their content, so unchanged shifts aren't rewritten.
  Shifts that disappear from Teams are deleted from Google.
- If someone deletes the "Shifts" calendar, the next sync makes a new one.
- **Stop syncing** deletes the user's row, revokes Google access, and optionally deletes the calendar.
