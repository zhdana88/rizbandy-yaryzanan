import type {
  WeeklyAvailabilityDeviceLock,
  WeeklyAvailabilityBlockedPlayer,
  WeeklyAvailabilityResponse,
  WeeklyAvailabilityRound,
  WeeklyAvailabilitySignup,
} from '../types';

const ROUND_STATUSES = new Set(['open', 'closed', 'archived']);
const RESPONSES = new Set(['coming', 'not_coming']);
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

function sanitizeBlockedPlayers(value: unknown): WeeklyAvailabilityBlockedPlayer[] {
  if (!Array.isArray(value)) return [];
  const seenPlayerIds = new Set<string>();
  return value.flatMap((entry): WeeklyAvailabilityBlockedPlayer[] => {
    if (!isRecord(entry)
      || !isSafeId(entry.playerId)
      || seenPlayerIds.has(entry.playerId)
      || !isValidTimestamp(entry.blockedAt)
      || (entry.reason !== undefined
        && (typeof entry.reason !== 'string' || entry.reason.length > 300))) {
      return [];
    }
    seenPlayerIds.add(entry.playerId);
    return [{
      playerId: entry.playerId,
      blockedAt: entry.blockedAt,
      ...(typeof entry.reason === 'string' && entry.reason.trim()
        ? {reason: entry.reason.trim()}
        : {}),
    }];
  });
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
      || (entry.votingDurationHours !== undefined
        && (typeof entry.votingDurationHours !== 'number'
          || !Number.isFinite(entry.votingDurationHours)
          || entry.votingDurationHours < 0.5
          || entry.votingDurationHours > 72))
      || (entry.votingCloseTime !== undefined
        && (typeof entry.votingCloseTime !== 'string'
          || !/^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(entry.votingCloseTime)))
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
      ...(typeof entry.votingDurationHours === 'number'
        ? {votingDurationHours: entry.votingDurationHours}
        : {}),
      ...(typeof entry.votingCloseTime === 'string'
        ? {votingCloseTime: entry.votingCloseTime}
        : {}),
      targetSquadSize: entry.targetSquadSize,
      status: entry.status as WeeklyAvailabilityRound['status'],
      selectedPlayerIds: [...entry.selectedPlayerIds],
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
      ...(Array.isArray(entry.blockedPlayers)
        ? {blockedPlayers: sanitizeBlockedPlayers(entry.blockedPlayers)}
        : {}),
      ...(typeof entry.squadAppliedAt === 'string' ? {squadAppliedAt: entry.squadAppliedAt} : {}),
    }];
  });
}

