import {
  BarChart3,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  Crosshair,
  Database,
  Globe,
  Layers,
  Maximize2,
  Menu,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Scale,
  Settings,
  SkipForward,
  Sparkles,
  Sun,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { memo, Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Translations } from '../i18n/translations';
import { lazyWithRetry } from '../lib/lazyRetry';
import { formatPrice } from '../quant/format';
import type { ResolvedTradeOutcome } from '../quant/tradeMap';
import type {
  ActiveTab,
  EngineMode,
  EngineSettings,
  Language,
  MarketSymbol,
  QuantSignal,
  Timeframe,
} from '../quant/types';
import { BrandMark } from './BrandMark';
import { ForexSessionBadge } from './ForexSessionBadge';
import type { DeskTab } from './IntelligenceDesk';

const MenuSettingsPanel = lazyWithRetry(() =>
  import('./MenuSettingsPanel').then((m) => ({ default: m.MenuSettingsPanel })),
);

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
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  autoSyncEnabled: boolean;
  onToggleAutoSync: () => void;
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
  settings,
  onUpdateSettings,
  autoSyncEnabled,
  onToggleAutoSync,
  lang,
}: AppHeaderProps) {
  const [tfMenuOpen, setTfMenuOpen] = useState(false);
  const [mainMenuOpen, setMainMenuOpen] = useState(false);
  const [menuTab, setMenuTab] = useState<'nav' | 'settings'>('nav');
  const tfMenuRef = useRef<HTMLDivElement | null>(null);
  const mainMenuRef = useRef<HTMLDivElement | null>(null);
  const drawerPanelRef = useRef<HTMLDivElement | null>(null);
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
      if (
        mainMenuOpen &&
        mainMenuRef.current &&
        !mainMenuRef.current.contains(target) &&
        (!drawerPanelRef.current || !drawerPanelRef.current.contains(target))
      ) {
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

  const NavArrow = isAr ? ChevronLeft : ChevronRight;
  const allTimeframes: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];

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
                  className="agq-panel-in agq-popover-shadow absolute top-full right-0 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 z-50 mt-2 max-h-[calc(100dvh-4.25rem)] w-[240px] overflow-y-auto overscroll-contain rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)]/98 backdrop-blur-xl divide-y divide-[var(--agq-border)]"
                >
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="text-[11px] font-semibold text-[var(--agq-ink)]">
                      {isAr ? 'الإطار الزمني' : 'Timeframe'}
                    </span>
                    <span dir="ltr" className="font-mono text-[11px] font-bold text-[var(--agq-gold)] tabular-nums">
                      {interval.toUpperCase()}
                    </span>
                  </div>
                  <div className="flex flex-col divide-y divide-[var(--agq-border)]">
                    {TF_GROUPS.map((grp) => (
                      <div key={grp.id} className="px-3 py-2.5">
                        <div className="mb-1.5 px-0.5 text-[10px] font-medium text-[var(--agq-subtle)]">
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
                                className={`flex h-9 items-center justify-center gap-1 rounded-lg font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                                  active
                                    ? 'bg-[var(--agq-gold-soft)] font-bold text-[var(--agq-gold)] ring-1 ring-inset ring-[var(--agq-gold-border)]'
                                    : 'bg-transparent font-medium text-[var(--agq-muted)] hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)]'
                                }`}
                              >
                                <span>{iv.toUpperCase()}</span>
                                {active && <Check className="h-3 w-3 shrink-0" />}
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

            {mainMenuOpen &&
              typeof document !== 'undefined' &&
              createPortal(
                <div
                  dir={isAr ? 'rtl' : 'ltr'}
                  className="fixed inset-0 z-[90] flex justify-end"
                  role="dialog"
                  aria-modal="true"
                  aria-label={isAr ? 'قائمة المنصة' : 'Platform Menu'}
                >
                  {/* Soft backdrop scrim */}
                  <div
                    aria-hidden="true"
                    onClick={() => setMainMenuOpen(false)}
                    className="agq-scrim-in fixed inset-0 bg-black/40 backdrop-blur-[2px]"
                  />

                  {/* Architectural Slide-Over Command Drawer */}
                  <div
                    ref={drawerPanelRef}
                    className={`${isAr ? 'agq-drawer-in-rtl' : 'agq-drawer-in-ltr'} relative z-10 flex h-full w-full max-w-[376px] flex-col border-s border-[var(--agq-border-strong)] bg-[var(--agq-card)] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-2xl`}
                  >
                    {/* 1) Clean Drawer Brand & Close Header */}
                    <div className="flex shrink-0 items-center justify-between gap-3 px-4 pt-3.5 pb-3">
                      <div className="flex min-w-0 items-center gap-2.5" dir="ltr">
                        <BrandMark size={24} framed={false} />
                        <div className="flex min-w-0 flex-col">
                          <span className="flex items-center gap-1 font-latin text-[11px] font-bold uppercase tracking-[0.18em] leading-none">
                            <span className="text-[var(--agq-ink)]">ALI</span>
                            <span className="h-[3px] w-[3px] rotate-45 bg-[var(--agq-gold)] shrink-0" aria-hidden="true" />
                            <span className="text-[var(--agq-gold)]">SNIPER</span>
                          </span>
                          <span className="mt-1 flex items-center gap-1.5 font-mono text-[10.5px] leading-none text-[var(--agq-muted)] tabular-nums">
                            <span>XAU/USD</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-bold text-[var(--agq-ink)]">{formatPrice(livePrice, symbol)}</span>
                            {livePrice !== null && (
                              <span
                                className={`font-bold ${
                                  changePct >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                                }`}
                              >
                                {changePct >= 0 ? '+' : ''}
                                {changePct.toFixed(2)}%
                              </span>
                            )}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setMainMenuOpen(false)}
                        aria-label={isAr ? 'إغلاق القائمة' : 'Close menu'}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--agq-muted)] transition-colors hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)] cursor-pointer"
                      >
                        <X className="h-4.5 w-4.5" />
                      </button>
                    </div>

                    {/* 2) Crisp 2-Tab Rail (Navigation | Settings) */}
                    <div
                      role="tablist"
                      aria-label={isAr ? 'أقسام القائمة' : 'Menu Sections'}
                      className="grid shrink-0 grid-cols-2 border-y border-[var(--agq-border-strong)] bg-[var(--agq-card)] px-2"
                    >
                      {(
                        [
                          { id: 'nav', label: isAr ? 'التنقل' : 'Navigate', icon: Compass },
                          { id: 'settings', label: isAr ? 'الإعدادات' : 'Settings', icon: Settings },
                        ] as const
                      ).map((tItem) => {
                        const Icon = tItem.icon;
                        const active = menuTab === tItem.id;
                        return (
                          <button
                            key={tItem.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => setMenuTab(tItem.id)}
                            className={`relative flex h-11 items-center justify-center gap-2 text-[12px] transition-colors whitespace-nowrap cursor-pointer ${
                              active
                                ? 'font-extrabold text-[var(--agq-gold)]'
                                : 'font-semibold text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                            }`}
                          >
                            <Icon className="h-4 w-4 shrink-0" />
                            <span>{tItem.label}</span>
                            {active && (
                              <span className="absolute inset-x-4 bottom-0 h-[2.5px] rounded-t-full bg-[var(--agq-gold)]" />
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {/* 3) Scrollable Body on Quiet Neutral Canvas */}
                    <div className="flex-1 overflow-y-auto overscroll-contain bg-[var(--agq-bg)] px-4 py-4">
                      {menuTab === 'nav' ? (
                        <div className="flex flex-col gap-4">
                          {/* Primary Destinations + Desk Switchboard Card */}
                          <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
                            {/* Top 2 Primary App Views */}
                            <div className="grid grid-cols-2 divide-x divide-[var(--agq-border)] border-b border-[var(--agq-border)]">
                              <button
                                type="button"
                                onClick={() => runMenuAction(() => onChangeTab('terminal'))}
                                className={`flex h-12 items-center justify-center gap-2 px-3 text-[12px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                                  tab === 'terminal'
                                    ? 'bg-[var(--agq-ink)] text-[var(--agq-card)]'
                                    : 'text-[var(--agq-ink)] hover:bg-[var(--agq-surface)]/55'
                                }`}
                              >
                                <TrendingUp className="h-4 w-4 shrink-0" />
                                <span>{isAr ? 'الشارت الحي' : 'Live Chart'}</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => runMenuAction(() => onChangeTab('journal'))}
                                className={`flex h-12 items-center justify-center gap-2 px-3 text-[12px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                                  tab === 'journal'
                                    ? 'bg-[var(--agq-ink)] text-[var(--agq-card)]'
                                    : 'text-[var(--agq-ink)] hover:bg-[var(--agq-surface)]/55'
                                }`}
                              >
                                <BookOpen className="h-4 w-4 shrink-0" />
                                <span>{isAr ? 'السجل' : 'Journal'}</span>
                                <span className="font-mono text-[11px] font-extrabold opacity-75 tabular-nums">
                                  ({journalCount})
                                </span>
                              </button>
                            </div>

                            {/* Unified Desk Workspaces List */}
                            <div className="divide-y divide-[var(--agq-border)]">
                              {[
                                {
                                  id: 'overview' as DeskTab,
                                  title: isAr ? 'مركز البيانات والسوق' : 'Market & Data Center',
                                  sub: isAr ? 'السيولة، العمق الحي، والأخبار' : 'Liquidity, L2 depth & macro',
                                  icon: Database,
                                  accent: true,
                                },
                                {
                                  id: 'intel' as DeskTab,
                                  title: isAr ? 'الذكاء والصفقة النشطة' : 'Intelligence & Setup',
                                  sub: isAr ? 'حكم محكمة IFCA وحارس المخاطر' : 'IFCA Court & risk guard',
                                  icon: Sparkles,
                                  accent: false,
                                },
                                {
                                  id: 'perf' as DeskTab,
                                  title: isAr ? 'الباكتيست والمعايرة' : 'Backtest & Calibration',
                                  sub: isAr ? 'تحقق 1m، DSR، واختبار السبريد' : '1m audit, DSR & spread stress',
                                  icon: BarChart3,
                                  accent: false,
                                },
                                {
                                  id: 'layers' as DeskTab,
                                  title: isAr ? 'طبقات ومؤشرات الشارت' : 'Chart Overlays & Layers',
                                  sub: isAr ? 'OB / FVG / OTE / الجلسات / CVD' : 'OB / FVG / OTE / Sessions / CVD',
                                  icon: Layers,
                                  accent: false,
                                },
                              ].map((row) => {
                                const Icon = row.icon;
                                return (
                                  <button
                                    key={row.id}
                                    type="button"
                                    onClick={() =>
                                      runMenuAction(() => {
                                        if (tab !== 'terminal') onChangeTab('terminal');
                                        onOpenDesk(row.id);
                                      })
                                    }
                                    className="group flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/50 cursor-pointer"
                                  >
                                    <div className="flex min-w-0 items-center gap-3">
                                      <Icon
                                        className={`h-4 w-4 shrink-0 ${
                                          row.accent
                                            ? 'text-[var(--agq-gold)]'
                                            : 'text-[var(--agq-muted)] group-hover:text-[var(--agq-gold)]'
                                        }`}
                                      />
                                      <div className="flex min-w-0 flex-col">
                                        <span className="truncate text-[12px] font-bold text-[var(--agq-ink)]">
                                          {row.title}
                                        </span>
                                        <span className="mt-0.5 truncate text-[10.5px] text-[var(--agq-muted)]">
                                          {row.sub}
                                        </span>
                                      </div>
                                    </div>
                                    <NavArrow className="h-4 w-4 shrink-0 text-[var(--agq-subtle)] transition-colors group-hover:text-[var(--agq-ink)]" />
                                  </button>
                                );
                              })}
                            </div>
                          </section>

                          {/* Quick Timeframe Pad (4x2) */}
                          {tab === 'terminal' && (
                            <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
                              <div className="flex items-center justify-between border-b border-[var(--agq-border)] px-4 py-2.5">
                                <h3 className="text-[12px] font-extrabold text-[var(--agq-ink)]">
                                  {isAr ? 'الإطار الزمني' : 'Timeframe'}
                                </h3>
                                <span
                                  dir="ltr"
                                  className="font-mono text-[11px] font-extrabold text-[var(--agq-gold)] tabular-nums"
                                >
                                  {interval.toUpperCase()}
                                </span>
                              </div>
                              <div className="grid grid-cols-4 divide-x divide-y divide-[var(--agq-border)]" dir="ltr">
                                {allTimeframes.map((iv) => {
                                  const active = interval === iv;
                                  return (
                                    <button
                                      key={iv}
                                      type="button"
                                      onClick={() => runMenuAction(() => onChangeInterval(iv))}
                                      className={`flex h-11 items-center justify-center font-mono text-[11.5px] transition-colors whitespace-nowrap cursor-pointer ${
                                        active
                                          ? 'bg-[var(--agq-ink)] font-extrabold text-[var(--agq-card)]'
                                          : 'font-bold text-[var(--agq-muted)] hover:bg-[var(--agq-surface)]/55 hover:text-[var(--agq-ink)]'
                                      }`}
                                    >
                                      {iv.toUpperCase()}
                                    </button>
                                  );
                                })}
                              </div>
                            </section>
                          )}

                          {/* Chart Hardware Controls & Side Panel */}
                          {tab === 'terminal' && (
                            <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
                              <div className="grid grid-cols-4 divide-x divide-[var(--agq-border)] border-b border-[var(--agq-border)]">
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
                                      onClick={() => runMenuAction(act.onClick)}
                                      className="flex h-13 flex-col items-center justify-center gap-1 text-[10.5px] font-bold text-[var(--agq-muted)] transition-colors hover:bg-[var(--agq-surface)]/55 hover:text-[var(--agq-ink)] whitespace-nowrap cursor-pointer"
                                    >
                                      <Icon className={`h-4 w-4 shrink-0 ${act.spin ? 'animate-spin text-[var(--agq-gold)]' : ''}`} />
                                      <span>{act.label}</span>
                                    </button>
                                  );
                                })}
                              </div>

                              <button
                                type="button"
                                onClick={() => runMenuAction(onToggleDesk)}
                                className="flex min-h-[48px] w-full items-center justify-between px-4 py-2.5 text-[12px] font-bold text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-surface)]/50 cursor-pointer"
                              >
                                <span className="flex min-w-0 items-center gap-2.5">
                                  {deskOpen ? (
                                    <PanelRightClose className="h-4 w-4 shrink-0 text-[var(--agq-gold)]" />
                                  ) : (
                                    <PanelRightOpen className="h-4 w-4 shrink-0 text-[var(--agq-muted)]" />
                                  )}
                                  <span className="truncate">
                                    {deskOpen
                                      ? isAr
                                        ? 'إخفاء مكتب الذكاء'
                                        : 'Hide Intelligence Desk'
                                      : isAr
                                        ? 'إظهار مكتب الذكاء'
                                        : 'Show Intelligence Desk'}
                                  </span>
                                </span>
                                <span className="font-mono text-[10.5px] font-bold text-[var(--agq-muted)]">
                                  {deskOpen ? (isAr ? 'مفتوح' : 'Open') : isAr ? 'مخفي' : 'Hidden'}
                                </span>
                              </button>
                            </section>
                          )}
                        </div>
                      ) : (
                        <Suspense fallback={null}>
                          <MenuSettingsPanel
                            settings={settings}
                            onUpdateSettings={onUpdateSettings}
                            engineMode={engineMode}
                            onToggleEngineMode={onToggleEngineMode}
                            soundAlerts={soundAlerts}
                            onToggleSound={onToggleSound}
                            theme={theme}
                            onToggleTheme={onToggleTheme}
                            lang={lang}
                            onToggleLang={onToggleLang}
                            autoSyncEnabled={autoSyncEnabled}
                            onToggleAutoSync={onToggleAutoSync}
                          />
                        </Suspense>
                      )}
                    </div>

                    {/* 4) Compact Single-Row Quick Controls Footer */}
                    <div className="grid shrink-0 grid-cols-4 divide-x divide-[var(--agq-border)] border-t border-[var(--agq-border-strong)] bg-[var(--agq-card)]">
                      <button
                        type="button"
                        onClick={onToggleEngineMode}
                        className="flex h-12 flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-bold text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-surface)]/55 whitespace-nowrap cursor-pointer"
                        title={isAr ? 'تبديل وضع المحرك' : 'Toggle Engine Mode'}
                      >
                        <Scale className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
                        <span className="font-mono text-[9.5px]">
                          {engineMode === 'IFCA' ? 'IFCA' : isAr ? 'أساسي' : 'Base'}
                          {ifcaCounts ? ` ${ifcaCounts.approved}/${ifcaCounts.total}` : ''}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={onToggleSound}
                        className="flex h-12 flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-bold text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-surface)]/55 whitespace-nowrap cursor-pointer"
                        title={isAr ? 'تبديل الصوت' : 'Toggle Sound'}
                      >
                        {soundAlerts ? (
                          <Volume2 className="h-3.5 w-3.5 text-[var(--agq-bull)]" />
                        ) : (
                          <VolumeX className="h-3.5 w-3.5 text-[var(--agq-muted)]" />
                        )}
                        <span>{soundAlerts ? (isAr ? 'مفعّل' : 'Sound') : isAr ? 'صامت' : 'Muted'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={onToggleTheme}
                        className="flex h-12 flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-bold text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-surface)]/55 whitespace-nowrap cursor-pointer"
                        title={isAr ? 'تبديل المظهر' : 'Toggle Theme'}
                      >
                        {theme === 'light' ? (
                          <Moon className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
                        ) : (
                          <Sun className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
                        )}
                        <span>{theme === 'light' ? (isAr ? 'ليلي' : 'Dark') : isAr ? 'نهاري' : 'Light'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={onToggleLang}
                        className="flex h-12 flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-bold text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-surface)]/55 whitespace-nowrap cursor-pointer"
                        title={isAr ? 'تغيير اللغة' : 'Switch Language'}
                      >
                        <Globe className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
                        <span>{isAr ? 'English' : 'العربية'}</span>
                      </button>
                    </div>
                  </div>
                </div>,
                document.body,
              )}
          </div>
        </div>
      </div>
    </header>
  );
});
