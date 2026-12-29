import {
  BookOpen,
  Check,
  ChevronDown,
  Maximize2,
  Moon,
  PanelRight,
  Sun,
  TrendingUp,
} from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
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
    const timer = window.setTimeout(() => setTickDir(null), 200);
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

  const navItems: Array<{ key: ActiveTab; label: string }> = [
    { key: 'terminal', label: t.navTerminal },
    { key: 'journal', label: t.navJournal },
  ];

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

  const deskButtonActive = deskOpen || tab !== 'terminal';
  const deskButtonLabel =
    tab !== 'terminal'
      ? lang === 'ar'
        ? 'الشارت'
        : 'Chart'
      : lang === 'ar'
        ? 'المكتب'
        : 'Desk';
  const deskButtonAriaLabel =
    tab !== 'terminal'
      ? lang === 'ar'
        ? 'العودة إلى الشارت'
        : 'Back to Chart'
      : lang === 'ar'
        ? 'مكتب الذكاء'
        : 'Intelligence Desk';

  return (
    <header className="sticky top-0 z-40 shrink-0 border-b border-[var(--agq-border)] bg-[var(--agq-bg)]/95 pt-[env(safe-area-inset-top)] backdrop-blur-md">
      {/* Subtle architectural gold hairline across the top bezel */}
      <div
        aria-hidden="true"
        className="pointer-events-none h-[1.5px] w-full bg-gradient-to-r from-transparent via-[var(--agq-gold)]/45 to-transparent"
      />

      <div className="flex h-12 md:h-[52px] items-center justify-between gap-1.5 sm:gap-4 px-2.5 sm:px-5 md:grid md:grid-cols-[1fr_auto_1fr] md:gap-6">
        {/* Zone 1: Brand Lockup & Primary Navigation */}
        <div className="flex h-full items-center justify-self-start gap-3 lg:gap-5 min-w-0">
          <button
            type="button"
            onClick={() => onChangeTab('terminal')}
            className="group flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            dir="ltr"
            aria-label="ALI QUANT"
          >
            <BrandMark size={19} framed={false} />
            <span className="font-mono text-[10.5px] sm:text-[13px] font-bold tracking-[0.07em] sm:tracking-[0.11em] leading-none">
              <span className="text-[var(--agq-ink)]">ALI</span>{' '}
              <span className="text-[var(--agq-gold)] transition-opacity duration-150 group-hover:opacity-80">
                QUANT
              </span>
            </span>
          </button>

          <span className="hidden md:block h-4 w-px bg-[var(--agq-border-strong)] shrink-0" aria-hidden="true" />

          <nav className="hidden md:flex h-full items-center gap-5 text-[12px]" aria-label={lang === 'ar' ? 'التنقل الرئيسي' : 'Primary navigation'}>
            {navItems.map((item) => {
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onChangeTab(item.key)}
                  className={`relative flex h-full items-center transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'font-semibold text-[var(--agq-ink)]'
                      : 'font-medium text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                  }`}
                >
                  <span>{item.label}</span>
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--agq-gold)]"
                    />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Zone 2: Unboxed Live XAU/USD Telemetry & Session Strip */}
        <div
          dir="ltr"
          className="flex h-full items-center justify-self-center gap-1.5 sm:gap-2.5 whitespace-nowrap"
        >
          <ForexSessionBadge lang={lang} />

          <span className="h-3.5 w-px bg-[var(--agq-border-strong)] shrink-0" aria-hidden="true" />

          <span className="hidden sm:inline font-mono text-[10.5px] font-semibold tracking-[0.08em] text-[var(--agq-muted)]">
            {symbol === 'XAUUSD' ? 'XAU/USD' : symbol}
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
              <span className="hidden lg:inline h-3.5 w-px bg-[var(--agq-border-strong)] shrink-0" aria-hidden="true" />
              <button
                type="button"
                onClick={onOpenDesk}
                className={`hidden lg:inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 font-mono text-[10.5px] font-semibold tabular-nums transition-colors duration-150 hover:bg-[var(--agq-surface)] cursor-pointer ${setupToneClass}`}
                title={lang === 'ar' ? 'فتح تفاصيل الصفقة في المكتب' : 'Open setup in Desk'}
              >
                <span className="font-bold">{sigIsLong ? 'B1 ↑' : 'S1 ↓'}</span>
                <span className="opacity-85">
                  {selectedTradeClosed
                    ? `${selectedTradeStatus} ${selectedTradeRLabel}`
                    : `LIVE ${selectedTradeRLabel}`}
                </span>
              </button>
            </>
          )}
        </div>

        {/* Zone 3: Unified Workspace Controls */}
        <div className="flex items-center justify-self-end gap-1 sm:gap-2 shrink-0">
          {tab === 'terminal' && (
            <>
              {/* Compact Timeframe Selector (< xl) */}
              <div ref={tfMenuRef} className="relative xl:hidden">
                <button
                  type="button"
                  onClick={() => setTfMenuOpen((v) => !v)}
                  aria-haspopup="listbox"
                  aria-expanded={tfMenuOpen}
                  aria-label={lang === 'ar' ? 'الإطار الزمني' : 'Timeframe'}
                  className={`relative flex h-8 items-center gap-0.5 sm:gap-1 rounded-lg px-1.5 sm:px-2.5 font-mono text-[10.5px] sm:text-[11px] font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 before:absolute before:-inset-1 before:content-[''] sm:before:hidden cursor-pointer ${
                    tfMenuOpen
                      ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                      : 'bg-[var(--agq-surface)]/80 text-[var(--agq-ink)] hover:bg-[var(--agq-surface)]'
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
                    aria-label={lang === 'ar' ? 'اختر الإطار الزمني' : 'Select Timeframe'}
                    className="agq-panel-in agq-popover-shadow absolute top-full end-0 z-50 mt-1.5 flex min-w-[104px] flex-col gap-0.5 rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)]/98 p-1 backdrop-blur-md"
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
                          className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 font-mono text-[11px] font-semibold transition-colors cursor-pointer ${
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
                )}
              </div>

              {/* Segmented Timeframe Rail (xl+) */}
              <div className="hidden xl:flex h-8 items-center gap-0.5 rounded-lg bg-[var(--agq-surface)]/80 p-0.5">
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

          {/* Mobile quick Journal switcher when on terminal (< md) */}
          {tab === 'terminal' && (
            <button
              type="button"
              onClick={() => onChangeTab('journal')}
              className="relative flex md:hidden h-8 w-7 sm:w-8 items-center justify-center rounded-lg text-[var(--agq-muted)] transition-colors duration-150 hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)] before:absolute before:-inset-1 before:content-[''] sm:before:hidden cursor-pointer"
              aria-label={t.navJournal}
              title={t.navJournal}
            >
              <BookOpen className="h-[14px] w-[14px] sm:h-[15px] sm:w-[15px]" />
            </button>
          )}

          <span className="hidden sm:block h-4 w-px bg-[var(--agq-border)] shrink-0" aria-hidden="true" />

          {/* Clean Unboxed Utility Actions */}
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={onToggleTheme}
              className="relative flex h-8 w-7 sm:w-8 items-center justify-center rounded-lg text-[var(--agq-muted)] transition-colors duration-150 hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)] before:absolute before:-inset-1 before:content-[''] sm:before:hidden cursor-pointer"
              aria-label={theme === 'light' ? (lang === 'ar' ? 'الوضع الليلي' : 'Dark Mode') : (lang === 'ar' ? 'الوضع النهاري' : 'Light Mode')}
              title={theme === 'light' ? (lang === 'ar' ? 'الوضع الليلي' : 'Dark Mode') : (lang === 'ar' ? 'الوضع النهاري' : 'Light Mode')}
            >
              {theme === 'light' ? <Moon className="h-[14px] w-[14px] sm:h-[15px] sm:w-[15px]" /> : <Sun className="h-[14px] w-[14px] sm:h-[15px] sm:w-[15px]" />}
            </button>

            {tab === 'terminal' && (
              <button
                type="button"
                onClick={onToggleFullscreen}
                className="hidden sm:flex h-8 w-8 items-center justify-center rounded-lg text-[var(--agq-muted)] transition-colors duration-150 hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)] cursor-pointer"
                aria-label={lang === 'ar' ? 'ملء الشاشة' : 'Fullscreen'}
                title={lang === 'ar' ? 'ملء الشاشة للشارت' : 'Chart Fullscreen'}
              >
                <Maximize2 className="h-[14px] w-[14px]" />
              </button>
            )}
          </div>

          {/* Primary Workspace Action: Intelligence Desk / Return to Chart */}
          <button
            type="button"
            onClick={onToggleDesk}
            className={`relative flex h-8 items-center justify-center gap-1.5 rounded-lg border px-2 sm:px-2.5 md:px-3 text-[11.5px] font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 before:absolute before:-inset-1 before:content-[''] sm:before:hidden cursor-pointer ${
              deskButtonActive
                ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                : 'border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[var(--agq-ink)] hover:border-[var(--agq-gold-border)] hover:text-[var(--agq-gold)]'
            }`}
            aria-label={deskButtonAriaLabel}
            title={deskButtonAriaLabel}
          >
            {tab !== 'terminal' ? (
              <TrendingUp className="h-[14px] w-[14px] shrink-0" />
            ) : (
              <PanelRight className="h-[14px] w-[14px] shrink-0" />
            )}
            <span className="hidden md:inline">{deskButtonLabel}</span>
          </button>
        </div>
      </div>
    </header>
  );
});
