import { Player, ComputedPlayerStats, RankingConfig } from '../types';

export const DEFAULT_CONFIG: RankingConfig = {
  system: 'fair_wpi',
  bonusFactor: 0.15,
  matchBonusPoints: 0.1,
  winPoints: 3,
  drawPoints: 1,
  lossPoints: 0,
  minMatchesForRanking: 0,
};

export function calculatePlayerStats(
  player: Player,
  config: RankingConfig = DEFAULT_CONFIG,
  leagueAvgWinRate: number = 50
): Omit<ComputedPlayerStats, 'rank' | 'tier' | 'mvpRank' | 'bottomFairRank' | 'isTapiro'> {
  const totalMatches = player.wins + player.draws + player.losses;
  const matchBonusRate = config.matchBonusPoints ?? config.bonusFactor ?? 0.1;
  const maxPointsPerMatch = config.winPoints || 3;
  
  // A gentle small bonus directly awarded for each match played (پۆینتی کەم و گونجاوی بەشداری لە یارییەکان)
  const matchBonus = Number((totalMatches * matchBonusRate).toFixed(2));

  // Base match points use the configured win/draw/loss values.
  const basePoints =
    player.wins * config.winPoints +
    player.draws * config.drawPoints +
    player.losses * config.lossPoints;

  // Total points combines base performance points + gentle match attendance bonus
  const totalPoints = Number((basePoints + matchBonus).toFixed(2));

  const rawWinRate =
    totalMatches > 0
      ? Number(((basePoints / (totalMatches * maxPointsPerMatch)) * 100).toFixed(2))
      : 0;

  const rawRating = Number((rawWinRate / 10).toFixed(2));

  const confidenceWeight =
    totalMatches > 0 ? 1 - 1 / Math.sqrt(totalMatches + 3) : 0;
  const fairWpiScore = totalMatches > 0
    ? Number((rawWinRate * confidenceWeight).toFixed(2))
    : 0;
  const wpi = fairWpiScore;
  const attendanceFactor = Math.min(1, Math.sqrt(totalMatches / 10));
  const adjustedWpi = totalMatches > 0
    ? Number((fairWpiScore * attendanceFactor).toFixed(2))
    : 0;
  const bottomFairScore = totalMatches > 0
    ? Number(
        (
          (totalMatches * rawWinRate + 10 * leagueAvgWinRate) /
          (totalMatches + 10)
        ).toFixed(2),
      )
    : 0;

  // 2. Bayesian formula: (Prior Matches * Prior Avg + Base Points) / (Prior Matches * 3 + Total Possible Points) * 100 + Match Bonus
  const priorMatches = 5;
  const priorPoints = priorMatches * maxPointsPerMatch * (leagueAvgWinRate / 100);
  const bayesianScore =
    totalMatches > 0
      ? Number(
          (
            ((basePoints + priorPoints) / (totalMatches * maxPointsPerMatch + priorMatches * maxPointsPerMatch)) *
            100 + matchBonus
          ).toFixed(2)
        )
      : Number(leagueAvgWinRate.toFixed(2));

  let finalFairScore = fairWpiScore;
  if (config.system === 'bayesian') {
    finalFairScore = bayesianScore;
  } else if (config.system === 'win_rate') {
    finalFairScore = Number((rawWinRate + matchBonus).toFixed(2));
  } else if (config.system === 'total_points') {
    finalFairScore = totalPoints;
  }

  const fairRating = Number((finalFairScore / 10).toFixed(2));
  const pointsPerMatch = totalMatches > 0 ? Number((totalPoints / totalMatches).toFixed(2)) : 0;

  return {
    ...player,
    totalMatches,
    basePoints,
    matchBonus,
    totalPoints,
    winRate: rawWinRate,
    wpi,
    rawRating,
    fairScore: finalFairScore,
    fairRating,
    attendanceFactor,
    adjustedWpi,
    bottomFairScore,
    pointsPerMatch,
  };
}

