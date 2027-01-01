import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Maximize2,
  RefreshCw,
  SkipForward,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { MacroPayload } from '../../../shared/macroData';
import type { AutoTickBacktestState } from '../../hooks/useAutoTickBacktest';
import type { Translations } from '../../i18n/translations';
import { formatPrice } from '../../quant/format';
import type {
  AnalysisSnapshot,
  Language,
  MarketDepthSnapshot,
  MarketRegime,
  MarketSymbol,
  MarketTapeSnapshot,
  QuantSignal,
} from '../../quant/types';
import type { ChartOverlays } from '../TradingChart';
import { AutoBacktestCard } from './AutoBacktestCard';
import { DeepTrainingCard, type DeepTrainingInfo } from './DeepTrainingCard';
import { computeRealSessionMetrics } from './DeskPrimitives';
import { FeedConnectionCard, type FeedConnectionInfo } from './FeedConnectionCard';
import { MacroIntelCard } from './MacroIntelCard';

interface DeskOverviewTabProps {
  symbol: MarketSymbol;
  depth?: MarketDepthSnapshot | null;
  tape?: MarketTapeSnapshot | null;
  snapshot: AnalysisSnapshot | null;
  signal: QuantSignal | null;
  overlays: ChartOverlays;
  onToggleOverlay: (key: keyof ChartOverlays) => void;
  onAutoFit: () => void;
  onJumpLatest: () => void;
  onRefresh: () => void;
  onToggleFullscreen: () => void;
  loading: boolean;
  onOpenIntel: () => void;
  macro?: MacroPayload | null;
  connectionInfo?: FeedConnectionInfo | null;
  trainingInfo?: DeepTrainingInfo | null;
  autoBacktest?: AutoTickBacktestState | null;
  t: Translations;
  lang: Language;
}

