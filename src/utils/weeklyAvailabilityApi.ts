import {fetchCloudAppState} from '../lib/cloudState';
import {getSupabaseSetupError, supabase} from '../lib/supabase';
import {sanitizeWeeklyAvailabilitySignups} from './weeklyAvailability';
import type {WeeklyAvailabilityResponse, WeeklyAvailabilitySignup} from '../types';

export interface WeeklyAvailabilitySubmission {
  signup: WeeklyAvailabilitySignup;
  source: 'table' | 'app_state';
  deviceKey?: string;
}

export interface WeeklyAvailabilitySignupsSnapshot {
  signups: WeeklyAvailabilitySignup[];
  warning?: string;
}

class WeeklyAvailabilityRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WeeklyAvailabilityRejectedError';
  }
}

export function isWeeklyAvailabilityRejected(error: unknown): boolean {
  return error instanceof WeeklyAvailabilityRejectedError;
}

function getClient() {
  if (!supabase) {
    throw new Error('پەیوەندی cloud بۆ تۆمارکردنی بەشداری ڕێکنەخراوە.');
  }
  return supabase;
}

function parseSignup(value: {
  round_id: string;
  player_id: string;
  response: WeeklyAvailabilityResponse | 'maybe';
  updated_at: string;
}): WeeklyAvailabilitySignup {
  return {
    roundId: value.round_id,
    playerId: value.player_id,
    response: value.response === 'maybe' ? 'not_coming' : value.response,
    updatedAt: value.updated_at,
  };
}

function getSubmitError(code: unknown): Error {
  const messages: Record<string, string> = {
    closed: 'ماوەی تۆمارکردن داخراوە یان کاتی بەسەرچووە.',
    expired: 'کاتی تۆمارکردن بەسەرچووە.',
    blocked_player: 'ئەم یاریزانە لەلایەن بەڕێوەبەرەوە بلۆک کراوە و ناتوانێت وەڵام بداتەوە.',
    device_locked: 'ئەم مۆبایلە پێشتر بە ناوی یاریزانێکی تر تۆمار کراوە؛ پەیوەندی بە بەڕێوەبەرەوە بکە.',
    player_locked: 'ئەم یاریزانە لە ئامێرێکی تر تۆمار کراوە؛ بۆ چاککردنەوە پەیوەندی بە بەڕێوەبەرەوە بکە.',
    unknown_player: 'یاریزانی هەڵبژێردراو لە لیستی یاریزاناندا نەدۆزرایەوە.',
    round_not_found: 'خولی تۆمارکردنی هەفتانە نەدۆزرایەوە.',
    invalid_round_deadline: 'کاتی داخستنی خولەکە دروست نییە.',
    server_config_missing: 'خزمەتگوزاری cloud بۆ پاشەکەوتکردن ڕێکنەخراوە؛ تکایە بەڕێوەبەر ئاگادار بکەوە.',
    shared_state_unavailable: 'داتای هاوبەشی یاری بەردەست نییە؛ تکایە دواتر هەوڵ بدەرەوە.',
    state_conflict: 'هەمان کات داتایەکی تر نوێ کراوەتەوە؛ تکایە جارێکی تر هەوڵ بدەرەوە.',
    invalid_availability: 'زانیاری بەشداری دروست نییە.',
    invalid_input: 'زانیاری بەشداری دروست نییە.',
    signup_not_found: 'وەڵامی بەشداری بۆ چاککردنەوە نەدۆزرایەوە.',
    motm_migration_missing: 'پێکهاتەی cloud پێویستە نوێ بکرێتەوە؛ خشتە یان RPC ـی بەشداری لە Supabase بەردەست نییە.',
    motm_server_auth_failed: 'کلیلی خزمەتگوزاری Supabase لە server هەڵەیە یان ڕەتکراوەتەوە.',
    motm_unavailable: 'خزمەتگوزاری Supabase نەتوانی وەڵام بدات.',
    admin_auth_unavailable: 'خزمەتگوزاری پشتڕاستکردنەوەی Supabase بەردەست نییە.',
  };
  const key = typeof code === 'string' ? code : '';
  return new Error(messages[key] || 'نەتوانرا وەڵامی بەشداری لە cloud تۆمار بکرێت.');
}

