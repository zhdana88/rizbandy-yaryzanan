import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  CalendarClock,
  Ban,
  Check,
  CheckCircle2,
  Clipboard,
  Clock3,
  Search,
  RotateCcw,
  ShieldCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ComputedPlayerStats,
  MatchRecord,
  Player,
  WeeklyAvailabilityResponse,
  WeeklyAvailabilityBlockedPlayer,
  WeeklyAvailabilityRound,
  WeeklyAvailabilitySignup,
} from '../types';
import {PlayerAvatar} from './PlayerAvatar';
import {
  createWeeklyAvailabilitySchedule,
  createWeeklyAvailabilityScheduleForMatchDate,
  AVAILABILITY_ROLE_LABELS,
  getEffectiveAvailabilityStatus,
  makeDeviceToken,
} from '../utils/weeklyAvailability';
import {
  adminUpdateWeeklyAvailability,
  fetchWeeklyAvailabilitySignups,
  isWeeklyAvailabilityRejected,
  subscribeToWeeklyAvailabilitySignups,
  submitWeeklyAvailability,
} from '../utils/weeklyAvailabilityApi';
import {formatLiveKurdishFullDate} from '../utils/dateHelper';

interface WeeklyMatchAvailabilityProps {
  isAdmin: boolean;
  autoFocusGuest: boolean;
  players: ComputedPlayerStats[];
  rawPlayers: Player[];
  matchHistory: MatchRecord[];
  rounds: WeeklyAvailabilityRound[];
  availabilitySignups: WeeklyAvailabilitySignup[];
  sharedRoundId?: string;
  onRoundsChange: (rounds: WeeklyAvailabilityRound[]) => void;
  onFallbackSignup: (signup: WeeklyAvailabilitySignup, deviceKey?: string) => void;
  onApplySquad: (round: WeeklyAvailabilityRound) => void;
}

const RESPONSE_LABELS: Record<WeeklyAvailabilityResponse, string> = {
  coming: 'دێم',
  not_coming: 'نایەم',
};

const RESPONSE_STYLES: Record<WeeklyAvailabilityResponse, string> = {
  coming: 'border-emerald-400 bg-emerald-50 text-emerald-900',
  not_coming: 'border-rose-300 bg-rose-50 text-rose-900',
};
const EMPTY_BLOCKED_PLAYERS: WeeklyAvailabilityBlockedPlayer[] = [];

const REQUIRED_ROLES: Record<string, number> = {
  goalkeeper: 2,
  defender: 4,
  midfield: 4,
  forward: 2,
};

function formatCountdown(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  return [
    days > 0 ? `${days}ڕۆژ` : '',
    `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`,
  ].filter(Boolean).join(' ');
}

function formatLocalDateTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'بەروار دیاری نەکراوە';
  return `${formatLiveKurdishFullDate(date)} • ${new Intl.DateTimeFormat('ku', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date)}`;
}

