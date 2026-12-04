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
  daysBack: 7,
  daysAhead: 90,
  reminderMinutes: 60, // or "none"
  captureSettleMs: 6000, // how long to let the Shifts page load its data
};

export function loadConfig() {
  const file = join(here, 'config.json');
  const overrides = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  return { ...DEFAULTS, ...overrides };
}
