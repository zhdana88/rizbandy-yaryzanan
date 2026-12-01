create or replace function public.motm_submit_vote(
  p_match_id text,
  p_voter_id text,
  p_candidate_id text,
  p_device_token text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_session public.motm_sessions%rowtype;
  current_time timestamptz := now();
  current_summary jsonb;
begin
  if p_match_id is null or length(p_match_id) not between 1 and 128
    or p_voter_id is null or p_voter_id !~ '^[a-f0-9]{64}$'
    or p_candidate_id is null or length(p_candidate_id) not between 1 and 128
    or p_device_token is null or p_device_token !~ '^[a-f0-9]{64}$'
  then
    return jsonb_build_object('ok', false, 'error', 'invalid_input');
  end if;

  select *
  into current_session
  from public.motm_sessions
  where match_id = p_match_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_open');
  end if;

  if current_session.status = 'open' and current_session.expires_at <= current_time then
    update public.motm_sessions
    set
      status = 'closed',
      winner_player_id = public._motm_resolve_winner(p_match_id),
      updated_at = current_time
    where match_id = p_match_id;
    current_summary := public.motm_public_summary(p_match_id);
    return jsonb_build_object('ok', false, 'error', 'expired', 'summary', current_summary);
  end if;

  if current_session.status <> 'open' then
    return jsonb_build_object('ok', false, 'error', 'closed');
  end if;

  if not (p_candidate_id = any(current_session.nominee_ids)) then
    return jsonb_build_object('ok', false, 'error', 'not_nominee');
  end if;

  if exists (
    select 1
    from public.motm_votes
    where match_id = p_match_id and device_token = p_device_token
  ) or exists (
    select 1
    from public.motm_votes
    where match_id = p_match_id and voter_id = p_voter_id
  ) then
    return jsonb_build_object('ok', false, 'error', 'device_already_voted');
  end if;

  insert into public.motm_votes (
    match_id, voter_id, candidate_id, device_token, updated_at
  )
  values (p_match_id, p_voter_id, p_candidate_id, p_device_token, current_time);

  current_summary := public.motm_public_summary(p_match_id);
  return jsonb_build_object('ok', true, 'summary', current_summary);
end;
$$;

revoke all on function public.motm_submit_vote(text, text, text, text) from public, anon, authenticated;
grant execute on function public.motm_submit_vote(text, text, text, text) to service_role;
