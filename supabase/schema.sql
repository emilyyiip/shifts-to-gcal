-- Run in the Supabase SQL editor.

create table if not exists shift_sync_users (
  id                        text primary key,          -- "<tenantId>:<microsoftUserId>"
  tenant_id                 text not null,
  user_id                   text not null,             -- Microsoft object id (matches shift.userId)
  display_name              text,
  upn                       text,
  ms_refresh_token_enc      text,                      -- AES-256-GCM encrypted
  google_refresh_token_enc  text,                      -- AES-256-GCM encrypted
  google_email              text,
  google_calendar_id        text,
  last_sync_at              timestamptz,
  last_sync_status          text,                      -- ok | error | microsoft_reconnect | google_reconnect
  last_sync_error           text,
  last_sync_summary         jsonb,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);

create index if not exists shift_sync_users_due on shift_sync_users (last_sync_at nulls first);

-- Row level security ON with no policies: the public anon key can't read anything.
-- Only the server (service role key) can.
alter table shift_sync_users enable row level security;


-- ---------------------------------------------------------------------------
-- Background sync every 15 minutes (free; Vercel Hobby cron only runs daily).
-- Replace YOUR-DOMAIN and YOUR-CRON-SECRET, then run this block.
-- ---------------------------------------------------------------------------
-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
--
-- select cron.schedule(
--   'shifts-to-gcal-sync',
--   '*/15 * * * *',
--   $$
--   select net.http_get(
--     url := 'https://YOUR-DOMAIN/api/cron',
--     headers := jsonb_build_object('Authorization', 'Bearer YOUR-CRON-SECRET'),
--     timeout_milliseconds := 60000
--   );
--   $$
-- );
--
-- To stop it:  select cron.unschedule('shifts-to-gcal-sync');
