import {isConfiguredAdminEmail} from '../src/lib/adminAccess';

type Environment = Record<string, string | undefined>;
type JsonRecord = Record<string, unknown>;

const MAX_BODY_BYTES = 8_192;
const MAX_ID_LENGTH = 128;
const MAX_RANKING_SIZE = 500;

interface MatchContext {
  participantIds: string[];
  eligibleNomineeIds: string[];
  playerIds: string[];
}

class HandlerError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly detail?: string,
  ) {
    super(code);
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafeId(value: unknown): value is string {
  return typeof value === 'string' &&
    value === value.trim() &&
    value.length > 0 &&
    value.length <= MAX_ID_LENGTH &&
    !/[\u0000-\u001f\u007f]/u.test(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isSafeId);
}

function jsonResponse(status: number, body: JsonRecord): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

async function readJsonBody(request: Request): Promise<unknown> {
  if (!request.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    throw new HandlerError(415, 'json_required');
  }
  if (!request.body) throw new HandlerError(400, 'invalid_json');

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new HandlerError(413, 'request_too_large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bodyBytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bodyBytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return JSON.parse(new TextDecoder().decode(bodyBytes)) as unknown;
  } catch {
    throw new HandlerError(400, 'invalid_json');
  }
}

function getSupabaseConfig(env: Environment): {url: string; anonKey?: string; serviceKey: string} {
  const url = (env.SUPABASE_URL?.trim() || env.VITE_SUPABASE_URL?.trim())?.replace(/\/+$/, '');
  const anonKey = env.SUPABASE_ANON_KEY?.trim() || env.VITE_SUPABASE_ANON_KEY?.trim();
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const missing = [
    !url && 'SUPABASE_URL or VITE_SUPABASE_URL',
    !serviceKey && 'SUPABASE_SERVICE_ROLE_KEY',
  ].filter(Boolean);
  if (!url || !serviceKey) {
    const detail = `Missing server environment variable(s): ${missing.join(', ')}.`;
    console.error(`[MOTM] ${detail}`);
    throw new HandlerError(503, 'server_config_missing', detail);
  }
  return {url, anonKey, serviceKey};
}

async function fetchBackendJson(
  url: string,
  serviceKey: string,
  init: RequestInit = {},
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      cache: 'no-store',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        ...(init.body ? {'Content-Type': 'application/json'} : {}),
        ...init.headers,
      },
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    console.error('[MOTM] Supabase request failed.', error);
    throw new HandlerError(503, 'motm_unavailable');
  }

  let responseText: string;
  try {
    responseText = await response.text();
  } catch (error) {
    console.error('[MOTM] Could not read the Supabase response body.', error);
    throw new HandlerError(503, 'motm_unavailable');
  }
  let payload: unknown = null;
  if (responseText) {
    try {
      payload = JSON.parse(responseText) as unknown;
    } catch {
      console.error('[MOTM] Supabase returned an invalid response.');
      throw new HandlerError(503, 'motm_unavailable');
    }
  }

  if (!response.ok) {
    const rawErrorCode = isRecord(payload) && typeof payload.code === 'string'
      ? payload.code
      : 'unknown';
    const errorCode = rawErrorCode.replace(/[^A-Za-z0-9_-]/gu, '').slice(0, 40) || 'unknown';
    console.error(`[MOTM] Supabase request failed (${response.status}; ${errorCode}).`);
    const detail = `Supabase REST returned HTTP ${response.status} (${errorCode}).`;
    if (['PGRST202', 'PGRST204', 'PGRST205', '42883', '42P01'].includes(errorCode)) {
      throw new HandlerError(503, 'motm_migration_missing', detail);
    }
    if (response.status === 401 || response.status === 403) {
      throw new HandlerError(503, 'motm_server_auth_failed', detail);
    }
    throw new HandlerError(503, 'motm_unavailable', detail);
  }
  return payload;
}

