-- Vdwlkrs Activate: party members' synced levels, for "Recommended" in party mode
-- Run AFTER 08_activate_stats.sql. Paste into Supabase > SQL Editor > New query, then click Run.
-- Safe to run more than once.

-- Returns, for everyone in your current party, the levels they've beaten (from Sync from Activate)
-- and the game list for each location they've played. Only works while you're in that party.
create or replace function public.party_activate()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  pid uuid := public.my_party();
begin
  if pid is null then return null; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', m.user_id,
      'synced_at', s.synced_at,
      'locations', s.locations))
    from public.party_members m
    left join public.activate_stats s on s.user_id = m.user_id
    where m.party_id = pid and m.left_at is null), '[]'::jsonb);
end;
$$;

revoke execute on function public.party_activate() from public, anon;
grant execute on function public.party_activate() to authenticated;
