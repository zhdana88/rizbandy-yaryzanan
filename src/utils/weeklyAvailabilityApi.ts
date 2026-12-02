import {supabase} from '../lib/supabase';
import type {WeeklyAvailabilityResponse, WeeklyAvailabilitySignup} from '../types';

function getClient() {
  if (!supabase) {
    throw new Error('پەیوەندی cloud بۆ تۆمارکردنی بەشداری ڕێکنەخراوە.');
  }
  return supabase;
}

function parseSignup(value: {
  round_id: string;
  player_id: string;
  response: WeeklyAvailabilityResponse;
  updated_at: string;
}): WeeklyAvailabilitySignup {
  return {
    roundId: value.round_id,
    playerId: value.player_id,
    response: value.response,
    updatedAt: value.updated_at,
  };
}

function getSubmitError(code: unknown): Error {
  const messages: Record<string, string> = {
    closed: 'ماوەی تۆمارکردن داخراوە یان کاتی بەسەرچووە.',
    expired: 'کاتی تۆمارکردن بەسەرچووە.',
    device_locked: 'ئەم مۆبایلە پێشتر بە ناوی یاریزانێکی تر تۆمار کراوە؛ پەیوەندی بە بەڕێوەبەرەوە بکە.',
    player_locked: 'ئەم یاریزانە لە ئامێرێکی تر تۆمار کراوە؛ بۆ چاککردنەوە پەیوەندی بە بەڕێوەبەرەوە بکە.',
    unknown_player: 'یاریزانی هەڵبژێردراو لە لیستی یاریزاناندا نەدۆزرایەوە.',
    round_not_found: 'خولی تۆمارکردنی هەفتانە نەدۆزرایەوە.',
    invalid_round_deadline: 'کاتی داخستنی خولەکە دروست نییە.',
  };
  const key = typeof code === 'string' ? code : '';
  return new Error(messages[key] || 'نەتوانرا وەڵامی بەشداری لە cloud تۆمار بکرێت.');
}

export async function fetchWeeklyAvailabilitySignups(roundId: string): Promise<WeeklyAvailabilitySignup[]> {
  const client = getClient();
  const {data, error} = await client
    .from('weekly_availability_signups')
    .select('round_id, player_id, response, updated_at')
    .eq('round_id', roundId)
    .order('updated_at', {ascending: true});
  if (error) throw error;
  return data.map(parseSignup);
}

export async function submitWeeklyAvailability(
  roundId: string,
  playerId: string,
  response: WeeklyAvailabilityResponse,
  deviceToken: string,
): Promise<void> {
  const {data, error} = await getClient().rpc('weekly_availability_submit', {
    p_round_id: roundId,
    p_player_id: playerId,
    p_response: response,
    p_device_token: deviceToken,
  });
  if (error) throw error;
  if (
    typeof data !== 'object'
    || data === null
    || Array.isArray(data)
    || !('ok' in data)
    || data.ok !== true
  ) {
    const result = typeof data === 'object' && data !== null && !Array.isArray(data)
      ? data as Record<string, unknown>
      : {};
    throw getSubmitError(result.error);
  }
}

export async function adminUpdateWeeklyAvailability(
  roundId: string,
  playerId: string,
  response: WeeklyAvailabilityResponse,
): Promise<void> {
  const {data, error} = await getClient().rpc('weekly_availability_admin_update', {
    p_round_id: roundId,
    p_player_id: playerId,
    p_response: response,
  });
  if (error) throw error;
  if (!data) throw new Error('نەتوانرا وەڵامی یاریزانەکە بەڕێوەبەرایەتی چاک بکرێتەوە.');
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
        onError(error?.message ?? 'پەیوەندی ڕاستەوخۆی تۆمارکردنی بەشداری بە cloud پچڕا.');
      }
    });

  return () => {
    void client.removeChannel(channel);
  };
}
