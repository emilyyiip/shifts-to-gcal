import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64');

const { encrypt, decrypt, signState, verifyState } = await import('../lib/crypto.js');
const { eventBody, planChanges } = await import('../lib/shift-events.js');

const opts = { timeZone: 'America/Los_Angeles', reminderMinutes: '60' };
const shift = (id, start, end, extra = {}) => ({
  id,
  userId: 'u1',
  _teamName: 'Res Life',
  sharedShift: { displayName: 'RA Duty', startDateTime: start, endDateTime: end, notes: null, activities: [], ...extra },
});

test('encrypt/decrypt round trip', () => {
  const blob = encrypt('refresh-token-123');
  assert.notEqual(blob, 'refresh-token-123');
  assert.equal(decrypt(blob), 'refresh-token-123');
});

test('tampered ciphertext is rejected', () => {
  const blob = encrypt('secret');
  const parts = blob.split('.');
  parts[3] = Buffer.from('nope').toString('base64url');
  assert.throws(() => decrypt(parts.join('.')));
});

test('signed state verifies, rejects tampering and expiry', () => {
  const s = signState({ uid: 'a', exp: Date.now() + 60e3 });
  assert.equal(verifyState(s).uid, 'a');
  const [body, sig] = s.split('.');
  const forged = Buffer.from(JSON.stringify({ uid: 'b', exp: Date.now() + 60e3 })).toString('base64url');
  assert.throws(() => verifyState(`${forged}.${sig}`));
  assert.throws(() => verifyState(signState({ uid: 'a', exp: Date.now() - 1 })), /expired/);
  assert.ok(body);
});

test('eventBody hash is stable and changes with content', () => {
  const a = eventBody(shift('s1', '2026-12-05T16:00:00Z', '2026-12-06T00:00:00Z'), opts);
  const b = eventBody(shift('s1', '2026-12-05T16:00:00Z', '2026-12-06T00:00:00Z'), opts);
  const c = eventBody(shift('s1', '2026-12-05T17:00:00Z', '2026-12-06T00:00:00Z'), opts);
  assert.equal(a.extendedProperties.private.hash, b.extendedProperties.private.hash);
  assert.notEqual(a.extendedProperties.private.hash, c.extendedProperties.private.hash);
  assert.equal(a.summary, 'RA Duty');
  assert.equal(a.extendedProperties.private.shiftId, 's1');
  assert.deepEqual(a.reminders.overrides, [{ method: 'popup', minutes: 60 }]);
});

test('planChanges creates, updates, deletes, and skips unchanged', () => {
  const unchanged = shift('keep', '2026-12-05T16:00:00Z', '2026-12-05T20:00:00Z');
  const changed = shift('move', '2026-12-07T16:00:00Z', '2026-12-07T20:00:00Z');
  const added = shift('new', '2026-12-09T16:00:00Z', '2026-12-09T20:00:00Z');

  const existing = new Map([
    ['keep', { id: 'ev-keep', extendedProperties: eventBody(unchanged, opts).extendedProperties }],
    ['move', { id: 'ev-move', extendedProperties: { private: { shiftId: 'move', hash: 'old' } } }],
    ['gone', { id: 'ev-gone', extendedProperties: { private: { shiftId: 'gone', hash: 'x' } } }],
  ]);

  const plan = planChanges([unchanged, changed, added], existing, opts);
  assert.deepEqual(plan.create.map((b) => b.extendedProperties.private.shiftId), ['new']);
  assert.deepEqual(plan.update.map((u) => u.id), ['ev-move']);
  assert.deepEqual(plan.delete, ['ev-gone']);
});

test('no reminder when REMINDER_MINUTES=none', () => {
  const b = eventBody(shift('s', '2026-12-05T16:00:00Z', '2026-12-05T20:00:00Z'), { ...opts, reminderMinutes: 'none' });
  assert.equal(b.reminders, undefined);
});
