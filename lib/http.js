// Shared helpers for API routes: sessions (signed cookies), auth, responses.
import { randomBytes } from 'node:crypto';
import { signState, verifyState } from './crypto.js';
import { getUser } from './db.js';
import { settings } from './env.js';

const SESSION_COOKIE = 'sid';
const NONCE_COOKIE = 'oauth_nonce';
const SESSION_DAYS = 60;

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function cookie(name, value, maxAgeSec) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

function appendCookie(res, c) {
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', [...(Array.isArray(prev) ? prev : prev ? [prev] : []), c]);
}

export function setSession(res, userId) {
  const exp = Date.now() + SESSION_DAYS * 86400e3;
  appendCookie(res, cookie(SESSION_COOKIE, signState({ uid: userId, exp }), SESSION_DAYS * 86400));
}

export function clearSession(res) {
  appendCookie(res, cookie(SESSION_COOKIE, '', 0));
}

/** OAuth `state`: signed, short-lived, and bound to this browser via a nonce cookie. */
export function makeOAuthState(res, extra = {}) {
  const nonce = randomBytes(16).toString('base64url');
  appendCookie(res, cookie(NONCE_COOKIE, nonce, 600));
  return signState({ ...extra, nonce, exp: Date.now() + 10 * 60e3 });
}

export function checkOAuthState(req, res, state) {
  const payload = verifyState(state);
  if (!payload.nonce || payload.nonce !== parseCookies(req)[NONCE_COOKIE]) {
    throw new Error('Sign-in session mismatch. Please try again.');
  }
  appendCookie(res, cookie(NONCE_COOKIE, '', 0));
  return payload;
}

/** Wrap a route: method check, CSRF check for POST, JSON error handling. */
export function route(methods, fn) {
  return async (req, res) => {
    if (!methods.includes(req.method)) {
      res.setHeader('Allow', methods.join(', '));
      return res.status(405).json({ error: 'method_not_allowed' });
    }
    // Cross-site forms can't send JSON without a CORS preflight, so this blocks CSRF on POSTs.
    if (req.method === 'POST' && !String(req.headers['content-type'] || '').startsWith('application/json')) {
      return res.status(415).json({ error: 'json_required' });
    }
    try {
      await fn(req, res);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) res.status(500).json({ error: 'server_error', message: e.message });
    }
  };
}

/**
 * Returns the signed-in user's row. If signed out, responds (401 JSON, or a redirect
 * home for browser navigations with `{ redirect: true }`) and returns null.
 */
export async function requireUser(req, res, { redirect: nav = false } = {}) {
  const signedOut = () => {
    if (nav) redirect(res, '/?error=signed_out');
    else res.status(401).json({ error: 'signed_out' });
    return null;
  };
  let uid;
  try {
    uid = verifyState(parseCookies(req)[SESSION_COOKIE]).uid;
  } catch {
    return signedOut();
  }
  const user = await getUser(uid);
  if (!user) {
    clearSession(res);
    return signedOut();
  }
  return user;
}

/** What the browser is allowed to see. Never includes tokens. */
export function publicStatus(user) {
  return {
    name: user.display_name,
    email: user.upn,
    calendarName: settings().calendarName,
    google: { connected: Boolean(user.google_refresh_token_enc), email: user.google_email },
    lastSync: user.last_sync_at
      ? {
          at: user.last_sync_at,
          status: user.last_sync_status,
          error: user.last_sync_error,
          summary: user.last_sync_summary,
        }
      : null,
  };
}

export function redirect(res, location) {
  res.statusCode = 302;
  res.setHeader('Location', location);
  res.end();
}
