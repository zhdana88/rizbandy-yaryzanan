import React, {useEffect, useMemo, useRef, useState} from 'react';
import {CalendarDays, Crown, Download, Trophy} from 'lucide-react';
import {exportCanvasImageMobile, type ExportFileHandle} from '../utils/mobileExportHelper';
import type {MatchRecord, MonthlyPotmAward, Player, RankingConfig} from '../types';
import {formatPotmMonthLabel, getMonthlyPotmStandings} from '../utils/monthlyAwards';
import {PlayerAvatar} from './PlayerAvatar';

interface MonthlyAwardsSectionProps {
  players: Player[];
  matches: MatchRecord[];
  config: RankingConfig;
  awards: MonthlyPotmAward[];
  monthOptions: string[];
  selectedMonthKey: string;
  currentMonthKey: string;
  isAdmin: boolean;
  onMonthChange: (monthKey: string) => void;
  onCrownMonthlyChampion: (monthKey: string, playerId: string) => void;
}

function formatScore(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function hasRenderedCanvasContent(canvas: HTMLCanvasElement): boolean {
  if (canvas.width <= 0 || canvas.height <= 0) return false;
  const context = canvas.getContext('2d', {willReadFrequently: true});
  if (!context) return false;

  try {
    const imageData = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const colors = new Set<string>();
    let opaqueSamples = 0;
    let textLikeSamples = 0;
    const pixelCount = canvas.width * canvas.height;
    const sampleStride = Math.max(4, Math.floor(pixelCount / 20000) * 4);

    for (let offset = 0; offset < imageData.length; offset += sampleStride) {
      if (imageData[offset + 3] < 16) continue;
      opaqueSamples += 1;

      const red = imageData[offset];
      const green = imageData[offset + 1];
      const blue = imageData[offset + 2];
      colors.add(`${red >> 4}:${green >> 4}:${blue >> 4}`);
      if (red > 110 && green > 110 && blue > 110
        && Math.max(red, green, blue) - Math.min(red, green, blue) < 70) {
        textLikeSamples += 1;
      }
    }

    return opaqueSamples >= 100
      && colors.size >= 8
      && textLikeSamples >= 8;
  } catch {
    return false;
  }
}

function getSafeCaptureScale(element: HTMLElement): number {
  const bounds = element.getBoundingClientRect();
  const width = Math.max(1, Math.ceil(bounds.width));
  const height = Math.max(1, Math.ceil(bounds.height));
  const maxDimension = 8192;
  const maxPixelCount = 32_000_000;
  return Math.min(
    2,
    maxDimension / width,
    maxDimension / height,
    Math.sqrt(maxPixelCount / (width * height)),
  );
}

function isSafeCaptureImage(image: HTMLImageElement): boolean {
  if (!image.complete || image.naturalWidth <= 0) return false;

  try {
    const imageUrl = new URL(image.currentSrc || image.src, window.location.href);
    return imageUrl.protocol === 'data:'
      || imageUrl.protocol === 'blob:'
      || imageUrl.origin === window.location.origin
      || image.crossOrigin === 'anonymous';
  } catch {
    return false;
  }
}

function loadImage(src: string, useCors = false): Promise<HTMLImageElement | undefined> {
  return new Promise((resolve) => {
    const image = new Image();
    let settled = false;
    const finish = (loaded: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      resolve(loaded && image.naturalWidth > 0 ? image : undefined);
    };
    const timeout = window.setTimeout(() => finish(false), 6000);
    image.onload = () => finish(true);
    image.onerror = () => finish(false);
    if (useCors) {
      image.crossOrigin = 'anonymous';
      image.referrerPolicy = 'no-referrer';
    }
    image.src = src;
    if (image.complete) {
      window.queueMicrotask(() => finish(true));
    }
  });
}

function makeAvatarPlaceholder(label: string): string {
  const initial = (label.trim().slice(0, 1) || '?')
    .replace(/[<&>"]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fbbf24"/><stop offset="1" stop-color="#78350f"/></linearGradient></defs><rect width="128" height="128" rx="22" fill="#0f172a"/><circle cx="64" cy="64" r="52" fill="url(#g)" opacity=".25"/><text x="64" y="82" text-anchor="middle" fill="#fde68a" font-family="sans-serif" font-size="58" font-weight="700">${initial}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function needsCors(src: string): boolean {
  try {
    const url = new URL(src, window.location.href);
    return (url.protocol === 'http:' || url.protocol === 'https:')
      && url.origin !== window.location.origin;
  } catch {
    return false;
  }
}

async function prepareCaptureImages(root: HTMLElement): Promise<void> {
  const images = Array.from(root.querySelectorAll('img'));
  await Promise.all(images.map(async (image) => {
    const src = image.currentSrc || image.src;
    let isLocalOrInline = false;
    try {
      const url = new URL(src, window.location.href);
      isLocalOrInline = url.protocol === 'data:'
        || url.protocol === 'blob:'
        || url.origin === window.location.origin;
    } catch {
      isLocalOrInline = false;
    }

    if (isLocalOrInline) {
      if (!image.complete || image.naturalWidth <= 0) {
        const loaded = await loadImage(src);
        if (loaded) {
          image.src = src;
        } else {
          image.src = makeAvatarPlaceholder(image.alt || image.parentElement?.textContent || '');
        }
      }
      return;
    }

    const corsImage = await loadImage(src, true);
    if (!corsImage) {
      image.crossOrigin = null;
      image.src = makeAvatarPlaceholder(image.alt || image.parentElement?.textContent || '');
      return;
    }

    image.crossOrigin = 'anonymous';
    image.src = '';
    image.src = src;
    await loadImage(src, true);
  }));
}

function stripUnsupportedCaptureEffects(root: HTMLElement): void {
  [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))].forEach((element) => {
    element.style.setProperty('filter', 'none', 'important');
    element.style.setProperty('backdrop-filter', 'none', 'important');
    element.style.setProperty('-webkit-backdrop-filter', 'none', 'important');
    element.style.setProperty('text-shadow', 'none', 'important');
  });
}

async function waitForCaptureAssets(root: HTMLElement): Promise<void> {
  try {
    await document.fonts?.ready;
  } catch (error) {
    console.warn('POTM export could not wait for web fonts; using browser fallback fonts.', error);
  }

  await Promise.all(Array.from(root.querySelectorAll('img')).map((image) => (
    new Promise<void>((resolve) => {
      if (image.complete) {
        resolve();
        return;
      }
      const finish = () => {
        window.clearTimeout(timeout);
        image.removeEventListener('load', finish);
        image.removeEventListener('error', finish);
        resolve();
      };
      const timeout = window.setTimeout(finish, 6000);
      image.addEventListener('load', finish, {once: true});
      image.addEventListener('error', finish, {once: true});
    })
  )));
}

function roundRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.quadraticCurveTo(x + width, y, x + width, y + r);
  context.lineTo(x + width, y + height - r);
  context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  context.lineTo(x + r, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - r);
  context.lineTo(x, y + r);
  context.quadraticCurveTo(x, y, x + r, y);
  context.closePath();
}

interface PotmPosterDetails {
  playerName: string;
  avatar?: string;
  monthLabel: string;
  isOfficial: boolean;
  hasChampion: boolean;
  matches: number;
  performancePoints: number;
  totalScore: number;
}

async function drawPotmPosterCanvas(details: PotmPosterDetails): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  canvas.width = 1600;
  canvas.height = 900;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('POTM_POSTER_UNAVAILABLE');

  const background = context.createLinearGradient(0, 0, 1600, 900);
  background.addColorStop(0, '#111827');
  background.addColorStop(0.55, '#07111f');
  background.addColorStop(1, '#020617');
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);

  roundRect(context, 34, 34, 1532, 832, 42);
  context.strokeStyle = 'rgba(251,191,36,.75)';
  context.lineWidth = 3;
  context.stroke();
  context.fillStyle = 'rgba(251,191,36,.07)';
  context.beginPath();
  context.arc(1460, 110, 260, 0, Math.PI * 2);
  context.fill();

  context.direction = 'rtl';
  context.textAlign = 'right';
  context.fillStyle = '#fbbf24';
  context.font = '900 30px sans-serif';
  context.fillText('Monthly Awards / POTM', 1450, 108);
  context.fillStyle = '#cbd5e1';
  context.font = '700 24px sans-serif';
  context.fillText('باشترین یاریزانی مانگانە', 1450, 151);
  context.fillStyle = '#fde68a';
  context.font = '700 22px sans-serif';
  context.fillText(details.monthLabel, 1450, 197);

  const trophyGradient = context.createLinearGradient(110, 180, 320, 470);
  trophyGradient.addColorStop(0, '#fef3c7');
  trophyGradient.addColorStop(0.48, '#fbbf24');
  trophyGradient.addColorStop(1, '#b45309');
  context.fillStyle = trophyGradient;
  context.beginPath();
  context.moveTo(130, 245);
  context.lineTo(310, 245);
  context.lineTo(292, 345);
  context.quadraticCurveTo(278, 405, 220, 420);
  context.quadraticCurveTo(162, 405, 148, 345);
  context.closePath();
  context.fill();
  context.strokeStyle = '#fcd34d';
  context.lineWidth = 18;
  context.beginPath();
  context.arc(126, 300, 45, -Math.PI / 2, Math.PI / 2);
  context.stroke();
  context.beginPath();
  context.arc(314, 300, 45, Math.PI / 2, -Math.PI / 2);
  context.stroke();
  context.fillRect(202, 418, 36, 76);
  roundRect(context, 160, 488, 120, 26, 10);
  context.fill();

  const avatarX = 1340;
  const avatarY = 410;
  const avatarRadius = 108;
  const avatar = details.avatar
    ? await loadImage(details.avatar, needsCors(details.avatar))
    : undefined;
  context.save();
  context.beginPath();
  context.arc(avatarX, avatarY, avatarRadius, 0, Math.PI * 2);
  context.clip();
  context.fillStyle = '#0f172a';
  context.fillRect(avatarX - avatarRadius, avatarY - avatarRadius, avatarRadius * 2, avatarRadius * 2);
  if (avatar) {
    context.drawImage(avatar, avatarX - avatarRadius, avatarY - avatarRadius, avatarRadius * 2, avatarRadius * 2);
  } else {
    const initials = details.playerName.trim().slice(0, 1) || '?';
    context.fillStyle = '#fbbf24';
    context.font = '900 100px sans-serif';
    context.textAlign = 'center';
    context.direction = 'rtl';
    context.fillText(initials, avatarX, avatarY + 34);
  }
  context.restore();
  context.beginPath();
  context.arc(avatarX, avatarY, avatarRadius + 6, 0, Math.PI * 2);
  context.strokeStyle = '#fbbf24';
  context.lineWidth = 8;
  context.stroke();

  context.direction = 'rtl';
  context.textAlign = 'right';
  context.fillStyle = '#fbbf24';
  context.font = '900 24px sans-serif';
  context.fillText(
    details.hasChampion ? (details.isOfficial ? 'POTM CHAMPION' : 'MONTHLY LEADER') : 'POTM AWARD',
    1190,
    337,
  );
  context.fillStyle = '#ffffff';
  context.font = '900 66px sans-serif';
  context.fillText(details.playerName, 1190, 440, 900);
  context.fillStyle = '#cbd5e1';
  context.font = '600 23px sans-serif';
  context.fillText(
    details.hasChampion ? 'باشترین یاریزانی مانگ' : 'بۆ ئەم مانگە یارییەکی تۆمارکراو نییە',
    1190,
    493,
  );

  const statCards = [
    {label: 'یاری', value: String(details.matches)},
    {label: 'WPIی مانگ', value: formatScore(details.performancePoints)},
    {label: 'کۆی خاڵ', value: formatScore(details.totalScore)},
  ];
  statCards.forEach((stat, index) => {
    const x = 90 + index * 480;
    const y = 650;
    roundRect(context, x, y, 440, 140, 22);
    context.fillStyle = index === 2 ? 'rgba(16,185,129,.15)' : 'rgba(255,255,255,.07)';
    context.fill();
    context.strokeStyle = index === 2 ? 'rgba(52,211,153,.6)' : 'rgba(255,255,255,.15)';
    context.lineWidth = 2;
    context.stroke();
    context.direction = 'rtl';
    context.textAlign = 'center';
    context.fillStyle = '#cbd5e1';
    context.font = '700 22px sans-serif';
    context.fillText(stat.label, x + 220, y + 48);
    context.fillStyle = index === 2 ? '#a7f3d0' : '#ffffff';
    context.font = '900 42px sans-serif';
    context.fillText(stat.value, x + 220, y + 104);
  });

  return canvas;
}

