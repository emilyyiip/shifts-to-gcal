#!/usr/bin/env node
// Command-line tool: connect accounts, then sync your Teams Shifts to Google Calendar.
//
//   node local/cli.mjs connect        Sign into Google (once)
//   node local/cli.mjs login          Open Teams so you can sign in (once, and when it expires)
//   node local/cli.mjs sync           Capture shifts and update your Google Calendar
//   node local/cli.mjs sync --dry-run Show what would change, change nothing
//   node local/cli.mjs status         Show what's connected and the last result
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { paths, loadConfig } from './config.mjs';
import { captureShifts } from './shifts.mjs';
import { loginGoogle, googleAccessToken, googleEmail } from './google-local.mjs';
import { calendarClient } from '../lib/google.js';
import { planChanges } from '../lib/shift-events.js';

const log = (m) => console.log(`[${new Date().toLocaleTimeString()}] ${m}`);
const readState = () => (existsSync(paths.state) ? JSON.parse(readFileSync(paths.state, 'utf8')) : {});
const writeState = (s) => writeFileSync(paths.state, JSON.stringify(s, null, 2));

async function getCalendarId(cal, cfg) {
  const state = readState();
  if (state.calendarId) {
    try {
      await cal.listSyncedEvents(state.calendarId, new Date(), new Date(Date.now() + 1000));
      return state.calendarId;
    } catch (e) {
      if (e.status !== 404 && e.status !== 410) throw e; // deleted → recreate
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
  const { shifts, loggedIn, raw } = await captureShifts({ headful: false });
  if (!loggedIn) {
    throw new Error('Your Teams session has expired. Run: node local/cli.mjs login');
  }
  if (!shifts.length) {
    log('No shifts found. If you do have published shifts, the Teams data format may have changed — run `login` and open the Shifts tab, then retry, or share local/.data/last-shifts.json.');
  }
  writeFileSync(paths.lastShifts, JSON.stringify({ at: new Date().toISOString(), count: shifts.length, shifts, rawSample: raw.slice(0, 1) }, null, 2));

  const now = new Date();
  const start = new Date(now - cfg.daysBack * 86400e3);
  const end = new Date(+now + cfg.daysAhead * 86400e3);
  const inWindow = shifts.filter((s) => new Date(s.sharedShift.endDateTime) >= start && new Date(s.sharedShift.startDateTime) <= end);

  const cal = calendarClient(await googleAccessToken());
  const calId = await getCalendarId(cal, cfg);
  const existing = await cal.listSyncedEvents(calId, start, end);

  const plan = planChanges(inWindow, existing, cfg);
  log(`${inWindow.length} shift(s) in range · +${plan.create.length} ~${plan.update.length} -${plan.delete.length}${dryRun ? ' (dry run)' : ''}`);
  if (!dryRun) {
    for (const body of plan.create) await cal.insertEvent(calId, body);
    for (const { id, body } of plan.update) await cal.updateEvent(calId, id, body);
    for (const id of plan.delete) await cal.deleteEvent(calId, id);
  }
  log('Done.');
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
      log('Opening Teams. Sign in (and open the Shifts tab once), then come back here.');
      const { loggedIn, shifts } = await captureShifts({ headful: true });
      log(loggedIn ? `Signed in. Saw ${shifts.length} shift(s).` : 'Did not detect a signed-in session.');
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
      console.log('Last capture:', last ? `${last.count} shift(s) at ${last.at}` : 'never');
      break;
    }
    default:
      console.log('Usage: node local/cli.mjs <connect|login|sync [--dry-run]|status>');
      process.exit(cmd ? 1 : 0);
  }
}

main().catch((e) => {
  console.error('\nError:', e.message);
  process.exit(1);
});
