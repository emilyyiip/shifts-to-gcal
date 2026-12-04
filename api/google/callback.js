// GET /api/google/callback <- Google consent redirect
import { route, requireUser, checkOAuthState, redirect } from '../../lib/http.js';
import { encrypt } from '../../lib/crypto.js';
import { updateUser } from '../../lib/db.js';
import { exchangeGoogleCode } from '../../lib/google.js';
import { syncUser } from '../../lib/sync.js';

export default route(['GET'], async (req, res) => {
  const { code, state, error } = req.query;
  const fail = (reason) => redirect(res, `/?error=${encodeURIComponent(reason)}`);
  if (error) return fail(error === 'access_denied' ? 'google_cancelled' : error);

  const user = await requireUser(req, res, { redirect: true });
  if (!user) return;

  try {
    const { uid } = checkOAuthState(req, res, state);
    if (uid !== user.id) return fail('Signed-in account changed. Please try again.');

    const g = await exchangeGoogleCode(code);
    if (!g.refreshToken) return fail('Google did not grant offline access. Please try again.');
    if (!/auth\/calendar/.test(g.scope)) return fail('google_scope');

    const updated = await updateUser(user.id, {
      google_refresh_token_enc: encrypt(g.refreshToken),
      google_email: g.email,
      // a different Google account can't see the old calendar
      ...(g.email !== user.google_email ? { google_calendar_id: null } : {}),
    });
    await syncUser(updated); // first sync right away
    redirect(res, '/?connected=1');
  } catch (e) {
    console.error(e);
    fail(e.message);
  }
});
