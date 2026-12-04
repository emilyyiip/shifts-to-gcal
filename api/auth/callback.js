// GET /api/auth/callback <- Microsoft sign-in redirect
import { route, checkOAuthState, setSession, redirect } from '../../lib/http.js';
import { exchangeMsCode } from '../../lib/microsoft.js';
import { encrypt } from '../../lib/crypto.js';
import { upsertUser } from '../../lib/db.js';

export default route(['GET'], async (req, res) => {
  const { code, state, error, error_description: desc } = req.query;
  const fail = (reason) => redirect(res, `/?error=${encodeURIComponent(reason)}`);

  if (error) {
    // AADSTS65001 / AADSTS90094: Schedule.Read.All hasn't been approved by UCSD IT yet.
    if (/AADSTS(65001|90094|90008)|consent|admin/i.test(`${error} ${desc}`)) return fail('admin_consent');
    if (error === 'access_denied') return fail('cancelled');
    return fail(String(desc || error).split(/\r?\n/)[0]);
  }

  try {
    checkOAuthState(req, res, state);
    const ms = await exchangeMsCode(code);
    const id = `${ms.tid}:${ms.oid}`;
    await upsertUser(id, {
      tenant_id: ms.tid,
      user_id: ms.oid,
      display_name: ms.name,
      upn: ms.upn,
      ms_refresh_token_enc: encrypt(ms.refreshToken),
    });
    setSession(res, id);
    redirect(res, '/');
  } catch (e) {
    console.error(e);
    fail(e.message);
  }
});