async function callRpc(
  url: string,
  serviceKey: string,
  name: string,
  args: JsonRecord,
): Promise<unknown> {
  return fetchBackendJson(`${url}/rest/v1/rpc/${name}`, serviceKey, {
    method: 'POST',
    body: JSON.stringify(args),
  });
}

async function getMatchContext(
  url: string,
  serviceKey: string,
  matchId: string,
): Promise<MatchContext> {
  const query = new URL(`${url}/rest/v1/app_state`);
  query.searchParams.set('id', 'eq.default');
  query.searchParams.set('select', 'state');
  const result = await fetchBackendJson(query.toString(), serviceKey);

  if (!Array.isArray(result) || !isRecord(result[0]) || !isRecord(result[0].state)) {
    throw new HandlerError(503, 'shared_state_unavailable');
  }

  const state = result[0].state;
  if (!Array.isArray(state.matchHistory) || !Array.isArray(state.players)) {
    throw new HandlerError(503, 'shared_state_unavailable');
  }
  const match = state.matchHistory.find(
    (entry) => isRecord(entry) && entry.id === matchId,
  );
  if (!isRecord(match) || !isStringArray(match.teamAPlayerIds) || !isStringArray(match.teamBPlayerIds)) {
    throw new HandlerError(404, 'match_not_found');
  }

  const playerIds = state.players
    .filter((entry): entry is JsonRecord => isRecord(entry) && isSafeId(entry.id))
    .map((player) => player.id as string);
  const participantIds = [...new Set([...match.teamAPlayerIds, ...match.teamBPlayerIds])];
  if (participantIds.length === 0) {
    throw new HandlerError(409, 'match_participants_unavailable');
  }

  const eligibleNomineeIds = typeof match.scoreA === 'number' && typeof match.scoreB === 'number'
    ? match.scoreA > match.scoreB
      ? [...new Set(match.teamAPlayerIds)]
      : match.scoreB > match.scoreA
        ? [...new Set(match.teamBPlayerIds)]
        : participantIds
    : participantIds;

  return {participantIds, eligibleNomineeIds, playerIds};
}

