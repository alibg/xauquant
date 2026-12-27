import { BrainCircuit, Clock3, Download, Flame, Play, Save, Scale, ShieldAlert, SlidersHorizontal, Trash2, Vault } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Translations } from '../i18n/translations';
import { exportTradesCsv, formatPrice, formatTimestamp, formatUsd } from '../quant/format';
import { runIfcaComparison, type IfcaComparisonResult } from '../quant/ifcaEngine';
import { runSrpcComparison, type SrpcComparisonResult } from '../quant/srpcEngine';
import type {
  AnalysisSnapshot,
  BacktestResult,
  EngineSettings,
  JournalEntry,
  Language,
  MarketSymbol,
  OptimizerCandidate,
  Timeframe,
} from '../quant/types';

interface BacktestViewProps {
  symbol: MarketSymbol;
  interval: Timeframe;
  lookbackBars: number;
  onChangeLookback: (n: number) => void;
  onChangeSymbol: (s: MarketSymbol) => void;
  onChangeInterval: (iv: Timeframe) => void;
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  snapshot?: AnalysisSnapshot | null;
  result: BacktestResult | null;
  savedReports: BacktestResult[];
  optimizerResults: OptimizerCandidate[];
  optimizing: boolean;
  onRunOptimizer: () => void;
  onApplyCandidate: (c: OptimizerCandidate) => void;
  onSaveReport: (report: BacktestResult) => void;
  onDeleteReport: (id: string) => void;
  onRunRefresh: () => void;
  journal?: JournalEntry[];
  loading: boolean;
  t: Translations;
  lang: Language;
}

const INTERVALS: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];
const LOOKBACK_OPTIONS = [420, 800, 1500, 3000, 4000];