export function createDefaultWeeklyAvailabilityRound(now = new Date()): WeeklyAvailabilityRound {
  const kickoff = getUpcomingTuesdayKickoff(now);
  const deadline = getVotingDeadline(now, 6, undefined, getMatchEnd(kickoff));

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
    votingDurationHours: 6,
    targetSquadSize: 14,
    status: 'open',
    selectedPlayerIds: [],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function createWeeklyAvailabilitySchedule(
  now: Date,
  votingDurationHours = 6,
  votingCloseTime?: string,
): WeeklyAvailabilitySchedule | null {
  if (!Number.isFinite(now.getTime())
    || !Number.isFinite(votingDurationHours)
    || votingDurationHours < 0.5
    || votingDurationHours > 72
    || (votingCloseTime !== undefined && !isValidClockTime(votingCloseTime))) return null;

  const kickoff = getUpcomingTuesdayKickoff(now);
  const deadline = getVotingDeadline(now, votingDurationHours, votingCloseTime, getMatchEnd(kickoff));
  return {matchDateTime: kickoff.toISOString(), deadline: deadline.toISOString()};
}

function getUpcomingTuesdayKickoff(now: Date): Date {
  const kickoff = new Date(now);
  const daysUntilTuesday = (2 - kickoff.getDay() + 7) % 7;
  kickoff.setDate(kickoff.getDate() + daysUntilTuesday);
  kickoff.setHours(22, 0, 0, 0);
  if (kickoff.getTime() <= now.getTime()) kickoff.setDate(kickoff.getDate() + 7);
  return kickoff;
}

export function createWeeklyAvailabilityScheduleForMatchDate(
  matchDateTime: string,
  votingDurationHours = 6,
  votingCloseTime?: string,
  now = new Date(),
): WeeklyAvailabilitySchedule | null {
  const kickoff = new Date(matchDateTime);
  if (!Number.isFinite(kickoff.getTime())
    || !Number.isFinite(now.getTime())
    || !Number.isFinite(votingDurationHours)
    || votingDurationHours < 0.5
    || votingDurationHours > 72
    || (votingCloseTime !== undefined && !isValidClockTime(votingCloseTime))) return null;

  const deadline = getVotingDeadline(now, votingDurationHours, votingCloseTime, getMatchEnd(kickoff));
  return {
    matchDateTime: kickoff.toISOString(),
    deadline: deadline.toISOString(),
  };
}

function isValidClockTime(value: string): boolean {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(value);
}

function getMatchEnd(kickoff: Date): Date {
  return new Date(kickoff.getTime() + 60 * 60 * 1000);
}

function getVotingDeadline(
  now: Date,
  votingDurationHours: number,
  votingCloseTime: string | undefined,
  matchEnd: Date,
): Date {
  let deadline: Date;
  if (votingCloseTime) {
    const [hours, minutes] = votingCloseTime.split(':').map(Number);
    deadline = new Date(now);
    deadline.setHours(hours, minutes, 0, 0);
    if (deadline.getTime() <= now.getTime()) deadline.setDate(deadline.getDate() + 1);
  } else {
    deadline = new Date(now.getTime() + votingDurationHours * 60 * 60 * 1000);
  }
  return new Date(Math.min(deadline.getTime(), matchEnd.getTime()));
}

export function ensureUpcomingWeeklyAvailabilityRound(
  value: unknown,
  now = new Date(),
): WeeklyAvailabilityRound[] {
  const rounds = sanitizeWeeklyAvailabilityRounds(value);
  if (rounds.length > 0) {
    const updatedAt = now.toISOString();
    const normalizedRounds = rounds.map((round) => (
      round.status === 'open' && Date.parse(round.deadline) <= now.getTime()
        ? {...round, status: 'closed' as const, updatedAt}
        : round
    ));
    const activeRounds = normalizedRounds
      .filter((round) => round.status === 'open' && Date.parse(round.deadline) > now.getTime())
      .sort((a, b) => {
        const aUpcoming = Date.parse(a.matchDateTime) >= now.getTime();
        const bUpcoming = Date.parse(b.matchDateTime) >= now.getTime();
        if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1;
        return aUpcoming
          ? a.matchDateTime.localeCompare(b.matchDateTime)
          : b.matchDateTime.localeCompare(a.matchDateTime);
      });
    if (activeRounds.length === 0) return normalizedRounds;

    const activeRound = activeRounds[0];
    const existingKickoff = new Date(activeRound.matchDateTime);
    const needsTuesdaySchedule = existingKickoff.getTime() <= now.getTime()
      || existingKickoff.getDay() !== 2
      || existingKickoff.getHours() !== 22
      || existingKickoff.getMinutes() !== 0
      || existingKickoff.getSeconds() !== 0;
    const isLegacyRound = activeRound.votingDurationHours === undefined;
    const kickoff = getUpcomingTuesdayKickoff(now);
    const durationHours = activeRound.votingDurationHours ?? 6;
    const expectedDeadline = getVotingDeadline(
      now,
      durationHours,
      activeRound.votingCloseTime,
      getMatchEnd(kickoff),
    ).getTime();
    const needsDeadlineNormalization = Date.parse(activeRound.deadline) > expectedDeadline;

    return normalizedRounds.map((round) => {
      if (round.status !== 'open') return round;
      if (round.id !== activeRound.id) return {...round, status: 'archived' as const, updatedAt};
      if (!needsTuesdaySchedule && !isLegacyRound && !needsDeadlineNormalization) return round;
      return {
        ...round,
        matchDateTime: kickoff.toISOString(),
        ...(needsDeadlineNormalization
          ? {deadline: new Date(expectedDeadline).toISOString()}
          : {}),
        ...(isLegacyRound ? {votingDurationHours: durationHours} : {}),
        updatedAt,
      };
    });
  }

  const fallbackRound = createDefaultWeeklyAvailabilityRound(now);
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
      || (entry.response !== 'maybe' && !isWeeklyAvailabilityResponse(entry.response))
    ) {
      return [];
    }
    const key = `${entry.roundId}\u0000${entry.playerId}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{
      roundId: entry.roundId,
      playerId: entry.playerId,
      response: entry.response === 'maybe' ? 'not_coming' : entry.response,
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
