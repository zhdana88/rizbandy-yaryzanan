import { WeeklyFinanceSession, Player, PlayerFinanceRecord, PlayerAttendanceStatus, ExpenseItem } from '../types';
import { formatKurdishDate as formatKurdishDateShared, formatSlashDate, isolateLtr } from './dateFormatter';

// Format numbers in Kurdish/Arabic digits or standard localized format
export const formatCurrency = (amount: number): string => {
  return (Number.isFinite(amount) ? amount : 0).toLocaleString('en-US') + ' دینار';
};

const nonNegativeAmount = (value: unknown): number => {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.max(0, amount) : 0;
};

// Format date as DD/MM/YYYY (e.g. 11/08/2026)
export const formatDisplayDate = (dateString: string): string => {
  if (!dateString) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateString)) return isolateLtr(dateString);
  return formatSlashDate(dateString);
};

// Generate list of all Tuesdays for a given year (e.g. 2026) or month
export const getTuesdaysForYear = (year: number = new Date().getFullYear()): string[] => {
  const tuesdays: string[] = [];
  const date = new Date(year, 0, 1);

  // Move to the first Tuesday of the year (Day 2 in JS getDay() is Tuesday)
  while (date.getDay() !== 2) {
    date.setDate(date.getDate() + 1);
  }

  // Collect all Tuesdays of the year
  while (date.getFullYear() === year) {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    tuesdays.push(`${yyyy}-${mm}-${dd}`);
    date.setDate(date.getDate() + 7);
  }

  return tuesdays;
};

// Get Tuesdays for a specific month (1-12) of a year
export const getTuesdaysForMonth = (year: number, month: number): string[] => {
  const allYear = getTuesdaysForYear(year);
  const mm = String(month).padStart(2, '0');
  const prefix = `${year}-${mm}`;
  return allYear.filter((d) => d.startsWith(prefix));
};

// Find the closest Tuesday to today
export const getClosestTuesday = (): string => {
  const today = new Date();
  const currentDay = today.getDay(); // 0 = Sun, 1 = Mon, 2 = Tue, ...
  
  // Calculate distance to Tuesday (day 2)
  let diff = 2 - currentDay;
  if (diff < -3) {
    diff += 7;
  }
  
  const targetTuesday = new Date(today);
  targetTuesday.setDate(today.getDate() + diff);

  const yyyy = targetTuesday.getFullYear();
  const mm = String(targetTuesday.getMonth() + 1).padStart(2, '0');
  const dd = String(targetTuesday.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

// Kurdish Month Names
export const KURDISH_MONTHS = [
  'کانوونی دووەم (1)',
  'شوبات (2)',
  'ئازار (3)',
  'نیسان (4)',
  'ئایار (5)',
  'حوزەیران (6)',
  'تەممووز (7)',
  'ئاب (8)',
  'ئەیلوول (9)',
  'تشرینی یەکەم (10)',
  'تشرینی دووەم (11)',
  'کانوونی یەکەم (12)'
];

// Kurdish friendly date string with dynamic accurate day of week
export const formatKurdishDate = (dateString: string): string => {
  if (!dateString) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateString)) return isolateLtr(dateString);
  return formatKurdishDateShared(dateString);
};

// Helper to check if a player is typically a goalkeeper
export const isGoalkeeper = (player: Player): boolean => {
  if (!player) return false;
  const pos = (player.position || '').toUpperCase();
  const name = player.name || '';
  return pos === 'GK' || pos.includes('GOAL') || name.includes('گۆڵچی') || name.includes('گۆلچی');
};

// Compute cumulative previous debts for all players across all recorded sessions up to a specific date
export const calculatePlayerDebtsUpToSession = (
  sessions: WeeklyFinanceSession[],
  currentSessionDate: string,
  players: Player[]
): Record<string, number> => {
  const sorted = [...sessions].sort((a, b) => a.date.localeCompare(b.date));
  const debts: Record<string, number> = {};

  players.forEach((p) => {
    debts[p.id] = 0;
  });

  for (const session of sorted) {
    if (currentSessionDate && session.date >= currentSessionDate) break;
    if (session.isCancelled) continue;

    for (const [playerId, record] of Object.entries(session.records || {})) {
      if (record && getFinanceRecordStatus(record) !== 'pending') {
        debts[playerId] = getSessionPlayerDebt(session, playerId);
      }
    }
    Object.keys(session.debtOverrides || {}).forEach((playerId) => {
      debts[playerId] = getSessionPlayerDebt(session, playerId);
    });
  }

  return debts;
};

