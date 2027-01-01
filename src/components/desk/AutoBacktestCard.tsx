import { useRef } from 'react';
import { Activity, FileSpreadsheet, RefreshCw, ShieldCheck, Trash2, AlertTriangle } from 'lucide-react';
import type { AutoTickBacktestState } from '../../hooks/useAutoTickBacktest';
import type { Language } from '../../quant/types';
import { SectionLabel } from './DeskPrimitives';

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
  const { suite, intrabarReport, tickReport, tickFileName, tickError } = state;

  const verdictTone =
    suite.verdict === 'ROBUST'
      ? 'text-[var(--agq-bull)]'
      : suite.verdict === 'SENSITIVE'
        ? 'text-[var(--agq-gold)]'
        : suite.verdict === 'FRAGILE'
          ? 'text-[var(--agq-bear)]'
          : 'text-[var(--agq-muted)]';

  const dotBg =
    suite.verdict === 'ROBUST'
      ? 'bg-[var(--agq-bull)]'
      : suite.verdict === 'SENSITIVE'
        ? 'bg-[var(--agq-gold)]'
        : suite.verdict === 'FRAGILE'
          ? 'bg-[var(--agq-bear)]'
          : 'bg-[var(--agq-muted)]';

  return (
    <section className="flex flex-col gap-2 border-t border-[var(--agq-border)] pt-3.5">
      <div className="flex items-center justify-between gap-2">
        <SectionLabel>{isAr ? 'الباكتيست الآلي واختبار السبريد' : 'Auto Backtest & Spread Stress'}</SectionLabel>
        <span className={`inline-flex items-center gap-1.5 text-[10.5px] font-bold ${verdictTone}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${dotBg}`} />
          <span>{isAr ? suite.labelAr : suite.labelEn}</span>
        </span>
      </div>

      <div className="overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/25 divide-y divide-[var(--agq-border)] text-[10.5px]">
        {/* 1m Intrabar auto-verification section */}
        <div className="flex flex-col gap-1.5 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-[var(--agq-ink)]">
              <Activity className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
              <span>{isAr ? 'تحقق داخلي تلقائي (1m)' : 'Auto 1m Intrabar Audit'}</span>
            </span>
            <button
              type="button"
              onClick={state.refreshSubBars}
              disabled={state.subBarLoading}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--agq-border)] bg-[var(--agq-surface)]/60 px-1.5 py-0.5 text-[9px] font-bold text-[var(--agq-muted)] transition-colors hover:border-[var(--agq-gold)] hover:text-[var(--agq-ink)] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-2.5 w-2.5 ${state.subBarLoading ? 'animate-spin' : ''}`} />
              <span>{isAr ? 'تحديث' : 'Refresh'}</span>
            </button>
          </div>

          <div className="flex items-center justify-between text-[9.5px] text-[var(--agq-muted)]">
            <span className="font-mono tabular-nums" dir="ltr">
              {state.subBarCount.toLocaleString()} {isAr ? 'شمعة 1m' : '1m bars'}
            </span>
            <span className="truncate max-w-[170px] font-mono text-[9px] text-[var(--agq-subtle)]" dir="ltr">
              {state.subBarSource ?? (isAr ? 'بانتظار المزامنة…' : 'Waiting sync…')}
            </span>
          </div>

          {intrabarReport ? (
            <div className="mt-0.5 flex flex-col gap-1.5 rounded-lg border border-[var(--agq-border)] bg-[var(--agq-surface)]/40 p-2">
              <div className="grid grid-cols-3 gap-1 text-center" dir="ltr">
                <div>
                  <div className="text-[8.5px] text-[var(--agq-muted)]">{isAr ? 'مغطّاة' : 'Covered'}</div>
                  <div className="font-mono text-[10.5px] font-bold tabular-nums text-[var(--agq-ink)]">
                    {intrabarReport.coveredTrades}/{intrabarReport.totalTrades}
                  </div>
                </div>
                <div>
                  <div className="text-[8.5px] text-[var(--agq-muted)]">{isAr ? 'مؤكدة' : 'Confirmed'}</div>
                  <div className="font-mono text-[10.5px] font-bold tabular-nums text-[var(--agq-bull)]">
                    {intrabarReport.confirmedCount}
                  </div>
                </div>
                <div>
                  <div className="text-[8.5px] text-[var(--agq-muted)]">{isAr ? 'انقلبت SL' : 'Flip SL'}</div>
                  <div
                    className={`font-mono text-[10.5px] font-bold tabular-nums ${
                      intrabarReport.flippedToSlCount > 0 ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-ink)]'
                    }`}
                  >
                    {intrabarReport.flippedToSlCount}
                  </div>
                </div>
              </div>
              {intrabarReport.coveredTrades > 0 && (
                <div className="flex items-center justify-between border-t border-[var(--agq-border)] pt-1 text-[9.5px]" dir="ltr">
                  <span className="font-mono tabular-nums text-[var(--agq-muted)]">
                    {formatSignedR(intrabarReport.originalNetR)} → {formatSignedR(intrabarReport.verifiedNetR)}
                  </span>
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      intrabarReport.deltaR < 0
                        ? 'text-[var(--agq-bear)]'
                        : intrabarReport.deltaR > 0
                          ? 'text-[var(--agq-bull)]'
                          : 'text-[var(--agq-muted)]'
                    }`}
                  >
                    Δ {formatSignedR(intrabarReport.deltaR)}
                  </span>
                </div>
              )}
              {intrabarReport.flippedToTpCount > 0 && (
                <div className="text-[9px] text-[var(--agq-bull)]">
                  {isAr
                    ? `تحسّنت ${intrabarReport.flippedToTpCount} صفقة إلى TP داخل الدقيقة.`
                    : `${intrabarReport.flippedToTpCount} trade(s) flipped to TP intrabar.`}
                </div>
              )}
            </div>
          ) : (
            <div className="text-[9.5px] text-[var(--agq-subtle)]">
              {isAr
                ? 'يعمل الفحص تلقائياً على الفريمات الأكبر من 1m فور توفر تداخل زمني.'
                : 'Auto-audit runs on timeframes above 1m once bars overlap trade windows.'}
            </div>
          )}
        </div>

        {/* 3-Scenario Spread Stress Matrix */}
        <div className="grid grid-cols-3 divide-x divide-[var(--agq-border)]" dir="ltr">
          {suite.scenarios.map((sc) => (
            <div key={sc.id} className="px-2 py-2 text-center">
              <div className="text-[8.5px] font-semibold text-[var(--agq-muted)] truncate">
                {isAr ? sc.labelAr : sc.labelEn}
              </div>
              <div className="text-[8px] font-mono text-[var(--agq-subtle)]">${sc.spreadPrice.toFixed(2)}</div>
              <div
                className={`mt-0.5 font-mono text-[10.5px] font-bold tabular-nums ${
                  sc.netR > 0
                    ? 'text-[var(--agq-bull)]'
                    : sc.netR < 0
                      ? 'text-[var(--agq-bear)]'
                      : 'text-[var(--agq-ink)]'
                }`}
              >
                {formatSignedR(sc.netR)}
              </div>
              <div className="font-mono text-[8.5px] tabular-nums text-[var(--agq-subtle)]">
                {sc.winRatePct}% · DD {sc.maxDrawdownR.toFixed(1)}R
              </div>
            </div>
          ))}
        </div>

        {/* IS vs OOS Expectancy Decay */}
        <div className="flex items-center justify-between gap-2 px-3 py-2 text-[10px]">
          <span className="inline-flex items-center gap-1.5 text-[var(--agq-muted)]">
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
            <span>{isAr ? 'مقارنة IS مقابل OOS' : 'IS vs OOS Decay'}</span>
          </span>
          <span className="font-mono text-[10px] font-bold tabular-nums text-[var(--agq-ink)]" dir="ltr">
            {formatSignedR(suite.isExpectancyR)} / {formatSignedR(suite.oosExpectancyR)}
            {suite.decayPct !== null && (
              <span
                className={`ml-1.5 ${
                  suite.decayPct < -35
                    ? 'text-[var(--agq-bear)]'
                    : suite.decayPct >= 0
                      ? 'text-[var(--agq-bull)]'
                      : 'text-[var(--agq-gold)]'
                }`}
              >
                ({suite.decayPct >= 0 ? '+' : ''}
                {suite.decayPct}%)
              </span>
            )}
          </span>
        </div>

        {/* Optional Local Dukascopy Bid/Ask Tick Replay */}
        <div className="flex flex-col gap-1.5 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-[var(--agq-ink)]">
              <FileSpreadsheet className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
              <span>{isAr ? 'إعادة تشغيل تيكات Bid/Ask (اختياري)' : 'Bid/Ask Tick Replay (Optional)'}</span>
            </span>
            {tickFileName && (
              <button
                type="button"
                onClick={state.clearTickFile}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--agq-border)] px-1.5 py-0.5 text-[9px] text-[var(--agq-muted)] hover:border-[var(--agq-bear)] hover:text-[var(--agq-bear)] cursor-pointer"
                title={isAr ? 'إزالة الملف' : 'Clear file'}
              >
                <Trash2 className="h-2.5 w-2.5" />
                <span>{isAr ? 'مسح' : 'Clear'}</span>
              </button>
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

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)]/50 px-2.5 py-1.5 text-[10px] font-bold text-[var(--agq-gold)] transition-colors hover:border-[var(--agq-gold)] hover:bg-[var(--agq-gold-soft)] cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>
              {tickFileName
                ? tickFileName
                : isAr
                  ? 'استيراد تيكات Dukascopy (CSV / JSON)'
                  : 'Import Dukascopy Ticks (CSV / JSON)'}
            </span>
          </button>

          {tickError && (
            <div className="inline-flex items-center gap-1 text-[9.5px] text-[var(--agq-bear)]">
              <AlertTriangle className="h-3 w-3 shrink-0" />
              <span>{tickError}</span>
            </div>
          )}

          {tickReport && (
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--agq-border)] bg-[var(--agq-surface)]/40 p-2 text-center" dir="ltr">
              <div>
                <div className="text-[8.5px] text-[var(--agq-muted)]">{isAr ? 'التيكات' : 'Ticks'}</div>
                <div className="font-mono text-[10px] font-bold tabular-nums text-[var(--agq-ink)]">
                  {tickReport.sampleCount.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[8.5px] text-[var(--agq-muted)]">{isAr ? 'متوسط/أقصى سبريد' : 'Mean/Max Spr'}</div>
                <div className="font-mono text-[9.5px] font-bold tabular-nums text-[var(--agq-gold)]">
                  {tickReport.meanSpread !== null && tickReport.maxSpread !== null
                    ? `$${tickReport.meanSpread.toFixed(2)}/$${tickReport.maxSpread.toFixed(2)}`
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-[8.5px] text-[var(--agq-muted)]">{isAr ? 'صافي Tick / SL' : 'Tick NetR / SL'}</div>
                <div
                  className={`font-mono text-[10px] font-bold tabular-nums ${
                    tickReport.verifiedNetR < 0 ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-bull)]'
                  }`}
                >
                  {formatSignedR(tickReport.verifiedNetR)} ({tickReport.flippedToSlCount})
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Honest footnote */}
        <p className="px-3 py-2 text-[9.5px] leading-relaxed text-[var(--agq-subtle)]">
          {isAr ? suite.noteAr : suite.noteEn}
        </p>
      </div>
    </section>
  );
}
