import {
  Activity,
  BarChart3,
  BookmarkPlus,
  BookOpen,
  Check,
  Crosshair,
  Eye,
  EyeOff,
  Layers,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { MacroPayload } from '../../shared/macroData';
import type { AutoTickBacktestState } from '../hooks/useAutoTickBacktest';
import type { Translations } from '../i18n/translations';
import { formatPrice } from '../quant/format';
import { isTerminalJournalStatus } from '../quant/journalStatus';
import type {
  ActiveTab,
  AnalysisSnapshot,
  BacktestResult,
  EngineMode,
  EngineSettings,
  JournalEntry,
  Language,
  MarketDepthSnapshot,
  MarketSymbol,
  MarketTapeSnapshot,
  QuantSignal,
} from '../quant/types';
import type { UnifiedBrainSummary } from '../quant/unifiedBrain';
import { BrandMark } from './BrandMark';
import { PWAInstallButton } from './PWAInstallButton';
import type { ChartOverlays } from './TradingChart';
import type { DeepTrainingInfo } from './desk/DeepTrainingCard';
import { DeskIntelTab } from './desk/DeskIntelTab';
import { DeskJournalTab } from './desk/DeskJournalTab';
import { DeskLayersTab } from './desk/DeskLayersTab';
import { DeskOverviewTab } from './desk/DeskOverviewTab';
import { DeskPerfTab } from './desk/DeskPerfTab';
import type { FeedConnectionInfo } from './desk/FeedConnectionCard';

export type DeskTab = 'overview' | 'intel' | 'journal' | 'perf' | 'layers';

interface IntelligenceDeskProps {
  open: boolean;
  onClose: () => void;
  symbol: MarketSymbol;
  livePrice: number | null;
  depth?: MarketDepthSnapshot | null;
  tape?: MarketTapeSnapshot | null;
  snapshot: AnalysisSnapshot | null;
  backtest: BacktestResult | null;
  signal: QuantSignal | null;
  onSelectSignal: (sig: QuantSignal) => void;
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  overlays: ChartOverlays;
  onToggleOverlay: (key: keyof ChartOverlays) => void;
  onApplyOverlayPreset?: (next: ChartOverlays) => void;
  onAutoFit: () => void;
  onJumpLatest: () => void;
  onRefresh: () => void;
  onToggleFullscreen: () => void;
  loading: boolean;
  activeTab: ActiveTab;
  onNavigateTab: (tab: ActiveTab) => void;
  onSaveToJournal: (sig: QuantSignal, positionUnits: number, riskUsd: number) => void;
  journal?: JournalEntry[];
  onUpdateJournal?: (id: string, patch: Partial<JournalEntry>) => void;
  onDeleteJournal?: (id: string) => void;
  autoSyncEnabled?: boolean;
  onToggleAutoSync?: () => void;
  autoSyncBusy?: boolean;
  onToggleLang: () => void;
  engineMode?: EngineMode;
  onToggleEngineMode?: () => void;
  ifcaCounts?: { approved: number; total: number } | null;
  ifcaPersonalStats?: { scars: number; wins: number } | null;
  unifiedBrain?: UnifiedBrainSummary | null;
  macro?: MacroPayload | null;
  connectionInfo?: FeedConnectionInfo | null;
  trainingInfo?: DeepTrainingInfo | null;
  autoBacktest?: AutoTickBacktestState | null;
  isOverlayMode?: boolean;
  requestedDeskTab?: { tab: DeskTab; nonce: number } | null;
  t: Translations;
  lang: Language;
}

export function IntelligenceDesk({
  open,
  onClose,
  symbol,
  livePrice,
  depth = null,
  tape = null,
  snapshot,
  backtest,
  signal,
  onSelectSignal,
  settings,
  onUpdateSettings,
  overlays,
  onToggleOverlay,
  onApplyOverlayPreset,
  onAutoFit,
  onJumpLatest,
  onRefresh,
  onToggleFullscreen,
  loading,
  activeTab,
  onNavigateTab,
  onSaveToJournal,
  journal = [],
  onUpdateJournal,
  onDeleteJournal,
  autoSyncEnabled = true,
  onToggleAutoSync,
  autoSyncBusy = false,
  engineMode = 'IFCA',
  ifcaPersonalStats = null,
  unifiedBrain = null,
  macro = null,
  connectionInfo = null,
  trainingInfo = null,
  autoBacktest = null,
  isOverlayMode = false,
  requestedDeskTab = null,
  t,
  lang,
}: IntelligenceDeskProps) {
  const [deskTab, setDeskTab] = useState<DeskTab>('overview');
  const [savedId, setSavedId] = useState<string | null>(null);

  useEffect(() => {
    if (requestedDeskTab) {
      setDeskTab(requestedDeskTab.tab);
    }
  }, [requestedDeskTab]);

  const journalStats = useMemo(() => {
    const active = journal.filter((e) => e.status === 'PLANNED' || e.status === 'OPEN');
    const closed = journal.filter((e) => isTerminalJournalStatus(e.status));
    const wins = closed.filter((e) => e.status === 'WIN');
    const netR = closed.reduce((acc, e) => acc + (e.realizedR ?? 0), 0);
    const winRate = closed.length > 0 ? (wins.length / closed.length) * 100 : 0;
    return {
      total: journal.length,
      activeCount: active.length,
      closedCount: closed.length,
      netR,
      winRate,
    };
  }, [journal]);

  if (!open) return null;

  const isAr = lang === 'ar';

  const ifcaMult =
    engineMode === 'IFCA' && signal?.ifca && signal.ifca.sizeMultiplier > 0
      ? signal.ifca.sizeMultiplier
      : 1;
  const effectiveMult =
    engineMode === 'IFCA' && unifiedBrain && unifiedBrain.unifiedSizeMultiplier > 0
      ? unifiedBrain.unifiedSizeMultiplier
      : ifcaMult;
  const riskUsd = settings.accountBalance * (settings.riskPerTradePct / 100) * effectiveMult;
  const stopDist = signal ? signal.riskAmount : 0;
  const units = stopDist > 0 ? riskUsd / stopDist : 0;

  const handleSave = () => {
    if (!signal) return;
    onSaveToJournal(signal, units, riskUsd);
    setSavedId(signal.id);
    window.setTimeout(() => setSavedId(null), 2000);
  };

  const handleNavClick = (target: ActiveTab) => {
    onNavigateTab(target);
    if (target !== 'terminal' || (typeof window !== 'undefined' && window.innerWidth < 1024)) {
      onClose();
    }
  };

  const tabItems: Array<{
    key: DeskTab;
    label: string;
    icon: typeof Crosshair;
    dot?: boolean;
    badge?: number;
  }> = [
    { key: 'overview', label: isAr ? 'السوق' : 'Pulse', icon: Activity },
    { key: 'intel', label: isAr ? 'الذكاء' : 'Intel', icon: Sparkles, dot: Boolean(signal) },
    {
      key: 'journal',
      label: isAr ? 'السجل' : 'Journal',
      icon: BookOpen,
      badge: journalStats.activeCount > 0 ? journalStats.activeCount : undefined,
    },
    { key: 'perf', label: isAr ? 'الأداء' : 'Perf', icon: BarChart3 },
    { key: 'layers', label: isAr ? 'الطبقات' : 'Layers', icon: Layers },
  ];

  const asideLayoutClass = isOverlayMode
    ? 'agq-panel-in agq-shadow fixed inset-x-0 bottom-0 z-50 flex max-h-[86dvh] flex-col rounded-t-2xl border-t border-[var(--agq-border-strong)] bg-[var(--agq-card)] pb-[env(safe-area-inset-bottom)] lg:inset-x-auto lg:end-0 lg:top-0 lg:bottom-0 lg:h-full lg:max-h-none lg:w-[400px] lg:rounded-none lg:border-t-0 lg:border-s lg:pb-0'
    : 'agq-shadow fixed inset-x-0 bottom-0 z-40 flex max-h-[84dvh] flex-col rounded-t-2xl border-t border-[var(--agq-border-strong)] bg-[var(--agq-card)] pb-[env(safe-area-inset-bottom)] lg:static lg:z-auto lg:h-full lg:max-h-none lg:w-[400px] lg:shrink-0 lg:rounded-none lg:border-t-0 lg:border-s lg:border-[var(--agq-border-strong)] lg:pb-0 lg:shadow-none';

  return (
    <>
      <button
        type="button"
        aria-label="Close Intelligence Desk"
        onClick={onClose}
        className={`fixed inset-0 bg-black/45 backdrop-blur-[2px] cursor-pointer transition-opacity ${
          isOverlayMode ? 'z-40' : 'z-30 lg:hidden'
        }`}
      />

      <aside className={asideLayoutClass} aria-label={isAr ? 'مكتب الذكاء' : 'Intelligence Desk'}>
        {/* Mobile Sheet Grabber */}
        <div className="flex shrink-0 justify-center pt-2 pb-0.5 lg:hidden">
          <span className="h-1 w-10 rounded-full bg-[var(--agq-border-strong)]" />
        </div>

        {/* 1) CLEAN 2-ZONE SHEET HEADER */}
        <div className="shrink-0 px-4 pt-2.5 pb-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <BrandMark size={24} framed={false} />
              <div className="flex min-w-0 flex-col">
                <h2 className="text-[14px] font-extrabold leading-tight tracking-tight text-[var(--agq-ink)] whitespace-nowrap">
                  {isAr ? 'مكتب الذكاء' : 'Intelligence Desk'}
                </h2>
                <div
                  className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-none text-[var(--agq-muted)]"
                  dir="ltr"
                >
                  <span className="font-mono font-semibold">XAU/USD</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono font-extrabold tabular-nums text-[var(--agq-gold)] whitespace-nowrap">
                    {formatPrice(livePrice, symbol)}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => onToggleOverlay('signals')}
                className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors cursor-pointer ${
                  overlays.signals
                    ? 'text-[var(--agq-muted)] hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)]'
                    : 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                }`}
                title={t.signalsOverlay}
                aria-label={t.signalsOverlay}
              >
                {overlays.signals ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--agq-muted)] transition-colors hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)] cursor-pointer"
                aria-label="Close"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>
          </div>

          {activeTab !== 'terminal' && (
            <div className="mt-3">
              <button
                type="button"
                onClick={() => handleNavClick('terminal')}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[var(--agq-gold-soft)] text-[12px] font-bold text-[var(--agq-gold)] transition-opacity hover:opacity-90 cursor-pointer"
              >
                <TrendingUp className="h-4 w-4" />
                <span>{isAr ? 'العودة إلى الشارت الحي' : 'Return to Live Chart'}</span>
              </button>
            </div>
          )}
        </div>

        {/* 2) CRISP 5-TAB NAVIGATION RAIL */}
        <div
          role="tablist"
          aria-label={isAr ? 'أقسام مكتب الذكاء' : 'Desk Sections'}
          className="grid shrink-0 grid-cols-5 border-y border-[var(--agq-border-strong)] bg-[var(--agq-card)] px-1"
        >
          {tabItems.map((item) => {
            const Icon = item.icon;
            const active = deskTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setDeskTab(item.key)}
                className={`relative flex min-h-[50px] flex-col items-center justify-center gap-1 px-1 py-2 text-[10.5px] transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'font-extrabold text-[var(--agq-gold)]'
                    : 'font-semibold text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                }`}
              >
                <span className="relative flex items-center justify-center">
                  <Icon className="h-[16px] w-[16px]" />
                  {item.dot && !active && (
                    <span className="absolute -top-0.5 -end-1.5 h-1.5 w-1.5 rounded-full bg-[var(--agq-gold)]" />
                  )}
                  {item.badge !== undefined && (
                    <span className="absolute -top-1 -end-3 font-mono text-[9.5px] font-extrabold leading-none text-[var(--agq-gold)] tabular-nums">
                      {item.badge}
                    </span>
                  )}
                </span>
                <span className="max-w-full truncate">{item.label}</span>
                {active && (
                  <span className="absolute inset-x-3 bottom-0 h-[2.5px] rounded-t-full bg-[var(--agq-gold)]" />
                )}
              </button>
            );
          })}
        </div>

        {/* 3) MODULAR SCROLLABLE CONTENT CANVAS */}
        <div className="flex-1 overflow-y-auto overscroll-contain bg-[var(--agq-bg)] px-4 py-4">
          {deskTab === 'overview' && (
            <DeskOverviewTab
              symbol={symbol}
              depth={depth}
              tape={tape}
              snapshot={snapshot}
              signal={signal}
              overlays={overlays}
              onToggleOverlay={onToggleOverlay}
              onAutoFit={onAutoFit}
              onJumpLatest={onJumpLatest}
              onRefresh={onRefresh}
              onToggleFullscreen={onToggleFullscreen}
              loading={loading}
              onOpenIntel={() => setDeskTab('intel')}
              macro={macro}
              connectionInfo={connectionInfo}
              trainingInfo={trainingInfo}
              autoBacktest={autoBacktest}
              t={t}
              lang={lang}
            />
          )}

          {deskTab === 'intel' && (
            <DeskIntelTab
              symbol={symbol}
              snapshot={snapshot}
              signal={signal}
              onSelectSignal={onSelectSignal}
              ifcaPersonalStats={ifcaPersonalStats}
              unifiedBrain={unifiedBrain}
              t={t}
              lang={lang}
            />
          )}

          {deskTab === 'journal' && (
            <DeskJournalTab
              journal={journal}
              journalStats={journalStats}
              signal={signal}
              onSave={handleSave}
              onUpdateJournal={onUpdateJournal}
              onDeleteJournal={onDeleteJournal}
              autoSyncEnabled={autoSyncEnabled}
              onToggleAutoSync={onToggleAutoSync}
              autoSyncBusy={autoSyncBusy}
              unifiedBrain={unifiedBrain}
              t={t}
              lang={lang}
            />
          )}

          {deskTab === 'perf' && (
            <DeskPerfTab
              backtest={backtest}
              settings={settings}
              onUpdateSettings={onUpdateSettings}
              t={t}
              lang={lang}
            />
          )}

          {deskTab === 'layers' && (
            <DeskLayersTab
              overlays={overlays}
              onToggleOverlay={onToggleOverlay}
              onApplyOverlayPreset={onApplyOverlayPreset}
              lang={lang}
            />
          )}
        </div>

        {/* 4) HIGH-CONTRAST STICKY ACTION FOOTER */}
        <div className="shrink-0 border-t border-[var(--agq-border-strong)] bg-[var(--agq-card)] px-4 py-3">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleSave}
              disabled={!signal}
              className={`flex h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-[12px] font-bold transition-opacity whitespace-nowrap ${
                signal
                  ? 'bg-[var(--agq-ink)] text-[var(--agq-card)] hover:opacity-90 cursor-pointer'
                  : 'border border-[var(--agq-border)] bg-[var(--agq-surface)] text-[var(--agq-muted)] cursor-not-allowed'
              }`}
            >
              {savedId === signal?.id ? (
                <Check className="h-4 w-4 shrink-0" />
              ) : (
                <BookmarkPlus className="h-4 w-4 shrink-0" />
              )}
              <span className="truncate">
                {savedId === signal?.id ? t.savedToast : t.saveToJournal}
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleNavClick(activeTab === 'journal' ? 'terminal' : 'journal')}
              className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] px-3 text-[12px] font-bold text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-surface)] whitespace-nowrap cursor-pointer"
            >
              {activeTab === 'journal' ? (
                <TrendingUp className="h-4 w-4 shrink-0 text-[var(--agq-gold)]" />
              ) : (
                <BookOpen className="h-4 w-4 shrink-0 text-[var(--agq-gold)]" />
              )}
              <span className="truncate">
                {activeTab === 'journal'
                  ? isAr
                    ? 'العودة للشارت'
                    : 'Back to Chart'
                  : isAr
                    ? `السجل (${journalStats.total})`
                    : `Journal (${journalStats.total})`}
              </span>
            </button>
          </div>

          <div className="mt-2 empty:mt-0">
            <PWAInstallButton lang={lang} />
          </div>

          <div className="mt-2.5 hidden items-center justify-between gap-2 text-[9.5px] text-[var(--agq-subtle)] lg:flex">
            {[
              { k: '1–8', l: isAr ? 'فريم' : 'TF' },
              { k: 'D', l: isAr ? 'المكتب' : 'Desk' },
              { k: 'R', l: isAr ? 'ملاءمة' : 'Fit' },
              { k: 'J', l: isAr ? 'الأحدث' : 'Live' },
              { k: 'F', l: isAr ? 'تكبير' : 'Full' },
              { k: 'T', l: isAr ? 'مظهر' : 'Theme' },
            ].map((s) => (
              <span key={s.k} className="inline-flex items-center gap-1">
                <kbd
                  dir="ltr"
                  className="rounded border border-[var(--agq-border)] bg-[var(--agq-surface)] px-1 py-px font-mono text-[8.5px] font-semibold text-[var(--agq-muted)]"
                >
                  {s.k}
                </kbd>
                <span>{s.l}</span>
              </span>
            ))}
          </div>
        </div>
      </aside>
    </>
  );
}
