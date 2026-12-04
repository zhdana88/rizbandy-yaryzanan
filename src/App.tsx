/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, {lazy, Suspense, useState, useEffect, useMemo, useRef, useCallback} from 'react';
import { 
  Trophy, 
  Users, 
  SlidersHorizontal, 
  Download, 
  Upload, 
  Share2, 
  Sparkles, 
  RotateCcw,
  CheckCircle,
  AlertCircle,
  Plus,
  Play,
  Filter,
  FileSpreadsheet,
  Image as ImageIcon,
  BarChart3,
  Palette,
  Crown,
  ArrowRight,
} from 'lucide-react';
import confetti from 'canvas-confetti';

import { Player, ComputedPlayerStats, RankingConfig, MatchRecord, PlayerPosition, ThemeConfig, WeeklyFinanceSession, MonthlyPotmAward, WeeklyAvailabilityRound, WeeklyAvailabilitySignup, WeeklyAvailabilityDeviceLock, LineupMatchState } from './types';
import { INITIAL_PLAYERS } from './data/initialPlayers';
import {
  buildPlayersForMonth,
  getAvailableMatchMonths,
  rankPlayers,
  DEFAULT_CONFIG,
} from './utils/rankingCalculator';
import { ensurePlayerAvatars } from './utils/avatarHelper';
import { sanitizeMatchHistory } from './utils/motm';
import {getEffectivePotmAwards, getMonthlyPotmStandings, sanitizeMonthlyPotmAwards} from './utils/monthlyAwards';
import { getTodayISODate, KURDISH_MONTH_NAMES } from './utils/dateHelper';
import {getMatchesAfterCutoff, isValidISODate, resetPlayersToSeasonStats} from './utils/seasonStats';
import type {Session} from '@supabase/supabase-js';
import {isConfiguredAdminEmail} from './lib/adminAccess';
import {
  fetchCloudAppState,
  getCloudStateFingerprint,
  insertCloudAppState,
  parseCloudAppState,
  subscribeToCloudAppState,
  updateCloudAppState,
} from './lib/cloudState';
import {getSupabaseSetupError, supabase} from './lib/supabase';
import {autoBalanceTeams} from './utils/teamBalanceCalculator';
import {
  ensureUpcomingWeeklyAvailabilityRound,
  sanitizeWeeklyAvailabilityDeviceLocks,
  sanitizeWeeklyAvailabilityRounds,
  sanitizeWeeklyAvailabilitySignups,
} from './utils/weeklyAvailability';
import { 
  loadFullAppState, 
  saveFullAppState, 
  savePlayersToStorage, 
  saveConfigToStorage, 
  saveThemeToStorage, 
  saveMatchesToStorage, 
  saveFinanceToStorage, 
  clearAllStoredData, 
  registerBackgroundSaveHooks,
  GLOBAL_APP_STATE_KEY,
  DEFAULT_THEME,
  normalizeLineupMatchState,
  saveLineupToStorage,
} from './utils/persistentStorage';
import type {FullAppState} from './utils/persistentStorage';

import { Navbar } from './components/Navbar';
import { QuickBonusToolbar } from './components/QuickBonusToolbar';
import { FormulaExplainer } from './components/FormulaExplainer';
import { RankingTable } from './components/RankingTable';
import { PlayerCardGrid } from './components/PlayerCardGrid';
import { TopSpotlightCards } from './components/TopSpotlightCards';
import { DangerZoneAlert } from './components/DangerZoneAlert';
import { HomeVisualHub } from './components/HomeVisualHub';
import { InjuredPlayersCard } from './components/InjuredPlayersCard';
import { MonthlyAwardsSection } from './components/MonthlyAwardsSection';

const PlayerProfileModal = lazy(() => import('./components/PlayerProfileModal').then(({PlayerProfileModal}) => ({default: PlayerProfileModal})));
const PlayerDuoComparisonModal = lazy(() => import('./components/PlayerDuoComparisonModal').then(({PlayerDuoComparisonModal}) => ({default: PlayerDuoComparisonModal})));
const PlayerEditModal = lazy(() => import('./components/PlayerEditModal').then(({PlayerEditModal}) => ({default: PlayerEditModal})));
const MatchRecorderModal = lazy(() => import('./components/MatchRecorderModal').then(({MatchRecorderModal}) => ({default: MatchRecorderModal})));
const FormulaConfigModal = lazy(() => import('./components/FormulaConfigModal').then(({FormulaConfigModal}) => ({default: FormulaConfigModal})));
const ShareSummaryModal = lazy(() => import('./components/ShareSummaryModal').then(({ShareSummaryModal}) => ({default: ShareSummaryModal})));
const LiveSpreadsheetEditor = lazy(() => import('./components/LiveSpreadsheetEditor').then(({LiveSpreadsheetEditor}) => ({default: LiveSpreadsheetEditor})));
const LookerStudioSyncModal = lazy(() => import('./components/LookerStudioSyncModal').then(({LookerStudioSyncModal}) => ({default: LookerStudioSyncModal})));
const ExportLeaderboardImageModal = lazy(() => import('./components/ExportLeaderboardImageModal').then(({ExportLeaderboardImageModal}) => ({default: ExportLeaderboardImageModal})));
const ThemeCustomizerModal = lazy(() => import('./components/ThemeCustomizerModal').then(({ThemeCustomizerModal}) => ({default: ThemeCustomizerModal})));
const QuickRatingModal = lazy(() => import('./components/QuickRatingModal').then(({QuickRatingModal}) => ({default: QuickRatingModal})));
const DeleteConfirmationModal = lazy(() => import('./components/DeleteConfirmationModal').then(({DeleteConfirmationModal}) => ({default: DeleteConfirmationModal})));
const StoryViewerModal = lazy(() => import('./components/StoryViewerModal').then(({StoryViewerModal}) => ({default: StoryViewerModal})));
const ResetConfirmationModal = lazy(() => import('./components/ResetConfirmationModal').then(({ResetConfirmationModal}) => ({default: ResetConfirmationModal})));
const ResetSeasonStatsModal = lazy(() => import('./components/ResetSeasonStatsModal').then(({ResetSeasonStatsModal}) => ({default: ResetSeasonStatsModal})));
const AdminLoginModal = lazy(() => import('./components/AdminLoginModal').then(({AdminLoginModal}) => ({default: AdminLoginModal})));
const FinanceDashboard = lazy(() => import('./components/FinanceDashboard').then(({FinanceDashboard}) => ({default: FinanceDashboard})));
const LineupBuilder = lazy(() => import('./components/LineupBuilder').then(({LineupBuilder}) => ({default: LineupBuilder})));
const loadWeeklyMatchAvailability = () => import('./components/WeeklyMatchAvailability')
  .then(({WeeklyMatchAvailability}) => ({default: WeeklyMatchAvailability}));
const WeeklyMatchAvailability = lazy(loadWeeklyMatchAvailability);

if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('availability')) {
  void loadWeeklyMatchAvailability().catch((error: unknown) => {
    console.error('[WeeklyAvailability] Failed to preload the shared availability view.', error);
  });
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return error.message;
  }
  return fallback;
}

type RankingPeriodMode = 'season' | 'currentMonth' | 'specificMonth';

const toArabicIndicDigits = (value: string): string =>
  value.replace(/\d/g, (digit) => '٠١٢٣٤٥٦٧٨٩'[Number(digit)]);

const formatRankingMonth = (monthKey: string): string => {
  const [year, month] = monthKey.split('-');
  const monthNumber = Number(month);
  const monthName = KURDISH_MONTH_NAMES[monthNumber - 1];
  return `${toArabicIndicDigits(`${month}/${year}`)}${monthName ? ` • ${monthName}` : ''}`;
};

