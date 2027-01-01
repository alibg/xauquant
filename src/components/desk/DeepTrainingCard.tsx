import { Database, Layers, RefreshCw } from 'lucide-react';
import {
  CORE_TRAINING_TIMEFRAMES,
  DEEP_LOOKBACK_BARS,
  evaluateTrainingMaturity,
  type ArchivedTimeframeSummary,
} from '../../quant/trainingStatus';
import type { Language, Timeframe } from '../../quant/types';
import { SectionLabel, SwitchKnob } from './DeskPrimitives';

export interface DeepTrainingInfo {
  interval: Timeframe;
  autoEnabled: boolean;
  onToggleAuto: () => void;
  status: 'idle' | 'training' | 'batch' | 'ready' | 'partial' | 'error';
  activeBars: number;
  archivedBars: number;
  resolvedTrades: number;
  priorWinRatePct: number;
  personalClosed: number;
  spanStartDate: string | null;
  spanEndDate: string | null;
  spanDays: number;
  lastTrainedAt: string | null;
  batchProgress: { done: number; total: number; currentTf: Timeframe | null } | null;
  lastError: string | null;
  summaries: ArchivedTimeframeSummary[];
  onTrainCurrent: () => void;
  onTrainAll: () => void;
}

interface DeepTrainingCardProps {
  info: DeepTrainingInfo;
  lang: Language;
}