function getErrorDetail(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null) {
    const record = error as Record<string, unknown>;
    const code = typeof record.code === 'string' ? record.code : '';
    const message = typeof record.message === 'string' ? record.message : '';
    return [code, message].filter(Boolean).join(': ') || 'Unknown error';
  }
  return String(error);
}

function getErrorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error
    && typeof error.code === 'string') {
    return error.code;
  }
  return undefined;
}

function isOptionalSignupTableError(error: unknown): boolean {
  const code = getErrorCode(error);
  const message = getErrorDetail(error);
  return code === 'PGRST205'
    || code === '42P01'
    || /weekly_availability_signups.{0,80}(?:not found|does not exist|not in schema cache|not in publication)/iu.test(message);
}

function isAvailabilityRejection(code: unknown): code is string {
  return typeof code === 'string' && [
    'closed',
    'expired',
    'blocked_player',
    'device_locked',
    'player_locked',
    'unknown_player',
    'round_not_found',
    'invalid_round_deadline',
    'invalid_availability',
  ].includes(code);
}

function parseFallbackSignup(value: unknown): WeeklyAvailabilitySubmission {
  if (
    typeof value !== 'object'
    || value === null
    || Array.isArray(value)
    || !('signup' in value)
  ) {
    throw new Error('وەڵامی پاشەکەوتکردنی cloud شێوەی دروستی نییە.');
  }
  const signupValue = value.signup;
  if (
    typeof signupValue !== 'object'
    || signupValue === null
    || Array.isArray(signupValue)
    || !('roundId' in signupValue)
    || !('playerId' in signupValue)
    || !('response' in signupValue)
    || !('updatedAt' in signupValue)
    || typeof signupValue.roundId !== 'string'
    || typeof signupValue.playerId !== 'string'
    || (signupValue.response !== 'coming' && signupValue.response !== 'not_coming')
    || typeof signupValue.updatedAt !== 'string'
  ) {
    throw new Error('وەڵامی بەشداری پاشەکەوت نەکرا؛ داتای cloud دروست نییە.');
  }
  const deviceKey = 'deviceKey' in value && typeof value.deviceKey === 'string'
    && /^[a-f0-9]{64}$/iu.test(value.deviceKey)
    ? value.deviceKey.toLowerCase()
    : undefined;
  return {
    signup: {
      roundId: signupValue.roundId,
      playerId: signupValue.playerId,
      response: signupValue.response,
      updatedAt: signupValue.updatedAt,
    },
    source: 'app_state',
    ...(deviceKey ? {deviceKey} : {}),
  };
}

async function requestFallback(
  action: 'availability-submit' | 'availability-admin-update',
  body: Record<string, unknown>,
  accessToken?: string,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch('/api/motm', {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(accessToken ? {Authorization: `Bearer ${accessToken}`} : {}),
      },
      body: JSON.stringify({action, ...body}),
    });
  } catch (error) {
    throw new Error(`پەیوەندی بە /api/motm سەرکەوتوو نەبوو: ${getErrorDetail(error)}`);
  }
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new Error(`خزمەتگوزاری cloud وەڵامی دروستی نەدا (HTTP ${response.status}).`);
  }
  if (!response.ok) {
    const errorCode = typeof result === 'object' && result !== null && !Array.isArray(result)
      && 'error' in result
      ? result.error
      : undefined;
    const message = getSubmitError(errorCode).message;
    if (isAvailabilityRejection(errorCode) || errorCode === 'signup_not_found') {
      throw new WeeklyAvailabilityRejectedError(message);
    }
    const detail = typeof result === 'object' && result !== null && !Array.isArray(result)
      && 'detail' in result && typeof result.detail === 'string'
      ? result.detail
      : '';
    throw new Error([
      message,
      `HTTP ${response.status}${typeof errorCode === 'string' ? ` (${errorCode})` : ''}`,
      detail,
    ].filter(Boolean).join(' — '));
  }
  return result;
}

