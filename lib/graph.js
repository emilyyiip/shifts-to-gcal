// Microsoft Graph: read the signed-in user's published shifts across their teams.
const GRAPH = 'https://graph.microsoft.com/v1.0';

async function getAll(token, url) {
  const items = [];
  while (url) {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) {
      const e = new Error(`Microsoft Graph ${r.status}: ${(await r.text()).slice(0, 300)}`);
      e.status = r.status;
      throw e;
    }
    const data = await r.json();
    items.push(...(data.value || []));
    url = data['@odata.nextLink'];
  }
  return items;
}

const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, '.000Z');

export async function fetchMyShifts(token, userId, start, end) {
  const teams = await getAll(token, `${GRAPH}/me/joinedTeams`);
  const filter = encodeURIComponent(
    `sharedShift/startDateTime ge ${iso(start)} and sharedShift/endDateTime le ${iso(end)}`,
  );
  const perTeam = await Promise.all(
    teams.map(async (team) => {
      try {
        const shifts = await getAll(token, `${GRAPH}/teams/${team.id}/schedule/shifts?$filter=${filter}`);
        return shifts.map((s) => ({ ...s, _teamName: team.displayName }));
      } catch (e) {
        if (e.status === 403 || e.status === 404) return []; // team has no Shifts schedule
        throw e;
      }
    }),
  );
  // Only published shifts assigned to this user
  return perTeam.flat().filter((s) => s.userId === userId && s.sharedShift);
}
