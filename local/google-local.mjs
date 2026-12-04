// Google Calendar auth for the local tool, using the OAuth "desktop app" loopback flow.
// Each person signs in with their own Google account in their own browser; the refresh
// token is saved only on their machine (local/.data/google-token.json).
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { exec } from 'node:child_process';
import { paths } from './config.mjs';

const SCOPES = 'openid email https://www.googleapis.com/auth/calendar.app.created';

function clientCreds() {
  if (!existsSync(paths.googleCredentials)) {
    throw new Error(
      `Missing ${paths.googleCredentials}\n` +
        'Download an OAuth "Desktop app" client JSON from Google Cloud and save it there (see local/README.md).',
    );
  }
  const j = JSON.parse(readFileSync(paths.googleCredentials, 'utf8'));
  const c = j.installed || j.web || j;
  if (!c.client_id || !c.client_secret) throw new Error('google_credentials.json is not a valid OAuth client file');
  return { clientId: c.client_id, clientSecret: c.client_secret };
}

const openBrowser = (url) => {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start ""' : 'xdg-open';
  exec(`${cmd} "${url}"`);
};

async function tokenRequest(params) {
  const { clientId, clientSecret } = clientCreds();
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(`Google token error: ${data.error}: ${data.error_description || ''}`);
  return data;
}

/** Interactive sign-in via a localhost redirect. Saves the refresh token. */
export async function loginGoogle() {
  const { clientId } = clientCreds();
  const state = randomBytes(16).toString('hex');

  const { code, redirectUri } = await new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const u = new URL(req.url, `http://127.0.0.1`);
      if (u.pathname !== '/') return res.end();
      res.setHeader('Content-Type', 'text/html');
      if (u.searchParams.get('state') !== state || !u.searchParams.get('code')) {
        res.end('<p>Sign-in failed. You can close this tab and try again.</p>');
        server.close();
        return reject(new Error(u.searchParams.get('error') || 'no code returned'));
      }
      res.end('<p>Connected! You can close this tab and go back to the terminal.</p>');
      server.close();
      resolve({ code: u.searchParams.get('code'), redirectUri: `http://127.0.0.1:${server.address().port}` });
    });
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const p = new URLSearchParams({
        client_id: clientId,
        redirect_uri: `http://127.0.0.1:${port}`,
        response_type: 'code',
        scope: SCOPES,
        access_type: 'offline',
        prompt: 'consent',
        state,
      });
      const url = `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
      console.log('\nOpening Google sign-in in your browser. If it does not open, paste this URL:\n' + url + '\n');
      openBrowser(url);
    });
    setTimeout(() => { server.close(); reject(new Error('Timed out waiting for Google sign-in')); }, 5 * 60e3);
  });

  const t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
  if (!t.refresh_token) throw new Error('Google did not return a refresh token. Remove the app at myaccount.google.com and retry.');
  let email = null;
  if (t.id_token) email = JSON.parse(Buffer.from(t.id_token.split('.')[1], 'base64url').toString()).email || null;
  writeFileSync(paths.googleToken, JSON.stringify({ refresh_token: t.refresh_token, email }, null, 2));
  return email;
}

export function googleEmail() {
  return existsSync(paths.googleToken) ? JSON.parse(readFileSync(paths.googleToken, 'utf8')).email : null;
}

/** A fresh access token, or throws if the user hasn't signed in / access was revoked. */
export async function googleAccessToken() {
  if (!existsSync(paths.googleToken)) throw new Error('Not connected to Google. Run `npm run connect` first.');
  const { refresh_token } = JSON.parse(readFileSync(paths.googleToken, 'utf8'));
  const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token });
  return t.access_token;
}
