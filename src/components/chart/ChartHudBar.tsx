import { Crosshair, Globe, Moon, Sun } from 'lucide-react';
import type { MarketPathProjection } from '../../quant/marketPath';
import type {
  AnalysisSnapshot,
  EngineMode,
  Language,
} from '../../quant/types';
import type { ChartOverlays } from './chartTypes';

interface ChartHudBarProps {
  snapshot: AnalysisSnapshot;
  lang: Language;
  theme: 'light' | 'dark';
  engineMode: EngineMode;
  onToggleEngineMode?: () => void;
  ifcaCounts: { approved: number; total: number } | null;
  marketPath: MarketPathProjection | null;
  showMarketPath: boolean;
  onToggleMarketPath: () => void;
  overlays: ChartOverlays;
  onToggleOverlay?: (key: keyof ChartOverlays) => void;
  onToggleLang?: () => void;
  onToggleTheme?: () => void;
}

export function ChartHudBar({
  snapshot,
  lang,
  theme,
  engineMode,
  onToggleEngineMode,
  ifcaCounts,
  marketPath,
  showMarketPath,
  onToggleMarketPath,
  overlays,
  onToggleOverlay,
  onToggleLang,
  onToggleTheme,
}: ChartHudBarProps) {
  const sniperWindow =
    snapshot.sniper?.windowBars ??
    (snapshot.interval === '1m' ||
    snapshot.interval === '5m' ||
    snapshot.interval === '15m' ||
    snapshot.interval === '30m'
      ? 60
      : 30);

  const isAr = lang === 'ar';

  return (
    <div className="z-20 flex shrink-0 items-center justify-center border-b border-[var(--agq-border)] bg-[var(--agq-chart)] px-2 py-1 sm:px-3.5">
      <div className="flex w-full sm:w-auto items-center divide-x divide-[var(--agq-border)] overflow-hidden rounded-lg border border-[var(--agq-border)] bg-[var(--agq-surface)]/45">
        {onToggleEngineMode && (
          <button
            type="button"
            onClick={onToggleEngineMode}
            title={
              isAr
                ? 'تبديل العرض على الشارت بين صفقات IFCA المفلترة والمحرك الأساسي'
                : 'Toggle chart signals between IFCA Court filter and Baseline engine'
            }
            className={`inline-flex h-7 flex-1 sm:flex-initial items-center justify-center gap-1 px-2 sm:px-3 font-mono text-[10px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              engineMode === 'IFCA'
                ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                : 'text-[var(--agq-muted)] hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)]'
            }`}
          >
            <span>{engineMode === 'IFCA' ? 'IFCA' : isAr ? 'الأساسي' : 'BASE'}</span>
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
            title={isAr ? marketPath.assumptionsAr : marketPath.assumptionsEn}
            className={`inline-flex h-7 flex-1 sm:flex-initial items-center justify-center px-2 sm:px-3 text-[10px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              showMarketPath
                ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                : 'text-[var(--agq-muted)] hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)]'
            }`}
          >
            {isAr ? 'مسار؟' : 'PATH?'}
          </button>
        )}
        {onToggleOverlay && (
          <button
            type="button"
            onClick={() => onToggleOverlay('sniper')}
            title={
              isAr
                ? sniperWindow === 60
                  ? `فريم صغير (${snapshot.interval.toUpperCase()}) · تخصص القمم والقيعان الكبرى (نطاق ${sniperWindow} شمعة)`
                  : `فريم كبير (${snapshot.interval.toUpperCase()}) · تخصص القنص الموضعي الدقيق (نطاق ${sniperWindow} شمعة)`
                : sniperWindow === 60
                  ? `Small TF (${snapshot.interval.toUpperCase()}) · Macro Peaks & Troughs mode (${sniperWindow}-bar)`
                  : `Large TF (${snapshot.interval.toUpperCase()}) · Micro Local Precision mode (${sniperWindow}-bar)`
            }
            className={`inline-flex h-7 flex-1 sm:flex-initial items-center justify-center gap-1 px-2 sm:px-3 text-[10px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              overlays.sniper
                ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                : 'text-[var(--agq-muted)] hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)]'
            }`}
          >
            <Crosshair className="h-3 w-3 shrink-0" />
            <span>
              {isAr
                ? sniperWindow === 60
                  ? `كبرى ${sniperWindow}`
                  : `دقيق ${sniperWindow}`
                : sniperWindow === 60
                  ? `MACRO ${sniperWindow}`
                  : `MICRO ${sniperWindow}`}
            </span>
          </button>
        )}
        {onToggleLang && (
          <button
            type="button"
            onClick={onToggleLang}
            aria-label={isAr ? 'تبديل اللغة إلى الإنجليزية' : 'Switch language to Arabic'}
            title={isAr ? 'التبديل إلى English' : 'التبديل إلى العربية'}
            className="inline-flex h-7 items-center justify-center gap-1 px-2.5 sm:px-3 font-mono text-[10px] font-bold text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-surface)] hover:text-[var(--agq-gold)] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Globe className="h-3 w-3 shrink-0 text-[var(--agq-gold)]" />
            <span>{isAr ? 'EN' : 'AR'}</span>
          </button>
        )}
        {onToggleTheme && (
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={
              theme === 'light'
                ? isAr
                  ? 'تفعيل الوضع الليلي'
                  : 'Switch to Dark Mode'
                : isAr
                  ? 'تفعيل الوضع النهاري'
                  : 'Switch to Light Mode'
            }
            title={
              theme === 'light'
                ? isAr
                  ? 'الوضع الليلي (Dark)'
                  : 'Dark Mode'
                : isAr
                  ? 'الوضع النهاري (Light)'
                  : 'Light Mode'
            }
            className="inline-flex h-7 items-center justify-center gap-1 px-2.5 sm:px-3 text-[10px] font-semibold text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-surface)] hover:text-[var(--agq-gold)] whitespace-nowrap shrink-0 cursor-pointer"
          >
            {theme === 'light' ? (
              <Moon className="h-3.5 w-3.5 shrink-0 text-[var(--agq-gold)]" />
            ) : (
              <Sun className="h-3.5 w-3.5 shrink-0 text-[var(--agq-gold)]" />
            )}
            <span className="hidden sm:inline">
              {theme === 'light' ? (isAr ? 'ليلي' : 'Dark') : isAr ? 'نهاري' : 'Light'}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
