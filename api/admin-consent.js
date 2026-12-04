// GET /api/admin-consent -> link to send UCSD IT so they can approve the app once for everyone
import { route, redirect } from '../lib/http.js';
import { adminConsentUrl } from '../lib/microsoft.js';

export default route(['GET'], async (req, res) => {
  redirect(res, adminConsentUrl());
});
