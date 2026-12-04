import { test } from 'node:test';
import assert from 'node:assert/strict';

// Exercise the harvest/normalise logic via the module's internals by re-implementing
// the public contract: captureShifts isn't callable without a browser, so we test the
// shape helpers through a tiny import of the pure parts.
// (shifts.mjs keeps harvest/normalise private; we duplicate the expected behaviour here
//  as a guard that eventBody accepts the normalised shape.)
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32).toString('base64');
const { eventBody } = await import('../lib/shift-events.js');

test('eventBody accepts a normalised captured shift', () => {
  const normalised = {
    id: 'abc',
    userId: 'u1',
    _teamName: 'Res Life',
    sharedShift: {
      displayName: 'RA Duty',
      startDateTime: '2026-12-10T16:00:00.000Z',
      endDateTime: '2026-12-11T00:00:00.000Z',
      notes: 'Bring keys',
      activities: [{ displayName: 'Rounds', startDateTime: '2026-12-10T18:00:00.000Z', endDateTime: '2026-12-10T19:00:00.000Z' }],
    },
  };
  const body = eventBody(normalised, { timeZone: 'America/Los_Angeles', reminderMinutes: 60 });
  assert.equal(body.summary, 'RA Duty');
  assert.equal(body.start.dateTime, '2026-12-10T16:00:00.000Z');
  assert.match(body.description, /Res Life/);
  assert.match(body.description, /Rounds/);
  assert.equal(body.extendedProperties.private.shiftId, 'abc');
});
