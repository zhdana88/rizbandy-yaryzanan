import type {MatchRecord, Player} from '../types';

export function isValidISODate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function getMatchesAfterCutoff(
  matches: MatchRecord[],
  cutoffDate?: string,
): MatchRecord[] {
  if (!cutoffDate) return matches;
  return matches.filter((match) => {
    const matchDate = match.date.slice(0, 10);
    return isValidISODate(matchDate) && matchDate > cutoffDate;
  });
}

export function resetPlayersToSeasonStats(
  players: Player[],
  matches: MatchRecord[],
  cutoffDate: string,
): Player[] {
  const statsByPlayer = new Map(players.map((player) => [
    player.id,
    {wins: 0, draws: 0, losses: 0, form: [] as ('W' | 'D' | 'L')[]},
  ]));

  const seasonMatches = getMatchesAfterCutoff(matches, cutoffDate)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  seasonMatches.forEach((match) => {
    const resultA: 'W' | 'D' | 'L' = match.scoreA > match.scoreB
      ? 'W'
      : match.scoreA === match.scoreB ? 'D' : 'L';
    const resultB: 'W' | 'D' | 'L' = match.scoreB > match.scoreA
      ? 'W'
      : match.scoreA === match.scoreB ? 'D' : 'L';
    const teamAIds = new Set(match.teamAPlayerIds || []);
    const teamBIds = new Set((match.teamBPlayerIds || []).filter((playerId) => !teamAIds.has(playerId)));

    const recordResult = (playerId: string, result: 'W' | 'D' | 'L') => {
      const stats = statsByPlayer.get(playerId);
      if (!stats) return;
      if (result === 'W') stats.wins += 1;
      else if (result === 'D') stats.draws += 1;
      else stats.losses += 1;
      stats.form.push(result);
    };

    teamAIds.forEach((playerId) => recordResult(playerId, resultA));
    teamBIds.forEach((playerId) => recordResult(playerId, resultB));
  });

  return players.map((player) => {
    const stats = statsByPlayer.get(player.id)!;
    return {
      ...player,
      wins: stats.wins,
      draws: stats.draws,
      losses: stats.losses,
      goals: 0,
      assists: 0,
      matchRating: 0,
      customScore: 0,
      customRank: undefined,
      form: stats.form.slice(-5),
    };
  });
}
