import {
  Activity,
  BarChart3,
  BookmarkPlus,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crosshair,
  Eye,
  EyeOff,
  Globe,
  Layers,
  Maximize2,
  Radar,
  RefreshCw,
  Scale,
  Shapes,
  SkipForward,
  Sparkles,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Translations } from '../i18n/translations';
import { formatPrice, formatTimestamp } from '../quant/format';
import { evaluateStatisticalCalibration } from '../quant/calibration';
import {
  detectInstitutionalManipulation,
  type ManipulationStatus,
} from '../quant/manipulation';
import type {
  ActiveTab,
  AnalysisSnapshot,
  BacktestResult,
  EngineMode,
  EngineSettings,
  JournalEntry,
  Language,
  MarketDepthSnapshot,
  MarketRegime,
  MarketSymbol,
  MarketTapeSnapshot,
  QuantSignal,
} from '../quant/types';
import type { UnifiedBrainSummary } from '../quant/unifiedBrain';
import { isAutoJournalId } from '../quant/autoJournal';
import { isTerminalJournalStatus } from '../quant/journalStatus';
import { BrandMark } from './BrandMark';
import { PWAInstallButton } from './PWAInstallButton';
import type { ChartOverlays } from './TradingChart';
import type { MacroPayload } from '../../shared/macroData';
import {
  computeRealSessionMetrics,
  REGIME_KEYS,
  SectionLabel,
  SwitchKnob,
} from './desk/DeskPrimitives';
import { MacroIntelCard } from './desk/MacroIntelCard';
import { FeedConnectionCard, type FeedConnectionInfo } from './desk/FeedConnectionCard';
import { DeepTrainingCard, type DeepTrainingInfo } from './desk/DeepTrainingCard';
import { AutoBacktestCard } from './desk/AutoBacktestCard';
import type { AutoTickBacktestState } from '../hooks/useAutoTickBacktest';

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
  onToggleLang,
  engineMode = 'IFCA',
  onToggleEngineMode,
  ifcaCounts = null,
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
  const [depthView, setDepthView] = useState<'ladder' | 'venues' | 'tape'>('ladder');
  const [journalFilter, setJournalFilter] = useState<'ALL' | 'ACTIVE' | 'CLOSED'>('ALL');
  const [savedId, setSavedId] = useState<string | null>(null);

  useEffect(() => {
    if (requestedDeskTab) {
      setDeskTab(requestedDeskTab.tab);
    }
  }, [requestedDeskTab]);
  const [intelOpen, setIntelOpen] = useState<{
    factors: boolean;
    regime: boolean;
    log: boolean;
    cognitive: boolean;
  }>({
    factors: false,
    regime: false,
    log: false,
    cognitive: false,
  });

  const metrics = useMemo(() => computeRealSessionMetrics(snapshot), [snapshot]);
  const manipulationReport = useMemo(
    () => detectInstitutionalManipulation(snapshot, 10),
    [snapshot?.candles, snapshot?.swings, snapshot?.breaks, snapshot?.atr, snapshot?.rsi],
  );
  const calibrationReport = useMemo(
    () => (open && deskTab === 'perf' && backtest ? evaluateStatisticalCalibration(backtest.trades) : null),
    [open, deskTab, backtest],
  );

  const manipStatusLabel = (status: ManipulationStatus): string => {
    switch (status) {
      case 'POTENTIAL_MANIPULATION':
        return isAr ? 'خداع محتمل' : 'Potential Manipulation';
      case 'DEVELOPING_TRAP':
        return isAr ? 'مصيدة قيد التشكل' : 'Developing Trap';
      case 'LIQUIDITY_SWEEP_DETECTED':
        return isAr ? 'سحب سيولة مرصود' : 'Liquidity Sweep Detected';
      case 'CONFIRMED_TRAP_PATTERN':
        return isAr ? 'نمط مصيدة مؤكد' : 'Confirmed Trap Pattern';
      case 'CONFIRMED_REVERSAL':
        return isAr ? 'انعكاس مؤكد' : 'Confirmed Reversal';
      case 'INVALIDATED_TRAP':
        return isAr ? 'مصيدة مُبطلة' : 'Invalidated Trap';
    }
  };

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
  const DirChevron = isAr ? ChevronLeft : ChevronRight;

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

  const isLong = signal ? signal.direction === 'BOTTOM_LONG' : true;
  const regime = snapshot?.markov.currentRegime ?? 'RANGING';
  const regimeLabel = (r: MarketRegime) =>
    r === 'BULLISH' ? t.regimeBullish : r === 'BEARISH' ? t.regimeBearish : t.regimeRanging;

  const mtfList = snapshot?.mtf?.timeframes.filter((tf) => tf.available) ?? [];
  const handleSave = () => {
    if (!signal) return;
    onSaveToJournal(signal, units, riskUsd);
    setSavedId(signal.id);
    window.setTimeout(() => setSavedId(null), 2000);
  };

  const tabItems: Array<{ key: DeskTab; label: string; icon: typeof Crosshair; dot?: boolean; badge?: number }> = [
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

  type OverlayItem = {
    key: keyof ChartOverlays;
    ar: string;
    en: string;
    descAr: string;
    descEn: string;
    icon: typeof Layers;
    accent: 'gold' | 'bull' | 'info';
    group: 'structure' | 'flow';
  };

  const overlayRows: OverlayItem[] = [
    {
      key: 'zones',
      ar: 'مناطق OB و FVG وهيكل السوق',
      en: 'OB / FVG & CHoCH/BOS',
      descAr: 'الأوردر بلوك والفجوات وكسور الهيكل',
      descEn: 'Core order blocks, gaps & breaks',
      icon: Shapes,
      accent: 'bull',
      group: 'structure',
    },
    {
      key: 'smcFull',
      ar: 'منظومة SMC/ICT الكاملة',
      en: 'Full SMC/ICT Suite',
      descAr: 'بريكر بلوك وسيولة BSL/SSL/EQH/EQL',
      descEn: 'Breakers, liquidity pools & labels',
      icon: Sparkles,
      accent: 'gold',
      group: 'structure',
    },
    {
      key: 'ote',
      ar: 'نطاق التسعير و OTE',
      en: 'Dealing Range & OTE',
      descAr: 'العرض والطلب والتوازن 50% و0.705',
      descEn: 'Premium/discount, EQ 50% & 0.705',
      icon: Crosshair,
      accent: 'gold',
      group: 'structure',
    },
    {
      key: 'signals',
      ar: 'إشارات القمم والقيعان والأهداف',
      en: 'Signals & Entry/SL/TP',
      descAr: 'أيقونات الصفقات ومستويات التنفيذ',
      descEn: 'Signal badges & execution levels',
      icon: Radar,
      accent: 'bull',
      group: 'structure',
    },
    {
      key: 'ema',
      ar: 'المتوسطات المتحركة (EMA)',
      en: 'Moving Averages (EMA)',
      descAr: 'خطوط 21 / 50 / 200 لتأكيد الاتجاه',
      descEn: 'EMA 21 / 50 / 200 trend ribbon',
      icon: TrendingUp,
      accent: 'info',
      group: 'flow',
    },
    {
      key: 'sessions',
      ar: 'جلسات التداول (Killzones)',
      en: 'Session Killzones',
      descAr: 'آسيا ولندن ونيويورك وقمة وقاع آسيا',
      descEn: 'Asia, London, NY & ASH/ASL',
      icon: Clock,
      accent: 'info',
      group: 'flow',
    },
    {
      key: 'cvd',
      ar: 'أعمدة الدلتا (CVD)',
      en: 'Delta Volume Histogram',
      descAr: 'ضغط الشراء والبيع الصافي أسفل السعر',
      descEn: 'Net buy/sell delta histogram',
      icon: BarChart3,
      accent: 'bull',
      group: 'flow',
    },
    {
      key: 'volumeProfile',
      ar: 'البروفايل الحجمي الجانبي',
      en: 'Horizontal Volume Profile',
      descAr: 'توزيع السيولة حسب مستويات السعر',
      descEn: 'Volume distribution by price',
      icon: Activity,
      accent: 'info',
      group: 'flow',
    },
    {
      key: 'radarArcs',
      ar: 'أقواس الرادار المرجعية',
      en: 'Concentric Radar Arcs',
      descAr: 'دوائر تركيز خفيفة خلف الإشارة',
      descEn: 'Subtle arcs around active setup',
      icon: Layers,
      accent: 'gold',
      group: 'flow',
    },
    {
      key: 'sniper',
      ar: 'أيقونة القنص المتحركة (60/30)',
      en: 'Live Sniper Reticle (60/30)',
      descAr: 'مؤشر قنص يمسح آخر 60 شمعة صغيرة أو 30 كبيرة',
      descEn: 'Animated reticle scanning last 60/30 bars',
      icon: Crosshair,
      accent: 'gold',
      group: 'flow',
    },
  ];
  const structureOverlays = overlayRows.filter((r) => r.group === 'structure');
  const flowOverlays = overlayRows.filter((r) => r.group === 'flow');
  const activeOverlayCount = overlayRows.reduce((acc, r) => acc + (overlays[r.key] ? 1 : 0), 0);

  const handleNavClick = (target: ActiveTab) => {
    onNavigateTab(target);
    if (target !== 'terminal' || (typeof window !== 'undefined' && window.innerWidth < 1024)) {
      onClose();
    }
  };

  const asideLayoutClass = isOverlayMode
    ? 'agq-panel-in agq-shadow fixed inset-x-0 bottom-0 z-50 flex max-h-[86dvh] flex-col rounded-t-2xl border-t border-[var(--agq-border-strong)] bg-[var(--agq-card)]/98 backdrop-blur-xl pb-[env(safe-area-inset-bottom)] lg:inset-x-auto lg:end-0 lg:top-0 lg:bottom-0 lg:h-full lg:max-h-none lg:w-[388px] lg:rounded-none lg:border-t-0 lg:border-s lg:pb-0'
    : 'agq-shadow fixed inset-x-0 bottom-0 z-40 flex max-h-[84dvh] flex-col rounded-t-2xl border-t border-[var(--agq-border-strong)] bg-[var(--agq-card)]/98 backdrop-blur-xl pb-[env(safe-area-inset-bottom)] lg:static lg:z-auto lg:h-full lg:max-h-none lg:w-[388px] lg:shrink-0 lg:rounded-none lg:border-t-0 lg:border-s lg:border-[var(--agq-border)] lg:pb-0 lg:shadow-none';

  const renderOverlayList = (items: OverlayItem[]) => (
    <div className="divide-y divide-[var(--agq-border)] overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/30">
      {items.map((row) => {
        const Icon = row.icon;
        const on = overlays[row.key];
        const iconTone = !on
          ? 'bg-[var(--agq-surface)] text-[var(--agq-subtle)]'
          : row.accent === 'bull'
            ? 'bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
            : row.accent === 'info'
              ? 'bg-[var(--agq-info-soft)] text-[var(--agq-info)]'
              : 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]';
        return (
          <button
            key={row.key}
            type="button"
            onClick={() => onToggleOverlay(row.key)}
            className={`flex w-full items-center justify-between gap-3 px-3 py-2.5 text-start transition-colors hover:bg-[var(--agq-surface)]/65 cursor-pointer ${
              on ? '' : 'opacity-65 hover:opacity-100'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className={`flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded-lg transition-colors ${iconTone}`}
              >
                <Icon className="h-3.5 w-3.5" />
              </span>
              <div className="flex flex-col min-w-0">
                <span className="text-[11.5px] font-semibold text-[var(--agq-ink)] truncate">
                  {isAr ? row.ar : row.en}
                </span>
                <span className="text-[10px] text-[var(--agq-muted)] truncate">
                  {isAr ? row.descAr : row.descEn}
                </span>
              </div>
            </div>
            <SwitchKnob on={on} />
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      <button
        type="button"
        aria-label="Close Intelligence Desk"
        onClick={onClose}
        className={`fixed inset-0 bg-black/40 backdrop-blur-[2px] cursor-pointer transition-opacity ${
          isOverlayMode ? 'z-40' : 'z-30 lg:hidden'
        }`}
      />

      <aside
        className={asideLayoutClass}
        aria-label={isAr ? 'مكتب الذكاء' : 'Intelligence Desk'}
      >
        {/* Mobile Sheet Grabber */}
        <div className="flex shrink-0 justify-center pt-2 pb-0.5 lg:hidden">
          <span className="h-1 w-9 rounded-full bg-[var(--agq-border-strong)]" />
        </div>

        {/* 1) COMPACT COMMAND HEADER */}
        <div className="shrink-0 px-4 pt-2.5 pb-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <BrandMark size={22} framed={false} />
              <div className="flex items-baseline gap-2 min-w-0">
                <h2 className="text-[13px] font-bold tracking-tight text-[var(--agq-ink)] whitespace-nowrap">
                  {isAr ? 'مكتب الذكاء' : 'Intelligence'}
                </h2>
                <span
                  dir="ltr"
                  className="font-mono text-[10.5px] font-semibold tabular-nums text-[var(--agq-gold)] truncate"
                >
                  {formatPrice(livePrice, symbol)}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              {onToggleEngineMode && (
                <button
                  type="button"
                  onClick={onToggleEngineMode}
                  className={`flex h-7.5 items-center gap-1 rounded-lg border px-2 font-mono text-[10px] font-semibold transition-colors cursor-pointer ${
                    engineMode === 'IFCA'
                      ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                      : 'border-transparent text-[var(--agq-muted)] hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)]'
                  }`}
                  title={
                    isAr ? 'تبديل محرك الشارت (IFCA / الأساسي)' : 'Switch Chart Engine (IFCA / Baseline)'
                  }
                >
                  <Scale className="h-3 w-3" />
                  <span>{engineMode === 'IFCA' ? 'IFCA' : isAr ? 'أساسي' : 'BASE'}</span>
                  {ifcaCounts && (
                    <span className="tabular-nums opacity-75">
                      {engineMode === 'IFCA'
                        ? `${ifcaCounts.approved}/${ifcaCounts.total}`
                        : `${ifcaCounts.total}`}
                    </span>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={onToggleLang}
                className="flex h-7.5 items-center gap-1 rounded-lg px-2 text-[10.5px] font-semibold text-[var(--agq-muted)] transition-colors hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)] cursor-pointer"
                aria-label="Language"
                title={isAr ? 'تغيير اللغة' : 'Switch Language'}
              >
                <Globe className="h-3.5 w-3.5" />
                <span>{t.langSwitch}</span>
              </button>
              <button
                type="button"
                onClick={() => onToggleOverlay('signals')}
                className={`flex h-7.5 w-7.5 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                  overlays.signals
                    ? 'text-[var(--agq-muted)] hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)]'
                    : 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                }`}
                title={t.signalsOverlay}
                aria-label={t.signalsOverlay}
              >
                {overlays.signals ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="flex h-7.5 w-7.5 items-center justify-center rounded-lg text-[var(--agq-muted)] transition-colors hover:bg-[var(--agq-bear-soft)] hover:text-[var(--agq-bear)] cursor-pointer"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {activeTab !== 'terminal' && (
            <div className="mt-2">
              <button
                type="button"
                onClick={() => handleNavClick('terminal')}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] py-1.5 text-[11px] font-semibold text-[var(--agq-gold)] transition-opacity hover:opacity-90 cursor-pointer"
              >
                <TrendingUp className="h-3.5 w-3.5" />
                <span>{isAr ? 'العودة إلى الشارت الحي' : 'Return to Live Chart'}</span>
              </button>
            </div>
          )}
        </div>

        {/* 2) CLEAN 5-TAB HORIZONTAL UNDERLINE RAIL */}
        <div
          role="tablist"
          aria-label={isAr ? 'أقسام مكتب الذكاء' : 'Desk Sections'}
          className="grid shrink-0 grid-cols-5 border-y border-[var(--agq-border)] bg-[var(--agq-surface)]/25 px-1.5"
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
                className={`relative flex flex-col items-center justify-center gap-1 py-2 text-[10px] transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'font-bold text-[var(--agq-gold)]'
                    : 'font-medium text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                }`}
              >
                <span className="relative flex items-center justify-center">
                  <Icon className="h-3.5 w-3.5" />
                  {item.dot && !active && (
                    <span className="absolute -top-0.5 -end-1.5 h-1.5 w-1.5 rounded-full bg-[var(--agq-gold)]" />
                  )}
                  {item.badge !== undefined && (
                    <span className="absolute -top-1 -end-2.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-[var(--agq-gold)] px-1 font-mono text-[8px] font-bold leading-none text-white">
                      {item.badge}
                    </span>
                  )}
                </span>
                <span className="truncate max-w-full px-0.5">{item.label}</span>
                {active && (
                  <span className="absolute inset-x-2 bottom-0 h-[1.5px] bg-[var(--agq-gold)]" />
                )}
              </button>
            );
          })}
        </div>

        {/* 3) SCROLLABLE CONTENT CANVAS */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-3.5">
          {/* TAB 1: MARKET PULSE */}
          {deskTab === 'overview' && (
            <div className="flex flex-col gap-4">
              {/* Interactive Active Setup Banner */}
              <button
                type="button"
                onClick={() => setDeskTab('intel')}
                className={`group flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-start transition-colors cursor-pointer ${
                  !signal
                    ? 'border-[var(--agq-border)] bg-[var(--agq-surface)]/45 hover:border-[var(--agq-border-strong)]'
                    : isLong
                      ? 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)]/55 hover:bg-[var(--agq-bull-soft)]/80'
                      : 'border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)]/55 hover:bg-[var(--agq-bear-soft)]/80'
                }`}
              >
                <div className="flex flex-col min-w-0">
                  <span className="text-[10px] font-medium text-[var(--agq-muted)]">
                    {isAr ? 'الإشارة النشطة' : 'Active Setup'}
                  </span>
                  <div className="mt-0.5 flex items-baseline gap-2">
                    <span
                      className={`font-mono text-[13px] font-bold tracking-tight ${
                        !signal
                          ? 'text-[var(--agq-subtle)]'
                          : isLong
                            ? 'text-[var(--agq-bull)]'
                            : 'text-[var(--agq-bear)]'
                      }`}
                    >
                      {signal ? (isLong ? 'B1 · BUY' : 'S1 · SELL') : '—'}
                    </span>
                    {signal && (
                      <span className="truncate text-[10.5px] font-medium text-[var(--agq-muted)]">
                        {isAr ? signal.patternLabelAr : signal.patternLabelEn}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {signal && (
                    <div className="flex flex-col items-end font-mono leading-tight tabular-nums" dir="ltr">
                      <span className="text-[12.5px] font-bold text-[var(--agq-ink)]">
                        {signal.posterior.toFixed(0)}%
                      </span>
                      <span className="text-[9.5px] font-semibold text-[var(--agq-gold)]">
                        {signal.confluenceCount}/{signal.maxConfluences}
                      </span>
                    </div>
                  )}
                  <DirChevron className="h-4 w-4 text-[var(--agq-subtle)] transition-transform group-hover:text-[var(--agq-ink)]" />
                </div>
              </button>

              {/* Compact Quick Chart Action Rail */}
              <div className="grid grid-cols-5 gap-1">
                {[
                  {
                    label: isAr ? 'ملاءمة' : 'Fit',
                    icon: Crosshair,
                    onClick: onAutoFit,
                    active: false,
                    accent: true,
                  },
                  {
                    label: isAr ? 'دلتا' : 'CVD',
                    icon: Activity,
                    onClick: () => onToggleOverlay('cvd'),
                    active: overlays.cvd,
                    accent: false,
                  },
                  {
                    label: isAr ? 'تحديث' : 'Sync',
                    icon: RefreshCw,
                    onClick: onRefresh,
                    active: false,
                    spin: loading,
                  },
                  {
                    label: isAr ? 'الأحدث' : 'Live',
                    icon: SkipForward,
                    onClick: onJumpLatest,
                    active: false,
                  },
                  {
                    label: isAr ? 'تكبير' : 'Full',
                    icon: Maximize2,
                    onClick: onToggleFullscreen,
                    active: false,
                  },
                ].map((act) => {
                  const Icon = act.icon;
                  return (
                    <button
                      key={act.label}
                      type="button"
                      onClick={act.onClick}
                      className={`flex flex-col items-center justify-center gap-1 rounded-lg py-2 text-[9.5px] font-semibold transition-colors cursor-pointer ${
                        act.active || act.accent
                          ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)] hover:opacity-90'
                          : 'bg-[var(--agq-surface)]/55 text-[var(--agq-muted)] hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)]'
                      }`}
                    >
                      <Icon className={`h-3.5 w-3.5 ${act.spin ? 'animate-spin' : ''}`} />
                      <span>{act.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Market Flow & Session */}
              <section className="flex flex-col gap-2.5 border-t border-[var(--agq-border)] pt-3.5">
                <SectionLabel
                  right={
                    <span
                      className={`text-[11px] font-bold ${
                        regime === 'BULLISH'
                          ? 'text-[var(--agq-bull)]'
                          : regime === 'BEARISH'
                            ? 'text-[var(--agq-bear)]'
                            : 'text-[var(--agq-gold)]'
                      }`}
                    >
                      {regimeLabel(regime)} · {snapshot?.dealingRange.positionPct.toFixed(0) ?? 50}%
                    </span>
                  }
                >
                  {isAr ? 'حالة السوق والتدفق' : 'Market State & Flow'}
                </SectionLabel>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between font-mono text-[10.5px] tabular-nums">
                    <span className="font-semibold text-[var(--agq-bull)]">
                      {isAr ? 'شراء' : 'Buy'} {metrics.buyPct}%
                    </span>
                    <span className="text-[10px] font-sans text-[var(--agq-subtle)]">
                      {isAr ? metrics.sessionAr : metrics.sessionEn}
                    </span>
                    <span className="font-semibold text-[var(--agq-bear)]">
                      {isAr ? 'بيع' : 'Sell'} {metrics.sellPct}%
                    </span>
                  </div>
                  <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--agq-surface)]">
                    <div
                      className="h-full bg-[var(--agq-bull)] transition-all duration-300"
                      style={{ width: `${metrics.buyPct}%` }}
                    />
                    <div
                      className="h-full bg-[var(--agq-bear)] transition-all duration-300"
                      style={{ width: `${metrics.sellPct}%` }}
                    />
                  </div>
                </div>

                {/* Key Daily / Weekly Levels */}
                {snapshot?.keyLevels &&
                  (snapshot.keyLevels.pdh ||
                    snapshot.keyLevels.pdl ||
                    snapshot.keyLevels.pwh ||
                    snapshot.keyLevels.pwl) && (
                    <div
                      dir="ltr"
                      className="grid grid-cols-4 divide-x divide-[var(--agq-border)] rounded-lg border border-[var(--agq-border)] bg-[var(--agq-surface)]/35 font-mono text-[10px] tabular-nums"
                    >
                      {[
                        { k: 'PDH', v: snapshot.keyLevels.pdh, cls: 'text-[var(--agq-bear)]' },
                        { k: 'PDL', v: snapshot.keyLevels.pdl, cls: 'text-[var(--agq-bull)]' },
                        { k: 'PWH', v: snapshot.keyLevels.pwh, cls: 'text-[var(--agq-gold)]' },
                        { k: 'PWL', v: snapshot.keyLevels.pwl, cls: 'text-[var(--agq-gold)]' },
                      ].map((lvl) => (
                        <div key={lvl.k} className="px-1.5 py-1.5 text-center">
                          <div className="text-[8.5px] text-[var(--agq-subtle)]">{lvl.k}</div>
                          <div className={`mt-0.5 font-semibold ${lvl.cls}`}>
                            {lvl.v !== null ? formatPrice(lvl.v, symbol) : '—'}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                {/* Borderless 3×2 Quant Matrix */}
                <div className="grid grid-cols-3 gap-x-2 gap-y-2.5 pt-1 text-center">
                  {[
                    {
                      k: isAr ? 'تدفق الشراء' : 'Buy Flow',
                      v: `${metrics.buyPct}%`,
                      cls: 'text-[var(--agq-bull)]',
                    },
                    {
                      k: 'Delta CVD',
                      v: `${metrics.recentDelta >= 0 ? '+' : ''}${Math.round(metrics.recentDelta).toLocaleString('en-US')}`,
                      cls: metrics.recentDelta >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]',
                    },
                    { k: 'ADX (14)', v: metrics.adx.toFixed(1), cls: 'text-[var(--agq-ink)]' },
                    { k: 'VWAP', v: formatPrice(metrics.vwap, symbol), cls: 'text-[var(--agq-ink)]' },
                    { k: 'POC', v: formatPrice(metrics.poc, symbol), cls: 'text-[var(--agq-gold)]' },
                    { k: 'ATR (14)', v: formatPrice(metrics.atr, symbol), cls: 'text-[var(--agq-ink)]' },
                  ].map((item) => (
                    <div key={item.k}>
                      <div className="text-[9.5px] text-[var(--agq-subtle)]">{item.k}</div>
                      <div className={`mt-0.5 font-mono text-[11.5px] font-bold tabular-nums ${item.cls}`}>
                        {item.v}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Live L2 Order Book & Time & Sales */}
              <section className="flex flex-col gap-2.5 border-t border-[var(--agq-border)] pt-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-col min-w-0">
                    <span className="text-[11px] font-bold text-[var(--agq-ink)]">
                      {isAr ? 'عمق السوق الحي (L2)' : 'Live Order Book'}
                    </span>
                    <span className="font-mono text-[9.5px] tabular-nums text-[var(--agq-subtle)] truncate">
                      {depth
                        ? isAr
                          ? `${depth.venueCount} بورصات · سبريد $${depth.spreadUsd.toFixed(2)}`
                          : `${depth.venueCount} venues · $${depth.spreadUsd.toFixed(2)} spread`
                        : isAr
                          ? 'جارٍ الاتصال...'
                          : 'Connecting...'}
                    </span>
                  </div>
                  <div className="flex items-center gap-0.5 rounded-lg bg-[var(--agq-surface)] p-0.5 shrink-0">
                    {(
                      [
                        { id: 'ladder', label: isAr ? 'السلم' : 'DOM' },
                        { id: 'venues', label: isAr ? 'البورصات' : 'Venues' },
                        { id: 'tape', label: isAr ? 'السجل' : 'Tape' },
                      ] as const
                    ).map((dv) => (
                      <button
                        key={dv.id}
                        type="button"
                        onClick={() => setDepthView(dv.id)}
                        className={`rounded-md px-2 py-1 text-[10px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                          depthView === dv.id
                            ? 'bg-[var(--agq-card)] text-[var(--agq-gold)] font-bold shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                            : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                        }`}
                      >
                        {dv.label}
                      </button>
                    ))}
                  </div>
                </div>

                {depth ? (
                  <>
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center justify-between font-mono text-[10px] tabular-nums">
                        <span className="font-semibold text-[var(--agq-bull)]">
                          {isAr ? 'طلبات' : 'Bid'} {depth.buyPressurePct}% · {depth.totalBidOz.toFixed(0)}oz
                        </span>
                        <span className="font-semibold text-[var(--agq-gold)]">
                          µ {formatPrice(depth.microprice, symbol)}
                        </span>
                        <span className="font-semibold text-[var(--agq-bear)]">
                          {100 - depth.buyPressurePct}% · {depth.totalAskOz.toFixed(0)}oz
                        </span>
                      </div>
                      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--agq-surface)]">
                        <div
                          className="h-full bg-[var(--agq-bull)] transition-all"
                          style={{ width: `${depth.buyPressurePct}%` }}
                        />
                        <div
                          className="h-full bg-[var(--agq-bear)] transition-all"
                          style={{ width: `${100 - depth.buyPressurePct}%` }}
                        />
                      </div>
                    </div>

                    {(depth.bidWall || depth.askWall) && (
                      <div className="grid grid-cols-2 divide-x divide-[var(--agq-border)] rounded-lg border border-[var(--agq-border)] bg-[var(--agq-surface)]/30 font-mono text-[10px] tabular-nums">
                        <div className="px-2.5 py-1.5">
                          <div className="font-sans text-[9px] text-[var(--agq-subtle)]">
                            {isAr ? 'أقوى جدار شراء' : 'Bid Wall'}
                          </div>
                          <div className="mt-0.5 flex items-baseline justify-between gap-1 font-bold text-[var(--agq-bull)]">
                            <span>{depth.bidWall ? formatPrice(depth.bidWall.price, symbol) : '—'}</span>
                            <span className="text-[9px] font-medium">
                              {depth.bidWall ? `${depth.bidWall.qtyOz.toFixed(1)}oz` : ''}
                            </span>
                          </div>
                        </div>
                        <div className="px-2.5 py-1.5">
                          <div className="font-sans text-[9px] text-[var(--agq-subtle)]">
                            {isAr ? 'أقوى جدار بيع' : 'Ask Wall'}
                          </div>
                          <div className="mt-0.5 flex items-baseline justify-between gap-1 font-bold text-[var(--agq-bear)]">
                            <span>{depth.askWall ? formatPrice(depth.askWall.price, symbol) : '—'}</span>
                            <span className="text-[9px] font-medium">
                              {depth.askWall ? `${depth.askWall.qtyOz.toFixed(1)}oz` : ''}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    {depthView === 'ladder' ? (
                      <div
                        dir="ltr"
                        className="overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] font-mono text-[10px] tabular-nums"
                      >
                        <div className="grid grid-cols-[1fr_auto_1fr] border-b border-[var(--agq-border)] bg-[var(--agq-surface)]/45 px-2.5 py-1.5 text-[9px] text-[var(--agq-subtle)]">
                          <span>SIZE (OZ)</span>
                          <span className="text-center">PRICE</span>
                          <span className="text-right">CUM / USD</span>
                        </div>
                        {[...depth.asks.slice(0, 5)].reverse().map((lvl) => (
                          <div
                            key={`ask-${lvl.price}`}
                            className="relative grid grid-cols-[1fr_auto_1fr] items-center px-2.5 py-1"
                          >
                            <div
                              className="pointer-events-none absolute inset-y-0 right-0 bg-[var(--agq-bear)]/11"
                              style={{ width: `${Math.max(4, lvl.depthPct)}%` }}
                            />
                            <span className="relative text-[var(--agq-ink)]">{lvl.qtyOz.toFixed(2)}</span>
                            <span className="relative text-center font-bold text-[var(--agq-bear)]">
                              {formatPrice(lvl.price, symbol)}
                            </span>
                            <span className="relative text-right text-[var(--agq-muted)]">
                              {lvl.cumOz.toFixed(1)} · ${(lvl.usd / 1000).toFixed(0)}k
                            </span>
                          </div>
                        ))}
                        <div className="flex items-center justify-between border-y border-[var(--agq-gold-border)]/70 bg-[var(--agq-gold-soft)]/50 px-2.5 py-1.5 text-[10px] font-bold">
                          <span className="text-[var(--agq-gold)]">
                            MID {formatPrice(depth.midPrice, symbol)}
                          </span>
                          <span className="font-medium text-[var(--agq-muted)]">
                            ${depth.spreadUsd.toFixed(2)} ({depth.spreadBps.toFixed(1)} bps)
                          </span>
                        </div>
                        {depth.bids.slice(0, 5).map((lvl) => (
                          <div
                            key={`bid-${lvl.price}`}
                            className="relative grid grid-cols-[1fr_auto_1fr] items-center px-2.5 py-1"
                          >
                            <div
                              className="pointer-events-none absolute inset-y-0 right-0 bg-[var(--agq-bull)]/11"
                              style={{ width: `${Math.max(4, lvl.depthPct)}%` }}
                            />
                            <span className="relative text-[var(--agq-ink)]">{lvl.qtyOz.toFixed(2)}</span>
                            <span className="relative text-center font-bold text-[var(--agq-bull)]">
                              {formatPrice(lvl.price, symbol)}
                            </span>
                            <span className="relative text-right text-[var(--agq-muted)]">
                              {lvl.cumOz.toFixed(1)} · ${(lvl.usd / 1000).toFixed(0)}k
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : depthView === 'tape' ? (
                      tape && tape.isLive && tape.trades.length > 0 ? (
                        <div className="flex flex-col gap-2">
                          <div className="grid grid-cols-3 divide-x divide-[var(--agq-border)] overflow-hidden rounded-lg border border-[var(--agq-border)] bg-[var(--agq-surface)]/35 text-center font-mono text-[10px] tabular-nums">
                            <div className="py-1.5 px-1">
                              <div className="text-[8.5px] text-[var(--agq-subtle)]">
                                {isAr ? 'دلتا التنفيذ' : 'Tape Δ'}
                              </div>
                              <div
                                className={`font-bold ${tape.deltaPct >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}
                              >
                                {tape.deltaPct >= 0 ? '+' : ''}
                                {tape.deltaPct}%
                              </div>
                            </div>
                            <div className="py-1.5 px-1">
                              <div className="text-[8.5px] text-[var(--agq-subtle)]">VWAP</div>
                              <div className="font-bold text-[var(--agq-gold)]">
                                {formatPrice(tape.vwap, symbol)}
                              </div>
                            </div>
                            <div className="py-1.5 px-1">
                              <div className="text-[8.5px] text-[var(--agq-subtle)]">
                                {isAr ? 'سرعة / حيتان' : 'Vel / Whale'}
                              </div>
                              <div className="font-bold text-[var(--agq-ink)]">
                                {tape.tradeVelocityPerMin.toFixed(0)}/m · {tape.largeTradesCount}
                              </div>
                            </div>
                          </div>

                          <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--agq-surface)]">
                            <div
                              className="h-full bg-[var(--agq-bull)] transition-all"
                              style={{ width: `${tape.buyAggressionPct}%` }}
                            />
                            <div
                              className="h-full bg-[var(--agq-bear)] transition-all"
                              style={{ width: `${100 - tape.buyAggressionPct}%` }}
                            />
                          </div>

                          <div className="max-h-56 overflow-y-auto overflow-x-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)]">
                            <table dir="ltr" className="w-full border-collapse font-mono text-[10px] tabular-nums">
                              <thead className="sticky top-0 bg-[var(--agq-surface)]">
                                <tr className="border-b border-[var(--agq-border)] text-[9px] text-[var(--agq-subtle)]">
                                  <th className="px-2 py-1.5 text-left font-medium">TIME</th>
                                  <th className="px-1.5 py-1.5 text-left font-medium">VENUE</th>
                                  <th className="px-1.5 py-1.5 text-right font-medium">PRICE</th>
                                  <th className="px-2 py-1.5 text-right font-medium">OZ</th>
                                </tr>
                              </thead>
                              <tbody>
                                {tape.trades.slice(0, 24).map((tr) => {
                                  const timeStr = new Date(tr.timeMs).toLocaleTimeString('en-GB', {
                                    hour12: false,
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    second: '2-digit',
                                  });
                                  return (
                                    <tr
                                      key={tr.id}
                                      className={`border-b border-[var(--agq-border)]/45 last:border-b-0 ${
                                        tr.isWhale
                                          ? tr.side === 'BUY'
                                            ? 'bg-[var(--agq-bull-soft)]/60'
                                            : 'bg-[var(--agq-bear-soft)]/60'
                                          : ''
                                      }`}
                                    >
                                      <td className="px-2 py-1 text-left text-[var(--agq-subtle)]">{timeStr}</td>
                                      <td className="px-1.5 py-1 text-left text-[var(--agq-muted)]">
                                        {tr.venue}
                                        {tr.isWhale && (
                                          <span className="ms-1 text-[var(--agq-gold)]">●</span>
                                        )}
                                      </td>
                                      <td
                                        className={`px-1.5 py-1 text-right font-semibold ${
                                          tr.side === 'BUY' ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                                        }`}
                                      >
                                        {tr.price.toFixed(2)}
                                      </td>
                                      <td className="px-2 py-1 text-right text-[var(--agq-ink)]">
                                        {tr.qtyOz.toFixed(2)}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ) : (
                        <div className="h-24 animate-pulse rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/45" />
                      )
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)]">
                        <table dir="ltr" className="w-full border-collapse font-mono text-[10px] tabular-nums">
                          <thead>
                            <tr className="border-b border-[var(--agq-border)] bg-[var(--agq-surface)]/45 text-[9px] text-[var(--agq-subtle)]">
                              <th className="px-2.5 py-1.5 text-left font-medium">VENUE</th>
                              <th className="px-1.5 py-1.5 text-right font-medium">BID / ASK</th>
                              <th className="px-1.5 py-1.5 text-right font-medium">BASIS</th>
                              <th className="px-2.5 py-1.5 text-right font-medium">IMB</th>
                            </tr>
                          </thead>
                          <tbody>
                            {depth.venues.map((v) => (
                              <tr
                                key={v.id}
                                className="border-b border-[var(--agq-border)]/45 last:border-b-0 transition-colors hover:bg-[var(--agq-surface)]/35"
                              >
                                <td className="px-2.5 py-1.5 text-left">
                                  <div className="font-sans font-semibold text-[var(--agq-ink)]">{v.venue}</div>
                                  <div className="text-[9px] text-[var(--agq-subtle)]">{v.pair}</div>
                                </td>
                                <td className="px-1.5 py-1.5 text-right">
                                  <span className="text-[var(--agq-bull)]">{v.bestBid.toFixed(1)}</span>
                                  <span className="text-[var(--agq-subtle)]"> / </span>
                                  <span className="text-[var(--agq-bear)]">{v.bestAsk.toFixed(1)}</span>
                                </td>
                                <td className="px-1.5 py-1.5 text-right text-[var(--agq-muted)]">
                                  {v.basisToSpot >= 0 ? '+' : ''}
                                  {v.basisToSpot.toFixed(1)}
                                </td>
                                <td
                                  className={`px-2.5 py-1.5 text-right font-bold ${
                                    v.imbalance >= 0.08
                                      ? 'text-[var(--agq-bull)]'
                                      : v.imbalance <= -0.08
                                        ? 'text-[var(--agq-bear)]'
                                        : 'text-[var(--agq-muted)]'
                                  }`}
                                >
                                  {v.imbalance >= 0 ? '+' : ''}
                                  {Math.round(v.imbalance * 100)}%
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="h-28 animate-pulse rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/45" />
                )}
              </section>

              {/* Multi-Timeframe Alignment with Mini Position Gauges */}
              <section className="flex flex-col gap-2 border-t border-[var(--agq-border)] pt-3.5">
                <SectionLabel>{t.mtfTitle}</SectionLabel>
                {mtfList.length > 0 ? (
                  <div className="flex flex-col divide-y divide-[var(--agq-border)] rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/25">
                    {mtfList.map((tf) => {
                      const pct = Math.max(4, Math.min(96, tf.rangePositionPct));
                      const tone =
                        tf.bias === 'BULLISH'
                          ? 'text-[var(--agq-bull)]'
                          : tf.bias === 'BEARISH'
                            ? 'text-[var(--agq-bear)]'
                            : 'text-[var(--agq-muted)]';
                      return (
                        <div
                          key={tf.interval}
                          className="grid grid-cols-[44px_1fr_64px_34px] items-center gap-2 px-3 py-2 text-[11px]"
                        >
                          <span className="font-mono font-bold text-[var(--agq-ink)]" dir="ltr">
                            {tf.interval.toUpperCase()}
                          </span>
                          <span className={`truncate font-semibold ${tone}`}>
                            {regimeLabel(tf.bias)}
                          </span>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--agq-surface)]" dir="ltr">
                            <div
                              className={`h-full rounded-full ${
                                tf.bias === 'BULLISH'
                                  ? 'bg-[var(--agq-bull)]'
                                  : tf.bias === 'BEARISH'
                                    ? 'bg-[var(--agq-bear)]'
                                    : 'bg-[var(--agq-gold)]'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-end font-mono text-[10px] tabular-nums text-[var(--agq-muted)]">
                            {tf.rangePositionPct.toFixed(0)}%
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="py-2 text-[11px] text-[var(--agq-muted)]">—</p>
                )}
              </section>

              <MacroIntelCard macro={macro} lang={lang} />
              {connectionInfo && (
                <FeedConnectionCard
                  info={connectionInfo}
                  loading={loading}
                  onRefresh={onRefresh}
                  lang={lang}
                />
              )}
              {trainingInfo && <DeepTrainingCard info={trainingInfo} lang={lang} />}
              {autoBacktest && <AutoBacktestCard state={autoBacktest} lang={lang} />}
            </div>
          )}

          {/* TAB 2: INTELLIGENCE */}
          {deskTab === 'intel' && (
            <div className="flex flex-col gap-3.5 text-xs">
              {/* Institutional Manipulation Detection Card */}
              <div className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/35 p-3.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-bold text-[var(--agq-ink)]">
                    <Radar className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
                    {isAr ? 'كشف الخداع المؤسسي' : 'Institutional Manipulation'}
                  </span>
                  {manipulationReport.latestActive ? (
                    <span
                      className={`font-mono text-[10px] font-bold tabular-nums ${
                        manipulationReport.latestActive.direction === 'BULLISH'
                          ? 'text-[var(--agq-bull)]'
                          : 'text-[var(--agq-bear)]'
                      }`}
                    >
                      {manipulationReport.latestActive.evidenceScore}/100
                    </span>
                  ) : (
                    <span className="font-mono text-[10px] text-[var(--agq-subtle)]">—</span>
                  )}
                </div>

                {manipulationReport.latestActive ? (
                  <div className="mt-2.5 flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span
                        className={`font-bold ${
                          manipulationReport.latestActive.direction === 'BULLISH'
                            ? 'text-[var(--agq-bull)]'
                            : 'text-[var(--agq-bear)]'
                        }`}
                      >
                        {isAr
                          ? manipulationReport.latestActive.labelAr
                          : manipulationReport.latestActive.labelEn}
                      </span>
                      <span className="rounded bg-[var(--agq-gold-soft)] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-[var(--agq-gold)]">
                        {manipStatusLabel(manipulationReport.latestActive.status)}
                      </span>
                    </div>
                    <div
                      dir="ltr"
                      className="grid grid-cols-3 divide-x divide-[var(--agq-border)] overflow-hidden rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card)]/60 text-center font-mono text-[10px] tabular-nums"
                    >
                      <div className="px-1.5 py-1.5">
                        <div className="text-[8.5px] text-[var(--agq-subtle)]">
                          {isAr ? 'المنطقة' : 'ZONE'}
                        </div>
                        <div className="font-semibold text-[var(--agq-ink)]">
                          {formatPrice(manipulationReport.latestActive.priceZone.level, symbol)}
                        </div>
                      </div>
                      <div className="px-1.5 py-1.5">
                        <div className="text-[8.5px] text-[var(--agq-subtle)]">
                          {isAr ? 'التأكيد' : 'CONF'}
                        </div>
                        <div className="font-semibold text-[var(--agq-bull)]">
                          {formatPrice(manipulationReport.latestActive.confirmationLevel, symbol)}
                        </div>
                      </div>
                      <div className="px-1.5 py-1.5">
                        <div className="text-[8.5px] text-[var(--agq-subtle)]">
                          {isAr ? 'الإبطال' : 'INVAL'}
                        </div>
                        <div className="font-semibold text-[var(--agq-bear)]">
                          {formatPrice(manipulationReport.latestActive.invalidationLevel, symbol)}
                        </div>
                      </div>
                    </div>
                    <p className="text-[10px] leading-relaxed text-[var(--agq-muted)]">
                      {isAr
                        ? manipulationReport.latestActive.evidenceAr[0]
                        : manipulationReport.latestActive.evidenceEn[0]}
                    </p>
                  </div>
                ) : (
                  <p className="mt-2 text-[10.5px] text-[var(--agq-muted)]">
                    {isAr ? manipulationReport.summaryAr : manipulationReport.summaryEn}
                  </p>
                )}

                <p className="mt-2 border-t border-[var(--agq-border)]/70 pt-2 text-[9px] leading-relaxed text-[var(--agq-subtle)]">
                  {isAr ? manipulationReport.disclaimerAr : manipulationReport.disclaimerEn}
                </p>
              </div>

              {!signal ? (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
                  <Sparkles className="h-6 w-6 text-[var(--agq-subtle)]" />
                  <p className="text-[11.5px] text-[var(--agq-muted)]">{t.noSignalYet}</p>
                </div>
              ) : (
                <>
                  {/* Signal Blueprint Header */}
                  <div className="overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/35">
                    <div className="p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`font-bold text-[12.5px] ${
                                isLong ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                              }`}
                            >
                              {isLong ? t.bottomLong : t.topShort}
                            </span>
                            <span className="rounded bg-[var(--agq-gold-soft)] px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-[var(--agq-gold)]">
                              {signal.grade}
                            </span>
                            {signal.isForming && (
                              <span
                                className="rounded border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] px-1.5 py-0.5 text-[9px] font-bold text-[var(--agq-gold)]"
                                title={
                                  isAr
                                    ? 'الشمعة لم تُغلق بعد — قد يتغير السعر أو تختفي الإشارة قبل الإغلاق'
                                    : 'Candle has not closed yet — entry or signal may change before close'
                                }
                              >
                                {isAr ? 'قيد التشكّل · انتظر الإغلاق' : 'Forming · Wait Close'}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10.5px] text-[var(--agq-muted)]">
                            <span>{isAr ? signal.patternLabelAr : signal.patternLabelEn}</span>
                            <span>·</span>
                            <span className="font-mono" dir="ltr">
                              Z {signal.zScore >= 0 ? '+' : ''}
                              {signal.zScore.toFixed(2)}
                            </span>
                            <span>·</span>
                            <span className="font-mono" dir="ltr">
                              ADX {signal.adxAtSignal.toFixed(0)}
                            </span>
                            <span>·</span>
                            <span className="font-mono" dir="ltr">
                              {t.closeStrengthLabel} {(signal.closeStrength * 100).toFixed(0)}%
                            </span>
                          </div>
                        </div>
                        <span className="font-mono text-lg font-bold leading-none tabular-nums text-[var(--agq-gold)]">
                          {signal.posterior.toFixed(1)}%
                        </span>
                      </div>
                    </div>

                    <div
                      dir="ltr"
                      className="grid grid-cols-2 divide-x divide-y divide-[var(--agq-border)] border-t border-[var(--agq-border)] bg-[var(--agq-card)]/65 font-mono text-[11px] tabular-nums"
                    >
                      <div className="flex items-center justify-between px-3 py-2">
                        <span className="text-[10px] text-[var(--agq-subtle)]">{t.entry}</span>
                        <strong className="text-[var(--agq-gold)]">{formatPrice(signal.entry, symbol)}</strong>
                      </div>
                      <div className="flex items-center justify-between px-3 py-2">
                        <span className="text-[10px] text-[var(--agq-subtle)]">{t.stopLoss}</span>
                        <strong className="text-[var(--agq-bear)]">{formatPrice(signal.stopLoss, symbol)}</strong>
                      </div>
                      <div className="flex items-center justify-between px-3 py-2">
                        <span className="text-[10px] text-[var(--agq-subtle)]">
                          {t.tp1} ({signal.rr1.toFixed(1)}R)
                        </span>
                        <strong className="text-[var(--agq-bull)]">{formatPrice(signal.tp1, symbol)}</strong>
                      </div>
                      <div className="flex items-center justify-between px-3 py-2">
                        <span className="text-[10px] text-[var(--agq-subtle)]">
                          {t.tp2} ({signal.rr2.toFixed(1)}R)
                        </span>
                        <strong className="text-[var(--agq-bull)]">{formatPrice(signal.tp2, symbol)}</strong>
                      </div>
                    </div>
                  </div>

                  {/* IFCA Causal Court */}
                  {signal.ifca && (
                    <div className="rounded-xl border border-[var(--agq-gold-border)]/75 bg-[var(--agq-gold-soft)]/35 p-3.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-bold text-[var(--agq-ink)]">
                          <Scale className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
                          {isAr ? 'حكم محكمة IFCA' : 'IFCA Court'}
                        </span>
                        <span
                          className={`font-mono text-[10px] font-bold ${
                            signal.ifca.verdict === 'COLLAPSE_CONVICTION'
                              ? 'text-[var(--agq-bull)]'
                              : signal.ifca.verdict === 'CONDITIONAL_STRIKE'
                                ? 'text-[var(--agq-gold)]'
                                : signal.ifca.verdict === 'SCAR_VETO'
                                  ? 'text-[var(--agq-bear)]'
                                  : 'text-[var(--agq-muted)]'
                          }`}
                        >
                          {signal.ifca.verdict === 'COLLAPSE_CONVICTION'
                            ? isAr
                              ? `حسم ${signal.ifca.sizeMultiplier.toFixed(2)}×`
                              : `Conviction ${signal.ifca.sizeMultiplier.toFixed(2)}×`
                            : signal.ifca.verdict === 'CONDITIONAL_STRIKE'
                              ? isAr
                                ? `مشروط ${signal.ifca.sizeMultiplier.toFixed(2)}×`
                                : `Conditional ${signal.ifca.sizeMultiplier.toFixed(2)}×`
                              : signal.ifca.verdict === 'SCAR_VETO'
                                ? isAr
                                  ? 'إسقاط بندبة'
                                  : 'Scar Veto'
                                : isAr
                                  ? 'صمد المدافع'
                                  : 'Hold'}
                        </span>
                      </div>

                      <div className="mt-2.5 flex items-center gap-2 font-mono text-[10px] tabular-nums">
                        <span className="font-semibold text-[var(--agq-bull)]">
                          {isAr ? 'المدّعي' : 'Pros'} {signal.ifca.prosecutorScore.toFixed(0)}
                        </span>
                        <div className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--agq-border)]">
                          <div
                            className="h-full bg-[var(--agq-bull)]"
                            style={{
                              width: `${Math.round((signal.ifca.prosecutorScore / Math.max(1, signal.ifca.prosecutorScore + signal.ifca.defenderScore)) * 100)}%`,
                            }}
                          />
                          <div
                            className="h-full bg-[var(--agq-bear)]/85"
                            style={{
                              width: `${Math.round((signal.ifca.defenderScore / Math.max(1, signal.ifca.prosecutorScore + signal.ifca.defenderScore)) * 100)}%`,
                            }}
                          />
                        </div>
                        <span className="font-semibold text-[var(--agq-bear)]">
                          {isAr ? 'المدافع' : 'Def'} {signal.ifca.defenderScore.toFixed(0)}
                        </span>
                      </div>

                      <div className="mt-2.5 flex items-center justify-between border-y border-[var(--agq-gold-border)]/35 py-1.5 font-mono text-[10px] tabular-nums text-[var(--agq-muted)]">
                        <span>
                          {isAr ? 'الإلزام' : 'Oblig'}{' '}
                          <strong
                            className={
                              signal.ifca.obligationNet >= 0
                                ? 'text-[var(--agq-bull)]'
                                : 'text-[var(--agq-bear)]'
                            }
                          >
                            {signal.ifca.obligationNet >= 0 ? '+' : ''}
                            {signal.ifca.obligationNet.toFixed(2)}
                          </strong>
                        </span>
                        <span>
                          {isAr ? 'الهامش' : 'Margin'}{' '}
                          <strong className="text-[var(--agq-gold)]">
                            {signal.ifca.margin >= 0 ? '+' : ''}
                            {signal.ifca.margin.toFixed(0)}
                          </strong>
                        </span>
                        <span>
                          T{signal.ifca.tensionUnit} · E{signal.ifca.stageEpoch}
                        </span>
                      </div>

                      <p className="mt-2 text-[11px] leading-relaxed text-[var(--agq-ink)]">
                        {isAr ? signal.ifca.briefAr : signal.ifca.briefEn}
                      </p>

                      {ifcaPersonalStats &&
                        (ifcaPersonalStats.scars > 0 || ifcaPersonalStats.wins > 0) && (
                          <div className="mt-2 flex items-center justify-between border-t border-[var(--agq-gold-border)]/35 pt-1.5 text-[10px] text-[var(--agq-muted)]">
                            <span>
                              {isAr ? 'ذاكرة دفترك في Vault C' : 'Personal Vault C Seeds'}
                            </span>
                            <span className="font-mono font-semibold tabular-nums text-[var(--agq-gold)]">
                              {isAr
                                ? `${ifcaPersonalStats.wins} فوز · ${ifcaPersonalStats.scars} ندبة`
                                : `${ifcaPersonalStats.wins}W · ${ifcaPersonalStats.scars}S`}
                            </span>
                          </div>
                        )}
                    </div>
                  )}

                  {/* Cross-Scale Stochastic Physics & Macro <-> Micro Resonance */}
                  {(signal.crossScale ?? snapshot?.crossScaleLatest) && (() => {
                    const cs = (signal.crossScale ?? snapshot?.crossScaleLatest)!;
                    const modeText =
                      cs.mode === 'MACRO_TO_MICRO'
                        ? isAr
                          ? 'كلي ← قناص'
                          : 'Macro → Micro'
                        : cs.mode === 'MICRO_TO_MACRO'
                          ? isAr
                            ? 'مايكرو ← كلي'
                            : 'Micro → Macro'
                          : isAr
                            ? 'متوازن'
                            : 'Balanced';
                    const modeTone =
                      cs.mode === 'BALANCED'
                        ? 'text-[var(--agq-muted)]'
                        : 'text-[var(--agq-bull)]';
                    return (
                      <div className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/30 p-3.5 text-[11px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[var(--agq-ink)]">
                            {isAr ? 'فيزياء الرنين متعدد الأطر' : 'Cross-Scale Physics'}
                          </span>
                          <span className={`font-mono text-[10px] font-bold ${modeTone}`}>
                            {modeText} · {cs.crossScaleScore >= 0 ? '+' : ''}
                            {cs.crossScaleScore}
                          </span>
                        </div>

                        <div
                          dir="ltr"
                          className="mt-2.5 grid grid-cols-4 divide-x divide-[var(--agq-border)] overflow-hidden rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card)]/70 text-center font-mono tabular-nums"
                        >
                          <div className="px-1 py-1.5">
                            <div className="text-[8.5px] text-[var(--agq-subtle)]">Hurst H</div>
                            <div
                              className={`text-[11px] font-bold ${
                                cs.hurst < 0.48
                                  ? 'text-[var(--agq-bull)]'
                                  : cs.hurst > 0.58
                                    ? 'text-[var(--agq-bear)]'
                                    : 'text-[var(--agq-ink)]'
                              }`}
                            >
                              {cs.hurst.toFixed(2)}
                            </div>
                          </div>
                          <div className="px-1 py-1.5">
                            <div className="text-[8.5px] text-[var(--agq-subtle)]">OU Z / τ</div>
                            <div className="text-[11px] font-bold text-[var(--agq-gold)]">
                              {cs.ouZScore >= 0 ? '+' : ''}
                              {cs.ouZScore.toFixed(1)}
                              <span className="text-[9px] text-[var(--agq-subtle)]">
                                /{cs.ouHalfLife.toFixed(0)}
                              </span>
                            </div>
                          </div>
                          <div className="px-1 py-1.5">
                            <div className="text-[8.5px] text-[var(--agq-subtle)]">Hawkes</div>
                            <div
                              className={`text-[11px] font-bold ${
                                cs.hawkesExhaustion >= 0.45
                                  ? 'text-[var(--agq-bull)]'
                                  : 'text-[var(--agq-ink)]'
                              }`}
                            >
                              {Math.round(cs.hawkesExhaustion * 100)}%
                            </div>
                          </div>
                          <div className="px-1 py-1.5">
                            <div className="text-[8.5px] text-[var(--agq-subtle)]">VPIN</div>
                            <div className="text-[11px] font-bold text-[var(--agq-ink)]">
                              {Math.round(cs.vpin * 100)}%
                            </div>
                          </div>
                        </div>

                        <p className="mt-2 text-[10.5px] leading-relaxed text-[var(--agq-muted)]">
                          {isAr ? cs.summaryAr : cs.summaryEn}
                        </p>
                      </div>
                    );
                  })()}

                  {/* Unified Exit & Risk Guard */}
                  {unifiedBrain && (
                    <div className="flex flex-col gap-2.5 rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/30 p-3.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[var(--agq-ink)]">
                          {isAr ? 'الحارس الموحد للخروج والمحفظة' : 'Unified Exit & Risk Guard'}
                        </span>
                        <span className="font-mono text-[10px] font-bold tabular-nums text-[var(--agq-gold)]">
                          {unifiedBrain.unifiedSizeMultiplier.toFixed(2)}× ·{' '}
                          {unifiedBrain.riskAdjustedPct.toFixed(2)}%
                        </span>
                      </div>

                      {unifiedBrain.exitGuard && (
                        <div
                          className={`rounded-lg px-2.5 py-2 text-[11px] leading-snug ${
                            unifiedBrain.exitGuard.status === 'PROTECT_PROFIT'
                              ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                              : unifiedBrain.exitGuard.status === 'THESIS_THREATENED' ||
                                  unifiedBrain.exitGuard.status === 'STOPPED_OUT'
                                ? 'bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]'
                                : unifiedBrain.exitGuard.status === 'TARGET_REACHED'
                                  ? 'bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                                  : 'bg-[var(--agq-card)] text-[var(--agq-ink)]'
                          }`}
                        >
                          <div className="mb-0.5 flex items-center justify-between font-mono text-[9.5px] font-bold">
                            <span>{unifiedBrain.exitGuard.status.replace('_', ' ')}</span>
                            <span>
                              {unifiedBrain.exitGuard.openR >= 0 ? '+' : ''}
                              {unifiedBrain.exitGuard.openR.toFixed(2)}R
                            </span>
                          </div>
                          <p>
                            {isAr
                              ? unifiedBrain.exitGuard.messageAr
                              : unifiedBrain.exitGuard.messageEn}
                          </p>
                        </div>
                      )}

                      <div className="flex flex-col gap-1.5 text-[10.5px] leading-snug text-[var(--agq-muted)]">
                        <div>{isAr ? unifiedBrain.crossAssetNoteAr : unifiedBrain.crossAssetNoteEn}</div>
                        <div>{isAr ? unifiedBrain.sessionNoteAr : unifiedBrain.sessionNoteEn}</div>
                        <div
                          className={
                            unifiedBrain.depthBias === 'ALIGNED'
                              ? 'font-medium text-[var(--agq-bull)]'
                              : unifiedBrain.depthBias === 'OPPOSING'
                                ? 'font-medium text-[var(--agq-bear)]'
                                : ''
                          }
                        >
                          {isAr ? unifiedBrain.depthNoteAr : unifiedBrain.depthNoteEn}
                        </div>
                        <div
                          className={
                            unifiedBrain.tapeBias === 'ALIGNED' ||
                            unifiedBrain.tapeBias === 'ABSORPTION_SUPPORT'
                              ? 'font-medium text-[var(--agq-bull)]'
                              : unifiedBrain.tapeBias === 'OPPOSING'
                                ? 'font-medium text-[var(--agq-bear)]'
                                : ''
                          }
                        >
                          {isAr ? unifiedBrain.tapeNoteAr : unifiedBrain.tapeNoteEn}
                        </div>
                        <div className="font-medium text-[var(--agq-gold)]">
                          {isAr ? unifiedBrain.strategyAdaptNoteAr : unifiedBrain.strategyAdaptNoteEn}
                        </div>
                        <div
                          className={
                            unifiedBrain.crossScaleScale > 1.02
                              ? 'font-medium text-[var(--agq-bull)]'
                              : unifiedBrain.crossScaleScale < 0.95
                                ? 'font-medium text-[var(--agq-bear)]'
                                : 'text-[var(--agq-muted)]'
                          }
                        >
                          {isAr ? unifiedBrain.crossScaleNoteAr : unifiedBrain.crossScaleNoteEn}
                        </div>
                      </div>

                      <div className="flex items-center justify-between border-t border-[var(--agq-border)] pt-2 font-mono text-[10px]">
                        <span className="font-sans text-[var(--agq-subtle)]">
                          {isAr ? 'حرارة المحفظة المفتوحة' : 'Open Portfolio Heat'}
                        </span>
                        <strong
                          className={
                            unifiedBrain.openPortfolioHeatPct >= 2.5
                              ? 'text-[var(--agq-bear)]'
                              : 'text-[var(--agq-ink)]'
                          }
                        >
                          {unifiedBrain.openPortfolioHeatPct.toFixed(2)}%
                        </strong>
                      </div>
                    </div>
                  )}

                  {/* Cognitive Core (FEP / BOCPD / Causal / GWT) */}
                  {unifiedBrain?.workspace && (() => {
                    const ws = unifiedBrain.workspace;
                    const isSys2 = ws.mode === 'SYSTEM_2_IGNITION';
                    const actionTone =
                      ws.dominantAction === 'ENTER'
                        ? 'text-[var(--agq-bull)]'
                        : ws.dominantAction === 'ABSTAIN'
                          ? 'text-[var(--agq-bear)]'
                          : 'text-[var(--agq-gold)]';
                    const actionLabelAr: Record<typeof ws.dominantAction, string> = {
                      ENTER: 'دخول كامل',
                      REDUCE: 'تخفيف حجم',
                      WAIT: 'انتظار تأكيد',
                      ABSTAIN: 'امتناع',
                    };
                    return (
                      <div className="overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/30 text-[11px]">
                        <div className="flex flex-col gap-2.5 p-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[var(--agq-ink)]">
                              {isAr ? 'الإدراك الرياضي · FEP / GWT' : 'Cognitive Core · FEP / GWT'}
                            </span>
                            <span
                              className={`font-mono text-[9.5px] font-bold tracking-wide ${
                                isSys2 ? 'text-[var(--agq-gold)]' : 'text-[var(--agq-bull)]'
                              }`}
                            >
                              {isSys2 ? 'SYS 2 · IGNITION' : 'SYS 1 · FAST'}
                            </span>
                          </div>

                          <div className="grid grid-cols-4 divide-x divide-[var(--agq-border)] overflow-hidden rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card)]/70 text-center font-mono tabular-nums">
                            <div className="px-1 py-1.5">
                              <div className="text-[8.5px] text-[var(--agq-subtle)]">F (FEP)</div>
                              <div
                                className={`text-[11px] font-bold ${
                                  ws.predictive.status === 'SURPRISE'
                                    ? 'text-[var(--agq-bear)]'
                                    : ws.predictive.status === 'COHERENT'
                                      ? 'text-[var(--agq-bull)]'
                                      : 'text-[var(--agq-gold)]'
                                }`}
                              >
                                {ws.predictive.freeEnergy.toFixed(2)}
                              </div>
                            </div>
                            <div className="px-1 py-1.5">
                              <div className="text-[8.5px] text-[var(--agq-subtle)]">BOCPD</div>
                              <div
                                className={`text-[11px] font-bold ${
                                  ws.bocpd.status === 'SHIFT_DETECTED'
                                    ? 'text-[var(--agq-bear)]'
                                    : 'text-[var(--agq-ink)]'
                                }`}
                              >
                                {Math.round(ws.bocpd.latest.changepointProb * 100)}%
                              </div>
                            </div>
                            <div className="px-1 py-1.5">
                              <div className="text-[8.5px] text-[var(--agq-subtle)]">
                                {isAr ? 'سببي' : 'Causal'}
                              </div>
                              <div className="text-[11px] font-bold text-[var(--agq-ink)]">
                                {ws.causal.invariantScore}%
                              </div>
                            </div>
                            <div className="px-1 py-1.5">
                              <div className="text-[8.5px] text-[var(--agq-subtle)]">G(π)</div>
                              <div className={`truncate text-[10.5px] font-bold ${actionTone}`}>
                                {isAr ? actionLabelAr[ws.dominantAction] : ws.dominantAction}
                              </div>
                            </div>
                          </div>

                          <p className="text-[10.5px] leading-snug text-[var(--agq-muted)]">
                            {isAr ? ws.ignitionReasonAr : ws.ignitionReasonEn}
                          </p>
                          <div className="flex flex-col gap-0.5 text-[10px] text-[var(--agq-muted)]">
                            <div>{isAr ? ws.predictive.noteAr : ws.predictive.noteEn}</div>
                            <div>{isAr ? ws.bocpd.noteAr : ws.bocpd.noteEn}</div>
                            <div>{isAr ? ws.causal.noteAr : ws.causal.noteEn}</div>
                            {ws.causal.journalCounterfactualNoteAr && (
                              <div className="text-[var(--agq-gold)]">
                                {isAr
                                  ? ws.causal.journalCounterfactualNoteAr
                                  : ws.causal.journalCounterfactualNoteEn}
                              </div>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => setIntelOpen((p) => ({ ...p, cognitive: !p.cognitive }))}
                          aria-expanded={intelOpen.cognitive}
                          className="flex w-full items-center justify-between border-t border-[var(--agq-border)] px-3.5 py-2 text-[10.5px] font-semibold text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-surface)]/55 cursor-pointer"
                        >
                          <span>
                            {isAr
                              ? `أوزان الانتباه GWT · القائد: ${ws.winningLabelAr}`
                              : `GWT Attention · Winner: ${ws.winningLabelEn}`}
                          </span>
                          <ChevronDown
                            className={`h-3.5 w-3.5 text-[var(--agq-subtle)] transition-transform duration-200 ${
                              intelOpen.cognitive ? 'rotate-180' : ''
                            }`}
                          />
                        </button>

                        {intelOpen.cognitive && (
                          <div className="flex flex-col gap-2.5 border-t border-[var(--agq-border)] bg-[var(--agq-card)]/45 px-3.5 py-3">
                            <div className="flex flex-col gap-1.5">
                              {ws.attention.map((a) => {
                                const pct = Math.round(a.weight * 100);
                                const barColor =
                                  a.stance === 'ALERT'
                                    ? 'bg-[var(--agq-bear)]'
                                    : a.stance === 'SUPPORT'
                                      ? 'bg-[var(--agq-bull)]'
                                      : 'bg-[var(--agq-gold)]';
                                return (
                                  <div key={a.key} className="flex flex-col gap-0.5 text-[10px]">
                                    <div className="flex items-center justify-between">
                                      <span className="font-medium text-[var(--agq-ink)]">
                                        {isAr ? a.labelAr : a.labelEn}
                                      </span>
                                      <span className="font-mono tabular-nums text-[var(--agq-muted)]">
                                        {pct}%
                                      </span>
                                    </div>
                                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--agq-surface)]">
                                      <div className={`h-full ${barColor}`} style={{ width: `${pct}%` }} />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>

                            <div className="border-t border-[var(--agq-border)] pt-2">
                              <div className="mb-1.5 text-[9.5px] font-semibold text-[var(--agq-subtle)]">
                                {isAr
                                  ? 'سياسات الطاقة الحرة المتوقعة G(π) — الأقل أفضل'
                                  : 'Expected Free Energy G(π) — lower is better'}
                              </div>
                              <div className="grid grid-cols-2 gap-1.5 font-mono text-[9.5px] tabular-nums">
                                {ws.policy.policies.map((pol) => (
                                  <div
                                    key={pol.action}
                                    className={`flex items-center justify-between rounded-lg border px-2 py-1.5 ${
                                      pol.action === ws.policy.bestAction
                                        ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] font-bold text-[var(--agq-gold)]'
                                        : 'border-[var(--agq-border)] bg-[var(--agq-card)] text-[var(--agq-muted)]'
                                    }`}
                                  >
                                    <span>{isAr ? actionLabelAr[pol.action] : pol.action}</span>
                                    <span>G={pol.expectedFreeEnergy.toFixed(2)}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </>
              )}

              {/* Grouped Deep-Dive Accordions */}
              <div className="divide-y divide-[var(--agq-border)] overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/20">
                {signal && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setIntelOpen((p) => ({ ...p, factors: !p.factors }))}
                      aria-expanded={intelOpen.factors}
                      className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-start text-[11.5px] font-semibold text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-surface)]/55 cursor-pointer"
                    >
                      <span>{t.factorBreakdown}</span>
                      <span className="flex items-center gap-2 font-mono text-[10.5px] tabular-nums text-[var(--agq-muted)]">
                        <span>
                          {signal.factors.filter((f) => f.active).length}/{signal.factors.length}
                        </span>
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform duration-200 ${
                            intelOpen.factors ? 'rotate-180' : ''
                          }`}
                        />
                      </span>
                    </button>
                    {intelOpen.factors && (
                      <div className="flex flex-col gap-1.5 border-t border-[var(--agq-border)] bg-[var(--agq-card)]/40 px-3.5 py-2.5">
                        {signal.factors.map((f) => {
                          const pos = f.logOddsDelta >= 0;
                          const pct = Math.min(100, Math.round((Math.abs(f.logOddsDelta) / 0.55) * 100));
                          return (
                            <div key={f.key} className="flex flex-col gap-0.5 text-[10.5px]">
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={f.active ? 'text-[var(--agq-ink)]' : 'text-[var(--agq-subtle)]'}
                                >
                                  {isAr ? f.detailAr : f.detailEn}
                                </span>
                                <span
                                  className={`font-mono tabular-nums ${
                                    pos ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                                  }`}
                                >
                                  {pos ? '+' : ''}
                                  {f.logOddsDelta.toFixed(2)}
                                </span>
                              </div>
                              <div className="h-1 w-full rounded-full bg-[var(--agq-surface)]">
                                <div
                                  className={`h-full rounded-full ${
                                    pos ? 'bg-[var(--agq-bull)]' : 'bg-[var(--agq-bear)]'
                                  }`}
                                  style={{ width: `${Math.max(5, pct)}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {signal && (signal.analog || snapshot?.markov) && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setIntelOpen((p) => ({ ...p, regime: !p.regime }))}
                      aria-expanded={intelOpen.regime}
                      className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-start text-[11.5px] font-semibold text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-surface)]/55 cursor-pointer"
                    >
                      <span>{isAr ? 'الذاكرة التاريخية ومصفوفة ماركوف' : 'Analogs (k-NN) & Markov'}</span>
                      <span className="flex items-center gap-2 font-mono text-[10px] tabular-nums text-[var(--agq-gold)]">
                        {signal.analog ? `WR ${signal.analog.winRatePct.toFixed(0)}%` : ''}
                        {signal.analog && snapshot?.markov ? ' · ' : ''}
                        {snapshot?.markov ? `${(snapshot.markov.reversalProbability * 100).toFixed(0)}%` : ''}
                        <ChevronDown
                          className={`h-3.5 w-3.5 text-[var(--agq-muted)] transition-transform duration-200 ${
                            intelOpen.regime ? 'rotate-180' : ''
                          }`}
                        />
                      </span>
                    </button>
                    {intelOpen.regime && (
                      <div className="flex flex-col gap-3 border-t border-[var(--agq-border)] bg-[var(--agq-card)]/40 px-3.5 py-2.5">
                        {signal.analog && (
                          <div className="text-[11px]">
                            <div className="flex items-baseline justify-between">
                              <span className="font-semibold text-[var(--agq-ink)]">{t.analogTitle}</span>
                              <span className="font-mono text-[10px] text-[var(--agq-muted)]">
                                n={signal.analog.count} · {signal.analog.avgSimilarityPct}%
                              </span>
                            </div>
                            <div className="mt-1.5 grid grid-cols-3 gap-2 font-mono tabular-nums">
                              <div>
                                <span className="text-[9.5px] text-[var(--agq-subtle)]">WR</span>
                                <div className="font-bold text-[var(--agq-ink)]">
                                  {signal.analog.winRatePct.toFixed(0)}%
                                </div>
                              </div>
                              <div>
                                <span className="text-[9.5px] text-[var(--agq-subtle)]">Avg R</span>
                                <div
                                  className={
                                    signal.analog.avgR >= 0
                                      ? 'font-bold text-[var(--agq-bull)]'
                                      : 'font-bold text-[var(--agq-bear)]'
                                  }
                                >
                                  {signal.analog.avgR >= 0 ? '+' : ''}
                                  {signal.analog.avgR.toFixed(2)}R
                                </div>
                              </div>
                              <div>
                                <span className="text-[9.5px] text-[var(--agq-subtle)]">Range</span>
                                <div className="text-[var(--agq-muted)]">
                                  {signal.analog.worstR.toFixed(1)}/+{signal.analog.bestR.toFixed(1)}
                                </div>
                              </div>
                            </div>
                          </div>
                        )}
                        {snapshot?.markov && (
                          <div className={signal.analog ? 'border-t border-[var(--agq-border)] pt-2.5' : ''}>
                            <div className="mb-1.5 flex items-baseline justify-between">
                              <span className="font-semibold text-[var(--agq-ink)]">{t.markovTitle}</span>
                              <span className="font-mono text-[11px] font-semibold text-[var(--agq-gold)]">
                                {(snapshot.markov.reversalProbability * 100).toFixed(0)}%
                              </span>
                            </div>
                            <table className="w-full font-mono text-[10.5px] tabular-nums">
                              <thead>
                                <tr className="border-b border-[var(--agq-border)] text-[var(--agq-subtle)]">
                                  <th className="py-1 text-start font-medium">{t.fromTo}</th>
                                  {REGIME_KEYS.map((col) => (
                                    <th key={col} className="py-1 text-end font-medium">
                                      {regimeLabel(col)}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {REGIME_KEYS.map((row) => (
                                  <tr
                                    key={row}
                                    className={
                                      snapshot.markov.currentRegime === row
                                        ? 'bg-[var(--agq-gold-soft)]'
                                        : ''
                                    }
                                  >
                                    <td className="py-1 font-sans text-[var(--agq-ink)]">
                                      {regimeLabel(row)}
                                    </td>
                                    {REGIME_KEYS.map((col) => (
                                      <td key={col} className="py-1 text-end text-[var(--agq-muted)]">
                                        {Math.round(snapshot.markov.matrix[row][col] * 100)}%
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {snapshot && snapshot.signals.length > 0 && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setIntelOpen((p) => ({ ...p, log: !p.log }))}
                      aria-expanded={intelOpen.log}
                      className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-start text-[11.5px] font-semibold text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-surface)]/55 cursor-pointer"
                    >
                      <span>{t.signalLogTitle}</span>
                      <span className="flex items-center gap-2 font-mono text-[10.5px] tabular-nums text-[var(--agq-muted)]">
                        <span>{Math.min(20, snapshot.signals.length)}</span>
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform duration-200 ${
                            intelOpen.log ? 'rotate-180' : ''
                          }`}
                        />
                      </span>
                    </button>
                    {intelOpen.log && (
                      <div className="flex flex-col divide-y divide-[var(--agq-border)] border-t border-[var(--agq-border)] bg-[var(--agq-card)]/40">
                        {[...snapshot.signals]
                          .reverse()
                          .slice(0, 20)
                          .map((sg) => (
                            <button
                              key={sg.id}
                              type="button"
                              onClick={() => onSelectSignal(sg)}
                              className={`flex items-center justify-between gap-2 px-3.5 py-2 text-start text-[11px] transition-colors hover:bg-[var(--agq-surface)]/65 cursor-pointer ${
                                signal?.id === sg.id ? 'bg-[var(--agq-gold-soft)]/55' : ''
                              }`}
                            >
                              <span
                                className={`font-semibold ${
                                  sg.direction === 'BOTTOM_LONG'
                                    ? 'text-[var(--agq-bull)]'
                                    : 'text-[var(--agq-bear)]'
                                }`}
                              >
                                {sg.direction === 'BOTTOM_LONG' ? '▲ B' : '▼ S'} · {sg.grade}
                              </span>
                              <span className="truncate text-[var(--agq-muted)]">
                                {formatTimestamp(sg.time, sg.interval, lang)}
                              </span>
                              {sg.ifca && (
                                <span
                                  className={`font-mono text-[9.5px] font-bold ${
                                    sg.ifca.verdict === 'COLLAPSE_CONVICTION'
                                      ? 'text-[var(--agq-bull)]'
                                      : sg.ifca.verdict === 'CONDITIONAL_STRIKE'
                                        ? 'text-[var(--agq-gold)]'
                                        : sg.ifca.verdict === 'SCAR_VETO'
                                          ? 'text-[var(--agq-bear)]'
                                          : 'text-[var(--agq-subtle)]'
                                  }`}
                                >
                                  {sg.ifca.sizeMultiplier > 0
                                    ? `${sg.ifca.sizeMultiplier.toFixed(1)}×`
                                    : sg.ifca.verdict === 'SCAR_VETO'
                                      ? '✕'
                                      : '—'}
                                </span>
                              )}
                              <span className="font-mono font-bold tabular-nums text-[var(--agq-ink)]">
                                {sg.posterior.toFixed(0)}%
                              </span>
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: IN-MENU TRADE JOURNAL */}
          {deskTab === 'journal' && (
            <div className="flex flex-col gap-3.5 text-xs">
              {/* Hairline Journal Summary Strip */}
              <div className="grid grid-cols-4 divide-x divide-[var(--agq-border)] overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/30 text-center font-mono tabular-nums">
                <div className="px-1 py-2.5">
                  <div className="font-sans text-[9px] text-[var(--agq-subtle)]">
                    {isAr ? 'المسجلة' : 'Total'}
                  </div>
                  <div className="mt-0.5 text-[12px] font-bold text-[var(--agq-ink)]">
                    {journalStats.total}
                  </div>
                </div>
                <div className="px-1 py-2.5">
                  <div className="font-sans text-[9px] text-[var(--agq-subtle)]">
                    {isAr ? 'نشطة' : 'Active'}
                  </div>
                  <div className="mt-0.5 text-[12px] font-bold text-[var(--agq-gold)]">
                    {journalStats.activeCount}
                  </div>
                </div>
                <div className="px-1 py-2.5">
                  <div className="font-sans text-[9px] text-[var(--agq-subtle)]">
                    {isAr ? 'النجاح' : 'Win'}
                  </div>
                  <div className="mt-0.5 text-[12px] font-bold text-[var(--agq-ink)]">
                    {journalStats.winRate.toFixed(0)}%
                  </div>
                </div>
                <div className="px-1 py-2.5">
                  <div className="font-sans text-[9px] text-[var(--agq-subtle)]">
                    {isAr ? 'صافي R' : 'Net R'}
                  </div>
                  <div
                    dir="ltr"
                    className={`mt-0.5 text-[12px] font-bold ${
                      journalStats.netR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                    }`}
                  >
                    {journalStats.netR >= 0 ? '+' : ''}
                    {journalStats.netR.toFixed(1)}R
                  </div>
                </div>
              </div>

              {/* Auto-Extraction & Firebase Calibration Toggle */}
              {onToggleAutoSync && (
                <button
                  type="button"
                  onClick={onToggleAutoSync}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/30 px-3 py-2.5 text-start transition-colors hover:bg-[var(--agq-surface)]/55 cursor-pointer"
                >
                  <div className="flex flex-col min-w-0">
                    <span className="text-[11px] font-semibold text-[var(--agq-ink)]">
                      {isAr ? 'التسجيل التلقائي في Firebase' : 'Auto-Log to Firebase'}
                    </span>
                    <span className="text-[10px] text-[var(--agq-muted)]">
                      {autoSyncBusy
                        ? isAr
                          ? 'جارٍ مزامنة الصفقات المستخرجة...'
                          : 'Syncing extracted setups...'
                        : autoSyncEnabled
                          ? isAr
                            ? 'يُسجل الصفقات المستخرجة تلقائياً لرفع ذكاء المنصة'
                            : 'Logs extracted setups automatically to calibrate AI'
                          : isAr
                            ? 'متوقف — التسجيل اليدوي فقط'
                            : 'Paused — manual logging only'}
                    </span>
                  </div>
                  <SwitchKnob on={autoSyncEnabled} />
                </button>
              )}

              {/* Adaptive Intelligence Link */}
              {unifiedBrain && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--agq-gold-border)]/55 bg-[var(--agq-gold-soft)]/30 px-3 py-2 text-[10.5px]">
                  <span className="text-[var(--agq-ink)]">
                    {isAr ? unifiedBrain.strategyAdaptNoteAr : unifiedBrain.strategyAdaptNoteEn}
                  </span>
                </div>
              )}

              {/* Segmented Status Filter */}
              <div className="grid grid-cols-3 gap-0.5 rounded-lg bg-[var(--agq-surface)] p-0.5">
                {(
                  [
                    { id: 'ALL', label: isAr ? `الكل (${journalStats.total})` : `All (${journalStats.total})` },
                    {
                      id: 'ACTIVE',
                      label: isAr ? `نشطة (${journalStats.activeCount})` : `Active (${journalStats.activeCount})`,
                    },
                    {
                      id: 'CLOSED',
                      label: isAr ? `مغلقة (${journalStats.closedCount})` : `Closed (${journalStats.closedCount})`,
                    },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setJournalFilter(f.id)}
                    className={`rounded-md px-2 py-1.5 text-[10.5px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      journalFilter === f.id
                        ? 'bg-[var(--agq-card)] text-[var(--agq-gold)] font-bold shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                        : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {/* Journal Entries List */}
              {(() => {
                const visibleEntries = journal.filter((e) => {
                  if (journalFilter === 'ACTIVE') return e.status === 'PLANNED' || e.status === 'OPEN';
                  if (journalFilter === 'CLOSED') return isTerminalJournalStatus(e.status);
                  return true;
                });

                if (visibleEntries.length === 0) {
                  return (
                    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--agq-border-strong)] px-4 py-8 text-center">
                      <BookOpen className="h-5 w-5 text-[var(--agq-subtle)]" />
                      <p className="text-[11px] leading-relaxed text-[var(--agq-muted)]">
                        {journal.length === 0
                          ? t.journalEmpty
                          : isAr
                            ? 'لا توجد صفقات ضمن هذا التصنيف.'
                            : 'No trades in this filter.'}
                      </p>
                      {signal && journal.length === 0 && (
                        <button
                          type="button"
                          onClick={handleSave}
                          className="mt-1 rounded-lg bg-[var(--agq-gold)] px-3 py-1.5 text-[11px] font-semibold text-white cursor-pointer"
                        >
                          {t.saveToJournal}
                        </button>
                      )}
                    </div>
                  );
                }

                const statusText = (s: JournalEntry['status']) => {
                  if (!isAr) return s;
                  if (s === 'WIN') return 'رابحة';
                  if (s === 'LOSS') return 'خاسرة';
                  if (s === 'OPEN') return 'مفتوحة';
                  if (s === 'BREAKEVEN') return 'تعادل';
                  return 'مخططة';
                };

                const statusTone = (s: JournalEntry['status']) =>
                  s === 'WIN'
                    ? 'bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                    : s === 'LOSS'
                      ? 'bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]'
                      : s === 'OPEN'
                        ? 'bg-[var(--agq-info-soft)] text-[var(--agq-info)]'
                        : s === 'BREAKEVEN'
                          ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                          : 'bg-[var(--agq-surface)] text-[var(--agq-muted)]';

                return (
                  <div className="flex flex-col divide-y divide-[var(--agq-border)] overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/20">
                    {visibleEntries.slice(0, 25).map((entry) => {
                      const entryLong = entry.direction === 'BOTTOM_LONG';
                      const closedTrade = isTerminalJournalStatus(entry.status);
                      const rrEst =
                        Math.abs(entry.entry - entry.stopLoss) > 0
                          ? Number(
                              (
                                Math.abs(entry.takeProfit - entry.entry) /
                                Math.abs(entry.entry - entry.stopLoss)
                              ).toFixed(1),
                            )
                          : 2.0;

                      return (
                        <div key={entry.id} className="flex flex-col gap-2 px-3 py-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`font-mono text-[10.5px] font-bold ${
                                    entryLong ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                                  }`}
                                >
                                  {entryLong ? (isAr ? 'شراء ▲' : 'LONG ▲') : isAr ? 'بيع ▼' : 'SHORT ▼'}
                                </span>
                                <span className="font-mono text-[10px] text-[var(--agq-muted)]" dir="ltr">
                                  {entry.interval.toUpperCase()} · {entry.createdAt.slice(0, 10)}
                                </span>
                                {isAutoJournalId(entry.id) && (
                                  <span className="text-[9.5px] font-semibold text-[var(--agq-gold)]">
                                    · {isAr ? 'تلقائي' : 'AUTO'}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 truncate text-[11.5px] font-semibold text-[var(--agq-ink)]">
                                {entry.patternLabel}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <span
                                className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] font-semibold ${statusTone(
                                  entry.status,
                                )}`}
                              >
                                {statusText(entry.status)}
                                {entry.realizedR !== undefined &&
                                  ` ${entry.realizedR >= 0 ? '+' : ''}${entry.realizedR.toFixed(1)}R`}
                              </span>
                              {onDeleteJournal && (
                                <button
                                  type="button"
                                  onClick={() => onDeleteJournal(entry.id)}
                                  aria-label={t.deleteBtn}
                                  className="rounded p-1 text-[var(--agq-subtle)] transition-colors hover:bg-[var(--agq-bear-soft)] hover:text-[var(--agq-bear)] cursor-pointer"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </div>

                          <div
                            dir="ltr"
                            className="flex items-center justify-between font-mono text-[10px] tabular-nums text-[var(--agq-muted)]"
                          >
                            <span>
                              IN <strong className="text-[var(--agq-gold)]">{formatPrice(entry.entry, entry.symbol)}</strong>
                            </span>
                            <span>
                              SL <strong className="text-[var(--agq-bear)]">{formatPrice(entry.stopLoss, entry.symbol)}</strong>
                            </span>
                            <span>
                              TP <strong className="text-[var(--agq-bull)]">{formatPrice(entry.takeProfit, entry.symbol)}</strong>
                            </span>
                          </div>

                          {/* One-tap Lifecycle Settlement directly inside the Menu */}
                          {!closedTrade && onUpdateJournal && (
                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                              {entry.status === 'PLANNED' && (
                                <button
                                  type="button"
                                  onClick={() => onUpdateJournal(entry.id, { status: 'OPEN' })}
                                  className="rounded-md border border-[var(--agq-border)] bg-[var(--agq-card)] px-2 py-1 text-[9.5px] font-semibold text-[var(--agq-info)] transition-colors hover:border-[var(--agq-info)] cursor-pointer"
                                >
                                  {isAr ? 'تفعيل الصفقة' : 'Activate'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateJournal(entry.id, {
                                    status: 'WIN',
                                    realizedR: rrEst,
                                    realizedPnl: Number((rrEst * entry.riskUsd).toFixed(2)),
                                  })
                                }
                                className="rounded-md bg-[var(--agq-bull-soft)] px-2 py-1 font-mono text-[9.5px] font-semibold text-[var(--agq-bull)] transition-opacity hover:opacity-85 cursor-pointer"
                              >
                                {isAr ? `ربح +${rrEst}R` : `Win +${rrEst}R`}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateJournal(entry.id, {
                                    status: 'BREAKEVEN',
                                    realizedR: 0,
                                    realizedPnl: 0,
                                  })
                                }
                                className="rounded-md bg-[var(--agq-gold-soft)] px-2 py-1 font-mono text-[9.5px] font-semibold text-[var(--agq-gold)] transition-opacity hover:opacity-85 cursor-pointer"
                              >
                                {isAr ? 'تعادل 0R' : 'BE 0R'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateJournal(entry.id, {
                                    status: 'LOSS',
                                    realizedR: -1,
                                    realizedPnl: Number((-entry.riskUsd).toFixed(2)),
                                  })
                                }
                                className="rounded-md bg-[var(--agq-bear-soft)] px-2 py-1 font-mono text-[9.5px] font-semibold text-[var(--agq-bear)] transition-opacity hover:opacity-85 cursor-pointer"
                              >
                                {isAr ? 'خسارة -1R' : 'Loss -1R'}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          )}

          {/* TAB 3: PERFORMANCE & ENGINE CONTROLS */}
          {deskTab === 'perf' && (
            <div className="flex flex-col gap-4 text-xs">
              {backtest ? (
                <>
                  <section className="flex flex-col gap-2">
                    <SectionLabel>{isAr ? 'ملخص الأداء الكمي' : 'Quantitative Summary'}</SectionLabel>
                    <div className="grid grid-cols-2 divide-x divide-y divide-[var(--agq-border)] overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/30">
                      {[
                        {
                          lbl: t.metricWinRate,
                          val: `${backtest.metrics.winRatePct.toFixed(1)}%`,
                          tone: 'text-[var(--agq-ink)]',
                        },
                        {
                          lbl: t.metricProfitFactor,
                          val: backtest.metrics.profitFactor.toFixed(2),
                          tone:
                            backtest.metrics.profitFactor >= 1
                              ? 'text-[var(--agq-bull)]'
                              : 'text-[var(--agq-bear)]',
                        },
                        {
                          lbl: t.metricExpectancy,
                          val: `${backtest.metrics.expectancyR >= 0 ? '+' : ''}${backtest.metrics.expectancyR.toFixed(2)}R`,
                          tone:
                            backtest.metrics.expectancyR >= 0
                              ? 'text-[var(--agq-bull)]'
                              : 'text-[var(--agq-bear)]',
                        },
                        {
                          lbl: t.metricMaxDd,
                          val: `-${backtest.metrics.maxDrawdownPct.toFixed(1)}%`,
                          tone: 'text-[var(--agq-bear)]',
                        },
                      ].map((k) => (
                        <div key={k.lbl} className="p-3.5">
                          <div className="text-[10px] text-[var(--agq-subtle)]">{k.lbl}</div>
                          <div className={`mt-1 font-mono text-lg font-bold tabular-nums ${k.tone}`}>
                            {k.val}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>

                  {calibrationReport && (
                    <section className="flex flex-col gap-2">
                      <SectionLabel>
                        {isAr ? 'المعايرة الإحصائية (DSR · Bootstrap)' : 'Statistical Calibration (DSR · Bootstrap)'}
                      </SectionLabel>
                      <div className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/30 p-3 text-[11px]">
                        <div className="grid grid-cols-3 divide-x divide-[var(--agq-border)] text-center font-mono tabular-nums" dir="ltr">
                          <div className="px-1.5">
                            <div className="text-[9px] text-[var(--agq-subtle)]">DSR</div>
                            <div className="mt-0.5 text-[12px] font-bold text-[var(--agq-gold)]">
                              {(calibrationReport.deflatedSharpeProb * 100).toFixed(0)}%
                            </div>
                          </div>
                          <div className="px-1.5">
                            <div className="text-[9px] text-[var(--agq-subtle)]">
                              {isAr ? 'مدى التوقع' : 'EXP P5–P95'}
                            </div>
                            <div className="mt-0.5 text-[11px] font-semibold text-[var(--agq-ink)]">
                              {calibrationReport.bootstrap.expectancyP5R.toFixed(2)}..{calibrationReport.bootstrap.expectancyP95R.toFixed(2)}R
                            </div>
                          </div>
                          <div className="px-1.5">
                            <div className="text-[9px] text-[var(--agq-subtle)]">DD P95</div>
                            <div className="mt-0.5 text-[11px] font-semibold text-[var(--agq-bear)]">
                              -{calibrationReport.bootstrap.maxDrawdownP95R.toFixed(1)}R
                            </div>
                          </div>
                        </div>
                        {calibrationReport.walkForwardFolds.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-[var(--agq-border)]/70 pt-2 font-mono text-[9.5px] tabular-nums text-[var(--agq-muted)]" dir="ltr">
                            {calibrationReport.walkForwardFolds.map((f) => (
                              <span key={f.foldIndex}>
                                F{f.foldIndex}:{' '}
                                <strong className={f.netR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}>
                                  {f.netR >= 0 ? '+' : ''}
                                  {f.netR.toFixed(1)}R
                                </strong>
                              </span>
                            ))}
                          </div>
                        )}
                        <p className="mt-2 border-t border-[var(--agq-border)]/70 pt-2 text-[9.5px] leading-relaxed text-[var(--agq-subtle)]">
                          {isAr ? calibrationReport.summaryAr : calibrationReport.summaryEn}
                        </p>
                      </div>
                    </section>
                  )}

                  <section className="flex flex-col gap-2">
                    <SectionLabel>{isAr ? 'إعدادات التنفيذ' : 'Execution Controls'}</SectionLabel>
                    <div className="divide-y divide-[var(--agq-border)] overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/30">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSettings({ highPrecisionOnly: !settings.highPrecisionOnly })
                        }
                        className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/60 cursor-pointer"
                      >
                        <div className="flex flex-col min-w-0">
                          <span className="text-[11.5px] font-semibold text-[var(--agq-ink)]">
                            {t.precisionLabel}
                          </span>
                          <span className="text-[10px] text-[var(--agq-muted)]">
                            {settings.highPrecisionOnly ? t.precisionOn : t.precisionOff}
                          </span>
                        </div>
                        <SwitchKnob on={settings.highPrecisionOnly} />
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ usePartialTp: !settings.usePartialTp })}
                        className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/60 cursor-pointer"
                      >
                        <div className="flex flex-col min-w-0">
                          <span className="text-[11.5px] font-semibold text-[var(--agq-ink)]">
                            {t.partialTpLabel}
                          </span>
                          <span className="text-[10px] text-[var(--agq-muted)]">
                            {settings.usePartialTp ? t.partialTpOn : t.partialTpOff}
                          </span>
                        </div>
                        <SwitchKnob on={settings.usePartialTp} />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSettings({
                            newsShieldEnabled: settings.newsShieldEnabled === false,
                          })
                        }
                        className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/60 cursor-pointer"
                      >
                        <div className="flex flex-col min-w-0">
                          <span className="text-[11.5px] font-semibold text-[var(--agq-ink)]">
                            {isAr ? 'درع الأخبار الاقتصادية' : 'Economic News Shield'}
                          </span>
                          <span className="text-[10px] text-[var(--agq-muted)]">
                            {settings.newsShieldEnabled !== false
                              ? isAr
                                ? 'حظر التنبيهات 20 د قبل / 10 د بعد الأخبار القوية'
                                : 'Blocks alerts 20m before / 10m after high-impact news'
                              : isAr
                                ? 'متوقف'
                                : 'Disabled'}
                          </span>
                        </div>
                        <SwitchKnob on={settings.newsShieldEnabled !== false} />
                      </button>
                      <div className="flex items-center justify-between gap-3 px-3.5 py-3">
                        <div className="flex flex-col min-w-0">
                          <span className="text-[11.5px] font-semibold text-[var(--agq-ink)]">
                            {isAr ? 'معايرة فرق الوسيط ($)' : 'Broker Price Offset ($)'}
                          </span>
                          <span className="text-[10px] text-[var(--agq-muted)]">
                            {isAr
                              ? 'إزاحة السعر لمطابقة منصة وسيطك'
                              : 'Shift feed price to match your broker quote'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0" dir="ltr">
                          <input
                            type="number"
                            step="0.10"
                            min="-25"
                            max="25"
                            value={settings.brokerPriceOffset ?? 0}
                            onChange={(e) => {
                              const parsed = Number.parseFloat(e.target.value);
                              const clamped = Number.isFinite(parsed)
                                ? Math.max(-25, Math.min(25, Number(parsed.toFixed(2))))
                                : 0;
                              onUpdateSettings({ brokerPriceOffset: clamped });
                            }}
                            aria-label={isAr ? 'معايرة فرق الوسيط' : 'Broker price offset'}
                            className="h-7 w-16 rounded-md border border-[var(--agq-border-strong)] bg-[var(--agq-bg)] px-2 text-center font-mono text-[11px] tabular-nums text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
                          />
                          {(settings.brokerPriceOffset ?? 0) !== 0 && (
                            <button
                              type="button"
                              onClick={() => onUpdateSettings({ brokerPriceOffset: 0 })}
                              title={isAr ? 'إعادة ضبط إلى 0' : 'Reset to 0'}
                              className="h-7 rounded-md border border-[var(--agq-border)] px-1.5 font-mono text-[10px] text-[var(--agq-muted)] hover:text-[var(--agq-ink)] cursor-pointer"
                            >
                              0
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </section>
                </>
              ) : (
                <p className="py-10 text-center text-[var(--agq-muted)]">—</p>
              )}
            </div>
          )}

          {/* TAB 4: CHART LAYERS */}
          {deskTab === 'layers' && (
            <div className="flex flex-col gap-3.5">
              {onApplyOverlayPreset && (
                <div className="grid grid-cols-3 gap-0.5 rounded-lg bg-[var(--agq-surface)] p-0.5">
                  {(
                    [
                      {
                        id: 'core',
                        label: isAr ? 'نظيف' : 'Clean',
                        preset: {
                          zones: true,
                          smcFull: false,
                          ote: false,
                          signals: true,
                          ema: true,
                          sessions: false,
                          cvd: false,
                          volumeProfile: false,
                          radarArcs: false,
                          sniper: true,
                        },
                      },
                      {
                        id: 'smc',
                        label: 'SMC',
                        preset: {
                          zones: true,
                          smcFull: true,
                          ote: true,
                          signals: true,
                          ema: false,
                          sessions: true,
                          cvd: false,
                          volumeProfile: true,
                          radarArcs: false,
                          sniper: true,
                        },
                      },
                      {
                        id: 'full',
                        label: isAr ? 'الكل (10)' : 'Full (10)',
                        preset: {
                          zones: true,
                          smcFull: true,
                          ote: true,
                          signals: true,
                          ema: true,
                          sessions: true,
                          cvd: true,
                          volumeProfile: true,
                          radarArcs: true,
                          sniper: true,
                        },
                      },
                    ] as Array<{ id: string; label: string; preset: ChartOverlays }>
                  ).map((p) => {
                    const isMatch = (Object.keys(p.preset) as Array<keyof ChartOverlays>).every(
                      (k) => overlays[k] === p.preset[k],
                    );
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onApplyOverlayPreset(p.preset)}
                        className={`rounded-md px-2 py-1.5 text-[11px] font-semibold transition-all whitespace-nowrap cursor-pointer ${
                          isMatch
                            ? 'bg-[var(--agq-card)] text-[var(--agq-gold)] font-bold shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                            : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              )}

              <section className="flex flex-col gap-1.5">
                <SectionLabel
                  right={
                    <span className="font-mono text-[10px] font-semibold tabular-nums text-[var(--agq-gold)]">
                      {activeOverlayCount}/{overlayRows.length}
                    </span>
                  }
                >
                  {isAr ? 'الهيكل والإشارات' : 'Structure & Signals'}
                </SectionLabel>
                {renderOverlayList(structureOverlays)}
              </section>

              <section className="flex flex-col gap-1.5">
                <SectionLabel>{isAr ? 'المؤشرات والتدفق' : 'Indicators & Flow'}</SectionLabel>
                {renderOverlayList(flowOverlays)}
              </section>
            </div>
          )}
        </div>

        {/* 4) TRUE STICKY ACTION FOOTER */}
        <div className="shrink-0 border-t border-[var(--agq-border)] bg-[var(--agq-card)]/96 px-4 py-3 backdrop-blur-md">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleSave}
              disabled={!signal}
              className="flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[var(--agq-gold)] px-3 text-[11px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-40 cursor-pointer"
            >
              {savedId === signal?.id ? (
                <Check className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <BookmarkPlus className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="truncate">
                {savedId === signal?.id ? t.savedToast : t.saveToJournal}
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleNavClick(activeTab === 'journal' ? 'terminal' : 'journal')}
              className="flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--agq-border-strong)] bg-transparent px-3 text-[11px] font-semibold text-[var(--agq-ink)] transition-colors hover:bg-[var(--agq-surface)] cursor-pointer"
            >
              {activeTab === 'journal' ? (
                <TrendingUp className="h-3.5 w-3.5 shrink-0 text-[var(--agq-gold)]" />
              ) : (
                <BookOpen className="h-3.5 w-3.5 shrink-0 text-[var(--agq-gold)]" />
              )}
              <span className="truncate">
                {activeTab === 'journal'
                  ? isAr
                    ? 'العودة للشارت'
                    : 'Back to Chart'
                  : isAr
                    ? `السجل الكامل (${journalStats.total})`
                    : `Full Journal (${journalStats.total})`}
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
                  className="rounded border border-[var(--agq-border)] bg-[var(--agq-surface)]/80 px-1 py-px font-mono text-[8.5px] font-semibold text-[var(--agq-muted)]"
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
