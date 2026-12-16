-- Vdwlkrs Activate: remember your Activate username for "Sync from Activate"
-- Paste into Supabase > SQL Editor > New query, then click Run. Safe to run more than once.
alter table public.user_settings add column if not exists activate_username text
  check (activate_username is null or activate_username ~ '^[A-Za-z0-9_.\-]{1,40}$');
