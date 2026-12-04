// Microsoft sign-in (UCSD tenant only) and Graph tokens.
import { env, baseUrl } from './env.js';

export const MS_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'https://graph.microsoft.com/User.Read',
  'https://graph.microsoft.com/Team.ReadBasic.All',
  'https://graph.microsoft.com/Schedule.Read.All',
];

/** The user needs to sign in again (refresh token revoked/expired, or consent missing). */
export class MsInteractionRequired extends Error {}

const tenant = () => env('AZURE_TENANT_ID');
const authority = () => `https://login.microsoftonline.com/${tenant()}/oauth2/v2.0`;
const redirectUri = () => `${baseUrl()}/api/auth/callback`;

export function msAuthUrl(state) {
  const p = new URLSearchParams({
    client_id: env('AZURE_CLIENT_ID'),
    response_type: 'code',
    redirect_uri: redirectUri(),
    response_mode: 'query',
    scope: MS_SCOPES.join(' '),
    state,
  });
  return `${authority()}/authorize?${p}`;
}

async function tokenRequest(params) {
  const r = await fetch(`${authority()}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env('AZURE_CLIENT_ID'),
      client_secret: env('AZURE_CLIENT_SECRET'),
      scope: MS_SCOPES.join(' '),
      ...params,
    }),
  });
  const data = await r.json();
  if (!r.ok) {
    const desc = String(data.error_description || '').split(/\r?\n/)[0];
    if (['invalid_grant', 'interaction_required', 'consent_required'].includes(data.error)) {
      throw new MsInteractionRequired(desc || data.error);
    }
    throw new Error(`Microsoft token error: ${data.error}: ${desc}`);
  }
  return data; // { access_token, refresh_token, id_token, ... }
}

/** Exchange the sign-in code. Returns tokens + who signed in. */
export async function exchangeMsCode(code) {
  const d = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri() });
  // id_token came directly from Microsoft's token endpoint over TLS, so reading its claims is safe here.
  const claims = JSON.parse(Buffer.from(d.id_token.split('.')[1], 'base64url').toString());
  if (claims.tid !== tenant()) throw new Error('This site is only for UCSD accounts.');
  return {
    accessToken: d.access_token,
    refreshToken: d.refresh_token,
    tid: claims.tid,
    oid: claims.oid,
    name: claims.name,
    upn: claims.preferred_username || claims.email,
  };
}

export const refreshMicrosoft = (refreshToken) =>
  tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken });

/** Tenant-wide approval link for UCSD IT. */
export function adminConsentUrl() {
  const p = new URLSearchParams({
    client_id: env('AZURE_CLIENT_ID'),
    scope: 'https://graph.microsoft.com/.default',
    redirect_uri: `${baseUrl()}/admin-consent-done`,
  });
  return `https://login.microsoftonline.com/${tenant()}/v2.0/adminconsent?${p}`;
}
