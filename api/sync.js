// POST /api/sync -> sync the signed-in user now
import { route, requireUser, publicStatus } from '../lib/http.js';
import { syncUser } from '../lib/sync.js';

const MIN_INTERVAL_MS = 30e3; // simple throttle

export default route(['POST'], async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;
  if (!user.google_refresh_token_enc) return res.status(400).json({ error: 'google_not_connected' });
  if (user.last_sync_at && Date.now() - new Date(user.last_sync_at) < MIN_INTERVAL_MS) {
    return res.json(publicStatus(user));
  }
  res.json(publicStatus(await syncUser(user)));
});
