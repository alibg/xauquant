import {
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Check,
  ChevronDown,
  Crosshair,
  Database,
  Globe,
  Layers,
  Maximize2,
  Menu,
  Moon,
  PanelRight,
  RefreshCw,
  Scale,
  SkipForward,
  Sparkles,
  Sun,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import type { Translations } from '../i18n/translations';
import { formatPrice } from '../quant/format';
import type { ResolvedTradeOutcome } from '../quant/tradeMap';
import type {
  ActiveTab,
  EngineMode,
  Language,
  MarketSymbol,
  QuantSignal,
  Timeframe,
} from '../quant/types';
import { BrandMark } from './BrandMark';
import { ForexSessionBadge } from './ForexSessionBadge';
import type { DeskTab } from './IntelligenceDesk';

interface AppHeaderProps {
  tab: ActiveTab;
  onChangeTab: (tab: ActiveTab) => void;
  symbol: MarketSymbol;
  interval: Timeframe;
  onChangeInterval: (interval: Timeframe) => void;
  livePrice: number | null;
  changePct: number;
  selectedSignal: QuantSignal | null;
  selectedOutcome: ResolvedTradeOutcome | null;
  selectedTradeClosed: boolean;
  selectedTradeStatus: string;
  selectedTradeRLabel: string;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onToggleFullscreen: () => void;
  deskOpen: boolean;
  onToggleDesk: () => void;
  onOpenDesk: (section?: DeskTab) => void;
  engineMode: EngineMode;
  onToggleEngineMode: () => void;
  ifcaCounts: { approved: number; total: number } | null;
  soundAlerts: boolean;
  onToggleSound: () => void;
  onToggleLang: () => void;
  onAutoFit: () => void;
  onJumpLatest: () => void;
  onRefresh: () => void;
  loading: boolean;
  journalCount: number;
  t: Translations;
  lang: Language;
}

const TF_GROUPS: Array<{
  id: 'scalp' | 'intraday' | 'swing';
  labelAr: string;
  labelEn: string;
  frames: Timeframe[];
}> = [
  { id: 'scalp', labelAr: 'سكالبينغ', labelEn: 'Scalp', frames: ['1m', '5m'] },
  { id: 'intraday', labelAr: 'يومي', labelEn: 'Intraday', frames: ['15m', '30m', '1h'] },
  { id: 'swing', labelAr: 'سوينغ', labelEn: 'Swing', frames: ['4h', '1d', '1w'] },
];

export const AppHeader = memo(function AppHeader({
  tab,
  onChangeTab,
  symbol,
  interval,
  onChangeInterval,
  livePrice,
  changePct,
  selectedSignal,
  selectedOutcome,
  selectedTradeClosed,
  selectedTradeStatus,
  selectedTradeRLabel,
  theme,
  onToggleTheme,
  onToggleFullscreen,
  deskOpen,
  onToggleDesk,
  onOpenDesk,
  engineMode,
  onToggleEngineMode,
  ifcaCounts,
  soundAlerts,
  onToggleSound,
  onToggleLang,
  onAutoFit,
  onJumpLatest,
  onRefresh,
  loading,
  journalCount,
  lang,
}: AppHeaderProps) {
  const [tfMenuOpen, setTfMenuOpen] = useState(false);
  const [mainMenuOpen, setMainMenuOpen] = useState(false);
  const tfMenuRef = useRef<HTMLDivElement | null>(null);
  const mainMenuRef = useRef<HTMLDivElement | null>(null);
  const prevPriceRef = useRef<number | null>(null);
  const [tickDir, setTickDir] = useState<'up' | 'down' | null>(null);

  const isAr = lang === 'ar';

  useEffect(() => {
    if (livePrice === null || !Number.isFinite(livePrice)) {
      prevPriceRef.current = null;
      setTickDir(null);
      return;
    }
    const prev = prevPriceRef.current;
    prevPriceRef.current = livePrice;
    if (prev === null || livePrice === prev) return;
    setTickDir(livePrice > prev ? 'up' : 'down');
    const timer = window.setTimeout(() => setTickDir(null), 550);
    return () => window.clearTimeout(timer);
  }, [livePrice]);

  useEffect(() => {
    if (!tfMenuOpen && !mainMenuOpen) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (tfMenuOpen && tfMenuRef.current && !tfMenuRef.current.contains(target)) {
        setTfMenuOpen(false);
      }
      if (mainMenuOpen && mainMenuRef.current && !mainMenuRef.current.contains(target)) {
        setMainMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTfMenuOpen(false);
        setMainMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [tfMenuOpen, mainMenuOpen]);

  const sigIsLong = selectedSignal ? selectedSignal.direction === 'BOTTOM_LONG' : true;
  const setupToneClass = selectedTradeClosed
    ? selectedOutcome?.isWin
      ? 'text-[var(--agq-bull)]'
      : selectedOutcome?.exitReason === 'BE'
        ? 'text-[var(--agq-muted)]'
        : 'text-[var(--agq-bear)]'
    : sigIsLong
      ? 'text-[var(--agq-bull)]'
      : 'text-[var(--agq-bear)]';

  const runMenuAction = (fn: () => void) => {
    setMainMenuOpen(false);
    fn();
  };

  return (
    <header className="sticky top-0 z-40 shrink-0 border-b border-[var(--agq-border)] bg-[var(--agq-bg)]/95 pt-[env(safe-area-inset-top)] backdrop-blur-md">
      {/* Hairline architectural gold accent */}
      <div
        aria-hidden="true"
        className="pointer-events-none h-[1.5px] w-full bg-gradient-to-r from-transparent via-[var(--agq-gold)]/55 to-transparent"
      />

      <div className="grid h-12 md:h-[52px] grid-cols-[auto_1fr_auto] sm:grid-cols-[1fr_auto_1fr] items-center gap-1.5 sm:gap-4 px-2 sm:px-5">
        {/* ZONE 1: Institutional Sniper A Crest + Stacked ALI SNIPER Wordmark */}
        <div className="flex h-full items-center justify-self-start min-w-0">
          <button
            type="button"
            onClick={() => onChangeTab('terminal')}
            className="group flex flex-col items-center justify-center gap-[3px] py-1 whitespace-nowrap shrink-0 cursor-pointer"
            dir="ltr"
            aria-label="ALI SNIPER"
          >
            <BrandMark size={22} framed={false} />
            <span className="flex items-center gap-[3.5px] font-latin text-[7.5px] sm:text-[8.5px] font-bold uppercase tracking-[0.16em] sm:tracking-[0.22em] leading-none">
              <span className="text-[var(--agq-ink)]">ALI</span>
              <span
                aria-hidden="true"
                className="h-[3px] w-[3px] rotate-45 bg-[var(--agq-gold)]/85 shrink-0"
              />
              <span className="font-extrabold text-[var(--agq-gold)] transition-opacity duration-150 group-hover:opacity-80">
                SNIPER
              </span>
            </span>
          </button>
        </div>

        {/* ZONE 2: Precision Live XAU/USD Price Counter + Timeframe Selector */}
        <div
          dir="ltr"
          className="flex h-full items-center justify-self-center gap-1 sm:gap-2 whitespace-nowrap min-w-0"
        >
          <ForexSessionBadge lang={lang} />

          <div
            className={`inline-flex h-8 items-center gap-1 sm:gap-2 rounded-xl border px-1.5 sm:px-2.5 transition-colors duration-200 motion-reduce:transition-none ${
              tickDir === 'up'
                ? 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)]/80'
                : tickDir === 'down'
                  ? 'border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)]/80'
                  : 'border-[var(--agq-border)] bg-[var(--agq-surface)]/55'
            }`}
            aria-live="off"
          >
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 shrink-0 rounded-full transition-colors duration-200 ${
                livePrice === null
                  ? 'bg-[var(--agq-subtle)] animate-pulse'
                  : tickDir === 'up'
                    ? 'bg-[var(--agq-bull)]'
                    : tickDir === 'down'
                      ? 'bg-[var(--agq-bear)]'
                      : 'bg-[var(--agq-bull)]/85'
              }`}
            />

            <span className="hidden sm:inline font-mono text-[10px] font-semibold tracking-[0.07em] text-[var(--agq-muted)]">
              XAU/USD
            </span>

            <span
              className={`w-[68px] sm:w-[80px] shrink-0 text-center font-mono text-[12px] sm:text-[14px] font-extrabold leading-none tracking-tight tabular-nums transition-colors duration-150 motion-reduce:transition-none ${
                livePrice === null
                  ? 'text-[var(--agq-subtle)]'
                  : tickDir === 'up'
                    ? 'text-[var(--agq-bull)]'
                    : tickDir === 'down'
                      ? 'text-[var(--agq-bear)]'
                      : 'text-[var(--agq-ink)]'
              }`}
            >
              {formatPrice(livePrice, symbol)}
            </span>

            <span
              aria-hidden="true"
              className={`inline-block w-2.5 shrink-0 text-center font-mono text-[8.5px] leading-none transition-opacity duration-150 ${
                tickDir === 'up'
                  ? 'text-[var(--agq-bull)] opacity-100'
                  : tickDir === 'down'
                    ? 'text-[var(--agq-bear)] opacity-100'
                    : 'opacity-0'
              }`}
            >
              {tickDir === 'down' ? '▼' : '▲'}
            </span>

            {livePrice !== null && (
              <>
                <span className="hidden sm:inline h-3 w-px bg-[var(--agq-border-strong)] shrink-0" aria-hidden="true" />
                <span
                  className={`hidden sm:inline-block sm:w-[54px] shrink-0 text-end font-mono text-[10.5px] font-bold leading-none tabular-nums ${
                    changePct >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                  }`}
                >
                  {changePct >= 0 ? '+' : ''}
                  {changePct.toFixed(2)}%
                </span>
              </>
            )}
          </div>

          {/* Dedicated Timeframe Selector beside the Price Counter */}
          {tab === 'terminal' && (
            <div ref={tfMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => {
                  setMainMenuOpen(false);
                  setTfMenuOpen((v) => !v);
                }}
                aria-haspopup="listbox"
                aria-expanded={tfMenuOpen}
                aria-label={isAr ? 'الإطار الزمني' : 'Timeframe'}
                title={isAr ? 'اختيار الإطار الزمني' : 'Select Timeframe'}
                className={`relative flex h-8 min-w-[48px] sm:min-w-[56px] items-center justify-center gap-0.5 sm:gap-1 rounded-xl border px-1.5 sm:px-2.5 font-mono text-[11px] font-bold leading-none transition-colors duration-150 whitespace-nowrap shrink-0 before:absolute before:-inset-1 before:content-[''] sm:before:hidden cursor-pointer ${
                  tfMenuOpen
                    ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                    : 'border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[var(--agq-gold)] hover:border-[var(--agq-gold-border)] hover:bg-[var(--agq-gold-soft)]/50'
                }`}
              >
                <span>{interval.toUpperCase()}</span>
                <ChevronDown
                  className={`h-3 w-3 shrink-0 opacity-75 transition-transform duration-150 ${tfMenuOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {tfMenuOpen && (
                <div
                  role="listbox"
                  dir={isAr ? 'rtl' : 'ltr'}
                  aria-label={isAr ? 'اختر الإطار الزمني' : 'Select Timeframe'}
                  className="agq-panel-in agq-popover-shadow absolute top-full right-0 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 z-50 mt-2 max-h-[calc(100dvh-4.25rem)] w-[224px] overflow-y-auto overscroll-contain rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)]/98 p-2.5 backdrop-blur-xl"
                >
                  <div className="mb-1.5 flex items-center justify-between px-0.5">
                    <span className="text-[10px] font-semibold text-[var(--agq-subtle)]">
                      {isAr ? 'الإطار الزمني' : 'Timeframe'}
                    </span>
                    <span dir="ltr" className="font-mono text-[10px] font-bold text-[var(--agq-gold)]">
                      {interval.toUpperCase()}
                    </span>
                  </div>
                  <div className="flex flex-col gap-2">
                    {TF_GROUPS.map((grp, gIdx) => (
                      <div
                        key={grp.id}
                        className={gIdx > 0 ? 'border-t border-[var(--agq-border)] pt-2' : ''}
                      >
                        <div className="mb-1 px-0.5 text-[10px] font-medium text-[var(--agq-subtle)]">
                          {isAr ? grp.labelAr : grp.labelEn}
                        </div>
                        <div className="grid grid-cols-3 gap-1" dir="ltr">
                          {grp.frames.map((iv) => {
                            const active = interval === iv;
                            return (
                              <button
                                key={iv}
                                type="button"
                                role="option"
                                aria-selected={active}
                                onClick={() => {
                                  onChangeInterval(iv);
                                  setTfMenuOpen(false);
                                }}
                                className={`flex h-8 items-center justify-center gap-0.5 rounded-lg border font-mono text-[11px] transition-colors cursor-pointer ${
                                  active
                                    ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] font-bold text-[var(--agq-gold)]'
                                    : 'border-transparent bg-[var(--agq-surface)]/60 font-medium text-[var(--agq-muted)] hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)]'
                                }`}
                              >
                                <span>{iv.toUpperCase()}</span>
                                {active && <Check className="h-2.5 w-2.5 shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

        </div>

        {/* ZONE 3: Strictly ONE Unified Platform Menu Button (+ xl trade status) */}
        <div className="flex items-center justify-self-end gap-2.5 shrink-0">
          {tab === 'terminal' && selectedSignal && (
            <span
              dir="ltr"
              className={`hidden xl:inline-flex items-center gap-1.5 font-mono text-[10.5px] font-semibold tabular-nums whitespace-nowrap ${setupToneClass}`}
            >
              <span className="font-extrabold tracking-wide">{sigIsLong ? '▲ BUY' : '▼ SELL'}</span>
              <span className="opacity-85">
                {selectedTradeClosed
                  ? `${selectedTradeStatus} ${selectedTradeRLabel}`
                  : `LIVE ${selectedTradeRLabel}`}
              </span>
            </span>
          )}
          <div ref={mainMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setTfMenuOpen(false);
                setMainMenuOpen((v) => !v);
              }}
              aria-haspopup="menu"
              aria-expanded={mainMenuOpen}
              aria-label={isAr ? 'القائمة الرئيسية' : 'Main Menu'}
              title={isAr ? 'القائمة ومركز البيانات' : 'Menu & Data Center'}
              className={`relative flex h-8 sm:h-[34px] items-center gap-1.5 rounded-xl border px-2 sm:px-3 text-[11.5px] font-semibold transition-all duration-150 whitespace-nowrap shrink-0 before:absolute before:-inset-1 before:content-[''] sm:before:hidden cursor-pointer ${
                mainMenuOpen
                  ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)] shadow-[0_0_0_2px_rgba(245,196,81,0.12)]'
                  : 'border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[var(--agq-ink)] hover:border-[var(--agq-gold-border)] hover:text-[var(--agq-gold)]'
              }`}
            >
              {mainMenuOpen ? (
                <X className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <Menu className="h-3.5 w-3.5 shrink-0 text-[var(--agq-gold)]" />
              )}
              <span className="hidden sm:inline">{isAr ? 'القائمة' : 'Menu'}</span>
            </button>

            {mainMenuOpen && (
              <div
                role="menu"
                aria-label={isAr ? 'قائمة المنصة الموحّدة' : 'Unified Platform Menu'}
                className="agq-panel-in agq-popover-shadow absolute top-full end-0 z-50 mt-2 max-h-[calc(100dvh-4.25rem)] w-[294px] sm:w-[320px] overflow-y-auto overscroll-contain rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)]/98 backdrop-blur-xl"
              >
                {/* Featured Section: Professional Data Center */}
                <div className="p-2.5 pb-2">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() =>
                      runMenuAction(() => {
                        if (tab !== 'terminal') onChangeTab('terminal');
                        onOpenDesk('overview');
                      })
                    }
                    className="group flex w-full items-center justify-between gap-2.5 rounded-xl border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)]/70 p-2.5 text-start transition-colors hover:bg-[var(--agq-gold-soft)] cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--agq-card)] border border-[var(--agq-gold-border)] text-[var(--agq-gold)]">
                        <Database className="h-4 w-4" />
                      </span>
                      <span className="flex flex-col min-w-0">
                        <span className="flex items-center gap-1.5 text-[12.5px] font-bold text-[var(--agq-ink)]">
                          <span className="truncate">{isAr ? 'مركز البيانات' : 'Data Center'}</span>
                          <span className="h-1.5 w-1.5 rounded-full bg-[var(--agq-bull)] shrink-0" aria-hidden="true" />
                        </span>
                        <span className="truncate text-[10px] font-medium text-[var(--agq-muted)]">
                          {isAr ? 'السيولة الحية · العمق · شريط الصفقات' : 'Live Liquidity · Depth · Order Tape'}
                        </span>
                      </span>
                    </span>
                    <span className="flex flex-col items-end shrink-0" dir="ltr">
                      <span className="font-mono text-[11px] font-bold text-[var(--agq-ink)] tabular-nums">
                        {formatPrice(livePrice, symbol)}
                      </span>
                      <span
                        className={`inline-flex items-center gap-0.5 font-mono text-[9.5px] font-semibold tabular-nums ${
                          changePct >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                        }`}
                      >
                        {changePct >= 0 ? '+' : ''}
                        {changePct.toFixed(2)}%
                        <ArrowUpRight className="h-2.5 w-2.5 opacity-70 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                      </span>
                    </span>
                  </button>
                </div>

                {/* Section: Workspace Navigation */}
                <div className="border-t border-[var(--agq-border)] p-2">
                  <div className="px-2 pb-1 text-[10px] font-semibold text-[var(--agq-subtle)]">
                    {isAr ? 'أقسام المنصة' : 'Workspace Views'}
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {[
                      {
                        label: isAr ? 'الشارت الحي والرادار' : 'Live Chart & Radar',
                        icon: TrendingUp,
                        active: tab === 'terminal' && !deskOpen,
                        onClick: () => runMenuAction(() => onChangeTab('terminal')),
                      },
                      {
                        label: isAr ? 'تحليل الصفقة والذكاء (IFCA)' : 'Signal Intelligence (IFCA)',
                        icon: Sparkles,
                        active: false,
                        onClick: () =>
                          runMenuAction(() => {
                            if (tab !== 'terminal') onChangeTab('terminal');
                            onOpenDesk('intel');
                          }),
                      },
                      {
                        label: isAr ? 'الاختبار والأداء (Backtest)' : 'Backtest & Performance',
                        icon: BarChart3,
                        active: false,
                        onClick: () =>
                          runMenuAction(() => {
                            if (tab !== 'terminal') onChangeTab('terminal');
                            onOpenDesk('perf');
                          }),
                      },
                      {
                        label: isAr ? 'طبقات الشارت والتحكم' : 'Chart Layers & Overlays',
                        icon: Layers,
                        active: false,
                        onClick: () =>
                          runMenuAction(() => {
                            if (tab !== 'terminal') onChangeTab('terminal');
                            onOpenDesk('layers');
                          }),
                      },
                      {
                        label: isAr ? 'سجل الصفقات السحابي' : 'Full Trade Journal',
                        icon: BookOpen,
                        meta: journalCount > 0 ? String(journalCount) : undefined,
                        active: tab === 'journal',
                        onClick: () => runMenuAction(() => onChangeTab('journal')),
                      },
                      ...(tab === 'terminal'
                        ? [
                            {
                              label: deskOpen
                                ? isAr
                                  ? 'إغلاق لوحة المكتب'
                                  : 'Close Desk Panel'
                                : isAr
                                  ? 'فتح لوحة المكتب'
                                  : 'Open Desk Panel',
                              icon: deskOpen ? X : PanelRight,
                              active: deskOpen,
                              onClick: () => runMenuAction(onToggleDesk),
                            },
                          ]
                        : []),
                    ].map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.label}
                          type="button"
                          role="menuitem"
                          onClick={item.onClick}
                          className={`flex h-9 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-[12px] transition-colors cursor-pointer ${
                            item.active
                              ? 'bg-[var(--agq-gold-soft)] font-semibold text-[var(--agq-gold)]'
                              : 'font-medium text-[var(--agq-ink)] hover:bg-[var(--agq-surface)]'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <Icon
                              className={`h-3.5 w-3.5 shrink-0 ${
                                item.active ? 'text-[var(--agq-gold)]' : 'text-[var(--agq-muted)]'
                              }`}
                            />
                            <span className="truncate">{item.label}</span>
                          </span>
                          {item.meta && (
                            <span className="font-mono text-[10.5px] text-[var(--agq-subtle)] tabular-nums">
                              {item.meta}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Section: Quick Chart Controls */}
                {tab === 'terminal' && (
                  <div className="border-t border-[var(--agq-border)] p-2">
                    <div className="px-2 pb-1.5 text-[10px] font-semibold text-[var(--agq-subtle)]">
                      {isAr ? 'أدوات الشارت السريعة' : 'Quick Chart Actions'}
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {[
                        { label: isAr ? 'ملاءمة' : 'Fit', icon: Crosshair, onClick: onAutoFit, spin: false },
                        { label: isAr ? 'الأحدث' : 'Latest', icon: SkipForward, onClick: onJumpLatest, spin: false },
                        { label: isAr ? 'تحديث' : 'Sync', icon: RefreshCw, onClick: onRefresh, spin: loading },
                        { label: isAr ? 'تكبير' : 'Full', icon: Maximize2, onClick: onToggleFullscreen, spin: false },
                      ].map((act) => {
                        const Icon = act.icon;
                        return (
                          <button
                            key={act.label}
                            type="button"
                            role="menuitem"
                            onClick={() => runMenuAction(act.onClick)}
                            className="flex flex-col items-center justify-center gap-1 rounded-lg py-2 text-[10px] font-medium text-[var(--agq-muted)] transition-colors hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)] cursor-pointer"
                          >
                            <Icon className={`h-3.5 w-3.5 ${act.spin ? 'animate-spin' : ''}`} />
                            <span className="whitespace-nowrap">{act.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Section: Engine & Interface Preferences */}
                <div className="border-t border-[var(--agq-border)] p-2">
                  <div className="px-2 pb-1 text-[10px] font-semibold text-[var(--agq-subtle)]">
                    {isAr ? 'المحرك والتفضيلات' : 'Engine & Preferences'}
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={onToggleEngineMode}
                      className="flex h-9 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-[12px] font-medium text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-surface)] cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Scale className="h-3.5 w-3.5 shrink-0 text-[var(--agq-gold)]" />
                        <span className="truncate">{isAr ? 'محرك الفلترة' : 'Signal Engine'}</span>
                      </span>
                      <span className="font-mono text-[10.5px] font-semibold text-[var(--agq-gold)] tabular-nums">
                        {engineMode === 'IFCA' ? 'IFCA' : isAr ? 'الأساسي' : 'BASE'}
                        {ifcaCounts
                          ? ` · ${engineMode === 'IFCA' ? `${ifcaCounts.approved}/${ifcaCounts.total}` : ifcaCounts.total}`
                          : ''}
                      </span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={onToggleSound}
                      className="flex h-9 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-[12px] font-medium text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-surface)] cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        {soundAlerts ? (
                          <Volume2 className="h-3.5 w-3.5 shrink-0 text-[var(--agq-bull)]" />
                        ) : (
                          <VolumeX className="h-3.5 w-3.5 shrink-0 text-[var(--agq-muted)]" />
                        )}
                        <span className="truncate">{isAr ? 'التنبيه الصوتي' : 'Sound Alerts'}</span>
                      </span>
                      <span
                        className={`font-mono text-[10.5px] font-semibold ${
                          soundAlerts ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-muted)]'
                        }`}
                      >
                        {soundAlerts ? (isAr ? 'مفعّل' : 'ON') : isAr ? 'صامت' : 'OFF'}
                      </span>
                    </button>

                    <div className="mt-0.5 grid grid-cols-2 gap-1 pt-0.5">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={onToggleTheme}
                        className="flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[var(--agq-surface)]/75 px-2.5 text-[11px] font-medium text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-surface)] cursor-pointer"
                      >
                        {theme === 'light' ? (
                          <Moon className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
                        ) : (
                          <Sun className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
                        )}
                        <span className="whitespace-nowrap">
                          {theme === 'light' ? (isAr ? 'وضع ليلي' : 'Dark') : isAr ? 'وضع نهاري' : 'Light'}
                        </span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={onToggleLang}
                        className="flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[var(--agq-surface)]/75 px-2.5 text-[11px] font-medium text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-surface)] cursor-pointer"
                      >
                        <Globe className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
                        <span className="whitespace-nowrap">
                          {isAr ? 'English' : 'العربية'}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
});
