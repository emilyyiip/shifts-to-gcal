// Small helpers for reading configuration from environment variables.

export function env(name, fallback) {
  const v = process.env[name];
  if (v !== undefined && v !== '') return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing environment variable ${name}`);
}

/** e.g. "shifts-to-gcal.vercel.app" (no protocol, no trailing slash) */
export const appDomain = () => env('APP_DOMAIN').replace(/^https?:\/\//, '').replace(/\/$/, '');
export const baseUrl = () => `https://${appDomain()}`;

export const settings = () => ({
  calendarName: env('CALENDAR_NAME', 'Shifts'),
  timeZone: env('TIME_ZONE', 'America/Los_Angeles'),
  daysBack: Number(env('SYNC_DAYS_BACK', '7')),
  daysAhead: Number(env('SYNC_DAYS_AHEAD', '90')),
  // minutes before a shift for a popup reminder; "none" = no reminder
  reminderMinutes: env('REMINDER_MINUTES', '60'),
});