function compareWpiTieBreakers(
  a: Pick<ComputedPlayerStats, 'wins' | 'losses' | 'totalMatches' | 'name' | 'id'>,
  b: Pick<ComputedPlayerStats, 'wins' | 'losses' | 'totalMatches' | 'name' | 'id'>,
): number {
  if (b.wins !== a.wins) return b.wins - a.wins;
  if (a.losses !== b.losses) return a.losses - b.losses;
  if (b.totalMatches !== a.totalMatches) return b.totalMatches - a.totalMatches;
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

export function rankPlayers(
  players: Player[],
  config: RankingConfig = DEFAULT_CONFIG
): ComputedPlayerStats[] {
  if (!players || players.length === 0) return [];

  const activePlayers = players.filter((p) => p.wins + p.draws + p.losses > 0);
  const totalLeagueMatches = activePlayers.reduce((sum, p) => sum + p.wins + p.draws + p.losses, 0);
  const totalLeaguePoints = activePlayers.reduce(
    (sum, p) => sum + p.wins * config.winPoints + p.draws * config.drawPoints + p.losses * config.lossPoints,
    0,
  );
  const leagueAvgWinRate =
    totalLeagueMatches > 0
      ? (totalLeaguePoints / (totalLeagueMatches * (config.winPoints || 3))) * 100
      : 50;

  const statsList = players.map((p) => calculatePlayerStats(p, config, leagueAvgWinRate));
  const activeStats = statsList.filter((stat) => stat.totalMatches > 0);
  const mvpRanks = new Map(
    [...activeStats]
      .sort((a, b) => b.adjustedWpi - a.adjustedWpi || compareWpiTieBreakers(a, b))
      .map((stat, index) => [stat.id, index + 1]),
  );
  const bottomFairRanks = new Map(
    [...activeStats]
      .sort((a, b) => b.bottomFairScore - a.bottomFairScore || compareWpiTieBreakers(a, b))
      .map((stat, index) => [stat.id, index + 1]),
  );
  const activeCount = activeStats.length;

  // Sorting
  statsList.sort((a, b) => {
    if (a.totalMatches === 0 || b.totalMatches === 0) {
      if (a.totalMatches !== b.totalMatches) return a.totalMatches === 0 ? 1 : -1;
      return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
    }

    if (a.customRank && b.customRank && a.customRank !== b.customRank) {
      return a.customRank - b.customRank;
    }
    if (a.customRank && !b.customRank) return -1;
    if (!a.customRank && b.customRank) return 1;

    if (config.system === 'fair_wpi') {
      if (b.adjustedWpi !== a.adjustedWpi) return b.adjustedWpi - a.adjustedWpi;
      return compareWpiTieBreakers(a, b);
    } else if (config.system === 'win_rate') {
      if (b.winRate !== a.winRate) return b.winRate - a.winRate;
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      return compareWpiTieBreakers(a, b);
    } else if (config.system === 'total_points') {
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      if (b.winRate !== a.winRate) return b.winRate - a.winRate;
      return compareWpiTieBreakers(a, b);
    } else {
      // bayesian
      if (b.fairScore !== a.fairScore) return b.fairScore - a.fairScore;
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      return compareWpiTieBreakers(a, b);
    }
  });

  let activeRank = 0;
  const rankedStats = statsList.map((stat) => {
    const rank = stat.totalMatches > 0 ? ++activeRank : 0;
    const bottomFairRank = bottomFairRanks.get(stat.id) ?? 0;
    const isTapiro = activeCount >= 4 && bottomFairRank === activeCount;
    let tier: 'champions' | 'top' | 'mid' | 'danger' = 'mid';

    if (isTapiro || (activeCount >= 4 && bottomFairRank >= activeCount - 1)) {
      tier = 'danger';
    } else if (rank > 0 && rank <= 2) {
      tier = 'champions'; // Top 1 & 2 (زێڕینی / پلەی پێشەنگ)
    } else if (rank > 0 && rank <= Math.min(6, activeCount - 2)) {
      tier = 'top'; // Rank 3-6 (پێشەنگانی ناوەڕاست)
    }

    return {
      ...stat,
      rank,
      mvpRank: mvpRanks.get(stat.id) ?? 0,
      bottomFairRank,
      isTapiro,
      tier,
    };
  });

  const activeRankedStats = rankedStats.filter((stat) => stat.totalMatches > 0);
  const unrankedStats = rankedStats.filter((stat) => stat.totalMatches === 0);
  const tapiro = activeRankedStats.find((stat) => stat.isTapiro);
  const dangerAtRisk = activeRankedStats.find((stat) => stat.tier === 'danger' && !stat.isTapiro);
  const remainingActiveStats = activeRankedStats.filter(
    (stat) => !stat.isTapiro && stat.tier !== 'danger',
  );
  const displayOrderedStats = [
    ...remainingActiveStats,
    ...(dangerAtRisk ? [dangerAtRisk] : []),
    ...(tapiro ? [tapiro] : []),
    ...unrankedStats,
  ];

  let displayRank = 0;
  return displayOrderedStats.map((stat) => {
    if (stat.totalMatches === 0) return { ...stat, rank: 0 };

    const rank = ++displayRank;
    const isDanger = activeCount >= 4 && stat.bottomFairRank >= activeCount - 1;
    const tier: ComputedPlayerStats['tier'] = isDanger
      ? 'danger'
      : rank <= 2
        ? 'champions'
        : rank <= Math.min(6, activeCount - 2)
          ? 'top'
          : 'mid';

    return { ...stat, rank, tier };
  });
}
