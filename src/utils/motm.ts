import { MatchMotmState, MatchRecord } from '../types';

export interface MatchMotmTally {
  voteCounts: Map<string, number>;
  leaders: string[];
  highestVoteCount: number;
  winnerId?: string;
}

export interface MotmPublicSummary {
  matchId: string;
  status: 'open' | 'closed' | 'manual';
  openedAt: string | null;
  closesAt: string | null;
  expiresAt: string | null;
  finalizedAt: string | null;
  remainingSeconds: number;
  preventSelfVoting: boolean;
  voteCounts: Record<string, number>;
  nomineeIds: string[];
  winnerPlayerId: string | null;
}

export interface MotmAdminVote {
  voterId: string;
  candidateId: string;
  updatedAt: string;
}

export function getMatchParticipants(match: MatchRecord): string[] {
  return [...new Set([...match.teamAPlayerIds, ...match.teamBPlayerIds])];
}

export function getMatchMotmState(motm?: MatchMotmState): MatchMotmState {
  return {
    status: motm?.status ?? 'closed',
    motmPlayerId: motm?.motmPlayerId,
    nomineeIds: motm?.nomineeIds,
    preventSelfVoting: motm?.preventSelfVoting ?? true,
    openedAt: motm?.openedAt,
    closesAt: motm?.closesAt ?? motm?.expiresAt,
    expiresAt: motm?.expiresAt,
    finalizedAt: motm?.finalizedAt,
    voteCounts: motm?.voteCounts,
  };
}

export function getMatchMotmTally(match: MatchRecord): MatchMotmTally {
  const motm = getMatchMotmState(match.motm);
  const participants = new Set(getMatchParticipants(match));
  const nominees = motm.nomineeIds?.length === 2
    ? new Set(motm.nomineeIds.filter((id) => participants.has(id)))
    : participants;
  const voteCounts = new Map<string, number>();
  Object.entries(motm.voteCounts ?? {}).forEach(([candidateId, count]) => {
    if (nominees.has(candidateId) && Number.isSafeInteger(count) && count > 0) {
      voteCounts.set(candidateId, count);
    }
  });

  const highestVoteCount = Math.max(0, ...voteCounts.values());
  const leaders = highestVoteCount === 0
    ? []
    : [...voteCounts.entries()]
      .filter(([, count]) => count === highestVoteCount)
      .map(([playerId]) => playerId);

  return {
    voteCounts,
    leaders,
    highestVoteCount,
    winnerId: leaders.length === 1 ? leaders[0] : undefined,
  };
}

export function getMatchMotmWinnerId(match: MatchRecord): string | undefined {
  const motm = getMatchMotmState(match.motm);
  if (motm.status === 'open') return undefined;

  const participants = new Set(getMatchParticipants(match));
  if (motm.status === 'manual') {
    return motm.motmPlayerId && participants.has(motm.motmPlayerId)
      ? motm.motmPlayerId
      : undefined;
  }

  if (motm.motmPlayerId && participants.has(motm.motmPlayerId)) {
    return motm.motmPlayerId;
  }
  return getMatchMotmTally(match).winnerId;
}

export function getMotmAwardCounts(matches: MatchRecord[]): Record<string, number> {
  const counts = Object.create(null) as Record<string, number>;
  matches.forEach((match) => {
    const winnerId = getMatchMotmWinnerId(match);
    if (winnerId) counts[winnerId] = (counts[winnerId] ?? 0) + 1;
  });
  return counts;
}

export function getRecentMotmWinner(
  matches: MatchRecord[],
  today = new Date(),
): {match: MatchRecord; winnerId: string} | null {
  const cutoff = today.getTime() - 7 * 24 * 60 * 60 * 1000;
  const finalizedWinners = matches.flatMap((match) => {
    const winnerId = getMatchMotmWinnerId(match);
    const finalizedAt = match.motm?.finalizedAt
      ? Date.parse(match.motm.finalizedAt)
      : new Date(`${match.date}T00:00:00`).getTime();
    return winnerId && Number.isFinite(finalizedAt) && finalizedAt <= today.getTime()
      ? [{match, winnerId, finalizedAt}]
      : [];
  });
  finalizedWinners.sort((a, b) => b.finalizedAt - a.finalizedAt);
  const latestWinner = finalizedWinners[0];
  return latestWinner && latestWinner.finalizedAt >= cutoff
    ? latestWinner
    : null;
}

export function getPlayerMotmAwards(playerId: string, matches: MatchRecord[]): MatchRecord[] {
  return matches.filter((match) => getMatchMotmWinnerId(match) === playerId);
}

export function sanitizeMatchHistory(matches: MatchRecord[]): MatchRecord[] {
  return matches.map((match) => {
    if (!match || typeof match !== 'object' || Array.isArray(match)) return match;
    const motm = match.motm;
    if (
      !motm ||
      typeof motm !== 'object' ||
      Array.isArray(motm) ||
      !('votes' in motm)
    ) return match;

    const safeMotm = { ...motm } as MatchMotmState & { votes?: unknown };
    delete safeMotm.votes;
    return { ...match, motm: safeMotm };
  });
}
