-- Vdwlkrs Activate: keep-alive
-- Supabase pauses free projects after about a week with no activity.
-- A GitHub Action calls keep_alive() twice a week so that never happens.
-- Paste into Supabase > SQL Editor > New query, then click Run. Safe to run more than once.

create table if not exists public.keep_alive (
  id integer primary key default 1 check (id = 1),
  pinged_at timestamptz not null default now(),
  pings bigint not null default 0
);

alter table public.keep_alive enable row level security;
-- No read or write rules: only the function below touches this table.

create or replace function public.keep_alive()
returns timestamptz
language sql security definer set search_path = ''
as $$
  insert into public.keep_alive (id, pinged_at, pings) values (1, now(), 1)
  on conflict (id) do update set pinged_at = now(), pings = public.keep_alive.pings + 1
  returning pinged_at;
$$;

revoke execute on function public.keep_alive() from public;
grant execute on function public.keep_alive() to anon, authenticated;
