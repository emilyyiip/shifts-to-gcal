// POST /api/disconnect { deleteCalendar?: boolean }
// Stops syncing, revokes Google access, deletes the user's stored data.
import { route, requireUser, clearSession } from '../lib/http.js';
import { decrypt } from '../lib/crypto.js';
import { deleteUser } from '../lib/db.js';
import { calendarClient, googleAccessToken, revokeGoogle } from '../lib/google.js';

export default route(['POST'], async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const googleRt = decrypt(user.google_refresh_token_enc);
  if (googleRt) {
    if (req.body?.deleteCalendar && user.google_calendar_id) {
      try {
        await calendarClient(await googleAccessToken(googleRt)).deleteCalendar(user.google_calendar_id);
      } catch (e) {
        console.warn('could not delete calendar:', e.message);
      }
    }
    await revokeGoogle(googleRt);
  }
  await deleteUser(user.id);
  clearSession(res);
  res.json({ ok: true });
});
