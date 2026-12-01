create extension if not exists pg_cron with schema pg_catalog;

create table if not exists public.motm_sessions (
  match_id text primary key,
  participant_ids text[] not null,
  ranking_order text[] not null,
  status text not null check (status in ('open', 'closed', 'manual')),
  prevent_self_voting boolean not null default true,
  opened_at timestamptz,
  expires_at timestamptz,
  winner_player_id text,
  updated_at timestamptz not null default now(),
  check (cardinality(participant_ids) between 1 and 100),
  check (cardinality(ranking_order) between 1 and 500)
);

create table if not exists public.motm_votes (
  match_id text not null references public.motm_sessions(match_id) on delete cascade,
  voter_id text not null,
  candidate_id text not null,
  updated_at timestamptz not null default now(),
  rate_window_started_at timestamptz not null default now(),
  changes_in_window integer not null default 1 check (changes_in_window between 1 and 10),
  primary key (match_id, voter_id),
  check (length(voter_id) between 1 and 128),
  check (length(candidate_id) between 1 and 128)
);

alter table public.motm_sessions enable row level security;
alter table public.motm_votes enable row level security;

revoke all privileges on table public.motm_sessions, public.motm_votes from public, anon, authenticated;
grant all privileges on table public.motm_sessions, public.motm_votes to service_role;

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
    select candidate_id, count(*) as vote_count
    from public.motm_votes
    where match_id = p_match_id
    group by candidate_id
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
      'remainingSeconds', 0,
      'preventSelfVoting', true,
      'voteCounts', '{}'::jsonb,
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
              - 'expiresAt' - 'voteCounts' - 'motmPlayerId')
            || jsonb_build_object(
              'status', current_session.status,
              'preventSelfVoting', current_session.prevent_self_voting,
              'voteCounts', counts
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
    'remainingSeconds', case
      when current_session.status = 'open' then greatest(0, floor(extract(epoch from current_session.expires_at - now())))::integer
      else 0
    end,
    'preventSelfVoting', current_session.prevent_self_voting,
    'voteCounts', counts,
    'winnerPlayerId', current_session.winner_player_id
  );
end;
$$;