// A placeholder session stays financially empty until an admin records it.
export const createInitialSession = (date: string): WeeklyFinanceSession => {
  return {
    id: `finance_session_${date}`,
    date: date,
    sessionTitle: formatKurdishDate(date),
    standardFeePerPlayer: 0,
    pitchCost: 0,
    otherExpenses: [],
    records: {},
    isCancelled: false,
    createdAt: new Date().toISOString()
  };
};

export const getFinanceRecordStatus = (record: PlayerFinanceRecord): PlayerAttendanceStatus => {
  if (!record || typeof record !== 'object') return 'pending';
  if (
    record.status === 'pending' ||
    record.status === 'attended' ||
    record.status === 'absent' ||
    record.status === 'exempt'
  ) return record.status;
  if (record.isExempt) return 'exempt';
  return record.attended ? 'attended' : 'absent';
};

export const getSessionPlayerDebt = (
  session: WeeklyFinanceSession,
  playerId: string,
): number => {
  const overrides = session.debtOverrides;
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, playerId)) {
    return nonNegativeAmount(overrides[playerId]);
  }
  return nonNegativeAmount(session.records?.[playerId]?.currentDebt);
};

// Calculate summary totals for a session
export interface SessionFinancialSummary {
  totalAttendees: number;
  totalAbsent: number;
  totalExempt: number; // ژمارەی بەخشراوەکان (گۆڵچی)
  totalPayingAttendees: number; // ئەوانەی پارە دەدەن (١٢ یاریزان کاتێک ١٤ یاریزانن و ٢ گۆڵچی بەخشراون)
  totalCollected: number; // بڕی پارەی کۆکراوە
  totalPitchCost: number; // کرێی یاریگا
  totalOtherExpenses: number; // مەساریفی تر
  totalExpenses: number; // کۆی خەرجییەکان
  remainingBalance: number; // باقی پارەی ماوەتەوە (Total Collected - Total Expenses)
  totalOutstandingDebt: number; // کۆی گشتی قەرزی نەدراو
  debtorsCount: number; // ژمارەی قەرزارەکان
  settledCount: number; // ژمارەی ئەوانەی پاکیان کردۆتەوە
}

export const computeSessionSummary = (session: WeeklyFinanceSession): SessionFinancialSummary => {
  let totalAttendees = 0;
  let totalAbsent = 0;
  let totalExempt = 0;
  let totalPayingAttendees = 0;
  let totalCollected = 0;
  let totalOutstandingDebt = 0;
  let debtorsCount = 0;
  let settledCount = 0;

  if (session.isCancelled) {
    return {
      totalAttendees: 0,
      totalAbsent: 0,
      totalExempt: 0,
      totalPayingAttendees: 0,
      totalCollected: 0,
      totalPitchCost: 0,
      totalOtherExpenses: 0,
      totalExpenses: 0,
      remainingBalance: 0,
      totalOutstandingDebt: 0,
      debtorsCount: 0,
      settledCount: 0,
    };
  }

  Object.entries(session.records || {}).forEach(([playerId, rec]) => {
    if (!rec || typeof rec !== 'object') return;
    const status = getFinanceRecordStatus(rec);
    if (status === 'pending') return;

    if (status === 'absent') {
      totalAbsent++;
    } else if (status === 'exempt') {
      totalAttendees++;
      totalExempt++;
    } else {
      totalAttendees++;
      totalPayingAttendees++;
    }

    if (rec.paidAmount !== null && Number.isFinite(Number(rec.paidAmount))) {
      totalCollected += nonNegativeAmount(rec.paidAmount);
    }
    const debt = getSessionPlayerDebt(session, playerId);
    if (debt > 0) {
      totalOutstandingDebt += debt;
      debtorsCount++;
    } else {
      settledCount++;
    }
  });

  Object.keys(session.debtOverrides || {}).forEach((playerId) => {
    const record = session.records?.[playerId];
    if (record && getFinanceRecordStatus(record) !== 'pending') return;
    const debt = getSessionPlayerDebt(session, playerId);
    if (debt > 0) {
      totalOutstandingDebt += debt;
      debtorsCount++;
    } else {
      settledCount++;
    }
  });

  const totalPitchCost = nonNegativeAmount(session.pitchCost);
  const totalOtherExpenses = (session.otherExpenses || []).reduce(
    (sum, item) => sum + (item && typeof item === 'object' ? nonNegativeAmount(item.amount) : 0),
    0
  );
  const totalExpenses = totalPitchCost + totalOtherExpenses;
  const remainingBalance = totalCollected - totalExpenses;

  return {
    totalAttendees,
    totalAbsent,
    totalExempt,
    totalPayingAttendees,
    totalCollected,
    totalPitchCost,
    totalOtherExpenses,
    totalExpenses,
    remainingBalance,
    totalOutstandingDebt,
    debtorsCount,
    settledCount
  };
};

