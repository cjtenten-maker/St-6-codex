-- Hide enemy armor class from players. Apply after 008_friendly_fire.sql.
--
-- Run this yourself in the Supabase SQL editor when you want it.
-- Nothing in the app applies it. Until it has been run, a player's phone still
-- receives the whole foe row (armor class included) and can still read old
-- "vs AC" lines in the log payload. The screen already hides both.
--
-- After this file:
--   * public.foes is visible only to the current GM. That row keeps armor class,
--     ignore AC, the d12 bonus, the damage line, and notes.
--   * public.foe_cards is what every member can read: name, hit points, whether
--     an energy shield is up, and the portrait path. No armor class.
--   * A player resolves a blow with judge_foe_strike. It reads the armor class
--     on the server and returns only the outcome (miss, half, full,
--     full-potential, swallowed) and whether the shield dropped.
--   * A player marks harm with apply_foe_harm, so their phone never writes the
--     foe row back.
--   * Log lines lose "vs AC n", including lines already stored. The GM still
--     sees the number on the creature and on the strike banner just rolled.
--     The shared log cannot keep it, because every member can read the log.
--
-- judge_foe_strike matches classifyStrike in src/lib/rules/attack.ts.
-- A natural 12 is decided before armor class. Higher than the effective armor
-- class is full damage, a tie is half, lower is a miss. Effective armor class
-- is the foe's AC minus the weapon's ignore AC. An energy shield swallows one
-- natural 12, then drops.
--
-- A player who calls judge_foe_strike over and over with different totals can
-- still infer the number. The app calls it once per blow and does not show it.

create table if not exists public.foe_cards (
  id uuid primary key references public.foes (id) on delete cascade,
  table_id uuid not null references public.tables (id) on delete cascade,
  name text not null,
  hp integer not null,
  hp_max integer not null,
  energy_shield boolean not null default false,
  portrait_path text,
  updated_at timestamptz not null default now()
);

create index if not exists foe_cards_table_idx on public.foe_cards (table_id);

alter table public.foe_cards replica identity full;
alter table public.foe_cards enable row level security;

create or replace function public.sync_foe_card()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.foe_cards where id = old.id;
    return old;
  end if;

  insert into public.foe_cards (
    id,
    table_id,
    name,
    hp,
    hp_max,
    energy_shield,
    portrait_path,
    updated_at
  )
  values (
    new.id,
    new.table_id,
    coalesce(nullif(btrim(new.foe ->> 'name'), ''), 'Trouble'),
    greatest(0, coalesce((new.foe ->> 'hp')::integer, 0)),
    greatest(0, coalesce((new.foe ->> 'hpMax')::integer, 0)),
    coalesce(new.foe ->> 'energyShield' = 'true', false),
    nullif(new.foe ->> 'portraitPath', ''),
    now()
  )
  on conflict (id) do update set
    table_id = excluded.table_id,
    name = excluded.name,
    hp = excluded.hp,
    hp_max = excluded.hp_max,
    energy_shield = excluded.energy_shield,
    portrait_path = excluded.portrait_path,
    updated_at = now();
  return new;
end;
$$;

drop trigger if exists foes_sync_card on public.foes;
create trigger foes_sync_card
  after insert or update or delete on public.foes
  for each row execute function public.sync_foe_card();

insert into public.foe_cards (id, table_id, name, hp, hp_max, energy_shield, portrait_path)
select
  f.id,
  f.table_id,
  coalesce(nullif(btrim(f.foe ->> 'name'), ''), 'Trouble'),
  greatest(0, coalesce((f.foe ->> 'hp')::integer, 0)),
  greatest(0, coalesce((f.foe ->> 'hpMax')::integer, 0)),
  coalesce(f.foe ->> 'energyShield' = 'true', false),
  nullif(f.foe ->> 'portraitPath', '')
from public.foes f
on conflict (id) do update set
  table_id = excluded.table_id,
  name = excluded.name,
  hp = excluded.hp,
  hp_max = excluded.hp_max,
  energy_shield = excluded.energy_shield,
  portrait_path = excluded.portrait_path,
  updated_at = now();

drop policy if exists foes_select on public.foes;
create policy foes_select on public.foes
  for select to authenticated
  using (public.is_current_gm(table_id));

drop policy if exists foes_update on public.foes;
create policy foes_update on public.foes
  for update to authenticated
  using (public.is_current_gm(table_id))
  with check (public.is_current_gm(table_id));

drop policy if exists foe_cards_select on public.foe_cards;
create policy foe_cards_select on public.foe_cards
  for select to authenticated
  using (public.is_member(table_id));

revoke all on table public.foe_cards from public, anon, authenticated;
grant select on table public.foe_cards to authenticated;

revoke all on function public.sync_foe_card() from public, anon, authenticated;

