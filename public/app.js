// Front end for Shifts → Google Calendar. No framework; talks to /api/*.

const ERRORS = {
  admin_consent:
    'UCSD IT needs to approve this app before anyone can sign in (it reads Teams Shifts). ' +
    'Send them this approval link: ' + location.origin + '/api/admin-consent',
  cancelled: 'Microsoft sign-in was cancelled.',
  google_cancelled: 'Google connection was cancelled.',
  google_scope: 'Please allow calendar access on the Google screen (the checkbox), then try again.',
  signed_out: 'You were signed out. Please sign in again.',
};

const $$ = (sel) => document.querySelectorAll(sel);
const setField = (name, value) => $$(`[data-field="${name}"]`).forEach((el) => (el.textContent = value ?? ''));
const field = (name) => document.querySelector(`[data-field="${name}"]`);

function show(view) {
  $$('[data-view]').forEach((el) => (el.hidden = el.dataset.view !== view));
}

function banner(text, kind = 'error') {
  const el = document.getElementById('banner');
  el.hidden = !text;
  el.className = `banner ${kind}`;
  el.textContent = text || '';
}

async function api(path, body) {
  const r = await fetch(path, body === undefined
    ? { credentials: 'same-origin' }
    : { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(data.message || data.error || r.statusText);
    e.code = data.error;
    throw e;
  }
  return data;
}

const ago = (iso) => {
  const s = Math.round((Date.now() - new Date(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} hr ago`;
  return new Date(iso).toLocaleString();
};

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

function render(me) {
  setField('name', me.name);
  setField('email', me.email ? `(${me.email})` : '');
  setField('calendarName', me.calendarName);

  if (!me.google.connected) {
    if (me.lastSync?.status === 'google_reconnect') banner('Google access expired or was removed. Please connect again.');
    return show('connect');
  }
  show('connected');
  setField('googleEmail', me.google.email || 'Google account');

  const ls = me.lastSync;
  const dot = field('dot');
  if (!ls) {
    dot.className = 'dot pending';
    setField('statusTitle', 'Waiting for first sync');
    setField('statusDetail', '');
  } else if (ls.status === 'ok') {
    const s = ls.summary || {};
    const changes = [s.created && `${s.created} added`, s.updated && `${s.updated} updated`, s.deleted && `${s.deleted} removed`]
      .filter(Boolean).join(', ');
    dot.className = 'dot ok';
    setField('statusTitle', `Synced ${ago(ls.at)}`);
    setField('statusDetail', `${s.total ?? 0} shift${s.total === 1 ? '' : 's'} in range${changes ? ` · ${changes}` : ' · no changes'}`);
  } else if (ls.status === 'microsoft_reconnect') {
    dot.className = 'dot bad';
    setField('statusTitle', 'Microsoft sign-in expired');
    setField('statusDetail', 'Sign out and sign in again to resume syncing.');
  } else {
    dot.className = 'dot bad';
    setField('statusTitle', `Last sync failed (${ago(ls.at)})`);
    setField('statusDetail', ls.error || 'Unknown error');
  }

  const list = field('shifts');
  list.replaceChildren();
  const upcoming = ls?.summary?.upcoming || [];
  if (!upcoming.length) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = ls ? 'No upcoming published shifts.' : '—';
    list.append(li);
  }
  for (const s of upcoming) {
    const li = document.createElement('li');
    const when = document.createElement('span');
    when.className = 'when';
    when.textContent = `${dayFmt.format(new Date(s.start))} · ${timeFmt.format(new Date(s.start))}–${timeFmt.format(new Date(s.end))}`;
    const what = document.createElement('span');
    what.textContent = s.title;
    const team = document.createElement('span');
    team.className = 'muted';
    team.textContent = s.team || '';
    li.append(when, what, team);
    list.append(li);
  }
}

async function load() {
  const q = new URLSearchParams(location.search);
  if (q.get('error')) banner(ERRORS[q.get('error')] || q.get('error'));
  if (q.get('connected')) banner('Google Calendar connected. Your shifts are syncing.', 'ok');
  if (q.size) history.replaceState(null, '', '/');

  let me;
  try {
    me = await api('/api/me');
  } catch (e) {
    if (e.code === 'signed_out') return show('signin');
    banner(`Couldn't load your status: ${e.message}`);
    return show('signin');
  }
  render(me);

  // Opening the page refreshes things if the last sync is stale.
  const stale = !me.lastSync || Date.now() - new Date(me.lastSync.at) > 10 * 60e3 || me.lastSync.status !== 'ok';
  if (me.google.connected && stale) sync();
}

async function sync() {
  const btn = document.querySelector('[data-action="sync"]');
  btn.disabled = true;
  btn.textContent = 'Syncing…';
  try {
    render(await api('/api/sync', {}));
  } catch (e) {
    banner(`Sync failed: ${e.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Sync now';
  }
}

document.addEventListener('click', async (ev) => {
  const action = ev.target.closest('[data-action]')?.dataset.action;
  if (!action) return;
  if (action === 'sync') return sync();
  if (action === 'signout') {
    await api('/api/auth/logout', {}).catch(() => {});
    banner('');
    return show('signin');
  }
  if (action === 'disconnect-open') return (field('confirm').hidden = false);
  if (action === 'disconnect-cancel') return (field('confirm').hidden = true);
  if (action === 'disconnect') {
    try {
      await api('/api/disconnect', { deleteCalendar: field('deleteCalendar').checked });
      banner('Syncing stopped and your data was deleted.', 'ok');
      show('signin');
    } catch (e) {
      banner(`Couldn't disconnect: ${e.message}`);
    }
  }
});

load();