function formatMatchTimeRange(value: string): string {
  const start = new Date(value);
  if (!Number.isFinite(start.getTime())) return 'بەروار دیاری نەکراوە';
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  const timeFormatter = new Intl.DateTimeFormat('ku', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return `${formatLiveKurdishFullDate(start)} • ${timeFormatter.format(start)}–${timeFormatter.format(end)}`;
}

async function copyText(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const input = document.createElement('textarea');
  input.value = value;
  input.setAttribute('readonly', '');
  input.style.position = 'fixed';
  input.style.opacity = '0';
  document.body.appendChild(input);
  input.select();
  const copied = document.execCommand('copy');
  input.remove();
  if (!copied) throw new Error('Clipboard access is unavailable.');
}

function availabilityDeviceLockKey(roundId: string): string {
  return `rizbandy-weekly-availability-player-lock-${roundId}`;
}

function getDevicePlayerLock(roundId: string): string | null {
  try {
    return localStorage.getItem(availabilityDeviceLockKey(roundId));
  } catch {
    return null;
  }
}

function saveDevicePlayerLock(roundId: string, playerId: string): boolean {
  try {
    localStorage.setItem(availabilityDeviceLockKey(roundId), playerId);
    return true;
  } catch {
    return false;
  }
}

export const WeeklyMatchAvailability: React.FC<WeeklyMatchAvailabilityProps> = ({
  isAdmin,
  autoFocusGuest,
  players,
  rawPlayers,
  matchHistory,
  rounds,
  availabilitySignups,
  sharedRoundId,
  onRoundsChange,
  onFallbackSignup,
  onApplySquad,
}) => {
  const sortedRounds = useMemo(
    () => [...rounds].sort((a, b) => b.matchDateTime.localeCompare(a.matchDateTime)),
    [rounds],
  );
  const [selectedRoundId, setSelectedRoundId] = useState(sharedRoundId || '');
  const latestOpenRound = sortedRounds.find((round) => getEffectiveAvailabilityStatus(round) === 'open');
  const requestedRound = sortedRounds.find((round) => round.id === selectedRoundId);
  const linkedRound = sharedRoundId
    ? sortedRounds.find((round) => round.id === sharedRoundId)
    : undefined;
  const upcomingRound = [...sortedRounds]
    .filter((round) => round.status !== 'archived' && Date.parse(round.matchDateTime) >= Date.now())
    .sort((a, b) => a.matchDateTime.localeCompare(b.matchDateTime))[0];
  const selectedRound = requestedRound ?? linkedRound ?? latestOpenRound ?? upcomingRound ?? sortedRounds[0];
  const [signups, setSignups] = useState<WeeklyAvailabilitySignup[]>([]);
  const [signupsLoading, setSignupsLoading] = useState(false);
  const [loadedRoundId, setLoadedRoundId] = useState('');
  const [cloudError, setCloudError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [selectedPlayerId, setSelectedPlayerId] = useState('');
  const [responseChoice, setResponseChoice] = useState<WeeklyAvailabilityResponse>('coming');
  const [adminResponseDrafts, setAdminResponseDrafts] = useState<Record<string, WeeklyAvailabilityResponse>>({});
  const [savingAdminResponseKey, setSavingAdminResponseKey] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCopying, setIsCopying] = useState(false);
  const [isPlayerPickerOpen, setIsPlayerPickerOpen] = useState(false);
  const [playerSearch, setPlayerSearch] = useState('');
  const [blockPlayerSearch, setBlockPlayerSearch] = useState('');
  const [selectedBlockPlayerId, setSelectedBlockPlayerId] = useState('');
  const [blockReason, setBlockReason] = useState('');
  const [isBlockPickerOpen, setIsBlockPickerOpen] = useState(false);
  const [announcementStatus, setAnnouncementStatus] = useState('');
  const [newVotingWindowMode, setNewVotingWindowMode] = useState<'duration' | 'clock'>('duration');
  const [newVotingDurationHours, setNewVotingDurationHours] = useState(6);
  const [newVotingCloseTime, setNewVotingCloseTime] = useState('23:00');
  const newRoundSchedule = createWeeklyAvailabilitySchedule(
    new Date(now),
    newVotingDurationHours,
    newVotingWindowMode === 'clock' ? newVotingCloseTime : undefined,
  );
  const [newTargetSize, setNewTargetSize] = useState(14);
  const [editedTargetSize, setEditedTargetSize] = useState(14);
  const [editedVotingWindowMode, setEditedVotingWindowMode] = useState<'duration' | 'clock'>('duration');
  const [editedVotingDurationHours, setEditedVotingDurationHours] = useState(6);
  const [editedVotingCloseTime, setEditedVotingCloseTime] = useState('23:00');
  const availabilitySectionRef = useRef<HTMLElement | null>(null);
  const votingFormRef = useRef<HTMLElement | null>(null);
  const finalListRef = useRef<HTMLDivElement | null>(null);
  const initializedSelection = useRef(new Set<string>());
  const localOnlySignupKeys = useRef(new Set<string>());
  const playerMap = useMemo(() => new Map(players.map((player) => [player.id, player])), [players]);
  const rawPlayerMap = useMemo(() => new Map(rawPlayers.map((player) => [player.id, player])), [rawPlayers]);
  const signupByPlayer = useMemo(() => new Map(signups.map((signup) => [signup.playerId, signup])), [signups]);
  const blockedPlayerRecords = selectedRound?.blockedPlayers ?? EMPTY_BLOCKED_PLAYERS;
  const blockedPlayerIds = useMemo(
    () => new Set(blockedPlayerRecords.map((blocked) => blocked.playerId)),
    [blockedPlayerRecords],
  );
  const blockedPlayerById = useMemo(
    () => new Map(blockedPlayerRecords.map((blocked) => [blocked.playerId, blocked])),
    [blockedPlayerRecords],
  );
  const selectedBlockPlayer = selectedBlockPlayerId
    ? rawPlayerMap.get(selectedBlockPlayerId)
    : undefined;
  const filteredBlockPlayers = rawPlayers.filter((player) => (
    player.name.toLocaleLowerCase().includes(blockPlayerSearch.trim().toLocaleLowerCase())
  ));
  const roundSettingsChanged = Boolean(selectedRound && (
    editedTargetSize !== selectedRound.targetSquadSize
    || editedVotingDurationHours !== (selectedRound.votingDurationHours ?? 6)
    || (editedVotingWindowMode === 'clock' ? editedVotingCloseTime : undefined)
      !== selectedRound.votingCloseTime
  ));

  function mergeSignups(
    current: WeeklyAvailabilitySignup[],
    incoming: WeeklyAvailabilitySignup[],
  ): WeeklyAvailabilitySignup[] {
    const merged = new Map(current.map((entry) => [entry.playerId, entry]));
    incoming.forEach((entry) => {
      if (entry.roundId !== selectedRound?.id) return;
      const currentEntry = merged.get(entry.playerId);
      if (!currentEntry || Date.parse(entry.updatedAt) >= Date.parse(currentEntry.updatedAt)) {
        merged.set(entry.playerId, entry);
      }
    });
    return [...merged.values()];
  }

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (sharedRoundId) setSelectedRoundId(sharedRoundId);
  }, [sharedRoundId]);

  useEffect(() => {
    setSelectedPlayerId(selectedRound ? getDevicePlayerLock(selectedRound.id) || '' : '');
    setResponseChoice('coming');
    setPlayerSearch('');
    setIsPlayerPickerOpen(false);
  }, [selectedRound?.id]);

  useEffect(() => {
    setEditedTargetSize(selectedRound?.targetSquadSize ?? 14);
    setEditedVotingDurationHours(selectedRound?.votingDurationHours ?? 6);
    setEditedVotingWindowMode(selectedRound?.votingCloseTime ? 'clock' : 'duration');
    setEditedVotingCloseTime(selectedRound?.votingCloseTime ?? '23:00');
  }, [
    selectedRound?.id,
    selectedRound?.targetSquadSize,
    selectedRound?.votingDurationHours,
    selectedRound?.votingCloseTime,
  ]);

  useEffect(() => {
    if (!selectedRound) return;
    const lockedPlayerId = getDevicePlayerLock(selectedRound.id);
    const existingSignup = lockedPlayerId ? signupByPlayer.get(lockedPlayerId) : undefined;
    if (existingSignup) setResponseChoice(existingSignup.response);
  }, [selectedRound?.id, signupByPlayer]);

  useEffect(() => {
    if (!selectedRound) {
      setSignups([]);
      setLoadedRoundId('');
      setCloudError('');
      return;
    }

    let active = true;
    let refreshInProgress = false;
    setSignups(availabilitySignups.filter((entry) => entry.roundId === selectedRound.id));
    setLoadedRoundId('');
    setSignupsLoading(true);
    setCloudError('');
    let unsubscribe = () => {};
    try {
      unsubscribe = subscribeToWeeklyAvailabilitySignups(
        selectedRound.id,
        (incoming) => {
          if (!active) return;
          setSignups((current) => {
            const existingIndex = current.findIndex((entry) => entry.playerId === incoming.playerId);
            if (existingIndex < 0) return [...current, incoming];
            if (Date.parse(current[existingIndex].updatedAt) > Date.parse(incoming.updatedAt)) return current;
            return current.map((entry, index) => index === existingIndex ? incoming : entry);
          });
        },
        (message) => {
          if (active) setCloudError(`پەیوەندی ڕاستەوخۆی تۆمارکردن پچڕا؛ نوێکردنەوەی خۆکار بەردەوامە. ${message}`);
        },
      );
    } catch (error) {
      setCloudError(error instanceof Error ? error.message : 'پەیوەندی هاوبەش بەردەست نییە.');
    }

    const refreshSignups = async (initialLoad = false): Promise<void> => {
      if (refreshInProgress) return;
      refreshInProgress = true;
      try {
        const snapshot = await fetchWeeklyAvailabilitySignups(selectedRound.id);
        if (!active) return;
        setSignups((current) => mergeSignups(current, snapshot.signups));
        setLoadedRoundId(selectedRound.id);
        snapshot.signups.forEach((signup) => {
          localOnlySignupKeys.current.delete(`${signup.roundId}\u0000${signup.playerId}`);
        });
        const hasLocalOnlyResponse = [...localOnlySignupKeys.current]
          .some((key) => key.startsWith(`${selectedRound.id}\u0000`));
        if (snapshot.warning) {
          setCloudError(snapshot.warning);
        } else if (!hasLocalOnlyResponse) {
          setCloudError('');
        }
      } catch (error: unknown) {
        if (!active) return;
        setSignups((current) => mergeSignups(
          current,
          availabilitySignups.filter((entry) => entry.roundId === selectedRound.id),
        ));
        setLoadedRoundId(selectedRound.id);
        setCloudError(error instanceof Error
          ? `نەتوانرا وەڵامە هاوبەشەکان بخوێندرێنەوە: ${error.message}`
          : 'نەتوانرا وەڵامە هاوبەشەکان بخوێندرێنەوە.');
      } finally {
        refreshInProgress = false;
        if (active && initialLoad) setSignupsLoading(false);
      }
    };

    void refreshSignups(true);
    const pollingTimer = window.setInterval(() => {
      void refreshSignups();
    }, 15_000);

    return () => {
      active = false;
      window.clearInterval(pollingTimer);
      unsubscribe();
    };
  }, [selectedRound?.id]);

  useEffect(() => {
    if (!selectedRound) return;
    const fallbackSignups = availabilitySignups.filter((entry) => entry.roundId === selectedRound.id);
    if (fallbackSignups.length > 0) {
      setSignups((current) => mergeSignups(current, fallbackSignups));
    }
  }, [availabilitySignups, selectedRound?.id]);

  useEffect(() => {
    if (!isAdmin || !selectedRound || loadedRoundId !== selectedRound.id) return;
    const comingIds = new Set(signups
      .filter((entry) => entry.response === 'coming' && !blockedPlayerIds.has(entry.playerId))
      .map((entry) => entry.playerId));
    const validSelection = selectedRound.selectedPlayerIds.filter((playerId) => comingIds.has(playerId));
    if (validSelection.length !== selectedRound.selectedPlayerIds.length) {
      updateRound(selectedRound.id, {selectedPlayerIds: validSelection});
    }
  }, [blockedPlayerIds, isAdmin, loadedRoundId, selectedRound?.id, selectedRound?.selectedPlayerIds, signups]);

  useEffect(() => {
    if (!isAdmin || !selectedRound || selectedRound.status !== 'open'
      || Date.parse(selectedRound.deadline) > now) return;
    updateRound(selectedRound.id, {status: 'closed'});
  }, [isAdmin, now, selectedRound?.id, selectedRound?.status, selectedRound?.deadline]);

  useEffect(() => {
    if (!selectedRound || initializedSelection.current.has(selectedRound.id)
      || loadedRoundId !== selectedRound.id) return;
    initializedSelection.current.add(selectedRound.id);
    if (selectedRound.selectedPlayerIds.length > 0) return;
    const eligible = signups
      .filter((entry) => entry.response === 'coming' && !blockedPlayerIds.has(entry.playerId))
      .map((entry) => playerMap.get(entry.playerId))
      .filter((player): player is ComputedPlayerStats => Boolean(player && player.status !== 'injured'))
      .sort((a, b) => b.fairScore - a.fairScore || a.rank - b.rank)
      .slice(0, selectedRound.targetSquadSize)
      .map((player) => player.id);
    if (eligible.length > 0 && isAdmin) {
      updateRound(selectedRound.id, {selectedPlayerIds: eligible});
    }
  }, [blockedPlayerIds, isAdmin, loadedRoundId, playerMap, selectedRound?.id, signups]);

  const activeStatus = selectedRound
    ? getEffectiveAvailabilityStatus(selectedRound, now)
    : 'closed';
  useEffect(() => {
    if (!autoFocusGuest || isAdmin || !selectedRound) return;
    const target = activeStatus === 'open'
      ? votingFormRef.current
      : availabilitySectionRef.current;
    if (!target) return;
    const frameId = window.requestAnimationFrame(() => {
      target.scrollIntoView({behavior: 'smooth', block: 'start'});
      target.focus({preventScroll: true});
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [activeStatus, autoFocusGuest, isAdmin, selectedRound?.id]);
  const countdownMs = selectedRound ? Date.parse(selectedRound.deadline) - now : 0;
  const comingSignups = signups.filter((entry) => (
    entry.response === 'coming' && !blockedPlayerIds.has(entry.playerId)
  ));
  const notComingCount = signups.filter((entry) => (
    entry.response === 'not_coming' && !blockedPlayerIds.has(entry.playerId)
  )).length;
  const selectedIds = (selectedRound?.selectedPlayerIds ?? [])
    .filter((playerId) => !blockedPlayerIds.has(playerId));
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedComing = comingSignups.filter((entry) => selectedSet.has(entry.playerId));
  const reserveComing = comingSignups.filter((entry) => !selectedSet.has(entry.playerId));
  const currentDevicePlayer = selectedRound ? getDevicePlayerLock(selectedRound.id) : null;
  const selfSignup = selectedPlayerId ? signupByPlayer.get(selectedPlayerId) : undefined;
  const selectedPlayer = selectedPlayerId ? rawPlayerMap.get(selectedPlayerId) : undefined;
  const isLockedToAnotherPlayer = Boolean(currentDevicePlayer && currentDevicePlayer !== selectedPlayerId);
  const isAlreadySignedUp = Boolean(selectedPlayerId && signupByPlayer.has(selectedPlayerId));
  const isSelectedPlayerBlocked = Boolean(selectedPlayerId && blockedPlayerIds.has(selectedPlayerId));
  const filteredPlayerOptions = rawPlayers.filter((player) => (
    player.name.toLocaleLowerCase().includes(playerSearch.trim().toLocaleLowerCase())
  ));

  function updateRound(roundId: string, changes: Partial<WeeklyAvailabilityRound>): void {
    if (!isAdmin) return;
    const updatedAt = new Date().toISOString();
    onRoundsChange(rounds.map((round) => round.id === roundId
      ? {
        ...round,
        ...changes,
        ...('selectedPlayerIds' in changes || 'targetSquadSize' in changes
          || 'blockedPlayers' in changes
          ? {squadAppliedAt: undefined}
          : {}),
        updatedAt,
      }
      : changes.status === 'open' && round.status === 'open'
        ? {...round, status: 'archived', updatedAt}
      : round));
  }

  function persistSelectedRound(): void {
    if (!isAdmin || !selectedRound) return;
    const updatedAt = new Date().toISOString();
    onRoundsChange(rounds.map((round) => round.id === selectedRound.id
      ? {...round, updatedAt}
      : round));
    setAnnouncementStatus('گۆڕانکارییەکان بۆ پاشەکەوتکردن نێردران.');
  }

  function saveRoundSettings(): void {
    if (!isAdmin || !selectedRound) return;
    if (!Number.isInteger(editedTargetSize) || editedTargetSize < 2 || editedTargetSize > 40) {
      setAnnouncementStatus('ژمارەی یاریزانانی پێکهاتە دەبێت لە نێوان ٢ و ٤٠ بێت.');
      return;
    }
    if (!Number.isFinite(editedVotingDurationHours)
      || editedVotingDurationHours < 0.5
      || editedVotingDurationHours > 72) {
      setAnnouncementStatus('ماوەی تۆمارکردن دەبێت لە نێوان ٠.٥ و ٧٢ کاتژمێر بێت.');
      return;
    }
    const votingCloseTime = editedVotingWindowMode === 'clock' ? editedVotingCloseTime : undefined;
    const scheduleChanged = editedVotingDurationHours !== (selectedRound.votingDurationHours ?? 6)
      || votingCloseTime !== selectedRound.votingCloseTime;
    const schedule = scheduleChanged
      ? createWeeklyAvailabilityScheduleForMatchDate(
        selectedRound.matchDateTime,
        editedVotingDurationHours,
        votingCloseTime,
      )
      : {matchDateTime: selectedRound.matchDateTime, deadline: selectedRound.deadline};
    if (!schedule) {
      setAnnouncementStatus('ماوەی تۆمارکردن دروست نییە.');
      return;
    }
    const status = selectedRound.status === 'open' && Date.parse(schedule.deadline) <= Date.now()
      ? 'closed'
      : selectedRound.status;
    updateRound(selectedRound.id, {
      matchDateTime: schedule.matchDateTime,
      deadline: schedule.deadline,
      votingDurationHours: editedVotingDurationHours,
      votingCloseTime,
      status,
      targetSquadSize: editedTargetSize,
      selectedPlayerIds: selectedRound.selectedPlayerIds.slice(0, editedTargetSize),
    });
    setAnnouncementStatus('گۆڕانکارییەکان پاشەکەوت کران.');
  }

  function blockSelectedPlayer(): void {
    if (!isAdmin || !selectedRound || !selectedBlockPlayerId) return;
    if (blockedPlayerIds.has(selectedBlockPlayerId)) {
      setAnnouncementStatus('ئەم یاریزانە پێشتر بلۆک کراوە.');
      return;
    }
    const reason = blockReason.trim();
    const blockedPlayer: WeeklyAvailabilityBlockedPlayer = {
      playerId: selectedBlockPlayerId,
      blockedAt: new Date().toISOString(),
      ...(reason ? {reason} : {}),
    };
    updateRound(selectedRound.id, {
      blockedPlayers: [...blockedPlayerRecords, blockedPlayer],
      selectedPlayerIds: selectedRound.selectedPlayerIds.filter(
        (playerId) => playerId !== selectedBlockPlayerId,
      ),
    });
    setSelectedBlockPlayerId('');
    setBlockPlayerSearch('');
    setBlockReason('');
    setIsBlockPickerOpen(false);
    setAnnouncementStatus('یاریزانەکە بلۆک کرا و لە لیستی هاتووان و پێکهاتە لابرا.');
  }

  function unblockPlayer(playerId: string): void {
    if (!isAdmin || !selectedRound || !blockedPlayerIds.has(playerId)) return;
    updateRound(selectedRound.id, {
      blockedPlayers: blockedPlayerRecords.filter((blocked) => blocked.playerId !== playerId),
    });
    setAnnouncementStatus('بلۆکی یاریزانەکە لابرا.');
  }

  function handleCreateRound(event: React.FormEvent): void {
    event.preventDefault();
    if (!isAdmin) return;
    const votingCloseTime = newVotingWindowMode === 'clock' ? newVotingCloseTime : undefined;
    const schedule = createWeeklyAvailabilitySchedule(new Date(), newVotingDurationHours, votingCloseTime);
    if (!schedule || !Number.isInteger(newTargetSize) || newTargetSize < 2 || newTargetSize > 40) {
      setAnnouncementStatus('ماوەی تۆمارکردن یان ژمارەی یاریزانانی پێکهاتە دروست نییە.');
      return;
    }
    const deadlinePassed = Date.parse(schedule.deadline) <= Date.now();
    const nowIso = new Date().toISOString();
    const round: WeeklyAvailabilityRound = {
      id: crypto.randomUUID(),
      matchDateTime: schedule.matchDateTime,
      deadline: schedule.deadline,
      votingDurationHours: newVotingDurationHours,
      votingCloseTime,
      targetSquadSize: newTargetSize,
      status: deadlinePassed ? 'closed' : 'open',
      selectedPlayerIds: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    onRoundsChange([
      ...rounds.map((previous) => ({
        ...previous,
        status: 'archived' as const,
        updatedAt: nowIso,
      })),
      round,
    ]);
    setSelectedRoundId(round.id);
    setAnnouncementStatus(deadlinePassed
      ? 'لیستی نوێ پاشەکەوت کرا؛ کاتی تۆمارکردن بەسەرچووە و داخراوە.'
      : 'لیستی نوێی سێشەممە پاشەکەوت کرا و تۆمارکردن کراوە.');
  }

  function toggleSelectedPlayer(playerId: string): void {
    if (!isAdmin || !selectedRound) return;
    const alreadySelected = selectedSet.has(playerId);
    if (alreadySelected) {
      updateRound(selectedRound.id, {
        selectedPlayerIds: selectedIds.filter((id) => id !== playerId),
      });
      return;
    }
    if (selectedIds.length >= selectedRound.targetSquadSize) {
      setAnnouncementStatus(`ژمارەی یاریزانانی پێکهاتە گەیشتووەتە ${selectedRound.targetSquadSize}.`);
      return;
    }
    updateRound(selectedRound.id, {selectedPlayerIds: [...selectedIds, playerId]});
  }

  function autoSelectSquad(): void {
    if (!isAdmin || !selectedRound) return;
    const candidates = comingSignups
      .map((entry) => playerMap.get(entry.playerId))
      .filter((player): player is ComputedPlayerStats => Boolean(player && player.status !== 'injured'));
    const selected: ComputedPlayerStats[] = [];
    const remaining = [...candidates];
    for (const [role, minimum] of Object.entries(REQUIRED_ROLES)) {
      const currentCount = selected.filter((player) => player.position === role).length;
      const needed = Math.max(0, minimum - currentCount);
      const rolePlayers = remaining
        .filter((player) => player.position === role)
        .sort((a, b) => b.fairScore - a.fairScore);
      rolePlayers.slice(0, needed).forEach((player) => {
        selected.push(player);
        remaining.splice(remaining.findIndex((item) => item.id === player.id), 1);
      });
    }
    remaining.sort((a, b) => b.fairScore - a.fairScore || a.rank - b.rank);
    selected.push(...remaining.slice(0, Math.max(0, selectedRound.targetSquadSize - selected.length)));
    updateRound(selectedRound.id, {
      selectedPlayerIds: selected.slice(0, selectedRound.targetSquadSize).map((player) => player.id),
    });
  }

  async function handleSubmitResponse(): Promise<void> {
    if (!selectedRound || !selectedPlayerId || activeStatus !== 'open' || isSubmitting) return;
    if (blockedPlayerIds.has(selectedPlayerId)) {
      setAnnouncementStatus('ئەم یاریزانە لەلایەن بەڕێوەبەرەوە بلۆک کراوە و ناتوانێت وەڵام بداتەوە.');
      return;
    }
    if (isLockedToAnotherPlayer) {
      setAnnouncementStatus('ئەم ئامێرە تەنها بۆ یەک یاریزان دەتوانێت بەکاربهێنرێت.');
      return;
    }
    setIsSubmitting(true);
    setAnnouncementStatus('');
    setCloudError('');
    const previousSignup = signupByPlayer.get(selectedPlayerId);
    const optimisticSignup: WeeklyAvailabilitySignup = {
      roundId: selectedRound.id,
      playerId: selectedPlayerId,
      response: responseChoice,
      updatedAt: new Date().toISOString(),
    };
    setSignups((current) => mergeSignups(current, [optimisticSignup]));
    setAnnouncementStatus('وەڵامەکەت دەگەیەنرێت...');
    try {
      const token = makeDeviceToken();
      const hasAppStateResponses = availabilitySignups.some((entry) => entry.roundId === selectedRound.id);
      const result = await submitWeeklyAvailability(
        selectedRound.id,
        selectedPlayerId,
        responseChoice,
        token,
        hasAppStateResponses,
      );
      setSignups((current) => mergeSignups(current, [result.signup]));
      if (result.source === 'app_state') {
        onFallbackSignup(result.signup, result.deviceKey);
      }
      saveDevicePlayerLock(selectedRound.id, selectedPlayerId);
      setAnnouncementStatus(result.source === 'app_state'
        ? 'وەڵامەکەت تۆمار کرا و لە داتای هاوبەشی ئەپ پاشەکەوت کرا.'
        : 'وەڵامەکەت بە سەرکەوتوویی تۆمار کرا.');
    } catch (error) {
      const isServerRejection = isWeeklyAvailabilityRejected(error);
      if (!isServerRejection) {
        setAnnouncementStatus('');
        onFallbackSignup(optimisticSignup);
        saveDevicePlayerLock(selectedRound.id, selectedPlayerId);
        localOnlySignupKeys.current.add(`${selectedRound.id}\u0000${selectedPlayerId}`);
        console.error('[WeeklyAvailability] Remote signup submission failed.', error);
        const reason = error instanceof Error ? error.message : String(error);
        setCloudError(
          `وەڵامەکەت تەنها لەم ئامێرەدا پاشەکەوت کرا؛ بەڕێوەبەر هێشتا وەڵامەکەت وەرنەگرتووە. هۆکار: ${reason}`,
        );
      } else {
        setSignups((current) => {
          const withoutOptimistic = current.filter((entry) => (
            entry.roundId !== selectedRound.id || entry.playerId !== selectedPlayerId
          ));
          return previousSignup ? [...withoutOptimistic, previousSignup] : withoutOptimistic;
        });
        setAnnouncementStatus('');
        setCloudError(error instanceof Error ? error.message : 'تۆمارکردنی وەڵام ڕەتکرایەوە.');
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleAdminCorrection(playerId: string, response: WeeklyAvailabilityResponse): Promise<void> {
    if (!isAdmin || !selectedRound) return;
    const draftKey = `${selectedRound.id}\u0000${playerId}`;
    setSavingAdminResponseKey(draftKey);
    try {
      const result = await adminUpdateWeeklyAvailability(selectedRound.id, playerId, response);
      setSignups((current) => mergeSignups(current, [result.signup]));
      if (result.source === 'app_state') onFallbackSignup(result.signup, result.deviceKey);
      setAdminResponseDrafts((current) => {
        const next = {...current};
        delete next[draftKey];
        return next;
      });
      setAnnouncementStatus('وەڵامی یاریزان چاک کرا و پاشەکەوت کرا.');
    } catch (error) {
      setAnnouncementStatus(error instanceof Error ? error.message : 'چاککردنەوەی وەڵام سەرکەوتوو نەبوو.');
    } finally {
      setSavingAdminResponseKey('');
    }
  }

  async function copyInvitation(): Promise<void> {
    if (!selectedRound || isCopying) return;
    const link = new URL(window.location.href);
    link.searchParams.set('availability', selectedRound.id);
    const message = [
      '⚽ تۆمارکردنی بەشداری یاریی هەفتەی داهاتوو',
      `کاتی یاری: ${formatMatchTimeRange(selectedRound.matchDateTime)}`,
      `کۆتایی تۆمارکردن: ${formatLocalDateTime(selectedRound.deadline)}`,
      'تکایە لینکەکە بکەرەوە، ناوی خۆت هەڵبژێرە و «من دێم» یان «نایەم» دیاری بکە:',
      link.toString(),
    ].join('\n');
    setIsCopying(true);
    try {
      await copyText(message);
      setAnnouncementStatus('لینک و نامەی بانگهێشت کۆپی کران.');
    } catch {
      setAnnouncementStatus('کۆپیکردن سەرکەوتوو نەبوو؛ لینکەکە لە شریتی ناونیشانەوە کۆپی بکە.');
    } finally {
      setIsCopying(false);
    }
  }

  async function copySquadAnnouncement(): Promise<void> {
    if (!isAdmin || !selectedRound) return;
    const names = (ids: string[]) => ids
      .map((id) => playerMap.get(id)?.name)
      .filter((name): name is string => Boolean(name));
    const selectedNames = names(selectedIds);
    const reserveNames = names(reserveComing.map((entry) => entry.playerId));
    const message = [
      `📋 لیستی یاریزانانی یاری — ${formatMatchTimeRange(selectedRound.matchDateTime)}`,
      `یاریزانی هەڵبژێردراو (${selectedNames.length}/${selectedRound.targetSquadSize}):`,
      selectedNames.length ? selectedNames.map((name, index) => `${index + 1}. ${name}`).join('\n') : 'هێشتا یاریزان دیاری نەکراوە.',
      `یەدەگ / چاوەڕوان (${reserveNames.length}):`,
      reserveNames.length ? reserveNames.join('، ') : 'نییە',
    ].join('\n');
    try {
      await copyText(message);
      setAnnouncementStatus('پوختەی لیستی یاریزانان بۆ Messenger کۆپی کرا.');
    } catch {
      setAnnouncementStatus('کۆپیکردنی پوختە سەرکەوتوو نەبوو.');
    }
  }

  function getRecentParticipation(playerId: string): {lastFourWeeks: number; streak: number} {
    if (!selectedRound) return {lastFourWeeks: 0, streak: 0};
    const deadline = Date.parse(selectedRound.matchDateTime);
    const lowerBound = deadline - 28 * 24 * 60 * 60 * 1000;
    const datedMatches = matchHistory
      .map((match) => ({match, time: Date.parse(match.date)}))
      .filter(({time}) => Number.isFinite(time) && time < deadline)
      .sort((a, b) => b.time - a.time);
    const lastFourWeeks = datedMatches.filter(({match, time}) => (
      time >= lowerBound
      && [...match.teamAPlayerIds, ...match.teamBPlayerIds].includes(playerId)
    )).length;
    let streak = 0;
    for (const {match} of datedMatches) {
      if ([...match.teamAPlayerIds, ...match.teamBPlayerIds].includes(playerId)) streak += 1;
      else break;
    }
    return {lastFourWeeks, streak};
  }

  const positionCounts = useMemo(() => {
    const counts: Record<string, number> = {
      goalkeeper: 0,
      defender: 0,
      midfield: 0,
      forward: 0,
      unknown: 0,
    };
    selectedComing.forEach((entry) => {
      const position = playerMap.get(entry.playerId)?.position || 'unknown';
      counts[position in counts ? position : 'unknown'] += 1;
    });
    return counts;
  }, [playerMap, selectedComing]);
  const attendancePositionCounts = useMemo(() => {
    const counts: Record<string, number> = {
      goalkeeper: 0,
      defender: 0,
      midfield: 0,
      forward: 0,
      unknown: 0,
    };
    comingSignups.forEach((entry) => {
      const position = playerMap.get(entry.playerId)?.position || 'unknown';
      counts[position in counts ? position : 'unknown'] += 1;
    });
    return counts;
  }, [comingSignups, playerMap]);
  const roleWarnings = Object.entries(REQUIRED_ROLES)
    .filter(([role, minimum]) => positionCounts[role] < minimum);
  const lineupCanAcceptTarget = Boolean(
    selectedRound
    && selectedRound.targetSquadSize >= 12
    && selectedRound.targetSquadSize <= 20
    && selectedRound.targetSquadSize % 2 === 0,
  );
  const playerSortedAttendees = [...comingSignups].sort((a, b) => (
    Date.parse(a.updatedAt) - Date.parse(b.updatedAt)
    || (playerMap.get(a.playerId)?.name ?? '').localeCompare(playerMap.get(b.playerId)?.name ?? '')
  ));
  const attendeeRank = new Map(playerSortedAttendees.map((entry, index) => [entry.playerId, index + 1]));
  const hasSquadSelection = selectedIds.length > 0;
  const guestSquadAttendees = playerSortedAttendees.filter((entry) => selectedSet.has(entry.playerId));
  const guestWaitingAttendees = hasSquadSelection
    ? playerSortedAttendees.filter((entry) => !selectedSet.has(entry.playerId))
    : playerSortedAttendees;
  const guestRoleWarnings = !isAdmin && !hasSquadSelection
    ? Object.entries(REQUIRED_ROLES).filter(([role, minimum]) => (attendancePositionCounts[role] || 0) < minimum)
    : roleWarnings;
  const renderGuestAttendee = (entry: WeeklyAvailabilitySignup, badge: string, badgeClass: string) => {
    const player = playerMap.get(entry.playerId);
    if (!player) return null;
    return (
      <article key={player.id} className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-black text-slate-700">
          {attendeeRank.get(player.id)}
        </span>
        <PlayerAvatar name={player.name} src={player.avatar} size={40} className="h-10 w-10 shrink-0 rounded-full bg-slate-200 text-sm font-black text-slate-700" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-black text-slate-900">{player.name}</p>
          <p className="mt-1 text-[11px] font-bold text-slate-500">{AVAILABILITY_ROLE_LABELS[player.position || 'unknown']}</p>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-black ${badgeClass}`}>{badge}</span>
      </article>
    );
  };

  return (
    <section
      ref={availabilitySectionRef}
      dir="rtl"
      tabIndex={-1}
      className="my-5 space-y-4 outline-none"
      aria-label="Weekly match availability"
    >
      <header className="rounded-3xl border border-emerald-200 bg-gradient-to-l from-emerald-950 via-slate-900 to-slate-950 p-4 text-white shadow-lg sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-black text-emerald-300">{isAdmin ? 'RIZBANDY • WEEKLY MATCH' : 'پلان بۆ یاریی هەفتانە'}</p>
            <h2 className="mt-1 text-lg font-black sm:text-2xl">{isAdmin ? 'بەشداری یاری و ڕێکخستنی پێکهاتە' : 'بەشداری یاری'}</h2>
            <p className="mt-1 max-w-xl text-xs leading-5 text-slate-300">
              {isAdmin
                ? 'بەشداری خۆت تۆمار بکە؛ بەڕێوەبەر پێکهاتەی کۆتایی ڕێک دەخات.'
                : 'ناوی خۆت هەڵبژێرە، وەڵامی بەشداری دیاری بکە و تۆمار بکە.'}
            </p>
          </div>
          {selectedRound && (
            <div className="rounded-2xl border border-white/15 bg-white/5 px-3 py-2 text-left">
              <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-black ${
                activeStatus === 'open' ? 'bg-emerald-300 text-emerald-950' : 'bg-slate-700 text-slate-100'
              }`}>
                {activeStatus === 'open' ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
                {activeStatus === 'open' ? 'تۆمارکردن کراوە' : 'تۆمارکردن داخراوە'}
              </span>
              <p className="mt-2 text-xs font-bold">{formatMatchTimeRange(selectedRound.matchDateTime)}</p>
              <p className="mt-1 flex items-center gap-1 text-[11px] text-slate-300">
                <Clock3 className="h-3 w-3" />
                {activeStatus === 'open' ? formatCountdown(countdownMs) : 'کات تەواو بووە'}
              </p>
              <p className="mt-1 text-[10px] text-slate-300">
                کۆتایی تۆمارکردن: {formatLocalDateTime(selectedRound.deadline)}
              </p>
            </div>
          )}
        </div>
        {selectedRound && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="rounded-xl border border-emerald-300/30 bg-emerald-300/10 px-3 py-2 text-xs font-bold">
              دێم · هاتوو: {comingSignups.length}
            </span>
            <span className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-bold">
              نایەم: {notComingCount}
            </span>
            {isAdmin && (
              <button
                type="button"
                onClick={() => void copyInvitation()}
                disabled={isCopying}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-amber-300 px-3 py-2 text-xs font-black text-slate-950 hover:bg-amber-200 disabled:opacity-60"
              >
                <Clipboard className="h-4 w-4" />
                {isCopying ? 'کۆپی دەکرێت...' : 'کۆپی لینک و نامەی Messenger'}
              </button>
            )}
            <button
              type="button"
              onClick={() => finalListRef.current?.scrollIntoView({behavior: 'smooth', block: 'start'})}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-black text-white hover:bg-white/15"
            >
              <Clipboard className="h-4 w-4" />
              بینینی لیستی کۆتایی
            </button>
          </div>
        )}
        {isAdmin && selectedRound && (
          <div className="mt-3 flex flex-wrap gap-1.5 text-[10px] font-bold text-slate-300">
            {Object.entries(AVAILABILITY_ROLE_LABELS).map(([role, label]) => (
              <span key={role} className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1">
                {label}: {attendancePositionCounts[role] || 0}
              </span>
            ))}
          </div>
        )}
      </header>

      {isAdmin && (!selectedRound || activeStatus !== 'open') && (
        <form onSubmit={handleCreateRound} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center gap-2">
            <RotateCcw className="h-4 w-4 text-emerald-700" />
            <h3 className="text-sm font-black text-slate-900">نوێکردنەوە / سفرکردنەوەی لیست</h3>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-emerald-100 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900">
              یاریی سێشەممە: ١٠:٠٠ تا ١١:٠٠ی شەو
            </div>
            <label className="text-xs font-bold text-slate-600">
              شێوازی دیاریکردنی کۆتایی
              <select
                value={newVotingWindowMode}
                onChange={(event) => setNewVotingWindowMode(event.target.value as 'duration' | 'clock')}
                className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
              >
                <option value="duration">ماوەی کاتژمێری</option>
                <option value="clock">کاتی دیاریکراو</option>
              </select>
            </label>
            {newVotingWindowMode === 'duration' ? (
              <label className="text-xs font-bold text-slate-600">
                ماوەی تۆمارکردن (کاتژمێر)
                <input
                  type="number"
                  min={0.5}
                  max={72}
                  step={0.5}
                  value={newVotingDurationHours}
                  onChange={(event) => setNewVotingDurationHours(Number(event.target.value))}
                  required
                  className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
                />
              </label>
            ) : (
              <label className="text-xs font-bold text-slate-600">
                کاتی کۆتایی تۆمارکردن
                <input
                  type="time"
                  value={newVotingCloseTime}
                  onChange={(event) => setNewVotingCloseTime(event.target.value)}
                  required
                  className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
                />
              </label>
            )}
            <label className="text-xs font-bold text-slate-600">
              ژمارەی یاریزانانی پێکهاتە
              <input
                type="number"
                min={2}
                max={40}
                value={newTargetSize}
                onChange={(event) => setNewTargetSize(Number(event.target.value))}
                required
                className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
              />
            </label>
            <div className="flex items-end">
              <button
                type="submit"
                className="min-h-10 w-full rounded-xl bg-emerald-700 px-4 py-2 text-xs font-black text-white hover:bg-emerald-800"
              >
                نوێکردنەوەی لیستی سێشەممە
              </button>
            </div>
          </div>
          <p className="mt-2 text-[10px] leading-5 text-slate-500">
            خولی نوێ بۆ نزیکترین سێشەممە دروست دەبێت. بە کاتی دیاریکراو، کاتەکەی ئەمڕۆ ئەگەر تێپەڕیبوو بۆ ڕۆژی دواتر دانرێت؛ لە ١١:٠٠ی شەوی سێشەممە درەنگتر نابێت.
          </p>
          {newRoundSchedule && (
            <p className="mt-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[10px] font-bold leading-5 text-slate-700">
              یاری: {formatMatchTimeRange(newRoundSchedule.matchDateTime)} • کۆتایی وەڵامدانەوە: {formatLocalDateTime(newRoundSchedule.deadline)}
              {Date.parse(newRoundSchedule.deadline) <= now && <span className="text-rose-700"> • کاتی تۆمارکردن تێپەڕیوە</span>}
            </p>
          )}
        </form>
      )}

      {isAdmin && selectedRound && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3">
          <button
            type="button"
            onClick={() => {
              if (activeStatus === 'open') {
                updateRound(selectedRound.id, {status: 'closed'});
              } else {
                const schedule = createWeeklyAvailabilityScheduleForMatchDate(
                  selectedRound.matchDateTime,
                  selectedRound.votingDurationHours ?? 6,
                  selectedRound.votingCloseTime,
                  new Date(now),
                );
                if (!schedule || Date.parse(schedule.deadline) <= now) {
                  setAnnouncementStatus('کاتی دیاریکراو تێپەڕیوە؛ تکایە کاتێکی نوێ دیاری بکە.');
                  return;
                }
                updateRound(selectedRound.id, {
                  status: 'open',
                  deadline: schedule.deadline,
                });
              }
            }}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-black text-amber-900 hover:bg-amber-100"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {activeStatus === 'open'
              ? 'داخستنی بەدەست'
              : 'کردنەوەی تۆمارکردن'}
          </button>
          <label className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600">
            شێوازی کۆتایی
            <select
              value={editedVotingWindowMode}
              onChange={(event) => setEditedVotingWindowMode(event.target.value as 'duration' | 'clock')}
              className="max-w-36 border-0 bg-transparent text-xs font-black text-slate-900 outline-none"
            >
              <option value="duration">بە ماوە</option>
              <option value="clock">بە کات</option>
            </select>
          </label>
          {editedVotingWindowMode === 'duration' ? (
            <label className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600">
              ماوە
              <input
                type="number"
                min={0.5}
                max={72}
                step={0.5}
                value={editedVotingDurationHours}
                onChange={(event) => setEditedVotingDurationHours(Number(event.target.value))}
                className="w-16 border-0 bg-transparent text-center text-sm font-black text-slate-900 outline-none"
              />
              کاتژمێر
            </label>
          ) : (
            <label className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600">
              کاتی کۆتایی
              <input
                type="time"
                value={editedVotingCloseTime}
                onChange={(event) => setEditedVotingCloseTime(event.target.value)}
                className="w-24 rounded-md border border-slate-200 bg-white px-2 py-1 text-sm font-black text-slate-900"
              />
            </label>
          )}
          <label className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600">
            ژمارەی یاریزانانی پێکهاتە
            <input
              type="number"
              min={2}
              max={40}
              value={editedTargetSize}
              onChange={(event) => setEditedTargetSize(Number(event.target.value))}
              className="w-16 border-0 bg-transparent text-center text-sm font-black text-slate-900 outline-none"
            />
          </label>
          {roundSettingsChanged && (
            <button
              type="button"
              onClick={saveRoundSettings}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-emerald-700 px-3 text-xs font-black text-white hover:bg-emerald-800"
            >
              <Check className="h-4 w-4" />
              پاشەکەوتکردن
            </button>
          )}
        </div>
      )}

      {isAdmin && selectedRound && (
        <section className="rounded-2xl border border-rose-200 bg-white p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-800">
              <Ban className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-sm font-black text-slate-900">بلۆککردنی یاریزان</h3>
              <p className="mt-1 text-[10px] leading-5 text-slate-500">
                یاریزانی بلۆککراو ناتوانێت وەڵام بداتەوە و لە لیستی هاتووان، چاوەڕوان و پێکهاتەدا نیشان نادرێت.
              </p>
            </div>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <div className="relative">
              <label htmlFor="availability-block-player" className="mb-1 block text-[10px] font-bold text-slate-600">
                یاریزان هەڵبژێرە
              </label>
              <input
                id="availability-block-player"
                type="search"
                autoComplete="off"
                value={isBlockPickerOpen ? blockPlayerSearch : selectedBlockPlayer?.name ?? ''}
                onFocus={() => {
                  setBlockPlayerSearch('');
                  setIsBlockPickerOpen(true);
                }}
                onChange={(event) => {
                  setSelectedBlockPlayerId('');
                  setBlockPlayerSearch(event.target.value);
                  setIsBlockPickerOpen(true);
                }}
                placeholder="بە ناو بگەڕێ..."
                className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-100"
              />
              {isBlockPickerOpen && (
                <div className="absolute inset-x-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-xl">
                  {filteredBlockPlayers.length > 0 ? filteredBlockPlayers.map((player) => {
                    const alreadyBlocked = blockedPlayerIds.has(player.id);
                    return (
                      <button
                        key={player.id}
                        type="button"
                        disabled={alreadyBlocked}
                        onClick={() => {
                          setSelectedBlockPlayerId(player.id);
                          setBlockPlayerSearch(player.name);
                          setIsBlockPickerOpen(false);
                        }}
                        className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-right hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <PlayerAvatar name={player.name} src={player.avatar} size={32} className="h-8 w-8 shrink-0 rounded-full bg-slate-200 text-[10px] font-black text-slate-700" />
                        <span className="min-w-0 flex-1 truncate text-xs font-black text-slate-800">{player.name}</span>
                        {alreadyBlocked && <span className="text-[9px] font-black text-rose-700">بلۆک کراوە</span>}
                      </button>
                    );
                  }) : (
                    <p className="p-3 text-center text-[10px] font-bold text-slate-500">یاریزانێک بەو ناوە نەدۆزرایەوە.</p>
                  )}
                </div>
              )}
            </div>
            <label className="text-[10px] font-bold text-slate-600">
              هۆکاری بلۆککردن (ئارەزوومەندانە)
              <input
                type="text"
                maxLength={300}
                value={blockReason}
                onChange={(event) => setBlockReason(event.target.value)}
                placeholder="هۆکارێکی کورت بنووسە..."
                className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-100"
              />
            </label>
            <button
              type="button"
              onClick={blockSelectedPlayer}
              disabled={!selectedBlockPlayerId}
              className="min-h-11 self-end rounded-xl bg-rose-700 px-4 text-xs font-black text-white hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              بلۆککردن
            </button>
          </div>
          <div className="mt-4 border-t border-slate-100 pt-3">
            <h4 className="text-xs font-black text-slate-800">یاریزانە بلۆککراوەکان ({blockedPlayerRecords.length})</h4>
            {blockedPlayerRecords.length > 0 ? (
              <ul className="mt-2 space-y-2">
                {blockedPlayerRecords.map((blocked) => {
                  const player = rawPlayerMap.get(blocked.playerId);
                  const name = player?.name ?? 'یاریزان';
                  return (
                    <li key={blocked.playerId} className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-100 bg-rose-50/60 p-2">
                      <PlayerAvatar name={name} src={player?.avatar} size={34} className="h-[34px] w-[34px] shrink-0 rounded-full bg-slate-200 text-[10px] font-black text-slate-700" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-black text-slate-900">{name}</p>
                        {blocked.reason && <p className="mt-0.5 truncate text-[10px] text-slate-600">{blocked.reason}</p>}
                      </div>
                      <button
                        type="button"
                        onClick={() => unblockPlayer(blocked.playerId)}
                        className="min-h-9 rounded-lg border border-emerald-300 bg-white px-3 text-[10px] font-black text-emerald-800 hover:bg-emerald-50"
                      >
                        لابردنی بلۆک
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-2 rounded-xl bg-slate-50 p-3 text-[10px] font-bold text-slate-500">هیچ یاریزانێک بلۆک نەکراوە.</p>
            )}
          </div>
        </section>
      )}

      {!selectedRound ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm font-bold text-slate-600">
          {sortedRounds.length === 0
            ? 'هێشتا خولی تۆمارکردن دروست نەکراوە. بەڕێوەبەر دەتوانێت لە سەرەوە خولێکی نوێ بکاتەوە.'
            : 'هێچ خولێکی کراوە نییە؛ تکایە چاوەڕێی بەڕێوەبەر بکە بۆ کردنەوەی خولی نوێ.'}
        </div>
      ) : (
        <>
          {activeStatus === 'open' ? (
            <section
              ref={votingFormRef}
              tabIndex={-1}
              className="scroll-mt-20 overflow-hidden rounded-3xl border border-emerald-200 bg-white shadow-sm outline-none"
            >
              <div className="flex items-start gap-3 border-b border-emerald-100 bg-gradient-to-l from-emerald-50 to-white p-4 sm:p-5">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-700 text-sm font-black text-white shadow-sm">١</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-black text-slate-900">وەڵامی بەشداری خۆت</h3>
                    {selfSignup && (
                      <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-black ${RESPONSE_STYLES[selfSignup.response]}`}>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        وەڵامی پێشوو: {RESPONSE_LABELS[selfSignup.response]}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs leading-5 text-slate-600">یاریزان هەڵبژێرە و دۆخی بەشداریی خۆت دیاری بکە.</p>
                </div>
              </div>
              <div className="space-y-4 p-4 sm:p-5">
                <div className="text-xs font-bold text-slate-600">
                  <label htmlFor="availability-player-search" className="mb-1.5 block">ناوی خۆت هەڵبژێرە</label>
                  <div className="relative">
                    <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="availability-player-search"
                      type="search"
                      role="combobox"
                      aria-expanded={isPlayerPickerOpen}
                      aria-controls="availability-player-options"
                      aria-autocomplete="list"
                      autoComplete="off"
                      value={isPlayerPickerOpen ? playerSearch : selectedPlayer?.name ?? ''}
                      onFocus={() => {
                        setPlayerSearch('');
                        setIsPlayerPickerOpen(true);
                      }}
                      onChange={(event) => {
                        setPlayerSearch(event.target.value);
                        setIsPlayerPickerOpen(true);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') setIsPlayerPickerOpen(false);
                      }}
                      placeholder="ناوت بگەڕێ..."
                      className="min-h-12 w-full rounded-xl border border-slate-300 bg-white py-3 pl-3 pr-10 text-sm text-slate-900 shadow-sm focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-200"
                    />
                    {isPlayerPickerOpen && (
                      <div
                        id="availability-player-options"
                        role="listbox"
                        className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-xl"
                      >
                        {filteredPlayerOptions.length > 0 ? filteredPlayerOptions.map((player) => {
                          const lockedToOtherPlayer = Boolean(currentDevicePlayer && currentDevicePlayer !== player.id);
                          const blocked = blockedPlayerIds.has(player.id);
                          return (
                            <button
                              key={player.id}
                              type="button"
                              role="option"
                              aria-selected={selectedPlayerId === player.id}
                              disabled={lockedToOtherPlayer || blocked}
                              onClick={() => {
                                setSelectedPlayerId(player.id);
                                setPlayerSearch(player.name);
                                setIsPlayerPickerOpen(false);
                                const previousResponse = signupByPlayer.get(player.id)?.response;
                                setResponseChoice(previousResponse ?? 'coming');
                              }}
                              className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2.5 py-2 text-right hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-45"
                            >
                              <PlayerAvatar name={player.name} src={player.avatar} size={36} className="h-9 w-9 shrink-0 rounded-full bg-slate-200 text-xs font-black text-slate-700" />
                              <span className="min-w-0 flex-1 truncate text-sm font-black text-slate-900">{player.name}</span>
                              <span className="text-[10px] font-bold text-slate-500">
                                {AVAILABILITY_ROLE_LABELS[player.position || 'unknown']}
                              </span>
                              {blocked && <span className="text-[9px] font-black text-rose-700">بلۆک کراوە</span>}
                            </button>
                          );
                        }) : (
                          <p className="p-3 text-center text-xs font-bold text-slate-500">یاریزانێک بەو ناوە نەدۆزرایەوە.</p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                <div>
                  <div className="mb-2 flex items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-xs font-black text-slate-700">٢</span>
                    <span className="text-xs font-black text-slate-800">وەڵامی بەشداری</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                  {(['coming', 'not_coming'] as const).map((response) => (
                    <button
                      key={response}
                      type="button"
                      onClick={() => setResponseChoice(response)}
                      aria-pressed={responseChoice === response}
                      className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-black transition focus:outline-none focus:ring-2 focus:ring-emerald-300 ${
                        responseChoice === response
                          ? `${RESPONSE_STYLES[response]} shadow-sm ring-2 ring-current/10`
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {response === 'coming' ? <CheckCircle2 className="h-5 w-5" /> : <XCircle className="h-5 w-5" />}
                      {response === 'coming' ? 'من دێم' : RESPONSE_LABELS[response]}
                    </button>
                  ))}
                  </div>
                </div>
                {selectedPlayer && (
                  <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                    <PlayerAvatar name={selectedPlayer.name} src={selectedPlayer.avatar} size={36} className="h-9 w-9 rounded-full bg-slate-200 text-xs font-black text-slate-700" />
                    <span className="text-xs font-black text-slate-800">{selectedPlayer.name}</span>
                    <span className="text-[10px] text-slate-500">{AVAILABILITY_ROLE_LABELS[selectedPlayer.position || 'unknown']}</span>
                  </div>
                )}
                {currentDevicePlayer && (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] font-bold leading-5 text-amber-950">
                    ئەم ئامێرە بۆ {rawPlayerMap.get(currentDevicePlayer)?.name || 'یاریزانێک'} تۆمار کراوە؛ بۆ پاراستنی دادپەروەری ناوی یاریزان ناگۆڕدرێت.
                  </p>
                )}
                {isSelectedPlayerBlocked && (
                  <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-[11px] font-black leading-5 text-rose-900">
                    ئەم یاریزانە لەلایەن بەڕێوەبەرەوە بلۆک کراوە و ناتوانێت وەڵام بداتەوە.
                    {blockedPlayerById.get(selectedPlayerId)?.reason
                      ? ` هۆکار: ${blockedPlayerById.get(selectedPlayerId)?.reason}`
                      : ''}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => void handleSubmitResponse()}
                  disabled={!selectedPlayerId || isSubmitting || isLockedToAnotherPlayer || isSelectedPlayerBlocked}
                  className="min-h-12 w-full rounded-xl bg-emerald-700 px-4 py-3 text-sm font-black text-white shadow-sm transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isSubmitting ? 'تۆمار دەکرێت...' : isAlreadySignedUp ? 'نوێکردنەوەی وەڵام' : 'تۆمارکردنی وەڵام'}
                </button>
              </div>
            </section>
          ) : !isAdmin ? (
            <div className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-slate-700">
              <Clock3 className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" />
              <div>
                <p className="text-sm font-black">تۆمارکردن داخراوە</p>
                <p className="mt-1 text-xs leading-5">ماوەی وەڵامدانەوە کۆتایی هاتووە. دەتوانیت دۆخی هاتووان و پێکهاتە ببینیت؛ بۆ گۆڕینی وەڵام پەیوەندی بە بەڕێوەبەرەوە بکە.</p>
              </div>
            </div>
          ) : null}

          <div id="weekly-final-list" ref={finalListRef} className="scroll-mt-24 grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(300px,0.85fr)]">
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black text-slate-900">{isAdmin ? 'هاتووان و پێشنیاری پێکهاتە' : 'هاتووان و دۆخی پێکهاتە'}</h3>
                  <p className="mt-1 text-[10px] text-slate-500">
                    {isAdmin ? 'بەشداری ٢٨ ڕۆژی ڕابردوو، زنجیرەی یاری و WPI بپشکنە.' : 'کەسانی هاتوو، یاریزانانی پێکهاتە و چاوەڕوان لێرە دەبینیت.'}
                  </p>
                </div>
                <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-black text-emerald-900">
                  {isAdmin ? `${comingSignups.length} / ${selectedRound.targetSquadSize}` : `هاتوو: ${comingSignups.length}`}
                </span>
              </div>

              {isAdmin && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={autoSelectSquad}
                    className="min-h-9 rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-black text-emerald-900 hover:bg-emerald-100"
                  >
                    هەڵبژاردنی زیرەکانەی پێکهاتە
                  </button>
                  <button
                    type="button"
                    onClick={() => updateRound(selectedRound.id, {selectedPlayerIds: []})}
                    className="min-h-9 rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs font-black text-slate-700 hover:bg-slate-100"
                  >
                    پاککردنەوەی هەڵبژاردەکان
                  </button>
                </div>
              )}

              {isAdmin ? (
                <div className="mt-3 space-y-2">
                  {signupsLoading && <p className="text-xs text-slate-500">داتای نوێ دەخوێندرێتەوە؛ لیستی پێشووش بەردەستە.</p>}
                  {playerSortedAttendees.length === 0 && (
                    <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500">هێشتا کەسێک «من دێم»ی دیاری نەکردووە.</p>
                  )}
                  {playerSortedAttendees.map((entry) => {
                    const player = playerMap.get(entry.playerId);
                    if (!player) return null;
                    const recent = getRecentParticipation(player.id);
                    const isRestSuggested = recent.lastFourWeeks >= 3 || recent.streak >= 3;
                    const isLowParticipation = player.totalMatches <= 3;
                    const selected = selectedSet.has(player.id);
                    const role = player.position || 'unknown';
                    const draftKey = `${selectedRound.id}\u0000${player.id}`;
                    const draftResponse = adminResponseDrafts[draftKey] ?? entry.response;
                    return (
                      <article key={player.id} className={`rounded-xl border p-3 ${
                        selected ? 'border-emerald-300 bg-emerald-50/60' : 'border-slate-200 bg-white'
                      }`}>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-black text-slate-700">
                            {attendeeRank.get(player.id)}
                          </span>
                          <PlayerAvatar name={player.name} src={player.avatar} size={40} className="h-10 w-10 rounded-full bg-slate-200 text-sm font-black text-slate-700" />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-xs font-black text-slate-900">{player.name}</span>
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] font-bold text-slate-600">
                                {AVAILABILITY_ROLE_LABELS[role]}
                              </span>
                              {selected && <span className="rounded-full bg-emerald-700 px-2 py-0.5 text-[9px] font-black text-white">پێکهاتە</span>}
                              {isRestSuggested && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[9px] font-black text-amber-900">پێویستی بە پشوو هەیە</span>}
                              {isLowParticipation && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[9px] font-black text-sky-900">پێویستی بە کاتی یاری هەیە</span>}
                              {player.status === 'injured' && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[9px] font-black text-rose-900">بریندار</span>}
                            </div>
                            <p className="mt-1 text-[10px] text-slate-500">
                              یاری: {player.totalMatches} • ژمارەی پلە: #{player.rank} • ڕەیتینگ: {player.fairRating}
                              {' '}• ٢٨ ڕۆژ: {recent.lastFourWeeks} • زنجیرە: {recent.streak}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => toggleSelectedPlayer(player.id)}
                            className={`min-h-9 rounded-lg px-3 text-[10px] font-black ${
                              selected
                                ? 'border border-amber-300 bg-amber-50 text-amber-900'
                                : 'border border-emerald-300 bg-emerald-700 text-white'
                            }`}
                          >
                            {selected ? 'بۆ چاوەڕوان' : 'بۆ پێکهاتە'}
                          </button>
                        </div>
                        <div className="mt-2 flex items-center gap-2 border-t border-slate-100 pt-2">
                          <span className="text-[9px] font-bold text-slate-400">چاککردنەوەی وەڵام:</span>
                          <select
                            aria-label={`چاککردنەوەی وەڵامی ${player.name}`}
                            value={draftResponse}
                            onChange={(event) => setAdminResponseDrafts((current) => ({
                              ...current,
                              [draftKey]: event.target.value as WeeklyAvailabilityResponse,
                            }))}
                            className="min-h-8 rounded-lg border border-slate-200 bg-white px-2 text-[10px] font-bold text-slate-700"
                          >
                            {Object.entries(RESPONSE_LABELS).map(([response, label]) => (
                              <option key={response} value={response}>{label}</option>
                            ))}
                          </select>
                          {draftResponse !== entry.response && (
                            <button
                              type="button"
                              onClick={() => void handleAdminCorrection(player.id, draftResponse)}
                              disabled={savingAdminResponseKey === draftKey}
                              className="min-h-8 rounded-lg bg-emerald-700 px-2.5 text-[10px] font-black text-white hover:bg-emerald-800 disabled:opacity-50"
                            >
                              {savingAdminResponseKey === draftKey ? 'پاشەکەوت دەکرێت...' : 'پاشەکەوتکردن'}
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="mt-4 space-y-4">
                  {hasSquadSelection ? (
                    <section className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-3">
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="text-xs font-black text-emerald-950">یاریزانانی پێکهاتە</h4>
                          <p className="mt-1 text-[10px] text-emerald-800">هاتووانی هەڵبژێردراو بۆ یاریی ئەم هەفتەیە.</p>
                        </div>
                        <span className="rounded-full bg-emerald-700 px-2.5 py-1 text-[10px] font-black text-white">
                          {guestSquadAttendees.length} / {selectedRound.targetSquadSize}
                        </span>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {guestSquadAttendees.map((entry) => renderGuestAttendee(entry, 'پێکهاتە', 'bg-emerald-100 text-emerald-900'))}
                      </div>
                      {guestSquadAttendees.length === 0 && (
                        <p className="rounded-xl bg-white/80 p-3 text-xs font-bold text-slate-600">هێشتا یاریزانێکی پێکهاتە وەڵامی «من دێم»ی نەداوە.</p>
                      )}
                    </section>
                  ) : (
                    <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3">
                      <Users className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" />
                      <p className="text-xs font-bold leading-5 text-sky-950">بەڕێوەبەر هێشتا پێکهاتەی کۆتایی دیاری نەکردووە؛ هاتووان لە چاوەڕوانی هەڵبژاردنن.</p>
                    </div>
                  )}
                  <section className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-black text-amber-950">{hasSquadSelection ? 'چاوەڕوان / یەدەگ' : 'هاتووان • چاوەڕوانی هەڵبژاردنی پێکهاتە'}</h4>
                        <p className="mt-1 text-[10px] text-amber-900">
                          {hasSquadSelection
                            ? 'ئەوانەی وەڵامی «من دێم»یان داوە بەڵام لە پێکهاتەی هەڵبژێردراودا نین.'
                            : 'هاتووانی پشتڕاستکراوە کە چاوەڕوانی دیاریکردنی پێکهاتەن.'}
                        </p>
                      </div>
                      <span className="rounded-full bg-amber-200 px-2.5 py-1 text-[10px] font-black text-amber-950">{guestWaitingAttendees.length}</span>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {guestWaitingAttendees.map((entry) => renderGuestAttendee(
                        entry,
                        hasSquadSelection ? 'یەدەگ' : 'چاوەڕوان',
                        'bg-amber-100 text-amber-950',
                      ))}
                    </div>
                    {guestWaitingAttendees.length === 0 && (
                      <p className="rounded-xl bg-white/80 p-3 text-xs font-bold text-slate-600">
                        هێشتا کەسێک «من دێم»ی دیاری نەکردووە.
                      </p>
                    )}
                  </section>
                </div>
              )}
            </section>

            <div className="space-y-4">
              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-slate-900">{isAdmin ? 'پێکهاتە و چاوەڕوان • هاوسەنگی پۆست' : 'دۆخی پێکهاتە و هاوسەنگی پۆست'}</h3>
                  <span className="text-[10px] font-bold text-slate-500">{selectedIds.length}/{selectedRound.targetSquadSize}</span>
                </div>
                {!isAdmin && (
                  <p className="mt-1 text-[10px] leading-5 text-slate-500">
                    {hasSquadSelection
                      ? `هاتووی پێکهاتە: ${selectedComing.length} لە ${selectedRound.targetSquadSize}؛ هەڵبژێردراوی بەڕێوەبەر: ${selectedIds.length}.`
                      : `ژمارەی یاریزانی پێکهاتە ${selectedRound.targetSquadSize} کەسە؛ هاتووان لە چاوەڕوانی هەڵبژاردنن.`}
                  </p>
                )}
                {selectedRound.squadAppliedAt && (
                  <p className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[10px] font-bold text-emerald-800">
                    پێکهاتەی پشتڕاستکراوە بۆ یاریی ٦v٦ پاشەکەوت کراوە.
                  </p>
                )}
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                    <p className="text-[10px] font-black text-emerald-900">{isAdmin ? 'هەڵبژێردراو' : 'هاتووی پێکهاتە'}</p>
                    <p className="mt-1 text-2xl font-black text-emerald-800">{selectedComing.length}</p>
                    <p className="mt-1 text-[9px] text-emerald-700">لە {selectedRound.targetSquadSize}</p>
                  </div>
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                    <p className="text-[10px] font-black text-amber-900">{hasSquadSelection ? 'یەدەگ / چاوەڕوان' : 'چاوەڕوانی هەڵبژاردن'}</p>
                    <p className="mt-1 text-2xl font-black text-amber-800">{reserveComing.length}</p>
                    <p className="mt-1 text-[9px] text-amber-700">{hasSquadSelection ? 'لە هاتووان' : 'هاتووی چاوەڕوان'}</p>
                  </div>
                </div>
                <p className="mt-3 text-[10px] font-bold text-slate-500">
                  {hasSquadSelection ? 'ژمارەی هاتووانی پێکهاتە بەرامبەر بە کەمترین پێویستی هەر پۆست' : 'دابەشبوونی پۆستی هاتووان بۆ هاوسەنگکردنی پێکهاتە'}
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {Object.entries(AVAILABILITY_ROLE_LABELS).filter(([role]) => role !== 'unknown').map(([role, label]) => {
                    const count = hasSquadSelection || isAdmin
                      ? positionCounts[role] || 0
                      : attendancePositionCounts[role] || 0;
                    const remaining = Math.max(0, REQUIRED_ROLES[role] - count);
                    return (
                      <div key={role} className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2.5">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[10px] font-bold text-slate-700">{label}</span>
                          <span className={`text-[10px] font-black ${remaining ? 'text-rose-700' : 'text-emerald-700'}`}>
                            {count} / {REQUIRED_ROLES[role]}
                          </span>
                        </div>
                        <p className={`mt-1 text-[9px] font-bold ${remaining ? 'text-rose-700' : 'text-emerald-700'}`}>
                          {remaining ? `شوێنی پێویست: ${remaining}` : 'پێویستی پۆست تەواوە'}
                        </p>
                      </div>
                    );
                  })}
                </div>
                {guestRoleWarnings.length > 0 && (
                  <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[10px] font-bold leading-5 text-amber-900">
                    ئاگاداری: ژمارەی ئەم پۆستانە کەمە: {guestRoleWarnings.map(([role]) => AVAILABILITY_ROLE_LABELS[role]).join('، ')}.
                  </p>
                )}
                {isAdmin && selectedIds.length !== selectedRound.targetSquadSize && (
                  <p className="mt-2 text-[10px] font-bold text-rose-700">
                    بۆ تەواوکردنی پێکهاتە {Math.max(0, selectedRound.targetSquadSize - selectedIds.length)} یاریزانی دیکە هەڵبژێرە.
                  </p>
                )}
                {isAdmin && (
                  <div className="mt-3 space-y-2">
                    <button
                      type="button"
                      onClick={persistSelectedRound}
                      disabled={editedTargetSize !== selectedRound.targetSquadSize}
                      className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs font-black text-emerald-900 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Check className="h-4 w-4" />
                      پاشەکەوتکردنی لیستی یاریزانان
                    </button>
                    <button
                      type="button"
                      onClick={() => onApplySquad(selectedRound)}
                      disabled={activeStatus === 'open' || !lineupCanAcceptTarget || editedTargetSize !== selectedRound.targetSquadSize || selectedIds.length !== selectedRound.targetSquadSize || selectedComing.length !== selectedRound.targetSquadSize}
                      className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-black text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <ShieldCheck className="h-4 w-4" />
                      {selectedRound.squadAppliedAt ? 'نوێکردنەوەی پێکهاتەی ٦v٦' : 'پشتڕاستکردنەوە و ناردنی لیست بۆ پێکهاتەی ٦v٦'}
                    </button>
                    {activeStatus === 'open' && (
                      <p className="text-[10px] font-bold text-amber-800">دوای داخستنی تۆمارکردن دەتوانیت لیستی کۆتایی بۆ پێکهاتەی ٦v٦ بنێریت.</p>
                    )}
                    {!lineupCanAcceptTarget && (
                      <p className="text-[10px] text-amber-800">
                        پێکهاتەی ٦v٦ بۆ لیستی ژمارەیی جووتی ١٢ تا ٢٠ یاریزان ڕێکخراوە.
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => void copySquadAnnouncement()}
                      className="min-h-10 w-full rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-black text-amber-900 hover:bg-amber-100"
                    >
                      کۆپی پوختەی لیستی یاریزانان بۆ Messenger
                    </button>
                  </div>
                )}
              </section>

              {isAdmin && <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="text-xs font-black text-slate-800">چاوەڕوان / یەدەگ</h3>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {reserveComing.map((entry) => (
                    <span key={entry.playerId} className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-bold text-amber-900">
                      {playerMap.get(entry.playerId)?.name || 'یاریزان'}
                    </span>
                  ))}
                  {reserveComing.length === 0 && <span className="text-[10px] text-slate-400">کەسی چاوەڕوان نییە</span>}
                </div>
              </section>}
            </div>
          </div>
        </>
      )}

      {(cloudError || announcementStatus) && (
        <p
          role="status"
          className={`rounded-xl border px-3 py-2 text-xs font-bold ${
            cloudError && !announcementStatus
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-sky-200 bg-sky-50 text-sky-900'
          }`}
        >
          {announcementStatus || cloudError}
        </p>
      )}
    </section>
  );
};
