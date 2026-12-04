// Google OAuth + a tiny Calendar API client (plain fetch, no SDK).
import { env, baseUrl } from './env.js';
import { TAG } from './shift-events.js';
export { TAG };

// calendar.app.created = can only see/edit calendars this app creates (least privilege).
export const GOOGLE_SCOPES = env(
  'GOOGLE_SCOPES',
  'openid email https://www.googleapis.com/auth/calendar.app.created',
);

export class GoogleReauthRequired extends Error {}

const redirectUri = () => `${baseUrl()}/api/google/callback`;

export function googleAuthUrl(state) {
  const p = new URLSearchParams({
    client_id: env('GOOGLE_CLIENT_ID'),
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: GOOGLE_SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

async function tokenRequest(params) {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env('GOOGLE_CLIENT_ID'),
      client_secret: env('GOOGLE_CLIENT_SECRET'),
      ...params,
    }),
  });
  const data = await r.json();
  if (!r.ok) {
    if (data.error === 'invalid_grant') throw new GoogleReauthRequired('Google access was revoked or expired');
    throw new Error(`Google token error: ${data.error}: ${data.error_description || ''}`);
  }
  return data;
}

export async function exchangeGoogleCode(code) {
  const d = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri() });
  let email = null;
  if (d.id_token) {
    // Came straight from Google's token endpoint over TLS, so reading claims is fine here.
    email = JSON.parse(Buffer.from(d.id_token.split('.')[1], 'base64url').toString()).email || null;
  }
  return { refreshToken: d.refresh_token, email, scope: d.scope || '' };
}

export async function googleAccessToken(refreshToken) {
  return (await tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken })).access_token;
}

export async function revokeGoogle(token) {
  await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: 'POST' }).catch(() => {});
}

export function calendarClient(accessToken) {
  async function call(method, path, { body, query } = {}) {
    const url = new URL(`https://www.googleapis.com/calendar/v3${path}`);
    for (const [k, v] of Object.entries(query || {})) if (v != null) url.searchParams.set(k, v);
    const r = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${accessToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 204) return null;
    const data = await r.json().catch(() => null);
    if (!r.ok) {
      const e = new Error(`Google Calendar ${method} ${path}: ${r.status} ${data?.error?.message || ''}`);
      e.status = r.status;
      throw e;
    }
    return data;
  }
  const cal = (id) => `/calendars/${encodeURIComponent(id)}`;

  return {
    createCalendar: (summary, timeZone) => call('POST', '/calendars', { body: { summary, timeZone } }),
    deleteCalendar: (calId) => call('DELETE', cal(calId)),

    /** Map of shiftId -> event, for events this app created. */
    async listSyncedEvents(calId, start, end) {
      const events = new Map();
      let pageToken;
      do {
        const d = await call('GET', `${cal(calId)}/events`, {
          query: {
            privateExtendedProperty: `${TAG}=1`,
            timeMin: start.toISOString(),
            timeMax: end.toISOString(),
            singleEvents: 'true',
            maxResults: '2500',
            pageToken,
          },
        });
        for (const ev of d.items || []) {
          const sid = ev.extendedProperties?.private?.shiftId;
          if (sid) events.set(sid, ev);
        }
        pageToken = d.nextPageToken;
      } while (pageToken);
      return events;
    },

    insertEvent: (calId, body) => call('POST', `${cal(calId)}/events`, { body }),
    updateEvent: (calId, eventId, body) => call('PUT', `${cal(calId)}/events/${encodeURIComponent(eventId)}`, { body }),
    async deleteEvent(calId, eventId) {
      try {
        await call('DELETE', `${cal(calId)}/events/${encodeURIComponent(eventId)}`);
      } catch (e) {
        if (e.status !== 404 && e.status !== 410) throw e; // already gone is fine
      }
    },
  };
}
