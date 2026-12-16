-- Vdwlkrs Activate: party mode
-- Run AFTER 01_accounts.sql. Paste this whole file into Supabase > SQL Editor > New query, then click Run.
-- Safe to run more than once.

-- ---------- profile color ----------
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_color_hex') then
    alter table public.profiles
      add constraint profiles_color_hex check (color is null or color ~ '^#[0-9a-fA-F]{6}$');
  end if;
end $$;

-- Which party a badge was checked in (so a party can undo its own checks,
-- but never erase badges someone already had before).
alter table public.badge_progress add column if not exists earned_in_party uuid;

-- ---------- tables ----------
create table if not exists public.parties (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  host_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz,          -- null = no auto end
  ended_at timestamptz
);

create table if not exists public.party_members (
  party_id uuid not null references public.parties (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  left_at timestamptz,             -- only set when someone taps Leave
  primary key (party_id, user_id)
);

create table if not exists public.party_invites (
  party_id uuid not null references public.parties (id) on delete cascade,
  invitee_id uuid not null references auth.users (id) on delete cascade,
  inviter_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (party_id, invitee_id)
);

alter table public.parties enable row level security;
alter table public.party_members enable row level security;
alter table public.party_invites enable row level security;

-- ---------- helper functions ----------
-- The party a user is in right now (not left, not ended, not expired).
create or replace function public.active_party_id(uid uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select p.id
  from public.parties p
  join public.party_members m on m.party_id = p.id
  where m.user_id = uid
    and m.left_at is null
    and p.ended_at is null
    and (p.expires_at is null or p.expires_at > now())
  order by m.joined_at desc
  limit 1;
$$;

create or replace function public.my_party()
returns uuid
language sql stable security definer set search_path = ''
as $$ select public.active_party_id(auth.uid()); $$;

-- True if this person is in my current party (or is me).
create or replace function public.is_party_mate(other uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select other = auth.uid() or exists (
    select 1 from public.party_members m
    where m.party_id = public.my_party() and m.user_id = other and m.left_at is null
  );
$$;

-- True if I have ever been in this party.
create or replace function public.was_in_party(pid uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.party_members m where m.party_id = pid and m.user_id = auth.uid());
$$;

-- ---------- read rules ----------
drop policy if exists "parties: members can read" on public.parties;
create policy "parties: members can read" on public.parties
  for select to authenticated using (public.was_in_party(id));

drop policy if exists "party members: members can read" on public.party_members;
create policy "party members: members can read" on public.party_members
  for select to authenticated using (public.was_in_party(party_id));

drop policy if exists "invites: yours only" on public.party_invites;
create policy "invites: yours only" on public.party_invites
  for select to authenticated using (invitee_id = auth.uid() or inviter_id = auth.uid());

-- Party mates can see each other's badges while in the same party.
drop policy if exists "progress: read your own" on public.badge_progress;
drop policy if exists "progress: read your own or party mates" on public.badge_progress;
create policy "progress: read your own or party mates" on public.badge_progress
  for select to authenticated using (user_id = auth.uid() or public.is_party_mate(user_id));

-- No direct writes to party tables. Everything goes through the functions below.
grant select on public.parties, public.party_members, public.party_invites to authenticated;

-- ---------- actions ----------
create or replace function public.create_party(p_hours integer default 4)
returns public.parties
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  new_code text;
  result public.parties;
begin
  if uid is null then raise exception 'Log in first.'; end if;
  if public.active_party_id(uid) is not null then
    raise exception 'You are already in a party. Leave it first.';
  end if;
  if p_hours is not null and (p_hours < 0 or p_hours > 48) then
    raise exception 'Pick a time between 1 and 48 hours.';
  end if;

  loop
    new_code := '';
    for i in 1..4 loop
      new_code := new_code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.parties where code = new_code);
  end loop;

  insert into public.parties (code, host_id, expires_at)
  values (new_code, uid, case when coalesce(p_hours, 0) > 0 then now() + make_interval(hours => p_hours) end)
  returning * into result;

  insert into public.party_members (party_id, user_id) values (result.id, uid);
  return result;
end;
$$;

create or replace function public.join_party(p_code text)
returns public.parties
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  target public.parties;
  current_pid uuid;
begin
  if uid is null then raise exception 'Log in first.'; end if;

  select * into target from public.parties p
  where p.code = upper(trim(p_code))
    and p.ended_at is null
    and (p.expires_at is null or p.expires_at > now());
  if target.id is null then raise exception 'No active party with that code.'; end if;

  current_pid := public.active_party_id(uid);
  if current_pid is not null and current_pid <> target.id then
    raise exception 'You are already in a party. Leave it first.';
  end if;

  insert into public.party_members (party_id, user_id) values (target.id, uid)
  on conflict (party_id, user_id) do update set left_at = null, joined_at = now();

  delete from public.party_invites where invitee_id = uid and party_id = target.id;
  return target;
end;
$$;

create or replace function public.accept_invite(p_party uuid)
returns public.parties
language plpgsql security definer set search_path = ''
as $$
declare
  invite_code text;
begin
  select p.code into invite_code
  from public.party_invites i join public.parties p on p.id = i.party_id
  where i.party_id = p_party and i.invitee_id = auth.uid();
  if invite_code is null then raise exception 'That invite is gone.'; end if;
  return public.join_party(invite_code);
end;
$$;

create or replace function public.decline_invite(p_party uuid)
returns void
language sql security definer set search_path = ''
as $$ delete from public.party_invites where party_id = p_party and invitee_id = auth.uid(); $$;

create or replace function public.invite_to_party(p_user uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  pid uuid := public.my_party();
begin
  if pid is null then raise exception 'Start or join a party first.'; end if;
  if p_user = auth.uid() then return; end if;
  if exists (select 1 from public.party_members where party_id = pid and user_id = p_user and left_at is null) then
    return;
  end if;
  insert into public.party_invites (party_id, invitee_id, inviter_id)
  values (pid, p_user, auth.uid())
  on conflict do nothing;
end;
$$;

-- Leaving is always on purpose (a button). If nobody is left, the party ends.
-- If the host leaves, the person who joined earliest becomes host.
create or replace function public.leave_party()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  pid uuid := public.active_party_id(auth.uid());
  next_host uuid;
begin
  if pid is null then return; end if;
  update public.party_members set left_at = now() where party_id = pid and user_id = uid;

  select user_id into next_host from public.party_members
  where party_id = pid and left_at is null
  order by joined_at limit 1;

  if next_host is null then
    update public.parties set ended_at = now() where id = pid;
  else
    update public.parties set host_id = next_host where id = pid and host_id = uid;
  end if;
end;
$$;

create or replace function public.end_party()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  pid uuid := public.my_party();
begin
  if pid is null then return; end if;
  if not exists (select 1 from public.parties where id = pid and host_id = auth.uid()) then
    raise exception 'Only the host can end the party.';
  end if;
  update public.parties set ended_at = now() where id = pid;
  delete from public.party_invites where party_id = pid;
end;
$$;

-- Check or uncheck a badge for party members.
-- p_users: only these members (null = everyone in the party).
-- Checking keeps the earliest date if someone already had it.
-- Unchecking only removes checks made in this party. Tapping just yourself can also remove your own older badge.
create or replace function public.party_mark(p_badge text, p_earned boolean, p_users uuid[] default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  pid uuid := public.my_party();
begin
  if pid is null then raise exception 'You are not in a party.'; end if;
  if p_badge is null or length(p_badge) > 100 then raise exception 'Bad badge id.'; end if;

  if p_earned then
    insert into public.badge_progress as bp (user_id, badge_id, earned_at, earned_in_party, updated_at)
    select m.user_id, p_badge, now(), pid, now()
    from public.party_members m
    where m.party_id = pid and m.left_at is null
      and (p_users is null or m.user_id = any (p_users))
    on conflict (user_id, badge_id) do update set
      earned_in_party = case when bp.earned_at is null then excluded.earned_in_party
                             else bp.earned_in_party end,
      earned_at = coalesce(bp.earned_at, excluded.earned_at),
      updated_at = now();
  else
    update public.badge_progress b set earned_at = null, earned_in_party = null, updated_at = now()
    where b.badge_id = p_badge
      and (b.earned_in_party = pid or (p_users is not null and b.user_id = auth.uid()))
      and b.user_id in (
        select m.user_id from public.party_members m
        where m.party_id = pid and m.left_at is null
          and (p_users is null or m.user_id = any (p_users))
      );
  end if;
end;
$$;

-- Everything the site needs to draw the party, in one call.
create or replace function public.party_state()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  pid uuid := public.my_party();
begin
  if pid is null then return null; end if;
  return jsonb_build_object(
    'party', (select to_jsonb(p) from public.parties p where p.id = pid),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.user_id, 'name', pr.display_name, 'avatar', pr.avatar_url,
        'color', pr.color, 'joined_at', m.joined_at) order by m.joined_at)
      from public.party_members m left join public.profiles pr on pr.id = m.user_id
      where m.party_id = pid and m.left_at is null), '[]'::jsonb),
    'progress', coalesce((
      select jsonb_agg(jsonb_build_object('u', b.user_id, 'b', b.badge_id, 'p', b.earned_in_party = pid))
      from public.badge_progress b
      join public.party_members m on m.user_id = b.user_id and m.party_id = pid and m.left_at is null
      where b.earned_at is not null), '[]'::jsonb)
  );
