import {
  BarChart3,
  BookOpen,
  ChevronDown,
  Maximize2,
  Moon,
  PanelRight,
  Sun,
  TrendingUp,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Translations } from '../i18n/translations';
import { formatPrice } from '../quant/format';
import type { ResolvedTradeOutcome } from '../quant/tradeMap';
import type {
  ActiveTab,
  Language,
  MarketSymbol,
  QuantSignal,
  Timeframe,
} from '../quant/types';
import { TIMEFRAMES } from '../services/marketClient';
import { BrandMark } from './BrandMark';
import { ForexSessionBadge } from './ForexSessionBadge';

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
  onOpenDesk: () => void;
  t: Translations;
  lang: Language;
}

export function AppHeader({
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
  t,
  lang,
}: AppHeaderProps) {
  const [tfMenuOpen, setTfMenuOpen] = useState(false);
  const tfMenuRef = useRef<HTMLDivElement | null>(null);
  const prevPriceRef = useRef<number | null>(null);
  const [tickDir, setTickDir] = useState<'up' | 'down' | null>(null);

  useEffect(() => {
    if (livePrice === null) {
      prevPriceRef.current = null;
      return;
    }
    const prev = prevPriceRef.current;
    prevPriceRef.current = livePrice;
    if (prev === null || livePrice === prev) return;
    setTickDir(livePrice > prev ? 'up' : 'down');
    const timer = window.setTimeout(() => setTickDir(null), 450);
    return () => window.clearTimeout(timer);
  }, [livePrice]);

  useEffect(() => {
    if (!tfMenuOpen) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (tfMenuRef.current && !tfMenuRef.current.contains(e.target as Node)) {
        setTfMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTfMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [tfMenuOpen]);

  const navItems: Array<{ key: ActiveTab; label: string; icon: typeof TrendingUp }> = [
    { key: 'terminal', label: t.navTerminal, icon: TrendingUp },
    { key: 'backtest', label: t.navBacktest, icon: BarChart3 },
    { key: 'journal', label: t.navJournal, icon: BookOpen },
  ];

  const sigIsLong = selectedSignal ? selectedSignal.direction === 'BOTTOM_LONG' : true;

  return (
    <header className="sticky top-0 z-40 shrink-0 border-b border-[var(--agq-border)] bg-[var(--agq-bg)]/95 pt-[env(safe-area-inset-top)] backdrop-blur">
      <div className="grid h-12 grid-cols-[1fr_auto_1fr] items-center gap-1.5 px-2 sm:gap-2 sm:px-3 md:h-13.5 md:px-4">
        {/* Start Zone: Brand Mark (+ Desktop Nav inline on lg+) */}
        <div className="flex items-center justify-self-start gap-3 lg:gap-5 min-w-0">
          <button
            type="button"
            onClick={() => onChangeTab('terminal')}
            className="flex items-center gap-1 sm:gap-2 cursor-pointer shrink-0"
            dir="ltr"
            aria-label="ALI QUANT"
          >
            <BrandMark size={26} />
            <div className="flex flex-col leading-none sm:flex-row sm:items-baseline sm:gap-1 font-mono text-[9.5px] sm:text-xs font-bold tracking-wide">
              <span className="text-[var(--agq-ink)]">ALI</span>
              <span className="text-[var(--agq-gold)]">QUANT</span>
            </div>
          </button>

          {/* Desktop Navigation Links beside Brand */}
          <nav className="hidden lg:flex items-center gap-4 text-xs font-semibold">
            {navItems.map((item) => {
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onChangeTab(item.key)}
                  className={`relative py-3.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'text-[var(--agq-gold)]' : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[var(--agq-gold)]" />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Center Zone: Elevated Price Counter + Forex Session Timing Badge */}
        <div
          dir="ltr"
          className={`flex items-center justify-self-center gap-1.5 sm:gap-2 rounded-xl border px-2 py-1 sm:px-3 sm:py-1.5 shadow-xs backdrop-blur-sm transition-colors duration-300 motion-reduce:transition-none ${
            tickDir === 'up'
              ? 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)]'
              : tickDir === 'down'
                ? 'border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)]'
                : 'border-[var(--agq-border-strong)] bg-[var(--agq-card)]/95'
          }`}
        >
          <ForexSessionBadge lang={lang} />
          <span className="hidden md:inline font-mono text-[10.5px] font-bold tracking-wide text-[var(--agq-muted)]">
            {symbol}
          </span>
          <span
            className={`font-mono text-[11.5px] sm:text-[13px] font-bold leading-none tabular-nums transition-colors duration-200 motion-reduce:transition-none ${
              tickDir === 'up'
                ? 'text-[var(--agq-bull)]'
                : tickDir === 'down'
                  ? 'text-[var(--agq-bear)]'
                  : changePct >= 0
                    ? 'text-[var(--agq-bull)]'
                    : 'text-[var(--agq-bear)]'
            }`}
          >
            {formatPrice(livePrice, symbol)}
          </span>
          <span
            className={`hidden md:inline font-mono text-[10px] font-semibold tabular-nums ${
              changePct >= 0 ? 'text-[var(--agq-bull)]/85' : 'text-[var(--agq-bear)]/85'
            }`}
          >
            {changePct >= 0 ? '+' : ''}
            {changePct.toFixed(2)}%
          </span>
        </div>

        {/* Right Action Controls: Compact TF Selector + Setup Chip + Theme + Fullscreen + Menu */}
        <div className="flex items-center justify-self-end gap-1 sm:gap-1.5 shrink-0">
          {tab === 'terminal' && (
            <>
              {/* Compact Timeframe Dropdown (mobile/tablet/laptop < xl) */}
              <div ref={tfMenuRef} className="relative xl:hidden">
                <button
                  type="button"
                  onClick={() => setTfMenuOpen((v) => !v)}
                  aria-haspopup="listbox"
                  aria-expanded={tfMenuOpen}
                  aria-label={lang === 'ar' ? 'الإطار الزمني' : 'Timeframe'}
                  className={`relative flex h-7.5 sm:h-8 md:h-9 items-center gap-0.5 rounded-lg sm:rounded-xl border px-1.5 sm:px-2 font-mono text-[10.5px] sm:text-[11px] font-bold transition-colors whitespace-nowrap before:absolute before:-inset-1.5 before:content-[''] sm:before:hidden cursor-pointer ${
                    tfMenuOpen
                      ? 'border-[var(--agq-gold)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                      : 'border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[var(--agq-ink)] hover:border-[var(--agq-gold)]'
                  }`}
                >
                  <span>{interval.toUpperCase()}</span>
                  <ChevronDown
                    className={`h-3 w-3 opacity-75 transition-transform ${tfMenuOpen ? 'rotate-180' : ''}`}
                  />
                </button>

                {tfMenuOpen && (
                  <div
                    role="listbox"
                    aria-label={lang === 'ar' ? 'اختر الإطار الزمني' : 'Select Timeframe'}
                    className="absolute top-full end-0 z-50 mt-1.5 flex min-w-[92px] flex-col gap-0.5 rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] p-1 shadow-xl"
                  >
                    {TIMEFRAMES.map((iv) => {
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
                          className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 font-mono text-[11px] font-bold transition-colors cursor-pointer ${
                            active
                              ? 'bg-[var(--agq-gold)] text-white'
                              : 'text-[var(--agq-ink)] hover:bg-[var(--agq-card-soft)]'
                          }`}
                        >
                          <span>{iv.toUpperCase()}</span>
                          {active && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Inline Timeframe Pills (xl+ wide desktops, single row) */}
              <div className="hidden xl:flex items-center gap-0.5 rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-surface)] p-0.5">
                {TIMEFRAMES.map((iv) => (
                  <button
                    key={iv}
                    type="button"
                    onClick={() => onChangeInterval(iv)}
                    className={`rounded-lg px-2 py-1 font-mono text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      interval === iv
                        ? 'bg-[var(--agq-card)] text-[var(--agq-ink)] shadow-xs font-bold'
                        : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                    }`}
                  >
                    {iv.toUpperCase()}
                  </button>
                ))}
              </div>

              {/* Active/Closed Setup Chip inline on sm+ */}
              {selectedSignal && (
                <button
                  type="button"
                  onClick={onOpenDesk}
                  dir="ltr"
                  className={`hidden sm:inline-flex h-8 md:h-9 shrink-0 items-center gap-1 rounded-full border px-2.5 font-mono text-[11px] font-bold tabular-nums transition-colors cursor-pointer ${
                    selectedTradeClosed
                      ? selectedOutcome?.isWin
                        ? 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                        : selectedOutcome?.exitReason === 'BE'
                          ? 'border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[var(--agq-muted)]'
                          : 'border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]'
                      : sigIsLong
                        ? 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                        : 'border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      selectedTradeClosed
                        ? selectedOutcome?.isWin
                          ? 'bg-[var(--agq-bull)]'
                          : selectedOutcome?.exitReason === 'BE'
                            ? 'bg-[var(--agq-muted)]'
                            : 'bg-[var(--agq-bear)]'
                        : sigIsLong ? 'bg-[var(--agq-bull)]' : 'bg-[var(--agq-bear)]'
                    }`}
                  />
                  <span>{sigIsLong ? 'B1 ↑' : 'S1 ↓'}</span>
                  <span>
                    {selectedTradeClosed
                      ? `${selectedTradeStatus} ${selectedTradeRLabel}`
                      : `LIVE ${selectedTradeRLabel}`}
                  </span>
                </button>
              )}
            </>
          )}

          {/* Dark / Light Theme Toggle at the top of the chart */}
          <button
            type="button"
            onClick={onToggleTheme}
            className="relative flex h-7.5 w-7.5 sm:h-8 sm:w-8 md:h-9 md:w-9 items-center justify-center rounded-lg sm:rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[var(--agq-ink)] transition-colors hover:border-[var(--agq-gold)] before:absolute before:-inset-1.5 before:content-[''] sm:before:hidden cursor-pointer"
            aria-label={theme === 'light' ? (lang === 'ar' ? 'الوضع الليلي' : 'Dark Mode') : (lang === 'ar' ? 'الوضع النهاري' : 'Light Mode')}
            title={theme === 'light' ? (lang === 'ar' ? 'الوضع الليلي' : 'Dark Mode') : (lang === 'ar' ? 'الوضع النهاري' : 'Light Mode')}
          >
            {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
          </button>

          {/* Chart Fullscreen Toggle at the top of the chart */}
          {tab === 'terminal' && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              className="hidden sm:flex h-8 w-8 md:h-9 md:w-9 items-center justify-center rounded-lg sm:rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[var(--agq-ink)] transition-colors hover:border-[var(--agq-gold)] cursor-pointer"
              aria-label={lang === 'ar' ? 'ملء الشاشة' : 'Fullscreen'}
              title={lang === 'ar' ? 'ملء الشاشة للشارت' : 'Chart Fullscreen'}
            >
              <Maximize2 className="h-4 w-4" />
            </button>
          )}

          {/* Single Unified Intelligence Desk / Return to Chart Button */}
          <button
            type="button"
            onClick={onToggleDesk}
            className={`relative flex h-7.5 w-7.5 sm:h-8 sm:w-8 md:h-9 md:w-9 items-center justify-center rounded-lg sm:rounded-xl border transition-colors before:absolute before:-inset-1.5 before:content-[''] sm:before:hidden cursor-pointer ${
              deskOpen
                ? 'border-[var(--agq-gold)] bg-[var(--agq-gold)] text-white'
                : tab !== 'terminal'
                  ? 'border-[var(--agq-gold)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                  : 'border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[var(--agq-ink)] hover:border-[var(--agq-gold)]'
            }`}
            aria-label={
              tab !== 'terminal'
                ? lang === 'ar'
                  ? 'العودة إلى الشارت'
                  : 'Back to Chart'
                : lang === 'ar'
                  ? 'مكتب الذكاء'
                  : 'Intelligence Desk'
            }
            title={
              tab !== 'terminal'
                ? lang === 'ar'
                  ? 'العودة إلى الشارت'
                  : 'Back to Chart'
                : lang === 'ar'
                  ? 'مكتب الذكاء'
                  : 'Intelligence Desk'
            }
          >
            <PanelRight className="h-4 w-4" />
            {selectedSignal && !deskOpen && tab === 'terminal' && (
              <span className="absolute -top-0.5 -end-0.5 h-2 w-2 rounded-full bg-[var(--agq-gold)] ring-2 ring-[var(--agq-bg)]" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