create or replace function public.judge_foe_strike(
  p_foe_id uuid,
  p_d12 integer,
  p_total integer,
  p_ignore_ac integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  foe_row public.foes%rowtype;
  armor integer;
  effective integer;
  shield boolean;
  outcome text;
  dropped boolean := false;
begin
  if auth.uid() is null then
    raise exception 'Sign in first.';
  end if;
  if p_d12 is null or p_d12 < 1 or p_d12 > 12 then
    raise exception 'Roll a d12.';
  end if;
  if p_ignore_ac is null or p_ignore_ac < 0 or p_ignore_ac > 30 then
    raise exception 'Ignore AC needs to be from 0 to 30.';
  end if;
  if p_total is null then
    raise exception 'That roll isn''t a whole number.';
  end if;

  select * into foe_row from public.foes where id = p_foe_id;
  if not found then
    raise exception 'That foe isn''t in the scene.';
  end if;
  if not public.is_member(foe_row.table_id) then
    raise exception 'Join the table first.';
  end if;

  armor := coalesce((foe_row.foe ->> 'ac')::integer, 0);
  shield := coalesce(foe_row.foe ->> 'energyShield' = 'true', false);
  effective := armor - p_ignore_ac;

  if p_d12 = 12 then
    if shield then
      outcome := 'swallowed';
      dropped := true;
    else
      outcome := 'full-potential';
    end if;
  elsif p_total < effective then
    outcome := 'miss';
  elsif p_total > effective then
    outcome := 'full';
  else
    outcome := 'half';
  end if;

  return jsonb_build_object(
    'outcome', outcome,
    'shieldDropped', dropped
  );
end;
$$;

create or replace function public.apply_foe_harm(
  p_foe_id uuid,
  p_amount integer,
  p_direction text,
  p_break_shield boolean,
  p_summary text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  foe_row public.foes%rowtype;
  amount integer;
  hp integer;
  hp_max integer;
  entry_id uuid := gen_random_uuid();
  session uuid;
  actor_name text;
begin
  if auth.uid() is null then
    raise exception 'Sign in first.';
  end if;
  if p_direction not in ('harm', 'heal') then
    raise exception 'Harm or heal.';
  end if;

  select * into foe_row from public.foes where id = p_foe_id for update;
  if not found then
    raise exception 'That foe isn''t in the scene.';
  end if;
  if not public.is_member(foe_row.table_id) then
    raise exception 'Join the table first.';
  end if;

  amount := greatest(0, coalesce(p_amount, 0));
  hp := coalesce((foe_row.foe ->> 'hp')::integer, 0);
  hp_max := greatest(0, coalesce((foe_row.foe ->> 'hpMax')::integer, 0));
  if p_direction = 'heal' then
    hp := least(hp_max, hp + amount);
  else
    hp := greatest(0, hp - amount);
  end if;

  foe_row.foe := jsonb_set(foe_row.foe, '{hp}', to_jsonb(hp));
  if coalesce(p_break_shield, false) then
    foe_row.foe := jsonb_set(foe_row.foe, '{energyShield}', 'false'::jsonb);
  end if;

  update public.foes
  set foe = foe_row.foe,
      updated_at = now()
  where id = foe_row.id;

  select t.session_id into session from public.tables t where t.id = foe_row.table_id;
  select display_name into actor_name from public.profiles where id = auth.uid();

  insert into public.log_entries (id, table_id, session_id, entry)
  values (
    entry_id,
    foe_row.table_id,
    session,
    jsonb_build_object(
      'id', entry_id,
      'sessionId', session,
      'at', to_jsonb(now()),
      'actorId', auth.uid(),
      'actorName', coalesce(actor_name, 'Table'),
      'kind', 'damage',
      'summary', coalesce(p_summary, '')
    )
  );
end;
$$;

revoke all on function public.judge_foe_strike(uuid, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.apply_foe_harm(uuid, integer, text, boolean, text) from public, anon, authenticated;
grant execute on function public.judge_foe_strike(uuid, integer, integer, integer) to authenticated;
grant execute on function public.apply_foe_harm(uuid, integer, text, boolean, text) to authenticated;

create or replace function public.strip_ac_from_log()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.entry ? 'summary' then
    new.entry := jsonb_set(
      new.entry,
      '{summary}',
      to_jsonb(regexp_replace(coalesce(new.entry ->> 'summary', ''), ' vs AC -?[0-9]+', '', 'g'))
    );
  end if;
  return new;
end;
$$;

drop trigger if exists log_strip_ac on public.log_entries;
create trigger log_strip_ac
  before insert on public.log_entries
  for each row execute function public.strip_ac_from_log();

revoke all on function public.strip_ac_from_log() from public, anon, authenticated;

update public.log_entries
set entry = jsonb_set(
  entry,
  '{summary}',
  to_jsonb(regexp_replace(coalesce(entry ->> 'summary', ''), ' vs AC -?[0-9]+', '', 'g'))
)
where coalesce(entry ->> 'summary', '') ~ ' vs AC -?[0-9]+';

do $$
begin
  alter publication supabase_realtime add table public.foe_cards;
exception
  when duplicate_object then null;
end $$;
