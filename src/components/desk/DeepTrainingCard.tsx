import { Database, RefreshCw } from 'lucide-react';
import {
  CORE_TRAINING_TIMEFRAMES,
  DEEP_LOOKBACK_BARS,
  evaluateTrainingMaturity,
  type ArchivedTimeframeSummary,
} from '../../quant/trainingStatus';
import type { Language, Timeframe } from '../../quant/types';
import { SwitchKnob } from './DeskPrimitives';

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

  const effectiveBars = Math.max(info.activeBars, info.archivedBars);
  const summaryMap = new Map(info.summaries.map((s) => [s.interval, s]));

  const statusTone =
    info.status === 'error'
      ? 'text-[var(--agq-bear)]'
      : busy
        ? 'text-[var(--agq-gold)]'
        : maturity.tier === 'DEEP'
          ? 'text-[var(--agq-bull)]'
          : 'text-[var(--agq-ink)]';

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

  return (
    <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
      {/* Bold Hero Depth Readout */}
      <div className="border-b border-[var(--agq-border)] px-4 py-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-bold text-[var(--agq-ink)]">
            {isAr ? `الأرشيف التاريخي (${info.interval.toUpperCase()})` : `Archive Depth (${info.interval.toUpperCase()})`}
          </span>
          <span className={`text-[11px] font-extrabold ${statusTone}`}>{badgeText}</span>
        </div>

        <div className="mt-2 flex items-baseline justify-between gap-2" dir="ltr">
          <div className="flex items-baseline gap-1.5">
            <span className="font-mono text-[24px] font-extrabold leading-none tracking-tight text-[var(--agq-ink)] tabular-nums">
              {effectiveBars.toLocaleString()}
            </span>
            <span className="font-mono text-[12px] font-semibold text-[var(--agq-muted)] tabular-nums">
              / {DEEP_LOOKBACK_BARS.toLocaleString()}
            </span>
          </div>
          <span className="font-mono text-[14px] font-extrabold text-[var(--agq-gold)] tabular-nums">
            {maturity.barProgressPct}%
          </span>
        </div>

        <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[var(--agq-surface)]" dir="ltr">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              maturity.tier === 'DEEP' ? 'bg-[var(--agq-bull)]' : 'bg-[var(--agq-gold)]'
            }`}
            style={{ width: `${Math.max(4, maturity.barProgressPct)}%` }}
          />
        </div>

        {info.spanStartDate && info.spanEndDate && (
          <div className="mt-2 flex items-center justify-between text-[10.5px] font-medium text-[var(--agq-muted)]">
            <span className="font-mono tabular-nums" dir="ltr">
              {info.spanStartDate} → {info.spanEndDate}
            </span>
            <span className="font-mono font-semibold tabular-nums">
              {isAr ? `${info.spanDays} يوم` : `${info.spanDays}d`}
            </span>
          </div>
        )}
      </div>

      {/* Auto-Training Switch Row */}
      <button
        type="button"
        onClick={info.onToggleAuto}
        className="flex min-h-[46px] w-full items-center justify-between gap-2 border-b border-[var(--agq-border)] px-4 py-2.5 text-start transition-colors hover:bg-[var(--agq-surface)]/60 cursor-pointer"
      >
        <span className="inline-flex items-center gap-2 text-[12px] font-bold text-[var(--agq-ink)]">
          <Database className="h-4 w-4 text-[var(--agq-gold)]" />
          <span>{isAr ? 'تحديث تلقائي بالخلفية' : 'Auto Background Sync'}</span>
        </span>
        <SwitchKnob on={info.autoEnabled} />
      </button>

      {/* Bold 3-KPI Learning Strip */}
      <div className="grid grid-cols-3 divide-x divide-[var(--agq-border)] border-b border-[var(--agq-border)]" dir="ltr">
        <div className="px-2 py-3 text-center">
          <div className="text-[10px] font-semibold text-[var(--agq-muted)]">{isAr ? 'صفقات التعلّم' : 'Learned'}</div>
          <div className="mt-1 font-mono text-[16px] font-extrabold leading-none tabular-nums text-[var(--agq-ink)]">
            {info.resolvedTrades}
          </div>
        </div>
        <div className="px-2 py-3 text-center">
          <div className="text-[10px] font-semibold text-[var(--agq-muted)]">{isAr ? 'الاحتمال' : 'Prior'}</div>
          <div className="mt-1 font-mono text-[16px] font-extrabold leading-none tabular-nums text-[var(--agq-ink)]">
            {info.resolvedTrades > 0 ? `${info.priorWinRatePct.toFixed(0)}%` : '—'}
          </div>
        </div>
        <div className="px-2 py-3 text-center">
          <div className="text-[10px] font-semibold text-[var(--agq-muted)]">{isAr ? 'الذاكرة' : 'Vault C'}</div>
          <div className="mt-1 font-mono text-[16px] font-extrabold leading-none tabular-nums text-[var(--agq-ink)]">
            {info.personalClosed}
          </div>
        </div>
      </div>

      {/* 5-TF Matrix */}
      <div className="border-b border-[var(--agq-border)] px-4 py-3">
        <div className="grid grid-cols-5 gap-1.5" dir="ltr">
          {CORE_TRAINING_TIMEFRAMES.map((tf) => {
            const s = summaryMap.get(tf);
            const count = s?.barCount ?? 0;
            const isActiveTf = tf === info.interval;
            const isSyncingTf = info.batchProgress?.currentTf === tf;
            const tone = s?.isDeep
              ? 'bg-[var(--agq-bull-soft)] text-[var(--agq-bull)] border-[var(--agq-bull-border)]'
              : count >= 800
                ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)] border-[var(--agq-gold-border)]'
                : 'bg-[var(--agq-surface)] text-[var(--agq-muted)] border-[var(--agq-border)]';
            return (
              <div
                key={tf}
                className={`flex flex-col items-center rounded-xl border px-1 py-2 font-mono ${tone} ${
                  isActiveTf ? 'ring-2 ring-[var(--agq-ink)]' : ''
                } ${isSyncingTf ? 'animate-pulse' : ''}`}
              >
                <span className="text-[10px] font-extrabold uppercase">{tf}</span>
                <span className="mt-0.5 text-[10px] font-bold tabular-nums">
                  {count > 0 ? (count >= 1000 ? `${(count / 1000).toFixed(1)}k` : count) : '—'}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* High-Contrast Action Buttons */}
      <div className="grid grid-cols-2 gap-2 p-3.5">
        <button
          type="button"
          disabled={busy}
          onClick={info.onTrainCurrent}
          className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[var(--agq-ink)] px-3 text-[11.5px] font-bold text-[var(--agq-card)] transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${info.status === 'training' ? 'animate-spin' : ''}`} />
          <span>{isAr ? `تعميق ${info.interval.toUpperCase()}` : `Deepen ${info.interval.toUpperCase()}`}</span>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={info.onTrainAll}
          className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-surface)] px-3 text-[11.5px] font-bold text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-card)] disabled:opacity-50 cursor-pointer"
        >
          <Database className={`h-3.5 w-3.5 ${info.status === 'batch' ? 'animate-pulse' : ''}`} />
          <span>{isAr ? 'مزامنة الكل (5)' : 'Sync All (5)'}</span>
        </button>
      </div>
    </section>
  );
}
