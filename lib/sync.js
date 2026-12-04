// Core sync: Teams Shifts -> Google Calendar for one user (website/server path).
import { settings } from './env.js';
import { decrypt, encrypt } from './crypto.js';
import { updateUser } from './db.js';
import { fetchMyShifts } from './graph.js';
import { refreshMicrosoft, MsInteractionRequired } from './microsoft.js';
import { calendarClient, googleAccessToken, GoogleReauthRequired } from './google.js';
import { planChanges } from './shift-events.js';

async function runSync(user, graphToken) {
  const cfg = settings();
  const fields = {};

  if (!graphToken) {
    const t = await refreshMicrosoft(decrypt(user.ms_refresh_token_enc));
    graphToken = t.access_token;
    if (t.refresh_token) fields.ms_refresh_token_enc = encrypt(t.refresh_token);
  }
  const cal = calendarClient(await googleAccessToken(decrypt(user.google_refresh_token_enc)));

  const now = new Date();
  const start = new Date(now.getTime() - cfg.daysBack * 86400e3);
  const end = new Date(now.getTime() + cfg.daysAhead * 86400e3);

  const shifts = await fetchMyShifts(graphToken, user.user_id, start, end);

  let calId = user.google_calendar_id;
  let existing = new Map();
  if (calId) {
    try {
      existing = await cal.listSyncedEvents(calId, start, end);
    } catch (e) {
      if (e.status !== 404 && e.status !== 410) throw e;
      calId = null; // user deleted the calendar; make a new one
    }
  }
  if (!calId) calId = (await cal.createCalendar(cfg.calendarName, cfg.timeZone)).id;

  const plan = planChanges(shifts, existing, cfg);
  for (const body of plan.create) await cal.insertEvent(calId, body);
  for (const { id, body } of plan.update) await cal.updateEvent(calId, id, body);
  for (const id of plan.delete) await cal.deleteEvent(calId, id);

  const upcoming = shifts
    .filter((s) => new Date(s.sharedShift.endDateTime) > now)
    .sort((a, b) => a.sharedShift.startDateTime.localeCompare(b.sharedShift.startDateTime))
    .slice(0, 10)
    .map((s) => ({
      title: s.sharedShift.displayName || 'Shift',
      start: s.sharedShift.startDateTime,
      end: s.sharedShift.endDateTime,
      team: s._teamName,
    }));

  return {
    ...fields,
    google_calendar_id: calId,
    last_sync_at: now.toISOString(),
    last_sync_status: 'ok',
    last_sync_error: null,
    last_sync_summary: {
      total: shifts.length,
      created: plan.create.length,
      updated: plan.update.length,
      deleted: plan.delete.length,
      upcoming,
    },
  };
}

/**
 * Sync one user and save the outcome. Never throws for per-user problems;
 * the status is recorded so the Teams tab can show it.
 */
export async function syncUser(user, { graphToken } = {}) {
  let fields;
  try {
    fields = await runSync(user, graphToken);
  } catch (e) {
    fields = { last_sync_at: new Date().toISOString(), last_sync_error: e.message.slice(0, 500) };
    if (e instanceof MsInteractionRequired) {
      fields.last_sync_status = 'microsoft_reconnect';
    } else if (e instanceof GoogleReauthRequired) {
      fields.last_sync_status = 'google_reconnect';
      fields.google_refresh_token_enc = null;
    } else {
      fields.last_sync_status = 'error';
      console.error(`sync failed for ${user.id}:`, e);
    }
  }
  return updateUser(user.id, fields);
}
