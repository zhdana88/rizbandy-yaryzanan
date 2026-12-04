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
    or p_response not in ('coming', 'not_coming')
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
  if exists (
    select 1
    from jsonb_array_elements(coalesce(round_config->'blockedPlayers', '[]'::jsonb)) as blocked(value)
    where blocked.value->>'playerId' = p_player_id
  ) then
    return jsonb_build_object('ok', false, 'error', 'blocked_player');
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

revoke all on function public.weekly_availability_submit(uuid, text, text, uuid) from public, authenticated;
grant execute on function public.weekly_availability_submit(uuid, text, text, uuid) to anon, authenticated;
