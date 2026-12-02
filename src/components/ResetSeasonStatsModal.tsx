import React, {useState} from 'react';
import {CalendarDays, RotateCcw, ShieldAlert, X} from 'lucide-react';

interface ResetSeasonStatsModalProps {
  isOpen: boolean;
  initialCutoffDate: string;
  onClose: () => void;
  onConfirmReset: (cutoffDate: string) => void;
}

const CONFIRMATION_TEXT = 'سفرکردنەوە';

export const ResetSeasonStatsModal: React.FC<ResetSeasonStatsModalProps> = ({
  isOpen,
  initialCutoffDate,
  onClose,
  onConfirmReset,
}) => {
  const [cutoffDate, setCutoffDate] = useState(initialCutoffDate);
  const [confirmText, setConfirmText] = useState('');

  if (!isOpen) return null;

  const handleClose = () => {
    setCutoffDate(initialCutoffDate);
    setConfirmText('');
    onClose();
  };

  const handleConfirm = () => {
    if (!cutoffDate || confirmText.trim() !== CONFIRMATION_TEXT) return;
    onConfirmReset(cutoffDate);
    handleClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-md" dir="rtl">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="season-stats-reset-title"
        className="relative w-full max-w-lg space-y-5 overflow-hidden rounded-3xl border border-slate-800 bg-slate-900 p-6 text-right text-white shadow-2xl"
      >
        <button
          type="button"
          onClick={handleClose}
          aria-label="داخستن"
          className="absolute left-4 top-4 rounded-xl p-2 text-slate-400 transition hover:bg-slate-800 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>

        <header className="flex items-center gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-amber-500/40 bg-amber-500/15 text-amber-300">
            <ShieldAlert className="h-6 w-6" />
          </span>
          <div>
            <h2 id="season-stats-reset-title" className="text-lg font-black">
              سفرکردنەوەی ئامارەکانی وەرز
            </h2>
            <p className="mt-1 text-xs font-semibold text-amber-300">تەنها بۆ بەڕێوەبەر</p>
          </div>
        </header>

        <div className="space-y-2 rounded-2xl border border-slate-800 bg-slate-950/70 p-4 text-sm text-slate-300">
          <p>بەرواری کۆتایی وەرزی کۆن دیاری بکە. یارییەکانی ئەم بەروارە و پێشتر لە ئاماری وەرزی نوێدا ناژمێردرێن.</p>
          <ul className="list-inside list-disc space-y-1 text-xs text-slate-400">
            <li>ئاماری بردن، یەکسان، دۆڕان و فۆڕم لە یارییەکانی دوای بەروارەکە نوێ دەکرێتەوە؛ گۆڵ، یارمەتی و نمرەی تایبەت سفر دەکرێنەوە.</li>
            <li>مێژووی یارییەکان بۆ بینین دەمێنێتەوە، بەڵام یارییەکانی بەروارەکە و پێشتر لە وەرزی نوێدا ناژمێردرێن.</li>
            <li>خەڵاتی POTM بەپێی ئاماری وەرزی نوێ دووبارە هەژمار دەکرێتەوە.</li>
            <li>ناسنامە و وێنەی یاریزانان، دارایی، پێکهاتە و ڕێکخستنەکان ناگۆڕدرێن.</li>
          </ul>
        </div>

        <label className="block space-y-2 text-sm font-bold text-slate-200" htmlFor="season-cutoff-date">
          <span className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-amber-300" />
            بەرواری کۆتایی وەرز
          </span>
          <input
            id="season-cutoff-date"
            type="date"
            required
            value={cutoffDate}
            onChange={(event) => setCutoffDate(event.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-white [color-scheme:dark]"
          />
        </label>

        <label className="block space-y-2 text-sm font-bold text-slate-200" htmlFor="season-reset-confirm">
          <span>بۆ پشتڕاستکردنەوە وشەی «{CONFIRMATION_TEXT}» بنووسە</span>
          <input
            id="season-reset-confirm"
            type="text"
            autoComplete="off"
            value={confirmText}
            onChange={(event) => setConfirmText(event.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-white placeholder:text-slate-500"
          />
        </label>

        <div className="flex gap-3">
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!cutoffDate || confirmText.trim() !== CONFIRMATION_TEXT}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-3 text-sm font-black text-slate-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RotateCcw className="h-4 w-4" />
            سفرکردنەوەی ئامار
          </button>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-xl bg-slate-800 px-4 py-3 text-sm font-bold text-slate-200 transition hover:bg-slate-700"
          >
            پاشگەزبوونەوە
          </button>
        </div>
      </section>
    </div>
  );
};
