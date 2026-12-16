-- Vdwlkrs Activate: shared party pins ("let's go for these next")
-- Run AFTER 02_parties.sql. Paste into Supabase > SQL Editor > New query, then click Run.
-- Safe to run more than once.

create table if not exists public.party_pins (
  party_id uuid not null references public.parties (id) on delete cascade,
  badge_id text not null,
  pinned_by uuid not null references auth.users (id) on delete cascade,
  pinned_at timestamptz not null default now(),
  primary key (party_id, badge_id)
);

alter table public.party_pins enable row level security;

drop policy if exists "party pins: members can read" on public.party_pins;
create policy "party pins: members can read" on public.party_pins
  for select to authenticated using (public.was_in_party(party_id));

grant select on public.party_pins to authenticated;

-- Any party member can pin or unpin a badge for the whole party.
create or replace function public.party_pin(p_badge text, p_pinned boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  pid uuid := public.my_party();
begin
  if pid is null then raise exception 'You are not in a party.'; end if;
  if p_badge is null or length(p_badge) > 100 then raise exception 'Bad badge id.'; end if;
  if p_pinned then
    insert into public.party_pins (party_id, badge_id, pinned_by)
    values (pid, p_badge, auth.uid())
    on conflict (party_id, badge_id) do nothing;
  else
    delete from public.party_pins where party_id = pid and badge_id = p_badge;
  end if;
end;
$$;

-- Same as before, plus the party's pins.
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
      where b.earned_at is not null), '[]'::jsonb),
    'pins', coalesce((
      select jsonb_agg(jsonb_build_object('b', pp.badge_id, 'by', pp.pinned_by) order by pp.pinned_at)
      from public.party_pins pp where pp.party_id = pid), '[]'::jsonb)
  );
end;
$$;

revoke execute on function public.party_pin(text, boolean) from public, anon;
grant execute on function public.party_pin(text, boolean) to authenticated;
revoke execute on function public.party_state() from public, anon;
grant execute on function public.party_state() to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'party_pins') then
    alter publication supabase_realtime add table public.party_pins;
  end if;
end $$;
