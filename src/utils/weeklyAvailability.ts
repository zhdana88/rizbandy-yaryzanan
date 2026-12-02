import type {
  WeeklyAvailabilityDeviceLock,
  WeeklyAvailabilityResponse,
  WeeklyAvailabilityRound,
  WeeklyAvailabilitySignup,
} from '../types';

const ROUND_STATUSES = new Set(['open', 'closed', 'archived']);
const RESPONSES = new Set(['coming', 'maybe', 'not_coming']);
let transientDeviceToken: string | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafeId(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 128
    && value === value.trim()
    && !/[\u0000-\u001f\u007f]/u.test(value);
}

function isValidTimestamp(value: unknown): value is string {
  return typeof value === 'string'
    && Number.isFinite(Date.parse(value))
    && /^\d{4}-\d{2}-\d{2}T/u.test(value);
}

export function sanitizeWeeklyAvailabilityRounds(value: unknown): WeeklyAvailabilityRound[] {
  if (!Array.isArray(value)) return [];
  const seenIds = new Set<string>();

  return value.flatMap((entry): WeeklyAvailabilityRound[] => {
    if (
      !isRecord(entry)
      || !isSafeId(entry.id)
      || seenIds.has(entry.id)
      || !isValidTimestamp(entry.matchDateTime)
      || !isValidTimestamp(entry.deadline)
      || !isValidTimestamp(entry.createdAt)
      || !isValidTimestamp(entry.updatedAt)
      || typeof entry.targetSquadSize !== 'number'
      || !Number.isInteger(entry.targetSquadSize)
      || entry.targetSquadSize < 2
      || entry.targetSquadSize > 40
      || typeof entry.status !== 'string'
      || !ROUND_STATUSES.has(entry.status)
      || !Array.isArray(entry.selectedPlayerIds)
      || !entry.selectedPlayerIds.every(isSafeId)
      || new Set(entry.selectedPlayerIds).size !== entry.selectedPlayerIds.length
      || (entry.squadAppliedAt !== undefined && !isValidTimestamp(entry.squadAppliedAt))
    ) {
      return [];
    }

    seenIds.add(entry.id);
    return [{
      id: entry.id,
      matchDateTime: entry.matchDateTime,
      deadline: entry.deadline,
      targetSquadSize: entry.targetSquadSize,
      status: entry.status as WeeklyAvailabilityRound['status'],
      selectedPlayerIds: [...entry.selectedPlayerIds],
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
      ...(typeof entry.squadAppliedAt === 'string' ? {squadAppliedAt: entry.squadAppliedAt} : {}),
    }];
  });
}

export function sanitizeWeeklyAvailabilitySignups(value: unknown): WeeklyAvailabilitySignup[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((entry): WeeklyAvailabilitySignup[] => {
    if (
      !isRecord(entry)
      || !isSafeId(entry.roundId)
      || !isSafeId(entry.playerId)
      || !isValidTimestamp(entry.updatedAt)
      || !isWeeklyAvailabilityResponse(entry.response)
    ) {
      return [];
    }
    const key = `${entry.roundId}\u0000${entry.playerId}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{
      roundId: entry.roundId,
      playerId: entry.playerId,
      response: entry.response,
      updatedAt: entry.updatedAt,
    }];
  });
}

export function sanitizeWeeklyAvailabilityDeviceLocks(value: unknown): WeeklyAvailabilityDeviceLock[] {
  if (!Array.isArray(value)) return [];
  const seenDevices = new Set<string>();
  const seenPlayers = new Set<string>();
  return value.flatMap((entry): WeeklyAvailabilityDeviceLock[] => {
    if (
      !isRecord(entry)
      || !isSafeId(entry.roundId)
      || !isSafeId(entry.playerId)
      || typeof entry.deviceKey !== 'string'
      || !/^[a-f0-9]{64}$/iu.test(entry.deviceKey)
    ) {
      return [];
    }
    const device = `${entry.roundId}\u0000${entry.deviceKey}`;
    const player = `${entry.roundId}\u0000${entry.playerId}`;
    if (seenDevices.has(device) || seenPlayers.has(player)) return [];
    seenDevices.add(device);
    seenPlayers.add(player);
    return [{
      roundId: entry.roundId,
      playerId: entry.playerId,
      deviceKey: entry.deviceKey.toLowerCase(),
    }];
  });
}

export function isWeeklyAvailabilityResponse(value: unknown): value is WeeklyAvailabilityResponse {
  return typeof value === 'string' && RESPONSES.has(value);
}

export function getEffectiveAvailabilityStatus(
  round: WeeklyAvailabilityRound,
  now = Date.now(),
): 'open' | 'closed' | 'archived' {
  if (round.status !== 'open' || Date.parse(round.deadline) <= now) {
    return round.status === 'archived' ? 'archived' : 'closed';
  }
  return 'open';
}

export function makeDeviceToken(): string {
  const storageKey = 'rizbandy-weekly-availability-device-v1';
  let existingToken: string | null = transientDeviceToken;
  try {
    existingToken = window.localStorage.getItem(storageKey) || existingToken;
  } catch {
    // Continue with an in-memory token when browser storage is blocked.
  }
  if (existingToken && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(existingToken)) {
    return existingToken;
  }

  const token = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : (() => {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    })();
  transientDeviceToken = token;
  try {
    window.localStorage.setItem(storageKey, token);
  } catch {
    // The server still enforces the token for this page session.
  }
  return token;
}

export const AVAILABILITY_ROLE_LABELS: Record<string, string> = {
  goalkeeper: 'گۆڵپارێز',
  defender: 'بەرگریکار',
  midfield: 'ناوەڕاست',
  forward: 'هێرشبەر',
  unknown: 'دیاری‌نەکراو',
};
