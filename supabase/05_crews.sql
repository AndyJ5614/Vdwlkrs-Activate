-- Vdwlkrs Activate: crews (your friend group, for the leaderboard page)
-- Run AFTER 04_keep_alive.sql. Paste into Supabase > SQL Editor > New query, then click Run.
-- Safe to run more than once.

create table if not exists public.crews (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 40),
  code text not null unique,
  owner_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.crew_members (
  crew_id uuid not null references public.crews (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (crew_id, user_id)
);

alter table public.crews enable row level security;
alter table public.crew_members enable row level security;

create or replace function public.is_crew_member(cid uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.crew_members where crew_id = cid and user_id = auth.uid());
$$;

drop policy if exists "crews: members can read" on public.crews;
create policy "crews: members can read" on public.crews
  for select to authenticated using (public.is_crew_member(id));

drop policy if exists "crew members: members can read" on public.crew_members;
create policy "crew members: members can read" on public.crew_members
  for select to authenticated using (public.is_crew_member(crew_id));

grant select on public.crews, public.crew_members to authenticated;

create or replace function public.create_crew(p_name text)
returns public.crews
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  new_code text;
  result public.crews;
begin
  if uid is null then raise exception 'Log in first.'; end if;
  if p_name is null or length(trim(p_name)) = 0 then raise exception 'Give your crew a name.'; end if;
  if length(trim(p_name)) > 40 then raise exception 'Crew names can be up to 40 characters.'; end if;
  if (select count(*) from public.crew_members where user_id = uid) >= 10 then
    raise exception 'You can be in up to 10 crews.';
  end if;
  loop
    new_code := '';
    for i in 1..6 loop
      new_code := new_code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.crews where code = new_code);
  end loop;
  insert into public.crews (name, code, owner_id) values (trim(p_name), new_code, uid) returning * into result;
  insert into public.crew_members (crew_id, user_id) values (result.id, uid);
  return result;
end;
$$;

create or replace function public.join_crew(p_code text)
returns public.crews
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  target public.crews;
begin
  if uid is null then raise exception 'Log in first.'; end if;
  select * into target from public.crews where code = upper(trim(p_code));
  if target.id is null then raise exception 'No crew with that code.'; end if;
  if (select count(*) from public.crew_members where crew_id = target.id) >= 50 then
    raise exception 'That crew is full.';
  end if;
  insert into public.crew_members (crew_id, user_id) values (target.id, uid) on conflict do nothing;
  return target;
end;
$$;

-- Leave a crew. If the owner leaves, the longest member becomes owner. Empty crews are deleted.
create or replace function public.leave_crew(p_crew uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  next_owner uuid;
begin
  delete from public.crew_members where crew_id = p_crew and user_id = uid;
  select user_id into next_owner from public.crew_members where crew_id = p_crew order by joined_at limit 1;
  if next_owner is null then
    delete from public.crews where id = p_crew;
  else
    update public.crews set owner_id = next_owner where id = p_crew and owner_id = uid;
  end if;
end;
$$;

create or replace function public.my_crews()
returns table (id uuid, name text, code text, owner_id uuid, members bigint)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.name, c.code, c.owner_id,
         (select count(*) from public.crew_members x where x.crew_id = c.id)
  from public.crews c
  join public.crew_members m on m.crew_id = c.id and m.user_id = auth.uid()
  order by m.joined_at;
$$;

-- Leaderboard data: members with their badge counts, and who has each badge.
create or replace function public.crew_stats(p_crew uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_crew_member(p_crew) then raise exception 'You are not in that crew.'; end if;
  return jsonb_build_object(
    'crew', (select jsonb_build_object('id', c.id, 'name', c.name, 'code', c.code, 'owner_id', c.owner_id)
             from public.crews c where c.id = p_crew),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.user_id, 'name', pr.display_name, 'avatar', pr.avatar_url, 'color', pr.color) order by m.joined_at)
      from public.crew_members m left join public.profiles pr on pr.id = m.user_id
      where m.crew_id = p_crew), '[]'::jsonb),
    'earned', coalesce((
      select jsonb_agg(jsonb_build_object('u', b.user_id, 'b', b.badge_id))
      from public.badge_progress b
      join public.crew_members m on m.user_id = b.user_id and m.crew_id = p_crew
      where b.earned_at is not null), '[]'::jsonb)
  );
end;
$$;

-- Party invites can now also list your crewmates, not just people you've partied with.
create or replace function public.past_partners()
returns table (id uuid, name text, avatar text, color text)
language sql stable security definer set search_path = ''
as $$
  select distinct pr.id, pr.display_name, pr.avatar_url, pr.color
  from public.profiles pr
  where pr.id <> auth.uid() and (
    pr.id in (
      select other.user_id from public.party_members mine
      join public.party_members other on other.party_id = mine.party_id
      where mine.user_id = auth.uid())
    or pr.id in (
      select other.user_id from public.crew_members mine
      join public.crew_members other on other.crew_id = mine.crew_id
      where mine.user_id = auth.uid())
  );
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'is_crew_member(uuid)', 'create_crew(text)', 'join_crew(text)', 'leave_crew(uuid)',
    'my_crews()', 'crew_stats(uuid)', 'past_partners()'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
