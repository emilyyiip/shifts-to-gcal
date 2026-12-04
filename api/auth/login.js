// GET /api/auth/login -> Microsoft (UCSD) sign-in
import { route, makeOAuthState, redirect } from '../../lib/http.js';
import { msAuthUrl } from '../../lib/microsoft.js';

export default route(['GET'], async (req, res) => {
  redirect(res, msAuthUrl(makeOAuthState(res)));
});
