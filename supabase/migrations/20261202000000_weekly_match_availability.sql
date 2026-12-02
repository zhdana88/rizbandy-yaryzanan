create table if not exists public.weekly_availability_signups (
  round_id uuid not null,
  player_id text not null,
  response text not null check (response in ('coming', 'maybe', 'not_coming')),
  updated_at timestamptz not null default now(),
  primary key (round_id, player_id)
);

create table if not exists public.weekly_availability_device_locks (
  round_id uuid not null,
  device_token uuid not null,
  player_id text not null,
  created_at timestamptz not null default now(),
  primary key (round_id, device_token),
  unique (round_id, player_id)
);

alter table public.weekly_availability_signups enable row level security;
alter table public.weekly_availability_device_locks enable row level security;

grant select on public.weekly_availability_signups to anon, authenticated;
revoke insert, update, delete on public.weekly_availability_signups from anon, authenticated;
revoke all on public.weekly_availability_device_locks from public, anon, authenticated;

drop policy if exists "Anyone can read weekly availability responses"
  on public.weekly_availability_signups;
create policy "Anyone can read weekly availability responses"
  on public.weekly_availability_signups
  for select
  to anon, authenticated
  using (true);

create or replace function public.weekly_availability_submit(
  p_round_id uuid,
  p_player_id text,
  p_response text,
  p_device_token uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  app_state jsonb;
  round_config jsonb;
  locked_player_id text;
  locked_device_token uuid;
begin
  if p_round_id is null
    or p_player_id is null
    or length(p_player_id) not between 1 and 128
    or p_player_id <> btrim(p_player_id)
    or p_player_id ~ '[[:cntrl:]]'
    or p_response is null
    or p_response not in ('coming', 'maybe', 'not_coming')
    or p_device_token is null
  then
    return jsonb_build_object('ok', false, 'error', 'invalid_input');
  end if;

  select state into app_state
  from public.app_state
  where id = 'default';

  if app_state is null
    or not exists (
      select 1
      from jsonb_array_elements(coalesce(app_state->'players', '[]'::jsonb)) as player(value)
      where value->>'id' = p_player_id
    )
  then
    return jsonb_build_object('ok', false, 'error', 'unknown_player');
  end if;

  select value into round_config
  from jsonb_array_elements(coalesce(app_state->'availabilityRounds', '[]'::jsonb)) as rounds(value)
  where value->>'id' = p_round_id::text
  limit 1;

  if round_config is null then
    return jsonb_build_object('ok', false, 'error', 'round_not_found');
  end if;
  if coalesce(round_config->>'status', '') <> 'open' then
    return jsonb_build_object('ok', false, 'error', 'closed');
  end if;
  if coalesce(round_config->>'deadline', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
    or (round_config->>'deadline')::timestamptz <= now()
  then
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;

  select player_id into locked_player_id
  from public.weekly_availability_device_locks
  where round_id = p_round_id and device_token = p_device_token
  for update;

  if locked_player_id is not null and locked_player_id <> p_player_id then
    return jsonb_build_object('ok', false, 'error', 'device_locked');
  end if;

  select device_token into locked_device_token
  from public.weekly_availability_device_locks
  where round_id = p_round_id and player_id = p_player_id
  for update;

  if locked_device_token is not null and locked_device_token <> p_device_token then
    return jsonb_build_object('ok', false, 'error', 'player_locked');
  end if;

  insert into public.weekly_availability_device_locks (round_id, device_token, player_id)
  values (p_round_id, p_device_token, p_player_id)
  on conflict do nothing;

  select player_id into locked_player_id
  from public.weekly_availability_device_locks
  where round_id = p_round_id and device_token = p_device_token;

  if locked_player_id is distinct from p_player_id then
    return jsonb_build_object('ok', false, 'error', 'device_locked');
  end if;

  select device_token into locked_device_token
  from public.weekly_availability_device_locks
  where round_id = p_round_id and player_id = p_player_id;

  if locked_device_token is distinct from p_device_token then
    return jsonb_build_object('ok', false, 'error', 'player_locked');
  end if;

  insert into public.weekly_availability_signups (round_id, player_id, response, updated_at)
  values (p_round_id, p_player_id, p_response, now())
  on conflict (round_id, player_id) do update
  set response = excluded.response, updated_at = excluded.updated_at;

  return jsonb_build_object('ok', true);
exception
  when invalid_datetime_format or datetime_field_overflow then
    return jsonb_build_object('ok', false, 'error', 'invalid_round_deadline');
end;
$$;

create or replace function public.weekly_availability_admin_update(
  p_round_id uuid,
  p_player_id text,
  p_response text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  app_state jsonb;
  affected_rows integer;
begin
  if auth.uid() is null or not exists (
    select 1 from public.app_admins where user_id = auth.uid()
  ) then
    raise exception 'admin_required';
  end if;

  if p_round_id is null
    or p_player_id is null
    or p_response is null
    or p_response not in ('coming', 'maybe', 'not_coming')
  then
    raise exception 'invalid_input';
  end if;

  select state into app_state from public.app_state where id = 'default';
  if app_state is null
    or not exists (
      select 1
      from jsonb_array_elements(coalesce(app_state->'availabilityRounds', '[]'::jsonb)) as rounds(value)
      where value->>'id' = p_round_id::text
    )
    or not exists (
      select 1
      from jsonb_array_elements(coalesce(app_state->'players', '[]'::jsonb)) as players(value)
      where value->>'id' = p_player_id
    )
  then
    raise exception 'unknown_round_or_player';
  end if;

  update public.weekly_availability_signups
  set response = p_response, updated_at = now()
  where round_id = p_round_id and player_id = p_player_id;
  get diagnostics affected_rows = row_count;

  return affected_rows = 1;
end;
$$;

revoke all on function public.weekly_availability_submit(uuid, text, text, uuid) from public, authenticated;
grant execute on function public.weekly_availability_submit(uuid, text, text, uuid) to anon, authenticated;

revoke all on function public.weekly_availability_admin_update(uuid, text, text) from public, anon;
grant execute on function public.weekly_availability_admin_update(uuid, text, text) to authenticated;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'weekly_availability_signups'
  ) then
    alter publication supabase_realtime add table public.weekly_availability_signups;
  end if;
end
$$;