function mergeSignups(
  first: WeeklyAvailabilitySignup[],
  second: WeeklyAvailabilitySignup[],
): WeeklyAvailabilitySignup[] {
  const merged = new Map<string, WeeklyAvailabilitySignup>();
  [...first, ...second].forEach((entry) => {
    const key = `${entry.roundId}\u0000${entry.playerId}`;
    const current = merged.get(key);
    if (!current || Date.parse(entry.updatedAt) > Date.parse(current.updatedAt)) {
      merged.set(key, entry);
    }
  });
  return sanitizeWeeklyAvailabilitySignups([...merged.values()]);
}

async function fetchSignupsFromAppStateApi(roundId: string): Promise<WeeklyAvailabilitySignup[]> {
  const url = new URL('/api/motm', window.location.origin);
  url.searchParams.set('availabilityRoundId', roundId);
  const response = await fetch(url, {
    method: 'GET',
    cache: 'no-store',
    headers: {Accept: 'application/json'},
  });
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new Error(`وەڵامی /api/motm JSON نییە (HTTP ${response.status}).`);
  }
  if (!response.ok) {
    const errorCode = typeof result === 'object' && result !== null && !Array.isArray(result)
      && 'error' in result
      ? result.error
      : undefined;
    const detail = typeof result === 'object' && result !== null && !Array.isArray(result)
      && 'detail' in result && typeof result.detail === 'string'
      ? result.detail
      : '';
    throw new Error([
      getSubmitError(errorCode).message,
      `HTTP ${response.status}${typeof errorCode === 'string' ? ` (${errorCode})` : ''}`,
      detail,
    ].filter(Boolean).join(' — '));
  }
  if (typeof result !== 'object' || result === null || Array.isArray(result)
    || !('signups' in result) || !Array.isArray(result.signups)) {
    throw new Error('وەڵامی /api/motm لیستی وەڵامەکانی تێدا نییە.');
  }
  return sanitizeWeeklyAvailabilitySignups(result.signups)
    .filter((signup) => signup.roundId === roundId);
}

export async function fetchWeeklyAvailabilitySignups(
  roundId: string,
): Promise<WeeklyAvailabilitySignupsSnapshot> {
  if (!supabase) {
    throw new Error(getSupabaseSetupError() || 'Supabase is not configured.');
  }

  let tableSignups: WeeklyAvailabilitySignup[] = [];
  let tableError: unknown;
  try {
    const {data, error} = await supabase
      .from('weekly_availability_signups')
      .select('round_id, player_id, response, updated_at')
      .eq('round_id', roundId)
      .order('updated_at', {ascending: true});
    if (error) throw error;
    tableSignups = data.map(parseSignup);
  } catch (error) {
    tableError = error;
  }

  if (tableError && isOptionalSignupTableError(tableError)) {
    try {
      return {signups: await fetchSignupsFromAppStateApi(roundId)};
    } catch (error) {
      throw new Error(`/api/motm app_state fallback سەرکەوتوو نەبوو: ${getErrorDetail(error)}`);
    }
  }

  let appStateSignups: WeeklyAvailabilitySignup[] = [];
  let appStateError: unknown;
  try {
    const sharedState = await fetchCloudAppState(supabase);
    appStateSignups = (sharedState?.availabilitySignups ?? [])
      .filter((signup) => signup.roundId === roundId);
  } catch (error) {
    appStateError = error;
  }

  if (tableError && appStateError) {
    throw new Error(
      `نەتوانرا وەڵامەکانی بەشداری لە هیچ‌کام لە دوو خەزنکەرەوەکە بخوێندرێنەوە. `
      + `signup table: ${getErrorDetail(tableError)}; app_state: ${getErrorDetail(appStateError)}`,
    );
  }

  return {
    signups: mergeSignups(tableSignups, appStateSignups),
    ...(appStateError
      ? {warning: `وەڵامەکانی app_state نوێ نەکرانەوە: ${getErrorDetail(appStateError)}`}
      : {}),
  };
}

