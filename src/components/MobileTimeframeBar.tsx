import { BarChart3, BookOpen } from 'lucide-react';
import type { Translations } from '../i18n/translations';
import type { ActiveTab, Language, Timeframe } from '../quant/types';
import { TIMEFRAMES } from '../services/marketClient';

interface MobileTimeframeBarProps {
  interval: Timeframe;
  onChangeInterval: (interval: Timeframe) => void;
  onChangeTab: (tab: ActiveTab) => void;
  t: Translations;
  lang: Language;
}

export function MobileTimeframeBar({
  interval,
  onChangeInterval,
  onChangeTab,
  t,
  lang,
}: MobileTimeframeBarProps) {
  return (
    <div
      dir="ltr"
      className="flex shrink-0 flex-col border-t border-[var(--agq-border)] bg-[var(--agq-bg)]/98 backdrop-blur-md pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {/* One-thumb timeframe strip */}
      <div className="agq-no-scrollbar flex items-center justify-between gap-1 overflow-x-auto px-2 py-1.5">
        <div className="flex flex-1 items-center gap-0.5 rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)] p-0.5">
          {TIMEFRAMES.map((iv) => {
            const active = interval === iv;
            return (
              <button
                key={iv}
                type="button"
                onClick={() => onChangeInterval(iv)}
                aria-pressed={active}
                className={`flex-1 min-w-[40px] rounded-lg py-1.5 font-mono text-[11px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[var(--agq-gold)] text-white shadow-xs'
                    : 'text-[var(--agq-muted)] active:bg-[var(--agq-card)]'
                }`}
              >
                {iv.toUpperCase()}
              </button>
            );
          })}
        </div>

        {/* Quick mobile icons: Backtest & Journal (Radar lives directly on the chart) */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onChangeTab('backtest')}
            aria-label={t.navBacktest}
            title={t.navBacktest}
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[var(--agq-muted)] active:text-[var(--agq-ink)] cursor-pointer"
          >
            <BarChart3 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('journal')}
            aria-label={lang === 'ar' ? 'السجل' : t.navJournal}
            title={t.navJournal}
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[var(--agq-muted)] active:text-[var(--agq-ink)] cursor-pointer"
          >
            <BookOpen className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
