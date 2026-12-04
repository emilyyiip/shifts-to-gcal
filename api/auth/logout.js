// POST /api/auth/logout -> clears the session cookie (sync keeps running)
import { route, clearSession } from '../../lib/http.js';

export default route(['POST'], async (req, res) => {
  clearSession(res);
  res.json({ ok: true });
});
