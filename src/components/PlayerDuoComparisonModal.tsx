import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, Users, X } from 'lucide-react';
import { MatchRecord, Player } from '../types';
import { getPlayerPairStats } from '../utils/duoChemistry';

interface PlayerDuoComparisonModalProps {
  players: Player[];
  matches: MatchRecord[];
  onClose: () => void;
}

export const PlayerDuoComparisonModal: React.FC<PlayerDuoComparisonModalProps> = ({
  players,
  matches,
  onClose,
}) => {
  const [player1Id, setPlayer1Id] = useState(players[0]?.id ?? '');
  const [player2Id, setPlayer2Id] = useState(players[1]?.id ?? '');
  const player1 = players.find((player) => player.id === player1Id);
  const player2 = players.find((player) => player.id === player2Id);
  const canCompare = Boolean(player1 && player2 && player1.id !== player2.id);

  const stats = useMemo(
    () => canCompare && player1 && player2
      ? getPlayerPairStats(player1.id, player2.id, matches)
      : null,
    [canCompare, player1, player2, matches],
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handlePlayer1Change = (nextId: string) => {
    setPlayer1Id(nextId);
    if (nextId === player2Id) {
      setPlayer2Id(players.find((player) => player.id !== nextId)?.id ?? '');
    }
  };

  const handlePlayer2Change = (nextId: string) => {
    setPlayer2Id(nextId);
    if (nextId === player1Id) {
      setPlayer1Id(players.find((player) => player.id !== nextId)?.id ?? '');
    }
  };

  const versusSummary = !stats || stats.headToHeadMatches === 0
    ? 'هیچ یارییەکی ڕووبەڕوو تۆمار نەکراوە.'
    : stats.player1Wins > stats.player2Wins
      ? `${player1?.name} لە بردنەوەی ڕووبەڕوودا پێشەنگە.`
      : stats.player2Wins > stats.player1Wins
        ? `${player2?.name} لە بردنەوەی ڕووبەڕوودا پێشەنگە.`
        : 'لە ژمارەی بردنەوەدا یەکسانن.';

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-slate-950/80 p-2 backdrop-blur-sm sm:p-4"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="duo-comparison-title"
        className="my-auto max-h-[94dvh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-3 text-slate-900 shadow-2xl sm:rounded-3xl sm:p-6"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
              <Users className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 id="duo-comparison-title" className="text-base font-black sm:text-lg">
                بەراوردکردنی دوو یاریزان
              </h2>
              <p className="text-xs text-slate-500">
                تەنها ئاماری یارییە تۆمارکراوەکان؛ هیچ نمرە یان ڕیزبەندییەک ناگۆڕێت.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="داخستن"
            className="shrink-0 rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid min-w-0 grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
          <label className="block min-w-0 text-xs font-bold text-slate-600">
            Player 1 / یاریزانی یەکەم
            <select
              value={player1Id}
              onChange={(event) => handlePlayer1Change(event.target.value)}
              className="mt-1 w-full min-w-0 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5 text-sm font-bold text-slate-900 outline-none focus:border-emerald-500"
            >
              {players.map((player) => (
                <option key={player.id} value={player.id}>{player.name}</option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={() => {
              setPlayer1Id(player2Id);
              setPlayer2Id(player1Id);
            }}
            disabled={!canCompare}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
            aria-label="گۆڕینی شوێنی دوو یاریزان"
            title="گۆڕینی شوێنی دوو یاریزان"
          >
            <ArrowRightLeft className="h-4 w-4" />
            گۆڕین
          </button>

          <label className="block min-w-0 text-xs font-bold text-slate-600">
            Player 2 / یاریزانی دووەم
            <select
              value={player2Id}
              onChange={(event) => handlePlayer2Change(event.target.value)}
              className="mt-1 w-full min-w-0 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5 text-sm font-bold text-slate-900 outline-none focus:border-emerald-500"
            >
              {players.map((player) => (
                <option key={player.id} value={player.id}>{player.name}</option>
              ))}
            </select>
          </label>
        </div>

        {!canCompare ? (
          <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-center text-sm font-bold text-amber-900">
            بۆ بەراوردکردن دوو یاریزانی جیاواز هەڵبژێرە.
          </p>
        ) : stats && (
          <div className="mt-4 grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
            <section className="min-w-0 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3 sm:p-4">
              <h3 className="mb-3 text-sm font-black text-emerald-950">
                Same Team / کاتێک پێکەوە لە یەک تیپدان
              </h3>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-white p-3">
                  <div className="text-[11px] font-semibold text-slate-500">Matches Together</div>
                  <div className="mt-1 text-xl font-black text-slate-900">{stats.sameTeamMatches}</div>
                </div>
                <div className="rounded-xl bg-white p-3">
                  <div className="text-[11px] font-semibold text-slate-500">Chemistry Win Rate</div>
                  <div className="mt-1 text-xl font-black text-emerald-700">{stats.chemistryWinRate}%</div>
                </div>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-white p-2">
                  <div className="text-[10px] font-bold text-emerald-700">W</div>
                  <div className="font-black text-slate-900">{stats.sameTeamWins}</div>
                </div>
                <div className="rounded-xl bg-white p-2">
                  <div className="text-[10px] font-bold text-slate-500">D</div>
                  <div className="font-black text-slate-900">{stats.sameTeamDraws}</div>
                </div>
                <div className="rounded-xl bg-white p-2">
                  <div className="text-[10px] font-bold text-rose-700">L</div>
                  <div className="font-black text-slate-900">{stats.sameTeamLosses}</div>
                </div>
              </div>
            </section>

            <section className="min-w-0 rounded-2xl border border-sky-200 bg-sky-50/70 p-3 sm:p-4">
              <h3 className="mb-3 text-sm font-black text-sky-950">
                Versus / کاتێک دژی یەکن
              </h3>
              <div className="rounded-xl bg-white p-3">
                <div className="text-[11px] font-semibold text-slate-500">Head-to-Head Matches</div>
                <div className="mt-1 text-xl font-black text-slate-900">{stats.headToHeadMatches}</div>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                <div className="min-w-0 rounded-xl bg-white p-2">
                  <div className="truncate text-[10px] font-bold text-emerald-700">{player1?.name} wins</div>
                  <div className="font-black text-slate-900">{stats.player1Wins}</div>
                </div>
                <div className="rounded-xl bg-white p-2">
                  <div className="text-[10px] font-bold text-slate-500">Draws</div>
                  <div className="font-black text-slate-900">{stats.headToHeadDraws}</div>
                </div>
                <div className="min-w-0 rounded-xl bg-white p-2">
                  <div className="truncate text-[10px] font-bold text-sky-700">{player2?.name} wins</div>
                  <div className="font-black text-slate-900">{stats.player2Wins}</div>
                </div>
              </div>
              <p className="mt-2 rounded-xl bg-white px-3 py-2 text-center text-xs font-bold text-slate-700">
                {versusSummary}
              </p>
            </section>
          </div>
        )}
      </section>
    </div>
  );
};
