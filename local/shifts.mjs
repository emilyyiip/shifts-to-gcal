// Read YOUR OWN Teams Shifts from YOUR OWN logged-in browser session.
//
// Rather than passively scraping whatever the Shifts web app happens to render, we let
// the app load once (so we learn its data API URL + auth), then call that same API
// directly for the exact date range we want. That gives complete, accurate data.
//
// It uses an undocumented internal Teams endpoint, so Microsoft could change it; it only
// runs while your computer is on; and it's for your own account. See local/README.md.
import { chromium } from 'playwright';
import { createInterface } from 'node:readline/promises';
import { paths, loadConfig } from './config.mjs';

const SHIFTS_APP = 'https://teams.microsoft.com/v2/?app=42f6c1da-a241-483a-a3cc-4f5be9185951';
const API_MATCH = /\/users\/me\/dataindaterange/i;

const onTeams = (page) => {
  try { return /teams\.(microsoft\.com|cloud\.microsoft)$/.test(new URL(page.url()).hostname); }
  catch { return false; }
};

/** Recursively collect objects that are real assigned shifts (SHFT_…) with a real date. */
function collectShifts(node, out, depth = 0) {
  if (!node || depth > 10) return;
  if (Array.isArray(node)) { for (const v of node) collectShifts(v, out, depth + 1); return; }
  if (typeof node !== 'object') return;
  if (typeof node.id === 'string' && node.id.startsWith('SHFT_') && node.startTime && !String(node.startTime).startsWith('1970')) {
    out.set(node.id, node);
  }
  for (const v of Object.values(node)) if (v && typeof v === 'object') collectShifts(v, out, depth + 1);
}

/** The signed-in user's AAD object id, read from the API bearer token (oid claim). */
function oidFromAuth(authHeader) {
  try {
    const jwt = authHeader.replace(/^Bearer\s+/i, '');
    return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()).oid || null;
  } catch { return null; }
}

const weekChunks = (start, end) => {
  const chunks = [];
  for (let t = +start; t < +end; t += 7 * 86400e3) {
    chunks.push({ s: new Date(t), e: new Date(Math.min(t + 7 * 86400e3, +end)) });
  }
  return chunks;
};

async function withContext(interactive, fn) {
  const ctx = await chromium.launchPersistentContext(paths.browserProfile, {
    headless: !interactive,
    viewport: { width: 1280, height: 900 },
    args: ['--disable-blink-features=AutomationControlled'],
  });
  try { return await fn(ctx); } finally { await ctx.close(); }
}

/** Interactive sign-in: opens a window, waits for you to press Enter in the terminal. */
export async function signIn() {
  return withContext(true, async (ctx) => {
    const page = ctx.pages()[0] || (await ctx.newPage());
    let sawApi = false;
    page.on('request', (r) => { if (API_MATCH.test(r.url())) sawApi = true; });
    await page.goto(SHIFTS_APP, { waitUntil: 'domcontentloaded' }).catch(() => {});
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    console.log('\n👉 In the browser window: sign in with your UCSD account, then open the');
    console.log('   SHIFTS tab so your schedule appears.');
    await rl.question('\n   When you can see your shifts, come back here and press Enter… ');
    rl.close();
    return { loggedIn: onTeams(page) || sawApi };
  });
}

/**
 * Fetch every real shift between start and end by calling Teams' data API directly.
 * @returns {Promise<{shifts:any[], myOid:string|null, loggedIn:boolean}>}
 */
export async function fetchShiftsInRange({ start, end }) {
  const cfg = loadConfig();
  return withContext(false, async (ctx) => {
    const page = ctx.pages()[0] || (await ctx.newPage());

    // Learn the API URL + auth from the first data call the app makes on load.
    const template = await new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (!done) { done = true; resolve(v); } };
      page.on('request', (r) => {
        if (API_MATCH.test(r.url())) finish({ url: r.url(), auth: r.headers().authorization || null });
      });
      page.goto(SHIFTS_APP, { waitUntil: 'domcontentloaded' }).catch(() => {});
      page.waitForTimeout(45000).then(() => finish(null));
    });

    if (!template) return { shifts: [], myOid: null, loggedIn: false }; // never authenticated → session expired

    const myOid = oidFromAuth(template.auth);
    const base = new URL(template.url);

    // Re-issue the same call for each week in our window, from inside the page (auth applies).
    const found = new Map();
    for (const { s, e } of weekChunks(start, end)) {
      const u = new URL(base);
      u.searchParams.set('startTime', s.toISOString());
      u.searchParams.set('endTime', e.toISOString());
      const data = await page.evaluate(
        async ([url, auth]) => {
          const r = await fetch(url, { headers: auth ? { authorization: auth } : {}, credentials: 'include' });
          if (!r.ok) return { __error: r.status };
          return r.json();
        },
        [u.toString(), template.auth],
      ).catch((err) => ({ __error: String(err) }));
      if (data && !data.__error) collectShifts(data, found);
      await page.waitForTimeout(250);
    }
    await page.waitForTimeout(cfg.captureSettleMs);
    return { shifts: [...found.values()], myOid, loggedIn: true };
  });
}
