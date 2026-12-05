#!/usr/bin/env node
// Command-line tool: connect accounts, then sync your Teams Shifts to Google Calendar.
//
//   node local/cli.mjs connect        Sign into Google (once)
//   node local/cli.mjs login          Open Teams so you can sign in (once, and when it expires)
//   node local/cli.mjs preview        Show the shifts it would sync (no Google needed)
//   node local/cli.mjs sync           Update your Google Calendar
//   node local/cli.mjs sync --dry-run Show what would change, change nothing
//   node local/cli.mjs status         Show what's connected and the last result
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { paths, loadConfig, syncWindow } from './config.mjs';
import { signIn, fetchShiftsInRange } from './shifts.mjs';
import { loginGoogle, googleAccessToken, googleEmail } from './google-local.mjs';
import { calendarClient } from '../lib/google.js';
import { planChanges } from '../lib/shift-events.js';

const log = (m) => console.log(`[${new Date().toLocaleTimeString()}] ${m}`);
const readState = () => (existsSync(paths.state) ? JSON.parse(readFileSync(paths.state, 'utf8')) : {});
const writeState = (s) => writeFileSync(paths.state, JSON.stringify(s, null, 2));

/** raw Teams SHFT_ object -> the shape eventBody() expects. */
function normalise(raw) {
  return {
    id: raw.id,
    userId: raw.userId || null,
    _teamName: null,
    sharedShift: {
      displayName: raw.title || 'Shift',
      startDateTime: raw.startTime,
      endDateTime: raw.endTime,
      notes: raw.notes || null,
      theme: raw.theme || null,
      activities: (raw.subshifts || []).map((a) => ({
        displayName: a.title || 'Activity',
        startDateTime: a.startTime,
        endDateTime: a.endTime,
      })),
    },
  };
}

/** Pull just my shifts in the window, cleaned and sorted. */
function myShiftsInWindow(rawShifts, myOid, cfg) {
  const { start, end } = syncWindow(cfg);
  const titles = (cfg.includeTitles || []).map((t) => t.toLowerCase());
  return rawShifts
    .filter((r) => !myOid || r.userId === myOid) // only mine (fall back to all if oid unknown)
    .map(normalise)
    .filter((s) => {
      const ss = s.sharedShift;
      if (!ss.startDateTime || !ss.endDateTime) return false;
      if (new Date(ss.endDateTime) < start || new Date(ss.startDateTime) > end) return false;
      if (titles.length && !titles.some((t) => ss.displayName.toLowerCase().includes(t))) return false;
      return true;
    })
    .sort((a, b) => a.sharedShift.startDateTime.localeCompare(b.sharedShift.startDateTime));
}

/** Human-readable rows for the saved JSON and console. */
function prettyRows(shifts, tz) {
  const day = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: tz });
  const date = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: tz });
  const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });
  return shifts.map((s) => {
    const a = new Date(s.sharedShift.startDateTime);
    const b = new Date(s.sharedShift.endDateTime);
    return {
      day: day.format(a),
      date: date.format(a),
      time: `${time.format(a)} – ${time.format(b)}`,
      title: s.sharedShift.displayName,
      ...(s.sharedShift.notes ? { notes: s.sharedShift.notes } : {}),
    };
  });
}

function saveShifts(shifts, cfg, extra = {}) {
  const w = syncWindow(cfg);
  const payload = {
    at: new Date().toISOString(),
    window: { start: w.start.toISOString().slice(0, 10), end: w.end.toISOString().slice(0, 10) },
    count: shifts.length,
    ...extra,
    shifts: prettyRows(shifts, cfg.timeZone),
  };
  writeFileSync(paths.lastShifts, JSON.stringify(payload, null, 2));
  return payload;
}

function printRows(rows) {
  for (const r of rows) console.log(`  ${r.day} ${r.date}  ${r.time}  ${r.title}`);
}