export default function App() {
  // Load master persisted state initially
  const initialLoadedState = useMemo(() => loadFullAppState(), []);

  // 1. Players State
  const [players, setPlayers] = useState<Player[]>(() => initialLoadedState.players);

  // 2. Ranking Configuration State
  const [config, setConfig] = useState<RankingConfig>(() => initialLoadedState.config);

  // 3. Theme Configuration State
  const [themeConfig, setThemeConfig] = useState<ThemeConfig>(() => initialLoadedState.themeConfig);

  // 4. Match History State
  const [matchHistory, setMatchHistory] = useState<MatchRecord[]>(() => initialLoadedState.matchHistory);
  const [potmAwards, setPotmAwards] = useState<MonthlyPotmAward[]>(() => initialLoadedState.potmAwards);
  const [seasonCutoffDate, setSeasonCutoffDate] = useState<string | undefined>(() => initialLoadedState.seasonCutoffDate);

  // 5. Weekly Finance Sessions State
  const [financeSessions, setFinanceSessions] = useState<WeeklyFinanceSession[]>(() => initialLoadedState.financeSessions);
  const [availabilityRounds, setAvailabilityRounds] = useState<WeeklyAvailabilityRound[]>(
    () => initialLoadedState.availabilityRounds,
  );
  const [availabilitySignups, setAvailabilitySignups] = useState<WeeklyAvailabilitySignup[]>(
    () => initialLoadedState.availabilitySignups,
  );
  const [availabilityDeviceLocks, setAvailabilityDeviceLocks] = useState<WeeklyAvailabilityDeviceLock[]>(
    () => initialLoadedState.availabilityDeviceLocks,
  );

  // UI States
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(!supabase);
  const [authBusy, setAuthBusy] = useState(false);
  const [authMessage, setAuthMessage] = useState('');
  const [isAdminLoginOpen, setIsAdminLoginOpen] = useState(false);
  const [adminUserId, setAdminUserId] = useState<string | null>(null);
  const isAdmin = Boolean(
    authReady &&
    session &&
    isConfiguredAdminEmail(session.user.email) &&
    adminUserId === session.user.id,
  );

  const [cloudLoading, setCloudLoading] = useState(Boolean(supabase));
  const [cloudMissing, setCloudMissing] = useState(false);
  const [cloudInitializationAttempt, setCloudInitializationAttempt] = useState(0);
  const [cloudStatus, setCloudStatus] = useState<'setup' | 'loading' | 'empty' | 'live' | 'saving' | 'error'>(
    supabase ? 'loading' : 'setup',
  );
  const [cloudError, setCloudError] = useState('');
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [realtimeConnected, setRealtimeConnected] = useState(!supabase);
  const [cloudRevision, setCloudRevision] = useState(0);
  const lastCloudStateKey = useRef<string | null>(null);
  const cloudSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const hasReceivedRealtimeUpdate = useRef(false);
  const hasStartedCloudInitialization = useRef(false);
  const [activeTab, setActiveTab] = useState<'standings' | 'lineup' | 'finance' | 'availability'>(
    () => new URLSearchParams(window.location.search).has('availability') ? 'availability' : 'standings',
  );
  const isGuestAvailabilityView = authReady && activeTab === 'availability' && !isAdmin;
  const sharedAvailabilityRoundId = new URLSearchParams(window.location.search).get('availability') || undefined;
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedPosition, setSelectedPosition] = useState<PlayerPosition>('all');
  const [rankingPeriodMode, setRankingPeriodMode] = useState<RankingPeriodMode>('season');
  const [selectedRankingMonth, setSelectedRankingMonth] = useState(() => getTodayISODate().slice(0, 7));
  const [calendarMonthKey, setCalendarMonthKey] = useState(() => getTodayISODate().slice(0, 7));
  const [selectedStatusFilter, setSelectedStatusFilter] = useState<'all' | 'active' | 'injured'>('all');
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [toastMessage, setToastMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [lastAutoSaveTime, setLastAutoSaveTime] = useState<string>('');

  // Modals & Panels
  const [selectedPlayerForProfile, setSelectedPlayerForProfile] = useState<ComputedPlayerStats | null>(null);
  const [playerToEdit, setPlayerToEdit] = useState<ComputedPlayerStats | null>(null);
  const [playerToDelete, setPlayerToDelete] = useState<{ id: string; name: string; avatar?: string } | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isMatchRecorderOpen, setIsMatchRecorderOpen] = useState(false);
  const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [isLookerStudioOpen, setIsLookerStudioOpen] = useState(false);
  const [isImageExportOpen, setIsImageExportOpen] = useState(false);
  const [isDuoComparisonOpen, setIsDuoComparisonOpen] = useState(false);
  const [isThemeCustomizerOpen, setIsThemeCustomizerOpen] = useState(false);
  const [isLiveEditorOpen, setIsLiveEditorOpen] = useState(false);
  const [isQuickRatingOpen, setIsQuickRatingOpen] = useState(false);
  const [isStoryModalOpen, setIsStoryModalOpen] = useState(false);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [isSeasonStatsResetModalOpen, setIsSeasonStatsResetModalOpen] = useState(false);
  const backupFileInputRef = useRef<HTMLInputElement>(null);
  const toastTimeoutRef = useRef<number | undefined>(undefined);

  useEffect(() => () => {
    window.clearTimeout(toastTimeoutRef.current);
  }, []);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      const monthKey = getTodayISODate().slice(0, 7);
      setCalendarMonthKey((current) => current === monthKey ? current : monthKey);
    }, 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!supabase) {
      setAuthReady(true);
      return;
    }

    let active = true;
    const {data: {subscription}} = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (active) {
        setAdminUserId(null);
        setSession(nextSession);
      }
    });

    void supabase.auth.getSession().then(({data, error}) => {
      if (error) throw error;
      if (active) {
        setSession(data.session);
        setAuthReady(true);
      }
    }).catch((error: unknown) => {
      if (active) {
        setCloudError(error instanceof Error ? error.message : 'Unable to restore the admin session.');
        setCloudStatus('error');
        setAuthReady(true);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!supabase || !authReady || !session || !isConfiguredAdminEmail(session.user.email)) {
      setAdminUserId(null);
      if (session && !isConfiguredAdminEmail(session.user.email)) {
        setAuthMessage('This signed-in account is not authorized to edit this app.');
      }
      return;
    }

    let active = true;
    setAdminUserId(null);
    void (async () => {
      try {
        const {data, error} = await supabase
          .from('app_admins')
          .select('user_id')
          .eq('user_id', session.user.id)
          .maybeSingle();
        if (error) throw error;
        if (active) {
          setAdminUserId(data ? session.user.id : null);
          if (!data) {
            setAuthMessage('This signed-in account is not authorized to edit this app.');
          }
        }
      } catch (error) {
        if (active) {
          setAdminUserId(null);
          setCloudError(error instanceof Error ? error.message : 'Unable to verify admin permissions.');
          setCloudStatus('error');
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [authReady, session]);

  useEffect(() => {
    if (isAdmin) return;

    setIsEditModalOpen(false);
    setIsMatchRecorderOpen(false);
    setIsConfigModalOpen(false);
    setIsThemeCustomizerOpen(false);
    setIsLiveEditorOpen(false);
    setIsQuickRatingOpen(false);
    setIsStoryModalOpen(false);
    setIsResetModalOpen(false);
    setPlayerToEdit(null);
    setPlayerToDelete(null);
  }, [isAdmin]);

  useEffect(() => {
    if (!supabase) {
      setCloudLoading(false);
      return;
    }

    let active = true;
    let unsubscribe = () => {};
    setRealtimeConnected(false);
    hasReceivedRealtimeUpdate.current = false;

    const applyRemoteState = (remoteState: FullAppState) => {
      const normalizedState: FullAppState = {
        ...remoteState,
        players: ensurePlayerAvatars(remoteState.players),
        config: {...DEFAULT_CONFIG, ...remoteState.config},
        themeConfig: {...DEFAULT_THEME, ...remoteState.themeConfig},
        availabilityRounds: ensureUpcomingWeeklyAvailabilityRound(remoteState.availabilityRounds),
      };
      const roundsNeedSync = JSON.stringify(normalizedState.availabilityRounds)
        !== JSON.stringify(remoteState.availabilityRounds);
      lastCloudStateKey.current = getCloudStateFingerprint(
        roundsNeedSync
          ? {...normalizedState, availabilityRounds: remoteState.availabilityRounds}
          : normalizedState,
      );
      saveFullAppState(normalizedState);
      setPlayers(normalizedState.players);
      setConfig(normalizedState.config);
      setThemeConfig(normalizedState.themeConfig);
      setMatchHistory(normalizedState.matchHistory);
      setFinanceSessions(normalizedState.financeSessions);
      setPotmAwards(normalizedState.potmAwards);
      setSeasonCutoffDate(normalizedState.seasonCutoffDate);
      setAvailabilityRounds(normalizedState.availabilityRounds);
      setAvailabilitySignups(normalizedState.availabilitySignups);
      setAvailabilityDeviceLocks(normalizedState.availabilityDeviceLocks);
      setCloudRevision((revision) => revision + 1);
      setCloudMissing(false);
      setCloudError('');
      setCloudStatus('live');
    };

    unsubscribe = subscribeToCloudAppState(
      supabase,
      (remoteState) => {
        if (!active) return;
        hasReceivedRealtimeUpdate.current = true;
        applyRemoteState(remoteState);
      },
      (message) => {
        if (active) {
          setCloudError(message);
          setCloudStatus('error');
        }
      },
      (connected) => {
        if (active) setRealtimeConnected(connected);
      },
    );

    void fetchCloudAppState(supabase).then((remoteState) => {
      if (!active) return;
      if (!hasReceivedRealtimeUpdate.current && remoteState) {
        applyRemoteState(remoteState);
      } else if (!hasReceivedRealtimeUpdate.current) {
        setCloudMissing(true);
        setCloudStatus('empty');
      }
      setCloudLoading(false);
    }).catch((error: unknown) => {
      if (active) {
        setCloudError(getErrorMessage(error, 'Unable to load public app data.'));
        setCloudStatus('error');
        setCloudLoading(false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!supabase || !authReady || !cloudMissing || !isAdmin || hasStartedCloudInitialization.current) return;

    hasStartedCloudInitialization.current = true;
    const initialCloudState = loadFullAppState();
    void insertCloudAppState(supabase, initialCloudState).then(() => {
      lastCloudStateKey.current = getCloudStateFingerprint(initialCloudState);
      setCloudMissing(false);
      setCloudError('');
      setCloudStatus('live');
    }).catch(async (error: unknown) => {
      if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
        try {
          const currentState = await fetchCloudAppState(supabase);
          if (currentState) {
            const synchronizedState: FullAppState = {
              ...currentState,
              availabilityRounds: ensureUpcomingWeeklyAvailabilityRound(currentState.availabilityRounds),
            };
            const roundsNeedSync = JSON.stringify(synchronizedState.availabilityRounds)
              !== JSON.stringify(currentState.availabilityRounds);
            lastCloudStateKey.current = getCloudStateFingerprint(
              roundsNeedSync
                ? {...synchronizedState, availabilityRounds: currentState.availabilityRounds}
                : synchronizedState,
            );
            saveFullAppState(synchronizedState);
            setPlayers(synchronizedState.players);
            setConfig(synchronizedState.config);
            setThemeConfig(synchronizedState.themeConfig);
            setMatchHistory(synchronizedState.matchHistory);
            setFinanceSessions(synchronizedState.financeSessions);
            setPotmAwards(synchronizedState.potmAwards);
            setSeasonCutoffDate(synchronizedState.seasonCutoffDate);
            setAvailabilityRounds(synchronizedState.availabilityRounds);
            setAvailabilitySignups(synchronizedState.availabilitySignups);
            setAvailabilityDeviceLocks(synchronizedState.availabilityDeviceLocks);
            setCloudRevision((revision) => revision + 1);
            setCloudMissing(false);
            setCloudError('');
            setCloudStatus('live');
            return;
          }
        } catch (readError) {
          error = readError;
        }
      }

      setCloudError(error instanceof Error ? error.message : 'Unable to initialize the shared app state.');
      setCloudStatus('error');
      hasStartedCloudInitialization.current = false;
    });
  }, [authReady, cloudMissing, cloudInitializationAttempt, isAdmin]);

  useEffect(() => {
    if (!supabase || !authReady || cloudLoading || cloudMissing || !isAdmin) return;

    let saveTimer: number | undefined;
    const handleLocalStateSaved = (event: Event) => {
      try {
        const savedState = parseCloudAppState((event as CustomEvent<unknown>).detail);
        const fingerprint = getCloudStateFingerprint(savedState);
        if (fingerprint === lastCloudStateKey.current) return;

        window.clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => {
          cloudSaveQueue.current = cloudSaveQueue.current.then(async () => {
            setCloudStatus('saving');
            try {
              await updateCloudAppState(supabase, savedState);
              lastCloudStateKey.current = fingerprint;
              setCloudError('');
              setCloudStatus('live');
            } catch (error) {
              console.error('[CloudState] Failed to save shared app state.', error);
              setCloudError(getErrorMessage(error, 'Unable to save changes to the cloud.'));
              setCloudStatus('error');
            }
          });
        }, 400);
      } catch (error) {
        setCloudError(error instanceof Error ? error.message : 'Unable to prepare cloud state.');
        setCloudStatus('error');
      }
    };

    window.addEventListener('app_state_saved', handleLocalStateSaved);
    return () => {
      window.clearTimeout(saveTimer);
      window.removeEventListener('app_state_saved', handleLocalStateSaved);
    };
  }, [authReady, cloudLoading, cloudMissing, isAdmin]);

  // Bulletproof Auto-Save: commit to localStorage whenever state changes
  useEffect(() => {
    savePlayersToStorage(players);
  }, [players]);

  useEffect(() => {
    saveConfigToStorage(config);
  }, [config]);

  useEffect(() => {
    saveThemeToStorage(themeConfig);
  }, [themeConfig]);

  useEffect(() => {
    saveMatchesToStorage(matchHistory);
  }, [matchHistory]);

  useEffect(() => {
    saveFinanceToStorage(financeSessions);
  }, [financeSessions]);

  useEffect(() => {
    saveFullAppState({potmAwards});
  }, [potmAwards]);

  useEffect(() => {
    saveFullAppState({seasonCutoffDate});
  }, [seasonCutoffDate]);

  useEffect(() => {
    saveFullAppState({availabilityRounds});
  }, [availabilityRounds]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setAvailabilityRounds((current) => {
        const next = ensureUpcomingWeeklyAvailabilityRound(current);
        return JSON.stringify(next) === JSON.stringify(current) ? current : next;
      });
    }, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!supabase || isAdmin || realtimeConnected) return;

    let active = true;
    let requestInProgress = false;
    const interval = window.setInterval(() => {
      if (requestInProgress) return;
      requestInProgress = true;
      void fetchCloudAppState(supabase).then((remoteState) => {
        if (!active || !remoteState) return;
        const remoteRounds = ensureUpcomingWeeklyAvailabilityRound(remoteState.availabilityRounds);
        setAvailabilityRounds((current) => {
          const currentContent = current.map(({createdAt, updatedAt, ...round}) => round);
          const remoteContent = remoteRounds.map(({createdAt, updatedAt, ...round}) => round);
          return JSON.stringify(currentContent) === JSON.stringify(remoteContent)
            ? current
            : remoteRounds;
        });
      }).catch((error: unknown) => {
        if (!active) return;
        setCloudError(getErrorMessage(error, 'Unable to refresh weekly availability rounds.'));
        setCloudStatus('error');
      }).finally(() => {
        requestInProgress = false;
      });
    }, 15_000);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [isAdmin, realtimeConnected]);

  useEffect(() => {
    saveFullAppState({availabilitySignups, availabilityDeviceLocks});
  }, [availabilityDeviceLocks, availabilitySignups]);

  // Android WebView & Browser Background lifecycle hook: guaranteed flush
  useEffect(() => {
    const unregister = registerBackgroundSaveHooks(() => ({
      players,
      config,
      themeConfig,
      matchHistory,
      financeSessions,
      potmAwards,
      seasonCutoffDate,
      availabilityRounds,
      availabilitySignups,
      availabilityDeviceLocks,
    }));
    return unregister;
  }, [players, config, themeConfig, matchHistory, financeSessions, potmAwards, seasonCutoffDate, availabilityRounds, availabilitySignups, availabilityDeviceLocks]);

  const showToast = useCallback((text: string, type: 'success' | 'error' = 'success') => {
    setToastMessage({ text, type });
    window.clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = window.setTimeout(() => setToastMessage(null), 3000);
  }, []);

  const requireAdmin = useCallback(() => {
    if (isAdmin) return true;
    showToast('Sign in with the authorized admin account to make changes.', 'error');
    return false;
  }, [isAdmin, showToast]);

  const updateConfig = useCallback<React.Dispatch<React.SetStateAction<RankingConfig>>>((nextConfig) => {
    if (requireAdmin()) setConfig(nextConfig);
  }, [requireAdmin]);

  const handleFallbackAvailabilitySignup = useCallback((
    signup: WeeklyAvailabilitySignup,
    deviceKey?: string,
  ) => {
    const nextSignups = sanitizeWeeklyAvailabilitySignups([
      ...availabilitySignups.filter((entry) => (
        entry.roundId !== signup.roundId || entry.playerId !== signup.playerId
      )),
      signup,
    ]);
    const nextDeviceLocks = deviceKey
      ? sanitizeWeeklyAvailabilityDeviceLocks([
        ...availabilityDeviceLocks.filter((entry) => entry.roundId !== signup.roundId
          || (entry.playerId !== signup.playerId && entry.deviceKey !== deviceKey)),
        {roundId: signup.roundId, playerId: signup.playerId, deviceKey},
      ])
      : availabilityDeviceLocks;
    setAvailabilitySignups(nextSignups);
    if (deviceKey) setAvailabilityDeviceLocks(nextDeviceLocks);
    saveFullAppState({
      availabilitySignups: nextSignups,
      ...(deviceKey ? {availabilityDeviceLocks: nextDeviceLocks} : {}),
    });
  }, [availabilityDeviceLocks, availabilitySignups]);

  const updateThemeConfig = useCallback<React.Dispatch<React.SetStateAction<ThemeConfig>>>((nextTheme) => {
    if (requireAdmin()) setThemeConfig(nextTheme);
  }, [requireAdmin]);

  const updateFinanceSessions = useCallback<React.Dispatch<React.SetStateAction<WeeklyFinanceSession[]>>>((nextSessions) => {
    if (requireAdmin()) setFinanceSessions(nextSessions);
  }, [requireAdmin]);

  const handleAdminSignIn = async (email: string, password: string) => {
    if (!supabase) {
      setAuthMessage(getSupabaseSetupError() ?? 'Complete the Supabase setup before signing in.');
      return;
    }
    const adminEmail = email.trim().toLowerCase();
    if (!isConfiguredAdminEmail(adminEmail)) {
      setAuthMessage('Enter the email address authorized for admin access.');
      return;
    }

    setAuthBusy(true);
    setAuthMessage('');
    try {
      const {error} = await supabase.auth.signInWithPassword({
        email: adminEmail,
        password,
      });
      if (error) throw error;
      setIsAdminLoginOpen(false);
    } catch (error) {
      setAuthMessage(getErrorMessage(error, 'Unable to sign in.'));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAdminAction = () => {
    if (isAdmin) {
      void handleAdminSignOut();
      return;
    }
    setAuthMessage('');
    setIsAdminLoginOpen(true);
  };

  const handleAdminSignOut = async () => {
    if (!supabase) return;

    setAuthBusy(true);
    setAuthMessage('');
    try {
      const {error} = await supabase.auth.signOut();
      if (error) throw error;
    } catch (error) {
      setAuthMessage(error instanceof Error ? error.message : 'Unable to sign out.');
    } finally {
      setAuthBusy(false);
    }
  };

  // Manual 1-click Save All Handler with visual confirmation
  const handleManualSaveAll = useCallback(() => {
    if (!requireAdmin()) return;
    try {
      saveFullAppState({
        players,
        config,
        themeConfig,
        matchHistory,
        financeSessions,
        potmAwards,
        seasonCutoffDate,
        availabilityRounds,
        availabilitySignups,
        availabilityDeviceLocks,
      });
      showToast('هەموو داتاکان (یاریزانان، نمرەکان، پێکهاتە و دارایی) بە مسۆگەری لە مۆبایل و براوزەر پاشەکەوت کران! ✅');
      confetti({ particleCount: 35, spread: 60, origin: { y: 0.8 } });
    } catch (e) {
      showToast('هەڵە لە پاشەکەوتکردنی داتاکان', 'error');
    }
  }, [availabilityDeviceLocks, availabilityRounds, availabilitySignups, config, financeSessions, matchHistory, players, potmAwards, requireAdmin, seasonCutoffDate, showToast, themeConfig]);

  // Batch Rating Save Handler
  const handleSaveBatchRatings = useCallback((updatedPlayers: Player[]) => {
    if (!requireAdmin()) return;
    const safePlayers = ensurePlayerAvatars(updatedPlayers);
    setPlayers(safePlayers);
    savePlayersToStorage(safePlayers);
    showToast('نمرە و ئاماری یاریزانەکان پاشەکەوت کران و ناگەڕێتەوە سەر دۆخی کۆن! ✅');
    confetti({ particleCount: 40, spread: 65, origin: { y: 0.8 } });
  }, [requireAdmin, showToast]);

  // Export JSON Backup
  const handleExportBackupJSON = useCallback(() => {
    if (!requireAdmin()) return;
    try {
      const backupData = {
        version: '1.0',
        exportedAt: new Date().toISOString(),
        players,
        config,
        themeConfig,
        matchHistory,
        financeSessions,
        lineup: loadFullAppState().lineup,
        potmAwards,
        seasonCutoffDate,
        availabilityRounds,
        availabilitySignups,
        availabilityDeviceLocks,
      };
      const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rizbandy-pro-backup-${getTodayISODate()}.json`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('فایلی کۆپی یەدەگ (JSON Backup) دابەزێنرا!');
    } catch (e) {
      showToast('نەتوانرا فایلی باکئەپ دابەزێنرێت', 'error');
    }
  }, [availabilityDeviceLocks, availabilityRounds, availabilitySignups, config, financeSessions, matchHistory, players, potmAwards, requireAdmin, seasonCutoffDate, showToast, themeConfig]);

  // Import JSON Backup
  const handleImportBackupJSON = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    if (!requireAdmin()) {
      e.target.value = '';
      return;
    }

    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        if (!requireAdmin()) return;
        const content = event.target?.result as string;
        const data = JSON.parse(content);
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          throw new Error('Backup must contain a JSON object.');
        }
        const recognizedSections = ['players', 'config', 'themeConfig', 'matchHistory', 'financeSessions', 'lineup', 'potmAwards', 'seasonCutoffDate', 'availabilityRounds', 'availabilitySignups', 'availabilityDeviceLocks'];
        if (!recognizedSections.some((key) => Object.prototype.hasOwnProperty.call(data, key))) {
          throw new Error('Backup does not contain any app-state sections.');
        }
        const normalizedLineup = data.lineup === undefined || data.lineup === null
          ? data.lineup
          : normalizeLineupMatchState(data.lineup);
        const normalizedAvailabilityRounds = data.availabilityRounds === undefined
          ? undefined
          : sanitizeWeeklyAvailabilityRounds(data.availabilityRounds);
        if (
          (data.players !== undefined && !Array.isArray(data.players)) ||
          (data.matchHistory !== undefined && !Array.isArray(data.matchHistory)) ||
          (data.financeSessions !== undefined && !Array.isArray(data.financeSessions)) ||
          (data.potmAwards !== undefined && !Array.isArray(data.potmAwards)) ||
          (data.config !== undefined && (!data.config || typeof data.config !== 'object' || Array.isArray(data.config))) ||
          (data.themeConfig !== undefined && (!data.themeConfig || typeof data.themeConfig !== 'object' || Array.isArray(data.themeConfig))) ||
          (data.seasonCutoffDate !== undefined && data.seasonCutoffDate !== null && !isValidISODate(data.seasonCutoffDate)) ||
          (data.availabilityRounds !== undefined && !Array.isArray(data.availabilityRounds)) ||
          (Array.isArray(data.availabilityRounds) && normalizedAvailabilityRounds?.length !== data.availabilityRounds.length) ||
          (data.availabilitySignups !== undefined && !Array.isArray(data.availabilitySignups)) ||
          (data.availabilityDeviceLocks !== undefined && !Array.isArray(data.availabilityDeviceLocks)) ||
          (data.lineup !== undefined && data.lineup !== null && !normalizedLineup)
        ) {
          throw new Error('Backup contains an invalid app-state section.');
        }

        if (data.players !== undefined) {
          setPlayers(data.players);
        }
        if (data.config) {
          setConfig({ ...DEFAULT_CONFIG, ...data.config });
        }
        if (data.themeConfig) {
          setThemeConfig({ ...DEFAULT_THEME, ...data.themeConfig });
        }
        if (data.matchHistory !== undefined) {
          setMatchHistory(sanitizeMatchHistory(data.matchHistory));
        }
        if (data.financeSessions !== undefined) {
          setFinanceSessions(data.financeSessions);
        }
        if (data.potmAwards !== undefined) {
          setPotmAwards(sanitizeMonthlyPotmAwards(data.potmAwards));
        }
        if (data.seasonCutoffDate !== undefined) {
          setSeasonCutoffDate(isValidISODate(data.seasonCutoffDate) ? data.seasonCutoffDate : undefined);
        }
        if (data.lineup !== undefined) {
          saveFullAppState({ lineup: normalizedLineup });
        }
        if (data.availabilityRounds !== undefined) {
          setAvailabilityRounds(ensureUpcomingWeeklyAvailabilityRound(normalizedAvailabilityRounds || []));
        }
        if (data.availabilitySignups !== undefined) {
          setAvailabilitySignups(sanitizeWeeklyAvailabilitySignups(data.availabilitySignups));
        }
        if (data.availabilityDeviceLocks !== undefined) {
          setAvailabilityDeviceLocks(sanitizeWeeklyAvailabilityDeviceLocks(data.availabilityDeviceLocks));
        }

        showToast('هەموو داتاکانی فایلی باکئەپ بە سەرکەوتوویی گەڕێندرانەوە! ✅');
        confetti({ particleCount: 50, spread: 80, origin: { y: 0.6 } });
      } catch (err) {
        showToast('فایلی باکئەپ هەڵەیە یان تێکچووە!', 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }, [requireAdmin, showToast]);

  const currentMonthKey = calendarMonthKey;
  const seasonMatches = useMemo(
    () => getMatchesAfterCutoff(matchHistory, seasonCutoffDate),
    [matchHistory, seasonCutoffDate],
  );
  const availableRankingMonths = useMemo(
    () => [...new Set([...getAvailableMatchMonths(seasonMatches), currentMonthKey, selectedRankingMonth])]
      .sort((a, b) => b.localeCompare(a)),
    [seasonMatches, currentMonthKey, selectedRankingMonth],
  );
  const activeMonthKey = rankingPeriodMode === 'specificMonth'
    ? selectedRankingMonth
    : currentMonthKey;
  const activePeriodLabel = rankingPeriodMode === 'season'
    ? 'کۆی وەرز'
    : rankingPeriodMode === 'currentMonth'
      ? `ئەم مانگە • ${formatRankingMonth(currentMonthKey)}`
      : formatRankingMonth(selectedRankingMonth);

  const seasonRankedPlayers = useMemo(
    () => rankPlayers(players, config),
    [players, config],
  );
  const handleAvailabilityRoundsChange = useCallback((nextRounds: WeeklyAvailabilityRound[]) => {
    if (!requireAdmin()) return;
    const safeRounds = sanitizeWeeklyAvailabilityRounds(nextRounds);
    setAvailabilityRounds(safeRounds);
    saveFullAppState({availabilityRounds: safeRounds});
  }, [requireAdmin]);

  const handleApplyAvailabilitySquad = useCallback((round: WeeklyAvailabilityRound) => {
    if (!requireAdmin()) return;
    const blockedPlayerIds = new Set((round.blockedPlayers ?? []).map((blocked) => blocked.playerId));
    if (round.selectedPlayerIds.some((playerId) => blockedPlayerIds.has(playerId))) {
      showToast('یاریزانی بلۆککراو ناتوانێت لە پێکهاتەی یاریی ٦v٦دا بێت.', 'error');
      return;
    }
    const targetSize = round.targetSquadSize;
    if (targetSize < 12 || targetSize > 20 || targetSize % 2 !== 0
      || round.selectedPlayerIds.length !== targetSize) {
      showToast('ژمارەی یاریزانانی پێکهاتە گونجاو نییە بۆ یاریی ٦v٦.', 'error');
      return;
    }

    const selected = seasonRankedPlayers.filter((player) => round.selectedPlayerIds.includes(player.id));
    if (selected.length !== targetSize || selected.some((player) => player.status === 'injured')) {
      showToast('یاریزانانی هەڵبژێردراو ناتەواون یان یاریزانێکی برینداریان تێدایە.', 'error');
      return;
    }

    const subCount = targetSize / 2 - 6;
    const balanced = autoBalanceTeams(selected, subCount);
    if (
      balanced.startersA.length !== 6
      || balanced.startersB.length !== 6
      || balanced.subsA.length !== subCount
      || balanced.subsB.length !== subCount
    ) {
      showToast('نەتوانرا هەموو یاریزانانی هەڵبژێردراو لە یاریی ٦v٦ دابەش بکرێن.', 'error');
      return;
    }

    const playerById = new Map(selected.map((player) => [player.id, player]));
    const arrangeTeam = (starterIds: string[], substituteIds: string[]) => {
      const remaining = [...starterIds, ...substituteIds]
        .map((playerId) => playerById.get(playerId))
        .filter((player): player is (typeof selected)[number] => Boolean(player));
      const preferredRoles = ['goalkeeper', 'defender', 'defender', 'midfield', 'midfield', 'forward'];
      const starters = preferredRoles.map((role) => {
        const rolePlayers = remaining
          .filter((player) => player.position === role)
          .sort((a, b) => b.fairScore - a.fairScore || b.fairRating - a.fairRating || a.rank - b.rank);
        const candidates = rolePlayers.length > 0
          ? rolePlayers
          : [...remaining].sort((a, b) => (
            b.fairScore - a.fairScore || b.fairRating - a.fairRating || a.rank - b.rank
          ));
        const chosen = candidates[0];
        if (!chosen) return null;
        remaining.splice(remaining.findIndex((player) => player.id === chosen.id), 1);
        return chosen.id;
      });
      const substitutes = remaining
        .sort((a, b) => b.fairScore - a.fairScore || b.fairRating - a.fairRating || a.rank - b.rank)
        .map((player) => player.id);
      return {starters, substitutes};
    };
    const teamA = arrangeTeam(balanced.startersA, balanced.subsA);
    const teamB = arrangeTeam(balanced.startersB, balanced.subsB);

    const matchDate = new Date(round.matchDateTime);
    const date = Number.isFinite(matchDate.getTime())
      ? `${matchDate.getFullYear()}-${String(matchDate.getMonth() + 1).padStart(2, '0')}-${String(matchDate.getDate()).padStart(2, '0')}`
      : getTodayISODate();
    const lineup: LineupMatchState = {
      id: `weekly-squad-${round.id}`,
      title: 'پێکهاتەی یاریی هەفتانە • ٦ بەرامبەر ٦',
      date,
      subCount,
      teamA: {
        name: 'تیمی زەرد 🟡',
        color: 'yellow',
        formation: '1-2-2-1',
        starterIds: teamA.starters,
        substituteIds: teamA.substitutes,
      },
      teamB: {
        name: 'تیمی شین 🔵',
        color: 'blue',
        formation: '1-2-2-1',
        starterIds: teamB.starters,
        substituteIds: teamB.substitutes,
      },
    };

    saveLineupToStorage(lineup);
    handleAvailabilityRoundsChange(availabilityRounds.map((entry) => (
      entry.id === round.id ? {...entry, squadAppliedAt: new Date().toISOString()} : entry
    )));
    setActiveTab('lineup');
    showToast(`پێکهاتەی ${targetSize} یاریزان بۆ یاریی ٦v٦ پاشەکەوت و ئامادە کرا.`);
  }, [availabilityRounds, handleAvailabilityRoundsChange, requireAdmin, seasonRankedPlayers, showToast]);

  const effectivePotmAwards = useMemo(
    () => getEffectivePotmAwards(potmAwards, players, seasonMatches, config, currentMonthKey),
    [potmAwards, players, seasonMatches, config, currentMonthKey],
  );
  const monthlyAwardStandings = useMemo(
    () => getMonthlyPotmStandings(players, seasonMatches, activeMonthKey, config),
    [players, seasonMatches, activeMonthKey, config],
  );
  useEffect(() => {
    if (cloudLoading || !isAdmin) return;
    const sortAwards = (awards: MonthlyPotmAward[]) => (
      [...awards].sort((a, b) => a.monthKey.localeCompare(b.monthKey))
    );
    const nextAwards = sortAwards(sanitizeMonthlyPotmAwards(effectivePotmAwards));
    const currentAwards = sortAwards(sanitizeMonthlyPotmAwards(potmAwards));
    if (JSON.stringify(nextAwards) !== JSON.stringify(currentAwards)) {
      setPotmAwards(nextAwards);
    }
  }, [cloudLoading, effectivePotmAwards, isAdmin, potmAwards]);
  const periodPlayers = useMemo(
    () => rankingPeriodMode === 'season'
      ? players
      : buildPlayersForMonth(players, seasonMatches, activeMonthKey),
    [players, seasonMatches, rankingPeriodMode, activeMonthKey],
  );
  const periodRankedPlayers = useMemo(
    () => rankPlayers(periodPlayers, config, rankingPeriodMode === 'season'),
    [periodPlayers, config, rankingPeriodMode],
  );
  const seasonLeaderId = seasonRankedPlayers.find((player) => player.rank === 1)?.id;
  const monthlyAwardPlayerId = effectivePotmAwards
    .find((award) => award.monthKey === activeMonthKey)?.playerId.trim();
  const monthlyLeaderId = monthlyAwardStandings.find(
    (standing) => standing.player.id.trim() === monthlyAwardPlayerId,
  )?.player.id ?? monthlyAwardStandings[0]?.player.id;
  // Injuries do not remove award eligibility, and period ranks never modify stored history.
  const rankedPlayers = useMemo(
    () => periodRankedPlayers.map((player) => ({
      ...player,
      isSeasonLeader: player.id === seasonLeaderId,
      isMonthlyLeader: player.id === monthlyLeaderId,
    })),
    [periodRankedPlayers, seasonLeaderId, monthlyLeaderId],
  );
  const activePeriodPlayers = useMemo(
    () => rankedPlayers.filter((player) => player.totalMatches > 0),
    [rankedPlayers],
  );

  const mvpPlayers = useMemo(
    () => [...rankedPlayers]
      .filter((player) => player.totalMatches > 0)
      .sort((a, b) => a.mvpRank - b.mvpRank),
    [rankedPlayers],
  );

  // Injured players list
  const injuredPlayers = useMemo(() => {
    return players.filter((p) => p.status === 'injured');
  }, [players]);

  // Spotlight awards follow adjusted WPI, independently of manual display order.
  const top2Players = useMemo(() => {
    return mvpPlayers.slice(0, 2);
  }, [mvpPlayers]);

  // Danger zone follows the shrunk performance score and excludes players with no matches.
  const dangerZonePlayers = useMemo(() => {
    return rankedPlayers
      .filter((player) => player.tier === 'danger')
      .sort((a, b) => a.rank - b.rank);
  }, [rankedPlayers]);

  // Filtered players based on search query and position
  const filteredPlayers = useMemo(() => {
    return rankedPlayers.filter((p) => {
      const matchesSearch = p.name.toLowerCase().includes(searchQuery.toLowerCase().trim());
      const matchesPosition = selectedPosition === 'all' || p.position === selectedPosition;
      return matchesSearch && matchesPosition;
    });
  }, [rankedPlayers, searchQuery, selectedPosition]);

  const handleSelectPlayer = useCallback((player: ComputedPlayerStats) => {
    setSelectedPlayerForProfile(player);
  }, []);

  const handleEditPlayer = useCallback((player: Player) => {
    if (!requireAdmin()) return;
    setPlayerToEdit(player);
    setIsEditModalOpen(true);
  }, [requireAdmin]);

  // Handler: Restore Injured Player back to Active
  const handleRestorePlayerFromInjury = useCallback((id: string) => {
    if (!requireAdmin()) return;
    const targetPlayer = players.find((p) => p.id === id);
    setPlayers((prev) =>
      prev.map((p) => (p.id === id ? { ...p, status: 'active' } : p))
    );
    showToast(`یاریزان "${targetPlayer?.name || ''}" چاکبووەوە و گەڕایەوە ناو ڕیزبەندی سەرەکی`, 'success');
  }, [players, requireAdmin, showToast]);

  // Handler: Quick Update (+1 Win, +1 Draw, +1 Loss)
  const handleQuickUpdate = useCallback((id: string, type: 'win' | 'draw' | 'loss', delta: number) => {
    if (!requireAdmin()) return;
    setPlayers((prev) =>
      prev.map((p) => {
        if (p.id === id) {
          const updatedWins = type === 'win' ? Math.max(0, p.wins + delta) : p.wins;
          const updatedDraws = type === 'draw' ? Math.max(0, p.draws + delta) : p.draws;
          const updatedLosses = type === 'loss' ? Math.max(0, p.losses + delta) : p.losses;
          const resultForm = type === 'win' ? 'W' : type === 'draw' ? 'D' : 'L';
          const updatedForm = [...(p.form || []), resultForm as 'W' | 'D' | 'L'].slice(-5);

          return {
            ...p,
            wins: updatedWins,
            draws: updatedDraws,
            losses: updatedLosses,
            form: updatedForm,
          };
        }
        return p;
      })
    );
    showToast(`ئاماری یاریزان بە سەرکەوتوویی نوێکرایەوە`);
  }, [requireAdmin, showToast]);

  const handleMovePlayer = useCallback((id: string, direction: 'up' | 'down') => {
    if (!requireAdmin()) return;
    if (rankingPeriodMode !== 'season') return;

    const orderedPlayers = rankedPlayers.filter((player) => player.totalMatches > 0);
    const currentIndex = orderedPlayers.findIndex((player) => player.id === id);
    const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= orderedPlayers.length) return;

    [orderedPlayers[currentIndex], orderedPlayers[targetIndex]] = [
      orderedPlayers[targetIndex],
      orderedPlayers[currentIndex],
    ];
    const ranksByPlayerId = new Map(
      orderedPlayers.map((player, index) => [player.id, index + 1]),
    );

    setPlayers((previousPlayers) =>
      previousPlayers.map((player) => {
        const customRank = ranksByPlayerId.get(player.id);
        return customRank === undefined ? player : { ...player, customRank };
      }),
    );
    showToast('ڕیزبەندیی دەستی پاشەکەوت کرا');
  }, [rankedPlayers, rankingPeriodMode, requireAdmin, showToast]);

  // Handler: Save All from Live Spreadsheet Editor
  const handleSaveLiveSpreadsheet = useCallback((updatedPlayers: Player[]) => {
    if (!requireAdmin()) return;
    setPlayers(ensurePlayerAvatars(updatedPlayers));
    showToast(`هەموو گۆڕانکارییەکانی خشتە بە سەرکەوتوویی پاشەکەوت کران!`);
  }, [requireAdmin, showToast]);

  // Handler: Save Player (Add or Edit)
  const handleSavePlayer = (playerData: Partial<Player>) => {
    if (!requireAdmin()) return;
    if (playerData.id) {
      // Edit
      setPlayers((prev) =>
        ensurePlayerAvatars(prev.map((p) => (p.id === playerData.id ? ({ ...p, ...playerData } as Player) : p)))
      );
      showToast(`زانیارییەکانی ${playerData.name} نوێکرانەوە`);
    } else {
      // Add
      const newPlayer: Player = {
        id: `p-${Date.now()}`,
        name: playerData.name || 'یاریزانی نوێ',
        avatar: playerData.avatar || `https://api.dicebear.com/7.x/adventurer/svg?seed=${encodeURIComponent(playerData.name || 'player')}&backgroundColor=b6e3f4,c0aede,d1d4f9,ffd5dc,ffdfbf`,
        wins: playerData.wins || 0,
        draws: playerData.draws || 0,
        losses: playerData.losses || 0,
        position: playerData.position || 'midfield',
        status: playerData.status || 'active',
        goals: playerData.goals || 0,
        assists: playerData.assists || 0,
        form: [],
      };
      setPlayers((prev) => [...prev, newPlayer]);
      showToast(`یاریزان ${newPlayer.name} بە سەرکەوتوویی زیادکرا`);
    }
  };

  // Handler: Open Delete Confirmation Modal
  const handleDeletePlayer = useCallback((id: string, name: string) => {
    if (!requireAdmin()) return;
    const targetPlayer = players.find((p) => p.id === id);
    setPlayerToDelete({
      id,
      name,
      avatar: targetPlayer?.avatar,
    });
  }, [players, requireAdmin]);

  // Handler: Actually Confirm & Execute Deletion
  const handleConfirmDelete = () => {
    if (!requireAdmin()) return;
    if (!playerToDelete) return;
    const { id, name } = playerToDelete;

    // Filter out from players array
    setPlayers((prev) => prev.filter((p) => p.id !== id));

    // Clear any opened modals viewing this player
    if (selectedPlayerForProfile?.id === id) {
      setSelectedPlayerForProfile(null);
    }
    if (playerToEdit?.id === id) {
      setPlayerToEdit(null);
      setIsEditModalOpen(false);
    }

    setPlayerToDelete(null);
    showToast(`یاریزان "${name}" بە سەرکەوتوویی لە سیستم سڕایەوە`, 'error');
  };

  // Handler: Record Match
  const handleRecordMatch = (matchData: Omit<MatchRecord, 'id'>): string | null => {
    if (!requireAdmin()) return null;
    const matchId = `match-${Date.now()}`;
    const newMatch: MatchRecord = {
      ...matchData,
      id: matchId,
    };

    setMatchHistory((prev) => [newMatch, ...prev]);

    // Apply match results to players
    const isTeamAWinner = matchData.scoreA > matchData.scoreB;
    const isTeamBWinner = matchData.scoreB > matchData.scoreA;
    const isDraw = matchData.scoreA === matchData.scoreB;

    setPlayers((prev) =>
      prev.map((p) => {
        if (matchData.teamAPlayerIds.includes(p.id)) {
          return {
            ...p,
            wins: isTeamAWinner ? p.wins + 1 : p.wins,
            draws: isDraw ? p.draws + 1 : p.draws,
            losses: isTeamBWinner ? p.losses + 1 : p.losses,
            form: [...(p.form || []), (isTeamAWinner ? 'W' : isDraw ? 'D' : 'L') as 'W' | 'D' | 'L'].slice(-5),
          };
        }
        if (matchData.teamBPlayerIds.includes(p.id)) {
          return {
            ...p,
            wins: isTeamBWinner ? p.wins + 1 : p.wins,
            draws: isDraw ? p.draws + 1 : p.draws,
            losses: isTeamAWinner ? p.losses + 1 : p.losses,
            form: [...(p.form || []), (isTeamBWinner ? 'W' : isDraw ? 'D' : 'L') as 'W' | 'D' | 'L'].slice(-5),
          };
        }
        return p;
      })
    );

    showToast(`یارییەکە تۆمارکرا و ڕیزبەندی نوێکرایەوە!`);
    return matchId;
  };

  const handleCrownMonthlyChampion = useCallback((monthKey: string, playerId: string) => {
    if (!requireAdmin()) return;
    const standing = getMonthlyPotmStandings(players, seasonMatches, monthKey, config)
      .find((entry) => entry.player.id === playerId);
    if (!standing) {
      showToast('نەتوانرا براوەی ئەم مانگە دیاری بکرێت؛ یارییەکانی ئەم مانگە بپشکنە.', 'error');
      return;
    }

    setPotmAwards((current) => [
      ...current.filter((award) => award.monthKey !== monthKey),
      {
        monthKey,
        playerId,
        awardedAt: new Date().toISOString(),
        source: 'admin',
      },
    ]);
    showToast(`خەڵاتی ${formatRankingMonth(monthKey)} بۆ ${standing.player.name} تاجی کرا.`);
    confetti({particleCount: 70, spread: 75, origin: {y: 0.65}});
  }, [config, players, requireAdmin, seasonMatches, showToast]);

  // Handler: Excel Export
  const handleExportExcel = async () => {
    try {
      const {exportPlayersToExcel} = await import('./utils/excelHelper');
      exportPlayersToExcel(rankedPlayers, config);
      showToast(`فایلی Excel بە سەرکەوتوویی دابەزێنرا`);
    } catch (e) {
      console.error(e);
      showToast(`کێشەیەک ڕوویدا لە دابەزاندنی فایل`, 'error');
    }
  };

  // Handler: Excel Import
  const handleImportExcel = async (file: File) => {
    if (!requireAdmin()) return;
    try {
      const {parseExcelFile} = await import('./utils/excelHelper');
      const imported = await parseExcelFile(file);
      if (imported.length > 0 && requireAdmin()) {
        setPlayers(ensurePlayerAvatars(imported));
        showToast(`${imported.length} یاریزان لە فایلی Excel هاوردە کران`);
      }
    } catch (e: any) {
      showToast(e.message || 'هەڵە لە خوێندنەوەی فایلی Excel', 'error');
    }
  };

  // Handler: Reset to initial players (Protected with confirmation modal)
  const handleResetToDefault = () => {
    if (!requireAdmin()) return;
    setIsResetModalOpen(true);
  };

  const handleConfirmResetToDefault = () => {
    if (!requireAdmin()) return;
    const fresh = clearAllStoredData();
    setPlayers(fresh.players);
    setConfig(fresh.config);
    setThemeConfig(fresh.themeConfig);
    setMatchHistory(fresh.matchHistory);
    setFinanceSessions(fresh.financeSessions);
    setPotmAwards(fresh.potmAwards);
    setSeasonCutoffDate(fresh.seasonCutoffDate);
    setAvailabilityRounds(fresh.availabilityRounds);
    setAvailabilitySignups(fresh.availabilitySignups);
    setAvailabilityDeviceLocks(fresh.availabilityDeviceLocks);
    setIsResetModalOpen(false);
    showToast('داتاکان و وێنەی هەموو یاریزانەکان بە سەرکەوتوویی گەڕێنرانەوە بۆ دۆخی بنەڕەتی خولەکە');
  };

  const handleOpenSeasonStatsReset = () => {
    if (!requireAdmin()) return;
    setIsSeasonStatsResetModalOpen(true);
  };

  const handleConfirmSeasonStatsReset = (cutoffDate: string) => {
    if (!requireAdmin()) return;
    if (!isValidISODate(cutoffDate)) {
      showToast('بەرواری کۆتایی وەرز دروست نییە.', 'error');
      return;
    }

    setPlayers(resetPlayersToSeasonStats(players, matchHistory, cutoffDate));
    setSeasonCutoffDate(cutoffDate);
    setPotmAwards([]);
    setRankingPeriodMode('season');
    setSelectedRankingMonth(getTodayISODate().slice(0, 7));
    setIsSeasonStatsResetModalOpen(false);
    showToast(`ئامارەکانی وەرز نوێکرانەوە؛ یارییەکانی پێش ${cutoffDate} لە وەرزی نوێدا ناژمێردرێن.`);
  };

  const positions: { key: PlayerPosition; label: string }[] = [
    { key: 'all', label: 'هەموو یاریزانان' },
    { key: 'forward', label: 'هێرشبەر' },
    { key: 'midfield', label: 'ناوەڕاست' },
    { key: 'defender', label: 'بەرگریکار' },
    { key: 'goalkeeper', label: 'گۆڵپارێز' },
  ];

  const openAddPlayer = useCallback(() => {
    if (!requireAdmin()) return;
    setPlayerToEdit(null);
    setIsEditModalOpen(true);
  }, [requireAdmin]);
  const openQuickRating = useCallback(() => {
    if (requireAdmin()) setIsQuickRatingOpen(true);
  }, [requireAdmin]);
  const openMatchRecorder = useCallback(() => setIsMatchRecorderOpen(true), []);
  const openLiveEditor = useCallback(() => {
    if (requireAdmin()) setIsLiveEditorOpen(true);
  }, [requireAdmin]);
  const openImageExport = useCallback(() => setIsImageExportOpen(true), []);
  const openConfigModal = useCallback(() => {
    if (requireAdmin()) setIsConfigModalOpen(true);
  }, [requireAdmin]);
  const openLookerStudio = useCallback(() => {
    if (requireAdmin()) setIsLookerStudioOpen(true);
  }, [requireAdmin]);
  const openThemeCustomizer = useCallback(() => {
    if (requireAdmin()) setIsThemeCustomizerOpen(true);
  }, [requireAdmin]);
  const openStoryModal = useCallback(() => {
    if (requireAdmin()) setIsStoryModalOpen(true);
  }, [requireAdmin]);
  const openBackupImport = useCallback(() => {
    if (requireAdmin()) backupFileInputRef.current?.click();
  }, [requireAdmin]);
  const updateLogo = useCallback((newLogo: string) => {
    if (!requireAdmin()) return;
    setThemeConfig((prev) => ({ ...prev, logoUrl: newLogo }));
    showToast('وێنەی لۆگۆ و ستۆری بە سەرکەوتوویی نوێکرایەوە! ⚽');
  }, [requireAdmin, showToast]);
  const addStory = useCallback((newImg: string) => {
    if (!requireAdmin()) return;
    setThemeConfig((prev) => {
      const currentStories = prev.stories && prev.stories.length > 0
        ? [...prev.stories]
        : [prev.logoUrl || '/logo.jpg'];
      return {
        ...prev,
        stories: [...currentStories, newImg],
        logoUrl: prev.logoUrl || newImg,
      };
    });
    showToast('وێنەیەکی نوێ بۆ ستۆری خول زیادکرا! 📸');
  }, [requireAdmin, showToast]);
  const removeStory = useCallback((indexToRemove: number) => {
    if (!requireAdmin()) return;
    setThemeConfig((prev) => {
      const currentStories = prev.stories && prev.stories.length > 0
        ? [...prev.stories]
        : [prev.logoUrl || '/logo.jpg'];
      const updated = currentStories.filter((_, idx) => idx !== indexToRemove);
      return {
        ...prev,
        stories: updated.length > 0 ? updated : ['/logo.jpg'],
        logoUrl: updated[0] || '/logo.jpg',
      };
    });
    showToast('وێنەکە لە ستۆری سڕایەوە');
  }, [requireAdmin, showToast]);
  const updateStorySize = useCallback((w: number, h: number, preset?: 'small' | 'medium' | 'large' | 'xl' | 'custom') => {
    if (!requireAdmin()) return;
    setThemeConfig((prev) => ({
      ...prev,
      storyWidgetWidth: w,
      storyWidgetHeight: h,
      storyWidgetSize: preset || 'custom',
    }));
  }, [requireAdmin]);

  return (
    <div className="w-full min-w-0 max-w-[100vw] min-h-screen overflow-x-clip bg-slate-50 text-slate-900 pitch-pattern flex flex-col selection:bg-emerald-500/20 selection:text-emerald-900">
      
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 animate-bounce">
          <div className={`max-w-[calc(100vw-2rem)] px-4 py-2.5 rounded-2xl shadow-xl border flex items-center gap-2 text-xs font-bold backdrop-blur-md ${
            toastMessage.type === 'success'
              ? 'bg-emerald-900 text-white border-emerald-600 shadow-emerald-900/30'
              : 'bg-rose-900 text-white border-rose-600 shadow-rose-900/30'
          }`}>
            {toastMessage.type === 'success' ? (
              <CheckCircle className="w-4 h-4 text-emerald-400" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400" />
            )}
            <span className="min-w-0 break-words">{toastMessage.text}</span>
          </div>
        </div>
      )}

      {/* Hidden JSON Backup File Input */}
      <input
        ref={backupFileInputRef}
        type="file"
        accept=".json"
        onChange={handleImportBackupJSON}
        className="hidden"
      />

      {isGuestAvailabilityView ? (
        <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 shadow-sm backdrop-blur-md">
          <div className="mx-auto flex w-full max-w-3xl items-center gap-3 px-3 py-3 sm:px-6">
            <button
              type="button"
              onClick={() => {
                setActiveTab('standings');
                const url = new URL(window.location.href);
                url.searchParams.delete('availability');
                window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
              }}
              className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-black text-slate-700 hover:bg-slate-100"
            >
              <ArrowRight className="h-4 w-4" />
              گەڕانەوە
            </button>
            <h1 className="min-w-0 flex-1 text-right text-base font-black text-slate-900">بەشداری یاری</h1>
          </div>
        </header>
      ) : (
        <Navbar
          isAdmin={isAdmin}
          onAdminAction={handleAdminAction}
          authBusy={authBusy || !authReady}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          viewMode={viewMode}
          setViewMode={setViewMode}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          config={config}
          setConfig={updateConfig}
          themeConfig={themeConfig}
          onOpenAddPlayer={openAddPlayer}
          onOpenQuickRating={openQuickRating}
          onManualSaveAll={handleManualSaveAll}
          onOpenMatchRecorder={openMatchRecorder}
          onOpenConfigModal={openConfigModal}
          onOpenLiveEditor={openLiveEditor}
          onOpenImageExport={openImageExport}
          onOpenLookerStudio={openLookerStudio}
          onOpenThemeCustomizer={openThemeCustomizer}
          onExportExcel={handleExportExcel}
          onImportExcel={handleImportExcel}
          onResetToDefault={handleResetToDefault}
          onResetSeasonStats={handleOpenSeasonStatsReset}
          totalPlayersCount={players.length}
          isLiveEditorOpen={isLiveEditorOpen}
          onOpenStoryModal={isAdmin ? openStoryModal : undefined}
        />
      )}

      {(getSupabaseSetupError() || cloudError || cloudMissing || (activeTab !== 'availability' && cloudLoading) || authMessage || (activeTab !== 'availability' && cloudStatus === 'saving') || !isOnline || (!realtimeConnected && !cloudLoading && !cloudError && Boolean(supabase))) && (
        <div className="mx-auto mt-3 w-full max-w-7xl px-4 sm:px-6 lg:px-8" aria-live="polite">
          <div className={`rounded-xl border px-4 py-3 text-sm ${
            !isOnline || cloudError || getSupabaseSetupError()
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-sky-200 bg-sky-50 text-sky-900'
          }`}>
            {!isOnline && <p>You are offline. Showing saved data; live updates and cloud saves are paused.</p>}
            {isOnline && !realtimeConnected && !cloudLoading && !cloudError && Boolean(supabase) && (
              <p>Reconnecting to live updates…</p>
            )}
            {getSupabaseSetupError() && <p>{getSupabaseSetupError()}</p>}
            {activeTab !== 'availability' && cloudLoading && <p>Loading the latest shared data…</p>}
            {cloudMissing && (
              <p>
                Shared data has not been initialized yet.
                {isAdmin ? ' The current local data will be published when admin access is ready.' : ' The admin must sign in once to publish the app data.'}
              </p>
            )}
            {activeTab !== 'availability' && cloudStatus === 'saving' && <p>Saving shared changes…</p>}
            {cloudError && <p>{cloudError}</p>}
            {cloudMissing && cloudError && isAdmin && (
              <button
                type="button"
                onClick={() => {
                  hasStartedCloudInitialization.current = false;
                  setCloudError('');
                  setCloudInitializationAttempt((attempt) => attempt + 1);
                }}
                className="mt-2 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-bold text-rose-800 hover:bg-rose-100"
              >
                Retry shared data initialization
              </button>
            )}
            {authMessage && <p>{authMessage}</p>}
          </div>
        </div>
      )}

      {/* Main Container */}
      <main
        className={`touch-pan-x-y flex-1 min-w-0 w-full mx-auto px-3 sm:px-6 ${
          isGuestAvailabilityView
            ? 'max-w-3xl py-2 sm:py-3'
            : 'max-w-7xl lg:px-8 py-4 sm:py-6'
        }`}
      >
        {!isGuestAvailabilityView && (
          <HomeVisualHub
            isAdmin={isAdmin}
            players={rankedPlayers}
            mvpPlayer={mvpPlayers[0]}
            themeConfig={themeConfig}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            onOpenQuickRating={openQuickRating}
            onOpenMatchRecorder={openMatchRecorder}
            onOpenLiveEditor={openLiveEditor}
            onOpenImageExport={openImageExport}
            onOpenConfigModal={openConfigModal}
            onOpenThemeCustomizer={openThemeCustomizer}
            onManualSaveAll={handleManualSaveAll}
            onExportBackupJSON={handleExportBackupJSON}
            onImportBackupJSON={openBackupImport}
            onOpenStoryModal={isAdmin ? openStoryModal : undefined}
            onUpdateLogo={updateLogo}
            onAddStory={addStory}
            onRemoveStory={removeStory}
            onUpdateStorySize={updateStorySize}
          />
        )}

        {activeTab === 'finance' ? (
            <Suspense fallback={<p className="p-4 text-sm text-slate-500" role="status">Loading finance dashboard…</p>}>
              <FinanceDashboard
                isAdmin={isAdmin}
                players={players}
                sessions={financeSessions}
                onSaveSessions={updateFinanceSessions}
                leagueTitle={themeConfig.leagueTitle}
              />
            </Suspense>
        ) : activeTab === 'lineup' ? (
            <Suspense fallback={<p className="p-4 text-sm text-slate-500" role="status">Loading lineup builder…</p>}>
              <LineupBuilder
                key={cloudRevision}
                isAdmin={isAdmin}
                players={rankedPlayers}
                rawPlayers={players}
                leagueTitle={themeConfig.leagueTitle}
                onRecordMatch={handleRecordMatch}
                matchHistory={matchHistory}
                onDeleteMatchHistory={(matchId) => {
                  if (!requireAdmin()) return;
                  const matchToRevert = matchHistory.find((m) => m.id === matchId);
                  if (matchToRevert) {
                    const isTeamAWinner = matchToRevert.scoreA > matchToRevert.scoreB;
                    const isTeamBWinner = matchToRevert.scoreB > matchToRevert.scoreA;
                    const isDraw = matchToRevert.scoreA === matchToRevert.scoreB;

                    setPlayers((prev) =>
                      prev.map((p) => {
                        if (matchToRevert.teamAPlayerIds.includes(p.id)) {
                          return {
                            ...p,
                            wins: isTeamAWinner ? Math.max(0, p.wins - 1) : p.wins,
                            draws: isDraw ? Math.max(0, p.draws - 1) : p.draws,
                            losses: isTeamBWinner ? Math.max(0, p.losses - 1) : p.losses,
                            form: p.form && p.form.length > 0 ? p.form.slice(0, -1) : [],
                          };
                        }
                        if (matchToRevert.teamBPlayerIds.includes(p.id)) {
                          return {
                            ...p,
                            wins: isTeamBWinner ? Math.max(0, p.wins - 1) : p.wins,
                            draws: isDraw ? Math.max(0, p.draws - 1) : p.draws,
                            losses: isTeamAWinner ? Math.max(0, p.losses - 1) : p.losses,
                            form: p.form && p.form.length > 0 ? p.form.slice(0, -1) : [],
                          };
                        }
                        return p;
                      })
                    );
                    setMatchHistory((prev) => prev.filter((m) => m.id !== matchId));
                    showToast('ئەنجامی یارییەکە گەڕێندرایەوە و نمرەکان چاککرانەوە! ↩️');
                  }
                }}
              />
            </Suspense>
        ) : activeTab === 'availability' ? (
          <Suspense fallback={
            <section dir="rtl" className="my-5 rounded-3xl border border-emerald-200 bg-white p-5 shadow-sm" aria-busy="true">
              <h2 className="text-base font-black text-slate-900">وەڵامی بەشداری خۆت</h2>
              <p className="mt-2 text-xs text-slate-500">فۆڕمی بەشداری ئامادە دەکرێت...</p>
            </section>
          }>
            <WeeklyMatchAvailability
              isAdmin={isAdmin}
              autoFocusGuest={isGuestAvailabilityView}
              players={seasonRankedPlayers}
              rawPlayers={players}
              matchHistory={seasonMatches}
              rounds={availabilityRounds}
              availabilitySignups={availabilitySignups}
              sharedRoundId={sharedAvailabilityRoundId}
              onRoundsChange={handleAvailabilityRoundsChange}
              onFallbackSignup={handleFallbackAvailabilitySignup}
              onApplySquad={handleApplyAvailabilitySquad}
            />
          </Suspense>
        ) : (
          <>
            <section
              aria-label="فلتەری وەرز یان مانگانە"
              className="mb-5 rounded-2xl border border-slate-200 bg-white p-3 sm:p-4 shadow-sm"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <h2 className="text-sm font-black text-slate-900">فلتەری وەرز یان مانگانە</h2>
                  <p className="mt-0.5 truncate text-xs text-slate-500">
                    ئامارەکان بەپێی بەرواری یاری هەژمار دەکرێن • {activePeriodLabel}
                  </p>
                </div>
                <div className="grid min-w-0 grid-cols-2 gap-2 sm:flex sm:shrink-0">
                  <button
                    type="button"
                    aria-pressed={rankingPeriodMode === 'season'}
                    onClick={() => setRankingPeriodMode('season')}
                    className={`rounded-xl border px-3 py-2 text-xs font-black transition ${
                      rankingPeriodMode === 'season'
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    کۆی وەرز
                  </button>
                  <button
                    type="button"
                    aria-pressed={rankingPeriodMode === 'currentMonth'}
                    onClick={() => setRankingPeriodMode('currentMonth')}
                    className={`rounded-xl border px-3 py-2 text-xs font-black transition ${
                      rankingPeriodMode === 'currentMonth'
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    ئەم مانگە
                  </button>
                  <label className="col-span-2 flex min-w-0 items-center gap-2 sm:col-span-1">
                    <span className="sr-only">هەڵبژاردنی مانگی دیاریکراو</span>
                    <select
                      aria-label="هەڵبژاردنی مانگی دیاریکراو"
                      value={selectedRankingMonth}
                      onChange={(event) => {
                        setSelectedRankingMonth(event.target.value);
                        setRankingPeriodMode('specificMonth');
                      }}
                      className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 outline-none focus:border-emerald-500 sm:w-auto sm:max-w-[250px]"
                    >
                      {availableRankingMonths.map((monthKey) => (
                        <option key={monthKey} value={monthKey}>
                          {formatRankingMonth(monthKey)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
              {rankingPeriodMode !== 'season' && activePeriodPlayers.length === 0 && (
                <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">
                  بێ یاری لەم ماوەیەدا — یارییەکی تۆمارکراو بۆ ئەم مانگە نییە.
                </p>
              )}
            </section>

            <MonthlyAwardsSection
              players={players}
              matches={seasonMatches}
              config={config}
              awards={effectivePotmAwards}
              monthOptions={availableRankingMonths}
              selectedMonthKey={activeMonthKey}
              currentMonthKey={currentMonthKey}
              isAdmin={isAdmin}
              onMonthChange={(monthKey) => {
                setSelectedRankingMonth(monthKey);
                setRankingPeriodMode('specificMonth');
              }}
              onCrownMonthlyChampion={handleCrownMonthlyChampion}
            />

            {/* Top 1 & Top 2 Spotlight Cards */}
        {themeConfig.showSpotlight && top2Players.length >= 2 && (
          <TopSpotlightCards
            topPlayers={top2Players}
           onSelectPlayer={handleSelectPlayer}
          />
        )}

        {/* Relegation / Danger Zone Alert */}
        {themeConfig.showDangerZone && dangerZonePlayers.length > 0 && (
          <DangerZoneAlert
            dangerPlayers={dangerZonePlayers}
            onSelectPlayer={handleSelectPlayer}
          />
        )}

        {/* Live Google Sheets Styled Grid Editor (Collapsible) */}
        {isAdmin && isLiveEditorOpen && (
          <Suspense fallback={null}>
            <LiveSpreadsheetEditor
              players={players}
              config={config}
              onSaveAll={handleSaveLiveSpreadsheet}
              onClose={() => setIsLiveEditorOpen(false)}
            />
          </Suspense>
        )}

        {/* Dedicated Quick Bonus Toolbar */}
        {isAdmin && <QuickBonusToolbar config={config} setConfig={updateConfig} />}

        {/* Interactive Formula Explainer */}
        {isAdmin && themeConfig.showFormulaExplainer && (
          <fieldset className="contents" aria-label="Formula admin controls">
            <FormulaExplainer config={config} setConfig={updateConfig} />
          </fieldset>
        )}

        {/* Filter & Action Toolbar */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
          
          {/* Position Filters & Injured Count */}
          <div className="flex min-w-0 items-center gap-2 pb-1 md:pb-0 flex-wrap">
            <div className="flex min-w-0 items-center gap-1 flex-wrap">
              <span className="text-xs text-slate-500 font-bold ml-1 shrink-0 flex items-center gap-1">
                <Filter className="w-3.5 h-3.5 text-slate-500" />
                <span>پێگە:</span>
              </span>
              {positions.map((pos) => (
                <button
                  key={pos.key}
                  onClick={() => setSelectedPosition(pos.key)}
                  className={`px-2.5 py-1 rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                    selectedPosition === pos.key
                      ? 'bg-emerald-600 text-white shadow-xs font-black'
                      : 'bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900 border border-slate-200'
                  }`}
                >
                  {pos.label}
                </button>
              ))}
            </div>

            {injuredPlayers.length > 0 && (
              <>
                <div className="h-4 w-px bg-slate-300 mx-1 hidden sm:block" />
                <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
                  <span>🩹</span>
                  <span>{injuredPlayers.length} یاریزان پێکراوە (دەرهێنراو لە ڕیزبەندی)</span>
                </div>
              </>
            )}
          </div>

          {/* Quick Actions */}
          <div className="w-full md:w-auto flex items-center justify-start md:justify-end gap-2 md:self-auto flex-wrap">
            <button
              onClick={() => setIsImageExportOpen(true)}
              className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold flex items-center gap-1.5 transition shadow-2xs cursor-pointer"
            >
              <ImageIcon className="w-3.5 h-3.5 text-amber-700" />
              <span>داگرتنی وێنەی خشتە</span>
            </button>

            <button
              type="button"
              onClick={() => setIsDuoComparisonOpen(true)}
              className="px-3 py-1.5 rounded-xl bg-violet-50 hover:bg-violet-100 text-violet-900 border border-violet-200 text-xs font-bold flex items-center gap-1.5 transition shadow-2xs cursor-pointer"
            >
              <Users className="w-3.5 h-3.5 text-violet-700" />
              <span>بەراوردکردنی دوو یاریزان</span>
            </button>

            {isAdmin && (
              <button
                onClick={openLookerStudio}
                className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 text-xs font-bold flex items-center gap-1.5 transition shadow-2xs cursor-pointer"
              >
                <BarChart3 className="w-3.5 h-3.5 text-blue-700" />
                <span>Looker Studio</span>
              </button>
            )}

            <button
              onClick={() => setIsShareModalOpen(true)}
              className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold flex items-center gap-1.5 transition shadow-2xs cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5 text-emerald-600" />
              <span>هاوبەشکردن</span>
            </button>

            {isAdmin && (
              <button
                onClick={openAddPlayer}
                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 transition shadow-xs cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>یاریزانی نوێ</span>
              </button>
            )}
          </div>

        </div>

        {/* Main Content: Table or Cards View */}
        {viewMode === 'table' ? (
          <RankingTable
            players={filteredPlayers}
            totalPlayerCount={activePeriodPlayers.length}
            config={config}
            isAdmin={isAdmin}
            allowManualOrdering={rankingPeriodMode === 'season'}
            onSelectPlayer={handleSelectPlayer}
            onEditPlayer={handleEditPlayer}
            onDeletePlayer={handleDeletePlayer}
            onQuickUpdate={handleQuickUpdate}
            onMovePlayer={handleMovePlayer}
          />
        ) : (
          <PlayerCardGrid
            players={filteredPlayers}
            config={config}
            isAdmin={isAdmin}
            onSelectPlayer={handleSelectPlayer}
            onEditPlayer={handleEditPlayer}
            onDeletePlayer={handleDeletePlayer}
            onQuickUpdate={handleQuickUpdate}
          />
        )}

        {/* Injured Players Section (Completely removed from standings ranking) */}
        {injuredPlayers.length > 0 && (
          <InjuredPlayersCard
            injuredPlayers={injuredPlayers}
            config={config}
            isAdmin={isAdmin}
            onRestorePlayer={handleRestorePlayerFromInjury}
            onSelectPlayer={handleSelectPlayer}
            onEditPlayer={handleEditPlayer}
            onDeletePlayer={handleDeletePlayer}
          />
        )}
          </>
        )}

      </main>

      {/* Footer */}
      <footer className="bg-white border-t border-slate-200 py-6 text-center text-xs text-slate-500 no-print mt-auto">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center justify-center gap-2.5 flex-wrap text-center">
            <img 
              src="/logo.jpg" 
              alt="Rizbandy" 
              className="w-7 h-7 rounded-lg object-cover border border-emerald-500/40 shadow-xs"
              onError={(e) => {
                (e.currentTarget as HTMLElement).style.display = 'none';
              }}
            />
            <span className="font-black text-slate-800">{themeConfig.leagueTitle}</span>
            <span>•</span>
            <span className="text-slate-600 font-medium">سیستەمی دادپەروەرانەی WPI + Google Sheets & Looker Sync</span>
          </div>

          <div className="flex items-center justify-center gap-4 flex-wrap text-slate-600 font-medium">
            <span>کۆی یاریزانان: {players.length}</span>
            <span>•</span>
            {isAdmin && (
              <button
                onClick={handleResetToDefault}
                className="hover:text-rose-600 transition underline underline-offset-2"
              >
                گەڕاندنەوە بۆ بنەڕەت
              </button>
            )}
          </div>
        </div>
      </footer>

      {/* Modals */}
      <Suspense fallback={null}>
        {selectedPlayerForProfile && (
          <PlayerProfileModal
            player={selectedPlayerForProfile}
            allPlayers={rankedPlayers}
            matchHistory={matchHistory}
            potmAwards={effectivePotmAwards}
            config={config}
            periodLabel={activePeriodLabel}
            isAdmin={isAdmin}
            onClose={() => setSelectedPlayerForProfile(null)}
            onEditPlayer={(p) => {
              if (!requireAdmin()) return;
              setSelectedPlayerForProfile(null);
              setPlayerToEdit(p);
              setIsEditModalOpen(true);
            }}
            onDeletePlayer={handleDeletePlayer}
          />
        )}

        {isAdmin && isEditModalOpen && (
          <PlayerEditModal
            playerToEdit={playerToEdit}
            isOpen={isEditModalOpen}
            onClose={() => {
              setIsEditModalOpen(false);
              setPlayerToEdit(null);
            }}
            onSave={handleSavePlayer}
            onDelete={handleDeletePlayer}
          />
        )}

        {isMatchRecorderOpen && (
          <MatchRecorderModal
            isOpen={isMatchRecorderOpen}
            onClose={() => setIsMatchRecorderOpen(false)}
            players={rankedPlayers}
            onRecordMatch={handleRecordMatch}
            matchHistory={matchHistory}
            isAdmin={isAdmin}
          />
        )}

        {isAdmin && isConfigModalOpen && (
          <FormulaConfigModal
            isOpen={isConfigModalOpen}
            onClose={() => setIsConfigModalOpen(false)}
            config={config}
            setConfig={updateConfig}
            onResetToDefault={handleResetToDefault}
          />
        )}

        {isShareModalOpen && (
          <ShareSummaryModal
            isOpen={isShareModalOpen}
            onClose={() => setIsShareModalOpen(false)}
            players={rankedPlayers}
            config={config}
          />
        )}

        {isAdmin && isLookerStudioOpen && (
          <LookerStudioSyncModal
            isOpen={isLookerStudioOpen}
            onClose={() => setIsLookerStudioOpen(false)}
            players={rankedPlayers}
            config={config}
          />
        )}

        {isImageExportOpen && (
          <ExportLeaderboardImageModal
            isOpen={isImageExportOpen}
            onClose={() => setIsImageExportOpen(false)}
            players={rankedPlayers}
            config={config}
            themeConfig={themeConfig}
            periodLabel={activePeriodLabel}
          />
        )}

        {isDuoComparisonOpen && (
          <PlayerDuoComparisonModal
            players={players}
            matches={matchHistory}
            onClose={() => setIsDuoComparisonOpen(false)}
          />
        )}

        {isAdmin && isThemeCustomizerOpen && (
          <ThemeCustomizerModal
            isOpen={isThemeCustomizerOpen}
            onClose={() => setIsThemeCustomizerOpen(false)}
            themeConfig={themeConfig}
            setThemeConfig={updateThemeConfig}
          />
        )}

        {isAdmin && isQuickRatingOpen && (
          <QuickRatingModal
            isOpen={isQuickRatingOpen}
            onClose={() => setIsQuickRatingOpen(false)}
            players={players}
            config={config}
            onSaveBatchRatings={handleSaveBatchRatings}
          />
        )}

        {isAdmin && isStoryModalOpen && (
          <StoryViewerModal
            isOpen={isStoryModalOpen}
            onClose={() => setIsStoryModalOpen(false)}
            themeConfig={themeConfig}
            setThemeConfig={updateThemeConfig}
            totalPlayersCount={players.length}
          />
        )}

        {isAdmin && playerToDelete && (
          <DeleteConfirmationModal
            isOpen
            playerName={playerToDelete.name}
            playerAvatar={playerToDelete.avatar}
            onConfirm={handleConfirmDelete}
            onCancel={() => setPlayerToDelete(null)}
          />
        )}

        {isAdmin && isResetModalOpen && (
          <ResetConfirmationModal
            isOpen
            onClose={() => setIsResetModalOpen(false)}
            onConfirmReset={handleConfirmResetToDefault}
          />
        )}

        {isAdmin && isSeasonStatsResetModalOpen && (
          <ResetSeasonStatsModal
            isOpen
            initialCutoffDate={getTodayISODate()}
            onClose={() => setIsSeasonStatsResetModalOpen(false)}
            onConfirmReset={handleConfirmSeasonStatsReset}
          />
        )}

        {isAdminLoginOpen && (
          <AdminLoginModal
            isOpen
            isBusy={authBusy}
            message={authMessage}
            onClose={() => setIsAdminLoginOpen(false)}
            onSubmit={handleAdminSignIn}
          />
        )}
      </Suspense>

    </div>
  );
}