export async function submitWeeklyAvailability(
  roundId: string,
  playerId: string,
  response: WeeklyAvailabilityResponse,
  deviceToken: string,
  useAppStateFallback = false,
): Promise<WeeklyAvailabilitySubmission> {
  let rpcError: unknown;
  if (supabase && !useAppStateFallback) {
    try {
      const {data, error} = await supabase.rpc('weekly_availability_submit', {
        p_round_id: roundId,
        p_player_id: playerId,
        p_response: response,
        p_device_token: deviceToken,
      });
      if (error) throw error;
      if (
        typeof data === 'object'
        && data !== null
        && !Array.isArray(data)
        && 'ok' in data
        && data.ok === true
      ) {
        return {
          source: 'table',
          signup: {roundId, playerId, response, updatedAt: new Date().toISOString()},
        };
      }
      const result = typeof data === 'object' && data !== null && !Array.isArray(data)
        ? data as Record<string, unknown>
        : {};
      if (isAvailabilityRejection(result.error)) {
        throw new WeeklyAvailabilityRejectedError(getSubmitError(result.error).message);
      }
      throw new Error(
        `Supabase RPC weekly_availability_submit returned ${String(result.error ?? 'an invalid response')}.`,
      );
    } catch (error) {
      if (error instanceof WeeklyAvailabilityRejectedError) throw error;
      rpcError = error;
    }
  }

  try {
    const result = await requestFallback('availability-submit', {
      roundId,
      playerId,
      response,
      deviceToken,
    });
    return parseFallbackSignup(result);
  } catch (fallbackError) {
    if (!rpcError) throw fallbackError;
    throw new Error(
      `Supabase RPC failed: ${getErrorDetail(rpcError)}; /api/motm fallback failed: ${getErrorDetail(fallbackError)}`,
    );
  }
}

export async function adminUpdateWeeklyAvailability(
  roundId: string,
  playerId: string,
  response: WeeklyAvailabilityResponse,
): Promise<WeeklyAvailabilitySubmission> {
  if (supabase) {
    try {
      const {data, error} = await supabase.rpc('weekly_availability_admin_update', {
        p_round_id: roundId,
        p_player_id: playerId,
        p_response: response,
      });
      if (error) throw error;
      if (data) {
        return {
          source: 'table',
          signup: {roundId, playerId, response, updatedAt: new Date().toISOString()},
        };
      }
    } catch {
      // The app-state endpoint below also supports deployments without the optional table migration.
    }
  }
  if (!supabase) throw new Error('پەیوەندی بەڕێوەبەر لە Supabase بەردەست نییە.');
  const {data: {session}, error} = await supabase.auth.getSession();
  if (error) throw error;
  const accessToken = session?.access_token;
  if (!accessToken) throw new Error('بۆ چاککردنەوە دەبێت وەک بەڕێوەبەر بچیتە ژوورەوە.');
  const result = await requestFallback('availability-admin-update', {
    roundId,
    playerId,
    response,
  }, accessToken);
  return parseFallbackSignup(result);
}

export function subscribeToWeeklyAvailabilitySignups(
  roundId: string,
  onSignup: (signup: WeeklyAvailabilitySignup) => void,
  onError: (message: string) => void,
): () => void {
  const client = getClient();
  const channel = client
    .channel(`weekly-availability-${roundId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'weekly_availability_signups',
        filter: `round_id=eq.${roundId}`,
      },
      (payload) => {
        if (payload.eventType === 'DELETE' || !payload.new) return;
        const row = payload.new as {
          round_id?: unknown;
          player_id?: unknown;
          response?: unknown;
          updated_at?: unknown;
        };
        if (
          row.round_id !== roundId
          || typeof row.player_id !== 'string'
          || (row.response !== 'coming' && row.response !== 'maybe' && row.response !== 'not_coming')
          || typeof row.updated_at !== 'string'
        ) {
          onError('وەڵامی نوێی تۆمارکردنی هەفتانە شێوەی دروستی نییە.');
          return;
        }
        onSignup(parseSignup({
          round_id: row.round_id,
          player_id: row.player_id,
          response: row.response,
          updated_at: row.updated_at,
        }));
      },
    )
    .subscribe((status, error) => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        const message = error?.message ?? 'پەیوەندی ڕاستەوخۆی تۆمارکردنی بەشداری بە cloud پچڕا.';
        if (!isOptionalSignupTableError(error ?? message)) onError(message);
      }
    });

  return () => {
    void client.removeChannel(channel);
  };
}
