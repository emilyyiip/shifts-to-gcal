// Pure logic shared by the website and the local tool: turn a shift into a
// Google Calendar event, and diff shifts against existing events.
// No network, no env, no secrets — easy to unit test.
import { createHash } from 'node:crypto';

export const TAG = 'teamsShiftsSync'; // private extended property marking our events

const fmtTime = (iso, timeZone) =>
  new Date(iso).toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit' });

/** Google event for a shift. A hash of the content is stored so unchanged events are skipped. */
export function eventBody(shift, { timeZone, reminderMinutes }) {
  const ss = shift.sharedShift;
  const lines = [];
  if (shift._teamName) lines.push(`Team: ${shift._teamName}`);
  if (ss.notes) lines.push(ss.notes);
  const activities = ss.activities || [];
  if (activities.length) {
    lines.push('', 'Activities:');
    for (const a of activities) {
      lines.push(`• ${a.displayName || 'Activity'}: ${fmtTime(a.startDateTime, timeZone)} – ${fmtTime(a.endDateTime, timeZone)}`);
    }
  }
  lines.push('', 'Synced from Microsoft Teams Shifts.');

  const body = {
    summary: ss.displayName || 'Shift',
    description: lines.join('\n'),
    start: { dateTime: ss.startDateTime },
    end: { dateTime: ss.endDateTime },
  };
  if (reminderMinutes && reminderMinutes !== 'none') {
    body.reminders = { useDefault: false, overrides: [{ method: 'popup', minutes: Number(reminderMinutes) }] };
  }
  const hash = createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 16);
  body.extendedProperties = { private: { [TAG]: '1', shiftId: shift.id, hash } };
  return body;
}

/** Pure diff: what to create, update and delete. `existing` is a Map(shiftId -> event). */
export function planChanges(shifts, existing, opts) {
  const create = [];
  const update = [];
  const del = [];
  const seen = new Set();
  for (const shift of shifts) {
    seen.add(shift.id);
    const body = eventBody(shift, opts);
    const ev = existing.get(shift.id);
    if (!ev) create.push(body);
    else if (ev.extendedProperties?.private?.hash !== body.extendedProperties.private.hash) update.push({ id: ev.id, body });
  }
  for (const [sid, ev] of existing) if (!seen.has(sid)) del.push(ev.id);
  return { create, update, delete: del };
}