function MonteCarloChart({
  mc,
  startBalance,
}: {
  mc: BacktestResult['monteCarlo'];
  startBalance: number;
}) {
  if (mc.iterations === 0 || mc.p50Curve.length < 2) {
    return <div className="flex h-44 items-center justify-center text-xs text-[var(--agq-subtle)]">—</div>;
  }

  const width = 920;
  const height = 210;
  const padL = 64;
  const padR = 16;
  const padT = 16;
  const padB = 24;

  const allVals = [...mc.p5Curve, ...mc.p95Curve, startBalance];
  const minVal = Math.min(...allVals) * 0.98;
  const maxVal = Math.max(...allVals) * 1.02;
  const span = Math.max(1, maxVal - minVal);
  const steps = mc.p50Curve.length - 1;

  const xOf = (i: number) => padL + (i / Math.max(1, steps)) * (width - padL - padR);
  const yOf = (v: number) => padT + ((maxVal - v) / span) * (height - padT - padB);
  const toPath = (arr: number[]) =>
    arr.map((v, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`).join(' ');

  const bandPath = `${toPath(mc.p95Curve)} L ${mc.p5Curve
    .slice()
    .reverse()
    .map((v, idx) => `${xOf(steps - idx).toFixed(1)} ${yOf(v).toFixed(1)}`)
    .join(' L ')} Z`;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-52 w-full" preserveAspectRatio="none">
      {[minVal, startBalance, maxVal].map((tv, i) => (
        <g key={i}>
          <line
            x1={padL}
            y1={yOf(tv)}
            x2={width - padR}
            y2={yOf(tv)}
            stroke={i === 1 ? 'var(--agq-gold-border)' : 'rgba(148,163,184,0.12)'}
            strokeDasharray={i === 1 ? '4 4' : '2 3'}
          />
          <text
            x={padL - 8}
            y={yOf(tv) + 3.5}
            textAnchor="end"
            fill="var(--agq-muted)"
            fontSize="10"
            fontFamily="IBM Plex Mono"
          >
            ${Math.round(tv).toLocaleString('en-US')}
          </text>
        </g>
      ))}
      <path d={bandPath} fill="rgba(56, 189, 248, 0.08)" />
      {mc.samplePaths.slice(0, 12).map((path, idx) => (
        <path
          key={idx}
          d={toPath(path)}
          fill="none"
          stroke="rgba(148, 163, 184, 0.16)"
          strokeWidth="1"
        />
      ))}
      <path d={toPath(mc.p95Curve)} fill="none" stroke="#10B981" strokeWidth="1.4" strokeDasharray="4 3" />
      <path d={toPath(mc.p5Curve)} fill="none" stroke="#EF4444" strokeWidth="1.4" strokeDasharray="4 3" />
      <path d={toPath(mc.p50Curve)} fill="none" stroke="var(--agq-gold)" strokeWidth="2.2" />
    </svg>
  );
}

function EquityChart({
  curve,
  startBalance,
}: {
  curve: BacktestResult['equityCurve'];
  startBalance: number;
}) {
  if (curve.length < 2) {
    return (
      <div className="flex h-52 items-center justify-center text-xs text-[var(--agq-subtle)]">
        —
      </div>
    );
  }

  const width = 920;
  const height = 220;
  const padL = 64;
  const padR = 16;
  const padT = 16;
  const padB = 26;

  const vals = curve.map((p) => p.equity);
  const minVal = Math.min(startBalance, ...vals) * 0.992;
  const maxVal = Math.max(startBalance, ...vals) * 1.008;
  const span = Math.max(1, maxVal - minVal);

  const xOf = (idx: number) => padL + (idx / Math.max(1, curve.length - 1)) * (width - padL - padR);
  const yOf = (val: number) => padT + ((maxVal - val) / span) * (height - padT - padB);

  const linePath = curve
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${xOf(idx).toFixed(1)} ${yOf(p.equity).toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${xOf(curve.length - 1).toFixed(1)} ${(height - padB).toFixed(1)} L ${xOf(0).toFixed(1)} ${(height - padB).toFixed(1)} Z`;
  const baselineY = yOf(startBalance);
  const endedPositive = curve[curve.length - 1].equity >= startBalance;
  const stroke = endedPositive ? '#10B981' : '#EF4444';

  const gridTicks = [minVal, startBalance, maxVal];

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-56 w-full" preserveAspectRatio="none">
      <defs>
        <linearGradient id="eqFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.24" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.0" />
        </linearGradient>
      </defs>

      {gridTicks.map((tv, i) => (
        <g key={i}>
          <line
            x1={padL}
            y1={yOf(tv)}
            x2={width - padR}
            y2={yOf(tv)}
            stroke={i === 1 ? 'var(--agq-gold-border)' : 'rgba(148,163,184,0.12)'}
            strokeDasharray={i === 1 ? '4 4' : '2 3'}
          />
          <text
            x={padL - 8}
            y={yOf(tv) + 3.5}
            textAnchor="end"
            fill="var(--agq-muted)"
            fontSize="10"
            fontFamily="IBM Plex Mono"
          >
            ${Math.round(tv).toLocaleString('en-US')}
          </text>
        </g>
      ))}

      <line
        x1={padL}
        y1={baselineY}
        x2={width - padR}
        y2={baselineY}
        stroke="var(--agq-gold-border)"
        strokeWidth="1"
        strokeDasharray="5 4"
      />
      <path d={areaPath} fill="url(#eqFill)" />
      <path d={linePath} fill="none" stroke={stroke} strokeWidth="2" />
    </svg>
  );
}

function SrpcComparisonChart({
  baselineCurve,
  srpcCurve,
  startBalance,
}: {
  baselineCurve: number[];
  srpcCurve: number[];
  startBalance: number;
}) {
  if (baselineCurve.length < 2 || srpcCurve.length < 2) {
    return <div className="flex h-44 items-center justify-center text-xs text-[var(--agq-subtle)]">—</div>;
  }

  const width = 920;
  const height = 200;
  const padL = 64;
  const padR = 16;
  const padT = 16;
  const padB = 22;

  const allVals = [...baselineCurve, ...srpcCurve, startBalance];
  const minVal = Math.min(...allVals) * 0.992;
  const maxVal = Math.max(...allVals) * 1.008;
  const span = Math.max(1, maxVal - minVal);
  const steps = Math.max(1, baselineCurve.length - 1);

  const xOf = (i: number) => padL + (i / steps) * (width - padL - padR);
  const yOf = (v: number) => padT + ((maxVal - v) / span) * (height - padT - padB);
  const toPath = (arr: number[]) =>
    arr.map((v, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`).join(' ');

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-48 w-full" preserveAspectRatio="none">
      {[minVal, startBalance, maxVal].map((tv, i) => (
        <g key={i}>
          <line
            x1={padL}
            y1={yOf(tv)}
            x2={width - padR}
            y2={yOf(tv)}
            stroke={i === 1 ? 'var(--agq-gold-border)' : 'rgba(148,163,184,0.14)'}
            strokeDasharray={i === 1 ? '4 4' : '2 3'}
          />
          <text
            x={padL - 8}
            y={yOf(tv) + 3.5}
            textAnchor="end"
            fill="var(--agq-muted)"
            fontSize="10"
            fontFamily="IBM Plex Mono"
          >
            ${Math.round(tv).toLocaleString('en-US')}
          </text>
        </g>
      ))}
      <path
        d={toPath(baselineCurve)}
        fill="none"
        stroke="var(--agq-muted)"
        strokeOpacity="0.65"
        strokeWidth="1.6"
        strokeDasharray="5 4"
      />
      <path
        d={toPath(srpcCurve)}
        fill="none"
        stroke="var(--agq-gold)"
        strokeWidth="2.4"
      />
    </svg>
  );
}

function SrpcBenchmarkSection({ cmp, startBalance, lang }: { cmp: SrpcComparisonResult; startBalance: number; lang: Language }) {
  const verdictMeta =
    cmp.verdict === 'SRPC_BETTER'
      ? {
          label: lang === 'ar' ? 'SR-PC متفوّق على العينة الحالية' : 'SR-PC Outperformed',
          cls: 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]',
        }
      : cmp.verdict === 'BASELINE_BETTER'
        ? {
            label: lang === 'ar' ? 'المحرك الحالي أفضل هنا' : 'Baseline Stronger Here',
            cls: 'border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]',
          }
        : {
            label: lang === 'ar' ? 'أداء متقارب (حماية تراجع)' : 'Mixed / Risk-Shifted',
            cls: 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]',
          };

  const rows: Array<{
    label: string;
    base: string;
    srpc: string;
    delta: string;
    good: boolean | null;
  }> = [
    {
      label: lang === 'ar' ? 'العائد الصافي' : 'Net Return',
      base: `${cmp.baseline.totalReturnPct >= 0 ? '+' : ''}${cmp.baseline.totalReturnPct.toFixed(2)}%`,
      srpc: `${cmp.srpc.totalReturnPct >= 0 ? '+' : ''}${cmp.srpc.totalReturnPct.toFixed(2)}%`,
      delta: `${cmp.returnDeltaPct >= 0 ? '+' : ''}${cmp.returnDeltaPct.toFixed(2)}%`,
      good: cmp.returnDeltaPct > 0.05 ? true : cmp.returnDeltaPct < -0.05 ? false : null,
    },
    {
      label: lang === 'ar' ? 'أقصى تراجع (DD)' : 'Max Drawdown',
      base: `-${cmp.baseline.maxDrawdownPct.toFixed(2)}%`,
      srpc: `-${cmp.srpc.maxDrawdownPct.toFixed(2)}%`,
      delta: `${cmp.drawdownDeltaPct >= 0 ? '+' : ''}${cmp.drawdownDeltaPct.toFixed(2)}%`,
      good: cmp.drawdownDeltaPct < -0.05 ? true : cmp.drawdownDeltaPct > 0.05 ? false : null,
    },
    {
      label: lang === 'ar' ? 'التوقع (Expectancy)' : 'Expectancy (R)',
      base: `${cmp.baseline.expectancyR >= 0 ? '+' : ''}${cmp.baseline.expectancyR.toFixed(2)}R`,
      srpc: `${cmp.srpc.expectancyR >= 0 ? '+' : ''}${cmp.srpc.expectancyR.toFixed(2)}R`,
      delta: `${cmp.expectancyDeltaR >= 0 ? '+' : ''}${cmp.expectancyDeltaR.toFixed(2)}R`,
      good: cmp.expectancyDeltaR > 0.01 ? true : cmp.expectancyDeltaR < -0.01 ? false : null,
    },
    {
      label: lang === 'ar' ? 'نسبة الفوز' : 'Win Rate',
      base: `${cmp.baseline.winRatePct.toFixed(1)}%`,
      srpc: `${cmp.srpc.winRatePct.toFixed(1)}%`,
      delta: `${(cmp.srpc.winRatePct - cmp.baseline.winRatePct) >= 0 ? '+' : ''}${(cmp.srpc.winRatePct - cmp.baseline.winRatePct).toFixed(1)}%`,
      good: cmp.srpc.winRatePct > cmp.baseline.winRatePct + 0.5 ? true : cmp.srpc.winRatePct < cmp.baseline.winRatePct - 0.5 ? false : null,
    },
    {
      label: lang === 'ar' ? 'معايرة Brier (الأقل أفضل)' : 'Brier Score (lower=better)',
      base: cmp.baseline.brierScore.toFixed(4),
      srpc: cmp.srpc.brierScore.toFixed(4),
      delta: `${cmp.brierDelta >= 0 ? '+' : ''}${cmp.brierDelta.toFixed(4)}`,
      good: cmp.brierDelta < -0.002 ? true : cmp.brierDelta > 0.002 ? false : null,
    },
    {
      label: lang === 'ar' ? 'الصفقات المنفذة' : 'Trades Taken',
      base: `${cmp.baseline.tradesTaken}`,
      srpc: `${cmp.srpc.tradesTaken}`,
      delta: lang === 'ar' ? `امتنع ${cmp.abstainedCount} · خفّض ${cmp.reducedCount}` : `Skip ${cmp.abstainedCount} · Cut ${cmp.reducedCount}`,
      good: null,
    },
  ];

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-[var(--agq-gold-border)] bg-[var(--agq-card)] p-4 md:p-5">
      <div className="flex flex-col gap-2 border-b border-[var(--agq-border)] pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]">
            <BrainCircuit className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[var(--agq-ink)]">
              {lang === 'ar' ? 'مقارنة SR-PC بالتعلّم السريع مقابل المحرك الحالي' : 'SR-PC Fast-Learning vs Baseline Benchmark'}
            </h2>
            <p className="mt-0.5 text-[11px] text-[var(--agq-muted)]">
              {lang === 'ar'
                ? 'اختبار سببي صارم (دون نظرة مستقبلية) على نفس الصفقات والتكاليف: فلتر مفاجأة Kalman + نسيان تكيّفي λ + منع التكرار + ذاكرة k-NN + معايرة Brier + حجم CVaR + تعلّم بالظل.'
                : 'Strictly causal head-to-head test on the exact same trades: Kalman surprise gate, adaptive forgetting λ, anti-double-counting, episodic k-NN, Brier calibration, CVaR sizing & shadow learning.'}
            </p>
          </div>
        </div>
        <span className={`shrink-0 self-start rounded-full border px-3 py-1 text-[11px] font-bold whitespace-nowrap ${verdictMeta.cls}`}>
          {verdictMeta.label}
        </span>
      </div>

      {/* Learning Telemetry Strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-[11px] font-mono tabular-nums">
        <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card-soft)] px-3 py-2">
          <div className="text-[var(--agq-muted)] font-sans">{lang === 'ar' ? 'معدل النسيان λ' : 'Forgetting λ'}</div>
          <div className="mt-0.5 text-sm font-bold text-[var(--agq-gold)]">{cmp.lastLambda.toFixed(3)}</div>
        </div>
        <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card-soft)] px-3 py-2">
          <div className="text-[var(--agq-muted)] font-sans">{lang === 'ar' ? 'متوسط المفاجأة Z' : 'Avg Surprise Z'}</div>
          <div className="mt-0.5 text-sm font-bold text-[var(--agq-ink)]">{cmp.avgSurpriseZ.toFixed(2)}</div>
        </div>
        <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card-soft)] px-3 py-2">
          <div className="text-[var(--agq-muted)] font-sans">{lang === 'ar' ? 'ذاكرة الحالات' : 'Episodic Memory'}</div>
          <div className="mt-0.5 text-sm font-bold text-[var(--agq-ink)]">{cmp.memoryCount}</div>
        </div>
        <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card-soft)] px-3 py-2">
          <div className="text-[var(--agq-muted)] font-sans">{lang === 'ar' ? 'صفقات تعلّم ظلّي' : 'Shadow Learned'}</div>
          <div className="mt-0.5 text-sm font-bold text-[var(--agq-info)]">{cmp.shadowLearnedCount}</div>
        </div>
      </div>

      {/* Dual Curve + Comparison Table */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.2fr_1fr]">
        <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card-soft)]/60 p-3">
          <div className="mb-2 flex items-center gap-4 text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--agq-gold)]">
              <span className="h-0.5 w-4 rounded bg-[var(--agq-gold)]" />
              SR-PC
            </span>
            <span className="inline-flex items-center gap-1.5 text-[var(--agq-muted)]">
              <span className="h-0.5 w-4 border-t border-dashed border-[var(--agq-muted)]" />
              {lang === 'ar' ? 'المحرك الحالي' : 'Baseline'}
            </span>
          </div>
          <SrpcComparisonChart baselineCurve={cmp.baselineCurve} srpcCurve={cmp.srpcCurve} startBalance={startBalance} />
        </div>

        <div className="overflow-x-auto rounded-lg border border-[var(--agq-border)]">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--agq-border)] bg-[var(--agq-card-soft)] text-[11px] text-[var(--agq-subtle)]">
                <th className="px-3 py-2 text-start font-medium">{lang === 'ar' ? 'المقياس' : 'Metric'}</th>
                <th className="px-2.5 py-2 text-end font-medium">{lang === 'ar' ? 'الحالي' : 'Base'}</th>
                <th className="px-2.5 py-2 text-end font-medium text-[var(--agq-gold)]">SR-PC</th>
                <th className="px-3 py-2 text-end font-medium">{lang === 'ar' ? 'الفرق' : 'Delta'}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} className="border-b border-[var(--agq-border)] last:border-b-0">
                  <td className="px-3 py-2 text-[var(--agq-ink)]">{r.label}</td>
                  <td className="px-2.5 py-2 text-end font-mono tabular-nums text-[var(--agq-muted)]">{r.base}</td>
                  <td className="px-2.5 py-2 text-end font-mono font-semibold tabular-nums text-[var(--agq-ink)]">{r.srpc}</td>
                  <td
                    className={`px-3 py-2 text-end font-mono text-[11px] font-semibold tabular-nums whitespace-nowrap ${
                      r.good === true
                        ? 'text-[var(--agq-bull)]'
                        : r.good === false
                          ? 'text-[var(--agq-bear)]'
                          : 'text-[var(--agq-muted)]'
                    }`}
                  >
                    {r.delta}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recent SR-PC Decisions */}
      {cmp.recentDecisions.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-[var(--agq-border)]">
          <table className="w-full min-w-[680px] border-collapse text-[11px]">
            <thead>
              <tr className="border-b border-[var(--agq-border)] bg-[var(--agq-card-soft)] text-[var(--agq-subtle)]">
                <th className="px-3 py-2 text-start font-medium">{lang === 'ar' ? 'الوقت' : 'Time'}</th>
                <th className="px-2 py-2 text-end font-medium">Z-Surp</th>
                <th className="px-2 py-2 text-end font-medium">λ</th>
                <th className="px-2 py-2 text-end font-medium">{lang === 'ar' ? 'الحالي ← SR-PC' : 'Base → SR-PC'}</th>
                <th className="px-2 py-2 text-end font-medium">Brier</th>
                <th className="px-2 py-2 text-center font-medium">{lang === 'ar' ? 'القرار' : 'Action'}</th>
                <th className="px-3 py-2 text-end font-medium">{lang === 'ar' ? 'النتيجة' : 'R'}</th>
              </tr>
            </thead>
            <tbody>
              {cmp.recentDecisions.slice(0, 10).map((d) => (
                <tr key={d.signalId} className="border-b border-[var(--agq-border)] last:border-b-0 font-mono tabular-nums">
                  <td className="px-3 py-1.5 text-[var(--agq-muted)] whitespace-nowrap">
                    {formatTimestamp(d.time, cmp.interval, lang)}
                  </td>
                  <td className="px-2 py-1.5 text-end text-[var(--agq-ink)]">{d.surpriseZ.toFixed(2)}</td>
                  <td className="px-2 py-1.5 text-end text-[var(--agq-muted)]">{d.forgettingLambda.toFixed(3)}</td>
                  <td className="px-2 py-1.5 text-end text-[var(--agq-ink)]">
                    {d.baselinePosterior.toFixed(0)}% → <strong className="text-[var(--agq-gold)]">{d.srpcPosterior.toFixed(0)}%</strong>
                  </td>
                  <td className="px-2 py-1.5 text-end text-[var(--agq-muted)]">{d.brierRolling.toFixed(3)}</td>
                  <td className="px-2 py-1.5 text-center font-sans whitespace-nowrap">
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                        d.action === 'ABSTAIN'
                          ? 'bg-[var(--agq-surface)] text-[var(--agq-muted)]'
                          : d.action === 'REDUCE'
                            ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                            : 'bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                      }`}
                    >
                      {d.action === 'ABSTAIN'
                        ? (lang === 'ar' ? 'امتناع (ظل)' : 'Shadow Skip')
                        : d.action === 'REDUCE'
                          ? `${d.sizeMultiplier.toFixed(2)}×`
                          : `${d.sizeMultiplier.toFixed(2)}×`}
                    </span>
                  </td>
                  <td
                    className={`px-3 py-1.5 text-end font-semibold ${
                      d.isShadow
                        ? 'text-[var(--agq-subtle)]'
                        : d.weightedNetR >= 0
                          ? 'text-[var(--agq-bull)]'
                          : 'text-[var(--agq-bear)]'
                    }`}
                  >
                    {d.isShadow ? `(${d.actualNetR >= 0 ? '+' : ''}${d.actualNetR.toFixed(2)}R)` : `${d.weightedNetR >= 0 ? '+' : ''}${d.weightedNetR.toFixed(2)}R`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function IfcaThreeWayChart({
  baselineCurve,
  srpcCurve,
  ifcaCurve,
  startBalance,
}: {
  baselineCurve: number[];
  srpcCurve: number[] | null;
  ifcaCurve: number[];
  startBalance: number;
}) {
  if (baselineCurve.length < 2 || ifcaCurve.length < 2) {
    return <div className="flex h-48 items-center justify-center text-xs text-[var(--agq-subtle)]">—</div>;
  }

  const width = 920;
  const height = 210;
  const padL = 64;
  const padR = 16;
  const padT = 16;
  const padB = 22;

  const allVals = [...baselineCurve, ...ifcaCurve, ...(srpcCurve ?? []), startBalance];
  const minVal = Math.min(...allVals) * 0.992;
  const maxVal = Math.max(...allVals) * 1.008;
  const span = Math.max(1, maxVal - minVal);
  const steps = Math.max(1, baselineCurve.length - 1);

  const xOf = (i: number) => padL + (i / steps) * (width - padL - padR);
  const yOf = (v: number) => padT + ((maxVal - v) / span) * (height - padT - padB);
  const toPath = (arr: number[]) =>
    arr.map((v, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`).join(' ');

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-52 w-full" preserveAspectRatio="none">
      {[minVal, startBalance, maxVal].map((tv, i) => (
        <g key={i}>
          <line
            x1={padL}
            y1={yOf(tv)}
            x2={width - padR}
            y2={yOf(tv)}
            stroke={i === 1 ? 'var(--agq-gold-border)' : 'rgba(148,163,184,0.14)'}
            strokeDasharray={i === 1 ? '4 4' : '2 3'}
          />
          <text
            x={padL - 8}
            y={yOf(tv) + 3.5}
            textAnchor="end"
            fill="var(--agq-muted)"
            fontSize="10"
            fontFamily="IBM Plex Mono"
          >
            ${Math.round(tv).toLocaleString('en-US')}
          </text>
        </g>
      ))}
      <path
        d={toPath(baselineCurve)}
        fill="none"
        stroke="var(--agq-muted)"
        strokeOpacity="0.6"
        strokeWidth="1.5"
        strokeDasharray="5 4"
      />
      {srpcCurve && srpcCurve.length === baselineCurve.length && (
        <path
          d={toPath(srpcCurve)}
          fill="none"
          stroke="var(--agq-info)"
          strokeOpacity="0.8"
          strokeWidth="1.7"
          strokeDasharray="3 2"
        />
      )}
      <path
        d={toPath(ifcaCurve)}
        fill="none"
        stroke="var(--agq-gold)"
        strokeWidth="2.6"
      />
    </svg>
  );
}

function IfcaArchitectureSection({
  ifca,
  srpc,
  startBalance,
  lang,
}: {
  ifca: IfcaComparisonResult;
  srpc: SrpcComparisonResult | null;
  startBalance: number;
  lang: Language;
}) {
  const verdictMeta =
    ifca.overallVerdict === 'IFCA_BETTER'
      ? {
          label: lang === 'ar' ? 'IFCA متفوّق على العينة الحالية' : 'IFCA Outperformed',
          cls: 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]',
        }
      : ifca.overallVerdict === 'BASELINE_BETTER'
        ? {
            label: lang === 'ar' ? 'المحرك الحالي أفضل هنا' : 'Baseline Stronger Here',
            cls: 'border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]',
          }
        : {
            label: lang === 'ar' ? 'تحوّل مخاطرة متوازن' : 'Balanced / Risk-Shifted',
            cls: 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]',
          };

  const phaseText =
    ifca.clock.phaseLabel === 'ABSORPTION'
      ? lang === 'ar' ? 'امتصاص صامت' : 'Absorption'
      : ifca.clock.phaseLabel === 'EXPANSION'
        ? lang === 'ar' ? 'تمدّد حاد' : 'Expansion'
        : ifca.clock.phaseLabel === 'DEAD_CHOP'
          ? lang === 'ar' ? 'ركود مضغوط' : 'Dead Chop'
          : lang === 'ar' ? 'استيقاظ سيولة' : 'Awakening';

  const lawLabels: Array<{ key: keyof IfcaComparisonResult['vaults']['mechanicsStrength']; label: string }> = [
    { key: 'obligationEdge', label: lang === 'ar' ? 'الإلزام' : 'Obligation' },
    { key: 'sweepRupture', label: lang === 'ar' ? 'الكسر' : 'Sweep' },
    { key: 'absorption', label: lang === 'ar' ? 'الامتصاص' : 'Absorption' },
    { key: 'exhaustion', label: lang === 'ar' ? 'التشبع' : 'Exhaustion' },
  ];

  const oblPct = Math.round(((ifca.latestObligation.netBalance + 1) / 2) * 100);

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-[var(--agq-gold-border)] bg-[var(--agq-card)] p-4 md:p-5">
      {/* Header */}
      <div className="flex flex-col gap-2 border-b border-[var(--agq-border)] pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]">
            <Scale className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[var(--agq-ink)]">
              {lang === 'ar'
                ? 'هندسة IFCA — حقول الإلزام ومحكمة التوأم المتضاد'
                : 'IFCA — Intent-Field Contradiction Architecture'}
            </h2>
            <p className="mt-0.5 text-[11px] text-[var(--agq-muted)]">
              {lang === 'ar'
                ? 'مقارنة سببية ثلاثية صارمة (بدون نظرة مستقبلية): ساعة التوتر الحدثي + حقل المتداولين المحاصرين + محكمة المدّعي والمدافع + خزائن الذاكرة الطبقية وهدم الفرضيات.'
                : 'Strictly causal 3-way engine lab: Event-Tension Clock, Trapped-Mind Obligation Field, Adversarial Proof Court (Prosecutor vs Defender), and Stratified Causal Vaults.'}
            </p>
          </div>
        </div>
        <span className={`shrink-0 self-start rounded-full border px-3 py-1 text-[11px] font-bold whitespace-nowrap ${verdictMeta.cls}`}>
          {verdictMeta.label}
        </span>
      </div>

      {/* 4-Pillar Live Telemetry */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {/* Pillar 1: Event-Tension Clock */}
        <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card-soft)] p-3">
          <div className="flex items-center justify-between text-[11px] text-[var(--agq-muted)]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--agq-ink)]">
              <Clock3 className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
              {lang === 'ar' ? 'ساعة التوتر' : 'Tension Clock'}
            </span>
            <span className="rounded bg-[var(--agq-gold-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--agq-gold)]">
              {phaseText}
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between font-mono tabular-nums">
            <span className="text-base font-bold text-[var(--agq-ink)]">{ifca.clock.totalTensionUnits}u</span>
            <span className="text-[10px] text-[var(--agq-muted)]">
              {lang === 'ar' ? 'ضغط' : 'Comp'} {ifca.clock.latestCompression.toFixed(2)}× · {lang === 'ar' ? 'كفاءة' : 'Eff'} {ifca.clock.latestEfficiency.toFixed(2)}
            </span>
          </div>
        </div>

        {/* Pillar 2: Trapped-Mind Obligation Field */}
        <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card-soft)] p-3">
          <div className="flex items-center justify-between text-[11px] text-[var(--agq-muted)]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--agq-ink)]">
              <Flame className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
              {lang === 'ar' ? 'حقل الإلزام' : 'Obligation Field'}
            </span>
            <span className="font-mono text-[10px] tabular-nums text-[var(--agq-ink)]">
              {ifca.latestObligation.netBalance >= 0 ? '+' : ''}{ifca.latestObligation.netBalance.toFixed(2)}
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--agq-border)]">
            <div
              className={`h-full transition-all ${ifca.latestObligation.netBalance >= 0 ? 'bg-[var(--agq-bull)]' : 'bg-[var(--agq-bear)]'}`}
              style={{ width: `${oblPct}%` }}
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] tabular-nums text-[var(--agq-muted)]">
            <span>{lang === 'ar' ? 'وقود لصالحنا' : 'Allied'} {ifca.latestObligation.alliedFuel.toFixed(1)}</span>
            <span>{lang === 'ar' ? 'خصم مضاد' : 'Enemy'} {ifca.latestObligation.enemyFuel.toFixed(1)}</span>
          </div>
        </div>

        {/* Pillar 3: Adversarial Court Tally */}
        <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card-soft)] p-3">
          <div className="flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--agq-ink)]">
              <Scale className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
              {lang === 'ar' ? 'أحكام المحكمة' : 'Court Verdicts'}
            </span>
            <span className="font-mono text-[10px] tabular-nums text-[var(--agq-gold)]">
              Δ {ifca.avgMargin >= 0 ? '+' : ''}{ifca.avgMargin.toFixed(1)}
            </span>
          </div>
          <div className="mt-2 grid grid-cols-4 gap-1 text-center font-mono text-[10px] tabular-nums">
            <div className="rounded bg-[var(--agq-bull-soft)] py-1 text-[var(--agq-bull)]">
              <div className="font-bold">{ifca.convictionCount}</div>
              <div className="font-sans text-[9px]">{lang === 'ar' ? 'حسم' : 'Conv'}</div>
            </div>
            <div className="rounded bg-[var(--agq-gold-soft)] py-1 text-[var(--agq-gold)]">
              <div className="font-bold">{ifca.conditionalCount}</div>
              <div className="font-sans text-[9px]">{lang === 'ar' ? 'مشروط' : 'Cond'}</div>
            </div>
            <div className="rounded bg-[var(--agq-surface)] py-1 text-[var(--agq-muted)]">
              <div className="font-bold">{Math.max(0, ifca.abstainedCount - ifca.scarVetoCount)}</div>
              <div className="font-sans text-[9px]">{lang === 'ar' ? 'صمت' : 'Hold'}</div>
            </div>
            <div className="rounded bg-[var(--agq-bear-soft)] py-1 text-[var(--agq-bear)]">
              <div className="font-bold">{ifca.scarVetoCount}</div>
              <div className="font-sans text-[9px]">{lang === 'ar' ? 'ندبة' : 'Veto'}</div>
            </div>
          </div>
        </div>

        {/* Pillar 4: Stratified Causal Vaults */}
        <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card-soft)] p-3">
          <div className="flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--agq-ink)]">
              <Vault className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
              {lang === 'ar' ? 'الخزائن الطبقية' : 'Causal Vaults'}
            </span>
            <span className="font-mono text-[10px] tabular-nums text-[var(--agq-muted)]">
              E{ifca.vaults.stageEpoch} · {lang === 'ar' ? 'هدم' : 'Reset'} {ifca.vaults.stageDemolitions}
            </span>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-x-2 gap-y-1">
            {lawLabels.map((lw) => {
              const val = ifca.vaults.mechanicsStrength[lw.key];
              const pct = Math.max(15, Math.min(100, ((val - 0.65) / 0.75) * 100));
              return (
                <div key={lw.key} className="flex flex-col gap-0.5 text-[9px]">
                  <div className="flex justify-between text-[var(--agq-muted)]">
                    <span>{lw.label}</span>
                    <span className="font-mono tabular-nums">{val.toFixed(2)}</span>
                  </div>
                  <div className="h-1 w-full rounded bg-[var(--agq-border)]">
                    <div className="h-full rounded bg-[var(--agq-gold)]" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 3-Way Equity Curve + Side-by-Side Table */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.2fr_1fr]">
        <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card-soft)]/60 p-3">
          <div className="mb-2 flex flex-wrap items-center gap-4 text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--agq-gold)]">
              <span className="h-0.5 w-4 rounded bg-[var(--agq-gold)]" />
              IFCA
            </span>
            {srpc && (
              <span className="inline-flex items-center gap-1.5 text-[var(--agq-info)]">
                <span className="h-0.5 w-4 border-t border-dashed border-[var(--agq-info)]" />
                SR-PC
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 text-[var(--agq-muted)]">
              <span className="h-0.5 w-4 border-t border-dashed border-[var(--agq-muted)]" />
              {lang === 'ar' ? 'المحرك الحالي' : 'Baseline'}
            </span>
          </div>
          <IfcaThreeWayChart
            baselineCurve={ifca.baselineCurve}
            srpcCurve={srpc?.srpcCurve ?? null}
            ifcaCurve={ifca.ifcaCurve}
            startBalance={startBalance}
          />
        </div>

        <div className="overflow-x-auto rounded-lg border border-[var(--agq-border)]">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--agq-border)] bg-[var(--agq-card-soft)] text-[11px] text-[var(--agq-subtle)]">
                <th className="px-3 py-2 text-start font-medium">{lang === 'ar' ? 'المقياس' : 'Metric'}</th>
                <th className="px-2 py-2 text-end font-medium">{lang === 'ar' ? 'الحالي' : 'Base'}</th>
                {srpc && <th className="px-2 py-2 text-end font-medium text-[var(--agq-info)]">SR-PC</th>}
                <th className="px-2.5 py-2 text-end font-medium text-[var(--agq-gold)]">IFCA</th>
              </tr>
            </thead>
            <tbody>
              {[
                {
                  label: lang === 'ar' ? 'العائد الصافي' : 'Net Return',
                  base: `${ifca.baseline.totalReturnPct >= 0 ? '+' : ''}${ifca.baseline.totalReturnPct.toFixed(2)}%`,
                  srpc: srpc ? `${srpc.srpc.totalReturnPct >= 0 ? '+' : ''}${srpc.srpc.totalReturnPct.toFixed(2)}%` : '',
                  val: `${ifca.ifca.totalReturnPct >= 0 ? '+' : ''}${ifca.ifca.totalReturnPct.toFixed(2)}%`,
                  good: ifca.returnDeltaPct > 0.05 ? true : ifca.returnDeltaPct < -0.05 ? false : null,
                },
                {
                  label: lang === 'ar' ? 'أقصى تراجع (DD)' : 'Max Drawdown',
                  base: `-${ifca.baseline.maxDrawdownPct.toFixed(2)}%`,
                  srpc: srpc ? `-${srpc.srpc.maxDrawdownPct.toFixed(2)}%` : '',
                  val: `-${ifca.ifca.maxDrawdownPct.toFixed(2)}%`,
                  good: ifca.drawdownDeltaPct < -0.05 ? true : ifca.drawdownDeltaPct > 0.05 ? false : null,
                },
                {
                  label: lang === 'ar' ? 'التوقع (Expectancy)' : 'Expectancy',
                  base: `${ifca.baseline.expectancyR >= 0 ? '+' : ''}${ifca.baseline.expectancyR.toFixed(2)}R`,
                  srpc: srpc ? `${srpc.srpc.expectancyR >= 0 ? '+' : ''}${srpc.srpc.expectancyR.toFixed(2)}R` : '',
                  val: `${ifca.ifca.expectancyR >= 0 ? '+' : ''}${ifca.ifca.expectancyR.toFixed(2)}R`,
                  good: ifca.expectancyDeltaR > 0.01 ? true : ifca.expectancyDeltaR < -0.01 ? false : null,
                },
                {
                  label: lang === 'ar' ? 'نسبة الفوز' : 'Win Rate',
                  base: `${ifca.baseline.winRatePct.toFixed(1)}%`,
                  srpc: srpc ? `${srpc.srpc.winRatePct.toFixed(1)}%` : '',
                  val: `${ifca.ifca.winRatePct.toFixed(1)}%`,
                  good:
                    ifca.ifca.winRatePct > ifca.baseline.winRatePct + 0.5
                      ? true
                      : ifca.ifca.winRatePct < ifca.baseline.winRatePct - 0.5
                        ? false
                        : null,
                },
                {
                  label: lang === 'ar' ? 'معامل الربحية (PF)' : 'Profit Factor',
                  base: ifca.baseline.profitFactor.toFixed(2),
                  srpc: srpc ? srpc.srpc.profitFactor.toFixed(2) : '',
                  val: ifca.ifca.profitFactor.toFixed(2),
                  good:
                    ifca.ifca.profitFactor > ifca.baseline.profitFactor + 0.05
                      ? true
                      : ifca.ifca.profitFactor < ifca.baseline.profitFactor - 0.05
                        ? false
                        : null,
                },
                {
                  label: lang === 'ar' ? 'الصفقات / ندوب الفخ' : 'Trades / Scars',
                  base: `${ifca.baseline.tradesTaken}`,
                  srpc: srpc ? `${srpc.srpc.tradesTaken}` : '',
                  val: `${ifca.ifca.tradesTaken} / ${ifca.vaults.scarCount}`,
                  good: null,
                },
              ].map((r) => (
                <tr key={r.label} className="border-b border-[var(--agq-border)] last:border-b-0">
                  <td className="px-3 py-2 text-[var(--agq-ink)]">{r.label}</td>
                  <td className="px-2 py-2 text-end font-mono tabular-nums text-[var(--agq-muted)]">{r.base}</td>
                  {srpc && (
                    <td className="px-2 py-2 text-end font-mono tabular-nums text-[var(--agq-info)]">{r.srpc}</td>
                  )}
                  <td
                    className={`px-2.5 py-2 text-end font-mono font-semibold tabular-nums whitespace-nowrap ${
                      r.good === true
                        ? 'text-[var(--agq-bull)]'
                        : r.good === false
                          ? 'text-[var(--agq-bear)]'
                          : 'text-[var(--agq-ink)]'
                    }`}
                  >
                    {r.val}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Adversarial Court Session Ledger */}
      {ifca.recentTrials.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-[var(--agq-border)]">
          <table className="w-full min-w-[780px] border-collapse text-[11px]">
            <thead>
              <tr className="border-b border-[var(--agq-border)] bg-[var(--agq-card-soft)] text-[var(--agq-subtle)]">
                <th className="px-3 py-2 text-start font-medium">{lang === 'ar' ? 'الوقت / الوحدة' : 'Time / Unit'}</th>
                <th className="px-2 py-2 text-center font-medium">{lang === 'ar' ? 'المدّعي مقابل المدافع' : 'Prosecutor vs Defender'}</th>
                <th className="px-2 py-2 text-end font-medium">{lang === 'ar' ? 'الإلزام' : 'Oblig.'}</th>
                <th className="px-2 py-2 text-center font-medium">{lang === 'ar' ? 'حكم المحكمة' : 'Verdict'}</th>
                <th className="px-2.5 py-2 text-start font-medium">{lang === 'ar' ? 'منطوق السببية' : 'Causal Brief'}</th>
                <th className="px-3 py-2 text-end font-medium">{lang === 'ar' ? 'النتيجة' : 'R'}</th>
              </tr>
            </thead>
            <tbody>
              {ifca.recentTrials.slice(0, 10).map((t) => {
                const isExecuted = t.sizeMultiplier > 0;
                const badgeCls =
                  t.verdict === 'COLLAPSE_CONVICTION'
                    ? 'bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                    : t.verdict === 'CONDITIONAL_STRIKE'
                      ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                      : t.verdict === 'SCAR_VETO'
                        ? 'bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]'
                        : 'bg-[var(--agq-surface)] text-[var(--agq-muted)]';
                const badgeLabel =
                  t.verdict === 'COLLAPSE_CONVICTION'
                    ? lang === 'ar' ? `حسم ${t.sizeMultiplier.toFixed(2)}×` : `Conv ${t.sizeMultiplier.toFixed(2)}×`
                    : t.verdict === 'CONDITIONAL_STRIKE'
                      ? lang === 'ar' ? `مشروط ${t.sizeMultiplier.toFixed(2)}×` : `Cond ${t.sizeMultiplier.toFixed(2)}×`
                      : t.verdict === 'SCAR_VETO'
                        ? lang === 'ar' ? 'إسقاط بندبة' : 'Scar Veto'
                        : lang === 'ar' ? 'صمت' : 'Hold';

                return (
                  <tr key={t.signalId} className="border-b border-[var(--agq-border)] last:border-b-0">
                    <td className="px-3 py-2 font-mono tabular-nums text-[var(--agq-muted)] whitespace-nowrap">
                      <div>{formatTimestamp(t.time, ifca.interval, lang)}</div>
                      <div className="text-[9px] text-[var(--agq-subtle)]">T{t.tensionUnit} · E{t.stageEpoch}</div>
                    </td>
                    <td className="px-2 py-2">
                      <div className="flex items-center justify-center gap-1.5 font-mono text-[10px] tabular-nums">
                        <span className="font-semibold text-[var(--agq-bull)]">{t.prosecutorScore.toFixed(0)}</span>
                        <div className="flex h-1.5 w-20 overflow-hidden rounded-full bg-[var(--agq-border)]">
                          <div
                            className="h-full bg-[var(--agq-bull)]"
                            style={{ width: `${Math.round((t.prosecutorScore / Math.max(1, t.prosecutorScore + t.defenderScore)) * 100)}%` }}
                          />
                          <div
                            className="h-full bg-[var(--agq-bear)]/80"
                            style={{ width: `${Math.round((t.defenderScore / Math.max(1, t.prosecutorScore + t.defenderScore)) * 100)}%` }}
                          />
                        </div>
                        <span className="font-semibold text-[var(--agq-bear)]">{t.defenderScore.toFixed(0)}</span>
                      </div>
                    </td>
                    <td
                      className={`px-2 py-2 text-end font-mono tabular-nums ${
                        t.obligationNet >= 0.2 ? 'text-[var(--agq-bull)]' : t.obligationNet < 0 ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-muted)]'
                      }`}
                    >
                      {t.obligationNet >= 0 ? '+' : ''}{t.obligationNet.toFixed(2)}
                    </td>
                    <td className="px-2 py-2 text-center whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold ${badgeCls}`}>
                        {t.verdict === 'SCAR_VETO' && <ShieldAlert className="h-3 w-3" />}
                        {badgeLabel}
                      </span>
                    </td>
                    <td className="px-2.5 py-2 text-[var(--agq-ink)]">
                      <span>{lang === 'ar' ? t.briefAr : t.briefEn}</span>
                      {t.demolishedAfter && (
                        <span className="ms-1.5 inline-flex items-center rounded bg-[var(--agq-bear-soft)] px-1.5 py-0.5 text-[9px] font-semibold text-[var(--agq-bear)] whitespace-nowrap">
                          {lang === 'ar' ? 'هدم فرضية المرحلة' : 'Stage Reset'}
                        </span>
                      )}
                    </td>
                    <td
                      className={`px-3 py-2 text-end font-mono font-semibold tabular-nums whitespace-nowrap ${
                        !isExecuted
                          ? 'text-[var(--agq-subtle)]'
                          : t.weightedNetR >= 0
                            ? 'text-[var(--agq-bull)]'
                            : 'text-[var(--agq-bear)]'
                      }`}
                    >
                      {!isExecuted
                        ? `(${t.actualNetR >= 0 ? '+' : ''}${t.actualNetR.toFixed(2)}R)`
                        : `${t.weightedNetR >= 0 ? '+' : ''}${t.weightedNetR.toFixed(2)}R`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Session Edge Matrix (Asia / London / New York / Off-Hours) */}
      {ifca.sessionBreakdown.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-[var(--agq-border)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--agq-border)] bg-[var(--agq-card-soft)] px-3 py-2">
            <span className="text-xs font-semibold text-[var(--agq-ink)]">
              {lang === 'ar' ? 'خريطة تفوّق الجلسات (Baseline مقابل IFCA)' : 'Session Edge Matrix (Baseline vs IFCA)'}
            </span>
            {(ifca.vaults.personalScarsUsed > 0 || ifca.vaults.personalVictoriesUsed > 0) && (
              <span className="rounded border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--agq-gold)]">
                {lang === 'ar'
                  ? `ذاكرة دفترك: ${ifca.vaults.personalVictoriesUsed} فوز · ${ifca.vaults.personalScarsUsed} ندبة`
                  : `Journal Memory: ${ifca.vaults.personalVictoriesUsed}W · ${ifca.vaults.personalScarsUsed}S`}
              </span>
            )}
          </div>
          <table className="w-full min-w-[660px] border-collapse text-[11px]">
            <thead>
              <tr className="border-b border-[var(--agq-border)] text-[var(--agq-subtle)]">
                <th className="px-3 py-2 text-start font-medium">{lang === 'ar' ? 'الجلسة (UTC)' : 'Session (UTC)'}</th>
                <th className="px-2 py-2 text-end font-medium">{lang === 'ar' ? 'صفقات Base' : 'Base N'}</th>
                <th className="px-2 py-2 text-end font-medium">{lang === 'ar' ? 'فوز Base' : 'Base WR'}</th>
                <th className="px-2 py-2 text-end font-medium">{lang === 'ar' ? 'صافي Base' : 'Base Net R'}</th>
                <th className="px-2 py-2 text-end font-medium text-[var(--agq-gold)]">{lang === 'ar' ? 'صفقات IFCA' : 'IFCA N'}</th>
                <th className="px-2 py-2 text-end font-medium text-[var(--agq-gold)]">{lang === 'ar' ? 'فوز IFCA' : 'IFCA WR'}</th>
                <th className="px-2 py-2 text-end font-medium text-[var(--agq-gold)]">{lang === 'ar' ? 'توقّع IFCA' : 'IFCA Exp'}</th>
                <th className="px-3 py-2 text-end font-medium text-[var(--agq-gold)]">{lang === 'ar' ? 'صافي IFCA' : 'IFCA Net R'}</th>
              </tr>
            </thead>
            <tbody>
              {ifca.sessionBreakdown.map((row) => (
                <tr key={row.session} className="border-b border-[var(--agq-border)] last:border-b-0 font-mono tabular-nums">
                  <td className="px-3 py-2 font-sans font-medium text-[var(--agq-ink)]">
                    {lang === 'ar' ? row.labelAr : row.labelEn}
                  </td>
                  <td className="px-2 py-2 text-end text-[var(--agq-muted)]">{row.baselineTrades}</td>
                  <td className="px-2 py-2 text-end text-[var(--agq-muted)]">{row.baselineWinRatePct.toFixed(0)}%</td>
                  <td className={`px-2 py-2 text-end ${row.baselineNetR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                    {row.baselineNetR >= 0 ? '+' : ''}{row.baselineNetR.toFixed(2)}R
                  </td>
                  <td className="px-2 py-2 text-end font-semibold text-[var(--agq-ink)]">{row.ifcaTrades}</td>
                  <td className="px-2 py-2 text-end font-semibold text-[var(--agq-ink)]">{row.ifcaWinRatePct.toFixed(0)}%</td>
                  <td className={`px-2 py-2 text-end font-semibold ${row.ifcaExpectancyR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                    {row.ifcaExpectancyR >= 0 ? '+' : ''}{row.ifcaExpectancyR.toFixed(2)}R
                  </td>
                  <td className={`px-3 py-2 text-end font-bold ${row.ifcaNetR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                    {row.ifcaNetR >= 0 ? '+' : ''}{row.ifcaNetR.toFixed(2)}R
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function BacktestView({
  symbol,
  interval,
  lookbackBars,
  onChangeLookback,
  onChangeSymbol,
  onChangeInterval,
  settings,
  onUpdateSettings,
  snapshot = null,
  result,
  savedReports,
  optimizerResults,
  optimizing,
  onRunOptimizer,
  onApplyCandidate,
  onSaveReport,
  onDeleteReport,
  onRunRefresh,
  journal = [],
  loading,
  t,
  lang,
}: BacktestViewProps) {
  const [savedNotice, setSavedNotice] = useState(false);
  const [labTab, setLabTab] = useState<'overview' | 'engines' | 'monte' | 'ledger'>('overview');

  const handleSave = () => {
    if (!result) return;
    onSaveReport(result);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  };

  const m = result?.metrics;
  const srpcComparison = useMemo(
    () => (snapshot && result && result.trades.length >= 3 ? runSrpcComparison(snapshot, result) : null),
    [snapshot, result],
  );
  const ifcaComparison = useMemo(
    () => (snapshot && result && result.trades.length >= 3 ? runIfcaComparison(snapshot, result, journal) : null),
    [snapshot, result, journal],
  );
  const overfitGap =
    result && result.inSample.totalTrades >= 3 && result.outOfSample.totalTrades >= 3
      ? result.inSample.winRatePct - result.outOfSample.winRatePct
      : 0;

  const labTabs: Array<{ key: 'overview' | 'engines' | 'monte' | 'ledger'; label: string; meta?: string }> = [
    { key: 'overview', label: lang === 'ar' ? 'المنحنى والأنماط' : 'Overview & Equity' },
    { key: 'engines', label: lang === 'ar' ? 'مختبر IFCA و SR-PC' : 'IFCA & SR-PC Lab' },
    {
      key: 'monte',
      label: lang === 'ar' ? 'مونت كارلو والمحسّن' : 'Monte Carlo & Optimizer',
      meta: optimizerResults.length > 0 ? `${optimizerResults.length}` : undefined,
    },
    {
      key: 'ledger',
      label: lang === 'ar' ? 'سجل المحاكاة' : 'Trades Ledger',
      meta: result ? `${result.trades.length}` : undefined,
    },
  ];

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 p-4 md:p-6">
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-[var(--agq-border)] pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--agq-ink)]">{t.backtestTitle}</h1>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--agq-muted)]">{t.backtestSubtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onRunRefresh}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-lg bg-[var(--agq-gold)] px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60 whitespace-nowrap cursor-pointer"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{t.runBacktest}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setLabTab('monte');
              onRunOptimizer();
            }}
            disabled={loading || optimizing || !result}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--agq-gold)] transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>{optimizing ? t.optimizingBtn : t.optimizeBtn}</span>
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={!result}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-card)] px-3.5 py-2 text-xs font-medium text-[var(--agq-ink)] transition-colors hover:border-[var(--agq-gold)] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{savedNotice ? t.savedToast : t.saveReport}</span>
          </button>
          <button
            type="button"
            onClick={() => result && exportTradesCsv(result.trades, result.symbol, result.interval)}
            disabled={!result || result.trades.length === 0}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-card)] px-3.5 py-2 text-xs font-medium text-[var(--agq-ink)] transition-colors hover:border-[var(--agq-gold)] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{t.exportCsv}</span>
          </button>
        </div>
      </div>

      {/* Parameters Panel */}
      <div className="grid grid-cols-2 gap-3 rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] p-4 sm:grid-cols-4 lg:grid-cols-7">
        <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
          <span>{lang === 'ar' ? 'الأصل' : 'Asset'}</span>
          <select
            value={symbol}
            onChange={(e) => onChangeSymbol(e.target.value as MarketSymbol)}
            className="rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
          >
            <option value="XAUUSD">XAUUSD</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
          <span>{lang === 'ar' ? 'الفريم' : 'Interval'}</span>
          <select
            value={interval}
            onChange={(e) => onChangeInterval(e.target.value as Timeframe)}
            className="rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
          >
            {INTERVALS.map((iv) => (
              <option key={iv} value={iv}>
                {iv.toUpperCase()}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
          <span>{t.lookbackBars}</span>
          <select
            value={lookbackBars}
            onChange={(e) => onChangeLookback(Number(e.target.value))}
            className="rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
          >
            {LOOKBACK_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
          <span>{t.minPosterior}</span>
          <input
            type="number"
            min={35}
            max={85}
            value={settings.minPosterior}
            onChange={(e) => onUpdateSettings({ minPosterior: Math.max(35, Math.min(85, Number(e.target.value) || 56)) })}
            className="rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
          <span>{t.atrStopBuffer}</span>
          <input
            type="number"
            min={0.1}
            max={2}
            step={0.05}
            value={settings.atrStopBuffer}
            onChange={(e) => onUpdateSettings({ atrStopBuffer: Math.max(0.1, Math.min(2, Number(e.target.value) || 0.45)) })}
            className="rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
          <span>{t.spreadCost}</span>
          <input
            type="number"
            min={0}
            step={0.05}
            value={settings.spreadCost}
            onChange={(e) => onUpdateSettings({ spreadCost: Math.max(0, Number(e.target.value) || 0) })}
            className="rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
          <span>{t.targetTp}</span>
          <select
            value={settings.targetTp}
            onChange={(e) => onUpdateSettings({ targetTp: e.target.value as 'TP1' | 'TP2' | 'TP3' })}
            className="rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
          >
            <option value="TP1">TP1 (Eq ~1.5R)</option>
            <option value="TP2">TP2 (2.5R)</option>
            <option value="TP3">TP3 (3.8R)</option>
          </select>
        </label>

        {/* Trade Quality Intelligence Controls */}
        <div className="col-span-2 flex flex-wrap items-center gap-2 border-t border-[var(--agq-border)] pt-3 sm:col-span-4 lg:col-span-7">
          <button
            type="button"
            onClick={() => onUpdateSettings({ highPrecisionOnly: !settings.highPrecisionOnly })}
            className={`rounded-lg border px-3 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
              settings.highPrecisionOnly
                ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                : 'border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
            }`}
          >
            {t.precisionLabel}: {settings.highPrecisionOnly ? t.precisionOn : t.precisionOff}
          </button>
          <button
            type="button"
            onClick={() => onUpdateSettings({ usePartialTp: !settings.usePartialTp })}
            className={`rounded-lg border px-3 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
              settings.usePartialTp
                ? 'border-[var(--agq-info)] bg-[var(--agq-info-soft)] text-[var(--agq-info)]'
                : 'border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
            }`}
          >
            {t.partialTpLabel}: {settings.usePartialTp ? t.partialTpOn : t.partialTpOff}
          </button>
          <button
            type="button"
            onClick={() => onUpdateSettings({ useBreakeven: !settings.useBreakeven })}
            className={`rounded-lg border px-3 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
              settings.useBreakeven
                ? 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                : 'border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
            }`}
          >
            {t.breakevenLabel}: {settings.useBreakeven ? t.breakevenOn : t.breakevenOff}
          </button>
        </div>
      </div>

      {/* Loading Skeleton State */}
      {loading && !result && (
        <div className="flex flex-col gap-5 animate-pulse">
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-border)] sm:grid-cols-4 lg:grid-cols-8">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div key={idx} className="bg-[var(--agq-card)] px-3.5 py-3">
                <div className="h-3 w-16 rounded bg-[var(--agq-surface)]" />
                <div className="mt-2 h-5 w-14 rounded bg-[var(--agq-card-soft)]" />
              </div>
            ))}
          </div>
          <div className="h-64 rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)]" />
        </div>
      )}

      {/* KPI Row */}
      {m && (
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-border)] sm:grid-cols-4 lg:grid-cols-8">
          {[
            { label: t.metricProfitFactor, value: m.profitFactor.toFixed(2), tone: m.profitFactor >= 1.2 ? 'text-[var(--agq-bull)]' : m.profitFactor < 1 ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-ink)]' },
            { label: t.metricSharpe, value: m.sharpeRatio.toFixed(2), tone: m.sharpeRatio >= 1 ? 'text-[var(--agq-bull)]' : m.sharpeRatio < 0 ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-ink)]' },
            { label: t.metricWinRate, value: `${m.winRatePct.toFixed(1)}%`, tone: 'text-[var(--agq-ink)]' },
            { label: t.metricExpectancy, value: `${m.expectancyR >= 0 ? '+' : ''}${m.expectancyR.toFixed(2)}R`, tone: m.expectancyR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]' },
            { label: t.metricMaxDd, value: `-${m.maxDrawdownPct.toFixed(2)}%`, tone: 'text-[var(--agq-bear)]' },
            { label: t.metricNetReturn, value: `${m.totalReturnPct >= 0 ? '+' : ''}${m.totalReturnPct.toFixed(2)}%`, tone: m.totalReturnPct >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]' },
            { label: t.metricTotalTrades, value: `${m.totalTrades}`, tone: 'text-[var(--agq-ink)]' },
            { label: t.metricAvgR, value: `${m.avgBarsHeld.toFixed(0)} ${lang === 'ar' ? 'شمعة' : 'bars'}`, tone: 'text-[var(--agq-muted)]' },
          ].map((item) => (
            <div key={item.label} className="bg-[var(--agq-card)] px-3.5 py-3">
              <div className="text-[11px] text-[var(--agq-muted)] truncate">{item.label}</div>
              <div className={`mt-1 font-mono text-base font-semibold tabular-nums ${item.tone}`}>
                {item.value}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Institutional Lab Sub-Navigation */}
      {result && (
        <div className="agq-no-scrollbar flex items-center gap-1 overflow-x-auto rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)] p-1">
          {labTabs.map((item) => {
            const active = labTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setLabTab(item.key)}
                className={`flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[var(--agq-card)] text-[var(--agq-gold)] shadow-xs'
                    : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                }`}
              >
                <span>{item.label}</span>
                {item.meta && (
                  <span className="font-mono text-[10.5px] tabular-nums opacity-75">· {item.meta}</span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* TAB 1: Equity Curve + Walk-Forward + Pattern Stats + Saved Reports */}
      {result && labTab === 'overview' && (
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_340px]">
            <div className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] p-4 md:p-5">
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-sm font-semibold text-[var(--agq-ink)]">{t.equityCurveTitle}</h2>
                <span className="font-mono text-xs tabular-nums text-[var(--agq-muted)]">
                  {result.symbol} · {result.interval.toUpperCase()} · {result.candleCount} {lang === 'ar' ? 'شمعة' : 'bars'}
                </span>
              </div>
              <EquityChart curve={result.equityCurve} startBalance={result.settings.accountBalance} />
            </div>

            <div className="flex flex-col gap-3 rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] p-4 md:p-5">
              <h2 className="text-sm font-semibold text-[var(--agq-ink)]">
                {lang === 'ar' ? 'التقسيم الزمني (Walk-Forward)' : 'Walk-Forward Split'}
              </h2>
              {[
                { label: t.inSampleLabel, data: result.inSample },
                { label: t.outOfSampleLabel, data: result.outOfSample },
              ].map((seg) => (
                <div key={seg.label} className="border-t border-[var(--agq-border)] pt-3">
                  <div className="flex items-center justify-between text-xs font-medium text-[var(--agq-ink)]">
                    <span>{seg.label}</span>
                    <span className="font-mono tabular-nums text-[var(--agq-muted)]">
                      {seg.data.totalTrades} {lang === 'ar' ? 'صفقة' : 'trades'}
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
                    <div>
                      <div className="text-[var(--agq-subtle)]">WR</div>
                      <div className="text-[var(--agq-ink)] font-semibold">{seg.data.winRatePct.toFixed(1)}%</div>
                    </div>
                    <div>
                      <div className="text-[var(--agq-subtle)]">PF</div>
                      <div className="text-[var(--agq-ink)] font-semibold">{seg.data.profitFactor.toFixed(2)}</div>
                    </div>
                    <div>
                      <div className="text-[var(--agq-subtle)]">Exp</div>
                      <div className={seg.data.expectancyR >= 0 ? 'text-[var(--agq-bull)] font-semibold' : 'text-[var(--agq-bear)] font-semibold'}>
                        {seg.data.expectancyR >= 0 ? '+' : ''}{seg.data.expectancyR.toFixed(2)}R
                      </div>
                    </div>
                  </div>
                </div>
              ))}
              <p className={`mt-auto border-t border-[var(--agq-border)] pt-3 text-[11px] leading-relaxed ${overfitGap > 18 ? 'text-[var(--agq-gold)]' : 'text-[var(--agq-muted)]'}`}>
                {overfitGap > 18 ? t.overfitNote : t.overfitOk}
              </p>
            </div>
          </div>

          {/* Pattern Stats + Saved Reports */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)]">
              <div className="border-b border-[var(--agq-border)] px-4 py-3 text-sm font-semibold text-[var(--agq-ink)]">
                {t.patternStatsTitle}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--agq-border)] bg-[var(--agq-card-soft)]/50 text-[11px] text-[var(--agq-subtle)]">
                      <th className="px-4 py-2.5 text-start font-medium">{t.colPattern}</th>
                      <th className="px-3 py-2.5 text-end font-medium">N</th>
                      <th className="px-3 py-2.5 text-end font-medium">{t.metricWinRate}</th>
                      <th className="px-4 py-2.5 text-end font-medium">{lang === 'ar' ? 'صافي R' : 'Net R'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.patternStats.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-xs text-[var(--agq-muted)]">
                          {lang === 'ar' ? 'لا توجد أنماط كافية ضمن النطاق الزمني الحالي.' : 'Not enough patterns in the selected window.'}
                        </td>
                      </tr>
                    ) : (
                      result.patternStats.map((ps) => (
                        <tr key={ps.pattern} className="border-b border-[var(--agq-border)] last:border-b-0 transition-colors hover:bg-[var(--agq-card-soft)]/60">
                          <td className="px-4 py-2.5 text-[var(--agq-ink)]">{lang === 'ar' ? ps.labelAr : ps.labelEn}</td>
                          <td className="px-3 py-2.5 text-end font-mono tabular-nums text-[var(--agq-muted)]">{ps.trades}</td>
                          <td className="px-3 py-2.5 text-end font-mono tabular-nums text-[var(--agq-ink)]">{ps.winRatePct.toFixed(1)}%</td>
                          <td className={`px-4 py-2.5 text-end font-mono font-semibold tabular-nums ${ps.netR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                            {ps.netR >= 0 ? '+' : ''}{ps.netR.toFixed(2)}R
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)]">
              <div className="border-b border-[var(--agq-border)] px-4 py-3 text-sm font-semibold text-[var(--agq-ink)]">
                {t.savedReportsTitle}
              </div>
              {savedReports.length === 0 ? (
                <div className="flex flex-col items-center gap-2.5 px-4 py-8 text-center text-xs text-[var(--agq-muted)]">
                  <span>{t.noReportsYet}</span>
                  <button
                    type="button"
                    onClick={handleSave}
                    className="rounded-lg border border-[var(--agq-border-strong)] px-3 py-1.5 text-[11px] font-semibold text-[var(--agq-ink)] hover:border-[var(--agq-gold)] hover:text-[var(--agq-gold)] cursor-pointer"
                  >
                    {t.saveReport}
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-[var(--agq-border)]">
                  {savedReports.slice(0, 6).map((rep) => (
                    <div key={rep.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors hover:bg-[var(--agq-card-soft)]/50">
                      <div>
                        <div className="font-mono font-medium text-[var(--agq-ink)]">
                          {rep.symbol} · {rep.interval.toUpperCase()} · {rep.settings.targetTp}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[var(--agq-muted)]">
                          WR {rep.metrics.winRatePct}% · PF {rep.metrics.profitFactor} · {rep.metrics.totalTrades} {lang === 'ar' ? 'صفقة' : 'trades'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onDeleteReport(rep.id)}
                        className="rounded-lg p-1.5 text-[var(--agq-subtle)] hover:text-[var(--agq-bear)] cursor-pointer"
                        aria-label={t.deleteBtn}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: IFCA + SR-PC Benchmark Engines */}
      {result && labTab === 'engines' && (
        <div className="flex flex-col gap-5">
          {ifcaComparison ? (
            <IfcaArchitectureSection
              ifca={ifcaComparison}
              srpc={srpcComparison}
              startBalance={result.settings.accountBalance}
              lang={lang}
            />
          ) : (
            <div className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] px-4 py-10 text-center text-xs text-[var(--agq-muted)]">
              {lang === 'ar' ? 'يتطلب المختبر 3 صفقات على الأقل لإجراء المقارنة السببية.' : 'Requires at least 3 trades to run causal engine comparison.'}
            </div>
          )}

          {srpcComparison && (
            <SrpcBenchmarkSection cmp={srpcComparison} startBalance={result.settings.accountBalance} lang={lang} />
          )}
        </div>
      )}

      {/* TAB 3: Monte Carlo + Walk-Forward Optimizer */}
      {result && labTab === 'monte' && (
        <div className="flex flex-col gap-5">
          {result.monteCarlo.iterations > 0 ? (
            <div className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] p-4 md:p-5">
              <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--agq-ink)]">{t.monteCarloTitle}</h2>
                  <p className="mt-0.5 text-[11px] text-[var(--agq-muted)]">{t.monteCarloSub}</p>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums">
                  <span className="text-[var(--agq-bear)]">
                    {t.mcP5}: {formatUsd(result.monteCarlo.p5Equity)}
                  </span>
                  <span className="text-[var(--agq-gold)] font-semibold">
                    {t.mcMedian}: {formatUsd(result.monteCarlo.p50Equity)}
                  </span>
                  <span className="text-[var(--agq-bull)]">
                    {t.mcP95}: {formatUsd(result.monteCarlo.p95Equity)}
                  </span>
                  <span className="text-[var(--agq-muted)]">
                    {t.mcDd95}: -{result.monteCarlo.p95MaxDdPct.toFixed(1)}%
                  </span>
                  <span className={result.monteCarlo.drawdown20ProbPct > 15 ? 'text-[var(--agq-gold)]' : 'text-[var(--agq-muted)]'}>
                    {t.mcRuin20}: {result.monteCarlo.drawdown20ProbPct.toFixed(1)}%
                  </span>
                </div>
              </div>
              <MonteCarloChart mc={result.monteCarlo} startBalance={result.settings.accountBalance} />
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] px-4 py-8 text-center text-xs text-[var(--agq-muted)]">
              {lang === 'ar' ? 'عدد الصفقات غير كافٍ لتشغيل محاكاة مونت كارلو.' : 'Insufficient trades for Monte Carlo simulation.'}
            </div>
          )}

          {optimizerResults.length > 0 ? (
            <div className="overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)]">
              <div className="border-b border-[var(--agq-border)] px-4 py-3">
                <h2 className="text-sm font-semibold text-[var(--agq-ink)]">{t.optimizerTitle}</h2>
                <p className="mt-0.5 text-[11px] text-[var(--agq-muted)]">{t.optimizerSub}</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[740px] border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--agq-border)] bg-[var(--agq-card-soft)]/50 text-[11px] text-[var(--agq-subtle)]">
                      <th className="px-4 py-2.5 text-start font-medium">{lang === 'ar' ? 'الإعدادات' : 'Params'}</th>
                      <th className="px-3 py-2.5 text-end font-medium">IS N</th>
                      <th className="px-3 py-2.5 text-end font-medium">IS WR</th>
                      <th className="px-3 py-2.5 text-end font-medium">IS PF</th>
                      <th className="px-3 py-2.5 text-end font-medium">IS Exp</th>
                      <th className="px-3 py-2.5 text-end font-medium">OOS N</th>
                      <th className="px-3 py-2.5 text-end font-medium">OOS PF</th>
                      <th className="px-3 py-2.5 text-end font-medium">OOS Exp</th>
                      <th className="px-4 py-2.5 text-end font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {optimizerResults.map((c, idx) => (
                      <tr
                        key={c.id}
                        className={`border-b border-[var(--agq-border)] last:border-b-0 transition-colors hover:bg-[var(--agq-card-soft)]/70 ${idx === 0 ? 'bg-[var(--agq-gold-soft)]/60' : ''}`}
                      >
                        <td className="px-4 py-2.5 font-mono text-[var(--agq-ink)] whitespace-nowrap">
                          ≥{c.minPosterior}% · {c.atrStopBuffer}×ATR · {c.targetTp}
                        </td>
                        <td className="px-3 py-2.5 text-end font-mono tabular-nums text-[var(--agq-muted)]">
                          {c.inSample.totalTrades}
                        </td>
                        <td className="px-3 py-2.5 text-end font-mono tabular-nums text-[var(--agq-ink)]">
                          {c.inSample.winRatePct.toFixed(1)}%
                        </td>
                        <td className="px-3 py-2.5 text-end font-mono tabular-nums text-[var(--agq-ink)]">
                          {c.inSample.profitFactor.toFixed(2)}
                        </td>
                        <td className={`px-3 py-2.5 text-end font-mono tabular-nums ${c.inSample.expectancyR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                          {c.inSample.expectancyR >= 0 ? '+' : ''}{c.inSample.expectancyR.toFixed(2)}R
                        </td>
                        <td className="px-3 py-2.5 text-end font-mono tabular-nums text-[var(--agq-muted)]">
                          {c.outOfSample.totalTrades}
                        </td>
                        <td className="px-3 py-2.5 text-end font-mono tabular-nums text-[var(--agq-ink)]">
                          {c.outOfSample.profitFactor.toFixed(2)}
                        </td>
                        <td className={`px-3 py-2.5 text-end font-mono font-semibold tabular-nums ${c.outOfSample.expectancyR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                          {c.outOfSample.expectancyR >= 0 ? '+' : ''}{c.outOfSample.expectancyR.toFixed(2)}R
                        </td>
                        <td className="px-4 py-2.5 text-end whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onApplyCandidate(c)}
                            className="rounded-lg border border-[var(--agq-border-strong)] px-2.5 py-1 text-[11px] font-medium text-[var(--agq-ink)] hover:border-[var(--agq-gold)] hover:text-[var(--agq-gold)] cursor-pointer"
                          >
                            {t.applyWinner}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] px-4 py-8 text-center">
              <div className="text-xs text-[var(--agq-muted)]">
                {lang === 'ar'
                  ? 'اختبر تركيبة المعاملات المثلى داخل العينة مع التحقق خارج العينة لمنع فرط التخصيص.'
                  : 'Test optimal parameter combinations on In-Sample data with Out-of-Sample validation.'}
              </div>
              <button
                type="button"
                onClick={onRunOptimizer}
                disabled={loading || optimizing}
                className="flex items-center gap-1.5 rounded-lg border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] px-4 py-2 text-xs font-semibold text-[var(--agq-gold)] hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>{optimizing ? t.optimizingBtn : t.optimizeBtn}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Simulated Trades Ledger */}
      {result && labTab === 'ledger' && (
        result.trades.length > 0 ? (
          <div className="overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)]">
            <div className="flex items-center justify-between border-b border-[var(--agq-border)] px-4 py-3">
              <span className="text-sm font-semibold text-[var(--agq-ink)]">{t.tradesTableTitle}</span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--agq-muted)]">
                {Math.min(50, result.trades.length)} / {result.trades.length}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--agq-border)] bg-[var(--agq-card-soft)]/50 text-[11px] text-[var(--agq-subtle)]">
                    <th className="px-4 py-2.5 text-start font-medium">{t.colTime}</th>
                    <th className="px-3 py-2.5 text-start font-medium">{lang === 'ar' ? 'العينة' : 'Sample'}</th>
                    <th className="px-3 py-2.5 text-start font-medium">{t.colDirection}</th>
                    <th className="px-3 py-2.5 text-start font-medium">{t.colPattern}</th>
                    <th className="px-3 py-2.5 text-end font-medium">{t.colEntry}</th>
                    <th className="px-3 py-2.5 text-end font-medium">{lang === 'ar' ? 'الخروج' : 'Exit'}</th>
                    <th className="px-3 py-2.5 text-end font-medium">{lang === 'ar' ? 'صافي R' : 'Net R'}</th>
                    <th className="px-4 py-2.5 text-end font-medium">{lang === 'ar' ? 'الربح/الخسارة' : 'PnL'}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.trades.slice(0, 50).map((tr) => (
                    <tr key={tr.id} className="border-b border-[var(--agq-border)] last:border-b-0 transition-colors hover:bg-[var(--agq-card-soft)]/60">
                      <td className="px-4 py-2.5 font-mono tabular-nums text-[var(--agq-muted)] whitespace-nowrap">
                        {formatTimestamp(tr.entryTime, result.interval, lang)}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-[var(--agq-muted)]">
                        {tr.sampleSegment === 'IN_SAMPLE' ? 'IS' : 'OOS'}
                      </td>
                      <td className={`px-3 py-2.5 font-medium whitespace-nowrap ${tr.direction === 'BOTTOM_LONG' ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                        {tr.direction === 'BOTTOM_LONG' ? t.bottomLong : t.topShort}
                      </td>
                      <td className="px-3 py-2.5 text-[var(--agq-ink)] whitespace-nowrap">
                        {lang === 'ar' ? tr.patternLabelAr : tr.patternLabelEn}
                      </td>
                      <td className="px-3 py-2.5 text-end font-mono tabular-nums text-[var(--agq-ink)]">
                        {formatPrice(tr.entryPrice, result.symbol)}
                      </td>
                      <td className="px-3 py-2.5 text-end font-mono tabular-nums text-[var(--agq-ink)]">
                        {formatPrice(tr.exitPrice, result.symbol)} · {tr.exitReason}
                      </td>
                      <td className={`px-3 py-2.5 text-end font-mono font-semibold tabular-nums ${tr.netR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                        {tr.netR >= 0 ? '+' : ''}{tr.netR.toFixed(2)}R
                      </td>
                      <td className={`px-4 py-2.5 text-end font-mono tabular-nums ${tr.pnlUsd >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                        {formatUsd(tr.pnlUsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] px-4 py-10 text-center text-xs text-[var(--agq-muted)]">
            {lang === 'ar' ? 'لا توجد صفقات محاكاة بهذه المعايير.' : 'No simulated trades match the current parameters.'}
          </div>
        )
      )}

      <p className="text-[11px] text-[var(--agq-subtle)]">{t.disclaimerNote}</p>
    </div>
  );
}
