# RA Duty → Google Calendar

A small web app that turns a Sixth College RA **duty-schedule spreadsheet** into calendar
events for one person, and downloads them as a `.ics` file you import into Google Calendar.

**Live:** https://shifts-to-gcal-wvyv.vercel.app

Everything runs in the browser — the spreadsheet never leaves your device, and there are no
accounts or sign-ins.

## How to use it

1. Open the site.
2. **Upload** the duty schedule — a Google Sheet exported as **Excel (`.xlsx`)** keeps every
   tab in one file (File → Download → Microsoft Excel). A single-tab `.csv` works too.
3. It recommends the current quarter based on today's date. **Check the tab(s)** you want
   (e.g. Winter Desk + Building).
4. **Pick your name**; it shows your shift count and a preview.
5. Click **Download calendar file (.ics)**.
6. Add it to Google Calendar (on a computer): [calendar.google.com](https://calendar.google.com)
   → ⚙ **Settings → Import & export → Import** → choose the file → pick a calendar → **Import**.

Each quarter, import into the **same calendar** and the new shifts are added alongside the old
ones. Re-importing the same quarter updates events in place instead of duplicating them.
(Import only adds/updates; a *cancelled* shift must be deleted from the calendar by hand.)

## How it reads the sheet

- Finds any tab with a header row containing **DATE** and **TIME** columns.
- Treats columns after TIME whose header mentions **"Desk"** or **"On-Duty"** as the assigned
  RA (so Desk tabs and multi-building Building tabs both work); roster/count columns are ignored.
- Dates carry down within a day group; times like `9 - 1pm`, `1 - 5pm`, `5-11PM` are parsed to
  Pacific time (the `.ics` includes a Los Angeles time zone, so PST→PDT in March is automatic).

## Files

| Path | Purpose |
|---|---|
| `public/index.html` | The whole app (HTML + CSS + JS, no framework) |
| `public/vendor/xlsx.full.min.js` | [SheetJS](https://sheetjs.com) — reads `.xlsx` in the browser |
| `public/favicon.svg` | Icon |
| `vercel.json` | Static hosting config (security headers) |

Hosted as a static site on Vercel — no server, no build step.

## Maintenance

Contact **emyip@ucsd.edu**.
