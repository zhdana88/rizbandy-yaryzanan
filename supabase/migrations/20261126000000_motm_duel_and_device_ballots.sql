alter table public.motm_sessions
  add column if not exists nominee_ids text[] not null default '{}';

alter table public.motm_votes
  add column if not exists device_token text;

create unique index if not exists motm_votes_match_device_token_unique
  on public.motm_votes (match_id, device_token)
  where device_token is not null;

update public.motm_sessions as session
set nominee_ids = coalesce((
  select array_agg(candidate_id order by candidate_rank)
  from (
    select ranked.candidate_id, ranked.candidate_rank
    from unnest(session.ranking_order) with ordinality as ranked(candidate_id, candidate_rank)
    where ranked.candidate_id = any(session.participant_ids)
    order by ranked.candidate_rank
    limit 2
  ) as nominees
  having count(*) = 2
), '{}'::text[])
where cardinality(session.nominee_ids) <> 2;

alter table public.motm_sessions
  add constraint motm_sessions_nominee_ids_check
  check (cardinality(nominee_ids) in (0, 2));

update public.motm_sessions
set
  status = 'closed',
  expires_at = now(),
  winner_player_id = null,
  updated_at = now()
where status = 'open'
  and cardinality(nominee_ids) <> 2;

delete from public.motm_votes as vote
using public.motm_sessions as session
where vote.match_id = session.match_id
  and cardinality(session.nominee_ids) = 2
  and not (vote.candidate_id = any(session.nominee_ids));

drop function if exists public.motm_reset_voting(text, text[], text[], boolean);
drop function if exists public.motm_open_voting(text, text[], text[], boolean);
drop function if exists public.motm_submit_vote(text, text, text);

