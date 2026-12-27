import { useEffect } from 'react';
import type { Translations } from '../i18n/translations';
import type { Language, MarketSymbol, RadarOpportunity, Timeframe } from '../quant/types';
import { RadarView } from './RadarView';

interface RadarModalProps {
  open: boolean;
  onClose: () => void;
  opportunities: RadarOpportunity[];
  scanning: boolean;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onScan: () => void;
  onOpenChart: (symbol: MarketSymbol, interval: Timeframe, signalTime: number) => void;
  t: Translations;
  lang: Language;
}

export function RadarModal({
  open,
  onClose,
  opportunities,
  scanning,
  soundEnabled,
  onToggleSound,
  onScan,
  onOpenChart,
  t,
  lang,
}: RadarModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={t.radarTitle}
    >
      <div className="relative flex max-h-[92vh] w-full max-w-6xl flex-col rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-bg)] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--agq-border)] px-4 py-3 sm:px-6">
          <h2 className="text-base font-bold text-[var(--agq-ink)]">{t.radarTitle}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--agq-muted)] hover:bg-[var(--agq-card-soft)] hover:text-[var(--agq-ink)] cursor-pointer text-sm font-bold"
            aria-label={lang === 'ar' ? 'إغلاق' : 'Close'}
          >
            ✕
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2 sm:p-4">
          <RadarView
            opportunities={opportunities}
            scanning={scanning}
            soundEnabled={soundEnabled}
            onToggleSound={onToggleSound}
            onScan={onScan}
            onOpenChart={(sym, iv, st) => {
              onClose();
              onOpenChart(sym, iv, st);
            }}
            t={t}
            lang={lang}
          />
        </div>
      </div>
    </div>
  );
}
