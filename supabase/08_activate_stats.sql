-- Vdwlkrs Activate: save stats and levels beaten from "Sync from Activate", and share them with your crew
-- Run AFTER 05_crews.sql. Paste into Supabase > SQL Editor > New query, then click Run.
-- Safe to run more than once.

create table if not exists public.activate_stats (
  user_id uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  username text,
  summary jsonb,                 -- { coins, rank, stars }
  locations jsonb,               -- per location: stats, levels beaten, game list
  synced_at timestamptz not null default now(),
  check (locations is null or octet_length(locations::text) < 300000)
);

alter table public.activate_stats enable row level security;

drop policy if exists "activate stats: your own" on public.activate_stats;
create policy "activate stats: your own" on public.activate_stats
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.activate_stats to authenticated;

-- Crew leaderboard data, now with each member's Activate stats.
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
        'id', m.user_id, 'name', pr.display_name, 'avatar', pr.avatar_url, 'color', pr.color,
        'activate', case when s.user_id is null then null else jsonb_build_object(
          'username', s.username, 'summary', s.summary, 'locations', s.locations, 'synced_at', s.synced_at) end
      ) order by m.joined_at)
      from public.crew_members m
      left join public.profiles pr on pr.id = m.user_id
      left join public.activate_stats s on s.user_id = m.user_id
      where m.crew_id = p_crew), '[]'::jsonb),
    'earned', coalesce((
      select jsonb_agg(jsonb_build_object('u', b.user_id, 'b', b.badge_id))
      from public.badge_progress b
      join public.crew_members m on m.user_id = b.user_id and m.crew_id = p_crew
      where b.earned_at is not null), '[]'::jsonb)
  );
end;
$$;

revoke execute on function public.crew_stats(uuid) from public, anon;
grant execute on function public.crew_stats(uuid) to authenticated;
