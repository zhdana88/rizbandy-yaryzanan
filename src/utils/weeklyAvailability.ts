import type {
  WeeklyAvailabilityDeviceLock,
  WeeklyAvailabilityResponse,
  WeeklyAvailabilityRound,
  WeeklyAvailabilitySignup,
} from '../types';

const ROUND_STATUSES = new Set(['open', 'closed', 'archived']);
const RESPONSES = new Set(['coming', 'maybe', 'not_coming']);
let transientDeviceToken: string | null = null;

export interface WeeklyAvailabilitySchedule {
  matchDateTime: string;
  deadline: string;
}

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

export function createDefaultWeeklyAvailabilityRound(now = new Date()): WeeklyAvailabilityRound {
  const kickoff = new Date(now);
  const daysUntilSaturday = (6 - kickoff.getDay() + 7) % 7;
  kickoff.setDate(kickoff.getDate() + daysUntilSaturday);
  kickoff.setHours(19, 0, 0, 0);

  const deadline = new Date(kickoff.getTime() - 2 * 60 * 60 * 1000);
  if (deadline.getTime() <= now.getTime()) {
    kickoff.setDate(kickoff.getDate() + 7);
    deadline.setTime(kickoff.getTime() - 2 * 60 * 60 * 1000);
  }

  const dayKey = [
    kickoff.getFullYear(),
    String(kickoff.getMonth() + 1).padStart(2, '0'),
    String(kickoff.getDate()).padStart(2, '0'),
  ].join('');
  const timestamp = now.toISOString();

  return {
    id: `00000000-0000-4000-8000-${dayKey}0000`,
    matchDateTime: kickoff.toISOString(),
    deadline: deadline.toISOString(),
    targetSquadSize: 14,
    status: 'open',
    selectedPlayerIds: [],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function createWeeklyAvailabilitySchedule(
  now: Date,
  kickoffTime: string,
  closingTime: string,
): WeeklyAvailabilitySchedule | null {
  const kickoffMatch = parseTime(kickoffTime);
  const closingMatch = parseTime(closingTime);
  if (!kickoffMatch || !closingMatch || !Number.isFinite(now.getTime())) return null;

  const kickoff = new Date(now);
  const daysUntilSaturday = (6 - kickoff.getDay() + 7) % 7;
  kickoff.setDate(kickoff.getDate() + daysUntilSaturday);
  kickoff.setHours(kickoffMatch[0], kickoffMatch[1], 0, 0);
  if (kickoff.getTime() <= now.getTime()) kickoff.setDate(kickoff.getDate() + 7);

  return createWeeklyAvailabilityScheduleForMatchDate(
    kickoff.toISOString(),
    kickoffTime,
    closingTime,
  );
}

export function createWeeklyAvailabilityScheduleForMatchDate(
  matchDateTime: string,
  kickoffTime: string,
  closingTime: string,
): WeeklyAvailabilitySchedule | null {
  const kickoffMatch = parseTime(kickoffTime);
  const closingMatch = parseTime(closingTime);
  const kickoff = new Date(matchDateTime);
  if (!kickoffMatch || !closingMatch || !Number.isFinite(kickoff.getTime())) return null;

  kickoff.setHours(kickoffMatch[0], kickoffMatch[1], 0, 0);
  const deadline = new Date(kickoff);
  deadline.setHours(closingMatch[0], closingMatch[1], 0, 0);

  return {
    matchDateTime: kickoff.toISOString(),
    deadline: deadline.toISOString(),
  };
}

function parseTime(value: string): [number, number] | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/u.exec(value);
  return match ? [Number(match[1]), Number(match[2])] : null;
}

export function ensureUpcomingWeeklyAvailabilityRound(
  value: unknown,
  now = new Date(),
): WeeklyAvailabilityRound[] {
  const rounds = sanitizeWeeklyAvailabilityRounds(value);
  if (rounds.some((round) => getEffectiveAvailabilityStatus(round, now.getTime()) === 'open')) {
    return rounds;
  }

  const intentionallyClosedFutureRound = rounds.some((round) => (
    round.status === 'closed' && Date.parse(round.deadline) > now.getTime()
  ));
  if (intentionallyClosedFutureRound) return rounds;

  const fallbackRound = createDefaultWeeklyAvailabilityRound(now);
  if (rounds.some((round) => round.id === fallbackRound.id)) return rounds;
  return [...rounds, fallbackRound];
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
