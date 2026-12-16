-- Vdwlkrs Activate: remember which Activate location you picked
-- Paste into Supabase > SQL Editor > New query, then click Run. Safe to run more than once.
alter table public.user_settings add column if not exists location text
  check (location is null or length(location) <= 80);
