# Shifts → Google Calendar — run-it-yourself tool

Syncs **your own** Microsoft Teams Shifts into **your own** Google Calendar, from your
own computer. It does **not** need any UCSD IT approval, because it never asks Microsoft
for an app permission — it reads the shifts from a Teams browser session that *you* sign
into yourself, the same data you already see on screen.

Anyone can use it: each person runs it on their own machine and signs into their own
accounts. No password ever goes through anyone else's server.

### Honest limitations
- **Not truly live.** It syncs on a schedule (default every 30 min) and only while your
  computer is awake. Closed laptop = no sync until you open it.
- **Uses Teams' internal data**, which is undocumented, so a Microsoft change could break
  it. If that happens, `npm run login`, open the Shifts tab, then `npm run sync` again —
  and the shift format in `local/.data/last-shifts.json` can be used to fix the parser.
- **Just you.** It can't sync for coworkers who aren't at their own machine. A truly
  background, shared service is the website in the repo root, which does need IT approval.
- Automating your own Teams session may sit in a gray area of UCSD/Microsoft acceptable-use
  terms. It's your data and your login, but decide if you're comfortable with that.

## Setup (about 10 minutes)

### 1. Install
```bash
cd shifts-to-gcal
npm install
npx playwright install chromium     # downloads the browser it drives
```

### 2. Get a Google OAuth client (once; can be shared with coworkers)
1. <https://console.cloud.google.com> → new project → enable **Google Calendar API**.
2. **OAuth consent screen** → External. Add each user (you + coworkers) as **Test users**.
   (Google expires test-mode access after 7 days and caps at 100 users; for longer use,
   Publish the app — calendar scopes get a review.)
3. **Credentials** → Create credentials → **OAuth client ID** → **Desktop app**.
4. Download the JSON and save it as `local/google_credentials.json`.

The same `google_credentials.json` works for everyone; each person signs in with their
own Google account and the token stays on their machine.

### 3. Connect your accounts
```bash
npm run connect     # sign into Google (a browser tab opens)
npm run login       # Teams opens — sign in, open the Shifts tab once, then close/return
```

### 4. Sync
```bash
npm run sync:dry    # preview — shows + added / ~ updated / - removed, changes nothing
npm run sync        # do it
npm run status      # what's connected + last result
```

### 5. Keep it syncing automatically (macOS)
```bash
npm run schedule            # every 30 min while awake; or: bash local/install-schedule.sh 900
tail -f local/.data/sync.log
```
To stop: `launchctl bootout gui/$(id -u)/com.local.shifts-to-gcal && rm ~/Library/LaunchAgents/com.local.shifts-to-gcal.plist`

## Options (`local/config.json`, optional)
```json
{ "calendarName": "Shifts", "timeZone": "America/Los_Angeles",
  "daysBack": 7, "daysAhead": 90, "reminderMinutes": 60, "captureSettleMs": 6000 }
```
`reminderMinutes` can be `"none"`. If a sync finds 0 shifts but you have some, raise
`captureSettleMs` to give the page longer to load.

## Your data
Tokens and the Teams browser profile live in `local/.data/` on your machine only
(git-ignored). Delete that folder to disconnect everything; also remove the app at
<https://myaccount.google.com> (Security → Third-party access).
