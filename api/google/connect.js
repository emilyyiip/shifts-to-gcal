// GET /api/google/connect -> Google consent screen
import { route, requireUser, makeOAuthState, redirect } from '../../lib/http.js';
import { googleAuthUrl } from '../../lib/google.js';

export default route(['GET'], async (req, res) => {
  const user = await requireUser(req, res, { redirect: true });
  if (!user) return;
  redirect(res, googleAuthUrl(makeOAuthState(res, { uid: user.id })));
});