end;
$$;

-- People you've been in a party with before (for quick invites).
create or replace function public.past_partners()
returns table (id uuid, name text, avatar text, color text)
language sql stable security definer set search_path = ''
as $$
  select distinct pr.id, pr.display_name, pr.avatar_url, pr.color
  from public.party_members mine
  join public.party_members other on other.party_id = mine.party_id and other.user_id <> mine.user_id
  join public.profiles pr on pr.id = other.user_id
  where mine.user_id = auth.uid();
$$;

-- Invites waiting for me, for parties that are still going.
create or replace function public.my_invites()
returns table (party_id uuid, code text, inviter_name text, inviter_avatar text, inviter_color text)
language sql stable security definer set search_path = ''
as $$
  select i.party_id, p.code, pr.display_name, pr.avatar_url, pr.color
  from public.party_invites i
  join public.parties p on p.id = i.party_id
  left join public.profiles pr on pr.id = i.inviter_id
  where i.invitee_id = auth.uid()
    and p.ended_at is null
    and (p.expires_at is null or p.expires_at > now())
  order by i.created_at desc;
$$;

-- Only logged-in people can use these.
do $$
declare f text;
begin
  foreach f in array array[
    'active_party_id(uuid)', 'my_party()', 'is_party_mate(uuid)', 'was_in_party(uuid)',
    'create_party(integer)', 'join_party(text)', 'accept_invite(uuid)', 'decline_invite(uuid)',
    'invite_to_party(uuid)', 'leave_party()', 'end_party()', 'party_mark(text, boolean, uuid[])',
    'party_state()', 'past_partners()', 'my_invites()'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ---------- live updates ----------
do $$
declare t text;
begin
  foreach t in array array['badge_progress', 'party_members', 'parties', 'party_invites'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
