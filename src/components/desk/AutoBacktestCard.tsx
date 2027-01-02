import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  GitBranch,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import type { AutoTickBacktestState } from '../../hooks/useAutoTickBacktest';
import type { Language } from '../../quant/types';

interface AutoBacktestCardProps {
  state: AutoTickBacktestState;
  lang: Language;
}

function formatSignedR(value: number): string {
  const fixed = value.toFixed(2);
  return `${value >= 0 ? '+' : ''}${fixed}R`;
}

export function AutoBacktestCard({ state, lang }: AutoBacktestCardProps) {
  const isAr = lang === 'ar';
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [repoDraft, setRepoDraft] = useState<string>(state.remoteFeedInput);
  const {
    suite,
    intrabarReport,
    tickReport,
    tickFileName,
    tickError,
    remoteFeedInput,
    remoteFeedLoading,
    remoteFeedSource,
    remoteFeedUpdatedAt,
    remoteFeedError,
  } = state;

  useEffect(() => {
    setRepoDraft(remoteFeedInput);
  }, [remoteFeedInput]);

  const isBear = suite.verdict === 'FRAGILE';
  const isBull = suite.verdict === 'ROBUST';
  const isWarn = suite.verdict === 'SENSITIVE';

  const bannerCls = isBull
    ? 'bg-[var(--agq-bull-soft)] text-[var(--agq-bull)] border-[var(--agq-bull-border)]'
    : isBear
      ? 'bg-[var(--agq-bear-soft)] text-[var(--agq-bear)] border-[var(--agq-bear-border)]'
      : isWarn
        ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)] border-[var(--agq-gold-border)]'
        : 'bg-[var(--agq-surface)] text-[var(--agq-ink)] border-[var(--agq-border-strong)]';

  const VerdictIcon = isBull ? ShieldCheck : ShieldAlert;
  const draftChanged = repoDraft.trim() !== remoteFeedInput.trim();
  const isLinked = Boolean(remoteFeedInput.trim() || remoteFeedSource);

  return (
    <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
      {/* Bold Verdict Header Banner */}
      <div className={`flex items-start justify-between gap-3 border-b px-4 py-3.5 ${bannerCls}`}>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <VerdictIcon className="h-4 w-4 shrink-0" />
            <h3 className="text-[13px] font-extrabold leading-tight">
              {isAr ? suite.labelAr : suite.labelEn}
            </h3>
          </div>
          <p className="mt-1 text-[11px] font-medium leading-snug text-[var(--agq-ink)]/85">
            {isAr ? suite.noteAr : suite.noteEn}
          </p>
        </div>
        <span className="shrink-0 font-mono text-[10px] font-bold uppercase tracking-wider opacity-80" dir="ltr">
          1m · Stress
        </span>
      </div>

      {/* 3-Column Bold Spread Stress KPI Grid */}
      <div className="grid grid-cols-3 divide-x divide-[var(--agq-border)] border-b border-[var(--agq-border)]" dir="ltr">
        {suite.scenarios.map((sc, idx) => {
          const valColor =
            sc.netR > 0
              ? 'text-[var(--agq-bull)]'
              : sc.netR < 0
                ? 'text-[var(--agq-bear)]'
                : 'text-[var(--agq-ink)]';
          return (
            <div
              key={sc.id}
              className={`flex flex-col items-center px-2 py-3.5 text-center ${
                idx === 0 ? 'bg-[var(--agq-card)]' : 'bg-[var(--agq-surface)]/35'
              }`}
            >
              <span className="text-[10px] font-bold text-[var(--agq-ink)]">
                {idx === 0 ? (isAr ? 'الأساسي' : 'Base') : idx === 1 ? '×2' : '×3'}
              </span>
              <span className="font-mono text-[9.5px] font-medium text-[var(--agq-muted)] tabular-nums">
                ${sc.spreadPrice.toFixed(2)}
              </span>
              <span className={`mt-1.5 font-mono text-[16px] font-extrabold leading-none tabular-nums ${valColor}`}>
                {formatSignedR(sc.netR)}
              </span>
              <span className="mt-1.5 font-mono text-[9.5px] font-semibold text-[var(--agq-muted)] tabular-nums">
                {sc.winRatePct}% · DD {sc.maxDrawdownR.toFixed(1)}R
              </span>
            </div>
          );
        })}
      </div>

      {/* Side-by-Side IS vs OOS Comparison */}
      <div className="grid grid-cols-2 divide-x divide-[var(--agq-border)] border-b border-[var(--agq-border)]" dir="ltr">
        <div className="px-4 py-3">
          <div className="text-[10px] font-semibold text-[var(--agq-muted)]">
            {isAr ? 'داخل العيّنة (IS)' : 'In-Sample (IS)'}
          </div>
          <div
            className={`mt-1 font-mono text-[15px] font-extrabold tabular-nums ${
              suite.isExpectancyR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
            }`}
          >
            {formatSignedR(suite.isExpectancyR)}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="flex items-center justify-between text-[10px] font-semibold text-[var(--agq-muted)]">
            <span>{isAr ? 'خارج العيّنة (OOS)' : 'Out-of-Sample'}</span>
            {suite.decayPct !== null && (
              <span
                className={`font-mono font-bold tabular-nums ${
                  suite.decayPct < 0 ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-bull)]'
                }`}
              >
                {suite.decayPct >= 0 ? '+' : ''}
                {suite.decayPct}%
              </span>
            )}
          </div>
          <div
            className={`mt-1 font-mono text-[15px] font-extrabold tabular-nums ${
              suite.oosExpectancyR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
            }`}
          >
            {formatSignedR(suite.oosExpectancyR)}
          </div>
        </div>
      </div>

      {/* 1m Intrabar Audit Bar */}
      <div className="border-b border-[var(--agq-border)] px-4 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[12px] font-bold text-[var(--agq-ink)]">
              {isAr ? 'فحص الدقيقة التلقائي' : 'Auto 1m Audit'}
            </div>
            <div className="mt-0.5 font-mono text-[10px] text-[var(--agq-muted)] tabular-nums" dir="ltr">
              {state.subBarCount.toLocaleString()} bars
              {state.subBarSpan.days > 0 ? ` (${state.subBarSpan.days}d)` : ''} · {state.subBarSource ?? '—'}
            </div>
          </div>
          <button
            type="button"
            onClick={state.refreshSubBars}
            disabled={state.subBarLoading}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-surface)] px-2.5 text-[11px] font-bold text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-card)] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${state.subBarLoading ? 'animate-spin' : ''}`} />
            <span>{isAr ? 'تحديث' : 'Sync'}</span>
          </button>
        </div>

        {intrabarReport && (
          <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-[var(--agq-surface)] p-2.5 text-center" dir="ltr">
            <div>
              <div className="text-[9.5px] font-medium text-[var(--agq-muted)]">{isAr ? 'مغطّاة' : 'Covered'}</div>
              <div className="mt-0.5 font-mono text-[13px] font-extrabold tabular-nums text-[var(--agq-ink)]">
                {intrabarReport.coveredTrades}/{intrabarReport.totalTrades}
              </div>
            </div>
            <div>
              <div className="text-[9.5px] font-medium text-[var(--agq-muted)]">{isAr ? 'مؤكدة' : 'Confirmed'}</div>
              <div className="mt-0.5 font-mono text-[13px] font-extrabold tabular-nums text-[var(--agq-bull)]">
                {intrabarReport.confirmedCount}
              </div>
            </div>
            <div>
              <div className="text-[9.5px] font-medium text-[var(--agq-muted)]">{isAr ? 'انقلبت SL' : 'Flipped SL'}</div>
              <div
                className={`mt-0.5 font-mono text-[13px] font-extrabold tabular-nums ${
                  intrabarReport.flippedToSlCount > 0 ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-ink)]'
                }`}
              >
                {intrabarReport.flippedToSlCount}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Automated GitHub Dukascopy Sync + Local Tick File Import */}
      <div className="px-4 py-3.5">
        <div className="mb-3 rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/45 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-[var(--agq-ink)]">
              <GitBranch className="h-3.5 w-3.5 text-[var(--agq-gold)] shrink-0" />
              <span>{isAr ? 'مزامنة Dukascopy التلقائية (GitHub)' : 'Auto Dukascopy Sync (GitHub)'}</span>
            </div>
            {remoteFeedSource && (
              <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold text-[var(--agq-bull)]">
                <CheckCircle2 className="h-3 w-3 shrink-0" />
                <span>{isAr ? 'متصل' : 'Synced'}</span>
              </span>
            )}
          </div>

          <form
            className="mt-2 flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!draftChanged && isLinked) {
                state.syncRemoteFeed();
              } else {
                state.saveRemoteFeed(repoDraft);
              }
            }}
          >
            <input
              type="text"
              dir="ltr"
              value={repoDraft}
              onChange={(e) => setRepoDraft(e.target.value)}
              placeholder="owner/repo  (ex: ali/gold-quant)"
              aria-label={isAr ? 'مستودع GitHub أو رابط التيكات' : 'GitHub repo or raw ticks URL'}
              className="h-9 min-w-0 flex-1 rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-card)] px-2.5 font-mono text-[11px] text-[var(--agq-ink)] placeholder:text-[var(--agq-subtle)] focus:border-[var(--agq-gold)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={remoteFeedLoading}
              className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-ink)] px-2.5 text-[11px] font-bold text-[var(--agq-card)] transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3 w-3 ${remoteFeedLoading ? 'animate-spin' : ''}`} />
              <span>
                {!draftChanged && isLinked ? (isAr ? 'مزامنة' : 'Sync') : isAr ? 'ربط' : 'Link'}
              </span>
            </button>
            {isLinked && (
              <button
                type="button"
                onClick={() => {
                  setRepoDraft('');
                  state.clearRemoteFeed();
                }}
                aria-label={isAr ? 'فصل المستودع' : 'Unlink repo'}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--agq-border-strong)] text-[var(--agq-bear)] hover:bg-[var(--agq-bear-soft)] cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </form>

          <p className="mt-1.5 text-[10px] leading-snug text-[var(--agq-muted)]">
            {remoteFeedUpdatedAt && remoteFeedSource
              ? `${remoteFeedSource} · ${remoteFeedUpdatedAt.slice(0, 16).replace('T', ' ')}Z`
              : isAr
                ? 'بعد ربط المشروع بـ GitHub، يجمع Workflow تيكات Bid/Ask كل 6 ساعات ويسحبها تلقائياً.'
                : 'Once pushed to GitHub, the scheduled workflow syncs Bid/Ask ticks every 6h automatically.'}
          </p>

          {remoteFeedError && (
            <div className="mt-1.5 inline-flex items-center gap-1.5 text-[10px] font-semibold text-[var(--agq-bear)]">
              <AlertTriangle className="h-3 w-3 shrink-0" />
              <span>{remoteFeedError}</span>
            </div>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,.json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void state.importTickFile(file);
            e.target.value = '';
          }}
        />

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex h-10 flex-1 items-center justify-center gap-2 rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-surface)] px-3 text-[11.5px] font-bold text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-card)] cursor-pointer"
          >
            {tickFileName ? <FileSpreadsheet className="h-4 w-4 shrink-0" /> : <Upload className="h-4 w-4 shrink-0" />}
            <span className="truncate">
              {tickFileName ?? (isAr ? 'أو استيراد ملف Bid/Ask يدوياً' : 'Or import Bid/Ask file manually')}
            </span>
          </button>

          {tickFileName && (
            <button
              type="button"
              onClick={state.clearTickFile}
              aria-label={isAr ? 'مسح الملف' : 'Clear file'}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--agq-border-strong)] text-[var(--agq-bear)] hover:bg-[var(--agq-bear-soft)] cursor-pointer"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>

        {tickError && (
          <div className="mt-2 inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-[var(--agq-bear)]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{tickError}</span>
          </div>
        )}

        {tickReport && (
          <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-[var(--agq-surface)] p-2.5 text-center" dir="ltr">
            <div>
              <div className="text-[9.5px] text-[var(--agq-muted)]">{isAr ? 'التيكات' : 'Ticks'}</div>
              <div className="mt-0.5 font-mono text-[12px] font-extrabold tabular-nums text-[var(--agq-ink)]">
                {tickReport.sampleCount.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-[9.5px] text-[var(--agq-muted)]">{isAr ? 'السبريد' : 'Spread'}</div>
              <div className="mt-0.5 font-mono text-[11px] font-extrabold tabular-nums text-[var(--agq-gold)]">
                {tickReport.meanSpread !== null && tickReport.maxSpread !== null
                  ? `$${tickReport.meanSpread.toFixed(2)}/$${tickReport.maxSpread.toFixed(2)}`
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-[9.5px] text-[var(--agq-muted)]">{isAr ? 'الصافي / SL' : 'NetR / SL'}</div>
              <div
                className={`mt-0.5 font-mono text-[12px] font-extrabold tabular-nums ${
                  tickReport.verifiedNetR < 0 ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-bull)]'
                }`}
              >
                {formatSignedR(tickReport.verifiedNetR)} ({tickReport.flippedToSlCount})
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
