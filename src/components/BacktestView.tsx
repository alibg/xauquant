import { Download, Play, Save, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Translations } from '../i18n/translations';
import { exportTradesCsv, formatPrice, formatTimestamp, formatUsd } from '../quant/format';
import type {
  BacktestResult,
  EngineSettings,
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
  result: BacktestResult | null;
  savedReports: BacktestResult[];
  optimizerResults: OptimizerCandidate[];
  optimizing: boolean;
  onRunOptimizer: () => void;
  onApplyCandidate: (c: OptimizerCandidate) => void;
  onSaveReport: (report: BacktestResult) => void;
  onDeleteReport: (id: string) => void;
  onRunRefresh: () => void;
  loading: boolean;
  t: Translations;
  lang: Language;
}

const INTERVALS: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];
const LOOKBACK_OPTIONS = [420, 800, 1500, 2000];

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

export function BacktestView({
  symbol,
  interval,
  lookbackBars,
  onChangeLookback,
  onChangeSymbol,
  onChangeInterval,
  settings,
  onUpdateSettings,
  result,
  savedReports,
  optimizerResults,
  optimizing,
  onRunOptimizer,
  onApplyCandidate,
  onSaveReport,
  onDeleteReport,
  onRunRefresh,
  loading,
  t,
  lang,
}: BacktestViewProps) {
  const [savedNotice, setSavedNotice] = useState(false);

  const handleSave = () => {
    if (!result) return;
    onSaveReport(result);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  };

  const m = result?.metrics;
  const overfitGap =
    result && result.inSample.totalTrades >= 3 && result.outOfSample.totalTrades >= 3
      ? result.inSample.winRatePct - result.outOfSample.winRatePct
      : 0;

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 p-4 md:p-6">
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-[var(--agq-border)] pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-[var(--agq-ink)]">{t.backtestTitle}</h1>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--agq-muted)]">{t.backtestSubtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onRunRefresh}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-md bg-[var(--agq-gold)] px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-60 whitespace-nowrap cursor-pointer"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{t.runBacktest}</span>
          </button>
          <button
            type="button"
            onClick={onRunOptimizer}
            disabled={loading || optimizing || !result}
            className="flex items-center gap-1.5 rounded-md border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] px-3 py-2 text-xs font-semibold text-[var(--agq-gold)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>{optimizing ? t.optimizingBtn : t.optimizeBtn}</span>
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={!result}
            className="flex items-center gap-1.5 rounded-md border border-[var(--agq-border-strong)] px-3 py-2 text-xs font-medium text-[var(--agq-ink)] hover:border-[var(--agq-gold)] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{savedNotice ? t.savedToast : t.saveReport}</span>
          </button>
          <button
            type="button"
            onClick={() => result && exportTradesCsv(result.trades, result.symbol, result.interval)}
            disabled={!result || result.trades.length === 0}
            className="flex items-center gap-1.5 rounded-md border border-[var(--agq-border-strong)] px-3 py-2 text-xs font-medium text-[var(--agq-ink)] hover:border-[var(--agq-gold)] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{t.exportCsv}</span>
          </button>
        </div>
      </div>

      {/* Parameters Panel */}
      <div className="grid grid-cols-2 gap-3 border border-[var(--agq-border)] bg-[var(--agq-card)] p-4 sm:grid-cols-4 lg:grid-cols-7">
        <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
          <span>Asset</span>
          <select
            value={symbol}
            onChange={(e) => onChangeSymbol(e.target.value as MarketSymbol)}
            className="rounded-md border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
          >
            <option value="XAUUSD">XAUUSD</option>
            <option value="BTCUSD">BTCUSD</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
          <span>Interval</span>
          <select
            value={interval}
            onChange={(e) => onChangeInterval(e.target.value as Timeframe)}
            className="rounded-md border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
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
            className="rounded-md border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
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
            className="rounded-md border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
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
            className="rounded-md border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
          <span>{t.spreadCost}</span>
          <input
            type="number"
            min={0}
            step={symbol === 'XAUUSD' ? 0.05 : 1}
            value={settings.spreadCost}
            onChange={(e) => onUpdateSettings({ spreadCost: Math.max(0, Number(e.target.value) || 0) })}
            className="rounded-md border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
          <span>{t.targetTp}</span>
          <select
            value={settings.targetTp}
            onChange={(e) => onUpdateSettings({ targetTp: e.target.value as 'TP1' | 'TP2' | 'TP3' })}
            className="rounded-md border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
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
            className={`rounded-md border px-3 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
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
            className={`rounded-md border px-3 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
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
            className={`rounded-md border px-3 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
              settings.useBreakeven
                ? 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                : 'border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
            }`}
          >
            {t.breakevenLabel}: {settings.useBreakeven ? t.breakevenOn : t.breakevenOff}
          </button>
        </div>
      </div>

      {/* KPI Row */}
      {m && (
        <div className="grid grid-cols-2 gap-px border border-[var(--agq-border)] bg-[var(--agq-border)] sm:grid-cols-4 lg:grid-cols-8">
          {[
            { label: t.metricProfitFactor, value: m.profitFactor.toFixed(2), tone: m.profitFactor >= 1.2 ? 'text-[var(--agq-bull)]' : m.profitFactor < 1 ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-ink)]' },
            { label: t.metricSharpe, value: m.sharpeRatio.toFixed(2), tone: m.sharpeRatio >= 1 ? 'text-[var(--agq-bull)]' : m.sharpeRatio < 0 ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-ink)]' },
            { label: t.metricWinRate, value: `${m.winRatePct.toFixed(1)}%`, tone: 'text-[var(--agq-ink)]' },
            { label: t.metricExpectancy, value: `${m.expectancyR >= 0 ? '+' : ''}${m.expectancyR.toFixed(2)}R`, tone: m.expectancyR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]' },
            { label: t.metricMaxDd, value: `-${m.maxDrawdownPct.toFixed(2)}%`, tone: 'text-[var(--agq-bear)]' },
            { label: t.metricNetReturn, value: `${m.totalReturnPct >= 0 ? '+' : ''}${m.totalReturnPct.toFixed(2)}%`, tone: m.totalReturnPct >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]' },
            { label: t.metricTotalTrades, value: `${m.totalTrades}`, tone: 'text-[var(--agq-ink)]' },
            { label: t.metricAvgR, value: `${m.avgBarsHeld.toFixed(0)} bars`, tone: 'text-[var(--agq-muted)]' },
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

      {/* Equity Curve + Walk-Forward Split */}
      {result && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_340px]">
          <div className="border border-[var(--agq-border)] bg-[var(--agq-card)] p-4">
            <div className="mb-3 flex items-baseline justify-between">
              <h2 className="text-sm font-semibold text-[var(--agq-ink)]">{t.equityCurveTitle}</h2>
              <span className="font-mono text-xs tabular-nums text-[var(--agq-muted)]">
                {result.symbol} · {result.interval.toUpperCase()} · {result.candleCount} bars
              </span>
            </div>
            <EquityChart curve={result.equityCurve} startBalance={result.settings.accountBalance} />
          </div>

          <div className="flex flex-col gap-3 border border-[var(--agq-border)] bg-[var(--agq-card)] p-4">
            <h2 className="text-sm font-semibold text-[var(--agq-ink)]">Walk-Forward Split</h2>
            {[
              { label: t.inSampleLabel, data: result.inSample },
              { label: t.outOfSampleLabel, data: result.outOfSample },
            ].map((seg) => (
              <div key={seg.label} className="border-t border-[var(--agq-border)] pt-3">
                <div className="flex items-center justify-between text-xs font-medium text-[var(--agq-ink)]">
                  <span>{seg.label}</span>
                  <span className="font-mono tabular-nums text-[var(--agq-muted)]">{seg.data.totalTrades} trades</span>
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
      )}

      {/* Monte Carlo Simulation Fan Chart */}
      {result && result.monteCarlo.iterations > 0 && (
        <div className="border border-[var(--agq-border)] bg-[var(--agq-card)] p-4">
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
      )}

      {/* Walk-Forward In-Sample Auto-Optimizer Leaderboard */}
      {optimizerResults.length > 0 && (
        <div className="border border-[var(--agq-border)] bg-[var(--agq-card)] overflow-hidden">
          <div className="border-b border-[var(--agq-border)] px-4 py-3">
            <h2 className="text-sm font-semibold text-[var(--agq-ink)]">{t.optimizerTitle}</h2>
            <p className="mt-0.5 text-[11px] text-[var(--agq-muted)]">{t.optimizerSub}</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[740px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--agq-border)] text-[11px] text-[var(--agq-subtle)]">
                  <th className="px-4 py-2 text-start font-medium">Params</th>
                  <th className="px-3 py-2 text-end font-medium">IS N</th>
                  <th className="px-3 py-2 text-end font-medium">IS WR</th>
                  <th className="px-3 py-2 text-end font-medium">IS PF</th>
                  <th className="px-3 py-2 text-end font-medium">IS Exp</th>
                  <th className="px-3 py-2 text-end font-medium">OOS N</th>
                  <th className="px-3 py-2 text-end font-medium">OOS PF</th>
                  <th className="px-3 py-2 text-end font-medium">OOS Exp</th>
                  <th className="px-4 py-2 text-end font-medium" />
                </tr>
              </thead>
              <tbody>
                {optimizerResults.map((c, idx) => (
                  <tr
                    key={c.id}
                    className={`border-b border-[var(--agq-border)] ${idx === 0 ? 'bg-[var(--agq-gold-soft)]' : ''}`}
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
                        className="rounded border border-[var(--agq-border-strong)] px-2.5 py-1 text-[11px] font-medium text-[var(--agq-ink)] hover:border-[var(--agq-gold)] hover:text-[var(--agq-gold)] cursor-pointer"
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
      )}

      {/* Pattern Stats + Saved Reports */}
      {result && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="border border-[var(--agq-border)] bg-[var(--agq-card)] overflow-hidden">
            <div className="border-b border-[var(--agq-border)] px-4 py-3 text-sm font-semibold text-[var(--agq-ink)]">
              {t.patternStatsTitle}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--agq-border)] text-[11px] text-[var(--agq-subtle)]">
                    <th className="px-4 py-2 text-start font-medium">{t.colPattern}</th>
                    <th className="px-3 py-2 text-end font-medium">N</th>
                    <th className="px-3 py-2 text-end font-medium">{t.metricWinRate}</th>
                    <th className="px-4 py-2 text-end font-medium">Net R</th>
                  </tr>
                </thead>
                <tbody>
                  {result.patternStats.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-[var(--agq-subtle)]">—</td>
                    </tr>
                  ) : (
                    result.patternStats.map((ps) => (
                      <tr key={ps.pattern} className="border-b border-[var(--agq-border)]">
                        <td className="px-4 py-2 text-[var(--agq-ink)]">{lang === 'ar' ? ps.labelAr : ps.labelEn}</td>
                        <td className="px-3 py-2 text-end font-mono tabular-nums text-[var(--agq-muted)]">{ps.trades}</td>
                        <td className="px-3 py-2 text-end font-mono tabular-nums text-[var(--agq-ink)]">{ps.winRatePct.toFixed(1)}%</td>
                        <td className={`px-4 py-2 text-end font-mono font-semibold tabular-nums ${ps.netR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                          {ps.netR >= 0 ? '+' : ''}{ps.netR.toFixed(2)}R
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="border border-[var(--agq-border)] bg-[var(--agq-card)] overflow-hidden">
            <div className="border-b border-[var(--agq-border)] px-4 py-3 text-sm font-semibold text-[var(--agq-ink)]">
              {t.savedReportsTitle}
            </div>
            {savedReports.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-[var(--agq-subtle)]">{t.noReportsYet}</div>
            ) : (
              <div className="divide-y divide-[var(--agq-border)]">
                {savedReports.slice(0, 6).map((rep) => (
                  <div key={rep.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                    <div>
                      <div className="font-mono font-medium text-[var(--agq-ink)]">
                        {rep.symbol} · {rep.interval.toUpperCase()} · {rep.settings.targetTp}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-[var(--agq-muted)]">
                        WR {rep.metrics.winRatePct}% · PF {rep.metrics.profitFactor} · {rep.metrics.totalTrades} trades
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteReport(rep.id)}
                      className="rounded p-1.5 text-[var(--agq-subtle)] hover:text-[var(--agq-bear)] cursor-pointer"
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
      )}

      {/* Simulated Trades Ledger */}
      {result && result.trades.length > 0 && (
        <div className="border border-[var(--agq-border)] bg-[var(--agq-card)] overflow-hidden">
          <div className="border-b border-[var(--agq-border)] px-4 py-3 text-sm font-semibold text-[var(--agq-ink)]">
            {t.tradesTableTitle}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--agq-border)] text-[11px] text-[var(--agq-subtle)]">
                  <th className="px-4 py-2.5 text-start">{t.colTime}</th>
                  <th className="px-3 py-2.5 text-start">Sample</th>
                  <th className="px-3 py-2.5 text-start">{t.colDirection}</th>
                  <th className="px-3 py-2.5 text-start">{t.colPattern}</th>
                  <th className="px-3 py-2.5 text-end">{t.colEntry}</th>
                  <th className="px-3 py-2.5 text-end">Exit</th>
                  <th className="px-3 py-2.5 text-end">Net R</th>
                  <th className="px-4 py-2.5 text-end">PnL</th>
                </tr>
              </thead>
              <tbody>
                {result.trades.slice(0, 35).map((tr) => (
                  <tr key={tr.id} className="border-b border-[var(--agq-border)]">
                    <td className="px-4 py-2 font-mono tabular-nums text-[var(--agq-muted)] whitespace-nowrap">
                      {formatTimestamp(tr.entryTime, result.interval, lang)}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-[var(--agq-muted)]">
                      {tr.sampleSegment === 'IN_SAMPLE' ? 'IS' : 'OOS'}
                    </td>
                    <td className={`px-3 py-2 font-medium whitespace-nowrap ${tr.direction === 'BOTTOM_LONG' ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                      {tr.direction === 'BOTTOM_LONG' ? t.bottomLong : t.topShort}
                    </td>
                    <td className="px-3 py-2 text-[var(--agq-ink)] whitespace-nowrap">
                      {lang === 'ar' ? tr.patternLabelAr : tr.patternLabelEn}
                    </td>
                    <td className="px-3 py-2 text-end font-mono tabular-nums text-[var(--agq-ink)]">
                      {formatPrice(tr.entryPrice, result.symbol)}
                    </td>
                    <td className="px-3 py-2 text-end font-mono tabular-nums text-[var(--agq-ink)]">
                      {formatPrice(tr.exitPrice, result.symbol)} · {tr.exitReason}
                    </td>
                    <td className={`px-3 py-2 text-end font-mono font-semibold tabular-nums ${tr.netR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                      {tr.netR >= 0 ? '+' : ''}{tr.netR.toFixed(2)}R
                    </td>
                    <td className={`px-4 py-2 text-end font-mono tabular-nums ${tr.pnlUsd >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                      {formatUsd(tr.pnlUsd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <p className="text-[11px] text-[var(--agq-subtle)]">{t.disclaimerNote}</p>
    </div>
  );
}
