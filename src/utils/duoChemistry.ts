import { MatchRecord } from '../types';

export const MIN_DUO_MATCHES_FOR_HONOR = 2;
export const HIGH_CHEMISTRY_MIN_WIN_RATE = 70;

export interface PlayerPairStats {
  sameTeamMatches: number;
  sameTeamWins: number;
  sameTeamDraws: number;
  sameTeamLosses: number;
  chemistryWinRate: number;
  headToHeadMatches: number;
  player1Wins: number;
  player2Wins: number;
  headToHeadDraws: number;
}

export interface PlayerDuoInsight {
  playerId: string;
  playerName: string;
  stats: PlayerPairStats;
}

type PlayerIdentity = { id: string; name: string };
type TeamSide = 'A' | 'B';

const createEmptyPairStats = (): PlayerPairStats => ({
  sameTeamMatches: 0,
  sameTeamWins: 0,
  sameTeamDraws: 0,
  sameTeamLosses: 0,
  chemistryWinRate: 0,
  headToHeadMatches: 0,
  player1Wins: 0,
  player2Wins: 0,
  headToHeadDraws: 0,
});

export const getPlayerPairStats = (
  player1Id: string,
  player2Id: string,
  matches: MatchRecord[],
): PlayerPairStats => {
  const stats = createEmptyPairStats();
  if (!player1Id || !player2Id || player1Id === player2Id) return stats;

  matches.forEach((match) => {
    const teamA = new Set(match.teamAPlayerIds);
    const teamB = new Set(match.teamBPlayerIds);
    const getSide = (playerId: string): TeamSide | null => {
      const inTeamA = teamA.has(playerId);
      const inTeamB = teamB.has(playerId);
      if (inTeamA === inTeamB) return null;
      return inTeamA ? 'A' : 'B';
    };

    const player1Side = getSide(player1Id);
    const player2Side = getSide(player2Id);
    if (!player1Side || !player2Side) return;

    const getResult = (side: TeamSide): 'win' | 'draw' | 'loss' => {
      if (match.scoreA === match.scoreB) return 'draw';
      const teamWon = side === 'A'
        ? match.scoreA > match.scoreB
        : match.scoreB > match.scoreA;
      return teamWon ? 'win' : 'loss';
    };

    if (player1Side === player2Side) {
      stats.sameTeamMatches += 1;
      const result = getResult(player1Side);
      if (result === 'win') stats.sameTeamWins += 1;
      else if (result === 'draw') stats.sameTeamDraws += 1;
      else stats.sameTeamLosses += 1;
      return;
    }

    stats.headToHeadMatches += 1;
    const player1Result = getResult(player1Side);
    if (player1Result === 'win') stats.player1Wins += 1;
    else if (player1Result === 'draw') stats.headToHeadDraws += 1;
    else stats.player2Wins += 1;
  });

  stats.chemistryWinRate = stats.sameTeamMatches > 0
    ? Math.round((stats.sameTeamWins / stats.sameTeamMatches) * 100)
    : 0;
  return stats;
};

export const getBestDuoPartner = (
  playerId: string,
  players: PlayerIdentity[],
  matches: MatchRecord[],
  minMatches = MIN_DUO_MATCHES_FOR_HONOR,
): PlayerDuoInsight | null => players
  .filter((player) => player.id !== playerId)
  .map((player) => ({
    playerId: player.id,
    playerName: player.name,
    stats: getPlayerPairStats(playerId, player.id, matches),
  }))
  .filter((partner) => partner.stats.sameTeamMatches >= minMatches)
  .sort((a, b) =>
    b.stats.chemistryWinRate - a.stats.chemistryWinRate ||
    b.stats.sameTeamMatches - a.stats.sameTeamMatches ||
    b.stats.sameTeamWins - a.stats.sameTeamWins ||
    a.playerName.localeCompare(b.playerName) ||
    a.playerId.localeCompare(b.playerId),
  )[0] ?? null;

export const getMostFacedRival = (
  playerId: string,
  players: PlayerIdentity[],
  matches: MatchRecord[],
): PlayerDuoInsight | null => players
  .filter((player) => player.id !== playerId)
  .map((player) => ({
    playerId: player.id,
    playerName: player.name,
    stats: getPlayerPairStats(playerId, player.id, matches),
  }))
  .filter((rival) => rival.stats.headToHeadMatches > 0)
  .sort((a, b) =>
    b.stats.headToHeadMatches - a.stats.headToHeadMatches ||
    a.playerName.localeCompare(b.playerName) ||
    a.playerId.localeCompare(b.playerId),
  )[0] ?? null;
