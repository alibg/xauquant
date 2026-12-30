import {
  Activity,
  BarChart3,
  BookOpen,
  Check,
  ChevronDown,
  Crosshair,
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
import { TIMEFRAMES } from '../services/marketClient';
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
  t,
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
    if (livePrice === null) {
      prevPriceRef.current = null;
      return;
    }
    const prev = prevPriceRef.current;
    prevPriceRef.current = livePrice;
    if (prev === null || livePrice === prev) return;
    setTickDir(livePrice > prev ? 'up' : 'down');
    const timer = window.setTimeout(() => setTickDir(null), 200);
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

  const deskButtonActive = deskOpen && tab === 'terminal';
  const primaryLabel =
    tab !== 'terminal'
      ? isAr
        ? 'العودة للشارت'
        : 'Chart'
      : isAr
        ? 'المكتب'
        : 'Desk';
  const primaryAriaLabel =
    tab !== 'terminal'
      ? isAr
        ? 'العودة إلى الشارت'
        : 'Back to Chart'
      : isAr
        ? 'مكتب الذكاء'
        : 'Intelligence Desk';

  const runMenuAction = (fn: () => void) => {
    setMainMenuOpen(false);
    fn();
  };

  return (
    <header className="sticky top-0 z-40 shrink-0 border-b border-[var(--agq-border)] bg-[var(--agq-bg)]/95 pt-[env(safe-area-inset-top)] backdrop-blur-md">
      {/* Hairline architectural gold accent */}
      <div
        aria-hidden="true"
        className="pointer-events-none h-[1.5px] w-full bg-gradient-to-r from-transparent via-[var(--agq-gold)]/50 to-transparent"
      />

      <div className="flex h-12 md:h-[52px] items-center justify-between gap-2 sm:gap-4 px-2.5 sm:px-5 lg:grid lg:grid-cols-[1fr_auto_1fr] lg:gap-6">
        {/* ZONE 1: Brand Wordmark + Clean Typography Navigation */}
        <div className="flex h-full items-center justify-self-start gap-4 xl:gap-6 min-w-0">
          <button
            type="button"
            onClick={() => onChangeTab('terminal')}
            className="group flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            dir="ltr"
            aria-label="ALI QUANT"
          >
            <BrandMark size={19} framed={false} />
            <span className="font-mono text-[11px] sm:text-[13px] font-bold tracking-[0.07em] sm:tracking-[0.11em] leading-none">
              <span className="text-[var(--agq-ink)]">ALI</span>{' '}
              <span className="text-[var(--agq-gold)] transition-opacity duration-150 group-hover:opacity-80">
                QUANT
              </span>
            </span>
          </button>

          <nav
            aria-label={isAr ? 'التنقل الرئيسي' : 'Primary navigation'}
            className="hidden md:flex h-full items-center gap-4 lg:gap-5 text-[12px]"
          >
            <button
              type="button"
              onClick={() => onChangeTab('terminal')}
              className={`relative flex h-full items-center whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer ${
                tab === 'terminal' && !deskOpen
                  ? 'font-semibold text-[var(--agq-ink)]'
                  : 'font-medium text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
              }`}
            >
              <span>{t.navTerminal}</span>
              {tab === 'terminal' && !deskOpen && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--agq-gold)]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                if (tab !== 'terminal') onChangeTab('terminal');
                onOpenDesk('intel');
              }}
              className={`relative flex h-full items-center whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer ${
                tab === 'terminal' && deskOpen
                  ? 'font-semibold text-[var(--agq-ink)]'
                  : 'font-medium text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
              }`}
            >
              <span>{isAr ? 'الذكاء' : 'Desk'}</span>
              {tab === 'terminal' && deskOpen && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--agq-gold)]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => onChangeTab('journal')}
              className={`relative flex h-full items-center gap-1 whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer ${
                tab === 'journal'
                  ? 'font-semibold text-[var(--agq-ink)]'
                  : 'font-medium text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
              }`}
            >
              <span>{t.navJournal}</span>
              {journalCount > 0 && (
                <span className="font-mono text-[10.5px] text-[var(--agq-subtle)] tabular-nums">
                  · {journalCount}
                </span>
              )}
              {tab === 'journal' && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--agq-gold)]" />
              )}
            </button>
          </nav>
        </div>

        {/* ZONE 2: Unboxed Live XAU/USD Ticker & Forex Session */}
        <div
          dir="ltr"
          className="flex h-full items-center justify-self-center gap-1.5 sm:gap-2.5 whitespace-nowrap"
        >
          <ForexSessionBadge lang={lang} />

          <span className="h-3.5 w-px bg-[var(--agq-border-strong)] shrink-0" aria-hidden="true" />

          <span className="hidden sm:inline font-mono text-[10px] sm:text-[10.5px] font-semibold tracking-[0.06em] sm:tracking-[0.08em] text-[var(--agq-muted)]">
            XAU/USD
          </span>

          <div className="relative flex h-full items-center">
            <span
              className={`font-mono text-[12.5px] sm:text-[14.5px] font-bold leading-none tracking-tight tabular-nums transition-colors duration-75 motion-reduce:transition-none ${
                tickDir === 'up'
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
              className={`pointer-events-none absolute inset-x-0 bottom-1.5 h-[1.5px] rounded-full transition-colors duration-75 motion-reduce:transition-none ${
                tickDir === 'up'
                  ? 'bg-[var(--agq-bull)]'
                  : tickDir === 'down'
                    ? 'bg-[var(--agq-bear)]'
                    : 'bg-transparent'
              }`}
            />
          </div>

          <span
            className={`hidden sm:inline font-mono text-[10.5px] font-semibold tabular-nums ${
              changePct >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
            }`}
          >
            {changePct >= 0 ? '+' : ''}
            {changePct.toFixed(2)}%
          </span>

          {tab === 'terminal' && selectedSignal && (
            <>
              <span className="hidden xl:inline h-3.5 w-px bg-[var(--agq-border-strong)] shrink-0" aria-hidden="true" />
              <button
                type="button"
                onClick={() => onOpenDesk('intel')}
                className={`hidden xl:inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 font-mono text-[10.5px] font-semibold tabular-nums transition-colors duration-150 hover:bg-[var(--agq-surface)] cursor-pointer ${setupToneClass}`}
                title={isAr ? 'فتح تفاصيل الصفقة في المكتب' : 'Open setup in Desk'}
              >
                <span className="font-extrabold tracking-wide">{sigIsLong ? '▲ BUY' : '▼ SELL'}</span>
                <span className="opacity-85">
                  {selectedTradeClosed
                    ? `${selectedTradeStatus} ${selectedTradeRLabel}`
                    : `LIVE ${selectedTradeRLabel}`}
                </span>
              </button>
            </>
          )}
        </div>

        {/* ZONE 3: Timeframe Selector + Organized Workspace Menu + Primary Action */}
        <div className="flex items-center justify-self-end gap-1.5 sm:gap-2 shrink-0">
          {tab === 'terminal' && (
            <>
              {/* Compact Grouped Timeframe Popover (< 2xl) */}
              <div ref={tfMenuRef} className="relative 2xl:hidden">
                <button
                  type="button"
                  onClick={() => {
                    setMainMenuOpen(false);
                    setTfMenuOpen((v) => !v);
                  }}
                  aria-haspopup="listbox"
                  aria-expanded={tfMenuOpen}
                  aria-label={isAr ? 'الإطار الزمني' : 'Timeframe'}
                  className={`relative flex h-8 items-center gap-1 rounded-lg border px-2 sm:px-2.5 font-mono text-[11px] font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 before:absolute before:-inset-1 before:content-[''] sm:before:hidden cursor-pointer ${
                    tfMenuOpen
                      ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                      : 'border-[var(--agq-border)] bg-[var(--agq-card)] text-[var(--agq-ink)] hover:border-[var(--agq-border-strong)]'
                  }`}
                >
                  <span>{interval.toUpperCase()}</span>
                  <ChevronDown
                    className={`h-3 w-3 opacity-65 transition-transform duration-150 ${tfMenuOpen ? 'rotate-180' : ''}`}
                  />
                </button>

                {tfMenuOpen && (
                  <div
                    role="listbox"
                    aria-label={isAr ? 'اختر الإطار الزمني' : 'Select Timeframe'}
                    className="agq-panel-in agq-popover-shadow absolute top-full end-0 z-50 mt-2 max-h-[calc(100dvh-4.5rem)] w-[210px] overflow-y-auto rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)]/98 p-2 backdrop-blur-md"
                  >
                    <div className="flex flex-col gap-2">
                      {TF_GROUPS.map((grp, gIdx) => (
                        <div
                          key={grp.id}
                          className={gIdx > 0 ? 'border-t border-[var(--agq-border)] pt-2' : ''}
                        >
                          <div className="mb-1 px-1 text-[10px] font-medium text-[var(--agq-subtle)]">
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
                                  className={`flex h-8 items-center justify-center gap-1 rounded-lg font-mono text-[11px] font-semibold transition-colors cursor-pointer ${
                                    active
                                      ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)] font-bold'
                                      : 'text-[var(--agq-muted)] hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)]'
                                  }`}
                                >
                                  <span>{iv.toUpperCase()}</span>
                                  {active && <Check className="h-3 w-3 text-[var(--agq-gold)]" />}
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

              {/* Segmented Timeframe Rail (2xl+) */}
              <div className="hidden 2xl:flex h-8 items-center gap-0.5 rounded-lg bg-[var(--agq-surface)]/80 p-0.5" dir="ltr">
                {TIMEFRAMES.map((iv) => (
                  <button
                    key={iv}
                    type="button"
                    onClick={() => onChangeInterval(iv)}
                    className={`h-7 rounded-md px-2 font-mono text-[10.5px] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                      interval === iv
                        ? 'bg-[var(--agq-card)] text-[var(--agq-gold)] font-bold shadow-[0_1px_2px_rgba(0,0,0,0.07)]'
                        : 'text-[var(--agq-muted)] font-medium hover:text-[var(--agq-ink)]'
                    }`}
                  >
                    {iv.toUpperCase()}
                  </button>
                ))}
              </div>
            </>
          )}

          {/* Organized Platform Menu Popover */}
          <div ref={mainMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setTfMenuOpen(false);
                setMainMenuOpen((v) => !v);
              }}
              aria-haspopup="menu"
              aria-expanded={mainMenuOpen}
              aria-label={isAr ? 'قائمة المنصة' : 'Platform Menu'}
              title={isAr ? 'القائمة والإعدادات' : 'Menu & Settings'}
              className={`relative flex h-8 items-center gap-1.5 rounded-lg border px-2 sm:px-2.5 text-[11.5px] font-medium transition-colors duration-150 whitespace-nowrap shrink-0 before:absolute before:-inset-1 before:content-[''] sm:before:hidden cursor-pointer ${
                mainMenuOpen
                  ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                  : 'border-[var(--agq-border)] bg-[var(--agq-card)] text-[var(--agq-muted)] hover:border-[var(--agq-border-strong)] hover:text-[var(--agq-ink)]'
              }`}
            >
              {mainMenuOpen ? <X className="h-3.5 w-3.5 shrink-0" /> : <Menu className="h-3.5 w-3.5 shrink-0" />}
              <span className="hidden sm:inline">{isAr ? 'القائمة' : 'Menu'}</span>
            </button>

            {mainMenuOpen && (
              <div
                role="menu"
                aria-label={isAr ? 'قائمة المنصة المنظمة' : 'Organized Platform Menu'}
                className="agq-panel-in agq-popover-shadow absolute top-full end-0 z-50 mt-2 max-h-[calc(100dvh-4.5rem)] w-[276px] sm:w-[296px] overflow-y-auto rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)]/98 backdrop-blur-xl"
              >
                {/* Section 1: Workspace Navigation */}
                <div className="p-2">
                  <div className="px-2 pb-1 text-[10px] font-semibold text-[var(--agq-subtle)]">
                    {isAr ? 'أقسام المنصة' : 'Workspace Views'}
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {[
                      {
                        label: isAr ? 'مركز البيانات والسيولة' : 'Data Center & Pulse',
                        icon: Activity,
                        active: false,
                        onClick: () =>
                          runMenuAction(() => {
                            if (tab !== 'terminal') onChangeTab('terminal');
                            onOpenDesk('overview');
                          }),
                      },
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
                            <Icon className={`h-3.5 w-3.5 shrink-0 ${item.active ? 'text-[var(--agq-gold)]' : 'text-[var(--agq-muted)]'}`} />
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

                {/* Section 2: Quick Chart Controls */}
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

                {/* Section 3: Engine & Interface Preferences */}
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
                      <span className={`font-mono text-[10.5px] font-semibold ${soundAlerts ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-muted)]'}`}>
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

          {/* Primary Workspace Action */}
          <button
            type="button"
            onClick={onToggleDesk}
            className={`relative flex h-8 items-center justify-center gap-1.5 rounded-lg border px-2.5 md:px-3.5 text-[11.5px] font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 before:absolute before:-inset-1 before:content-[''] sm:before:hidden cursor-pointer ${
              deskButtonActive
                ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                : 'border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[var(--agq-ink)] hover:border-[var(--agq-gold-border)] hover:text-[var(--agq-gold)]'
            }`}
            aria-label={primaryAriaLabel}
            title={primaryAriaLabel}
          >
            {tab !== 'terminal' ? (
              <TrendingUp className="h-[14px] w-[14px] shrink-0" />
            ) : (
              <PanelRight className="h-[14px] w-[14px] shrink-0" />
            )}
            <span className="hidden sm:inline">{primaryLabel}</span>
          </button>
        </div>
      </div>
    </header>
  );
});
