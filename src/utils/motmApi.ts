import {supabase} from '../lib/supabase';
import type {MotmAdminVote, MotmPublicSummary} from './motm';

export type MotmAdminAction = 'open' | 'close' | 'reset' | 'manual' | 'settings' | 'inspect';

export interface MotmAdminActionInput {
  action: MotmAdminAction;
  matchId: string;
  rankingOrder: string[];
  preventSelfVoting: boolean;
  nomineeIds?: [string, string];
  winnerId?: string | null;
}

export interface MotmAdminActionResult {
  summary: MotmPublicSummary;
  votes?: MotmAdminVote[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseSummary(value: unknown): MotmPublicSummary {
  if (
    !isRecord(value) ||
    typeof value.matchId !== 'string' ||
    !['open', 'closed', 'manual'].includes(String(value.status)) ||
    !isRecord(value.voteCounts)
  ) {
    throw new Error('The voting service returned an invalid summary.');
  }

  const voteCounts: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const [playerId, count] of Object.entries(value.voteCounts)) {
    if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) {
      voteCounts[playerId] = count;
    }
  }

  return {
    matchId: value.matchId,
    status: value.status as MotmPublicSummary['status'],
    openedAt: typeof value.openedAt === 'string' ? value.openedAt : null,
    closesAt: typeof value.closesAt === 'string'
      ? value.closesAt
      : typeof value.expiresAt === 'string' ? value.expiresAt : null,
    expiresAt: typeof value.expiresAt === 'string'
      ? value.expiresAt
      : typeof value.closesAt === 'string' ? value.closesAt : null,
    finalizedAt: typeof value.finalizedAt === 'string' ? value.finalizedAt : null,
    remainingSeconds: typeof value.remainingSeconds === 'number'
      ? Math.max(0, Math.floor(value.remainingSeconds))
      : 0,
    preventSelfVoting: value.preventSelfVoting !== false,
    voteCounts,
    nomineeIds: Array.isArray(value.nomineeIds)
      ? value.nomineeIds.filter((id): id is string => typeof id === 'string').slice(0, 2)
      : [],
    winnerPlayerId: typeof value.winnerPlayerId === 'string' ? value.winnerPlayerId : null,
  };
}

function getRequestError(error: unknown): string {
  if (error === 'expired' || error === 'closed' || error === 'not_open') {
    return 'دەنگدان داخراوە یان کاتی بەسەرچووە.';
  }
  if (error === 'self_vote') return 'ناتوانیت دەنگ بە خۆت بدەیت.';
  if (error === 'rate_limited') return 'تکایە چەند چرکەیەک چاوەڕێ بکە و دووبارە هەوڵ بدە.';
  if (error === 'ineligible_participant') return 'ئەم یاریزانە لە بەشداربووانی ئەم یارییەدا نییە.';
  if (error === 'not_nominee') return 'تەنها دەتوانیت دەنگ بە یەکێک لە دوو پاڵێوراوەکە بدەیت.';
  if (error === 'invalid_nominees' || error === 'nominees_need_admin_update') {
    return 'دوو پاڵێوراوەکە لەگەڵ تیمی براوە ناگونجێن؛ تکایە ئەدمین دەنگدانەکە نوێ بکاتەوە.';
  }
  if (error === 'device_already_voted') {
    return 'ئەم مۆبایل/وێبگەڕە پێشتر لەم دەنگدانەدا دەنگی داوە؛ تەنها یەک دەنگ ڕێگەپێدراوە.';
  }
  if (error === 'already_voted') {
    return 'ئەم وێبگەڕە پێشتر لەم دەنگدانەدا دەنگی داوە؛ دەنگەکان ناگۆڕدرێن.';
  }
  if (error === 'server_config_missing') {
    return 'خزمەتگوزاری دەنگدان ڕێکنەخراوە؛ تکایە بەڕێوەبەر ئاگادار بکەرەوە.';
  }
  if (error === 'shared_state_unavailable') {
    return 'زانیاری هاوبەشی یارییەکان بەردەست نییە؛ تکایە خزمەتگوزاری cloud بپشکنە.';
  }
  if (error === 'admin_auth_unavailable') {
    return 'پەیوەندی پشتڕاستکردنەوەی ئەدمین بەردەست نییە؛ تکایە دووبارە هەوڵ بدە.';
  }
  if (error === 'motm_migration_missing') {
    return 'دامەزراندنی MOTM لە Supabase تەواو نییە؛ تکایە migration ـەکانی دەنگدان جێبەجێ بکە.';
  }
  if (error === 'motm_server_auth_failed') {
    return 'کلیلی خزمەتگوزاری Supabase لە سێرڤەر ڕێکنەخراوە؛ تکایە بەڕێوەبەر ئاگادار بکەرەوە.';
  }
  return 'هەڵەیەک لە پەیوەندی بە خزمەتگوزاری دەنگدان ڕوویدا.';
}

async function requestJson(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(input, {
      ...init,
      cache: 'no-store',
      headers: {
        ...(init?.headers ?? {}),
        ...(init?.body ? {'Content-Type': 'application/json'} : {}),
        Accept: 'application/json',
      },
    });
  } catch {
    throw new Error('نەتوانرا پەیوەندی بە /api/motm بکرێت؛ تکایە پەیوەندی ئینتەرنێت و دامەزراندنی Vercel بپشکنە.');
  }

  let result: unknown = null;
  try {
    result = await response.json();
  } catch {
    if (!response.ok) {
      throw new Error(`خزمەتگوزاری دەنگدان وەڵامی دروستی نەدا (HTTP ${response.status})؛ ڕێڕەوی /api/motm بپشکنە.`);
    }
  }
  if (!isRecord(result)) {
    throw new Error('وەڵامی خزمەتگوزاری دەنگدان ناتەواوە؛ ڕێڕەوی /api/motm و ڕێکخستنی سێرڤەر بپشکنە.');
  }
  if (!response.ok) {
    throw new Error(getRequestError(result.error));
  }
  return result;
}

export async function fetchMotmSummary(matchId: string): Promise<MotmPublicSummary> {
  const params = new URLSearchParams({matchId});
  const result = await requestJson(`/api/motm?${params.toString()}`);
  return parseSummary(result);
}

export async function submitMotmVote(
  matchId: string,
  candidateId: string,
  deviceToken: string,
): Promise<MotmPublicSummary> {
  const result = await requestJson('/api/motm', {
    method: 'POST',
    body: JSON.stringify({action: 'vote', matchId, candidateId, deviceToken}),
  });
  return parseSummary(result.summary);
}

export async function manageMotm(
  input: MotmAdminActionInput,
): Promise<MotmAdminActionResult> {
  if (!supabase) {
    throw new Error('Supabase authentication is not configured.');
  }
  const {data, error} = await supabase.auth.getSession();
  if (error) throw error;
  const accessToken = data.session?.access_token;
  if (!accessToken) throw new Error('Sign in as the Super Admin to manage voting.');

  const result = await requestJson('/api/motm', {
    method: 'POST',
    headers: {Authorization: `Bearer ${accessToken}`},
    body: JSON.stringify(input),
  });
  const summary = parseSummary(result.summary);
  if (input.action !== 'inspect') return {summary};

  const votes = Array.isArray(result.votes)
    ? result.votes.flatMap((vote) => (
      isRecord(vote) &&
      typeof vote.voterId === 'string' &&
      typeof vote.candidateId === 'string' &&
      typeof vote.updatedAt === 'string'
        ? [{voterId: vote.voterId, candidateId: vote.candidateId, updatedAt: vote.updatedAt}]
        : []
    ))
    : [];
  return {summary, votes};
}
