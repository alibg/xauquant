import { Crosshair } from 'lucide-react';
import type { DataQualityReport } from '../../quant/dataQuality';
import { formatPrice, formatTimestamp } from '../../quant/format';
import type { MarketPathProjection } from '../../quant/marketPath';
import type {
  AnalysisSnapshot,
  Candle,
  EngineMode,
  Language,
  MarketSymbol,
} from '../../quant/types';
import type { ChartOverlays } from './chartTypes';

interface ChartHudBarProps {
  snapshot: AnalysisSnapshot;
  readoutCandle: Candle;
  symbol: MarketSymbol;
  lang: Language;
  isUp: boolean;
  barPct: number;
  isLiveFeed: boolean;
  engineMode: EngineMode;
  onToggleEngineMode?: () => void;
  ifcaCounts: { approved: number; total: number } | null;
  dataQuality: DataQualityReport | null;
  marketPath: MarketPathProjection | null;
  showMarketPath: boolean;
  onToggleMarketPath: () => void;
  overlays: ChartOverlays;
  onToggleOverlay?: (key: keyof ChartOverlays) => void;
}

export function ChartHudBar({
  snapshot,
  readoutCandle,
  symbol,
  lang,
  isUp,
  barPct,
  isLiveFeed,
  engineMode,
  onToggleEngineMode,
  ifcaCounts,
  dataQuality,
  marketPath,
  showMarketPath,
  onToggleMarketPath,
  overlays,
  onToggleOverlay,
}: ChartHudBarProps) {
  const sniperWindow =
    snapshot.sniper?.windowBars ??
    (snapshot.interval === '1m' ||
    snapshot.interval === '5m' ||
    snapshot.interval === '15m' ||
    snapshot.interval === '30m'
      ? 60
      : 30);

  return (
    <div className="z-20 flex shrink-0 flex-wrap sm:flex-nowrap items-center justify-between gap-x-2 gap-y-1 border-b border-[var(--agq-border)] bg-[var(--agq-chart)] px-2.5 py-1.5 sm:px-3.5">
      {/* Left Zone: Quiet Unboxed OHLC + Data Feed Metadata */}
      <div className="flex min-w-0 max-w-full overflow-hidden items-center gap-x-2 sm:gap-x-3 font-mono text-[10.5px] sm:text-[11px] tabular-nums text-[var(--agq-muted)]">
        <span className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-[var(--agq-ink)]">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              isLiveFeed ? 'bg-[var(--agq-bull)]' : 'bg-[var(--agq-gold)]'
            }`}
          />
          <span className="tracking-wide">{snapshot.symbol}</span>
          <span className="text-[var(--agq-subtle)]">·</span>
          <span className="text-[var(--agq-gold)]">{snapshot.interval.toUpperCase()}</span>
        </span>

        <span className="hidden xl:inline shrink-0 text-[var(--agq-subtle)]">
          {formatTimestamp(readoutCandle.time, snapshot.interval, lang)}
        </span>

        <div className="hidden sm:flex shrink-0 items-center gap-x-2.5">
          <span>
            O <strong className="font-medium text-[var(--agq-ink)]">{formatPrice(readoutCandle.open, symbol)}</strong>
          </span>
          <span>
            H <strong className="font-medium text-[var(--agq-bull)]">{formatPrice(readoutCandle.high, symbol)}</strong>
          </span>
          <span>
            L <strong className="font-medium text-[var(--agq-bear)]">{formatPrice(readoutCandle.low, symbol)}</strong>
          </span>
        </div>

        <span className="shrink-0">
          <span className="hidden sm:inline">C </span>
          <strong className={`font-semibold ${isUp ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
            {formatPrice(readoutCandle.close, symbol)}
          </strong>
        </span>

        <span className={`shrink-0 font-semibold ${barPct >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
          {barPct >= 0 ? '+' : ''}
          {barPct.toFixed(2)}%
        </span>

        {dataQuality && (() => {
          const st = dataQuality.status;
          const toneCls =
            st === 'CONNECTED'
              ? 'text-[var(--agq-bull)]'
              : st === 'DELAYED'
                ? 'text-[var(--agq-gold)]'
                : 'text-[var(--agq-bear)]';
          const label =
            st === 'CONNECTED'
              ? 'LIVE'
              : st === 'DELAYED'
                ? 'DELAYED'
                : st === 'HISTORICAL_ONLY'
                  ? 'HIST'
                  : 'NO DATA';
          const lastUpd = dataQuality.fetchedAt ? dataQuality.fetchedAt.slice(11, 16) : '';
          return (
            <span
              title={
                lang === 'ar'
                  ? `مصدر: ${dataQuality.source} · جودة: ${dataQuality.qualityScore}% — تغذية منصات ذهب فوري بديلة مع معايرة الأساس (ليست دفتر أوامر COMEX/LMAX المركزي).`
                  : `Source: ${dataQuality.source} · Quality: ${dataQuality.qualityScore}% — Aggregated spot-proxy gold venues with basis alignment (not centralized COMEX/LMAX Level-2 feed).`
              }
              className="hidden md:inline-flex shrink-0 items-center gap-1.5 text-[10px] text-[var(--agq-subtle)]"
            >
              <span aria-hidden="true">·</span>
              <span className={`font-semibold ${toneCls}`}>{label}</span>
              <span>{dataQuality.qualityScore}%</span>
              {lastUpd && <span className="hidden lg:inline">{lastUpd}Z</span>}
            </span>
          );
        })()}
      </div>

      {/* Right Zone: Unified Compact Chart Control Dock */}
      <div className="flex shrink-0 items-center divide-x divide-[var(--agq-border)] overflow-hidden rounded-lg border border-[var(--agq-border)] bg-[var(--agq-surface)]/45">
        {onToggleEngineMode && (
          <button
            type="button"
            onClick={onToggleEngineMode}
            title={
              lang === 'ar'
                ? 'تبديل العرض على الشارت بين صفقات IFCA المفلترة والمحرك الأساسي'
                : 'Toggle chart signals between IFCA Court filter and Baseline engine'
            }
            className={`inline-flex h-7 items-center gap-1 px-2.5 font-mono text-[10px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              engineMode === 'IFCA'
                ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                : 'text-[var(--agq-muted)] hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)]'
            }`}
          >
            <span>{engineMode === 'IFCA' ? 'IFCA' : lang === 'ar' ? 'الأساسي' : 'BASE'}</span>
            {ifcaCounts && (
              <span className="opacity-75">
                {engineMode === 'IFCA' ? `${ifcaCounts.approved}/${ifcaCounts.total}` : `${ifcaCounts.total}`}
              </span>
            )}
          </button>
        )}
        {marketPath && (
          <button
            type="button"
            onClick={onToggleMarketPath}
            title={lang === 'ar' ? marketPath.assumptionsAr : marketPath.assumptionsEn}
            className={`inline-flex h-7 items-center px-2.5 text-[10px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              showMarketPath
                ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                : 'text-[var(--agq-muted)] hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)]'
            }`}
          >
            {lang === 'ar' ? 'مسار؟' : 'PATH?'}
          </button>
        )}
        {onToggleOverlay && (
          <button
            type="button"
            onClick={() => onToggleOverlay('sniper')}
            title={
              lang === 'ar'
                ? `إظهار/إخفاء أيقونة القنص المثبّتة على آخر شمعة مع شارة BUY/SELL (آخر ${sniperWindow} شمعة)`
                : `Toggle Sniper reticle pinned to the latest candle with BUY/SELL badge (${sniperWindow}-bar window)`
            }
            className={`inline-flex h-7 items-center gap-1 px-2.5 text-[10px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              overlays.sniper
                ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                : 'text-[var(--agq-muted)] hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)]'
            }`}
          >
            <Crosshair className="h-3 w-3 shrink-0" />
            <span>
              {lang === 'ar' ? 'قنص' : 'SNP'} {sniperWindow}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
