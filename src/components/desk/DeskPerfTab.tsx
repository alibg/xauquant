import { useMemo } from 'react';
import type { Translations } from '../../i18n/translations';
import { evaluateStatisticalCalibration } from '../../quant/calibration';
import type { BacktestResult, EngineSettings, Language } from '../../quant/types';
import { SwitchKnob } from './DeskPrimitives';

interface DeskPerfTabProps {
  backtest: BacktestResult | null;
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  t: Translations;
  lang: Language;
}

export function DeskPerfTab({
  backtest,
  settings,
  onUpdateSettings,
  t,
  lang,
}: DeskPerfTabProps) {
  const isAr = lang === 'ar';

  const calibrationReport = useMemo(
    () => (backtest ? evaluateStatisticalCalibration(backtest.trades) : null),
    [backtest],
  );

  if (!backtest) {
    return (
      <section className="rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] px-5 py-12 text-center shadow-sm">
        <span className="text-[12px] font-semibold text-[var(--agq-muted)]">—</span>
      </section>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* 1) ELEVATED 2x2 QUANTITATIVE PERFORMANCE KPI CARD */}
      <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
        <div className="border-b border-[var(--agq-border)] px-4 py-3">
          <h3 className="text-[12.5px] font-extrabold text-[var(--agq-ink)]">
            {isAr ? 'ملخص الأداء الكمي' : 'Quantitative Summary'}
          </h3>
        </div>
        <div className="grid grid-cols-2 divide-x divide-y divide-[var(--agq-border)]">
          {[
            {
              lbl: t.metricWinRate,
              val: `${backtest.metrics.winRatePct.toFixed(1)}%`,
              tone: 'text-[var(--agq-ink)]',
            },
            {
              lbl: t.metricProfitFactor,
              val: backtest.metrics.profitFactor.toFixed(2),
              tone:
                backtest.metrics.profitFactor >= 1
                  ? 'text-[var(--agq-bull)]'
                  : 'text-[var(--agq-bear)]',
            },
            {
              lbl: t.metricExpectancy,
              val: `${backtest.metrics.expectancyR >= 0 ? '+' : ''}${backtest.metrics.expectancyR.toFixed(2)}R`,
              tone:
                backtest.metrics.expectancyR >= 0
                  ? 'text-[var(--agq-bull)]'
                  : 'text-[var(--agq-bear)]',
            },
            {
              lbl: t.metricMaxDd,
              val: `-${backtest.metrics.maxDrawdownPct.toFixed(1)}%`,
              tone: 'text-[var(--agq-bear)]',
            },
          ].map((k) => (
            <div key={k.lbl} className="px-4 py-3.5">
              <div className="text-[10.5px] font-semibold text-[var(--agq-muted)]">{k.lbl}</div>
              <div
                dir="ltr"
                className={`mt-1 font-mono text-[20px] font-extrabold leading-none tabular-nums ${k.tone}`}
              >
                {k.val}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 2) ELEVATED STATISTICAL CALIBRATION (DSR · BOOTSTRAP · WALK-FORWARD) */}
      {calibrationReport && (
        <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
          <div className="border-b border-[var(--agq-border)] px-4 py-3">
            <h3 className="text-[12.5px] font-extrabold text-[var(--agq-ink)]">
              {isAr ? 'المعايرة الإحصائية (DSR · Bootstrap)' : 'Statistical Calibration (DSR · Bootstrap)'}
            </h3>
          </div>

          <div
            className="grid grid-cols-3 divide-x divide-[var(--agq-border)] border-b border-[var(--agq-border)] text-center font-mono tabular-nums"
            dir="ltr"
          >
            <div className="px-2 py-3.5">
              <div className="font-sans text-[10px] font-semibold text-[var(--agq-muted)]">DSR</div>
              <div className="mt-1 text-[16px] font-extrabold text-[var(--agq-gold)]">
                {(calibrationReport.deflatedSharpeProb * 100).toFixed(0)}%
              </div>
            </div>
            <div className="px-2 py-3.5">
              <div className="font-sans text-[10px] font-semibold text-[var(--agq-muted)]">
                {isAr ? 'مدى التوقع' : 'EXP P5–P95'}
              </div>
              <div className="mt-1 text-[12.5px] font-extrabold text-[var(--agq-ink)]">
                {calibrationReport.bootstrap.expectancyP5R.toFixed(2)}..
                {calibrationReport.bootstrap.expectancyP95R.toFixed(2)}R
              </div>
            </div>
            <div className="px-2 py-3.5">
              <div className="font-sans text-[10px] font-semibold text-[var(--agq-muted)]">DD P95</div>
              <div className="mt-1 text-[16px] font-extrabold text-[var(--agq-bear)]">
                -{calibrationReport.bootstrap.maxDrawdownP95R.toFixed(1)}R
              </div>
            </div>
          </div>

          {calibrationReport.walkForwardFolds.length > 0 && (
            <div
              dir="ltr"
              className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-[var(--agq-border)] px-4 py-2.5 font-mono text-[11px] tabular-nums text-[var(--agq-muted)]"
            >
              {calibrationReport.walkForwardFolds.map((f) => (
                <span key={f.foldIndex}>
                  F{f.foldIndex}:{' '}
                  <strong className={f.netR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}>
                    {f.netR >= 0 ? '+' : ''}
                    {f.netR.toFixed(1)}R
                  </strong>
                </span>
              ))}
            </div>
          )}

          <p className="px-4 py-3 text-[11px] leading-relaxed text-[var(--agq-muted)]">
            {isAr ? calibrationReport.summaryAr : calibrationReport.summaryEn}
          </p>
        </section>
      )}

      {/* 3) ELEVATED EXECUTION CONTROLS */}
      <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
        <div className="border-b border-[var(--agq-border)] px-4 py-3">
          <h3 className="text-[12.5px] font-extrabold text-[var(--agq-ink)]">
            {isAr ? 'إعدادات التنفيذ' : 'Execution Controls'}
          </h3>
        </div>

        <div className="divide-y divide-[var(--agq-border)]">
          <button
            type="button"
            onClick={() => onUpdateSettings({ highPrecisionOnly: !settings.highPrecisionOnly })}
            className="flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
          >
            <div className="flex min-w-0 flex-col">
              <span className="text-[12px] font-bold text-[var(--agq-ink)]">
                {t.precisionLabel}
              </span>
              <span className="mt-0.5 text-[10.5px] text-[var(--agq-muted)]">
                {settings.highPrecisionOnly ? t.precisionOn : t.precisionOff}
              </span>
            </div>
            <SwitchKnob on={settings.highPrecisionOnly} />
          </button>

          <button
            type="button"
            onClick={() => onUpdateSettings({ usePartialTp: !settings.usePartialTp })}
            className="flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
          >
            <div className="flex min-w-0 flex-col">
              <span className="text-[12px] font-bold text-[var(--agq-ink)]">
                {t.partialTpLabel}
              </span>
              <span className="mt-0.5 text-[10.5px] text-[var(--agq-muted)]">
                {settings.usePartialTp ? t.partialTpOn : t.partialTpOff}
              </span>
            </div>
            <SwitchKnob on={settings.usePartialTp} />
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdateSettings({
                newsShieldEnabled: settings.newsShieldEnabled === false,
              })
            }
            className="flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
          >
            <div className="flex min-w-0 flex-col">
              <span className="text-[12px] font-bold text-[var(--agq-ink)]">
                {isAr ? 'درع الأخبار الاقتصادية' : 'Economic News Shield'}
              </span>
              <span className="mt-0.5 text-[10.5px] text-[var(--agq-muted)]">
                {settings.newsShieldEnabled !== false
                  ? isAr
                    ? 'حظر التنبيهات 20 د قبل / 10 د بعد الأخبار القوية'
                    : 'Blocks alerts 20m before / 10m after high-impact news'
                  : isAr
                    ? 'متوقف'
                    : 'Disabled'}
              </span>
            </div>
            <SwitchKnob on={settings.newsShieldEnabled !== false} />
          </button>

          <div className="flex min-h-[56px] items-center justify-between gap-3 px-4 py-3">
            <div className="flex min-w-0 flex-col">
              <span className="text-[12px] font-bold text-[var(--agq-ink)]">
                {isAr ? 'معايرة فرق الوسيط ($)' : 'Broker Price Offset ($)'}
              </span>
              <span className="mt-0.5 text-[10.5px] text-[var(--agq-muted)]">
                {isAr
                  ? 'إزاحة السعر لمطابقة منصة وسيطك'
                  : 'Shift feed price to match your broker quote'}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5" dir="ltr">
              <input
                type="number"
                step="0.10"
                min="-25"
                max="25"
                value={settings.brokerPriceOffset ?? 0}
                onChange={(e) => {
                  const parsed = Number.parseFloat(e.target.value);
                  const clamped = Number.isFinite(parsed)
                    ? Math.max(-25, Math.min(25, Number(parsed.toFixed(2))))
                    : 0;
                  onUpdateSettings({ brokerPriceOffset: clamped });
                }}
                aria-label={isAr ? 'معايرة فرق الوسيط' : 'Broker price offset'}
                className="h-9 w-20 rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-bg)] px-2 text-center font-mono text-[12px] font-bold tabular-nums text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
              />
              {(settings.brokerPriceOffset ?? 0) !== 0 && (
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ brokerPriceOffset: 0 })}
                  title={isAr ? 'إعادة ضبط إلى 0' : 'Reset to 0'}
                  className="h-9 rounded-lg border border-[var(--agq-border-strong)] px-2.5 font-mono text-[11px] font-bold text-[var(--agq-muted)] hover:text-[var(--agq-ink)] cursor-pointer"
                >
                  0
                </button>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
