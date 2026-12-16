-- Vdwlkrs Activate: accounts and personal badge progress
-- Paste this whole file into Supabase > SQL Editor > New query, then click Run.
-- Safe to run more than once.

-- 1. Profiles: one per Discord login. Everyone signed in can see names and pictures
--    (needed later for party mode). You can only edit your own.
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  avatar_url text,
  color text,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "profiles: signed-in users can read" on public.profiles;
create policy "profiles: signed-in users can read" on public.profiles
  for select to authenticated using (true);

drop policy if exists "profiles: edit your own" on public.profiles;
create policy "profiles: edit your own" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- Make a profile automatically the first time someone logs in with Discord.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    coalesce(
      new.raw_user_meta_data -> 'custom_claims' ->> 'global_name',
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'name'
    ),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 2. Badge progress: one row per person per badge.
create table if not exists public.badge_progress (
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  badge_id text not null,
  earned_at timestamptz,
  pinned boolean not null default false,
  note text,
  updated_at timestamptz not null default now(),
  primary key (user_id, badge_id)
);

alter table public.badge_progress enable row level security;

drop policy if exists "progress: read your own" on public.badge_progress;
create policy "progress: read your own" on public.badge_progress
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "progress: add your own" on public.badge_progress;
create policy "progress: add your own" on public.badge_progress
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "progress: change your own" on public.badge_progress;
create policy "progress: change your own" on public.badge_progress
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "progress: remove your own" on public.badge_progress;
create policy "progress: remove your own" on public.badge_progress
  for delete to authenticated using (user_id = auth.uid());

-- 3. Settings: your sort choice and the rooms you hide.
create table if not exists public.user_settings (
  user_id uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  sort text not null default 'difficulty',
  excluded_rooms text[] not null default '{}',
  updated_at timestamptz not null default now()
);

alter table public.user_settings enable row level security;

drop policy if exists "settings: your own only" on public.user_settings;
create policy "settings: your own only" on public.user_settings
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.badge_progress to authenticated;
grant select, insert, update, delete on public.user_settings to authenticated;
