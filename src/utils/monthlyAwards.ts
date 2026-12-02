import type {ComputedPlayerStats, MatchRecord, MonthlyPotmAward, Player, RankingConfig} from '../types';
import {buildPlayersForMonth, getAvailableMatchMonths, getMatchMonthKey, rankPlayers} from './rankingCalculator';
import {KURDISH_MONTH_NAMES} from './dateHelper';

export interface MonthlyPotmStanding {
  player: ComputedPlayerStats;
  performancePoints: number;
  totalMonthlyScore: number;
}

const MONTH_KEY_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/u;

export function formatPotmMonthLabel(monthKey: string): string {
  const [year, month] = monthKey.split('-');
  const monthName = KURDISH_MONTH_NAMES[Number(month) - 1];
  return monthName ? `${monthName}ی ${year}` : monthKey;
}

export function sanitizeMonthlyPotmAwards(value: unknown): MonthlyPotmAward[] {
  if (!Array.isArray(value)) return [];
  const seenMonths = new Set<string>();

  return value.flatMap((entry): MonthlyPotmAward[] => {
    if (
      typeof entry !== 'object' ||
      entry === null ||
      Array.isArray(entry) ||
      !('monthKey' in entry) ||
      !('playerId' in entry) ||
      !('awardedAt' in entry) ||
      !('source' in entry) ||
      typeof entry.monthKey !== 'string' ||
      !MONTH_KEY_PATTERN.test(entry.monthKey) ||
      typeof entry.playerId !== 'string' ||
      !entry.playerId.trim() ||
      entry.playerId.length > 128 ||
      typeof entry.awardedAt !== 'string' ||
      !Number.isFinite(Date.parse(entry.awardedAt)) ||
      (entry.source !== 'automatic' && entry.source !== 'admin') ||
      seenMonths.has(entry.monthKey)
    ) {
      return [];
    }

    seenMonths.add(entry.monthKey);
    return [{
      monthKey: entry.monthKey,
      playerId: entry.playerId,
      awardedAt: entry.awardedAt,
      source: entry.source,
    }];
  });
}

export function getMonthlyPotmStandings(
  players: Player[],
  matches: MatchRecord[],
  monthKey: string,
  config: RankingConfig,
): MonthlyPotmStanding[] {
  if (!MONTH_KEY_PATTERN.test(monthKey)) return [];
  const monthMatches = matches.filter((match) => getMatchMonthKey(match.date) === monthKey);

  return rankPlayers(buildPlayersForMonth(players, monthMatches, monthKey), config, false)
    .filter((player) => player.totalMatches > 0)
    .map((player) => {
      const performancePoints = Number(player.adjustedWpi.toFixed(2));
      return {
        player,
        performancePoints,
        totalMonthlyScore: performancePoints,
      };
    })
    .sort((a, b) => (
      b.totalMonthlyScore - a.totalMonthlyScore ||
      b.performancePoints - a.performancePoints ||
      b.player.totalMatches - a.player.totalMatches ||
      a.player.rank - b.player.rank ||
      a.player.name.localeCompare(b.player.name)
    ));
}

function getMonthEndTimestamp(monthKey: string): string {
  const [year, month] = monthKey.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1, lastDay, 23, 59, 59, 999)).toISOString();
}

export function getEffectivePotmAwards(
  savedAwards: MonthlyPotmAward[],
  players: Player[],
  matches: MatchRecord[],
  config: RankingConfig,
  currentMonthKey: string,
): MonthlyPotmAward[] {
  const awards = sanitizeMonthlyPotmAwards(savedAwards)
    .filter((award) => award.source === 'admin')
    .filter((award) => getMonthlyPotmStandings(players, matches, award.monthKey, config)
      .some((standing) => standing.player.id.trim() === award.playerId.trim()));
  const recordedMonths = new Set(awards.map((award) => award.monthKey));

  getAvailableMatchMonths(matches)
    .filter((monthKey) => monthKey < currentMonthKey && !recordedMonths.has(monthKey))
    .forEach((monthKey) => {
      const winner = getMonthlyPotmStandings(players, matches, monthKey, config)[0];
      if (!winner) return;
      awards.push({
        monthKey,
        playerId: winner.player.id,
        awardedAt: getMonthEndTimestamp(monthKey),
        source: 'automatic',
      });
    });

  return awards.sort((a, b) => b.monthKey.localeCompare(a.monthKey));
}