export interface MultiSessionSummary {
  totalIncome: number; // کۆی گشتی پارەی کۆکراوەتەوە
  totalPitchRent: number; // پارەی وەصلی ساحە / یاریگای مانگانە
  totalOtherExpenses: number; // پارەی کڕینی پێداویستی / تۆپ و مەساریف
  totalExpenses: number; // کۆی گشتی خەرجییەکان
  netBalance: number; // باقی پارەی ماوەتەوە (Total Income - Total Expenses)
  totalOutstandingDebt: number; // کۆی قەرزە نەدراوەکان
  sessionsCount: number;
}

export const computeMultiSessionSummary = (
  sessions: WeeklyFinanceSession[],
  tuesdayDates?: string[]
): MultiSessionSummary => {
  const targetSessions = tuesdayDates
    ? sessions.filter((s) => tuesdayDates.includes(s.date))
    : [...sessions];
  const latestTargetDate = tuesdayDates?.reduce(
    (latest, date) => date > latest ? date : latest,
    '',
  );
  const debtSessions = latestTargetDate
    ? sessions.filter((session) => session.date <= latestTargetDate)
    : targetSessions;

  let totalIncome = 0;
  let totalPitchRent = 0;
  let totalOtherExpenses = 0;
  const latestPlayerDebts: Record<string, number> = {};

  targetSessions.forEach((s) => {
    if (s.isCancelled) return;
    totalPitchRent += nonNegativeAmount(s.pitchCost);
    (s.otherExpenses || []).forEach((exp) => {
      if (exp && typeof exp === 'object') totalOtherExpenses += nonNegativeAmount(exp.amount);
    });

    Object.values(s.records || {}).forEach((rec) => {
      if (!rec || typeof rec !== 'object') return;
      if (getFinanceRecordStatus(rec) !== 'pending'
        && rec.paidAmount !== null
        && Number.isFinite(Number(rec.paidAmount))) {
        totalIncome += nonNegativeAmount(rec.paidAmount);
      }
    });
  });

  debtSessions
    .filter((session) => !session.isCancelled)
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach((session) => {
      Object.entries(session.records || {}).forEach(([playerId, record]) => {
        if (!record || typeof record !== 'object') return;
        if (getFinanceRecordStatus(record) !== 'pending') {
          latestPlayerDebts[playerId] = getSessionPlayerDebt(session, playerId);
        }
      });
      Object.keys(session.debtOverrides || {}).forEach((playerId) => {
        latestPlayerDebts[playerId] = getSessionPlayerDebt(session, playerId);
      });
    });

  const totalOutstandingDebt = Object.values(latestPlayerDebts).reduce((sum, debt) => sum + debt, 0);
  const totalExpenses = totalPitchRent + totalOtherExpenses;
  const netBalance = totalIncome - totalExpenses;

  return {
    totalIncome,
    totalPitchRent,
    totalOtherExpenses,
    totalExpenses,
    netBalance,
    totalOutstandingDebt,
    sessionsCount: targetSessions.filter((session) => !session.isCancelled).length,
  };
};