export function DeepTrainingCard({ info, lang }: DeepTrainingCardProps) {
  const isAr = lang === 'ar';
  const busy = info.status === 'training' || info.status === 'batch';

  const maturity = evaluateTrainingMaturity({
    activeBars: info.activeBars,
    archivedBars: info.archivedBars,
    resolvedTrades: info.resolvedTrades,
    personalClosed: info.personalClosed,
    interval: info.interval,
  });

  const deepTfCount = info.summaries.filter((s) => s.isDeep).length;

  const statusTone =
    info.status === 'error'
      ? 'text-[var(--agq-bear)]'
      : busy
        ? 'text-[var(--agq-gold)]'
        : maturity.tier === 'DEEP'
          ? 'text-[var(--agq-bull)]'
          : maturity.tier === 'MATURING'
            ? 'text-[var(--agq-gold)]'
            : 'text-[var(--agq-muted)]';

  const dotBg =
    info.status === 'error'
      ? 'bg-[var(--agq-bear)]'
      : busy
        ? 'bg-[var(--agq-gold)] animate-pulse'
        : maturity.tier === 'DEEP'
          ? 'bg-[var(--agq-bull)]'
          : maturity.tier === 'MATURING'
            ? 'bg-[var(--agq-gold)]'
            : 'bg-[var(--agq-muted)]';

  const badgeText =
    info.status === 'batch' && info.batchProgress
      ? isAr
        ? `مزامنة ${info.batchProgress.done}/${info.batchProgress.total}`
        : `Sync ${info.batchProgress.done}/${info.batchProgress.total}`
      : info.status === 'training'
        ? isAr
          ? 'جاري التعميق…'
          : 'Deepening…'
        : info.status === 'error'
          ? isAr
            ? 'تعذّر جزئياً'
            : 'Partial Error'
          : isAr
            ? maturity.labelAr
            : maturity.labelEn;

  const barFillTone =
    maturity.tier === 'DEEP'
      ? 'bg-[var(--agq-bull)]'
      : maturity.tier === 'MATURING'
        ? 'bg-[var(--agq-gold)]'
        : 'bg-[var(--agq-gold)]/75';

  const effectiveBars = Math.max(info.activeBars, info.archivedBars);
  const summaryMap = new Map(info.summaries.map((s) => [s.interval, s]));

  return (
    <section className="flex flex-col gap-2 border-t border-[var(--agq-border)] pt-3.5">
      <div className="flex items-center justify-between gap-2">
        <SectionLabel>{isAr ? 'التدريب التاريخي العميق' : 'Deep Historical Training'}</SectionLabel>
        <span className={`inline-flex items-center gap-1.5 text-[10.5px] font-bold ${statusTone}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${dotBg}`} />
          <span>{badgeText}</span>
        </span>
      </div>

      <div className="overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/25 divide-y divide-[var(--agq-border)] text-[10.5px]">
        {/* Auto-training switch */}
        <button
          type="button"
          onClick={info.onToggleAuto}
          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start transition-colors hover:bg-[var(--agq-surface)]/50 cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5 text-[var(--agq-ink)] font-semibold">
            <Database className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
            <span>{isAr ? 'تدريب تلقائي بالخلفية' : 'Auto Background Training'}</span>
          </span>
          <SwitchKnob on={info.autoEnabled} />
        </button>

        {/* Progress bar for active timeframe archive depth */}
        <div className="flex flex-col gap-1.5 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2 text-[10px]">
            <span className="text-[var(--agq-muted)]">
              {isAr ? `عمق الأرشيف (${info.interval.toUpperCase()})` : `Archive Depth (${info.interval.toUpperCase()})`}
            </span>
            <span className="font-mono font-bold tabular-nums text-[var(--agq-ink)]" dir="ltr">
              {effectiveBars.toLocaleString()} / {DEEP_LOOKBACK_BARS.toLocaleString()} ({maturity.barProgressPct}%)
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--agq-surface)]" dir="ltr">
            <div
              className={`h-full rounded-full transition-all duration-300 ${barFillTone}`}
              style={{ width: `${Math.max(4, maturity.barProgressPct)}%` }}
            />
          </div>
          {info.spanStartDate && info.spanEndDate && (
            <div className="flex items-center justify-between text-[9.5px] text-[var(--agq-subtle)]">
              <span className="font-mono tabular-nums" dir="ltr">
                {info.spanStartDate} → {info.spanEndDate}
              </span>
              <span className="font-mono tabular-nums">
                {isAr ? `${info.spanDays} يوم` : `${info.spanDays}d span`}
              </span>
            </div>
          )}
        </div>

        {/* Real learning metrics */}
        <div className="grid grid-cols-3 divide-x divide-[var(--agq-border)]" dir="ltr">
          <div className="px-2 py-2 text-center">
            <div className="text-[9px] text-[var(--agq-muted)]">{isAr ? 'صفقات التعلّم' : 'Learned Trades'}</div>
            <div className="mt-0.5 font-mono text-[11px] font-bold tabular-nums text-[var(--agq-ink)]">
              {info.resolvedTrades}
            </div>
          </div>
          <div className="px-2 py-2 text-center">
            <div className="text-[9px] text-[var(--agq-muted)]">{isAr ? 'احتمال الأساس' : 'Base Prior'}</div>
            <div className="mt-0.5 font-mono text-[11px] font-bold tabular-nums text-[var(--agq-ink)]">
              {info.resolvedTrades > 0 ? `${info.priorWinRatePct.toFixed(0)}%` : '—'}
            </div>
          </div>
          <div className="px-2 py-2 text-center">
            <div className="text-[9px] text-[var(--agq-muted)]">{isAr ? 'ذاكرة شخصية' : 'Vault C'}</div>
            <div className="mt-0.5 font-mono text-[11px] font-bold tabular-nums text-[var(--agq-ink)]">
              {info.personalClosed}
            </div>
          </div>
        </div>

        {/* Core timeframes matrix */}
        <div className="flex flex-col gap-1.5 px-3 py-2">
          <div className="flex items-center justify-between text-[9.5px] text-[var(--agq-muted)]">
            <span className="inline-flex items-center gap-1">
              <Layers className="h-3 w-3" />
              <span>{isAr ? 'أرشيف الفريمات الأساسية' : 'Core Timeframes Archive'}</span>
            </span>
            <span className="font-mono tabular-nums" dir="ltr">
              {deepTfCount}/{CORE_TRAINING_TIMEFRAMES.length}
            </span>
          </div>
          <div className="grid grid-cols-5 gap-1" dir="ltr">
            {CORE_TRAINING_TIMEFRAMES.map((tf) => {
              const s = summaryMap.get(tf);
              const count = s?.barCount ?? 0;
              const isActiveTf = tf === info.interval;
              const isSyncingTf = info.batchProgress?.currentTf === tf;
              const tone = s?.isDeep
                ? 'border-[var(--agq-bull)]/40 bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                : count >= 800
                  ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                  : 'border-[var(--agq-border)] bg-[var(--agq-surface)]/40 text-[var(--agq-muted)]';
              return (
                <div
                  key={tf}
                  className={`flex flex-col items-center rounded-md border px-1 py-1 font-mono ${tone} ${
                    isActiveTf ? 'ring-1 ring-[var(--agq-gold)]/60' : ''
                  } ${isSyncingTf ? 'animate-pulse' : ''}`}
                >
                  <span className="text-[9px] font-bold uppercase">{tf}</span>
                  <span className="text-[8.5px] tabular-nums opacity-90">
                    {count > 0 ? (count >= 1000 ? `${(count / 1000).toFixed(1)}k` : count) : '—'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Action buttons */}
        <div className="grid grid-cols-2 gap-1.5 px-2.5 py-2">
          <button
            type="button"
            disabled={busy}
            onClick={info.onTrainCurrent}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] px-2 py-1.5 text-[10px] font-bold text-[var(--agq-gold)] transition-colors hover:border-[var(--agq-gold)] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${info.status === 'training' ? 'animate-spin' : ''}`} />
            <span>{isAr ? `تعميق ${info.interval.toUpperCase()}` : `Deepen ${info.interval.toUpperCase()}`}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={info.onTrainAll}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--agq-border)] bg-[var(--agq-surface)]/60 px-2 py-1.5 text-[10px] font-bold text-[var(--agq-ink)] transition-colors hover:border-[var(--agq-gold)] disabled:opacity-50 cursor-pointer"
          >
            <Database className={`h-3 w-3 ${info.status === 'batch' ? 'animate-pulse text-[var(--agq-gold)]' : ''}`} />
            <span>{isAr ? 'مزامنة الكل (5)' : 'Sync All (5)'}</span>
          </button>
        </div>

        {/* Honest maturity footnote */}
        <p className="px-3 py-2 text-[9.5px] leading-relaxed text-[var(--agq-subtle)]">
          {info.lastError
            ? info.lastError
            : isAr
              ? maturity.noteAr
              : maturity.noteEn}
        </p>
      </div>
    </section>
  );
}
