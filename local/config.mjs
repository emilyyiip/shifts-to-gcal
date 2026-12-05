// Local tool configuration + file locations. Everything lives under local/.data/
// (git-ignored) so each person's tokens and browser profile stay on their machine.
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
const dataDir = join(here, '.data');
mkdirSync(dataDir, { recursive: true });

export const paths = {
  dataDir,
  browserProfile: join(dataDir, 'teams-profile'),
  googleToken: join(dataDir, 'google-token.json'),
  state: join(dataDir, 'state.json'), // { calendarId }
  googleCredentials: join(here, 'google_credentials.json'),
  lastShifts: join(dataDir, 'last-shifts.json'),
};

const DEFAULTS = {
  calendarName: 'Shifts',
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Los_Angeles',
  // Rolling window (used only when windowStart/windowEnd are not set):
  daysBack: 7,
  daysAhead: 90,
  // Fixed window, e.g. a single quarter. ISO dates "YYYY-MM-DD" or null.
  windowStart: null,
  windowEnd: null,
  // Only keep shifts whose title contains one of these (case-insensitive). [] = keep all.
  includeTitles: [],
  reminderMinutes: 60, // or "none"
  captureSettleMs: 6000, // how long to let the Shifts page load its data
};

export function loadConfig() {
  const file = join(here, 'config.json');
  const overrides = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  return { ...DEFAULTS, ...overrides };
}

/** The date range to sync: the fixed window if set, else the rolling one. */
export function syncWindow(cfg) {
  if (cfg.windowStart && cfg.windowEnd) {
    return { start: new Date(`${cfg.windowStart}T00:00:00`), end: new Date(`${cfg.windowEnd}T23:59:59`) };
  }
  const now = Date.now();
  return { start: new Date(now - cfg.daysBack * 86400e3), end: new Date(now + cfg.daysAhead * 86400e3) };
}
