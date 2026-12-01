import React from 'react';
import { 
  Trophy, 
  Award, 
  Flame, 
  AlertTriangle, 
  MoreVertical, 
  Edit3, 
  Trash2, 
  Plus, 
  TrendingUp, 
  Minus,
  Sparkles,
  User,
  Crown,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import { ComputedPlayerStats, RankingConfig } from '../types';
import { SilverStarTrophy, BronzeMedalTrophy, TapiroDoroTrophy } from './Trophies';
import { PlayerAvatar } from './PlayerAvatar';

interface RankingTableProps {
  players: ComputedPlayerStats[];
  totalPlayerCount: number;
  config: RankingConfig;
  isAdmin: boolean;
  allowManualOrdering: boolean;
  onSelectPlayer: (player: ComputedPlayerStats) => void;
  onEditPlayer: (player: ComputedPlayerStats) => void;
  onDeletePlayer: (id: string, name: string) => void;
  onQuickUpdate: (id: string, type: 'win' | 'draw' | 'loss', delta: number) => void;
  onMovePlayer: (id: string, direction: 'up' | 'down') => void;
}

const RankingTableComponent: React.FC<RankingTableProps> = ({
  players,
  totalPlayerCount,
  config,
  isAdmin,
  allowManualOrdering,
  onSelectPlayer,
  onEditPlayer,
  onDeletePlayer,
  onQuickUpdate,
  onMovePlayer,
}) => {
  if (players.length === 0) {
    return (
      <div className="rounded-2xl bg-slate-900/60 border border-slate-800 p-12 text-center text-slate-400">
        <User className="w-12 h-12 mx-auto text-slate-600 mb-3" />
        <p className="text-base font-semibold text-slate-300">هیچ یاریزانێک نەدۆزرایەوە</p>
        <p className="text-xs text-slate-500 mt-1">تکایە گەڕانەکەت بگۆڕە یان یاریزانی نوێ زیاد بکە</p>
      </div>
    );
  }

  const firstUnrankedIndex = players.findIndex((player) => player.totalMatches === 0);

  const getPositionLabel = (pos?: string) => {
    switch (pos) {
      case 'forward': return 'هێرشبەر';
      case 'midfield': return 'ناوەڕاست';
      case 'defender': return 'بەرگریکار';
      case 'goalkeeper': return 'گۆڵپارێز';
      default: return 'یاریزان';
    }
  };

  const getTierBadge = (player: ComputedPlayerStats) => {
    const isFirst = player.mvpRank === 1;
    const isSecond = player.mvpRank === 2;
    const isThird = player.mvpRank === 3;
    const isLastPlace = player.isTapiro;

    if (player.totalMatches === 0) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
          بێ یاری لەم ماوەیەدا
        </span>
      );
    }

    if (isLastPlace) {
      return (
        <span
        title={`Shrunk win rate score: ${player.bottomFairScore}`}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-black bg-gradient-to-r from-orange-200 to-amber-100 text-orange-950 border border-orange-400 shadow-xs"
        >
          <span>🐗</span>
          بەرازی زێڕین
        </span>
      );
    }
    if (isFirst) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-black bg-gradient-to-r from-amber-200 to-yellow-100 text-amber-900 border border-amber-400 shadow-xs">
          <Crown className="w-3 h-3 text-amber-600 fill-amber-500" />
          باڵۆن دۆر 🏆
        </span>
      );
    }
    if (isSecond) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-black bg-gradient-to-r from-slate-200 to-slate-100 text-slate-800 border border-slate-300 shadow-xs">
          <span>🥈</span>
          ئەستێرەی زیوین
        </span>
      );
    }
    if (isThird) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
          <span>🥉</span>
          پلەی سێیەم
        </span>
      );
    }
    if (player.tier === 'danger') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-300">
          <AlertTriangle className="w-3 h-3 text-rose-600" />
          مەترسی
        </span>
      );
    }
    if (player.tier === 'top' || (player.rank > 0 && player.rank <= 6)) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-300">
          <Award className="w-3 h-3 text-emerald-600" />
          پێشەنگ
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
        ناوەڕاست
      </span>
    );
  };

  return (
    <div className="rounded-2xl bg-white border border-slate-200 shadow-md mb-6">
      <div className="isolate overflow-x-auto overscroll-x-contain touch-pan-x-y rounded-2xl">
        <table className="w-full min-w-max text-right border-separate border-spacing-0">
          
          {/* Table Header */}
          <thead>
            <tr className="bg-slate-50 text-slate-700 text-xs font-bold border-b-2 border-slate-200 uppercase tracking-wider select-none divide-x divide-x-reverse divide-slate-200">
              <th className="sticky right-0 z-40 py-3.5 px-3 text-center w-16 bg-slate-50 bg-clip-padding">پلە</th>
              <th className="sticky right-16 z-30 py-3.5 px-4 min-w-[230px] bg-slate-100 bg-clip-padding text-slate-900 border-x border-slate-200 font-extrabold">ناوی یاریزان و خەڵاتەکان</th>
              <th className="py-3.5 px-2 text-center w-14 text-emerald-700 font-bold" title="بردنەوە (٣ خاڵ)">ب (W)</th>
              <th className="py-3.5 px-2 text-center w-14 text-slate-600 font-bold" title="یەکسانبوون (١ خاڵ)">ی (D)</th>
              <th className="py-3.5 px-2 text-center w-14 text-rose-600 font-bold" title="دۆڕان (٠ خاڵ)">د (L)</th>
              <th className="py-3.5 px-2 text-center min-w-[75px] text-slate-700" title="کۆی گشتی یارییەکان (لەگەڵ پۆینتی بۆنۆسی بەشداری)">
                <span>یارییەکان</span>
                <span className="block text-[10px] text-amber-600 font-bold">+{config.matchBonusPoints ?? 0.1} خ/یاری</span>
              </th>
              <th className="py-3.5 px-2 text-center min-w-[75px] text-amber-700 font-black bg-amber-50/60 border-x border-amber-100" title="کۆی گشتی خاڵەکان (خاڵی بنەڕەت + پۆینتی بەشداریکردنی یارییەکان)">
                <span>کۆی خاڵ</span>
              </th>
              <th className="py-3.5 px-3 text-center min-w-[100px] text-slate-700" title="ڕێژەی سەرکەوتن بەپێی خاڵی بەدەستهاتوو">
                ڕێژەی بردنەوە
              </th>
              <th className="py-3.5 px-3 text-center min-w-[110px] bg-emerald-50 text-emerald-800 font-black border-x border-emerald-200" title="نمرەی WPI (ڕێژەی سەرکەوتن + بۆنۆسی ئەزموون و یارییەکان)">
                WPI (خام)
              </th>
              <th className="py-3.5 px-3 text-center min-w-[115px] bg-teal-50 text-teal-800 font-black border-x border-teal-200" title="WPI × min(1, √(یاری ÷ 10))">
                WPI بە پێی بەشداری
              </th>
              <th className="py-3.5 px-3 text-center min-w-[120px] text-slate-700">ڕێتینگ (لە ١٠)</th>
              <th className="py-3.5 px-3 text-center min-w-[125px]">خەڵات و ئاست</th>
              {isAdmin && <th className="py-3.5 px-3 text-center min-w-[190px]">ڕیزبەندی و دەستکاری خێرا</th>}
            </tr>
          </thead>

          {/* Table Body with explicit high-contrast horizontal dividers */}
          <tbody className="divide-y-2 divide-slate-200 text-xs sm:text-sm">
            {players.map((player, idx) => {
              const isFirst = player.rank === 1;
              const isSecond = player.rank === 2;
              const isThird = player.rank === 3;
              const isUnranked = player.totalMatches === 0;
              const isMvp = player.mvpRank === 1;
              const isMvpSecond = player.mvpRank === 2;
              const isElite = player.rank >= 4 && player.rank <= 6;
              const isLastPlace = player.isTapiro;
              const isDanger = player.tier === 'danger' && !isLastPlace;

              // Compute distinct row background and border styles
              const rowClass = isLastPlace
                ? 'bg-orange-50 hover:bg-orange-100 border-b-2 border-orange-400'
                : isDanger
                ? 'bg-rose-50 hover:bg-rose-100 border-b-2 border-rose-300'
                : isFirst
                ? 'bg-amber-50 hover:bg-amber-100 border-b-2 border-amber-300'
                : isSecond
                ? 'bg-emerald-50 hover:bg-emerald-100 border-b-2 border-emerald-300'
                : isThird
                ? 'bg-amber-50 hover:bg-amber-100 border-b-2 border-amber-200'
                : isElite
                ? 'bg-teal-50 hover:bg-teal-100 border-b border-teal-200'
                : idx % 2 === 1
                ? 'bg-slate-50 hover:bg-slate-100 border-b border-slate-300'
                : 'bg-white hover:bg-slate-50 border-b border-slate-300';
              const stickyCellBackground = isLastPlace
                ? 'bg-orange-50 group-hover:bg-orange-100'
                : isDanger
                ? 'bg-rose-50 group-hover:bg-rose-100'
                : isFirst
                ? 'bg-amber-50 group-hover:bg-amber-100'
                : isSecond
                ? 'bg-emerald-50 group-hover:bg-emerald-100'
                : isThird
                ? 'bg-amber-50 group-hover:bg-amber-100'
                : isElite
                ? 'bg-teal-50 group-hover:bg-teal-100'
                : idx % 2 === 1
                ? 'bg-slate-50 group-hover:bg-slate-100'
                : 'bg-white group-hover:bg-slate-50';

              return (
                <React.Fragment key={player.id}>
                  {idx === firstUnrankedIndex && (
                    <tr className="bg-slate-100 border-y border-slate-300">
                      <td colSpan={isAdmin ? 13 : 12} className="px-4 py-2 text-xs font-bold text-slate-600">
                        Unranked — بێ یاری لەم ماوەیەدا
                      </td>
                    </tr>
                  )}
                  <tr
                    className={`group divide-x divide-x-reverse divide-slate-200/90 ${rowClass}`}
                  >
                  
                  {/* Rank Number & Mini Trophy Display */}
                  <td className={`sticky right-0 z-40 w-16 min-w-16 py-3.5 px-2 text-center font-display font-bold border-l border-slate-200 bg-clip-padding ${stickyCellBackground}`}>
                    {isUnranked ? (
                      <span className="text-xs font-bold text-slate-500">—</span>
                    ) : isLastPlace ? (
                      <div className="flex flex-col items-center justify-center gap-0.5">
                        <TapiroDoroTrophy size={26} glow={false} />
                        <span className="text-[10px] font-black text-orange-900">#{player.rank}</span>
                      </div>
                    ) : isFirst ? (
                      <div className="flex flex-col items-center justify-center gap-0.5">
                        <Trophy className="w-6 h-6 text-amber-600" />
                        <span className="text-[10px] font-black text-amber-800">#1</span>
                      </div>
                    ) : isSecond ? (
                      <div className="flex flex-col items-center justify-center gap-0.5">
                        <SilverStarTrophy size={24} glow={false} />
                        <span className="text-[10px] font-black text-slate-700">#2</span>
                      </div>
                    ) : isThird ? (
                      <div className="flex flex-col items-center justify-center gap-0.5">
                        <BronzeMedalTrophy size={22} glow={false} />
                        <span className="text-[10px] font-black text-amber-800">#3</span>
                      </div>
                    ) : isElite ? (
                      <div className="flex flex-col items-center justify-center">
                        <span className="w-6 h-6 rounded-full bg-teal-100 text-teal-800 border border-teal-300 flex items-center justify-center text-xs font-black shadow-2xs">
                          {player.rank}
                        </span>
                      </div>
                    ) : isDanger ? (
                      <div className="flex flex-col items-center justify-center">
                        <span className="w-6 h-6 rounded-full bg-rose-100 text-rose-800 border border-rose-300 flex items-center justify-center text-xs font-black shadow-2xs">
                          {player.rank}
                        </span>
                      </div>
                    ) : (
                      <span className="text-xs font-bold text-slate-700">
                        #{player.rank}
                      </span>
                    )}
                  </td>

                  {/* Player Name, Avatar & Custom Award Pill */}
                  <td className={`sticky right-16 z-30 py-3 px-3.5 border-x-2 border-slate-200 bg-clip-padding ${stickyCellBackground}`}>
                    <div
                      onClick={() => onSelectPlayer(player)}
                      className="cursor-pointer flex items-center gap-3"
                    >
                      <PlayerAvatar
                        name={player.name}
                        src={player.avatar}
                        size={36}
                        fallbackText={player.name.slice(0, 1)}
                        className={`w-9 h-9 rounded-full text-xs font-bold shadow-xs ${
                        isFirst
                          ? 'bg-amber-100 text-amber-800 border-2 border-amber-400 ring-2 ring-amber-200'
                          : isSecond
                          ? 'bg-emerald-100 text-emerald-800 border-2 border-emerald-400'
                          : isLastPlace
                          ? 'bg-orange-100 text-orange-800 border-2 border-orange-400 ring-2 ring-orange-200'
                          : isDanger
                          ? 'bg-rose-100 text-rose-800 border border-rose-300'
                          : 'bg-slate-100 text-slate-700 border border-slate-300'
                        }`}
                      />

                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-slate-900 group-hover:text-emerald-700 flex items-center gap-1.5 flex-wrap">
                          <span className="text-sm font-black">{player.name}</span>
                          {/* Award Badges next to name */}
                          {player.isSeasonLeader && (
                            <span className="px-1.5 py-0.2 rounded text-[10px] bg-emerald-100 text-emerald-900 border border-emerald-300 font-extrabold">
                              🏅 باشترین یاریزانی وەرز
                            </span>
                          )}
                          {player.isMonthlyLeader && (
                            <span className="px-1.5 py-0.2 rounded text-[10px] bg-sky-100 text-sky-900 border border-sky-300 font-extrabold">
                              📅 باشترین یاریزانی مانگ
                            </span>
                          )}
                          {isMvp && (
                            <span className="px-1.5 py-0.2 rounded text-[10px] bg-amber-100 text-amber-900 border border-amber-300 font-extrabold flex items-center gap-0.5">
                              🏆 باڵۆن دۆر
                            </span>
                          )}
                          {isMvpSecond && (
                            <span className="px-1.5 py-0.2 rounded text-[10px] bg-slate-100 text-slate-800 border border-slate-300 font-extrabold flex items-center gap-0.5">
                              🥈 ئەستێرەی زیوین
                            </span>
                          )}
                          {isLastPlace && (
                            <span className="px-1.5 py-0.2 rounded text-[10px] bg-orange-100 text-orange-900 border border-orange-300 font-extrabold flex items-center gap-0.5">
                              🐗 بەرازی زێڕین
                            </span>
                          )}

                          {player.status === 'injured' && (
                            <span className="px-1.5 py-0.2 rounded text-[10px] bg-rose-50 text-rose-700 border border-rose-200 font-semibold" title="یاریزانی تووشبوو بە پێکان - پارێزراو لە دابەزین">
                              🩹 پێکان
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-0.5">
                          <span>{getPositionLabel(player.position)}</span>
                          {player.form && player.form.length > 0 && (
                            <span className="flex items-center gap-0.5 mr-1.5">
                              {player.form.slice(-3).map((f, i) => (
                                <span
                                  key={i}
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    f === 'W' ? 'bg-emerald-500' : f === 'D' ? 'bg-slate-400' : 'bg-rose-500'
                                  }`}
                                />
                              ))}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </td>

                  {/* Wins */}
                  <td className="py-3 px-2 text-center font-bold text-emerald-700 bg-emerald-50/20">
                    {isUnranked ? '—' : player.wins}
                  </td>

                  {/* Draws */}
                  <td className="py-3 px-2 text-center font-semibold text-slate-600">
                    {isUnranked ? '—' : player.draws}
                  </td>

                  {/* Losses */}
                  <td className="py-3 px-2 text-center font-semibold text-rose-600">
                    {isUnranked ? '—' : player.losses}
                  </td>

                  {/* Total Matches with bonus badge */}
                  <td className="py-3 px-2 text-center font-medium text-slate-700">
                    <div className="flex flex-col items-center justify-center">
                      <span className="font-bold text-slate-900 font-display text-sm">{player.totalMatches}</span>
                      <span 
                        className="text-[10px] text-amber-700 font-mono font-bold px-1.5 py-0.2 rounded bg-amber-50 border border-amber-200 mt-0.5"
                        title={`پۆینتی بۆنۆسی یارییەکان: ${player.totalMatches} یاری × ${config.matchBonusPoints ?? 0.1} = +${player.matchBonus} خاڵ`}
                      >
                        +{player.matchBonus}خ
                      </span>
                    </div>
                  </td>

                  {/* Total Points with breakdown */}
                  <td className="py-3 px-2 text-center bg-amber-50/30 border-x border-amber-100">
                    <div className="flex flex-col items-center justify-center" title={`خاڵی بنەڕەتی بردنەوە/یەکسان: ${player.basePoints} + پۆینتی بەشداری یارییەکان: +${player.matchBonus}`}>
                      <span className="font-black text-amber-700 font-display text-base leading-none">
                        {player.totalPoints}
                      </span>
                      <span className="text-[9px] text-slate-500 font-mono mt-0.5">
                        ({player.basePoints}+{player.matchBonus})
                      </span>
                    </div>
                  </td>

                  {/* Raw Win Rate % */}
                  <td className="py-3 px-3 text-center">
                    <span className="font-semibold text-slate-700 font-display">
                      {isUnranked ? '—' : `${player.winRate}%`}
                    </span>
                  </td>

                  {/* Raw WPI */}
                  <td className="py-3 px-3 text-center bg-emerald-50/60 border-x border-emerald-200">
                    <span className="font-black text-emerald-800 font-display text-sm">
                      {isUnranked ? '—' : player.wpi}
                    </span>
                  </td>

                  {/* Attendance-adjusted WPI */}
                  <td className="py-3 px-3 text-center bg-teal-50/60 border-x border-teal-200">
                    <span className="font-black text-teal-800 font-display text-sm">
                      {isUnranked ? '—' : player.adjustedWpi}
                    </span>
                  </td>

                  {/* Fair Rating / 10 with visual progress bar */}
                  <td className="py-3 px-3">
                    <div className="flex items-center gap-2">
                      <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${
                            player.fairRating >= 7
                              ? 'bg-gradient-to-r from-emerald-600 to-teal-500'
                              : player.fairRating >= 5
                              ? 'bg-gradient-to-r from-blue-600 to-emerald-500'
                              : player.fairRating >= 3.5
                              ? 'bg-gradient-to-r from-amber-500 to-yellow-400'
                              : 'bg-gradient-to-r from-rose-600 to-red-500'
                          }`}
                          style={{ width: `${Math.min(player.fairRating * 10, 100)}%` }}
                        />
                      </div>
                      <span className="font-bold text-slate-800 font-display text-xs w-7 shrink-0 text-left">
                        {player.fairRating}
                      </span>
                    </div>
                  </td>

                  {/* Tier & Award Badge */}
                  <td className="py-3 px-3 text-center">
                    {getTierBadge(player)}
                  </td>

                  {/* Admin Quick Actions */}
                  {isAdmin && (
                    <td className="py-3 px-3 text-center">
                      <div className="flex items-center justify-center gap-1">

                        {/* Manual leaderboard ordering */}
                        <button
                          onClick={() => onMovePlayer(player.id, 'up')}
                          disabled={!allowManualOrdering || player.rank === 0 || player.rank === 1}
                          className="p-1 rounded text-slate-600 hover:text-emerald-800 hover:bg-emerald-100 disabled:opacity-30 disabled:cursor-not-allowed transition"
                          title={allowManualOrdering ? 'بەرزکردنەوەی پلەی یاریزان' : 'تەنها لە کۆی وەرزدا ڕیزکردنی دەستی بەردەستە'}
                          aria-label={`Move ${player.name} up in the leaderboard`}
                        >
                          <ArrowUp className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => onMovePlayer(player.id, 'down')}
                          disabled={!allowManualOrdering || player.rank === 0 || player.rank === totalPlayerCount}
                          className="p-1 rounded text-slate-600 hover:text-emerald-800 hover:bg-emerald-100 disabled:opacity-30 disabled:cursor-not-allowed transition"
                          title={allowManualOrdering ? 'نزمکردنەوەی پلەی یاریزان' : 'تەنها لە کۆی وەرزدا ڕیزکردنی دەستی بەردەستە'}
                          aria-label={`Move ${player.name} down in the leaderboard`}
                        >
                          <ArrowDown className="w-4 h-4" />
                        </button>
                        
                        {/* Quick +1 Win */}
                        <button
                          onClick={() => onQuickUpdate(player.id, 'win', 1)}
                          className="p-1 rounded bg-emerald-100 text-emerald-800 hover:bg-emerald-200 text-[10px] font-bold border border-emerald-300 transition"
                          title="زیادکردنی ۱ بردنەوە"
                        >
                          +ب
                        </button>

                        {/* Quick +1 Draw */}
                        <button
                          onClick={() => onQuickUpdate(player.id, 'draw', 1)}
                          className="p-1 rounded bg-slate-100 text-slate-700 hover:bg-slate-200 text-[10px] font-bold border border-slate-300 transition"
                          title="زیادکردنی ۱ یەکسانبوون"
                        >
                          +ی
                        </button>

                        {/* Quick +1 Loss */}
                        <button
                          onClick={() => onQuickUpdate(player.id, 'loss', 1)}
                          className="p-1 rounded bg-rose-100 text-rose-800 hover:bg-rose-200 text-[10px] font-bold border border-rose-300 transition"
                          title="زیادکردنی ۱ دۆڕان"
                        >
                          +د
                        </button>

                        {/* Edit Button */}
                        <button
                          onClick={() => onEditPlayer(player)}
                          className="p-1.5 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition"
                          title="دەستکاری کردنی زانیاری یاریزان"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>

                        {/* Delete Button */}
                        <button
                          onClick={() => onDeletePlayer(player.id, player.name)}
                          className="p-1.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                          title="سڕینەوەی یاریزان"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>

                      </div>
                    </td>
                  )}

                </tr>
                </React.Fragment>
              );
            })}
          </tbody>

        </table>
      </div>
      
      {/* Table Footer with quick notes & awards legend */}
      <div className="bg-slate-50 px-4 py-3 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between text-xs text-slate-600 gap-2">
        <div className="flex items-center gap-4 font-medium flex-wrap">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shadow-xs" />
            <span className="font-bold text-slate-800">پلەی ۱: باڵۆن دۆر (Ballon d'Or)</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-400 shadow-xs" />
            <span className="font-bold text-slate-800">پلەی ۲: ئەستێرەی زیوین</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-orange-500 shadow-xs" />
            <span className="font-bold text-slate-800">دواین پلە: خەڵاتی بەرازی زێڕین (Tapiro d'Oro)</span>
          </span>
        </div>
        <div className="text-slate-500">
          کلیک لەسەر هەر یاریزانێک بکە بۆ بینینی تەواوی پرۆفایل و ئامارەکانی
        </div>
      </div>

    </div>
  );
};

export const RankingTable = React.memo(RankingTableComponent);
