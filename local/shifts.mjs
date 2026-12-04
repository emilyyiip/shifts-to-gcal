// Capture YOUR OWN Teams Shifts from YOUR OWN logged-in browser session.
//
// This does not use any Microsoft app permission. It opens Teams in a real browser
// profile (that you sign into once, yourself), lets the Shifts page load its data,
// and reads the shift JSON the page itself fetches. Because it only ever sees what
// you can already see on screen, no admin approval is involved.
//
// Caveats, honestly: it uses Teams' internal (undocumented) data, so Microsoft can
// change the format and break it; it only runs while your computer is on; and it's
// for your own account. See local/README.md.
import { chromium } from 'playwright';
import { paths, loadConfig } from './config.mjs';

const SHIFTS_APP = 'https://teams.microsoft.com/v2/?app=42f6c1da-a241-483a-a3cc-4f5be9185951'; // Shifts app

const isShift = (o) =>
  o && typeof o === 'object' &&
  (o.sharedShift || (o.startDateTime && o.endDateTime) || (o.startTime && o.endTime)) &&
  (o.id || o.shiftId || o._id);

// Walk any JSON payload and collect objects that look like shifts.
function harvest(node, found, depth = 0) {
  if (!node || depth > 8) return;
  if (Array.isArray(node)) {
    for (const v of node) harvest(v, found, depth + 1);
    return;
  }
  if (typeof node !== 'object') return;
  if (isShift(node)) found.set(node.id || node.shiftId || node._id, node);
  for (const v of Object.values(node)) if (v && typeof v === 'object') harvest(v, found, depth + 1);
}

// Normalise whatever Teams gives us into the shape eventBody() expects.
function normalise(raw) {
  const s = raw.sharedShift || raw;
  const start = s.startDateTime || s.startTime || s.start;
  const end = s.endDateTime || s.endTime || s.end;
  if (!start || !end) return null;
  return {
    id: String(raw.id || raw.shiftId || raw._id),
    userId: raw.userId || raw.memberId || null,
    _teamName: raw.teamName || raw.schedulingGroupName || null,
    sharedShift: {
      displayName: s.displayName || s.title || s.name || s.label || 'Shift',
      startDateTime: new Date(start).toISOString(),
      endDateTime: new Date(end).toISOString(),
      notes: s.notes || s.note || null,
      theme: s.theme || null,
      activities: (s.activities || []).map((a) => ({
        displayName: a.displayName || a.code || a.title || 'Activity',
        startDateTime: new Date(a.startDateTime || a.startTime).toISOString(),
        endDateTime: new Date(a.endDateTime || a.endTime).toISOString(),
      })),
    },
  };
}

/**
 * Launch the browser profile, open Shifts, collect shift data.
 * @param {{headful?: boolean, timeoutMs?: number}} opts
 * @returns {Promise<{shifts: any[], loggedIn: boolean, raw: any[]}>}
 */
export async function captureShifts({ headful = false, timeoutMs = 60000 } = {}) {
  const cfg = loadConfig();
  const ctx = await chromium.launchPersistentContext(paths.browserProfile, {
    headless: !headful,
    viewport: { width: 1280, height: 900 },
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const found = new Map();
  const rawPayloads = [];

  try {
    const page = ctx.pages()[0] || (await ctx.newPage());

    page.on('response', async (res) => {
      const ct = res.headers()['content-type'] || '';
      if (!ct.includes('json')) return;
      const url = res.url();
      if (!/shift|schedul|teams\.microsoft|flw\.teams/i.test(url)) return;
      try {
        const data = await res.json();
        const before = found.size;
        harvest(data, found);
        if (found.size > before) rawPayloads.push({ url, data });
      } catch {
        /* non-JSON or already consumed */
      }
    });

    await page.goto(SHIFTS_APP, { waitUntil: 'domcontentloaded', timeout: timeoutMs }).catch(() => {});

    // Detect the login wall: if we're parked on a login host, we're not signed in.
    const loggedIn = async () => !/login\.microsoftonline|login\.live|\/_?signin/i.test(page.url());

    if (headful) {
      // Interactive: wait (up to a few minutes) for the human to finish signing in.
      const deadline = Date.now() + 5 * 60e3;
      while (Date.now() < deadline && !(await loggedIn())) {
        await page.waitForTimeout(1500);
      }
    }
    if (!(await loggedIn())) {
      return { shifts: [], loggedIn: false, raw: [] };
    }

    // Give the Shifts app time to fetch its schedule; nudge it by waiting for network idle.
    await page.waitForLoadState('networkidle', { timeout: timeoutMs }).catch(() => {});
    await page.waitForTimeout(cfg.captureSettleMs);

    const shifts = [...found.values()].map(normalise).filter(Boolean);
    return { shifts, loggedIn: true, raw: rawPayloads };
  } finally {
    await ctx.close();
  }
}