async function getShifts(cfg) {
  const { shifts: raw, myOid, loggedIn } = await fetchShiftsInRange(syncWindow(cfg));
  if (!loggedIn) throw new Error('Your Teams session has expired. Run: node local/cli.mjs login');
  return { mine: myShiftsInWindow(raw, myOid, cfg), myOid, rawCount: raw.length };
}

async function getCalendarId(cal, cfg) {
  const state = readState();
  if (state.calendarId) {
    try {
      await cal.listSyncedEvents(state.calendarId, new Date(), new Date(Date.now() + 1000));
      return state.calendarId;
    } catch (e) {
      if (e.status !== 404 && e.status !== 410) throw e;
    }
  }
  const created = await cal.createCalendar(cfg.calendarName, cfg.timeZone);
  writeState({ ...state, calendarId: created.id });
  log(`Created Google calendar "${cfg.calendarName}"`);
  return created.id;
}

async function doSync({ dryRun } = {}) {
  const cfg = loadConfig();
  if (!existsSync(paths.googleToken)) throw new Error('Not connected to Google. Run: node local/cli.mjs connect');

  log('Reading your shifts from Teams…');
  const { mine, myOid, rawCount } = await getShifts(cfg);
  saveShifts(mine, cfg, { myOid, rawShiftsSeen: rawCount });
  log(`${mine.length} of your shift(s) in ${cfg.windowStart || 'window'}–${cfg.windowEnd || ''} (out of ${rawCount} total seen):`);
  printRows(prettyRows(mine, cfg.timeZone));

  const { start, end } = syncWindow(cfg);
  const cal = calendarClient(await googleAccessToken());
  const calId = await getCalendarId(cal, cfg);
  const existing = await cal.listSyncedEvents(calId, start, end);
  const plan = planChanges(mine, existing, cfg);
  log(`Calendar: +${plan.create.length} ~${plan.update.length} -${plan.delete.length}${dryRun ? ' (dry run — nothing changed)' : ''}`);
  if (!dryRun) {
    for (const body of plan.create) await cal.insertEvent(calId, body);
    for (const { id, body } of plan.update) await cal.updateEvent(calId, id, body);
    for (const id of plan.delete) await cal.deleteEvent(calId, id);
    log('Done.');
  }
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  switch (cmd) {
    case 'connect': {
      const email = await loginGoogle();
      log(`Connected to Google${email ? ` as ${email}` : ''}.`);
      break;
    }
    case 'login': {
      const { loggedIn } = await signIn();
      log(loggedIn ? 'Signed into Teams. Try: node local/cli.mjs preview' : 'Did not detect a signed-in session. Try again.');
      break;
    }
    case 'preview': {
      const cfg = loadConfig();
      log('Reading your shifts from Teams…');
      const { mine, myOid, rawCount } = await getShifts(cfg);
      const saved = saveShifts(mine, cfg, { myOid, rawShiftsSeen: rawCount });
      log(`${mine.length} of your shift(s) between ${saved.window.start} and ${saved.window.end} (saw ${rawCount} shifts total across the team):`);
      printRows(saved.shifts);
      log(`Saved to ${paths.lastShifts}`);
      break;
    }
    case 'sync':
      await doSync({ dryRun: rest.includes('--dry-run') });
      break;
    case 'status': {
      const st = readState();
      const last = existsSync(paths.lastShifts) ? JSON.parse(readFileSync(paths.lastShifts, 'utf8')) : null;
      console.log('Google:', existsSync(paths.googleToken) ? `connected${googleEmail() ? ` (${googleEmail()})` : ''}` : 'not connected');
      console.log('Teams profile:', existsSync(paths.browserProfile) ? 'present' : 'none (run `login`)');
      console.log('Calendar id:', st.calendarId || '(not created yet)');
      console.log('Last preview:', last ? `${last.count} shift(s), window ${last.window?.start}–${last.window?.end}` : 'never');
      break;
    }
    default:
      console.log('Usage: node local/cli.mjs <connect|login|preview|sync [--dry-run]|status>');
      process.exit(cmd ? 1 : 0);
  }
}

main().catch((e) => {
  console.error('\nError:', e.message);
  process.exit(1);
});
