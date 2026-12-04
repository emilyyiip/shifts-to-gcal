#!/usr/bin/env python3
"""
Mirror your Microsoft Teams Shifts into a Google Calendar.

Each run:
  1. Reads every *published* shift assigned to you (Microsoft Graph).
  2. Reads every event this script previously created (tagged with a private
     extended property) in the target Google Calendar.
  3. Creates new events, updates changed ones, deletes ones whose shift is gone.

Safe to run repeatedly; run it on a schedule (see README) to keep things in sync.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import msal
import requests
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import InstalledAppFlow
from googleapiclient.discovery import build

HERE = Path(__file__).resolve().parent
CONFIG_PATH = HERE / "config.json"
MS_CACHE_PATH = HERE / ".ms_token_cache.json"
GOOGLE_CLIENT_PATH = HERE / "google_credentials.json"
GOOGLE_TOKEN_PATH = HERE / ".google_token.json"

GRAPH = "https://graph.microsoft.com/v1.0"
MS_SCOPES = ["User.Read", "Team.ReadBasic.All", "Schedule.Read.All"]
GOOGLE_SCOPES = ["https://www.googleapis.com/auth/calendar"]
TAG = "teamsShiftsSync"  # private extended property marking our events

# Shifts theme -> Google Calendar colorId (https://developers.google.com/calendar/api/v3/reference/colors)
THEME_COLORS = {
    "blue": "9", "darkBlue": "9", "green": "10", "darkGreen": "10",
    "purple": "3", "darkPurple": "3", "pink": "4", "darkPink": "4",
    "yellow": "5", "darkYellow": "5", "gray": "8", "white": "8",
}


def log(msg: str) -> None:
    print(f"[{datetime.now():%Y-%m-%d %H:%M:%S}] {msg}", flush=True)


def load_config() -> dict:
    if not CONFIG_PATH.exists():
        sys.exit(f"Missing {CONFIG_PATH.name}. Copy config.example.json to config.json and fill it in.")
    cfg = json.loads(CONFIG_PATH.read_text())
    cfg.setdefault("tenant", "organizations")
    cfg.setdefault("calendar_name", "Shifts")
    cfg.setdefault("days_back", 7)
    cfg.setdefault("days_ahead", 90)
    cfg.setdefault("team_names", [])  # empty = all teams
    cfg.setdefault("reminder_minutes", None)
    return cfg


# ---------------------------------------------------------------- Microsoft --

def ms_token(cfg: dict, interactive: bool) -> str:
    cache = msal.SerializableTokenCache()
    if MS_CACHE_PATH.exists():
        cache.deserialize(MS_CACHE_PATH.read_text())
    app = msal.PublicClientApplication(
        cfg["azure_client_id"],
        authority=f"https://login.microsoftonline.com/{cfg['tenant']}",
        token_cache=cache,
    )
    result = None
    accounts = app.get_accounts()
    if accounts:
        result = app.acquire_token_silent(MS_SCOPES, account=accounts[0])
    if not result:
        if not interactive:
            sys.exit("Microsoft sign-in expired. Run `python sync.py --login` once to sign in again.")
        flow = app.initiate_device_flow(scopes=MS_SCOPES)
        if "user_code" not in flow:
            sys.exit(f"Could not start Microsoft sign-in: {flow}")
        print(flow["message"], flush=True)
        result = app.acquire_token_by_device_flow(flow)
    if cache.has_state_changed:
        MS_CACHE_PATH.write_text(cache.serialize())
        MS_CACHE_PATH.chmod(0o600)
    if "access_token" not in result:
        sys.exit(f"Microsoft sign-in failed: {result.get('error')}: {result.get('error_description')}")
    return result["access_token"]


def graph_get_all(session: requests.Session, url: str, params: dict | None = None) -> list[dict]:
    items: list[dict] = []
    while url:
        r = session.get(url, params=params)
        params = None  # nextLink already contains the query
        r.raise_for_status()
        data = r.json()
        items.extend(data.get("value", []))
        url = data.get("@odata.nextLink")
    return items


def fetch_my_shifts(cfg: dict, token: str, start: datetime, end: datetime) -> dict[str, dict]:
    s = requests.Session()
    s.headers["Authorization"] = f"Bearer {token}"

    me = s.get(f"{GRAPH}/me")
    me.raise_for_status()
    my_id = me.json()["id"]
    teams = graph_get_all(s, f"{GRAPH}/me/joinedTeams")
    wanted = {n.lower() for n in cfg["team_names"]}

    iso = lambda d: d.strftime("%Y-%m-%dT%H:%M:%S.000Z")
    flt = f"sharedShift/startDateTime ge {iso(start)} and sharedShift/endDateTime le {iso(end)}"

    shifts: dict[str, dict] = {}
    for team in teams:
        name = team.get("displayName", "")
        if wanted and name.lower() not in wanted:
            continue
        try:
            items = graph_get_all(s, f"{GRAPH}/teams/{team['id']}/schedule/shifts", {"$filter": flt})
        except requests.HTTPError as e:
            if e.response.status_code in (403, 404):
                continue  # team has no Shifts schedule, or you can't see it
            raise
        for sh in items:
            if sh.get("userId") != my_id or not sh.get("sharedShift"):
                continue
            sh["_teamName"] = name
            shifts[sh["id"]] = sh
    return shifts


# ------------------------------------------------------------------- Google --

def google_service(interactive: bool):
    creds = None
    if GOOGLE_TOKEN_PATH.exists():
        creds = Credentials.from_authorized_user_file(str(GOOGLE_TOKEN_PATH), GOOGLE_SCOPES)
    if creds and creds.expired and creds.refresh_token:
        try:
            creds.refresh(Request())
        except Exception:
            creds = None
    if not creds or not creds.valid:
        if not interactive:
            sys.exit("Google sign-in expired. Run `python sync.py --login` once to sign in again.")
        if not GOOGLE_CLIENT_PATH.exists():
            sys.exit(f"Missing {GOOGLE_CLIENT_PATH.name}. See README step 2.")
        flow = InstalledAppFlow.from_client_secrets_file(str(GOOGLE_CLIENT_PATH), GOOGLE_SCOPES)
        creds = flow.run_local_server(port=0)
    GOOGLE_TOKEN_PATH.write_text(creds.to_json())
    GOOGLE_TOKEN_PATH.chmod(0o600)
    return build("calendar", "v3", credentials=creds, cache_discovery=False)


def get_or_create_calendar(svc, name: str) -> str:
    if name.lower() == "primary":
        return "primary"
    page = None
    while True:
        resp = svc.calendarList().list(pageToken=page).execute()
        for c in resp.get("items", []):
            if c.get("summary") == name:
                return c["id"]
        page = resp.get("nextPageToken")
        if not page:
            break
    cal = svc.calendars().insert(body={"summary": name}).execute()
    log(f"Created Google calendar '{name}'")
    return cal["id"]


def existing_events(svc, cal_id: str, start: datetime, end: datetime) -> dict[str, dict]:
    events: dict[str, dict] = {}
    page = None
    while True:
        resp = svc.events().list(
            calendarId=cal_id,
            privateExtendedProperty=f"{TAG}=1",
            timeMin=start.isoformat(),
            timeMax=end.isoformat(),
            singleEvents=True,
            showDeleted=False,
            maxResults=2500,
            pageToken=page,
        ).execute()
        for ev in resp.get("items", []):
            sid = ev.get("extendedProperties", {}).get("private", {}).get("shiftId")
            if sid:
                events[sid] = ev
        page = resp.get("nextPageToken")
        if not page:
            return events


def event_body(shift: dict, cfg: dict) -> dict:
    ss = shift["sharedShift"]
    lines = []
    if shift.get("_teamName"):
        lines.append(f"Team: {shift['_teamName']}")
    if ss.get("notes"):
        lines.append(ss["notes"])
    for a in ss.get("activities") or []:
        lines.append(f"- {a.get('displayName', 'Activity')}: {a['startDateTime']} → {a['endDateTime']}")
    body = {
        "summary": ss.get("displayName") or "Shift",
        "description": "\n".join(lines),
        "start": {"dateTime": ss["startDateTime"]},
        "end": {"dateTime": ss["endDateTime"]},
    }
    color = THEME_COLORS.get(ss.get("theme", ""))
    if color:
        body["colorId"] = color
    if cfg["reminder_minutes"] is not None:
        body["reminders"] = {
            "useDefault": False,
            "overrides": [{"method": "popup", "minutes": int(cfg["reminder_minutes"])}],
        }
    digest = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()[:16]
    body["extendedProperties"] = {"private": {TAG: "1", "shiftId": shift["id"], "hash": digest}}
    return body


# --------------------------------------------------------------------- main --

def main() -> None:
    ap = argparse.ArgumentParser(description="Mirror Microsoft Teams Shifts into Google Calendar.")
    ap.add_argument("--login", action="store_true", help="Allow interactive sign-in (first run).")
    ap.add_argument("--dry-run", action="store_true", help="Show what would change, change nothing.")
    args = ap.parse_args()

    cfg = load_config()
    now = datetime.now(timezone.utc).replace(microsecond=0)
    start = now - timedelta(days=cfg["days_back"])
    end = now + timedelta(days=cfg["days_ahead"])

    token = ms_token(cfg, interactive=args.login)
    svc = google_service(interactive=args.login)
    cal_id = get_or_create_calendar(svc, cfg["calendar_name"])

    shifts = fetch_my_shifts(cfg, token, start, end)
    events = existing_events(svc, cal_id, start, end)
    log(f"Found {len(shifts)} shift(s) in Teams, {len(events)} synced event(s) in Google")

    created = updated = deleted = 0
    for sid, shift in shifts.items():
        body = event_body(shift, cfg)
        ev = events.get(sid)
        if ev is None:
            log(f"+ {body['summary']} @ {body['start']['dateTime']}")
            if not args.dry_run:
                svc.events().insert(calendarId=cal_id, body=body).execute()
            created += 1
        elif ev.get("extendedProperties", {}).get("private", {}).get("hash") != body["extendedProperties"]["private"]["hash"]:
            log(f"~ {body['summary']} @ {body['start']['dateTime']}")
            if not args.dry_run:
                svc.events().update(calendarId=cal_id, eventId=ev["id"], body=body).execute()
            updated += 1

    for sid, ev in events.items():
        if sid not in shifts:
            log(f"- {ev.get('summary')} @ {ev.get('start', {}).get('dateTime')}")
            if not args.dry_run:
                svc.events().delete(calendarId=cal_id, eventId=ev["id"]).execute()
            deleted += 1

    log(f"Done: {created} created, {updated} updated, {deleted} deleted" + (" (dry run)" if args.dry_run else ""))


if __name__ == "__main__":
    main()
