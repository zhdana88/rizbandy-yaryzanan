import React, {useEffect, useMemo, useRef, useState} from 'react';
import {CalendarClock, Check, Clipboard, Clock3, RotateCcw, ShieldCheck, Users, X} from 'lucide-react';
import type {
  ComputedPlayerStats,
  MatchRecord,
  Player,
  WeeklyAvailabilityResponse,
  WeeklyAvailabilityRound,
  WeeklyAvailabilitySignup,
} from '../types';
import {PlayerAvatar} from './PlayerAvatar';
import {
  createDefaultWeeklyAvailabilityRound,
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
  maybe: 'ڕەنگە بێم',
  not_coming: 'نایەم',
};

const RESPONSE_STYLES: Record<WeeklyAvailabilityResponse, string> = {
  coming: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  maybe: 'border-amber-300 bg-amber-50 text-amber-800',
  not_coming: 'border-slate-300 bg-slate-100 text-slate-700',
};

const REQUIRED_ROLES: Record<string, number> = {
  goalkeeper: 2,
  defender: 4,
  midfield: 4,
  forward: 2,
};

function toLocalDateTimeValue(value: Date): string {
  const offset = value.getTimezoneOffset() * 60_000;
  return new Date(value.getTime() - offset).toISOString().slice(0, 16);
}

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
  }).format(date)}`;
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
  const selectedRound = isAdmin
    ? requestedRound ?? latestOpenRound ?? sortedRounds[0]
    : (linkedRound && getEffectiveAvailabilityStatus(linkedRound) === 'open' ? linkedRound : undefined)
      ?? (requestedRound && getEffectiveAvailabilityStatus(requestedRound) === 'open' ? requestedRound : undefined)
      ?? latestOpenRound;
  const selectableRounds = isAdmin
    ? sortedRounds
    : sortedRounds.filter((round) => getEffectiveAvailabilityStatus(round) === 'open');
  const [signups, setSignups] = useState<WeeklyAvailabilitySignup[]>([]);
  const [signupsLoading, setSignupsLoading] = useState(false);
  const [loadedRoundId, setLoadedRoundId] = useState('');
  const [cloudError, setCloudError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [selectedPlayerId, setSelectedPlayerId] = useState('');
  const [responseChoice, setResponseChoice] = useState<WeeklyAvailabilityResponse>('coming');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCopying, setIsCopying] = useState(false);
  const [announcementStatus, setAnnouncementStatus] = useState('');
  const [newMatchDateTime, setNewMatchDateTime] = useState(() => (
    toLocalDateTimeValue(new Date(createDefaultWeeklyAvailabilityRound().matchDateTime))
  ));
  const [newDeadline, setNewDeadline] = useState(() => (
    toLocalDateTimeValue(new Date(createDefaultWeeklyAvailabilityRound().deadline))
  ));
  const [newTargetSize, setNewTargetSize] = useState(14);
  const initializedSelection = useRef(new Set<string>());
  const localOnlySignupKeys = useRef(new Set<string>());
  const playerMap = useMemo(() => new Map(players.map((player) => [player.id, player])), [players]);
  const rawPlayerMap = useMemo(() => new Map(rawPlayers.map((player) => [player.id, player])), [rawPlayers]);
  const signupByPlayer = useMemo(() => new Map(signups.map((signup) => [signup.playerId, signup])), [signups]);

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
  }, [selectedRound?.id]);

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
          if (active) setCloudError(`پەیوەندی ڕاستەوخۆی signup پچڕا؛ نوێکردنەوەی خۆکار بەردەوامە. ${message}`);
        },
      );
    } catch (error) {
      setCloudError(error instanceof Error ? error.message : 'پەیوەندی cloud بەردەست نییە.');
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
          ? `نەتوانرا وەڵامە هاوبەشەکان لە cloud بخوێندرێنەوە: ${error.message}`
          : 'نەتوانرا وەڵامە هاوبەشەکان لە cloud بخوێندرێنەوە.');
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
      .filter((entry) => entry.response === 'coming')
      .map((entry) => entry.playerId));
    const validSelection = selectedRound.selectedPlayerIds.filter((playerId) => comingIds.has(playerId));
    if (validSelection.length !== selectedRound.selectedPlayerIds.length) {
      updateRound(selectedRound.id, {selectedPlayerIds: validSelection});
    }
  }, [isAdmin, loadedRoundId, selectedRound?.id, selectedRound?.selectedPlayerIds, signups]);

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
      .filter((entry) => entry.response === 'coming')
      .map((entry) => playerMap.get(entry.playerId))
      .filter((player): player is ComputedPlayerStats => Boolean(player && player.status !== 'injured'))
      .sort((a, b) => b.fairScore - a.fairScore || a.rank - b.rank)
      .slice(0, selectedRound.targetSquadSize)
      .map((player) => player.id);
    if (eligible.length > 0 && isAdmin) {
      updateRound(selectedRound.id, {selectedPlayerIds: eligible});
    }
  }, [isAdmin, loadedRoundId, playerMap, selectedRound?.id, signups]);

  const activeStatus = selectedRound
    ? getEffectiveAvailabilityStatus(selectedRound, now)
    : 'closed';
  const countdownMs = selectedRound ? Date.parse(selectedRound.deadline) - now : 0;
  const comingSignups = signups.filter((entry) => entry.response === 'coming');
  const maybeCount = signups.filter((entry) => entry.response === 'maybe').length;
  const notComingCount = signups.filter((entry) => entry.response === 'not_coming').length;
  const selectedIds = selectedRound?.selectedPlayerIds ?? [];
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedComing = comingSignups.filter((entry) => selectedSet.has(entry.playerId));
  const reserveComing = comingSignups.filter((entry) => !selectedSet.has(entry.playerId));
  const currentDevicePlayer = selectedRound ? getDevicePlayerLock(selectedRound.id) : null;
  const selfSignup = selectedPlayerId ? signupByPlayer.get(selectedPlayerId) : undefined;
  const selectedPlayer = selectedPlayerId ? rawPlayerMap.get(selectedPlayerId) : undefined;
  const isLockedToAnotherPlayer = Boolean(currentDevicePlayer && currentDevicePlayer !== selectedPlayerId);
  const isAlreadySignedUp = Boolean(selectedPlayerId && signupByPlayer.has(selectedPlayerId));

  function updateRound(roundId: string, changes: Partial<WeeklyAvailabilityRound>): void {
    if (!isAdmin) return;
    const updatedAt = new Date().toISOString();
    onRoundsChange(rounds.map((round) => round.id === roundId
      ? {
        ...round,
        ...changes,
        ...('selectedPlayerIds' in changes || 'targetSquadSize' in changes
          ? {squadAppliedAt: undefined}
          : {}),
        updatedAt,
      }
      : round));
  }

  function handleCreateRound(event: React.FormEvent): void {
    event.preventDefault();
    if (!isAdmin) return;
    const matchDate = new Date(newMatchDateTime);
    const deadlineDate = new Date(newDeadline);
    if (!Number.isFinite(matchDate.getTime()) || !Number.isFinite(deadlineDate.getTime())
      || deadlineDate.getTime() >= matchDate.getTime()
      || !Number.isInteger(newTargetSize) || newTargetSize < 2 || newTargetSize > 40) {
      setAnnouncementStatus('بەروار، کاتی داخستن یان ژمارەی یاریزانان دروست نییە.');
      return;
    }
    const nowIso = new Date().toISOString();
    const round: WeeklyAvailabilityRound = {
      id: crypto.randomUUID(),
      matchDateTime: matchDate.toISOString(),
      deadline: deadlineDate.toISOString(),
      targetSquadSize: newTargetSize,
      status: 'open',
      selectedPlayerIds: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    onRoundsChange([...rounds, round]);
    setSelectedRoundId(round.id);
    setAnnouncementStatus('خولی تۆمارکردنی هەفتانە کراوەتەوە.');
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
      setAnnouncementStatus(`ژمارەی سکواڵ گەیشتووەتە ${selectedRound.targetSquadSize} یاریزان.`);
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
        ? 'وەڵامەکەت تۆمار کرا و لە داتای هاوبەشی app_state پاشەکەوت کرا.'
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
    try {
      const result = await adminUpdateWeeklyAvailability(selectedRound.id, playerId, response);
      setSignups((current) => mergeSignups(current, [result.signup]));
      if (result.source === 'app_state') onFallbackSignup(result.signup, result.deviceKey);
      setAnnouncementStatus('وەڵامی یاریزان بەڕێوەبەرایەتی چاک کرایەوە.');
    } catch (error) {
      setAnnouncementStatus(error instanceof Error ? error.message : 'چاککردنەوەی وەڵام سەرکەوتوو نەبوو.');
    }
  }

  async function copyInvitation(): Promise<void> {
    if (!selectedRound || isCopying) return;
    const link = new URL(window.location.href);
    link.searchParams.set('availability', selectedRound.id);
    const message = [
      '⚽ تۆمارکردنی بەشداری یاریی هەفتەی داهاتوو',
      `کاتی یاری: ${formatLocalDateTime(selectedRound.matchDateTime)}`,
      `کۆتایی تۆمارکردن: ${formatLocalDateTime(selectedRound.deadline)}`,
      'تکایە لینکەکە بکەرەوە، ناوی خۆت هەڵبژێرە و «من دێم» یان وەڵامی گونجاو دیاری بکە:',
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
      `📋 سکواڵی یاری — ${formatLocalDateTime(selectedRound.matchDateTime)}`,
      `یاریزانی هەڵبژێردراو (${selectedNames.length}/${selectedRound.targetSquadSize}):`,
      selectedNames.length ? selectedNames.map((name, index) => `${index + 1}. ${name}`).join('\n') : 'هێشتا یاریزان دیاری نەکراوە.',
      `یەدەگ / چاوەڕوان (${reserveNames.length}):`,
      reserveNames.length ? reserveNames.join('، ') : 'نییە',
    ].join('\n');
    try {
      await copyText(message);
      setAnnouncementStatus('پوختەی سکواڵ بۆ Messenger کۆپی کرا.');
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
    (playerMap.get(b.playerId)?.fairScore ?? 0) - (playerMap.get(a.playerId)?.fairScore ?? 0)
    || (playerMap.get(a.playerId)?.rank ?? 9999) - (playerMap.get(b.playerId)?.rank ?? 9999)
  ));

  return (
    <section dir="rtl" className="my-5 space-y-4" aria-label="Weekly match availability">
      <header className="rounded-3xl border border-emerald-200 bg-gradient-to-l from-emerald-950 via-slate-900 to-slate-950 p-4 text-white shadow-lg sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-black text-emerald-300">RIZBANDY • WEEKLY MATCH</p>
            <h2 className="mt-1 text-lg font-black sm:text-2xl">بەشداری یاری و دروستکردنی سکواڵ</h2>
            <p className="mt-1 text-xs text-slate-300">بەشداری خۆت تۆمار بکە؛ بەڕێوەبەر سکواڵی کۆتایی و پێکهاتە ڕێک دەخات.</p>
          </div>
          {selectedRound && (
            <div className="rounded-2xl border border-white/15 bg-white/5 px-3 py-2 text-left">
              <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-black ${
                activeStatus === 'open' ? 'bg-emerald-300 text-emerald-950' : 'bg-slate-700 text-slate-100'
              }`}>
                {activeStatus === 'open' ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
                {activeStatus === 'open' ? 'تۆمارکردن کراوە' : 'تۆمارکردن داخراوە'}
              </span>
              <p className="mt-2 text-xs font-bold">{formatLocalDateTime(selectedRound.matchDateTime)}</p>
              <p className="mt-1 flex items-center gap-1 text-[11px] text-slate-300">
                <Clock3 className="h-3 w-3" />
                {activeStatus === 'open' ? formatCountdown(countdownMs) : 'کات تەواو بووە'}
              </p>
            </div>
          )}
        </div>
        {selectedRound && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="rounded-xl border border-emerald-300/30 bg-emerald-300/10 px-3 py-2 text-xs font-bold">
              دێن: {comingSignups.length}
            </span>
            <span className="rounded-xl border border-amber-300/30 bg-amber-300/10 px-3 py-2 text-xs font-bold">
              ڕەنگە: {maybeCount}
            </span>
            <span className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-bold">
              نایەن: {notComingCount}
            </span>
            <button
              type="button"
              onClick={() => void copyInvitation()}
              disabled={isCopying}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-amber-300 px-3 py-2 text-xs font-black text-slate-950 hover:bg-amber-200 disabled:opacity-60"
            >
              <Clipboard className="h-4 w-4" />
              {isCopying ? 'کۆپی دەکرێت...' : 'کۆپی لینک و نامەی Messenger'}
            </button>
          </div>
        )}
        {selectedRound && (
          <div className="mt-3 flex flex-wrap gap-1.5 text-[10px] font-bold text-slate-300">
            {Object.entries(AVAILABILITY_ROLE_LABELS).map(([role, label]) => (
              <span key={role} className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1">
                {label}: {attendancePositionCounts[role] || 0}
              </span>
            ))}
          </div>
        )}
      </header>

      {isAdmin && (
        <form onSubmit={handleCreateRound} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-emerald-700" />
            <h3 className="text-sm font-black text-slate-900">کردنەوەی خولی نوێی تۆمارکردن</h3>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-xs font-bold text-slate-600">
              بەروار و کاتی یاری
              <input
                type="datetime-local"
                value={newMatchDateTime}
                onChange={(event) => setNewMatchDateTime(event.target.value)}
                required
                className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
              />
            </label>
            <label className="text-xs font-bold text-slate-600">
              کۆتایی وەڵامدانەوە
              <input
                type="datetime-local"
                value={newDeadline}
                onChange={(event) => setNewDeadline(event.target.value)}
                required
                className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
              />
            </label>
            <label className="text-xs font-bold text-slate-600">
              قەبارەی سکواڵ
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
                + خولی تۆمارکردن دروست بکە
              </button>
            </div>
          </div>
          <p className="mt-2 text-[10px] leading-5 text-slate-500">
            ١٤ یاریزان پێشوەختە دانراوە؛ بۆ ١٦ یان ژمارەیەکی دیکە بگۆڕە. کاتی داخستن دەبێت پێش کاتی یاری بێت.
          </p>
        </form>
      )}

      {selectableRounds.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-bold text-slate-600" htmlFor="availability-round-select">هەفتە:</label>
          <select
            id="availability-round-select"
            value={selectedRound?.id ?? ''}
            onChange={(event) => setSelectedRoundId(event.target.value)}
            className="min-h-10 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-800 sm:flex-none"
          >
            {selectableRounds.map((round) => (
              <option key={round.id} value={round.id}>
                {formatLocalDateTime(round.matchDateTime)} — {
                  getEffectiveAvailabilityStatus(round) === 'open' ? 'کراوە' : 'داخراو'
                }
              </option>
            ))}
          </select>
          {isAdmin && selectedRound && (
            <button
              type="button"
              onClick={() => {
                if (activeStatus === 'open') {
                  updateRound(selectedRound.id, {status: 'closed'});
                } else {
                  const deadline = Date.parse(selectedRound.deadline) > now
                    ? selectedRound.deadline
                    : new Date(now + 24 * 60 * 60 * 1000).toISOString();
                  updateRound(selectedRound.id, {status: 'open', deadline});
                }
              }}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-black text-amber-900 hover:bg-amber-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {activeStatus === 'open' ? 'داخستنی دەستی' : 'کردنەوەیەوە (٢٤ کاتژمێر)'}
            </button>
          )}
          {isAdmin && selectedRound && (
            <label className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600">
              ژمارە
              <input
                type="number"
                min={2}
                max={40}
                value={selectedRound.targetSquadSize}
                onChange={(event) => updateRound(selectedRound.id, {
                  targetSquadSize: Math.min(40, Math.max(2, Number(event.target.value) || 2)),
                })}
                className="w-16 border-0 bg-transparent text-center text-sm font-black text-slate-900 outline-none"
              />
            </label>
          )}
        </div>
      )}

      {!selectedRound ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm font-bold text-slate-600">
          {sortedRounds.length === 0
            ? 'هێشتا خولی تۆمارکردن دروست نەکراوە. بەڕێوەبەر دەتوانێت لە سەرەوە خولێکی نوێ بکاتەوە.'
            : 'هێچ خولێکی کراوە نییە؛ تکایە چاوەڕێی بەڕێوەبەر بکە بۆ کردنەوەی خولی نوێ.'}
        </div>
      ) : (
        <>
          {activeStatus === 'open' && (
            <section className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-emerald-700" />
                <h3 className="text-sm font-black text-slate-900">وەڵامی بەشداری خۆت</h3>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                <label className="text-xs font-bold text-slate-600">
                  ناوی خۆت هەڵبژێرە
                  <select
                    value={selectedPlayerId}
                    onChange={(event) => {
                      setSelectedPlayerId(event.target.value);
                      const previousResponse = signupByPlayer.get(event.target.value)?.response;
                      if (previousResponse) setResponseChoice(previousResponse);
                    }}
                    className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
                  >
                    <option value="">یاریزان هەڵبژێرە...</option>
                    {rawPlayers.map((player) => (
                      <option key={player.id} value={player.id}>{player.name}</option>
                    ))}
                  </select>
                </label>
                <div className="flex flex-wrap items-end gap-2">
                  {(['coming', 'maybe', 'not_coming'] as const).map((response) => (
                    <button
                      key={response}
                      type="button"
                      onClick={() => setResponseChoice(response)}
                      aria-pressed={responseChoice === response}
                      className={`min-h-11 rounded-xl border px-3 text-xs font-black transition ${
                        responseChoice === response
                          ? RESPONSE_STYLES[response]
                          : 'border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    >
                      {response === 'coming' ? 'من دێم' : RESPONSE_LABELS[response]}
                    </button>
                  ))}
                </div>
              </div>
              {selectedPlayer && (
                <div className="mt-3 flex items-center gap-2 rounded-xl bg-slate-50 p-2">
                  <PlayerAvatar name={selectedPlayer.name} src={selectedPlayer.avatar} size={36} className="h-9 w-9 rounded-full bg-slate-200 text-xs font-black text-slate-700" />
                  <span className="text-xs font-black text-slate-800">{selectedPlayer.name}</span>
                  <span className="text-[10px] text-slate-500">{AVAILABILITY_ROLE_LABELS[selectedPlayer.position || 'unknown']}</span>
                  {selfSignup && <span className="mr-auto rounded-full bg-emerald-100 px-2 py-1 text-[10px] font-bold text-emerald-800">وەڵامی پێشوو: {RESPONSE_LABELS[selfSignup.response]}</span>}
                </div>
              )}
              {currentDevicePlayer && (
                <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-900">
                  ئەم ئامێرە بۆ {rawPlayerMap.get(currentDevicePlayer)?.name || 'یاریزانێک'} تۆمار کراوە و ناوی یاریزان ناگۆڕدرێت.
                </p>
              )}
              <button
                type="button"
                onClick={() => void handleSubmitResponse()}
                disabled={!selectedPlayerId || isSubmitting || isLockedToAnotherPlayer}
                className="mt-3 min-h-11 w-full rounded-xl bg-emerald-700 px-4 py-2 text-sm font-black text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
              >
                {isSubmitting ? 'تۆمار دەکرێت...' : isAlreadySignedUp ? 'نوێکردنەوەی وەڵام' : 'تۆمارکردنی وەڵام'}
              </button>
            </section>
          )}

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(300px,0.85fr)]">
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black text-slate-900">هاتووان و پێشنیاری سکواڵ</h3>
                  <p className="mt-1 text-[10px] text-slate-500">بەشداری ٢٨ ڕۆژی ڕابردوو، زنجیرەی یاری و WPI بپشکنە.</p>
                </div>
                <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-black text-emerald-900">
                  {comingSignups.length} / {selectedRound.targetSquadSize}
                </span>
              </div>

              {isAdmin && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={autoSelectSquad}
                    className="min-h-9 rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-black text-emerald-900 hover:bg-emerald-100"
                  >
                    هەڵبژاردنی زیرەکانەی سکواڵ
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

              <div className="mt-3 space-y-2">
                {signupsLoading && <p className="text-xs text-slate-500">وەڵامەکان دەخوێندرێنەوە...</p>}
                {playerSortedAttendees.length === 0 && !signupsLoading && (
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
                  return (
                    <article key={player.id} className={`rounded-xl border p-3 ${
                      selected ? 'border-emerald-300 bg-emerald-50/60' : 'border-slate-200 bg-white'
                    }`}>
                      <div className="flex flex-wrap items-center gap-2">
                        <PlayerAvatar name={player.name} src={player.avatar} size={40} className="h-10 w-10 rounded-full bg-slate-200 text-sm font-black text-slate-700" />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-black text-slate-900">{player.name}</span>
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] font-bold text-slate-600">
                              {AVAILABILITY_ROLE_LABELS[role]}
                            </span>
                            {selected && <span className="rounded-full bg-emerald-700 px-2 py-0.5 text-[9px] font-black text-white">سکواڵ</span>}
                            {isRestSuggested && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[9px] font-black text-amber-900">پێویستی بە پشوو هەیە</span>}
                            {isLowParticipation && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[9px] font-black text-sky-900">پێویستی بە کاتی یاری هەیە</span>}
                            {player.status === 'injured' && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[9px] font-black text-rose-900">بریندار</span>}
                          </div>
                          <p className="mt-1 text-[10px] text-slate-500">
                            یاری: {player.totalMatches} • ژمارەی پلە: #{player.rank} • ڕەیتینگ: {player.fairRating}
                            {' '}• ٢٨ ڕۆژ: {recent.lastFourWeeks} • زنجیرە: {recent.streak}
                          </p>
                        </div>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => toggleSelectedPlayer(player.id)}
                            className={`min-h-9 rounded-lg px-3 text-[10px] font-black ${
                              selected
                                ? 'border border-amber-300 bg-amber-50 text-amber-900'
                                : 'border border-emerald-300 bg-emerald-700 text-white'
                            }`}
                          >
                            {selected ? 'بۆ یەدەگ' : 'بۆ سکواڵ'}
                          </button>
                        )}
                      </div>
                      {isAdmin && (
                        <div className="mt-2 flex items-center gap-2 border-t border-slate-100 pt-2">
                          <span className="text-[9px] font-bold text-slate-400">چاککردنەوەی وەڵام:</span>
                          <select
                            aria-label={`چاککردنەوەی وەڵامی ${player.name}`}
                            value={entry.response}
                            onChange={(event) => void handleAdminCorrection(player.id, event.target.value as WeeklyAvailabilityResponse)}
                            className="min-h-8 rounded-lg border border-slate-200 bg-white px-2 text-[10px] font-bold text-slate-700"
                          >
                            {Object.entries(RESPONSE_LABELS).map(([response, label]) => (
                              <option key={response} value={response}>{label}</option>
                            ))}
                          </select>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>

            <div className="space-y-4">
              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-slate-900">سکواڵ و یەدەگ • هاوسەنگی پۆست</h3>
                  <span className="text-[10px] font-bold text-slate-500">{selectedIds.length}/{selectedRound.targetSquadSize}</span>
                </div>
                {selectedRound.squadAppliedAt && (
                  <p className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[10px] font-bold text-emerald-800">
                    سکواڵی پشتڕاستکراوە لە پێکهاتەی ٦v٦ پاشەکەوت کراوە.
                  </p>
                )}
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                    <p className="text-[10px] font-black text-emerald-900">هەڵبژێردراو</p>
                    <p className="mt-1 text-2xl font-black text-emerald-800">{selectedComing.length}</p>
                    <p className="mt-1 text-[9px] text-emerald-700">لە {selectedRound.targetSquadSize}</p>
                  </div>
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                    <p className="text-[10px] font-black text-amber-900">یەدەگ / چاوەڕوان</p>
                    <p className="mt-1 text-2xl font-black text-amber-800">{reserveComing.length}</p>
                    <p className="mt-1 text-[9px] text-amber-700">لە هاتووان</p>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {Object.entries(AVAILABILITY_ROLE_LABELS).filter(([role]) => role !== 'unknown').map(([role, label]) => (
                    <div key={role} className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-2 text-[10px]">
                      <span className="font-bold text-slate-600">{label}</span>
                      <span className={`font-black ${(positionCounts[role] || 0) < REQUIRED_ROLES[role] ? 'text-rose-700' : 'text-emerald-700'}`}>
                        {positionCounts[role] || 0} / {REQUIRED_ROLES[role]}
                      </span>
                    </div>
                  ))}
                </div>
                {roleWarnings.length > 0 && (
                  <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[10px] font-bold leading-5 text-amber-900">
                    ئاگاداری: ژمارەی ئەم پۆستانە کەمە: {roleWarnings.map(([role]) => AVAILABILITY_ROLE_LABELS[role]).join('، ')}.
                  </p>
                )}
                {selectedIds.length !== selectedRound.targetSquadSize && (
                  <p className="mt-2 text-[10px] font-bold text-rose-700">
                    بۆ تەواوکردنی سکواڵ {Math.max(0, selectedRound.targetSquadSize - selectedIds.length)} یاریزانی دیکە هەڵبژێرە.
                  </p>
                )}
                {isAdmin && (
                  <div className="mt-3 space-y-2">
                    <button
                      type="button"
                      onClick={() => onApplySquad(selectedRound)}
                      disabled={!lineupCanAcceptTarget || selectedIds.length !== selectedRound.targetSquadSize || selectedComing.length !== selectedRound.targetSquadSize}
                      className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-black text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <ShieldCheck className="h-4 w-4" />
                      {selectedRound.squadAppliedAt ? 'نوێکردنەوەی پێکهاتەی ٦v٦' : 'پشتڕاستکردنەوە و ناردنی سکواڵ بۆ پێکهاتەی ٦v٦'}
                    </button>
                    {!lineupCanAcceptTarget && (
                      <p className="text-[10px] text-amber-800">
                        پێکهاتەی ٦v٦ بۆ سکواڵی ژمارەیی جووتی ١٢ تا ٢٠ یاریزان ڕێکخراوە.
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => void copySquadAnnouncement()}
                      className="min-h-10 w-full rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-black text-amber-900 hover:bg-amber-100"
                    >
                      کۆپی پوختەی سکواڵ بۆ Messenger
                    </button>
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="text-xs font-black text-slate-800">یەدەگ / چاوەڕوان</h3>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {reserveComing.map((entry) => (
                    <span key={entry.playerId} className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-bold text-amber-900">
                      {playerMap.get(entry.playerId)?.name || 'یاریزان'}
                    </span>
                  ))}
                  {reserveComing.length === 0 && <span className="text-[10px] text-slate-400">یەدەگ نییە</span>}
                </div>
              </section>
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
