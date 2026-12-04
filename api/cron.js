// GET /api/cron  (Authorization: Bearer $CRON_SECRET)
// Called every ~15 min by Supabase pg_cron (or Vercel Cron). Syncs users that are due,
// oldest first, until the time budget runs out. The next call picks up the rest.
import { env } from '../lib/env.js';
import { dueUsers } from '../lib/db.js';
import { syncUser } from '../lib/sync.js';

const TIME_BUDGET_MS = 45e3;
const CONCURRENCY = 4;
const MIN_AGE_MS = 10 * 60e3;

export default async function handler(req, res) {
  if (req.headers.authorization !== `Bearer ${env('CRON_SECRET')}`) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  const deadline = Date.now() + TIME_BUDGET_MS;
  const users = await dueUsers(100, new Date(Date.now() - MIN_AGE_MS));
  const counts = { due: users.length, ok: 0, failed: 0 };

  let next = 0;
  async function worker() {
    while (next < users.length && Date.now() < deadline) {
      const u = users[next++];
      const result = await syncUser(u).catch((e) => ({ last_sync_status: 'error', error: e }));
      result.last_sync_status === 'ok' ? counts.ok++ : counts.failed++;
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  res.json(counts);
}