create or replace function public.motm_open_voting(
  p_match_id text,
  p_participant_ids text[],
  p_ranking_order text[],
  p_prevent_self_voting boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_match_id is null or length(p_match_id) not between 1 and 128
    or p_participant_ids is null or cardinality(p_participant_ids) not between 1 and 100
    or p_ranking_order is null or cardinality(p_ranking_order) not between 1 and 500
    or not (p_participant_ids <@ p_ranking_order)
    or cardinality(p_participant_ids) <> (
      select count(distinct participant_value)
      from unnest(p_participant_ids) as participants(participant_value)
    )
    or cardinality(p_ranking_order) <> (
      select count(distinct player_value)
      from unnest(p_ranking_order) as ranked_players(player_value)
    )
  then
    raise exception 'Invalid MOTM session configuration.';
  end if;

  insert into public.motm_sessions (
    match_id, participant_ids, ranking_order, status, prevent_self_voting,
    opened_at, expires_at, winner_player_id, updated_at
  )
  values (
    p_match_id, p_participant_ids, p_ranking_order, 'open', coalesce(p_prevent_self_voting, true),
    now(), now() + interval '24 hours', null, now()
  )
  on conflict (match_id) do update
  set
    participant_ids = excluded.participant_ids,
    ranking_order = excluded.ranking_order,
    status = 'open',
    prevent_self_voting = excluded.prevent_self_voting,
    opened_at = excluded.opened_at,
    expires_at = excluded.expires_at,
    winner_player_id = null,
    updated_at = now();

  return public.motm_public_summary(p_match_id);
end;
$$;

create or replace function public.motm_reset_voting(
  p_match_id text,
  p_participant_ids text[],
  p_ranking_order text[],
  p_prevent_self_voting boolean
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
    p_prevent_self_voting
  );
  delete from public.motm_votes where match_id = p_match_id;
  return public.motm_public_summary(p_match_id);
end;
$$;

create or replace function public.motm_close_voting(p_match_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.motm_sessions
  set
    status = 'closed',
    winner_player_id = public._motm_resolve_winner(p_match_id),
    updated_at = now()
  where match_id = p_match_id
    and status = 'open';

  return public.motm_public_summary(p_match_id);
end;
$$;

create or replace function public.motm_set_self_vote_rule(
  p_match_id text,
  p_prevent_self_voting boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.motm_sessions
  set
    prevent_self_voting = coalesce(p_prevent_self_voting, true),
    updated_at = now()
  where match_id = p_match_id
    and status = 'open'
    and expires_at > now();

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_open');
  end if;

  return jsonb_build_object(
    'ok', true,
    'summary', public.motm_public_summary(p_match_id)
  );
end;
$$;

create or replace function public.motm_set_manual_winner(
  p_match_id text,
  p_participant_ids text[],
  p_ranking_order text[],
  p_prevent_self_voting boolean,
  p_winner_player_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_match_id is null or length(p_match_id) not between 1 and 128
    or p_participant_ids is null or cardinality(p_participant_ids) not between 1 and 100
    or p_ranking_order is null or cardinality(p_ranking_order) not between 1 and 500
    or not (p_participant_ids <@ p_ranking_order)
    or (p_winner_player_id is not null and not (p_winner_player_id = any(p_participant_ids)))
  then
    raise exception 'Invalid MOTM manual winner.';
  end if;

  insert into public.motm_sessions (
    match_id, participant_ids, ranking_order, status, prevent_self_voting,
    opened_at, expires_at, winner_player_id, updated_at
  )
  values (
    p_match_id, p_participant_ids, p_ranking_order, 'manual',
    coalesce(p_prevent_self_voting, true), null, null, p_winner_player_id, now()
  )
  on conflict (match_id) do update
  set
    participant_ids = excluded.participant_ids,
    ranking_order = excluded.ranking_order,
    status = 'manual',
    prevent_self_voting = excluded.prevent_self_voting,
    opened_at = null,
    expires_at = null,
    winner_player_id = excluded.winner_player_id,
    updated_at = now();

  return public.motm_public_summary(p_match_id);
end;
$$;

create or replace function public.motm_submit_vote(
  p_match_id text,
  p_voter_id text,
  p_candidate_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_session public.motm_sessions%rowtype;
  current_time timestamptz := now();
  change_count integer;
  current_summary jsonb;
begin
  if p_match_id is null or length(p_match_id) not between 1 and 128
    or p_voter_id is null or length(p_voter_id) not between 1 and 128
    or p_candidate_id is null or length(p_candidate_id) not between 1 and 128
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

  if not (p_voter_id = any(current_session.participant_ids))
    or not (p_candidate_id = any(current_session.participant_ids))
  then
    return jsonb_build_object('ok', false, 'error', 'ineligible_participant');
  end if;

  if current_session.prevent_self_voting and p_voter_id = p_candidate_id then
    return jsonb_build_object('ok', false, 'error', 'self_vote');
  end if;

  insert into public.motm_votes (
    match_id, voter_id, candidate_id, updated_at, rate_window_started_at, changes_in_window
  )
  values (p_match_id, p_voter_id, p_candidate_id, current_time, current_time, 1)
  on conflict (match_id, voter_id) do update
  set
    candidate_id = excluded.candidate_id,
    updated_at = current_time,
    rate_window_started_at = case
      when public.motm_votes.rate_window_started_at <= current_time - interval '1 minute'
        then current_time
      else public.motm_votes.rate_window_started_at
    end,
    changes_in_window = case
      when public.motm_votes.rate_window_started_at <= current_time - interval '1 minute'
        then 1
      else public.motm_votes.changes_in_window + 1
    end
  where public.motm_votes.rate_window_started_at <= current_time - interval '1 minute'
    or public.motm_votes.changes_in_window < 10
  returning changes_in_window into change_count;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;

  current_summary := public.motm_public_summary(p_match_id);
  return jsonb_build_object('ok', true, 'summary', current_summary);
end;
$$;

create or replace function public.motm_expire_voting_sessions()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  expired_match record;
begin
  for expired_match in
    select match_id
    from public.motm_sessions
    where status = 'open'
      and expires_at <= now()
    order by expires_at
  loop
    update public.motm_sessions
    set
      status = 'closed',
      winner_player_id = public._motm_resolve_winner(expired_match.match_id),
      updated_at = now()
    where match_id = expired_match.match_id
      and status = 'open'
      and expires_at <= now();

    if found then
      perform public.motm_public_summary(expired_match.match_id);
    end if;
  end loop;
end;
$$;

revoke all on function public._motm_resolve_winner(text) from public, anon, authenticated;
revoke all on function public.motm_public_summary(text) from public, anon, authenticated;
revoke all on function public.motm_open_voting(text, text[], text[], boolean) from public, anon, authenticated;
revoke all on function public.motm_reset_voting(text, text[], text[], boolean) from public, anon, authenticated;
revoke all on function public.motm_close_voting(text) from public, anon, authenticated;
revoke all on function public.motm_set_self_vote_rule(text, boolean) from public, anon, authenticated;
revoke all on function public.motm_set_manual_winner(text, text[], text[], boolean, text) from public, anon, authenticated;
revoke all on function public.motm_submit_vote(text, text, text) from public, anon, authenticated;
revoke all on function public.motm_expire_voting_sessions() from public, anon, authenticated;
grant execute on function public.motm_public_summary(text) to service_role;
grant execute on function public.motm_open_voting(text, text[], text[], boolean) to service_role;
grant execute on function public.motm_reset_voting(text, text[], text[], boolean) to service_role;
grant execute on function public.motm_close_voting(text) to service_role;
grant execute on function public.motm_set_self_vote_rule(text, boolean) to service_role;
grant execute on function public.motm_set_manual_winner(text, text[], text[], boolean, text) to service_role;
grant execute on function public.motm_submit_vote(text, text, text) to service_role;
grant execute on function public.motm_expire_voting_sessions() to service_role;

do $$
declare
  app_row record;
  match_value jsonb;
  motm_value jsonb;
  participant_ids text[];
  ranking_order text[];
begin
  for app_row in
    select state
    from public.app_state
    where id = 'default'
  loop
    for match_value in
      select value
      from jsonb_array_elements(coalesce(app_row.state->'matchHistory', '[]'::jsonb))
    loop
      motm_value := match_value->'motm';
      if jsonb_typeof(motm_value) <> 'object' then
        continue;
      end if;

      select coalesce(
        array_agg(distinct participant_id order by participant_id)
          filter (where participant_id is not null),
        '{}'::text[]
      )
      into participant_ids
      from jsonb_array_elements_text(
        coalesce(match_value->'teamAPlayerIds', '[]'::jsonb)
        || coalesce(match_value->'teamBPlayerIds', '[]'::jsonb)
      ) as participants(participant_id);

      select coalesce(array_agg(player_id order by ordinal), '{}'::text[])
      into ranking_order
      from (
        select player->>'id' as player_id, ordinal
        from jsonb_array_elements(coalesce(app_row.state->'players', '[]'::jsonb))
          with ordinality as players(player, ordinal)
        where jsonb_typeof(player->'id') = 'string'
      ) as ranked;

      if match_value->>'id' is null
        or length(match_value->>'id') not between 1 and 128
        or cardinality(participant_ids) not between 1 and 100
        or cardinality(ranking_order) not between 1 and 500
        or not (participant_ids <@ ranking_order)
      then
        continue;
      end if;

      insert into public.motm_sessions (
        match_id, participant_ids, ranking_order, status, prevent_self_voting,
        opened_at, expires_at, winner_player_id, updated_at
      )
      values (
        match_value->>'id',
        participant_ids,
        ranking_order,
        case when motm_value->>'status' = 'manual' then 'manual' else 'closed' end,
        case
          when motm_value->>'preventSelfVoting' in ('true', 'false')
            then (motm_value->>'preventSelfVoting')::boolean
          else true
        end,
        null,
        null,
        case
          when motm_value->>'motmPlayerId' = any(participant_ids)
            then motm_value->>'motmPlayerId'
          else null
        end,
        now()
      )
      on conflict (match_id) do nothing;
    end loop;
  end loop;
end
$$;

insert into public.motm_votes (
  match_id, voter_id, candidate_id, updated_at, rate_window_started_at, changes_in_window
)
select
  match_value->>'id',
  votes.voter_id,
  votes.candidate_id #>> '{}',
  now(),
  now(),
  1
from public.app_state as app
cross join lateral jsonb_array_elements(coalesce(app.state->'matchHistory', '[]'::jsonb)) as matches(match_value)
cross join lateral jsonb_each(
  case
    when jsonb_typeof(matches.match_value->'motm'->'votes') = 'object'
      then matches.match_value->'motm'->'votes'
    else '{}'::jsonb
  end
) as votes(voter_id, candidate_id)
join public.motm_sessions as session on session.match_id = matches.match_value->>'id'
where app.id = 'default'
  and jsonb_typeof(votes.candidate_id) = 'string'
  and votes.voter_id = any(session.participant_ids)
  and (votes.candidate_id #>> '{}') = any(session.participant_ids)
  and length(votes.voter_id) between 1 and 128
  and length(votes.candidate_id #>> '{}') between 1 and 128
  and (
    not session.prevent_self_voting
    or votes.voter_id <> (votes.candidate_id #>> '{}')
  )
on conflict (match_id, voter_id) do nothing;

update public.motm_sessions
set winner_player_id = public._motm_resolve_winner(match_id)
where status = 'closed'
  and winner_player_id is null;

update public.app_state as app
set state = jsonb_set(
  app.state,
  '{matchHistory}',
  coalesce(
    (
      select jsonb_agg(
        case
          when jsonb_typeof(matches.match_value->'motm') = 'object'
          then jsonb_set(
            matches.match_value,
            '{motm}',
            case
              when session.match_id is not null then
                (
                  (matches.match_value->'motm') - 'votes' - 'motmPlayerId'
                )
                || jsonb_build_object(
                  'status', session.status,
                  'preventSelfVoting', session.prevent_self_voting
                )
                || case
                  when session.winner_player_id is not null
                    then jsonb_build_object('motmPlayerId', session.winner_player_id)
                  else '{}'::jsonb
                end
              else matches.match_value->'motm' - 'votes'
            end
          )
          else matches.match_value
        end
        order by matches.ordinal
      )
      from jsonb_array_elements(coalesce(app.state->'matchHistory', '[]'::jsonb))
        with ordinality as matches(match_value, ordinal)
      left join public.motm_sessions as session
        on session.match_id = matches.match_value->>'id'
    ),
    '[]'::jsonb
  ),
  true
)
where app.id = 'default';

do $$
declare
  existing_job_id bigint;
begin
  select jobid
  into existing_job_id
  from cron.job
  where jobname = 'motm-voting-expiry';

  if existing_job_id is not null then
    perform cron.unschedule(existing_job_id);
  end if;

  perform cron.schedule(
    'motm-voting-expiry',
    '* * * * *',
    'select public.motm_expire_voting_sessions();'
  );
end
$$;
