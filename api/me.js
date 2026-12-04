// GET /api/me -> sync status for the signed-in user
import { route, requireUser, publicStatus } from '../lib/http.js';

export default route(['GET'], async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;
  res.setHeader('Cache-Control', 'no-store');
  res.json(publicStatus(user));
});
