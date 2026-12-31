import { Crosshair, Lock, Minus, ShieldAlert, Unlock, X } from 'lucide-react';
import { memo, useEffect, useState } from 'react';
import { formatPrice } from '../quant/format';
import type { ResolvedTradeOutcome } from '../quant/tradeMap';
import type {
  FutureTrapReport,
  FutureTrapZone,
  Language,
  MarketSymbol,
  QuantSignal,
  SniperScanState,
  Timeframe,
} from '../quant/types';

interface TrapCageOverlayProps {
  activeSymbol?: MarketSymbol;
  activeInterval: Timeframe;
  futureTraps: FutureTrapReport | null;
  sniper?: SniperScanState | null;
  capturedSignal: QuantSignal | null;
  capturedOutcome?: ResolvedTradeOutcome | null;
  livePrice?: number | null;
  lang: Language;
  onFocusSignal: (signal: QuantSignal) => void;
  onFocusSniper?: (time: number) => void;
  onOpenDesk: () => void;
}

export const TrapCageOverlay = memo(function TrapCageOverlay({
  activeSymbol = 'XAUUSD',
  activeInterval,
  futureTraps,
  sniper = null,
  capturedSignal,
  capturedOutcome = null,
  livePrice = null,
  lang,
  onFocusSignal,
  onFocusSniper,
  onOpenDesk,
}: TrapCageOverlayProps) {
  const isAr = lang === 'ar';
  const [expanded, setExpanded] = useState<boolean>(true);
  const [boxOpen, setBoxOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true,
  );
  const [dispatchPulse, setDispatchPulse] = useState<boolean>(false);

  const lockedSniper = sniper?.activeTarget?.status === 'LOCKED' ? sniper.activeTarget : null;
  const isCaptured = Boolean(capturedSignal || lockedSniper);
  const captureKey = capturedSignal
    ? `${activeSymbol}:${activeInterval}:${capturedSignal.id}`
    : lockedSniper
      ? `${activeSymbol}:${activeInterval}:snp:${lockedSniper.barIndex}:${lockedSniper.direction}`
      : '';

  // Trigger a crisp 2.2s lock-in pulse whenever a newly sniped trade is dispatched into the Cage
  useEffect(() => {
    if (!captureKey) {
      setDispatchPulse(false);
      return;
    }
    setDispatchPulse(true);
    const timer = window.setTimeout(() => setDispatchPulse(false), 2200);
    return () => window.clearTimeout(timer);
  }, [captureKey]);

  useEffect(() => {
    if (!boxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBoxOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [boxOpen]);

  const zones = futureTraps?.zones ?? [];
  const armedCount = zones.filter((z) => z.status === 'ARMED').length;
  const primaryTrap: FutureTrapZone | null = futureTraps?.primaryTrap ?? null;

  const isLongCapture = capturedSignal
    ? capturedSignal.direction === 'BOTTOM_LONG'
    : lockedSniper
      ? lockedSniper.direction === 'BOTTOM_LONG'
      : false;
  const captureColor = isCaptured
    ? isLongCapture
      ? 'var(--agq-bull)'
      : 'var(--agq-bear)'
    : armedCount > 0
      ? 'var(--agq-gold)'
      : 'var(--agq-muted)';

  // Compute live floating R when a signal is captured inside the cage
  const liveNetR = (() => {
    if (!capturedSignal) return null;
    if (capturedOutcome) return capturedOutcome.netR;
    if (livePrice !== null && Number.isFinite(livePrice) && capturedSignal.riskAmount > 0) {
      const diff =
        capturedSignal.direction === 'BOTTOM_LONG'
          ? livePrice - capturedSignal.entry
          : capturedSignal.entry - livePrice;
      return diff / capturedSignal.riskAmount;
    }
    return null;
  })();

  if (!expanded) {
    return (
      <button
        type="button"
        dir="ltr"
        onClick={() => setExpanded(true)}
        aria-label={isAr ? 'فتح قفص الفخاخ المستقبلية' : 'Open Future Traps Cage'}
        title={isAr ? 'فتح قفص الفخاخ المستقبلية' : 'Open Future Traps Cage'}
        className={`agq-popover-shadow pointer-events-auto absolute bottom-[max(1.75rem,calc(env(safe-area-inset-bottom)+1.25rem))] right-[76px] sm:bottom-8 sm:right-[80px] z-30 flex h-11 w-11 items-center justify-center rounded-xl border bg-[var(--agq-card)]/92 backdrop-blur-md cursor-pointer active:scale-95 transition-all ${
          isCaptured
            ? 'border-[var(--agq-gold)]'
            : 'border-[var(--agq-border-strong)] hover:border-[var(--agq-gold)]'
        }`}
      >
        {isCaptured ? (
          <Lock className="h-4.5 w-4.5 text-[var(--agq-gold)]" />
        ) : (
          <Unlock className="h-4.5 w-4.5 text-[var(--agq-muted)]" />
        )}
        {(isCaptured || armedCount > 0) && (
          <span
            className={`absolute -top-1 -right-1 flex h-4.5 min-w-[18px] items-center justify-center rounded-full px-1 font-mono text-[9.5px] font-bold leading-none text-white shadow ${
              isCaptured ? 'bg-[var(--agq-gold)]' : 'bg-[var(--agq-bear)]'
            }`}
          >
            {isCaptured ? 1 : armedCount}
          </span>
        )}
      </button>
    );
  }

  return (
    <div
      dir="ltr"
      className="pointer-events-none absolute bottom-[max(1.75rem,calc(env(safe-area-inset-bottom)+1.25rem))] right-[76px] sm:bottom-8 sm:right-[80px] z-30 flex flex-row-reverse items-end gap-2 max-w-[calc(100%-86px)]"
    >
      {/* Tactical Trap Cage Emblem (bottom-right opposite Radar) */}
      <div className="pointer-events-auto relative h-[84px] w-[84px] sm:h-[104px] sm:w-[104px] shrink-0">
        <div
          onClick={() => {
            if (!boxOpen) {
              setBoxOpen(true);
            } else if (capturedSignal) {
              onFocusSignal(capturedSignal);
            } else if (lockedSniper) {
              onFocusSniper?.(lockedSniper.time);
            }
          }}
          title={
            !boxOpen
              ? (isAr ? 'فتح لوحة القفص والفخاخ المستقبلية' : 'Open Cage & Future Traps')
              : capturedSignal
                ? (isAr ? 'التركيز على الصفقة المقنوصة' : 'Focus captured snipe')
                : undefined
          }
          className={`agq-popover-shadow relative h-full w-full overflow-hidden rounded-2xl border bg-[var(--agq-card)]/90 backdrop-blur-md cursor-pointer transition-all ${
            dispatchPulse
              ? 'border-[var(--agq-gold)] ring-2 ring-[var(--agq-gold)]/55'
              : isCaptured
                ? 'border-[var(--agq-gold-border)] hover:border-[var(--agq-gold)]'
                : 'border-[var(--agq-border-strong)] hover:border-[var(--agq-gold-border)]'
          }`}
        >
          {/* SVG Mechanical & Laser Trap Cage */}
          <svg
            viewBox="0 0 100 100"
            className="relative h-full w-full"
            role="img"
            aria-label={isAr ? 'قفص القنص والفخاخ المستقبلية' : 'Snipe & Future Trap Cage'}
          >
            {/* Corner Structural Clamps */}
            <path
              d="M12 24 L12 12 L24 12 M76 12 L88 12 L88 24 M12 76 L12 88 L24 88 M76 88 L88 88 L88 76"
              fill="none"
              stroke={isCaptured ? 'var(--agq-gold)' : 'var(--agq-border-strong)'}
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            {/* Top & Bottom Horizontal Containment Rails */}
            <line x1="16" y1="20" x2="84" y2="20" stroke="var(--agq-border-strong)" strokeWidth="1.3" />
            <line x1="16" y1="80" x2="84" y2="80" stroke="var(--agq-border-strong)" strokeWidth="1.3" />

            {/* Vertical Steel Cage Bars (slide inward smoothly when locked onto a sniped trade) */}
            {(isCaptured ? [24, 34, 44, 56, 66, 76] : [18, 26, 74, 82]).map((bx) => (
              <line
                key={bx}
                x1={bx}
                y1="20"
                x2={bx}
                y2="80"
                stroke={isCaptured ? captureColor : 'var(--agq-border-strong)'}
                strokeOpacity={isCaptured ? 0.58 : 0.72}
                strokeWidth={isCaptured ? 1.35 : 1.15}
                className="transition-all duration-500"
              />
            ))}

            {/* Inner Target Reticle / Captured Signal Core */}
            <circle
              cx="50"
              cy="50"
              r={isCaptured ? 16 : 14}
              fill={isCaptured ? captureColor : 'none'}
              fillOpacity={isCaptured ? 0.14 : 0}
              stroke={isCaptured ? captureColor : 'var(--agq-gold)'}
              strokeOpacity={isCaptured ? 0.92 : 0.45}
              strokeWidth={isCaptured ? 1.5 : 1}
              strokeDasharray={isCaptured ? undefined : '2.5 2.5'}
            />

            {/* Dispatch Impact Ring */}
            {dispatchPulse && (
              <circle
                cx="50"
                cy="50"
                r="26"
                fill="none"
                stroke="var(--agq-gold)"
                strokeWidth="1.4"
                strokeOpacity="0.85"
                className="animate-ping motion-reduce:animate-none"
              />
            )}

            {/* Center Label inside Cage */}
            <text
              x="50"
              y="47"
              textAnchor="middle"
              fill={isCaptured ? captureColor : 'var(--agq-gold)'}
              fontSize={isCaptured ? '11.5' : '9.5'}
              fontFamily="IBM Plex Mono, monospace"
              fontWeight="800"
            >
              {capturedSignal
                ? capturedSignal.direction === 'BOTTOM_LONG'
                  ? 'BUY ▲'
                  : 'SELL ▼'
                : lockedSniper
                  ? lockedSniper.direction === 'BOTTOM_LONG'
                    ? 'BUY ▲'
                    : 'SELL ▼'
                  : armedCount > 0
                    ? `T:${armedCount}`
                    : 'CAGE'}
            </text>
            <text
              x="50"
              y="60"
              textAnchor="middle"
              fill="var(--agq-ink)"
              fontSize="8.5"
              fontFamily="IBM Plex Mono, monospace"
              fontWeight="700"
              opacity="0.9"
            >
              {capturedSignal
                ? `${Math.round(capturedSignal.posterior)}%`
                : lockedSniper
                  ? `${lockedSniper.score}`
                  : primaryTrap
                    ? `${primaryTrap.readinessScore}%`
                    : `${zones.length}`}
            </text>
          </svg>
        </div>

        {/* Minimize (-) button tucked neatly on upper-left rim */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded(false);
          }}
          aria-label={isAr ? 'تصغير القفص' : 'Minimize Cage'}
          title={isAr ? 'تصغير القفص' : 'Minimize Cage'}
          className="absolute -top-1 -left-1 flex h-7 w-7 items-center justify-center rounded-full border border-[var(--agq-border-strong)] bg-[var(--agq-card)]/95 text-[var(--agq-ink)] shadow-md backdrop-blur-md hover:border-[var(--agq-gold)] hover:text-[var(--agq-gold)] cursor-pointer active:scale-95 transition-colors"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>

        {/* Count badge on lower-left rim to reopen Future Traps panel on mobile */}
        {!boxOpen && (zones.length > 0 || isCaptured) && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setBoxOpen(true);
            }}
            aria-label={isAr ? 'عرض الفخاخ المستقبلية والصفقة المقنوصة' : 'Open Future Traps Panel'}
            title={isAr ? 'عرض الفخاخ المستقبلية والصفقة المقنوصة' : 'Open Future Traps Panel'}
            className={`absolute -bottom-0.5 -left-0.5 flex h-6 min-w-[24px] items-center justify-center rounded-full border border-[var(--agq-card)] px-1.5 font-mono text-[10px] font-bold leading-none text-white shadow-md cursor-pointer active:scale-95 ${
              isCaptured
                ? 'bg-[var(--agq-gold)]'
                : armedCount > 0
                  ? 'bg-[var(--agq-bear)] animate-pulse motion-reduce:animate-none'
                  : 'bg-[var(--agq-bull)]'
            }`}
          >
            {isCaptured ? '🔒' : zones.length}
          </button>
        )}
      </div>

      {/* Expandable Trap Cage & Future Traps Intelligence Panel (opens inward to the left) */}
      {boxOpen && (
        <div
          dir={isAr ? 'rtl' : 'ltr'}
          className="agq-panel-in agq-popover-shadow pointer-events-auto flex w-[min(246px,calc(100vw-180px))] sm:w-[276px] max-h-[205px] sm:max-h-[238px] flex-col rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)]/94 backdrop-blur-md overflow-hidden"
        >
          {/* Minimal Panel Header */}
          <div className="flex items-center justify-between gap-1.5 border-b border-[var(--agq-border)] px-2.5 py-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  isCaptured
                    ? 'bg-[var(--agq-gold)]'
                    : armedCount > 0
                      ? 'bg-[var(--agq-bear)] animate-pulse motion-reduce:animate-none'
                      : 'bg-[var(--agq-bull)]'
                }`}
              />
              <span className="truncate font-mono text-[10px] font-bold tracking-wide text-[var(--agq-ink)]">
                {(() => {
                  const isSmall =
                    activeInterval === '1m' ||
                    activeInterval === '5m' ||
                    activeInterval === '15m' ||
                    activeInterval === '30m';
                  return isAr
                    ? `القفص · ${isSmall ? 'قمم/قيعان كبرى' : 'قنص موضعي'} (${zones.length})`
                    : `CAGE · ${isSmall ? 'MACRO' : 'MICRO'} (${zones.length})`;
                })()}
              </span>
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={onOpenDesk}
                aria-label={isAr ? 'فتح لوحة التحليل' : 'Open Intelligence Desk'}
                title={isAr ? 'فتح لوحة التحليل' : 'Open Intelligence Desk'}
                className="flex h-6 items-center px-1.5 rounded-md font-mono text-[8.5px] font-bold text-[var(--agq-gold)] hover:bg-[var(--agq-gold-soft)] cursor-pointer transition-colors"
              >
                {isAr ? 'اللوحة' : 'DESK'}
              </button>
              <button
                type="button"
                onClick={() => setBoxOpen(false)}
                aria-label={isAr ? 'إغلاق لوحة القفص' : 'Close Cage Panel'}
                title={isAr ? 'إغلاق لوحة القفص' : 'Close Cage Panel'}
                className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--agq-muted)] hover:bg-[var(--agq-card-soft)] hover:text-[var(--agq-ink)] cursor-pointer active:scale-95"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="agq-no-scrollbar flex flex-col divide-y divide-[var(--agq-border)] overflow-y-auto overscroll-contain">
            {/* Captured Sniped Trade Slot */}
            {capturedSignal ? (
              <button
                type="button"
                onClick={() => onFocusSignal(capturedSignal)}
                className={`flex flex-col gap-1 px-2.5 py-2 text-start transition-colors cursor-pointer ${
                  dispatchPulse
                    ? 'bg-[var(--agq-gold-soft)]/75'
                    : 'bg-[var(--agq-gold-soft)]/28 hover:bg-[var(--agq-gold-soft)]/45'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Lock className="h-3 w-3 shrink-0 text-[var(--agq-gold)]" />
                    <span className="truncate font-mono text-[9.5px] font-bold text-[var(--agq-gold)]">
                      {isAr ? 'صفقة مقنوصة في القفص' : 'CAGED SNIPED TRADE'}
                    </span>
                  </div>
                  <span
                    className={`shrink-0 font-mono text-[9.5px] font-extrabold ${
                      capturedSignal.direction === 'BOTTOM_LONG'
                        ? 'text-[var(--agq-bull)]'
                        : 'text-[var(--agq-bear)]'
                    }`}
                    dir="ltr"
                  >
                    {capturedSignal.direction === 'BOTTOM_LONG' ? 'BUY ▲' : 'SELL ▼'} · {Math.round(capturedSignal.posterior)}%
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[9px]">
                  <span className="truncate text-[var(--agq-ink)] font-medium">
                    {isAr ? capturedSignal.patternLabelAr : capturedSignal.patternLabelEn}
                  </span>
                  {liveNetR !== null && (
                    <span
                      dir="ltr"
                      className={`shrink-0 font-mono text-[9px] font-bold tabular-nums ${
                        liveNetR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                      }`}
                    >
                      {liveNetR >= 0 ? '+' : ''}
                      {liveNetR.toFixed(2)}R
                    </span>
                  )}
                </div>
                <div
                  className="flex flex-wrap items-center gap-x-2 font-mono text-[8.5px] tabular-nums text-[var(--agq-muted)]"
                  dir="ltr"
                >
                  <span className="text-[var(--agq-gold)] font-semibold">
                    EN {formatPrice(capturedSignal.entry, activeSymbol)}
                  </span>
                  <span>·</span>
                  <span className="text-[var(--agq-bear)]">
                    SL {formatPrice(capturedSignal.stopLoss, activeSymbol)}
                  </span>
                  <span>·</span>
                  <span className="text-[var(--agq-bull)]">
                    TP2 {formatPrice(capturedSignal.tp2, activeSymbol)}
                  </span>
                </div>
              </button>
            ) : lockedSniper ? (
              <button
                type="button"
                onClick={() => onFocusSniper?.(lockedSniper.time)}
                className="flex items-center justify-between gap-2 bg-[var(--agq-gold-soft)]/30 px-2.5 py-2 text-start hover:bg-[var(--agq-gold-soft)]/50 cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5 font-mono text-[9.5px] font-bold">
                    <span className="flex items-center gap-1 truncate text-[var(--agq-gold)]">
                      <Crosshair className="h-3 w-3 shrink-0" />
                      <span className="truncate">
                        {isAr ? 'صفقة مقنوصة بالقفص' : 'CAGED SNIPER LOCK'}
                      </span>
                    </span>
                    <span
                      dir="ltr"
                      className={`shrink-0 font-extrabold ${
                        lockedSniper.direction === 'BOTTOM_LONG'
                          ? 'text-[var(--agq-bull)]'
                          : 'text-[var(--agq-bear)]'
                      }`}
                    >
                      {lockedSniper.direction === 'BOTTOM_LONG' ? 'BUY ▲' : 'SELL ▼'}
                    </span>
                  </div>
                  <div className="truncate text-[9px] text-[var(--agq-ink)]">
                    {isAr ? lockedSniper.labelAr : lockedSniper.labelEn}
                  </div>
                </div>
                <div className="shrink-0 text-end font-mono text-[9px] tabular-nums" dir="ltr">
                  <div className="font-bold text-[var(--agq-ink)]">
                    {formatPrice(lockedSniper.price, activeSymbol)}
                  </div>
                  <div className="text-[var(--agq-muted)]">{lockedSniper.score}/100</div>
                </div>
              </button>
            ) : (
              <div className="flex items-center justify-between px-2.5 py-1.5 text-[9px] text-[var(--agq-muted)]">
                <span>
                  {isAr ? 'القفص في وضع الرصد بانتظار قنص صفقة' : 'Cage armed · awaiting next sniped trade'}
                </span>
                <Unlock className="h-3 w-3 shrink-0 opacity-70" />
              </div>
            )}

            {/* Causal Future Trap Radar Zones */}
            {zones.length === 0 ? (
              <div className="px-2.5 py-3 text-center text-[9.5px] text-[var(--agq-muted)]">
                {isAr
                  ? 'لا توجد تجمعات سيولة حرجة لفخاخ مستقبلية قريبة حالياً'
                  : 'No high-readiness future trap clusters nearby'}
              </div>
            ) : (
              zones.slice(0, 3).map((trap) => {
                const isBullTrap = trap.expectedDirection === 'TOP_SHORT';
                const statusTxt =
                  trap.status === 'ARMED'
                    ? (isAr ? 'مُسلّح' : 'ARMED')
                    : trap.status === 'PRIMED'
                      ? (isAr ? 'مهيأ' : 'PRIMED')
                      : (isAr ? 'مراقبة' : 'WATCH');
                const reasonsLine = (isAr ? trap.reasonsAr : trap.reasonsEn).slice(0, 2).join(' · ');

                return (
                  <button
                    key={trap.id}
                    type="button"
                    onClick={onOpenDesk}
                    className="flex flex-col gap-0.5 px-2.5 py-2 text-start hover:bg-[var(--agq-surface)]/70 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <ShieldAlert
                          className={`h-3 w-3 shrink-0 ${
                            isBullTrap ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-bull)]'
                          }`}
                        />
                        <span className="truncate text-[9.5px] font-semibold text-[var(--agq-ink)]">
                          {isAr ? trap.labelAr : trap.labelEn}
                        </span>
                      </div>
                      <span
                        dir="ltr"
                        className={`shrink-0 font-mono text-[9px] font-bold tabular-nums ${
                          trap.status === 'ARMED'
                            ? 'text-[var(--agq-gold)]'
                            : isBullTrap
                              ? 'text-[var(--agq-bear)]'
                              : 'text-[var(--agq-bull)]'
                        }`}
                      >
                        {trap.readinessScore}%
                      </span>
                    </div>

                    <div
                      className="flex items-center justify-between gap-2 font-mono text-[8.5px] tabular-nums text-[var(--agq-muted)]"
                      dir="ltr"
                    >
                      <span>
                        {isBullTrap ? 'SHORT↓ @ ' : 'LONG↑ @ '}
                        <strong className="text-[var(--agq-ink)]">
                          {formatPrice(trap.triggerLevel, activeSymbol)}
                        </strong>
                      </span>
                      <span>
                        {trap.distanceAtr.toFixed(2)} ATR · {statusTxt}
                      </span>
                    </div>

                    {reasonsLine && (
                      <div className="truncate text-[8.5px] text-[var(--agq-muted)]">
                        {reasonsLine}
                      </div>
                    )}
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
