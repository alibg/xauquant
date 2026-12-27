import { ArrowUpRight, RefreshCw, Volume2, VolumeX } from 'lucide-react';
import type { Translations } from '../i18n/translations';
import { formatPrice, formatTimestamp } from '../quant/format';
import type { Language, MarketSymbol, RadarOpportunity, Timeframe } from '../quant/types';

interface RadarViewProps {
  opportunities: RadarOpportunity[];
  scanning: boolean;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onScan: () => void;
  onOpenChart: (symbol: MarketSymbol, interval: Timeframe, signalTime: number) => void;
  t: Translations;
  lang: Language;
}

export function RadarView({
  opportunities,
  scanning,
  soundEnabled,
  onToggleSound,
  onScan,
  onOpenChart,
  t,
  lang,
}: RadarViewProps) {
  const statusLabel = (s: RadarOpportunity['status']) => {
    if (s === 'ACTIVE_LOCK') return t.statusActiveLock;
    if (s === 'APPROACHING_ZONE') return t.statusApproaching;
    return t.statusWatch;
  };

  const statusColor = (s: RadarOpportunity['status']) => {
    if (s === 'ACTIVE_LOCK') return 'text-[var(--agq-gold)]';
    if (s === 'APPROACHING_ZONE') return 'text-[var(--agq-info)]';
    return 'text-[var(--agq-muted)]';
  };

  // Place blips on polar grid: angle evenly spaced, radius inversely proportional to readiness
  const blips = opportunities.map((opp, idx) => {
    const angle = ((idx * 62 + 28) * Math.PI) / 180;
    const baseRadius =
      opp.status === 'ACTIVE_LOCK'
        ? 44 + Math.min(26, opp.distanceAtr * 6)
        : opp.status === 'APPROACHING_ZONE'
          ? 84 + Math.min(26, opp.distanceAtr * 7)
          : 122 + Math.min(22, opp.distanceAtr * 4);
    const cx = 180 + Math.cos(angle) * Math.min(148, baseRadius);
    const cy = 180 + Math.sin(angle) * Math.min(148, baseRadius);
    return { opp, cx, cy };
  });

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 p-4 md:p-6">
      {/* Header row */}
      <div className="flex flex-col gap-3 border-b border-[var(--agq-border)] pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-[var(--agq-ink)]">{t.radarTitle}</h1>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--agq-muted)]">{t.radarSubtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleSound}
            className={`flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              soundEnabled
                ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                : 'border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
            }`}
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span>{t.soundAlerts}</span>
          </button>
          <button
            type="button"
            onClick={onScan}
            disabled={scanning}
            className="flex items-center gap-1.5 rounded-md bg-[var(--agq-gold)] px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
            <span>{scanning ? t.scanning : t.scanNow}</span>
          </button>
        </div>
      </div>

      {/* Main split: Polar Radar visual + Opportunities Table */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[380px_1fr] items-start">
        {/* Polar Radar Display */}
        <div className="flex flex-col items-center rounded-2xl border border-[var(--agq-border)] bg-[var(--agq-card)] p-4">
          <svg
            viewBox="0 0 360 360"
            className="h-[240px] w-[240px] sm:h-[310px] sm:w-[310px] max-w-full"
            role="img"
            aria-label={t.radarTitle}
          >
            <defs>
              <radialGradient id="radarBg" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="var(--agq-gold)" stopOpacity="0.16" />
                <stop offset="65%" stopColor="var(--agq-surface)" stopOpacity="0.45" />
                <stop offset="100%" stopColor="var(--agq-bg)" stopOpacity="0.95" />
              </radialGradient>
            </defs>

            <circle cx="180" cy="180" r="154" fill="url(#radarBg)" stroke="var(--agq-border-strong)" strokeWidth="1" />
            <circle cx="180" cy="180" r="110" fill="none" stroke="var(--agq-border-strong)" strokeDasharray="3 4" />
            <circle cx="180" cy="180" r="68" fill="none" stroke="var(--agq-gold)" strokeOpacity="0.42" strokeDasharray="3 3" />
            <line x1="26" y1="180" x2="334" y2="180" stroke="var(--agq-border)" />
            <line x1="180" y1="26" x2="180" y2="334" stroke="var(--agq-border)" />

            <text x="180" y="16" textAnchor="middle" fill="var(--agq-muted)" fontSize="9.5" fontFamily="IBM Plex Mono">
              {t.topShort}
            </text>
            <text x="180" y="352" textAnchor="middle" fill="var(--agq-muted)" fontSize="9.5" fontFamily="IBM Plex Mono">
              {t.bottomLong}
            </text>

            {/* Target Crosshair Center */}
            <circle cx="180" cy="180" r="3.5" fill="var(--agq-gold)" />

            {/* Rotating Radar Sweep Beam */}
            <g className="animate-spin origin-center" style={{ transformOrigin: '180px 180px', animationDuration: '4s' }}>
              <line x1="180" y1="180" x2="334" y2="180" stroke="var(--agq-gold)" strokeWidth="2" strokeOpacity="0.85" />
              <polygon points="180,180 334,180 334,130" fill="var(--agq-gold)" opacity="0.18" />
            </g>

            {/* Blips */}
            {blips.map(({ opp, cx, cy }) => {
              const isLong = opp.direction === 'BOTTOM_LONG';
              const color = isLong ? 'var(--agq-bull)' : 'var(--agq-bear)';
              const isLock = opp.status === 'ACTIVE_LOCK';
              return (
                <g
                  key={opp.id}
                  onClick={() => onOpenChart(opp.symbol, opp.interval, opp.signalTime)}
                  className="cursor-pointer"
                >
                  {isLock && (
                    <circle cx={cx} cy={cy} r="13" fill="none" stroke="var(--agq-gold)" strokeWidth="1.2" opacity="0.7" />
                  )}
                  <circle cx={cx} cy={cy} r="6.5" fill={color} stroke="var(--agq-card)" strokeWidth="1.5" />
                  <text
                    x={cx}
                    y={cy - 11}
                    textAnchor="middle"
                    fill="var(--agq-ink)"
                    fontSize="9.5"
                    fontFamily="IBM Plex Mono"
                    fontWeight="600"
                  >
                    {opp.symbol === 'XAUUSD' ? 'XAU' : 'BTC'} {opp.interval}
                  </text>
                </g>
              );
            })}
          </svg>

          <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-[var(--agq-muted)]">
            <span><strong className="text-[var(--agq-gold)]">●</strong> {t.statusActiveLock}</span>
            <span><strong className="text-[var(--agq-bull)]">●</strong> {t.bottomLong}</span>
            <span><strong className="text-[var(--agq-bear)]">●</strong> {t.topShort}</span>
          </div>
        </div>

        {/* Scanner Opportunities: Mobile Cards (< md) + Desktop Table (md+) */}
        <div className="rounded-2xl md:rounded-none border border-[var(--agq-border)] bg-[var(--agq-card)] overflow-hidden">
          {opportunities.length === 0 ? (
            <div className="px-4 py-14 text-center text-xs text-[var(--agq-muted)]">
              {scanning ? t.scanning : t.radarEmpty}
            </div>
          ) : (
            <>
              {/* Mobile card stack (no horizontal scrolling needed) */}
              <div className="flex flex-col divide-y divide-[var(--agq-border)] md:hidden">
                {opportunities.map((opp) => {
                  const isLong = opp.direction === 'BOTTOM_LONG';
                  return (
                    <button
                      key={opp.id}
                      type="button"
                      onClick={() => onOpenChart(opp.symbol, opp.interval, opp.signalTime)}
                      className="flex flex-col gap-2 p-3.5 text-start active:bg-[var(--agq-card-soft)] cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-sm font-bold text-[var(--agq-ink)]">
                            {opp.symbol}
                          </span>
                          <span className="rounded-md bg-[var(--agq-surface)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--agq-muted)]">
                            {opp.interval.toUpperCase()}
                          </span>
                          <span className={`text-[11px] font-bold ${isLong ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                            {isLong ? t.bottomLong : t.topShort}
                          </span>
                        </div>
                        <span className={`text-[10.5px] font-semibold whitespace-nowrap ${statusColor(opp.status)}`}>
                          {statusLabel(opp.status)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate text-[var(--agq-muted)]">
                          {lang === 'ar' ? opp.patternLabelAr : opp.patternLabelEn}
                        </span>
                        <span className="font-mono font-bold tabular-nums text-[var(--agq-gold)]">
                          {formatPrice(opp.entry, opp.symbol)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[var(--agq-subtle)]">
                        <span>{opp.distanceAtr.toFixed(2)}× ATR</span>
                        <span className="font-semibold text-[var(--agq-ink)]">{opp.posterior.toFixed(1)}%</span>
                        <span className="inline-flex items-center gap-0.5 font-sans font-semibold text-[var(--agq-gold)]">
                          {t.openChart}
                          <ArrowUpRight className="h-3 w-3" />
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[700px] border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--agq-border)] text-[11px] font-medium text-[var(--agq-subtle)]">
                    <th className="px-4 py-3 text-start">Asset</th>
                    <th className="px-3 py-3 text-start">{t.statusLabel}</th>
                    <th className="px-3 py-3 text-start">{t.colDirection}</th>
                    <th className="px-3 py-3 text-start">{t.colPattern}</th>
                    <th className="px-3 py-3 text-end">{t.colEntry}</th>
                    <th className="px-3 py-3 text-end">{t.distanceAtr}</th>
                    <th className="px-3 py-3 text-center">IFCA</th>
                    <th className="px-3 py-3 text-end">{t.colPosterior}</th>
                    <th className="px-4 py-3 text-end" />
                  </tr>
                </thead>
                <tbody>
                  {opportunities.map((opp) => {
                    const isLong = opp.direction === 'BOTTOM_LONG';
                    const ifcaBadge = opp.ifcaVerdict
                      ? opp.ifcaVerdict === 'COLLAPSE_CONVICTION'
                        ? {
                            label: `${(opp.ifcaSizeMultiplier ?? 1.05).toFixed(2)}×`,
                            cls: 'bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]',
                          }
                        : opp.ifcaVerdict === 'CONDITIONAL_STRIKE'
                          ? {
                              label: `${(opp.ifcaSizeMultiplier ?? 0.78).toFixed(2)}×`,
                              cls: 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]',
                            }
                          : opp.ifcaVerdict === 'SCAR_VETO'
                            ? {
                                label: lang === 'ar' ? 'ندبة' : 'Scar',
                                cls: 'bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]',
                              }
                            : {
                                label: lang === 'ar' ? 'صمت' : 'Hold',
                                cls: 'bg-[var(--agq-surface)] text-[var(--agq-muted)]',
                              }
                      : null;
                    return (
                      <tr
                        key={opp.id}
                        className="border-b border-[var(--agq-border)] transition-colors hover:bg-[var(--agq-card-soft)]"
                      >
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="font-mono font-semibold text-[var(--agq-ink)]">
                            {opp.symbol} · {opp.interval.toUpperCase()}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-[var(--agq-subtle)]">
                            {formatTimestamp(opp.signalTime, opp.interval, lang)}
                          </div>
                        </td>
                        <td className={`px-3 py-3 font-medium whitespace-nowrap ${statusColor(opp.status)}`}>
                          {statusLabel(opp.status)}
                        </td>
                        <td className={`px-3 py-3 font-medium whitespace-nowrap ${isLong ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                          {isLong ? t.bottomLong : t.topShort}
                        </td>
                        <td className="px-3 py-3 text-[var(--agq-ink)] whitespace-nowrap">
                          {lang === 'ar' ? opp.patternLabelAr : opp.patternLabelEn}
                        </td>
                        <td className="px-3 py-3 text-end font-mono tabular-nums text-[var(--agq-gold)]">
                          {formatPrice(opp.entry, opp.symbol)}
                        </td>
                        <td className="px-3 py-3 text-end font-mono tabular-nums text-[var(--agq-muted)]">
                          {opp.distanceAtr.toFixed(2)}×
                        </td>
                        <td className="px-3 py-3 text-center font-mono whitespace-nowrap">
                          {ifcaBadge ? (
                            <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${ifcaBadge.cls}`}>
                              {ifcaBadge.label}
                            </span>
                          ) : (
                            <span className="text-[var(--agq-subtle)]">—</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-end font-mono font-semibold tabular-nums text-[var(--agq-ink)]">
                          {opp.posterior.toFixed(1)}%
                        </td>
                        <td className="px-4 py-3 text-end whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onOpenChart(opp.symbol, opp.interval, opp.signalTime)}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--agq-border-strong)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--agq-ink)] transition-colors hover:border-[var(--agq-gold)] hover:text-[var(--agq-gold)] cursor-pointer"
                          >
                            <span>{t.openChart}</span>
                            <ArrowUpRight className="h-3 w-3" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