create or replace function public._motm_resolve_winner(p_match_id text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  selected_winner text;
begin
  select totals.candidate_id
  into selected_winner
  from (
    select vote.candidate_id, count(*) as vote_count
    from public.motm_votes as vote
    join public.motm_sessions as session on session.match_id = vote.match_id
    where vote.match_id = p_match_id
      and vote.candidate_id = any(session.nominee_ids)
    group by vote.candidate_id
  ) as totals
  join public.motm_sessions as session on session.match_id = p_match_id
  order by
    totals.vote_count desc,
    coalesce(array_position(session.ranking_order, totals.candidate_id), 2147483647),
    totals.candidate_id
  limit 1;

  return selected_winner;
end;
$$;

create or replace function public.motm_public_summary(p_match_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_session public.motm_sessions%rowtype;
  counts jsonb;
  public_match_history jsonb;
begin
  select *
  into current_session
  from public.motm_sessions
  where match_id = p_match_id
  for update;

  if not found then
    return jsonb_build_object(
      'matchId', p_match_id,
      'status', 'closed',
      'openedAt', null,
      'expiresAt', null,
      'finalizedAt', null,
      'remainingSeconds', 0,
      'preventSelfVoting', true,
      'voteCounts', '{}'::jsonb,
      'nomineeIds', '[]'::jsonb,
      'winnerPlayerId', null
    );
  end if;

  if current_session.status = 'open' and current_session.expires_at <= now() then
    update public.motm_sessions
    set
      status = 'closed',
      winner_player_id = public._motm_resolve_winner(p_match_id),
      updated_at = now()
    where match_id = p_match_id
    returning * into current_session;
  end if;

  select coalesce(jsonb_object_agg(totals.candidate_id, totals.vote_count), '{}'::jsonb)
  into counts
  from (
    select candidate_id, count(*) as vote_count
    from public.motm_votes
    where match_id = p_match_id
      and candidate_id = any(current_session.nominee_ids)
    group by candidate_id
  ) as totals;

  select jsonb_agg(
    case
      when matches.match_value->>'id' = current_session.match_id then
        jsonb_set(
          matches.match_value,
          '{motm}',
          (
            (coalesce(matches.match_value->'motm', '{}'::jsonb)
              - 'votes' - 'status' - 'preventSelfVoting' - 'openedAt'
              - 'expiresAt' - 'finalizedAt' - 'voteCounts' - 'motmPlayerId' - 'nomineeIds')
            || jsonb_build_object(
              'status', current_session.status,
              'preventSelfVoting', current_session.prevent_self_voting,
              'voteCounts', counts,
              'nomineeIds', to_jsonb(current_session.nominee_ids)
            )
            || case
              when current_session.opened_at is not null
                then jsonb_build_object('openedAt', current_session.opened_at)
              else '{}'::jsonb
            end
            || case
              when current_session.expires_at is not null
                then jsonb_build_object('expiresAt', current_session.expires_at)
              else '{}'::jsonb
            end
            || case
              when current_session.status <> 'open' and current_session.winner_player_id is not null
                then jsonb_build_object('finalizedAt', current_session.updated_at)
              else '{}'::jsonb
            end
            || case
              when current_session.winner_player_id is not null
                then jsonb_build_object('motmPlayerId', current_session.winner_player_id)
              else '{}'::jsonb
            end
          ),
          true
        )
      else matches.match_value
    end
    order by matches.ordinal
  )
  into public_match_history
  from public.app_state as app
  cross join lateral jsonb_array_elements(coalesce(app.state->'matchHistory', '[]'::jsonb))
    with ordinality as matches(match_value, ordinal)
  where app.id = 'default';

  if public_match_history is not null then
    update public.app_state
    set state = jsonb_set(state, '{matchHistory}', public_match_history, true)
    where id = 'default'
      and state->'matchHistory' is distinct from public_match_history;
  end if;

  return jsonb_build_object(
    'matchId', current_session.match_id,
    'status', current_session.status,
    'openedAt', current_session.opened_at,
    'expiresAt', current_session.expires_at,
    'finalizedAt', case
      when current_session.status <> 'open' and current_session.winner_player_id is not null
        then current_session.updated_at
      else null
    end,
    'remainingSeconds', case
      when current_session.status = 'open' then greatest(0, floor(extract(epoch from current_session.expires_at - now())))::integer
      else 0
    end,
    'preventSelfVoting', current_session.prevent_self_voting,
    'voteCounts', counts,
    'nomineeIds', to_jsonb(current_session.nominee_ids),
    'winnerPlayerId', current_session.winner_player_id
  );
end;
$$;

create or replace function public.motm_open_voting(
  p_match_id text,
  p_participant_ids text[],
  p_ranking_order text[],
  p_prevent_self_voting boolean,
  p_nominee_ids text[]
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  previous_nominee_ids text[];
begin
  if p_match_id is null or length(p_match_id) not between 1 and 128
    or p_participant_ids is null or cardinality(p_participant_ids) not between 2 and 100
    or p_ranking_order is null or cardinality(p_ranking_order) not between 2 and 500
    or p_nominee_ids is null or cardinality(p_nominee_ids) <> 2
    or not (p_participant_ids <@ p_ranking_order)
    or not (p_nominee_ids <@ p_participant_ids)
    or cardinality(p_participant_ids) <> (
      select count(distinct participant_value)
      from unnest(p_participant_ids) as participants(participant_value)
    )
    or cardinality(p_ranking_order) <> (
      select count(distinct player_value)
      from unnest(p_ranking_order) as ranked_players(player_value)
    )
    or cardinality(p_nominee_ids) <> (
      select count(distinct nominee_value)
      from unnest(p_nominee_ids) as nominees(nominee_value)
    )
  then
    raise exception 'Invalid MOTM session configuration.';
  end if;

  select nominee_ids into previous_nominee_ids
  from public.motm_sessions
  where match_id = p_match_id
  for update;

  insert into public.motm_sessions (
    match_id, participant_ids, ranking_order, nominee_ids, status, prevent_self_voting,
    opened_at, expires_at, winner_player_id, updated_at
  )
  values (
    p_match_id, p_participant_ids, p_ranking_order, p_nominee_ids, 'open',
    coalesce(p_prevent_self_voting, true), now(), now() + interval '24 hours', null, now()
  )
  on conflict (match_id) do update
  set
    participant_ids = excluded.participant_ids,
    ranking_order = excluded.ranking_order,
    nominee_ids = excluded.nominee_ids,
    status = 'open',
    prevent_self_voting = excluded.prevent_self_voting,
    opened_at = excluded.opened_at,
    expires_at = excluded.expires_at,
    winner_player_id = null,
    updated_at = now();

  if previous_nominee_ids is not null and previous_nominee_ids is distinct from p_nominee_ids then
    delete from public.motm_votes where match_id = p_match_id;
  end if;

  return public.motm_public_summary(p_match_id);
end;
$$;

create or replace function public.motm_reset_voting(
  p_match_id text,
  p_participant_ids text[],
  p_ranking_order text[],
  p_prevent_self_voting boolean,
  p_nominee_ids text[]
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.motm_open_voting(
    p_match_id,
    p_participant_ids,
    p_ranking_order,
    p_prevent_self_voting,
    p_nominee_ids
  );
  delete from public.motm_votes where match_id = p_match_id;
  return public.motm_public_summary(p_match_id);
end;
$$;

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
    or p_voter_id is null or length(p_voter_id) not between 1 and 128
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

  if not (p_voter_id = any(current_session.participant_ids)) then
    return jsonb_build_object('ok', false, 'error', 'ineligible_participant');
  end if;

  if not (p_candidate_id = any(current_session.nominee_ids)) then
    return jsonb_build_object('ok', false, 'error', 'not_nominee');
  end if;

  if current_session.prevent_self_voting and p_voter_id = p_candidate_id then
    return jsonb_build_object('ok', false, 'error', 'self_vote');
  end if;

  if exists (
    select 1 from public.motm_votes
    where match_id = p_match_id and voter_id = p_voter_id
  ) then
    return jsonb_build_object('ok', false, 'error', 'already_voted');
  end if;

  if exists (
    select 1 from public.motm_votes
    where match_id = p_match_id and device_token = p_device_token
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

revoke all on function public._motm_resolve_winner(text) from public, anon, authenticated;
revoke all on function public.motm_public_summary(text) from public, anon, authenticated;
revoke all on function public.motm_open_voting(text, text[], text[], boolean, text[]) from public, anon, authenticated;
revoke all on function public.motm_reset_voting(text, text[], text[], boolean, text[]) from public, anon, authenticated;
revoke all on function public.motm_submit_vote(text, text, text, text) from public, anon, authenticated;
grant execute on function public.motm_public_summary(text) to service_role;
grant execute on function public.motm_open_voting(text, text[], text[], boolean, text[]) to service_role;
grant execute on function public.motm_reset_voting(text, text[], text[], boolean, text[]) to service_role;
grant execute on function public.motm_submit_vote(text, text, text, text) to service_role;
