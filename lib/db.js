// Supabase storage. Table schema: supabase/schema.sql
import { createClient } from '@supabase/supabase-js';
import { env } from './env.js';

const TABLE = 'shift_sync_users';
let client;
const db = () =>
  (client ??= createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  }));

const now = () => new Date().toISOString();

export async function getUser(id) {
  const { data, error } = await db().from(TABLE).select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

/** Insert or update (only the columns given). */
export async function upsertUser(id, fields) {
  const { data, error } = await db()
    .from(TABLE)
    .upsert({ id, ...fields, updated_at: now() })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateUser(id, fields) {
  const { data, error } = await db()
    .from(TABLE)
    .update({ ...fields, updated_at: now() })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteUser(id) {
  const { error } = await db().from(TABLE).delete().eq('id', id);
  if (error) throw error;
}

/** Connected users not synced since `olderThan`, oldest first. */
export async function dueUsers(limit, olderThan) {
  const { data, error } = await db()
    .from(TABLE)
    .select('*')
    .not('google_refresh_token_enc', 'is', null)
    .not('ms_refresh_token_enc', 'is', null)
    .or(`last_sync_at.is.null,last_sync_at.lt.${olderThan.toISOString()}`)
    .order('last_sync_at', { ascending: true, nullsFirst: true })
    .limit(limit);
  if (error) throw error;
  return data;
}
