import {
  BarChart3,
  BookOpen,
  ChevronDown,
  Crosshair,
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

interface AppHeaderProps {
  tab: ActiveTab;
  onChangeTab: (tab: ActiveTab) => void;
  symbol: MarketSymbol;
  onChangeSymbol: (symbol: MarketSymbol) => void;
  interval: Timeframe;
  onChangeInterval: (interval: Timeframe) => void;
  livePrice: number | null;
  changePct: number;
  isLive: boolean;
  wsConnected: boolean;
  selectedSignal: QuantSignal | null;
  selectedOutcome: ResolvedTradeOutcome | null;
  selectedTradeClosed: boolean;
  selectedTradeStatus: string;
  selectedTradeRLabel: string;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenRadar: () => void;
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
  onChangeSymbol,
  interval,
  onChangeInterval,
  livePrice,
  changePct,
  isLive,
  wsConnected,
  selectedSignal,
  selectedOutcome,
  selectedTradeClosed,
  selectedTradeStatus,
  selectedTradeRLabel,
  theme,
  onToggleTheme,
  onOpenRadar,
  onToggleFullscreen,
  deskOpen,
  onToggleDesk,
  onOpenDesk,
  t,
  lang,
}: AppHeaderProps) {
  const [tfMenuOpen, setTfMenuOpen] = useState(false);
  const tfMenuRef = useRef<HTMLDivElement | null>(null);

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
      <div className="flex h-11.5 items-center justify-between gap-1.5 px-2.5 sm:px-3 md:h-13 md:px-4">
        {/* Brand Mark + Live Asset Quote */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 min-w-0" dir="ltr">
          <button
            type="button"
            onClick={() => onChangeTab('terminal')}
            className="cursor-pointer shrink-0"
            aria-label="ALI QUANT"
          >
            <BrandMark size={30} />
          </button>
          <div className="flex flex-col leading-tight min-w-0">
            <div className="flex items-baseline gap-1 font-mono text-[11px] sm:text-xs font-bold tracking-wide">
              <span className="text-[var(--agq-ink)]">ALI</span>
              <span className="text-[var(--agq-gold)]">QUANT</span>
            </div>
            <div className="flex items-center gap-1 font-mono text-[10px] sm:text-[11px] tabular-nums">
              <span
                className={`h-1.5 w-1.5 sm:h-2 sm:w-2 rounded-full shrink-0 ${
                  isLive ? 'bg-[var(--agq-bull)]' : 'bg-[var(--agq-gold)]'
                }`}
                title={isLive ? (wsConnected ? t.wsLive : t.pollingLive) : t.offlineSnapshot}
              />
              <span className="hidden md:inline font-semibold text-[var(--agq-muted)]">{symbol}</span>
              <span
                className={`font-bold ${
                  changePct >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                }`}
              >
                {formatPrice(livePrice, symbol)}
              </span>
            </div>
          </div>
        </div>

        {/* Center Desktop Navigation Links */}
        <nav className="hidden lg:flex items-center gap-5 text-xs font-semibold">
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

        {/* Right Action Controls: Compact TF Selector + XAU|BTC + Setup Chip + Theme + Desk + Menu */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {tab === 'terminal' && (
            <>
              {/* Compact Timeframe Dropdown (lg..xl; phones use bottom one-thumb TF bar) */}
              <div ref={tfMenuRef} className="relative hidden lg:block xl:hidden">
                <button
                  type="button"
                  onClick={() => setTfMenuOpen((v) => !v)}
                  aria-haspopup="listbox"
                  aria-expanded={tfMenuOpen}
                  aria-label={lang === 'ar' ? 'الإطار الزمني' : 'Timeframe'}
                  className={`flex h-8 md:h-9 items-center gap-0.5 rounded-lg sm:rounded-xl border px-2 font-mono text-[11px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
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

              {/* Active/Closed Setup Pill inline on sm+ */}
              {selectedSignal && (
                <button
                  type="button"
                  onClick={onOpenDesk}
                  dir="ltr"
                  className={`hidden sm:inline-flex h-8 md:h-9 shrink-0 items-center gap-1 rounded-full border px-2.5 font-mono text-[11px] font-bold tabular-nums cursor-pointer ${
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

          <div className="flex items-center rounded-lg sm:rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-surface)] p-0.5" dir="ltr">
            {(['XAUUSD', 'BTCUSD'] as MarketSymbol[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onChangeSymbol(s)}
                className={`rounded-md sm:rounded-lg px-1.5 py-1 sm:px-2.5 sm:py-1.5 font-mono text-[10px] sm:text-[11px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                  symbol === s
                    ? 'bg-[var(--agq-gold)] text-white shadow-sm'
                    : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                }`}
              >
                {s === 'XAUUSD' ? 'XAU' : 'BTC'}
              </button>
            ))}
          </div>

          {/* Dark / Light Theme Toggle at the top of the chart */}
          <button
            type="button"
            onClick={onToggleTheme}
            className="flex h-8 w-8 md:h-9 md:w-9 items-center justify-center rounded-lg sm:rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[var(--agq-ink)] hover:border-[var(--agq-gold)] cursor-pointer"
            aria-label={theme === 'light' ? (lang === 'ar' ? 'الوضع الليلي' : 'Dark Mode') : (lang === 'ar' ? 'الوضع النهاري' : 'Light Mode')}
            title={theme === 'light' ? (lang === 'ar' ? 'الوضع الليلي' : 'Dark Mode') : (lang === 'ar' ? 'الوضع النهاري' : 'Light Mode')}
          >
            {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
          </button>

          {/* Radar Expand Button at the top of the chart (lg+; mobile has quick button in bottom bar) */}
          <button
            type="button"
            onClick={onOpenRadar}
            className="hidden lg:flex h-8 w-8 md:h-9 md:w-9 items-center justify-center rounded-lg sm:rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[var(--agq-ink)] hover:border-[var(--agq-gold)] cursor-pointer"
            aria-label={t.radarTitle}
            title={t.radarTitle}
          >
            <Crosshair className="h-4 w-4 text-[var(--agq-gold)]" />
          </button>

          {/* Chart Fullscreen Toggle at the top of the chart */}
          {tab === 'terminal' && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              className="hidden sm:flex h-8 w-8 md:h-9 md:w-9 items-center justify-center rounded-lg sm:rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[var(--agq-ink)] hover:border-[var(--agq-gold)] cursor-pointer"
              aria-label={lang === 'ar' ? 'ملء الشاشة' : 'Fullscreen'}
              title={lang === 'ar' ? 'ملء الشاشة للشارت' : 'Chart Fullscreen'}
            >
              <Maximize2 className="h-4 w-4" />
            </button>
          )}

          {/* Single Unified Intelligence Desk Button (all pages, language, layers, risk) */}
          <button
            type="button"
            onClick={onToggleDesk}
            className={`relative flex h-8 w-8 md:h-9 md:w-9 items-center justify-center rounded-lg sm:rounded-xl border transition-colors cursor-pointer ${
              deskOpen
                ? 'border-[var(--agq-gold)] bg-[var(--agq-gold)] text-white'
                : 'border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[var(--agq-ink)] hover:border-[var(--agq-gold)]'
            }`}
            aria-label={lang === 'ar' ? 'مكتب الذكاء' : 'Intelligence Desk'}
            title={lang === 'ar' ? 'مكتب الذكاء' : 'Intelligence Desk'}
          >
            <PanelRight className="h-4 w-4" />
            {selectedSignal && !deskOpen && (
              <span className="absolute -top-0.5 -end-0.5 h-2 w-2 rounded-full bg-[var(--agq-gold)] ring-2 ring-[var(--agq-bg)]" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