export const MonthlyAwardsSection: React.FC<MonthlyAwardsSectionProps> = ({
  players,
  matches,
  config,
  awards,
  monthOptions,
  selectedMonthKey,
  currentMonthKey,
  isAdmin,
  onMonthChange,
  onCrownMonthlyChampion,
}) => {
  const standings = useMemo(
    () => getMonthlyPotmStandings(players, matches, selectedMonthKey, config),
    [players, matches, selectedMonthKey, config],
  );
  const monthAwards = awards.filter((entry) => entry.monthKey === selectedMonthKey);
  const manualAward = monthAwards.find((entry) => entry.source === 'admin');
  const automaticAward = monthAwards.find((entry) => entry.source === 'automatic');
  const leader = standings[0];
  const normalizedPlayerId = (id: string) => id.trim();
  const awardedPlayerId = manualAward ? normalizedPlayerId(manualAward.playerId) : undefined;
  const awardedStanding = awardedPlayerId
    ? standings.find((entry) => normalizedPlayerId(entry.player.id) === awardedPlayerId)
    : undefined;
  const isManualAward = Boolean(manualAward && awardedStanding);
  const champion = isManualAward ? awardedStanding : leader;
  const championMasterPlayer = champion
    ? players.find((player) => normalizedPlayerId(player.id) === normalizedPlayerId(champion.player.id))
    : undefined;
  const championPlayer = champion && championMasterPlayer
    ? {
      ...championMasterPlayer,
      ...champion.player,
      name: championMasterPlayer.name,
      avatar: championMasterPlayer.avatar,
    }
    : champion
      ? champion.player
      : undefined;
  const award = isManualAward
    ? manualAward
    : automaticAward && leader
      && normalizedPlayerId(automaticAward.playerId) === normalizedPlayerId(leader.player.id)
      ? automaticAward
      : undefined;
  const isOfficial = Boolean(award) || (selectedMonthKey < currentMonthKey && Boolean(champion));
  const playerName = championPlayer?.name;
  const exportTargetRef = useRef<HTMLElement | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState('');
  const [selectedChampionId, setSelectedChampionId] = useState('');

  useEffect(() => {
    setSelectedChampionId(champion?.player.id ?? '');
  }, [selectedMonthKey, champion?.player.id]);

  const handleExportImage = async () => {
    if (!isAdmin) return;
    const exportTarget = exportTargetRef.current;
    if (!exportTarget) {
      setExportStatus('نەتوانرا بەشی خەڵاتی مانگانە بخوێندرێتەوە.');
      return;
    }

    const safeMonthKey = selectedMonthKey.replace(/[^a-zA-Z0-9-]/g, '');
    const fileName = `potm-awards-${safeMonthKey}.jpg`;
    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    const isInAppBrowser = /FBAN|FBAV|Messenger|Instagram|Line\//i.test(navigator.userAgent);
    const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    const supportsDownload = 'download' in document.createElement('a');
    const captureScale = getSafeCaptureScale(exportTarget);
    let saveFileHandle: Promise<ExportFileHandle> | undefined;
    if (!isMobile) {
      const savePickerWindow = window as Window & {
        showSaveFilePicker?: (options: {
          suggestedName: string;
          types: Array<{description: string; accept: Record<string, string[]>}>;
        }) => Promise<ExportFileHandle>;
      };
      if (savePickerWindow.showSaveFilePicker) {
        try {
          saveFileHandle = savePickerWindow.showSaveFilePicker({
            suggestedName: fileName,
            types: [{description: 'JPEG image', accept: {'image/jpeg': ['.jpg']}}],
          });
        } catch (error) {
          console.warn('Could not open the save-file picker; using browser download.', error);
        }
      }
    }

    let fallbackWindow: Window | null = null;
    setIsExporting(true);
    setExportStatus('ئامادەکردنی وێنەکە...');
    let failureStage: 'capture' | 'validation' | 'download' = 'capture';
    let keepFallbackOpen = false;
    try {
      if (saveFileHandle) {
        await saveFileHandle;
      }

      if (isMobile && (isInAppBrowser || isIOS || !supportsDownload)) {
        fallbackWindow = window.open('', '_blank');
        if (fallbackWindow) {
          fallbackWindow.document.body.textContent = 'ئامادەکردنی وێنەکە...';
        }
      }

      await waitForCaptureAssets(exportTarget);
      const captureAttempts: Array<{name: string; capture: () => Promise<HTMLCanvasElement>}> = [
        {
          name: 'html2canvas',
          capture: async () => {
            const html2canvas = (await import('html2canvas')).default;
            return html2canvas(exportTarget, {
              backgroundColor: '#020617',
              allowTaint: false,
              imageTimeout: 8000,
              ignoreElements: (element) => element.getAttribute('data-html2canvas-ignore') === 'true',
              onclone: async (_document, clonedTarget) => {
                stripUnsupportedCaptureEffects(clonedTarget);
                await prepareCaptureImages(clonedTarget);
              },
              scale: captureScale,
              useCORS: true,
            });
          },
        },
        {
          name: 'html-to-image',
          capture: async () => {
            const {toCanvas} = await import('html-to-image');
            return toCanvas(exportTarget, {
              backgroundColor: '#020617',
              cacheBust: true,
              pixelRatio: captureScale,
              imagePlaceholder: makeAvatarPlaceholder(championPlayer?.name || ''),
              filter: (element) => {
                if (element.dataset.html2canvasIgnore === 'true') return false;
                return !(element instanceof HTMLImageElement) || isSafeCaptureImage(element);
              },
            });
          },
        },
        {
          name: 'dedicated-potm-poster',
          capture: () => drawPotmPosterCanvas({
            playerName: championPlayer?.name || 'هێشتا براوە دیاری نەکراوە',
            avatar: championPlayer?.avatar,
            monthLabel: formatPotmMonthLabel(selectedMonthKey),
            isOfficial,
            hasChampion: Boolean(championPlayer),
            matches: champion?.player.totalMatches ?? 0,
            performancePoints: champion?.performancePoints ?? 0,
            totalScore: champion?.totalMonthlyScore ?? 0,
          }),
        },
      ];

      const captureErrors: unknown[] = [];
      let completed = false;
      for (const attempt of captureAttempts) {
        try {
          failureStage = 'capture';
          const canvas = await attempt.capture();
          if (!hasRenderedCanvasContent(canvas)) {
            throw new Error('POTM_CAPTURE_EMPTY');
          }

          failureStage = 'validation';
          const imageDataUrl = canvas.toDataURL('image/jpeg', 0.96);
          if (!imageDataUrl.startsWith('data:image/jpeg;base64,')) {
            throw new Error('POTM_JPEG_INVALID');
          }

          failureStage = 'download';
          const result = await exportCanvasImageMobile({
            canvasOrDataUrl: imageDataUrl,
            fileName,
            title: `Monthly Awards / POTM - ${formatPotmMonthLabel(selectedMonthKey)}`,
            text: 'وێنەی خەڵاتی باشترین یاریزانی مانگانە',
            action: 'download',
            fallbackWindow,
            saveFileHandle,
          });
          if (result.success) {
            keepFallbackOpen = result.method === 'window';
            setExportStatus(keepFallbackOpen
              ? 'وێنەکە لە پەنجەرەیەکی نوێ کراوەتەوە؛ ڕایگرە بۆ پاشەکەوتکردن.'
              : 'وێنەکە بە سەرکەوتوویی دابەزێنرا.');
            completed = true;
            break;
          }
          if (String(result.error).startsWith('INVALID_IMAGE:')) {
            throw new Error('POTM_JPEG_INVALID');
          }
          if (result.error instanceof DOMException && result.error.name === 'AbortError') {
            throw result.error;
          }
          throw new Error(String(result.error || 'POTM image download failed.'));
        } catch (attemptError) {
          if (attemptError instanceof DOMException && attemptError.name === 'AbortError') {
            throw attemptError;
          }
          captureErrors.push(attemptError);
          console.warn(`POTM export attempt failed (${attempt.name}); trying next fallback.`, attemptError);
          if (failureStage === 'download' && !(attemptError instanceof Error
            && (attemptError.message === 'POTM_JPEG_INVALID' || attemptError.message === 'POTM_CAPTURE_EMPTY'))) {
            throw attemptError;
          }
        }
      }

      if (!completed) {
        console.error('All POTM image generation strategies failed:', captureErrors);
        throw new Error('POTM_ALL_CAPTURE_FAILED');
      }
    } catch (error) {
      console.error('Failed to export POTM awards image:', error);
      setExportStatus(error instanceof DOMException && error.name === 'AbortError'
        ? 'داگرتنی وێنە پاشگەزبووەوە.'
        : error instanceof Error && (
          error.message === 'POTM_CAPTURE_EMPTY'
          || error.message === 'POTM_JPEG_INVALID'
          || error.message === 'POTM_ALL_CAPTURE_FAILED'
        )
        ? 'نەتوانرا وێنەیەکی دروست و بەتاڵ‌نەبوو بۆ خەڵاتی مانگانە دروست بکرێت؛ هیچ فایلێک دابەزێنرا.'
        : failureStage === 'capture'
        ? 'نەتوانرا وێنەی خەڵاتەکان دروست بکرێت؛ تکایە دووبارە هەوڵ بدەوە.'
        : 'وێنەکە دروست کرا، بەڵام داگرتن سەرکەوتوو نەبوو؛ تکایە دووبارە هەوڵ بدەوە.');
    } finally {
      if (!keepFallbackOpen && fallbackWindow && !fallbackWindow.closed) {
        fallbackWindow.close();
      }
      setIsExporting(false);
    }
  };

  return (
    <section
      ref={exportTargetRef}
      dir="rtl"
      aria-label="Player of the Month awards"
      className="relative my-5 overflow-hidden rounded-3xl border border-amber-300/50 bg-[radial-gradient(ellipse_at_top,rgba(251,191,36,0.16),transparent_58%),linear-gradient(135deg,#0f172a,#020617_72%)] p-4 shadow-[0_12px_36px_rgba(15,23,42,0.18)] sm:p-5"
    >
      <div className="pointer-events-none absolute -right-4 -top-8 text-8xl text-amber-300/[0.07]">♛</div>
      <div className="relative">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-amber-300">
              <Trophy className="h-5 w-5 shrink-0" />
              <h2 className="text-sm font-black sm:text-base">Monthly Awards / POTM</h2>
            </div>
            <p className="mt-1 text-xs font-bold text-slate-300">باشترین یاریزانی مانگانە</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex min-w-0 items-center gap-2 text-xs font-bold text-slate-300">
              <CalendarDays className="h-4 w-4 shrink-0 text-amber-300" />
              <span className="sr-only">مانگی خەڵاتی POTM</span>
              <select
                aria-label="مانگی خەڵاتی POTM"
                value={selectedMonthKey}
                onChange={(event) => onMonthChange(event.target.value)}
                className="min-h-10 max-w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs text-white"
              >
                {monthOptions.map((monthKey) => (
                  <option key={monthKey} value={monthKey}>{formatPotmMonthLabel(monthKey)}</option>
                ))}
              </select>
            </label>
            {isAdmin && (
              <button
                type="button"
                data-html2canvas-ignore="true"
                onClick={handleExportImage}
                disabled={isExporting}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-amber-300/50 bg-amber-300 px-3 py-2 text-xs font-black text-slate-950 shadow-lg shadow-amber-500/10 transition hover:bg-amber-200 disabled:cursor-wait disabled:opacity-70"
              >
                <Download className="h-4 w-4" />
                <span>{isExporting ? 'ئامادەکردنی وێنە...' : 'داگرتنی وێنە (JPEG)'}</span>
              </button>
            )}
          </div>
        </div>
        {isAdmin && exportStatus && (
          <p
            data-html2canvas-ignore="true"
            className="mt-2 text-xs font-bold text-amber-200"
            role="status"
          >
            {exportStatus}
          </p>
        )}

        {playerName && championPlayer ? (
          <div className={`mt-4 rounded-2xl border p-3 sm:p-4 ${
            isOfficial
              ? 'border-amber-300/50 bg-gradient-to-r from-amber-400/15 via-slate-950/90 to-slate-950 shadow-[0_0_26px_rgba(251,191,36,0.1)]'
              : 'border-emerald-400/30 bg-slate-950/70'
          }`}>
            <div className="flex flex-wrap items-center gap-3">
              {championPlayer && (
                <div className="relative shrink-0 rounded-2xl bg-gradient-to-br from-amber-200 via-amber-500 to-yellow-800 p-0.5 shadow-[0_0_20px_rgba(251,191,36,0.2)]">
                  <PlayerAvatar
                    name={championPlayer.name}
                    src={championPlayer.avatar}
                    crossOrigin="anonymous"
                    size={64}
                    fallbackText={championPlayer.name.slice(0, 1)}
                    className="h-16 w-16 rounded-[14px] bg-slate-900 text-lg font-black text-amber-200"
                  />
                  <span className="absolute -bottom-2 -left-2 flex h-7 w-7 items-center justify-center rounded-full border border-amber-300 bg-slate-950 text-amber-300 shadow-lg">
                    <Crown className="h-4 w-4" />
                  </span>
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/40 bg-amber-300/10 px-2 py-1 text-[10px] font-black text-amber-200">
                    <Trophy className="h-3 w-3" />
                    {isOfficial ? 'POTM CHAMPION' : 'MONTHLY LEADER'}
                  </span>
                  <span className="text-[10px] font-bold text-slate-400">{formatPotmMonthLabel(selectedMonthKey)}</span>
                </div>
                <h3 className="mt-1 break-words text-base font-black text-white sm:text-lg">{playerName}</h3>
                {champion && (
                  <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    <span className="rounded-lg border border-white/10 bg-white/5 px-2 py-1.5 text-[10px] text-slate-200">
                      یاری: <b className="text-white">{champion.player.totalMatches}</b>
                    </span>
                    <span className="rounded-lg border border-white/10 bg-white/5 px-2 py-1.5 text-[10px] text-slate-200">
                      WPIی مانگ: <b className="text-white">{formatScore(champion.performancePoints)}</b>
                    </span>
                    <span className="rounded-lg border border-emerald-300/20 bg-emerald-300/10 px-2 py-1.5 text-[10px] text-emerald-100">
                      کۆی خاڵ: <b>{formatScore(champion.totalMonthlyScore)}</b>
                    </span>
                  </div>
                )}
                {award && (
                  <p className="mt-2 text-[10px] text-slate-400">
                    {award.source === 'admin' ? 'بەڕێوەبەر تاجی کردووە' : 'بە شێوەی ئۆتۆماتیکی تاجی کراوە'}
                  </p>
                )}
              </div>
              {isAdmin && standings.length > 0 && (
                <div
                  data-html2canvas-ignore="true"
                  className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row"
                >
                  <label className="sr-only" htmlFor="potm-champion-select">هەڵبژاردنی براوەی مانگ</label>
                  <select
                    id="potm-champion-select"
                    aria-label="هەڵبژاردنی براوەی مانگ"
                    value={selectedChampionId}
                    onChange={(event) => setSelectedChampionId(event.target.value)}
                    className="min-h-11 min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs text-white sm:max-w-52"
                  >
                    {standings.map((standing) => (
                      <option key={standing.player.id} value={standing.player.id}>
                        {standing.player.name} • {formatScore(standing.totalMonthlyScore)} خاڵ
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => onCrownMonthlyChampion(selectedMonthKey, selectedChampionId)}
                    disabled={!selectedChampionId || (isManualAward && selectedChampionId === champion?.player.id)}
                    className="min-h-11 w-full rounded-xl border border-amber-300/50 bg-amber-300 px-3 py-2 text-xs font-black text-slate-950 shadow-lg shadow-amber-500/10 transition hover:bg-amber-200 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
                  >
                    {manualAward ? 'نوێکردنەوەی براوە' : 'تاجدانانی باشترین یاریزانی مانگ'}
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <p className="mt-4 rounded-xl border border-slate-700 bg-slate-950/70 p-3 text-xs text-slate-300">
            بۆ ئەم مانگە یارییەکی تۆمارکراو نییە؛ کاتێک یاری زیاد بکرێت خەڵاتی مانگانە لێرە دەردەکەوێت.
          </p>
        )}

        {standings.length > 0 && (
          <div className="mt-3 overflow-hidden rounded-xl border border-slate-700/80">
            <div className="grid grid-cols-[minmax(0,1.4fr)_0.7fr_0.8fr] gap-2 bg-slate-900/90 px-3 py-2 text-[9px] font-black text-slate-400 sm:text-[10px]">
              <span>ڕیزبەندی</span>
              <span className="text-center">یاری</span>
              <span className="text-center">خاڵی کۆ</span>
            </div>
            {standings.slice(0, 5).map((standing, index) => (
              <div
                key={standing.player.id}
                className={`grid grid-cols-[minmax(0,1.4fr)_0.7fr_0.8fr] items-center gap-2 border-t border-slate-800 px-3 py-2 text-[10px] ${
                  index === 0 ? 'bg-amber-300/[0.08] text-white' : 'bg-slate-950/60 text-slate-300'
                }`}
              >
                <span className="min-w-0 truncate font-bold">
                  {index === 0 && <Crown className="mr-1 inline h-3 w-3 text-amber-300" />}
                  {standing.player.name}
                </span>
                <span className="text-center">{standing.player.totalMatches}</span>
                <span className="text-center font-black">{formatScore(standing.totalMonthlyScore)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