export function DeskOverviewTab({
  symbol,
  depth = null,
  tape = null,
  snapshot,
  signal,
  overlays,
  onToggleOverlay,
  onAutoFit,
  onJumpLatest,
  onRefresh,
  onToggleFullscreen,
  loading,
  onOpenIntel,
  macro = null,
  connectionInfo = null,
  trainingInfo = null,
  autoBacktest = null,
  t,
  lang,
}: DeskOverviewTabProps) {
  const isAr = lang === 'ar';
  const DirChevron = isAr ? ChevronLeft : ChevronRight;
  const [overviewSection, setOverviewSection] = useState<'pulse' | 'data' | 'audit'>('pulse');
  const [depthView, setDepthView] = useState<'ladder' | 'venues' | 'tape'>('ladder');

  const metrics = useMemo(() => computeRealSessionMetrics(snapshot), [snapshot]);
  const isLong = signal ? signal.direction === 'BOTTOM_LONG' : true;
  const regime = snapshot?.markov.currentRegime ?? 'RANGING';
  const regimeLabel = (r: MarketRegime) =>
    r === 'BULLISH' ? t.regimeBullish : r === 'BEARISH' ? t.regimeBearish : t.regimeRanging;

  const mtfList = snapshot?.mtf?.timeframes.filter((tf) => tf.available) ?? [];

  return (
    <div className="flex flex-col gap-4">
      {/* 3-Way Section Switch */}
      <div
        role="tablist"
        aria-label={isAr ? 'أقسام السوق' : 'Overview Views'}
        className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-surface)] p-1"
      >
        {(
          [
            { id: 'pulse', label: isAr ? 'النبض' : 'Pulse' },
            { id: 'data', label: isAr ? 'البيانات' : 'Data' },
            { id: 'audit', label: isAr ? 'الاختبار' : 'Audit' },
          ] as const
        ).map((sec) => {
          const active = overviewSection === sec.id;
          return (
            <button
              key={sec.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setOverviewSection(sec.id)}
              className={`h-9 rounded-lg text-[11.5px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-[var(--agq-ink)] text-[var(--agq-card)] shadow-sm'
                  : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
              }`}
            >
              {sec.label}
            </button>
          );
        })}
      </div>

      {overviewSection === 'pulse' && (
        <>
          {/* 1) ELEVATED ACTIVE SETUP BANNER */}
          <button
            type="button"
            onClick={onOpenIntel}
            className={`group flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 text-start shadow-sm transition-colors cursor-pointer ${
              !signal
                ? 'border-[var(--agq-border-strong)] bg-[var(--agq-card)] hover:bg-[var(--agq-surface)]/45'
                : isLong
                  ? 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)] hover:brightness-95'
                  : 'border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)] hover:brightness-95'
            }`}
          >
            <div className="flex min-w-0 flex-col">
              <span className="text-[10.5px] font-bold text-[var(--agq-muted)]">
                {isAr ? 'الإشارة النشطة' : 'Active Setup'}
              </span>
              <div className="mt-0.5 flex items-baseline gap-2">
                <span
                  className={`font-mono text-[15px] font-extrabold tracking-tight ${
                    !signal
                      ? 'text-[var(--agq-subtle)]'
                      : isLong
                        ? 'text-[var(--agq-bull)]'
                        : 'text-[var(--agq-bear)]'
                  }`}
                >
                  {signal ? (isLong ? 'B1 · BUY' : 'S1 · SELL') : '—'}
                </span>
                {signal && (
                  <span className="truncate text-[11px] font-semibold text-[var(--agq-ink)]/80">
                    {isAr ? signal.patternLabelAr : signal.patternLabelEn}
                  </span>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {signal && (
                <div className="flex flex-col items-end font-mono leading-tight tabular-nums" dir="ltr">
                  <span className="text-[15px] font-extrabold text-[var(--agq-ink)]">
                    {signal.posterior.toFixed(0)}%
                  </span>
                  <span className="text-[10px] font-bold text-[var(--agq-gold)]">
                    {signal.confluenceCount}/{signal.maxConfluences}
                  </span>
                </div>
              )}
              <DirChevron className="h-4 w-4 text-[var(--agq-subtle)] transition-colors group-hover:text-[var(--agq-ink)]" />
            </div>
          </button>

          {/* 2) UNIFIED CHART CONTROL DECK */}
          <div className="grid grid-cols-5 divide-x divide-[var(--agq-border)] overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
            {[
              {
                label: isAr ? 'ملاءمة' : 'Fit',
                icon: Crosshair,
                onClick: onAutoFit,
                active: true,
                spin: false,
              },
              {
                label: isAr ? 'دلتا' : 'CVD',
                icon: Activity,
                onClick: () => onToggleOverlay('cvd'),
                active: overlays.cvd,
                spin: false,
              },
              {
                label: isAr ? 'تحديث' : 'Sync',
                icon: RefreshCw,
                onClick: onRefresh,
                active: false,
                spin: loading,
              },
              {
                label: isAr ? 'الأحدث' : 'Live',
                icon: SkipForward,
                onClick: onJumpLatest,
                active: false,
                spin: false,
              },
              {
                label: isAr ? 'تكبير' : 'Full',
                icon: Maximize2,
                onClick: onToggleFullscreen,
                active: false,
                spin: false,
              },
            ].map((act) => {
              const Icon = act.icon;
              return (
                <button
                  key={act.label}
                  type="button"
                  onClick={act.onClick}
                  className={`flex h-12 flex-col items-center justify-center gap-1 text-[10px] font-bold transition-colors cursor-pointer ${
                    act.active
                      ? 'bg-[var(--agq-gold-soft)]/70 text-[var(--agq-gold)]'
                      : 'text-[var(--agq-muted)] hover:bg-[var(--agq-surface)]/55 hover:text-[var(--agq-ink)]'
                  }`}
                >
                  <Icon className={`h-3.5 w-3.5 ${act.spin ? 'animate-spin' : ''}`} />
                  <span>{act.label}</span>
                </button>
              );
            })}
          </div>

          {/* 3) ELEVATED MARKET STATE, FLOW & KEY LEVELS CARD */}
          <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--agq-border)] px-4 py-3">
              <h3 className="text-[12.5px] font-extrabold text-[var(--agq-ink)]">
                {isAr ? 'حالة السوق والتدفق' : 'Market State & Flow'}
              </h3>
              <span
                className={`font-mono text-[11.5px] font-extrabold ${
                  regime === 'BULLISH'
                    ? 'text-[var(--agq-bull)]'
                    : regime === 'BEARISH'
                      ? 'text-[var(--agq-bear)]'
                      : 'text-[var(--agq-gold)]'
                }`}
              >
                {regimeLabel(regime)} · {snapshot?.dealingRange.positionPct.toFixed(0) ?? 50}%
              </span>
            </div>

            {/* Flow Pressure Bar */}
            <div className="border-b border-[var(--agq-border)] px-4 py-3">
              <div className="flex items-center justify-between font-mono text-[11px] font-bold tabular-nums">
                <span className="text-[var(--agq-bull)]">
                  {isAr ? 'شراء' : 'Buy'} {metrics.buyPct}%
                </span>
                <span className="font-sans text-[10.5px] font-semibold text-[var(--agq-muted)]">
                  {isAr ? metrics.sessionAr : metrics.sessionEn}
                </span>
                <span className="text-[var(--agq-bear)]">
                  {isAr ? 'بيع' : 'Sell'} {metrics.sellPct}%
                </span>
              </div>
              <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-[var(--agq-surface)]">
                <div
                  className="h-full bg-[var(--agq-bull)] transition-all duration-300"
                  style={{ width: `${metrics.buyPct}%` }}
                />
                <div
                  className="h-full bg-[var(--agq-bear)] transition-all duration-300"
                  style={{ width: `${metrics.sellPct}%` }}
                />
              </div>
            </div>

            {/* Key Levels Strip */}
            {snapshot?.keyLevels &&
              (snapshot.keyLevels.pdh ||
                snapshot.keyLevels.pdl ||
                snapshot.keyLevels.pwh ||
                snapshot.keyLevels.pwl) && (
                <div
                  dir="ltr"
                  className="grid grid-cols-4 divide-x divide-[var(--agq-border)] border-b border-[var(--agq-border)] font-mono tabular-nums"
                >
                  {[
                    { k: 'PDH', v: snapshot.keyLevels.pdh, cls: 'text-[var(--agq-bear)]' },
                    { k: 'PDL', v: snapshot.keyLevels.pdl, cls: 'text-[var(--agq-bull)]' },
                    { k: 'PWH', v: snapshot.keyLevels.pwh, cls: 'text-[var(--agq-gold)]' },
                    { k: 'PWL', v: snapshot.keyLevels.pwl, cls: 'text-[var(--agq-gold)]' },
                  ].map((lvl) => (
                    <div key={lvl.k} className="px-1.5 py-2.5 text-center">
                      <div className="text-[9.5px] font-semibold text-[var(--agq-muted)]">{lvl.k}</div>
                      <div className={`mt-0.5 text-[11.5px] font-extrabold ${lvl.cls}`}>
                        {lvl.v !== null ? formatPrice(lvl.v, symbol) : '—'}
                      </div>
                    </div>
                  ))}
                </div>
              )}

            {/* 3x2 Quant Metrics */}
            <div className="grid grid-cols-3 divide-x divide-y divide-[var(--agq-border)] text-center">
              {[
                {
                  k: isAr ? 'تدفق الشراء' : 'Buy Flow',
                  v: `${metrics.buyPct}%`,
                  cls: 'text-[var(--agq-bull)]',
                },
                {
                  k: 'Delta CVD',
                  v: `${metrics.recentDelta >= 0 ? '+' : ''}${Math.round(metrics.recentDelta).toLocaleString('en-US')}`,
                  cls: metrics.recentDelta >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]',
                },
                { k: 'ADX (14)', v: metrics.adx.toFixed(1), cls: 'text-[var(--agq-ink)]' },
                { k: 'VWAP', v: formatPrice(metrics.vwap, symbol), cls: 'text-[var(--agq-ink)]' },
                { k: 'POC', v: formatPrice(metrics.poc, symbol), cls: 'text-[var(--agq-gold)]' },
                { k: 'ATR (14)', v: formatPrice(metrics.atr, symbol), cls: 'text-[var(--agq-ink)]' },
              ].map((item) => (
                <div key={item.k} className="px-2 py-3">
                  <div className="text-[10px] font-semibold text-[var(--agq-muted)]">{item.k}</div>
                  <div
                    dir="ltr"
                    className={`mt-1 font-mono text-[13px] font-extrabold tabular-nums ${item.cls}`}
                  >
                    {item.v}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* 4) ELEVATED LIVE L2 ORDER BOOK & TAPE CARD */}
          <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--agq-border)] px-4 py-3">
              <div className="flex min-w-0 flex-col">
                <h3 className="text-[12.5px] font-extrabold text-[var(--agq-ink)]">
                  {isAr ? 'عمق السوق الحي (L2)' : 'Live Order Book'}
                </h3>
                <span className="mt-0.5 truncate font-mono text-[10px] font-semibold tabular-nums text-[var(--agq-muted)]">
                  {depth
                    ? isAr
                      ? `${depth.venueCount} بورصات · سبريد $${depth.spreadUsd.toFixed(2)}`
                      : `${depth.venueCount} venues · $${depth.spreadUsd.toFixed(2)} spread`
                    : isAr
                      ? 'جارٍ الاتصال...'
                      : 'Connecting...'}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-0.5 rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-surface)] p-0.5">
                {(
                  [
                    { id: 'ladder', label: isAr ? 'السلم' : 'DOM' },
                    { id: 'venues', label: isAr ? 'البورصات' : 'Venues' },
                    { id: 'tape', label: isAr ? 'السجل' : 'Tape' },
                  ] as const
                ).map((dv) => {
                  const active = depthView === dv.id;
                  return (
                    <button
                      key={dv.id}
                      type="button"
                      onClick={() => setDepthView(dv.id)}
                      className={`h-7 rounded-md px-2 text-[10.5px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[var(--agq-ink)] text-[var(--agq-card)] shadow-sm'
                          : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                      }`}
                    >
                      {dv.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {depth ? (
              <>
                {/* Pressure Bar */}
                <div className="border-b border-[var(--agq-border)] px-4 py-3">
                  <div className="flex items-center justify-between font-mono text-[10.5px] font-bold tabular-nums">
                    <span className="text-[var(--agq-bull)]">
                      {isAr ? 'طلبات' : 'Bid'} {depth.buyPressurePct}% · {depth.totalBidOz.toFixed(0)}oz
                    </span>
                    <span className="text-[var(--agq-gold)]">
                      µ {formatPrice(depth.microprice, symbol)}
                    </span>
                    <span className="text-[var(--agq-bear)]">
                      {100 - depth.buyPressurePct}% · {depth.totalAskOz.toFixed(0)}oz
                    </span>
                  </div>
                  <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-[var(--agq-surface)]">
                    <div
                      className="h-full bg-[var(--agq-bull)] transition-all"
                      style={{ width: `${depth.buyPressurePct}%` }}
                    />
                    <div
                      className="h-full bg-[var(--agq-bear)] transition-all"
                      style={{ width: `${100 - depth.buyPressurePct}%` }}
                    />
                  </div>
                </div>

                {/* Walls Strip */}
                {(depth.bidWall || depth.askWall) && (
                  <div className="grid grid-cols-2 divide-x divide-[var(--agq-border)] border-b border-[var(--agq-border)] font-mono tabular-nums">
                    <div className="px-4 py-2.5">
                      <div className="font-sans text-[10px] font-semibold text-[var(--agq-muted)]">
                        {isAr ? 'أقوى جدار شراء' : 'Bid Wall'}
                      </div>
                      <div className="mt-0.5 flex items-baseline justify-between gap-1 font-extrabold text-[var(--agq-bull)]">
                        <span className="text-[12.5px]">
                          {depth.bidWall ? formatPrice(depth.bidWall.price, symbol) : '—'}
                        </span>
                        <span className="text-[10px] font-semibold">
                          {depth.bidWall ? `${depth.bidWall.qtyOz.toFixed(1)}oz` : ''}
                        </span>
                      </div>
                    </div>
                    <div className="px-4 py-2.5">
                      <div className="font-sans text-[10px] font-semibold text-[var(--agq-muted)]">
                        {isAr ? 'أقوى جدار بيع' : 'Ask Wall'}
                      </div>
                      <div className="mt-0.5 flex items-baseline justify-between gap-1 font-extrabold text-[var(--agq-bear)]">
                        <span className="text-[12.5px]">
                          {depth.askWall ? formatPrice(depth.askWall.price, symbol) : '—'}
                        </span>
                        <span className="text-[10px] font-semibold">
                          {depth.askWall ? `${depth.askWall.qtyOz.toFixed(1)}oz` : ''}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {depthView === 'ladder' ? (
                  <div dir="ltr" className="font-mono text-[10.5px] tabular-nums">
                    <div className="grid grid-cols-[1fr_auto_1fr] border-b border-[var(--agq-border)] bg-[var(--agq-surface)]/45 px-4 py-1.5 text-[9.5px] font-bold text-[var(--agq-muted)]">
                      <span>SIZE (OZ)</span>
                      <span className="text-center">PRICE</span>
                      <span className="text-right">CUM / USD</span>
                    </div>
                    {[...depth.asks.slice(0, 5)].reverse().map((lvl) => (
                      <div
                        key={`ask-${lvl.price}`}
                        className="relative grid grid-cols-[1fr_auto_1fr] items-center px-4 py-1.5"
                      >
                        <div
                          className="pointer-events-none absolute inset-y-0 right-0 bg-[var(--agq-bear)]/11"
                          style={{ width: `${Math.max(4, lvl.depthPct)}%` }}
                        />
                        <span className="relative text-[var(--agq-ink)]">{lvl.qtyOz.toFixed(2)}</span>
                        <span className="relative text-center font-extrabold text-[var(--agq-bear)]">
                          {formatPrice(lvl.price, symbol)}
                        </span>
                        <span className="relative text-right text-[var(--agq-muted)]">
                          {lvl.cumOz.toFixed(1)} · ${(lvl.usd / 1000).toFixed(0)}k
                        </span>
                      </div>
                    ))}
                    <div className="flex items-center justify-between border-y border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)]/55 px-4 py-2 text-[11px] font-extrabold">
                      <span className="text-[var(--agq-gold)]">
                        MID {formatPrice(depth.midPrice, symbol)}
                      </span>
                      <span className="font-semibold text-[var(--agq-ink)]">
                        ${depth.spreadUsd.toFixed(2)} ({depth.spreadBps.toFixed(1)} bps)
                      </span>
                    </div>
                    {depth.bids.slice(0, 5).map((lvl) => (
                      <div
                        key={`bid-${lvl.price}`}
                        className="relative grid grid-cols-[1fr_auto_1fr] items-center px-4 py-1.5"
                      >
                        <div
                          className="pointer-events-none absolute inset-y-0 right-0 bg-[var(--agq-bull)]/11"
                          style={{ width: `${Math.max(4, lvl.depthPct)}%` }}
                        />
                        <span className="relative text-[var(--agq-ink)]">{lvl.qtyOz.toFixed(2)}</span>
                        <span className="relative text-center font-extrabold text-[var(--agq-bull)]">
                          {formatPrice(lvl.price, symbol)}
                        </span>
                        <span className="relative text-right text-[var(--agq-muted)]">
                          {lvl.cumOz.toFixed(1)} · ${(lvl.usd / 1000).toFixed(0)}k
                        </span>
                      </div>
                    ))}
                  </div>
                ) : depthView === 'tape' ? (
                  tape && tape.isLive && tape.trades.length > 0 ? (
                    <div>
                      <div className="grid grid-cols-3 divide-x divide-[var(--agq-border)] border-b border-[var(--agq-border)] text-center font-mono text-[10.5px] tabular-nums">
                        <div className="px-1 py-2.5">
                          <div className="font-sans text-[9.5px] text-[var(--agq-muted)]">
                            {isAr ? 'دلتا التنفيذ' : 'Tape Δ'}
                          </div>
                          <div
                            className={`mt-0.5 font-extrabold ${
                              tape.deltaPct >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                            }`}
                          >
                            {tape.deltaPct >= 0 ? '+' : ''}
                            {tape.deltaPct}%
                          </div>
                        </div>
                        <div className="px-1 py-2.5">
                          <div className="font-sans text-[9.5px] text-[var(--agq-muted)]">VWAP</div>
                          <div className="mt-0.5 font-extrabold text-[var(--agq-gold)]">
                            {formatPrice(tape.vwap, symbol)}
                          </div>
                        </div>
                        <div className="px-1 py-2.5">
                          <div className="font-sans text-[9.5px] text-[var(--agq-muted)]">
                            {isAr ? 'سرعة / حيتان' : 'Vel / Whale'}
                          </div>
                          <div className="mt-0.5 font-extrabold text-[var(--agq-ink)]">
                            {tape.tradeVelocityPerMin.toFixed(0)}/m · {tape.largeTradesCount}
                          </div>
                        </div>
                      </div>

                      <div className="flex h-1.5 w-full overflow-hidden bg-[var(--agq-surface)]">
                        <div
                          className="h-full bg-[var(--agq-bull)] transition-all"
                          style={{ width: `${tape.buyAggressionPct}%` }}
                        />
                        <div
                          className="h-full bg-[var(--agq-bear)] transition-all"
                          style={{ width: `${100 - tape.buyAggressionPct}%` }}
                        />
                      </div>

                      <div className="max-h-60 overflow-y-auto overflow-x-hidden">
                        <table dir="ltr" className="w-full border-collapse font-mono text-[10.5px] tabular-nums">
                          <thead className="sticky top-0 bg-[var(--agq-surface)]">
                            <tr className="border-b border-[var(--agq-border)] text-[9.5px] text-[var(--agq-muted)]">
                              <th className="px-3 py-1.5 text-left font-bold">TIME</th>
                              <th className="px-1.5 py-1.5 text-left font-bold">VENUE</th>
                              <th className="px-1.5 py-1.5 text-right font-bold">PRICE</th>
                              <th className="px-3 py-1.5 text-right font-bold">OZ</th>
                            </tr>
                          </thead>
                          <tbody>
                            {tape.trades.slice(0, 24).map((tr) => {
                              const timeStr = new Date(tr.timeMs).toLocaleTimeString('en-GB', {
                                hour12: false,
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              });
                              return (
                                <tr
                                  key={tr.id}
                                  className={`border-b border-[var(--agq-border)]/50 last:border-b-0 ${
                                    tr.isWhale
                                      ? tr.side === 'BUY'
                                        ? 'bg-[var(--agq-bull-soft)]/60'
                                        : 'bg-[var(--agq-bear-soft)]/60'
                                      : ''
                                  }`}
                                >
                                  <td className="px-3 py-1.5 text-left text-[var(--agq-subtle)]">{timeStr}</td>
                                  <td className="px-1.5 py-1.5 text-left text-[var(--agq-muted)]">
                                    {tr.venue}
                                    {tr.isWhale && <span className="ms-1 text-[var(--agq-gold)]">●</span>}
                                  </td>
                                  <td
                                    className={`px-1.5 py-1.5 text-right font-bold ${
                                      tr.side === 'BUY' ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                                    }`}
                                  >
                                    {tr.price.toFixed(2)}
                                  </td>
                                  <td className="px-3 py-1.5 text-right text-[var(--agq-ink)]">
                                    {tr.qtyOz.toFixed(2)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : (
                    <div className="h-24 animate-pulse bg-[var(--agq-surface)]/45" />
                  )
                ) : (
                  <div className="overflow-x-auto">
                    <table dir="ltr" className="w-full border-collapse font-mono text-[10.5px] tabular-nums">
                      <thead>
                        <tr className="border-b border-[var(--agq-border)] bg-[var(--agq-surface)]/45 text-[9.5px] text-[var(--agq-muted)]">
                          <th className="px-3.5 py-1.5 text-left font-bold">VENUE</th>
                          <th className="px-1.5 py-1.5 text-right font-bold">BID / ASK</th>
                          <th className="px-1.5 py-1.5 text-right font-bold">BASIS</th>
                          <th className="px-3.5 py-1.5 text-right font-bold">IMB</th>
                        </tr>
                      </thead>
                      <tbody>
                        {depth.venues.map((v) => (
                          <tr
                            key={v.id}
                            className="border-b border-[var(--agq-border)]/50 last:border-b-0 transition-colors hover:bg-[var(--agq-surface)]/35"
                          >
                            <td className="px-3.5 py-2 text-left">
                              <div className="font-sans font-bold text-[var(--agq-ink)]">{v.venue}</div>
                              <div className="text-[9.5px] text-[var(--agq-subtle)]">{v.pair}</div>
                            </td>
                            <td className="px-1.5 py-2 text-right">
                              <span className="text-[var(--agq-bull)]">{v.bestBid.toFixed(1)}</span>
                              <span className="text-[var(--agq-subtle)]"> / </span>
                              <span className="text-[var(--agq-bear)]">{v.bestAsk.toFixed(1)}</span>
                            </td>
                            <td className="px-1.5 py-2 text-right text-[var(--agq-muted)]">
                              {v.basisToSpot >= 0 ? '+' : ''}
                              {v.basisToSpot.toFixed(1)}
                            </td>
                            <td
                              className={`px-3.5 py-2 text-right font-extrabold ${
                                v.imbalance >= 0.08
                                  ? 'text-[var(--agq-bull)]'
                                  : v.imbalance <= -0.08
                                    ? 'text-[var(--agq-bear)]'
                                    : 'text-[var(--agq-muted)]'
                              }`}
                            >
                              {v.imbalance >= 0 ? '+' : ''}
                              {Math.round(v.imbalance * 100)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            ) : (
              <div className="h-28 animate-pulse bg-[var(--agq-surface)]/45" />
            )}
          </section>

          {/* 5) ELEVATED MULTI-TIMEFRAME ALIGNMENT CARD */}
          <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
            <div className="border-b border-[var(--agq-border)] px-4 py-3">
              <h3 className="text-[12.5px] font-extrabold text-[var(--agq-ink)]">{t.mtfTitle}</h3>
            </div>
            {mtfList.length > 0 ? (
              <div className="divide-y divide-[var(--agq-border)]">
                {mtfList.map((tf) => {
                  const pct = Math.max(4, Math.min(96, tf.rangePositionPct));
                  const tone =
                    tf.bias === 'BULLISH'
                      ? 'text-[var(--agq-bull)]'
                      : tf.bias === 'BEARISH'
                        ? 'text-[var(--agq-bear)]'
                        : 'text-[var(--agq-muted)]';
                  return (
                    <div
                      key={tf.interval}
                      className="grid grid-cols-[48px_1fr_72px_38px] items-center gap-2.5 px-4 py-2.5 text-[11.5px]"
                    >
                      <span className="font-mono font-extrabold text-[var(--agq-ink)]" dir="ltr">
                        {tf.interval.toUpperCase()}
                      </span>
                      <span className={`truncate font-bold ${tone}`}>{regimeLabel(tf.bias)}</span>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--agq-surface)]" dir="ltr">
                        <div
                          className={`h-full rounded-full ${
                            tf.bias === 'BULLISH'
                              ? 'bg-[var(--agq-bull)]'
                              : tf.bias === 'BEARISH'
                                ? 'bg-[var(--agq-bear)]'
                                : 'bg-[var(--agq-gold)]'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="text-end font-mono text-[11px] font-bold tabular-nums text-[var(--agq-muted)]">
                        {tf.rangePositionPct.toFixed(0)}%
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="px-4 py-4 text-[11.5px] text-[var(--agq-muted)]">—</p>
            )}
          </section>
        </>
      )}

      {overviewSection === 'data' && (
        <div className="flex flex-col gap-4">
          {connectionInfo && (
            <FeedConnectionCard
              info={connectionInfo}
              loading={loading}
              onRefresh={onRefresh}
              lang={lang}
            />
          )}
          <MacroIntelCard macro={macro} lang={lang} />
        </div>
      )}

      {overviewSection === 'audit' && (
        <div className="flex flex-col gap-4">
          {autoBacktest && <AutoBacktestCard state={autoBacktest} lang={lang} />}
          {trainingInfo && <DeepTrainingCard info={trainingInfo} lang={lang} />}
        </div>
      )}
    </div>
  );
}