async function hashDeviceToken(deviceToken: string): Promise<string> {
  const bytes = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(deviceToken),
  );
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function hashAvailabilityDeviceToken(
  roundId: string,
  deviceToken: string,
  serviceKey: string,
): Promise<string> {
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(serviceKey),
    {name: 'HMAC', hash: 'SHA-256'},
    false,
    ['sign'],
  );
  const signature = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${roundId}:${deviceToken}`),
  );
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

interface SharedStateRow {
  state: JsonRecord;
  updatedAt: string;
}

async function getSharedStateRow(url: string, serviceKey: string): Promise<SharedStateRow> {
  const query = new URL(`${url}/rest/v1/app_state`);
  query.searchParams.set('id', 'eq.default');
  query.searchParams.set('select', 'state,updated_at');
  const rows = await fetchBackendJson(query.toString(), serviceKey);
  if (!Array.isArray(rows) || !isRecord(rows[0]) ||
    !isRecord(rows[0].state) || typeof rows[0].updated_at !== 'string') {
    throw new HandlerError(503, 'shared_state_unavailable');
  }
  return {state: rows[0].state, updatedAt: rows[0].updated_at};
}

function isAvailabilityResponse(value: unknown): value is 'coming' | 'not_coming' {
  return value === 'coming' || value === 'not_coming';
}

function isAvailabilityRoundOpen(state: JsonRecord, roundId: string): boolean {
  if (!Array.isArray(state.availabilityRounds)) {
    throw new HandlerError(503, 'shared_state_unavailable');
  }
  const round = state.availabilityRounds.find((entry) => isRecord(entry) && entry.id === roundId);
  if (!isRecord(round)) throw new HandlerError(404, 'round_not_found');
  if (round.status !== 'open') throw new HandlerError(409, 'closed');
  if (typeof round.deadline !== 'string' || !Number.isFinite(Date.parse(round.deadline))) {
    throw new HandlerError(409, 'invalid_round_deadline');
  }
  if (Date.parse(round.deadline) <= Date.now()) throw new HandlerError(409, 'expired');
  return true;
}

function isAvailabilityPlayerBlocked(state: JsonRecord, roundId: string, playerId: string): boolean {
  if (!Array.isArray(state.availabilityRounds)) return false;
  const round = state.availabilityRounds.find((entry) => isRecord(entry) && entry.id === roundId);
  if (!isRecord(round) || !Array.isArray(round.blockedPlayers)) return false;
  return round.blockedPlayers.some((entry) => (
    isRecord(entry) && entry.playerId === playerId
  ));
}

function isPlayerInSharedState(state: JsonRecord, playerId: string): boolean {
  return Array.isArray(state.players) &&
    state.players.some((player) => isRecord(player) && player.id === playerId);
}

function parseAvailabilitySignups(state: JsonRecord): JsonRecord[] {
  if (!Array.isArray(state.availabilitySignups)) return [];
  return state.availabilitySignups.flatMap((entry) => {
    if (!isRecord(entry) ||
      !isSafeId(entry.roundId) ||
      !isSafeId(entry.playerId) ||
      (entry.response !== 'maybe' && !isAvailabilityResponse(entry.response)) ||
      typeof entry.updatedAt !== 'string') return [];
    return [{
      ...entry,
      response: entry.response === 'maybe' ? 'not_coming' : entry.response,
    }];
  });
}

function parseAvailabilityLocks(state: JsonRecord): JsonRecord[] {
  if (!Array.isArray(state.availabilityDeviceLocks)) return [];
  return state.availabilityDeviceLocks.filter((entry) =>
    isRecord(entry) &&
    isSafeId(entry.roundId) &&
    isSafeId(entry.playerId) &&
    typeof entry.deviceKey === 'string' &&
    /^[a-f0-9]{64}$/iu.test(entry.deviceKey),
  ) as JsonRecord[];
}

async function updateFallbackAvailability(
  url: string,
  serviceKey: string,
  input: {
    roundId: string;
    playerId: string;
    response: 'coming' | 'not_coming';
    deviceToken?: string;
    admin?: boolean;
  },
): Promise<{signup: JsonRecord; deviceKey?: string}> {
  const deviceKey = input.deviceToken
    ? await hashAvailabilityDeviceToken(input.roundId, input.deviceToken, serviceKey)
    : undefined;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const row = await getSharedStateRow(url, serviceKey);
    const state = row.state;
    if (input.admin) {
      if (!Array.isArray(state.availabilityRounds) ||
        !state.availabilityRounds.some((entry) => isRecord(entry) && entry.id === input.roundId)) {
        throw new HandlerError(404, 'round_not_found');
      }
    } else {
      isAvailabilityRoundOpen(state, input.roundId);
      if (isAvailabilityPlayerBlocked(state, input.roundId, input.playerId)) {
        throw new HandlerError(409, 'blocked_player');
      }
    }
    if (!isPlayerInSharedState(state, input.playerId)) {
      throw new HandlerError(400, 'unknown_player');
    }

    const signups = parseAvailabilitySignups(state);
    const locks = parseAvailabilityLocks(state);
    const existingSignup = signups.find((entry) => (
      entry.roundId === input.roundId && entry.playerId === input.playerId
    ));
    if (input.admin && !existingSignup) {
      throw new HandlerError(404, 'signup_not_found');
    }
    if (input.deviceToken && deviceKey) {
      const playerLock = locks.find((entry) => (
        entry.roundId === input.roundId && entry.playerId === input.playerId
      ));
      if (playerLock && playerLock.deviceKey !== deviceKey) {
        throw new HandlerError(409, 'player_locked');
      }
      const deviceLock = locks.find((entry) => (
        entry.roundId === input.roundId && entry.deviceKey === deviceKey
      ));
      if (deviceLock && deviceLock.playerId !== input.playerId) {
        throw new HandlerError(409, 'device_locked');
      }
    }

    const updatedAt = new Date(Math.max(Date.now(), Date.parse(row.updatedAt) + 1)).toISOString();
    const signup = {
      roundId: input.roundId,
      playerId: input.playerId,
      response: input.response,
      updatedAt,
    };
    const nextSignups = existingSignup
      ? signups.map((entry) => (
        entry.roundId === input.roundId && entry.playerId === input.playerId ? signup : entry
      ))
      : [...signups, signup];
    const nextLocks = input.deviceToken && deviceKey
      ? [
        ...locks.filter((entry) => !(
          entry.roundId === input.roundId &&
          (entry.playerId === input.playerId || entry.deviceKey === deviceKey)
        )),
        {roundId: input.roundId, playerId: input.playerId, deviceKey},
      ]
      : locks;
    const nextState: JsonRecord = {
      ...state,
      availabilitySignups: nextSignups,
      availabilityDeviceLocks: nextLocks,
    };
    const updateUrl = new URL(`${url}/rest/v1/app_state`);
    updateUrl.searchParams.set('id', 'eq.default');
    updateUrl.searchParams.set('updated_at', `eq.${row.updatedAt}`);
    const result = await fetchBackendJson(updateUrl.toString(), serviceKey, {
      method: 'PATCH',
      headers: {Prefer: 'return=representation'},
      body: JSON.stringify({
        state: nextState,
        updated_at: updatedAt,
      }),
    });
    if (Array.isArray(result) && result.length > 0) {
      return {signup, ...(deviceKey ? {deviceKey} : {})};
    }
  }
  throw new HandlerError(409, 'state_conflict');
}

async function handleFallbackAvailabilitySubmit(
  body: JsonRecord,
  url: string,
  serviceKey: string,
): Promise<Response> {
  const roundId = body.roundId;
  const playerId = body.playerId;
  const response = body.response;
  const deviceToken = body.deviceToken;
  if (!isSafeId(roundId) || !isSafeId(playerId) || !isAvailabilityResponse(response) ||
    typeof deviceToken !== 'string' ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(deviceToken)) {
    throw new HandlerError(400, 'invalid_availability');
  }
  const result = await updateFallbackAvailability(url, serviceKey, {
    roundId,
    playerId,
    response,
    deviceToken,
  });
  return jsonResponse(200, result);
}

async function handleFallbackAvailabilityAdminUpdate(
  request: Request,
  body: JsonRecord,
  url: string,
  anonKey: string,
  serviceKey: string,
): Promise<Response> {
  await authorizeSuperAdmin(request, url, anonKey, serviceKey);
  const roundId = body.roundId;
  const playerId = body.playerId;
  const response = body.response;
  if (!isSafeId(roundId) || !isSafeId(playerId) || !isAvailabilityResponse(response)) {
    throw new HandlerError(400, 'invalid_availability');
  }
  const result = await updateFallbackAvailability(url, serviceKey, {
    roundId,
    playerId,
    response,
    admin: true,
  });
  return jsonResponse(200, result);
}

function parsePublicSummary(value: unknown): JsonRecord {
  if (!isRecord(value) ||
    !isSafeId(value.matchId) ||
    !['open', 'closed', 'manual'].includes(String(value.status)) ||
    !isRecord(value.voteCounts) ||
    !Array.isArray(value.nomineeIds) ||
    !isStringArray(value.nomineeIds) ||
    (value.nomineeIds.length !== 0 && value.nomineeIds.length !== 2)) {
    throw new HandlerError(503, 'motm_unavailable');
  }

  const voteCounts: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const [playerId, count] of Object.entries(value.voteCounts)) {
    if (isSafeId(playerId) && Number.isSafeInteger(count) && (count as number) >= 0) {
      voteCounts[playerId] = count as number;
    }
  }

  return {
    matchId: value.matchId,
    status: value.status,
    openedAt: typeof value.openedAt === 'string' ? value.openedAt : null,
    closesAt: typeof value.closesAt === 'string'
      ? value.closesAt
      : typeof value.expiresAt === 'string' ? value.expiresAt : null,
    expiresAt: typeof value.expiresAt === 'string'
      ? value.expiresAt
      : typeof value.closesAt === 'string' ? value.closesAt : null,
    finalizedAt: typeof value.finalizedAt === 'string' ? value.finalizedAt : null,
    remainingSeconds: Number.isSafeInteger(value.remainingSeconds)
      ? Math.max(0, value.remainingSeconds as number)
      : 0,
    preventSelfVoting: value.preventSelfVoting !== false,
    voteCounts,
    nomineeIds: value.nomineeIds,
    winnerPlayerId: isSafeId(value.winnerPlayerId) ? value.winnerPlayerId : null,
  };
}

async function getPublicSummary(
  url: string,
  serviceKey: string,
  matchId: string,
): Promise<JsonRecord> {
  const result = await callRpc(url, serviceKey, 'motm_public_summary', {
    p_match_id: matchId,
  });
  return parsePublicSummary(result);
}

async function authorizeSuperAdmin(
  request: Request,
  url: string,
  anonKey: string,
  serviceKey: string,
): Promise<void> {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token || token.length > 4_096) throw new HandlerError(401, 'admin_auth_required');

  let userResponse: Response;
  try {
    userResponse = await fetch(`${url}/auth/v1/user`, {
      headers: {apikey: anonKey, Authorization: `Bearer ${token}`},
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new HandlerError(503, 'admin_auth_unavailable');
  }
  if (!userResponse.ok) throw new HandlerError(401, 'admin_auth_required');

  const user: unknown = await userResponse.json().catch(() => null);
  if (!isRecord(user) || !isSafeId(user.id) ||
    !isConfiguredAdminEmail(typeof user.email === 'string' ? user.email : null)) {
    throw new HandlerError(403, 'super_admin_required');
  }

  const membershipUrl = new URL(`${url}/rest/v1/app_admins`);
  membershipUrl.searchParams.set('select', 'user_id');
  membershipUrl.searchParams.set('user_id', `eq.${user.id}`);
  const memberships = await fetchBackendJson(membershipUrl.toString(), serviceKey);
  if (!Array.isArray(memberships) || memberships.length === 0) {
    throw new HandlerError(403, 'super_admin_required');
  }
}

async function getAdminVotes(
  url: string,
  serviceKey: string,
  matchId: string,
): Promise<JsonRecord[]> {
  const query = new URL(`${url}/rest/v1/motm_votes`);
  query.searchParams.set('select', 'voter_id,candidate_id,updated_at');
  query.searchParams.set('match_id', `eq.${matchId}`);
  query.searchParams.set('order', 'updated_at.desc');
  const result = await fetchBackendJson(query.toString(), serviceKey);
  if (!Array.isArray(result)) throw new HandlerError(503, 'motm_unavailable');

  return result.flatMap((entry, index) => {
    if (!isRecord(entry) || !isSafeId(entry.voter_id) ||
      !isSafeId(entry.candidate_id) || typeof entry.updated_at !== 'string') {
      return [];
    }
    return [{
      voterId: `device-${index + 1}`,
      candidateId: entry.candidate_id,
      updatedAt: entry.updated_at,
    }];
  });
}

async function handlePublicVote(
  body: JsonRecord,
  url: string,
  serviceKey: string,
): Promise<Response> {
  const matchId = body.matchId;
  const candidateId = body.candidateId;
  const deviceToken = body.deviceToken;
  if (!isSafeId(matchId) || !isSafeId(candidateId) ||
    typeof deviceToken !== 'string' || !/^[a-f0-9]{64}$/u.test(deviceToken)) {
    throw new HandlerError(400, 'invalid_vote');
  }

  const context = await getMatchContext(url, serviceKey, matchId);
  if (!context.eligibleNomineeIds.includes(candidateId)) {
    throw new HandlerError(400, 'invalid_nominees');
  }

  const voterId = await hashDeviceToken(deviceToken);
  const result = await callRpc(url, serviceKey, 'motm_submit_vote', {
    p_match_id: matchId,
    p_voter_id: voterId,
    p_candidate_id: candidateId,
    p_device_token: deviceToken,
  });
  if (!isRecord(result) || typeof result.ok !== 'boolean') {
    throw new HandlerError(503, 'motm_unavailable');
  }
  if (!result.ok) {
    const error = result.error;
    const status = error === 'expired' || error === 'closed' || error === 'not_open'
      ? 409
      : error === 'rate_limited'
        ? 429
        : 400;
    const responseBody: JsonRecord = {error: typeof error === 'string' ? error : 'vote_rejected'};
    if (isRecord(result.summary)) {
      responseBody.summary = parsePublicSummary(result.summary);
    }
    return jsonResponse(status, responseBody);
  }

  if (!isRecord(result.summary)) throw new HandlerError(503, 'motm_unavailable');
  return jsonResponse(200, {summary: parsePublicSummary(result.summary)});
}

async function handleAdminAction(
  request: Request,
  body: JsonRecord,
  url: string,
  anonKey: string,
  serviceKey: string,
): Promise<Response> {
  await authorizeSuperAdmin(request, url, anonKey, serviceKey);

  const matchId = body.matchId;
  const action = body.action;
  if (!isSafeId(matchId) || typeof action !== 'string') {
    throw new HandlerError(400, 'invalid_admin_action');
  }
  const context = await getMatchContext(url, serviceKey, matchId);
  const requestedRankingOrder = body.rankingOrder;
  if (
    !isStringArray(requestedRankingOrder) ||
    requestedRankingOrder.length === 0 ||
    requestedRankingOrder.length > MAX_RANKING_SIZE ||
    new Set(requestedRankingOrder).size !== requestedRankingOrder.length ||
    requestedRankingOrder.some((playerId) => !context.playerIds.includes(playerId))
  ) {
    throw new HandlerError(400, 'invalid_ranking_order');
  }
  const rankingOrder = [
    ...requestedRankingOrder,
    ...context.participantIds
      .filter((playerId) => !requestedRankingOrder.includes(playerId))
      .sort(),
  ];

  const preventSelfVoting = body.preventSelfVoting !== false;
  const nomineeIds = body.nomineeIds;
  let result: unknown;

  switch (action) {
    case 'open':
    case 'reset':
      if (!isStringArray(nomineeIds) || nomineeIds.length !== 2 ||
        new Set(nomineeIds).size !== 2 ||
        nomineeIds.some((playerId) => !context.eligibleNomineeIds.includes(playerId))) {
        throw new HandlerError(400, 'invalid_nominees');
      }
      result = await callRpc(url, serviceKey, action === 'open' ? 'motm_open_voting' : 'motm_reset_voting', {
        p_match_id: matchId,
        p_participant_ids: context.participantIds,
        p_ranking_order: rankingOrder,
        p_prevent_self_voting: preventSelfVoting,
        p_nominee_ids: nomineeIds,
      });
      break;
    case 'close':
      result = await callRpc(url, serviceKey, 'motm_close_voting', {
        p_match_id: matchId,
      });
      break;
    case 'settings': {
      const settingsResult = await callRpc(url, serviceKey, 'motm_set_self_vote_rule', {
        p_match_id: matchId,
        p_prevent_self_voting: preventSelfVoting,
      });
      if (isRecord(settingsResult) && settingsResult.ok === false) {
        throw new HandlerError(409, 'not_open');
      }
      result = isRecord(settingsResult) ? settingsResult.summary : settingsResult;
      break;
    }
    case 'manual': {
      const winnerId = body.winnerId === null ? null : body.winnerId;
      if (winnerId !== null && (!isSafeId(winnerId) || !context.participantIds.includes(winnerId))) {
        throw new HandlerError(400, 'invalid_winner');
      }
      result = await callRpc(url, serviceKey, 'motm_set_manual_winner', {
        p_match_id: matchId,
        p_participant_ids: context.participantIds,
        p_ranking_order: rankingOrder,
        p_prevent_self_voting: preventSelfVoting,
        p_winner_player_id: winnerId,
      });
      break;
    }
    case 'inspect': {
      const summary = await getPublicSummary(url, serviceKey, matchId);
      const votes = await getAdminVotes(url, serviceKey, matchId);
      return jsonResponse(200, {summary, votes});
    }
    default:
      throw new HandlerError(400, 'unknown_admin_action');
  }

  const summary = parsePublicSummary(result);
  return jsonResponse(200, {summary});
}

export async function handleMotmRequest(
  request: Request,
  env: Environment,
): Promise<Response> {
  try {
    if (request.method !== 'GET' && request.method !== 'POST') {
      return jsonResponse(405, {error: 'method_not_allowed'});
    }

    const {url, anonKey, serviceKey} = getSupabaseConfig(env);
    if (request.method === 'GET') {
      const requestUrl = new URL(request.url);
      const availabilityRoundId = requestUrl.searchParams.get('availabilityRoundId');
      if (availabilityRoundId !== null) {
        if (!isSafeId(availabilityRoundId)) throw new HandlerError(400, 'invalid_availability');
        const sharedState = await getSharedStateRow(url, serviceKey);
        const roundExists = Array.isArray(sharedState.state.availabilityRounds)
          && sharedState.state.availabilityRounds.some(
            (entry) => isRecord(entry) && entry.id === availabilityRoundId,
          );
        if (!roundExists) throw new HandlerError(404, 'round_not_found');
        const signups = parseAvailabilitySignups(sharedState.state)
          .filter((signup) => signup.roundId === availabilityRoundId)
          .map(({roundId, playerId, response, updatedAt}) => ({roundId, playerId, response, updatedAt}));
        return jsonResponse(200, {signups});
      }

      const matchId = requestUrl.searchParams.get('matchId');
      if (!isSafeId(matchId)) throw new HandlerError(400, 'invalid_match_id');
      const context = await getMatchContext(url, serviceKey, matchId);
      const summary = await getPublicSummary(url, serviceKey, matchId);
      if (summary.status === 'open' &&
        (!isStringArray(summary.nomineeIds) ||
          summary.nomineeIds.length !== 2 ||
          summary.nomineeIds.some((playerId) => !context.eligibleNomineeIds.includes(playerId)))) {
        throw new HandlerError(409, 'nominees_need_admin_update');
      }
      return jsonResponse(200, summary);
    }

    const body = await readJsonBody(request);
    if (!isRecord(body) || typeof body.action !== 'string') {
      throw new HandlerError(400, 'invalid_request');
    }
    if (body.action === 'vote') {
      return await handlePublicVote(body, url, serviceKey);
    }
    if (body.action === 'availability-submit') {
      return await handleFallbackAvailabilitySubmit(body, url, serviceKey);
    }
    if (body.action === 'availability-admin-update') {
      if (!anonKey) {
        throw new HandlerError(
          503,
          'server_config_missing',
          'Missing server environment variable: SUPABASE_ANON_KEY or VITE_SUPABASE_ANON_KEY.',
        );
      }
      return await handleFallbackAvailabilityAdminUpdate(request, body, url, anonKey, serviceKey);
    }
    if (!anonKey) {
      throw new HandlerError(
        503,
        'server_config_missing',
        'Missing server environment variable: SUPABASE_ANON_KEY or VITE_SUPABASE_ANON_KEY.',
      );
    }
    return await handleAdminAction(request, body, url, anonKey, serviceKey);
  } catch (error) {
    if (error instanceof HandlerError) {
      return jsonResponse(error.status, {
        error: error.code,
        ...(error.detail ? {detail: error.detail} : {}),
      });
    }
    console.error('[MOTM] Unexpected request failure.', error);
    return jsonResponse(500, {
      error: 'motm_unavailable',
      detail: 'Unexpected server error; inspect the Vercel function logs for the request.',
    });
  }
}
