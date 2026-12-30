import { Crosshair, Minus, RefreshCw, Volume2, VolumeX, X } from 'lucide-react';
import { memo, useEffect, useState } from 'react';
import type { Translations } from '../i18n/translations';
import { formatPrice } from '../quant/format';
import type {
  Language,
  MarketSymbol,
  RadarOpportunity,
  SniperScanState,
  SniperTarget,
  Timeframe,
} from '../quant/types';

interface ChartRadarOverlayProps {
  activeSymbol?: MarketSymbol;
  activeInterval: Timeframe;
  opportunities: RadarOpportunity[];
  sniper?: SniperScanState | null;
  sniperEnabled?: boolean;
  onToggleSniper?: () => void;
  onFocusSniper?: (time: number) => void;
  scanning: boolean;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onScan: () => void;
  onOpenChart: (symbol: MarketSymbol, interval: Timeframe, signalTime: number) => void;
  t: Translations;
  lang: Language;
}

export const ChartRadarOverlay = memo(function ChartRadarOverlay({
  activeSymbol = 'XAUUSD',
  activeInterval,
  opportunities,
  sniper = null,
  sniperEnabled = true,
  onToggleSniper,
  onFocusSniper,
  scanning,
  soundEnabled,
  onToggleSound,
  onScan,
  onOpenChart,
  t,
  lang,
}: ChartRadarOverlayProps) {
  const [expanded, setExpanded] = useState<boolean>(true);
  const [boxOpen, setBoxOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true,
  );
  const [selectedBlipId, setSelectedBlipId] = useState<string | null>(null);
  const activeLockCount = opportunities.filter((o) => o.status === 'ACTIVE_LOCK').length;

  useEffect(() => {
    setSelectedBlipId(null);
  }, [activeInterval]);

  useEffect(() => {
    if (!boxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBoxOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [boxOpen]);

  // Map opportunities onto polar coordinates inside a 140x140 circular scope (center 70,70)
  const blips = opportunities.map((opp, idx) => {
    const angle = ((idx * 58 + 32) * Math.PI) / 180;
    const baseRadius =
      opp.status === 'ACTIVE_LOCK'
        ? 22 + Math.min(14, opp.distanceAtr * 3.5)
        : opp.status === 'APPROACHING_ZONE'
          ? 38 + Math.min(12, opp.distanceAtr * 3)
          : 50 + Math.min(9, opp.distanceAtr * 2);
    const cx = 70 + Math.cos(angle) * Math.min(58, baseRadius);
    const cy = 70 + Math.sin(angle) * Math.min(58, baseRadius);
    return { opp, cx, cy };
  });

  // Map active timeframe Sniper Kit targets (peak & trough) directly onto the radar dial
  const sniperBlips = ([sniper?.topTarget, sniper?.bottomTarget] as Array<SniperTarget | null | undefined>)
    .filter((tg): tg is SniperTarget => Boolean(tg))
    .map((target) => {
      const isTop = target.direction === 'TOP_SHORT';
      const angle = isTop ? -Math.PI / 2 + 0.25 : Math.PI / 2 - 0.25;
      const radius = target.status === 'LOCKED' ? 24 : target.status === 'ARMED' ? 37 : 49;
      return {
        target,
        isTop,
        cx: 70 + Math.cos(angle) * radius,
        cy: 70 + Math.sin(angle) * radius,
      };
    });
  const activeSniper = sniper?.activeTarget ?? null;

  // Collapsed state: sleek standalone circular radar icon (no bar)
  if (!expanded) {
    return (
      <button
        type="button"
        dir="ltr"
        onClick={() => setExpanded(true)}
        aria-label={t.radarTitle}
        title={lang === 'ar' ? 'فتح الرادار والصفقات' : 'Open Radar & Signals'}
        className="agq-popover-shadow pointer-events-auto absolute bottom-[max(1.75rem,calc(env(safe-area-inset-bottom)+1.25rem))] left-2.5 sm:bottom-8 sm:left-3 z-30 flex h-11 w-11 items-center justify-center rounded-full border border-[var(--agq-gold-border)] bg-[var(--agq-card)]/92 backdrop-blur-md hover:border-[var(--agq-gold)] cursor-pointer active:scale-95 transition-transform"
      >
        <span
          className="pointer-events-none absolute inset-0 rounded-full animate-spin motion-reduce:animate-none"
          style={{
            background:
              'conic-gradient(from 0deg, transparent 0deg, transparent 255deg, rgba(212,161,62,0.72) 360deg)',
            animationDuration: '3.2s',
            animationTimingFunction: 'linear',
          }}
        />
        <span className="relative font-mono text-[13px] font-bold text-[var(--agq-gold)]">A</span>
        {opportunities.length > 0 && (
          <span
            className={`absolute -top-1 -right-1 flex h-4.5 min-w-[18px] items-center justify-center rounded-full px-1 font-mono text-[9.5px] font-bold leading-none text-white shadow ${
              activeLockCount > 0 ? 'bg-[var(--agq-gold)] animate-pulse motion-reduce:animate-none' : 'bg-[var(--agq-bull)]'
            }`}
          >
            {opportunities.length}
          </span>
        )}
      </button>
    );
  }

  return (
    <div
      dir="ltr"
      className="pointer-events-none absolute bottom-[max(1.75rem,calc(env(safe-area-inset-bottom)+1.25rem))] left-2.5 sm:bottom-8 sm:left-3 z-30 flex items-end gap-2 max-w-[calc(100%-16px)]"
    >
      {/* Circular Tactical Radar Scope (NO bottom bar) */}
      <div className="pointer-events-auto relative h-[104px] w-[104px] sm:h-[132px] sm:w-[132px] shrink-0">
        <div
          onClick={() => {
            if (!boxOpen) setBoxOpen(true);
          }}
          title={!boxOpen ? (lang === 'ar' ? 'إظهار صندوق الإشارات' : 'Show Signal Box') : undefined}
          className={`agq-popover-shadow relative h-full w-full overflow-hidden rounded-full border border-[var(--agq-gold-border)] bg-[var(--agq-card)]/88 backdrop-blur-md ${
            !boxOpen ? 'cursor-pointer hover:border-[var(--agq-gold)]' : ''
          }`}
        >
          {/* Rotating conic sweep beam */}
          <div
            className="pointer-events-none absolute inset-0 rounded-full animate-spin motion-reduce:animate-none"
            style={{
              background:
                'conic-gradient(from 0deg, transparent 0deg, transparent 275deg, rgba(212,161,62,0.06) 305deg, rgba(212,161,62,0.28) 348deg, rgba(212,161,62,0.7) 360deg)',
              animationDuration: '3.6s',
              animationTimingFunction: 'linear',
            }}
          />

          <svg
            viewBox="0 0 140 140"
            className="relative h-full w-full"
            role="img"
            aria-label={t.radarTitle}
          >
            <circle cx="70" cy="70" r="64" fill="none" stroke="var(--agq-border-strong)" strokeWidth="0.8" />
            <circle cx="70" cy="70" r="46" fill="none" stroke="var(--agq-gold)" strokeOpacity="0.32" strokeWidth="0.7" strokeDasharray="2 3" />
            <circle cx="70" cy="70" r="28" fill="none" stroke="var(--agq-gold)" strokeOpacity="0.45" strokeWidth="0.75" />
            <line x1="6" y1="70" x2="134" y2="70" stroke="var(--agq-border)" strokeWidth="0.6" />
            <line x1="70" y1="6" x2="70" y2="134" stroke="var(--agq-border)" strokeWidth="0.6" />
            <line x1="25" y1="25" x2="115" y2="115" stroke="var(--agq-border)" strokeWidth="0.4" strokeOpacity="0.5" />
            <line x1="115" y1="25" x2="25" y2="115" stroke="var(--agq-border)" strokeWidth="0.4" strokeOpacity="0.5" />

            <text
              x="70"
              y="75"
              textAnchor="middle"
              fill="var(--agq-gold)"
              fontSize="16"
              fontFamily="IBM Plex Mono, monospace"
              fontWeight="700"
              opacity="0.92"
            >
              A
            </text>

            {blips.map(({ opp, cx, cy }) => {
              const isLong = opp.direction === 'BOTTOM_LONG';
              const color = isLong ? 'var(--agq-bull)' : 'var(--agq-bear)';
              const isLock = opp.status === 'ACTIVE_LOCK';
              const isSelected = selectedBlipId === opp.id;
              return (
                <g
                  key={opp.id}
                  onClick={() => {
                    setSelectedBlipId(opp.id);
                    onOpenChart(opp.symbol, opp.interval, opp.signalTime);
                  }}
                  className="cursor-pointer"
                >
                  <title>
                    {`${opp.symbol} ${opp.interval.toUpperCase()} • ${isLong ? t.bottomLong : t.topShort} • ${opp.posterior.toFixed(0)}%`}
                  </title>
                  {(isLock || isSelected) && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isSelected ? '9' : '7.5'}
                      fill="none"
                      stroke="var(--agq-gold)"
                      strokeWidth="1.1"
                      opacity="0.85"
                    />
                  )}
                  <circle
                    cx={cx}
                    cy={cy}
                    r="3.8"
                    fill={isLock ? 'var(--agq-gold)' : color}
                    stroke="var(--agq-card)"
                    strokeWidth="1"
                  />
                </g>
              );
            })}

            {sniperEnabled && sniperBlips.map(({ target, isTop, cx, cy }) => {
              const col = isTop ? 'var(--agq-bear)' : 'var(--agq-bull)';
              return (
                <g
                  key={`snp-${activeInterval}-${target.direction}-${target.barIndex}`}
                  onClick={() => onFocusSniper?.(target.time)}
                  className="cursor-pointer"
                >
                  <title>
                    {`${activeInterval.toUpperCase()} ${lang === 'ar' ? target.labelAr : target.labelEn} • ${target.score}/100`}
                  </title>
                  <circle cx={cx} cy={cy} r="6.5" fill="none" stroke={col} strokeWidth="1" strokeDasharray="2 2" opacity="0.9" />
                  <line x1={cx - 8.5} y1={cy} x2={cx - 4} y2={cy} stroke={col} strokeWidth="1.1" />
                  <line x1={cx + 4} y1={cy} x2={cx + 8.5} y2={cy} stroke={col} strokeWidth="1.1" />
                  <line x1={cx} y1={cy - 8.5} x2={cx} y2={cy - 4} stroke={col} strokeWidth="1.1" />
                  <line x1={cx} y1={cy + 4} x2={cx} y2={cy + 8.5} stroke={col} strokeWidth="1.1" />
                  <circle cx={cx} cy={cy} r="1.8" fill={col} />
                </g>
              );
            })}
          </svg>
        </div>

        {/* Minimize (-) button tucked neatly on upper-right rim */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded(false);
          }}
          aria-label={lang === 'ar' ? 'تصغير الرادار' : 'Minimize Radar'}
          title={lang === 'ar' ? 'تصغير الرادار' : 'Minimize Radar'}
          className="absolute -top-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border border-[var(--agq-border-strong)] bg-[var(--agq-card)]/95 text-[var(--agq-ink)] shadow-md backdrop-blur-md hover:border-[var(--agq-gold)] hover:text-[var(--agq-gold)] cursor-pointer active:scale-95 transition-colors"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>

        {/* Count badge on lower-right rim to reopen message box when closed */}
        {!boxOpen && opportunities.length > 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setBoxOpen(true);
            }}
            aria-label={lang === 'ar' ? 'فتح صندوق الإشارات' : 'Open Signal Box'}
            title={lang === 'ar' ? 'فتح صندوق الإشارات' : 'Open Signal Box'}
            className={`absolute -bottom-0.5 -right-0.5 flex h-6 min-w-[24px] items-center justify-center rounded-full border border-[var(--agq-card)] px-1.5 font-mono text-[10px] font-bold leading-none text-white shadow-md cursor-pointer active:scale-95 ${
              activeLockCount > 0 ? 'bg-[var(--agq-gold)] animate-pulse motion-reduce:animate-none' : 'bg-[var(--agq-bull)]'
            }`}
          >
            {opportunities.length}
          </button>
        )}
      </div>

      {/* Floating Trade Message Box right beside the Radar over the Chart */}
      {boxOpen && (
      <div
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        className="agq-panel-in agq-popover-shadow pointer-events-auto flex w-[min(236px,calc(100vw-134px))] sm:w-[264px] max-h-[186px] sm:max-h-[222px] flex-col rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)]/94 backdrop-blur-md overflow-hidden"
      >
        {/* Minimal Message Box Header */}
        <div className="flex items-center justify-between gap-1.5 border-b border-[var(--agq-border)] px-2.5 py-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                activeLockCount > 0 ? 'bg-[var(--agq-gold)] animate-pulse motion-reduce:animate-none' : 'bg-[var(--agq-bull)]'
              }`}
            />
            <span className="truncate font-mono text-[10px] font-bold tracking-wide text-[var(--agq-ink)]">
              {lang === 'ar'
                ? `إشارات ${activeInterval.toUpperCase()} • ${opportunities.length}`
                : `${activeInterval.toUpperCase()} SIGNALS • ${opportunities.length}`}
            </span>
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={onToggleSound}
              aria-label={t.soundAlerts}
              title={t.soundAlerts}
              className={`flex h-7 w-7 items-center justify-center rounded-lg cursor-pointer transition-colors active:scale-95 ${
                soundEnabled
                  ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                  : 'text-[var(--agq-muted)] hover:bg-[var(--agq-card-soft)] hover:text-[var(--agq-ink)]'
              }`}
            >
              {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={onScan}
              disabled={scanning}
              aria-label={t.scanNow}
              title={t.scanNow}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--agq-muted)] hover:bg-[var(--agq-card-soft)] hover:text-[var(--agq-gold)] disabled:opacity-50 cursor-pointer active:scale-95"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setBoxOpen(false)}
              aria-label={lang === 'ar' ? 'إغلاق صندوق الإشارات' : 'Close Signal Box'}
              title={lang === 'ar' ? 'إغلاق صندوق الإشارات' : 'Close Signal Box'}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--agq-muted)] hover:bg-[var(--agq-card-soft)] hover:text-[var(--agq-ink)] cursor-pointer active:scale-95"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Timeframe-Scoped Sniper Kit Readout */}
        {sniper && activeSniper && (
          <div className="flex items-center justify-between gap-1.5 border-b border-[var(--agq-border)] bg-[var(--agq-gold-soft)]/30 px-2 py-1.5">
            <button
              type="button"
              onClick={() => onFocusSniper?.(activeSniper.time)}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-start cursor-pointer hover:opacity-90"
              title={lang === 'ar' ? 'التركيز على هدف القنص الحالي' : 'Focus active Sniper target'}
            >
              <Crosshair
                className={`h-3.5 w-3.5 shrink-0 ${
                  activeSniper.direction === 'TOP_SHORT' ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-bull)]'
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 font-mono text-[9.5px] font-bold">
                  <span className="text-[var(--agq-gold)]">
                    {lang === 'ar' ? `قنص ${sniper.windowBars}` : `SNP ${sniper.windowBars}`}
                  </span>
                  <span
                    className={
                      activeSniper.direction === 'TOP_SHORT' ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-bull)]'
                    }
                  >
                    {activeSniper.direction === 'TOP_SHORT'
                      ? (lang === 'ar' ? 'قمة ↓' : 'TOP ↓')
                      : (lang === 'ar' ? 'قاع ↑' : 'BOT ↑')}
                  </span>
                  <span className="text-[var(--agq-ink)] tabular-nums">{activeSniper.score}</span>
                </div>
                <div className="truncate font-mono text-[8.5px] text-[var(--agq-muted)] tabular-nums" dir="ltr">
                  {formatPrice(activeSniper.price, activeSymbol)} · {activeSniper.distanceAtr} ATR
                  {activeSniper.sweptPrior ? (lang === 'ar' ? ' · سحب' : ' · SWP') : ''}
                </div>
              </div>
            </button>
            {onToggleSniper && (
              <button
                type="button"
                onClick={onToggleSniper}
                aria-label={lang === 'ar' ? 'إظهار/إخفاء أيقونة القنص' : 'Toggle Sniper reticle'}
                title={lang === 'ar' ? 'إظهار/إخفاء أيقونة القنص على الشارت' : 'Toggle Sniper reticle on chart'}
                className={`shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[8.5px] font-bold cursor-pointer transition-colors ${
                  sniperEnabled
                    ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                    : 'border-[var(--agq-border)] bg-[var(--agq-card)] text-[var(--agq-muted)]'
                }`}
              >
                {sniperEnabled ? 'ON' : 'OFF'}
              </button>
            )}
          </div>
        )}

        {/* Scrollable Live Trade Messages (strictly active timeframe) */}
        <div className="agq-no-scrollbar flex flex-col divide-y divide-[var(--agq-border)] overflow-y-auto overscroll-contain">
          {opportunities.length === 0 ? (
            <div className="py-3.5 px-2 text-center text-[10px] text-[var(--agq-muted)]">
              {scanning
                ? t.scanning
                : lang === 'ar'
                  ? `لا توجد صفقات مكتشفة نشطة على فريم ${activeInterval.toUpperCase()} حالياً`
                  : `No active setups on ${activeInterval.toUpperCase()} right now`}
            </div>
          ) : (
            opportunities.map((opp) => {
              const isLong = opp.direction === 'BOTTOM_LONG';
              const isLock = opp.status === 'ACTIVE_LOCK';
              const isSelected = selectedBlipId === opp.id;
              return (
                <button
                  key={opp.id}
                  type="button"
                  onClick={() => {
                    setSelectedBlipId(opp.id);
                    onOpenChart(opp.symbol, opp.interval, opp.signalTime);
                  }}
                  className={`flex items-center justify-between gap-2 px-2.5 py-2 text-start transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--agq-gold-soft)]/80'
                      : isLock
                        ? 'bg-[var(--agq-gold-soft)]/35 hover:bg-[var(--agq-gold-soft)]/60'
                        : 'hover:bg-[var(--agq-surface)]/75'
                  }`}
                >
                  <div className="flex flex-col min-w-0 flex-1">
                    <div className="flex items-center gap-1" dir="ltr">
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          isLock ? 'bg-[var(--agq-gold)] animate-pulse motion-reduce:animate-none' : isLong ? 'bg-[var(--agq-bull)]' : 'bg-[var(--agq-bear)]'
                        }`}
                      />
                      <span className="font-mono text-[10.5px] font-bold text-[var(--agq-ink)]">
                        XAU
                      </span>
                      <span className="rounded bg-[var(--agq-bg)] px-1 font-mono text-[8.5px] font-bold text-[var(--agq-muted)]">
                        {opp.interval.toUpperCase()}
                      </span>
                      <span
                        className={`rounded px-1 py-px font-mono text-[8.5px] font-extrabold tracking-wide text-white ${
                          isLong ? 'bg-[var(--agq-bull)]' : 'bg-[var(--agq-bear)]'
                        }`}
                      >
                        {isLong ? 'BUY ▲' : 'SELL ▼'}
                      </span>
                    </div>
                    <span className="truncate text-[9px] text-[var(--agq-muted)]">
                      {lang === 'ar' ? (opp.reversalLabelAr ?? opp.patternLabelAr) : (opp.reversalLabelEn ?? opp.patternLabelEn)}
                    </span>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 font-mono text-[8px] tabular-nums text-[var(--agq-muted)]" dir="ltr">
                      <span className="text-[var(--agq-bear)]">SL {formatPrice(opp.stopLoss, opp.symbol)}</span>
                      {opp.tp1 !== undefined && (
                        <span>TP1 {formatPrice(opp.tp1, opp.symbol)}</span>
                      )}
                      <span>TP2 {formatPrice(opp.tp2, opp.symbol)}</span>
                      {opp.tp3 !== undefined && (
                        <span className="text-[var(--agq-bull)]">TP3 {formatPrice(opp.tp3, opp.symbol)}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col items-end shrink-0 font-mono tabular-nums leading-tight" dir="ltr">
                    <span className="text-[10px] font-bold text-[var(--agq-gold)]">
                      {formatPrice(opp.entry, opp.symbol)}
                    </span>
                    <span className="text-[9px] font-bold text-[var(--agq-ink)]">
                      {opp.score !== undefined ? `${opp.score}/100` : `${opp.posterior.toFixed(0)}%`}
                    </span>
                    <span className="text-[8px] text-[var(--agq-muted)]">
                      {opp.rr3 !== undefined ? `R:${opp.rr3.toFixed(1)}` : `R:${opp.rr2.toFixed(1)}`}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
      )}
    </div>
  );
});
