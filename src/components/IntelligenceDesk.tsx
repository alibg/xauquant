import {
  Activity,
  BarChart3,
  BookmarkPlus,
  BookOpen,
  Check,
  ChevronDown,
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
  TrendingUp,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Translations } from '../i18n/translations';
import { formatPrice, formatTimestamp } from '../quant/format';
import type {
  ActiveTab,
  AnalysisSnapshot,
  BacktestResult,
  EngineMode,
  EngineSettings,
  Language,
  MarketDepthSnapshot,
  MarketRegime,
  MarketSymbol,
  MarketTapeSnapshot,
  QuantSignal,
} from '../quant/types';
import type { UnifiedBrainSummary } from '../quant/unifiedBrain';
import { BrandMark } from './BrandMark';
import { PWAInstallButton } from './PWAInstallButton';
import type { ChartOverlays } from './TradingChart';

export type DeskTab = 'overview' | 'intel' | 'perf' | 'layers';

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
  onToggleLang: () => void;
  engineMode?: EngineMode;
  onToggleEngineMode?: () => void;
  ifcaCounts?: { approved: number; total: number } | null;
  ifcaPersonalStats?: { scars: number; wins: number } | null;
  unifiedBrain?: UnifiedBrainSummary | null;
  isOverlayMode?: boolean;
  t: Translations;
  lang: Language;
}

const REGIME_KEYS: MarketRegime[] = ['BULLISH', 'RANGING', 'BEARISH'];

function computeRealSessionMetrics(snapshot: AnalysisSnapshot | null) {
  if (!snapshot || snapshot.candles.length === 0) {
    return { vwap: 0, poc: 0, buyPct: 50, sellPct: 50, recentDelta: 0, adx: 0, atr: 0, sessionAr: '—', sessionEn: '—' };
  }
  const bars = snapshot.candles;
  const slice = bars.slice(-96);
  let pv = 0;
  let volSum = 0;
  let minP = Infinity;
  let maxP = -Infinity;
  for (const b of slice) {
    const typ = (b.high + b.low + b.close) / 3;
    pv += typ * b.volume;
    volSum += b.volume;
    if (b.low < minP) minP = b.low;
    if (b.high > maxP) maxP = b.high;
  }
  const vwap = volSum > 0 ? pv / volSum : bars[bars.length - 1].close;

  // Real POC from volume-by-price buckets
  let poc = vwap;
  if (Number.isFinite(minP) && Number.isFinite(maxP) && maxP > minP) {
    const bins = 24;
    const step = (maxP - minP) / bins;
    const volBins = new Array<number>(bins).fill(0);
    for (const b of slice) {
      const typ = (b.high + b.low + b.close) / 3;
      const idx = Math.min(bins - 1, Math.max(0, Math.floor((typ - minP) / step)));
      volBins[idx] += b.volume;
    }
    let bestIdx = 0;
    for (let k = 1; k < bins; k++) {
      if (volBins[k] > volBins[bestIdx]) bestIdx = k;
    }
    poc = minP + (bestIdx + 0.5) * step;
  }

  // Real buy/sell flow ratio from last 20 CLV-weighted deltas
  const lastDeltas = snapshot.barDelta.slice(-20);
  let buyVol = 0;
  let sellVol = 0;
  let netDelta = 0;
  for (const d of lastDeltas) {
    if (d >= 0) buyVol += d;
    else sellVol += Math.abs(d);
    netDelta += d;
  }
  const totalFlow = buyVol + sellVol;
  const buyPct = totalFlow > 0 ? Math.round((buyVol / totalFlow) * 100) : 50;
  const sellPct = 100 - buyPct;

  const lastIdx = bars.length - 1;
  const adx = snapshot.adx[lastIdx] ?? 0;
  const atr = snapshot.atr[lastIdx] ?? 0;

  const dt = new Date(bars[lastIdx].time * 1000);
  const mins = dt.getUTCHours() * 60 + dt.getUTCMinutes();
  let sessionAr = 'جلسة آسيا · بناء النطاق';
  let sessionEn = 'Asia Session · Range Build';
  if (mins >= 7 * 60 && mins < 12 * 60 + 30) {
    sessionAr = 'جلسة لندن · سيولة نشطة';
    sessionEn = 'London Session · Active';
  } else if (mins >= 12 * 60 + 30 && mins < 20 * 60) {
    sessionAr = 'جلسة نيويورك · ذروة الزخم';
    sessionEn = 'New York Session · Peak Flow';
  }

  return { vwap, poc, buyPct, sellPct, recentDelta: netDelta, adx, atr, sessionAr, sessionEn };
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
  onToggleLang,
  engineMode = 'IFCA',
  onToggleEngineMode,
  ifcaCounts = null,
  ifcaPersonalStats = null,
  unifiedBrain = null,
  isOverlayMode = false,
  t,
  lang,
}: IntelligenceDeskProps) {
  const [deskTab, setDeskTab] = useState<DeskTab>('overview');
  const [depthView, setDepthView] = useState<'ladder' | 'venues' | 'tape'>('ladder');
  const [savedId, setSavedId] = useState<string | null>(null);
  const [intelOpen, setIntelOpen] = useState<{ factors: boolean; regime: boolean; log: boolean; cognitive: boolean }>({
    factors: false,
    regime: false,
    log: false,
    cognitive: false,
  });

  const metrics = useMemo(() => computeRealSessionMetrics(snapshot), [snapshot]);

  if (!open) return null;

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

  const tabItems: Array<{ key: DeskTab; label: string; icon: typeof Crosshair; dot?: boolean }> = [
    { key: 'overview', label: lang === 'ar' ? 'السوق' : 'Pulse', icon: Activity },
    { key: 'intel', label: lang === 'ar' ? 'الذكاء' : 'Intel', icon: Sparkles, dot: Boolean(signal) },
    { key: 'perf', label: lang === 'ar' ? 'الأداء' : 'Perf', icon: BarChart3 },
    { key: 'layers', label: lang === 'ar' ? 'الطبقات' : 'Layers', icon: Layers },
  ];

  const overlayRows: Array<{
    key: keyof ChartOverlays;
    ar: string;
    en: string;
    descAr: string;
    descEn: string;
    icon: typeof Layers;
    accent?: 'gold' | 'bull' | 'info';
  }> = [
    {
      key: 'zones',
      ar: 'مناطق OB و FVG وهيكل السوق',
      en: 'OB / FVG Zones & CHoCH/BOS',
      descAr: 'الأوردر بلوك والفجوات وكسور الهيكل الأساسية',
      descEn: 'Core order blocks, gaps & structure breaks',
      icon: Shapes,
      accent: 'bull',
    },
    {
      key: 'smcFull',
      ar: 'منظومة SMC/ICT الكاملة',
      en: 'Full SMC/ICT Suite',
      descAr: 'بريكر بلوك، سيولة BSL/SSL/EQH/EQL، ووسوم FVG',
      descEn: 'Breakers, BSL/SSL/EQH/EQL pools & FVG labels',
      icon: Sparkles,
      accent: 'gold',
    },
    {
      key: 'ote',
      ar: 'نطاق التسعير و OTE',
      en: 'Dealing Range & OTE',
      descAr: 'مناطق العرض والطلب وخط التوازن 50% و0.705',
      descEn: 'Premium/Discount bands, EQ 50% & 0.705 OTE',
      icon: Crosshair,
      accent: 'gold',
    },
    {
      key: 'signals',
      ar: 'إشارات القمم والقيعان + الأهداف',
      en: 'Signals & Entry/SL/TP',
      descAr: 'أيقونات الصفقات مع خطوط الدخول والوقف والأهداف',
      descEn: 'Interactive signal badges & execution levels',
      icon: Radar,
      accent: 'bull',
    },
    {
      key: 'ema',
      ar: 'المتوسطات المتحركة (EMA)',
      en: 'Moving Averages (EMA)',
      descAr: 'خطوط 21 / 50 / 200 لتأكيد الاتجاه',
      descEn: 'EMA 21 / 50 / 200 trend ribbon',
      icon: TrendingUp,
      accent: 'info',
    },
    {
      key: 'sessions',
      ar: 'جلسات التداول (Killzones)',
      en: 'Session Killzones',
      descAr: 'آسيا ولندن ونيويورك + قمة وقاع آسيا',
      descEn: 'Asia, London & NY sessions + ASH/ASL',
      icon: Clock,
      accent: 'info',
    },
    {
      key: 'cvd',
      ar: 'أعمدة الدلتا (CVD)',
      en: 'Delta Volume Histogram',
      descAr: 'ضغط الشراء والبيع الصافي أسفل الشارت',
      descEn: 'Net buy/sell delta histogram below price',
      icon: BarChart3,
      accent: 'bull',
    },
    {
      key: 'volumeProfile',
      ar: 'البروفايل الحجمي الجانبي',
      en: 'Horizontal Volume Profile',
      descAr: 'توزيع السيولة والحجم حسب مستويات السعر',
      descEn: 'Price-level liquidity & volume distribution',
      icon: Activity,
      accent: 'info',
    },
    {
      key: 'radarArcs',
      ar: 'أقواس الرادار المرجعية',
      en: 'Concentric Radar Arcs',
      descAr: 'دوائر تركيز خفيفة خلف الصفقة النشطة',
      descEn: 'Subtle focus arcs behind active signal',
      icon: Layers,
      accent: 'gold',
    },
  ];
  const activeOverlayCount = overlayRows.reduce((acc, r) => acc + (overlays[r.key] ? 1 : 0), 0);

  const appNavItems: Array<{ key: ActiveTab; label: string; icon: typeof TrendingUp }> = [
    { key: 'terminal', label: t.navTerminal, icon: TrendingUp },
    { key: 'journal', label: t.navJournal, icon: BookOpen },
  ];

  const handleNavClick = (target: ActiveTab) => {
    onNavigateTab(target);
    if (target !== 'terminal' || (typeof window !== 'undefined' && window.innerWidth < 1024)) {
      onClose();
    }
  };

  const asideLayoutClass = isOverlayMode
    ? 'agq-shadow fixed inset-x-0 bottom-0 z-50 flex max-h-[82dvh] flex-col rounded-t-[28px] border-t border-[var(--agq-border-strong)] bg-[var(--agq-card)]/98 backdrop-blur-xl pb-[env(safe-area-inset-bottom)] lg:inset-x-auto lg:end-0 lg:top-0 lg:bottom-0 lg:h-full lg:max-h-none lg:w-[396px] lg:rounded-none lg:border-t-0 lg:border-s lg:pb-0'
    : 'agq-shadow fixed inset-x-0 bottom-0 z-40 flex max-h-[80dvh] flex-col rounded-t-[28px] border-t border-[var(--agq-border-strong)] bg-[var(--agq-card)]/98 backdrop-blur-xl pb-[env(safe-area-inset-bottom)] lg:static lg:z-auto lg:h-full lg:max-h-none lg:w-[396px] lg:shrink-0 lg:rounded-none lg:border-t-0 lg:border-s lg:border-[var(--agq-border)] lg:pb-0 lg:shadow-none';

  return (
    <>
      <button
        type="button"
        aria-label="Close Intelligence Desk"
        onClick={onClose}
        className={`fixed inset-0 bg-black/35 backdrop-blur-[2px] cursor-pointer transition-opacity ${
          isOverlayMode ? 'z-40' : 'z-30 lg:hidden'
        }`}
      />
      <aside
        className={asideLayoutClass}
        aria-label={lang === 'ar' ? 'مكتب الذكاء' : 'Intelligence Desk'}
      >
        {/* Subtle top gold hairline accent */}
        <div className="pointer-events-none h-[2px] w-full bg-gradient-to-r from-transparent via-[var(--agq-gold)]/55 to-transparent lg:hidden" />

        {/* Mobile drag handle */}
        <div className="flex justify-center pt-2 pb-0.5 lg:hidden">
          <span className="h-1.5 w-11 rounded-full bg-[var(--agq-border-strong)]/90" />
        </div>

        {/* Executive Drawer Header */}
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 sm:px-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)]/70">
              <BrandMark size={24} framed={false} />
            </div>
            <div className="flex flex-col leading-tight min-w-0">
              <h2 className="text-[13px] font-extrabold tracking-tight text-[var(--agq-ink)] truncate">
                {lang === 'ar' ? 'مكتب الذكاء' : 'Intelligence Desk'}
              </h2>
              <div className="flex items-center gap-1.5 font-mono text-[10.5px] tabular-nums">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--agq-bull)]" />
                <span className="font-semibold text-[var(--agq-muted)]">{symbol}</span>
                <span className="font-bold text-[var(--agq-gold)]">{formatPrice(livePrice, symbol)}</span>
              </div>
            </div>
          </div>

          {/* Sleek Action Control Pill Group */}
          <div className="flex items-center gap-1 shrink-0">
            {onToggleEngineMode && (
              <button
                type="button"
                onClick={onToggleEngineMode}
                className={`flex h-8 items-center gap-1 rounded-xl border px-2.5 text-[10px] font-extrabold transition-all cursor-pointer ${
                  engineMode === 'IFCA'
                    ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                    : 'border-[var(--agq-border)] bg-[var(--agq-surface)] text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                }`}
                title={lang === 'ar' ? 'تبديل محرك الشارت (IFCA / الأساسي)' : 'Switch Chart Engine (IFCA / Baseline)'}
              >
                <Scale className="h-3 w-3" />
                <span>{engineMode === 'IFCA' ? 'IFCA' : (lang === 'ar' ? 'أساسي' : 'BASE')}</span>
                {ifcaCounts && (
                  <span className="rounded-md bg-black/10 px-1 py-0.5 font-mono text-[9px] leading-none dark:bg-white/10">
                    {engineMode === 'IFCA' ? `${ifcaCounts.approved}/${ifcaCounts.total}` : `${ifcaCounts.total}`}
                  </span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onToggleLang}
              className="flex h-8 items-center gap-1 rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)] px-2 text-[10px] font-bold text-[var(--agq-ink)] transition-colors hover:border-[var(--agq-gold)] cursor-pointer"
              aria-label="Language"
              title={lang === 'ar' ? 'تغيير اللغة' : 'Switch Language'}
            >
              <Globe className="h-3.5 w-3.5 text-[var(--agq-muted)]" />
              <span>{t.langSwitch}</span>
            </button>
            <button
              type="button"
              onClick={() => onToggleOverlay('signals')}
              className={`flex h-8 w-8 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                overlays.signals
                  ? 'border-[var(--agq-border)] bg-[var(--agq-surface)] text-[var(--agq-ink)] hover:border-[var(--agq-gold)]'
                  : 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
              }`}
              title={t.signalsOverlay}
            >
              {overlays.signals ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--agq-border)] bg-[var(--agq-surface)] text-[var(--agq-muted)] transition-colors hover:border-[var(--agq-bear-border)] hover:bg-[var(--agq-bear-soft)] hover:text-[var(--agq-bear)] cursor-pointer"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Navigation Section: Floating App Switcher Capsule + Elevated Sub-Tab Rail */}
        <div className="flex flex-col gap-2 border-y border-[var(--agq-border)] bg-[var(--agq-surface)]/55 px-3 py-2.5">
          {/* App Pages Capsule */}
          <div className="grid grid-cols-2 gap-1 rounded-2xl border border-[var(--agq-border)] bg-[var(--agq-bg)]/85 p-1">
            {appNavItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handleNavClick(item.key)}
                  className={`flex items-center justify-center gap-1.5 rounded-xl px-1.5 py-1.5 text-[10.5px] font-bold transition-all whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-[var(--agq-gold)] text-white shadow-sm'
                      : 'text-[var(--agq-muted)] hover:bg-[var(--agq-card)] hover:text-[var(--agq-ink)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* 4-Tab Elevated Icon Rail */}
          <div className="grid grid-cols-4 gap-1">
            {tabItems.map((item) => {
              const Icon = item.icon;
              const active = deskTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setDeskTab(item.key)}
                  className={`relative flex flex-col items-center justify-center gap-1 rounded-xl border py-2 text-[10.5px] transition-all cursor-pointer ${
                    active
                      ? 'border-[var(--agq-gold-border)] bg-[var(--agq-card)] text-[var(--agq-gold)] font-extrabold shadow-xs'
                      : 'border-transparent text-[var(--agq-muted)] font-semibold hover:bg-[var(--agq-card)]/60 hover:text-[var(--agq-ink)]'
                  }`}
                >
                  <span
                    className={`relative flex h-6 w-6 items-center justify-center rounded-lg transition-colors ${
                      active ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]' : ''
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {item.dot && (
                      <span className="absolute -top-0.5 -end-0.5 h-2 w-2 rounded-full bg-[var(--agq-gold)] ring-2 ring-[var(--agq-card)]" />
                    )}
                  </span>
                  <span className="truncate max-w-full px-0.5">{item.label}</span>
                  {active && (
                    <span className="absolute inset-x-3 bottom-0.5 h-[2px] rounded-full bg-[var(--agq-gold)]" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-3.5 py-3.5 sm:px-4">
        {/* TAB 1: MARKET PULSE */}
        {deskTab === 'overview' && (
          <div className="flex flex-col gap-3.5">
            {/* 3 Rounded KPI Cards */}
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] px-2 py-2.5 text-center">
                <div className="text-[10px] text-[var(--agq-muted)]">{lang === 'ar' ? 'الإشارة' : 'Signal'}</div>
                <div
                  className={`mt-1 font-mono text-xs font-bold tabular-nums ${
                    !signal ? 'text-[var(--agq-subtle)]' : isLong ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                  }`}
                >
                  {signal ? (isLong ? 'B1 BUY' : 'S1 SELL') : '—'}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] px-2 py-2.5 text-center">
                <div className="text-[10px] text-[var(--agq-muted)]">{lang === 'ar' ? 'الثقة' : 'Conf'}</div>
                <div className="mt-1 font-mono text-xs font-bold tabular-nums text-[var(--agq-ink)]">
                  {signal ? `${signal.posterior.toFixed(0)}%` : '—'}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] px-2 py-2.5 text-center">
                <div className="text-[10px] text-[var(--agq-muted)]">{lang === 'ar' ? 'التوافق' : 'Align'}</div>
                <div className="mt-1 font-mono text-xs font-bold tabular-nums text-[var(--agq-gold)]">
                  {signal ? `${signal.confluenceCount}/${signal.maxConfluences}` : '—'}
                </div>
              </div>
            </div>

            {/* 5-Button Quick Chart Actions Toolbar */}
            <div className="grid grid-cols-5 gap-2">
              <button
                type="button"
                onClick={onAutoFit}
                className="flex h-9 items-center justify-center gap-1 rounded-xl border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[11px] font-bold text-[var(--agq-gold)] cursor-pointer"
                title="Auto Fit"
              >
                <span>AUTO</span>
              </button>
              <button
                type="button"
                onClick={() => onToggleOverlay('cvd')}
                className={`flex h-9 items-center justify-center rounded-xl border cursor-pointer ${
                  overlays.cvd
                    ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                    : 'border-[var(--agq-border)] bg-[var(--agq-card)] text-[var(--agq-muted)]'
                }`}
                title="CVD Flow"
              >
                <Activity className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onRefresh}
                className="flex h-9 items-center justify-center rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] text-[var(--agq-ink)] hover:border-[var(--agq-gold)] cursor-pointer"
                title={t.refresh}
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onJumpLatest}
                className="flex h-9 items-center justify-center rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] text-[var(--agq-ink)] hover:border-[var(--agq-gold)] cursor-pointer"
                title="Latest"
              >
                <SkipForward className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onToggleFullscreen}
                className="flex h-9 items-center justify-center rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] text-[var(--agq-ink)] hover:border-[var(--agq-gold)] cursor-pointer"
                title="Fullscreen"
              >
                <Maximize2 className="h-4 w-4" />
              </button>
            </div>

            {/* Market State Headline + Buy/Sell Flow Split Bar */}
            <div className="flex flex-col gap-2 border-t border-[var(--agq-border)] pt-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-[var(--agq-muted)]">{lang === 'ar' ? 'حالة السوق الآن' : 'Market State'}</span>
                <span
                  className={`font-bold ${
                    regime === 'BULLISH'
                      ? 'text-[var(--agq-bull)]'
                      : regime === 'BEARISH'
                        ? 'text-[var(--agq-bear)]'
                        : 'text-[var(--agq-gold)]'
                  }`}
                >
                  {regimeLabel(regime)} · {snapshot?.dealingRange.positionPct.toFixed(0) ?? 50}%
                </span>
              </div>

              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                <span className="font-semibold text-[var(--agq-bull)]">
                  {lang === 'ar' ? 'شراء' : 'Buy'} {metrics.buyPct}%
                </span>
                <span className="text-[var(--agq-subtle)] text-[10px]">
                  {lang === 'ar' ? 'تدفق الدلتا CLV' : 'CLV Delta Flow'}
                </span>
                <span className="font-semibold text-[var(--agq-bear)]">
                  {lang === 'ar' ? 'بيع' : 'Sell'} {metrics.sellPct}%
                </span>
              </div>
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--agq-surface)]">
                <div className="h-full bg-[var(--agq-bull)] transition-all" style={{ width: `${metrics.buyPct}%` }} />
                <div className="h-full bg-[var(--agq-bear)] transition-all" style={{ width: `${metrics.sellPct}%` }} />
              </div>

              <div className="flex items-center justify-between pt-1 text-[11px]">
                <span className="text-[var(--agq-muted)]">{lang === 'ar' ? 'الجلسة النشطة' : 'Active Session'}</span>
                <span className="font-semibold text-[var(--agq-gold)]">
                  {lang === 'ar' ? metrics.sessionAr : metrics.sessionEn}
                </span>
              </div>

              {snapshot?.keyLevels && (snapshot.keyLevels.pdh || snapshot.keyLevels.pdl || snapshot.keyLevels.pwh || snapshot.keyLevels.pwl) && (
                <div className="mt-1 grid grid-cols-4 gap-1.5 font-mono text-[10px] tabular-nums">
                  {[
                    { k: 'PDH', v: snapshot.keyLevels.pdh, cls: 'text-[var(--agq-bear)]' },
                    { k: 'PDL', v: snapshot.keyLevels.pdl, cls: 'text-[var(--agq-bull)]' },
                    { k: 'PWH', v: snapshot.keyLevels.pwh, cls: 'text-[var(--agq-gold)]' },
                    { k: 'PWL', v: snapshot.keyLevels.pwl, cls: 'text-[var(--agq-gold)]' },
                  ].map((lvl) => (
                    <div key={lvl.k} className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card-soft)] px-1.5 py-1 text-center">
                      <div className="text-[9px] text-[var(--agq-subtle)]">{lvl.k}</div>
                      <div className={`font-semibold ${lvl.cls}`}>
                        {lvl.v !== null ? formatPrice(lvl.v, symbol) : '—'}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 6-Stat Real Quant Metrics Grid (3×2) */}
            <div className="grid grid-cols-3 gap-x-2 gap-y-3 border-t border-[var(--agq-border)] pt-3 text-center">
              <div>
                <div className="text-[10px] text-[var(--agq-muted)]">Buy Flow</div>
                <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-[var(--agq-bull)]">
                  {metrics.buyPct}%
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--agq-muted)]">Delta CVD</div>
                <div
                  className={`mt-0.5 font-mono text-xs font-bold tabular-nums ${
                    metrics.recentDelta >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                  }`}
                >
                  {metrics.recentDelta >= 0 ? '+' : ''}
                  {Math.round(metrics.recentDelta).toLocaleString('en-US')}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--agq-muted)]">ADX (14)</div>
                <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-[var(--agq-ink)]">
                  {metrics.adx.toFixed(1)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--agq-muted)]">VWAP</div>
                <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-[var(--agq-ink)]">
                  {formatPrice(metrics.vwap, symbol)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--agq-muted)]">POC</div>
                <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-[var(--agq-gold)]">
                  {formatPrice(metrics.poc, symbol)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--agq-muted)]">ATR (14)</div>
                <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-[var(--agq-ink)]">
                  {formatPrice(metrics.atr, symbol)}
                </div>
              </div>
            </div>

            {/* Live Multi-Exchange L2 Order Book & Market Depth */}
            <div className="flex flex-col gap-2.5 border-t border-[var(--agq-border)] pt-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-col min-w-0">
                  <span className="text-xs font-bold text-[var(--agq-ink)]">
                    {lang === 'ar' ? 'دفتر عمق السوق (L2)' : 'Exchange L2 Order Book'}
                  </span>
                  <span className="font-mono text-[10px] tabular-nums text-[var(--agq-muted)]">
                    {depth
                      ? lang === 'ar'
                        ? `${depth.venueCount} بورصات · ${depth.spotSourcesCount} مصادر سبوت · سبريد $${depth.spreadUsd.toFixed(2)}`
                        : `${depth.venueCount} venues · ${depth.spotSourcesCount} spot feeds · $${depth.spreadUsd.toFixed(2)} spread`
                      : lang === 'ar'
                        ? 'جارٍ الاتصال بدفاتر البورصات...'
                        : 'Connecting exchange books...'}
                  </span>
                </div>
                <div className="flex items-center gap-0.5 rounded-lg border border-[var(--agq-border)] bg-[var(--agq-surface)] p-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setDepthView('ladder')}
                    className={`rounded-md px-2 py-1 text-[10px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                      depthView === 'ladder'
                        ? 'bg-[var(--agq-card)] text-[var(--agq-gold)] shadow-xs'
                        : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                    }`}
                  >
                    {lang === 'ar' ? 'السلم' : 'DOM'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDepthView('venues')}
                    className={`rounded-md px-2 py-1 text-[10px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                      depthView === 'venues'
                        ? 'bg-[var(--agq-card)] text-[var(--agq-gold)] shadow-xs'
                        : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                    }`}
                  >
                    {lang === 'ar' ? 'البورصات' : 'Venues'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDepthView('tape')}
                    className={`rounded-md px-2 py-1 text-[10px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                      depthView === 'tape'
                        ? 'bg-[var(--agq-card)] text-[var(--agq-gold)] shadow-xs'
                        : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                    }`}
                  >
                    {lang === 'ar' ? 'السجل الحي' : 'Tape'}
                  </button>
                </div>
              </div>

              {depth ? (
                <>
                  {/* Imbalance Ratio & Liquidity Walls */}
                  <div className="flex items-center justify-between font-mono text-[10.5px] tabular-nums">
                    <span className="font-semibold text-[var(--agq-bull)]">
                      {lang === 'ar' ? 'طلبات' : 'Bid'} {depth.buyPressurePct}% ({depth.totalBidOz.toFixed(0)} oz)
                    </span>
                    <span className="text-[var(--agq-gold)] font-semibold">
                      µ {formatPrice(depth.microprice, symbol)}
                    </span>
                    <span className="font-semibold text-[var(--agq-bear)]">
                      {100 - depth.buyPressurePct}% ({depth.totalAskOz.toFixed(0)} oz)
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

                  {(depth.bidWall || depth.askWall) && (
                    <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px] tabular-nums">
                      <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card-soft)]/70 px-2 py-1.5">
                        <div className="font-sans text-[9.5px] text-[var(--agq-muted)]">
                          {lang === 'ar' ? 'جدار الشراء الأقوى' : 'Strongest Bid Wall'}
                        </div>
                        <div className="mt-0.5 flex items-baseline justify-between gap-1 font-bold text-[var(--agq-bull)]">
                          <span>{depth.bidWall ? formatPrice(depth.bidWall.price, symbol) : '—'}</span>
                          <span className="text-[9.5px] font-semibold">
                            {depth.bidWall ? `${depth.bidWall.qtyOz.toFixed(1)} oz` : ''}
                          </span>
                        </div>
                      </div>
                      <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card-soft)]/70 px-2 py-1.5">
                        <div className="font-sans text-[9.5px] text-[var(--agq-muted)]">
                          {lang === 'ar' ? 'جدار البيع الأقوى' : 'Strongest Ask Wall'}
                        </div>
                        <div className="mt-0.5 flex items-baseline justify-between gap-1 font-bold text-[var(--agq-bear)]">
                          <span>{depth.askWall ? formatPrice(depth.askWall.price, symbol) : '—'}</span>
                          <span className="text-[9.5px] font-semibold">
                            {depth.askWall ? `${depth.askWall.qtyOz.toFixed(1)} oz` : ''}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {depthView === 'ladder' ? (
                    <div
                      dir="ltr"
                      className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] overflow-hidden font-mono text-[10px] tabular-nums"
                    >
                      <div className="grid grid-cols-[1fr_auto_1fr] border-b border-[var(--agq-border)] bg-[var(--agq-card-soft)]/70 px-2.5 py-1 text-[9.5px] text-[var(--agq-subtle)]">
                        <span>SIZE (OZ)</span>
                        <span className="text-center">PRICE</span>
                        <span className="text-right">CUM / VALUE</span>
                      </div>

                      {/* Top 5 Asks (descending toward spread) */}
                      {[...depth.asks.slice(0, 5)].reverse().map((lvl) => (
                        <div
                          key={`ask-${lvl.price}`}
                          className="relative grid grid-cols-[1fr_auto_1fr] items-center px-2.5 py-1"
                        >
                          <div
                            className="pointer-events-none absolute inset-y-0 right-0 bg-[var(--agq-bear)]/12"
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

                      {/* Live Mid / Spread Divider */}
                      <div className="flex items-center justify-between border-y border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)]/45 px-2.5 py-1 text-[10px] font-bold">
                        <span className="text-[var(--agq-gold)]">
                          MID {formatPrice(depth.midPrice, symbol)}
                        </span>
                        <span className="text-[var(--agq-muted)]">
                          SPREAD ${depth.spreadUsd.toFixed(2)} ({depth.spreadBps.toFixed(1)} bps)
                        </span>
                      </div>

                      {/* Top 5 Bids (descending from spread) */}
                      {depth.bids.slice(0, 5).map((lvl) => (
                        <div
                          key={`bid-${lvl.price}`}
                          className="relative grid grid-cols-[1fr_auto_1fr] items-center px-2.5 py-1"
                        >
                          <div
                            className="pointer-events-none absolute inset-y-0 right-0 bg-[var(--agq-bull)]/12"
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
                        <div className="grid grid-cols-3 gap-1.5 text-center font-mono text-[10px] tabular-nums">
                          <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card-soft)] py-1.5 px-1">
                            <div className="text-[9px] text-[var(--agq-subtle)]">{lang === 'ar' ? 'دلتا التنفيذ' : 'Tape Δ'}</div>
                            <div className={`font-bold ${tape.deltaPct >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                              {tape.deltaPct >= 0 ? '+' : ''}{tape.deltaPct}%
                            </div>
                          </div>
                          <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card-soft)] py-1.5 px-1">
                            <div className="text-[9px] text-[var(--agq-subtle)]">VWAP</div>
                            <div className="font-bold text-[var(--agq-gold)]">
                              {formatPrice(tape.vwap, symbol)}
                            </div>
                          </div>
                          <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card-soft)] py-1.5 px-1">
                            <div className="text-[9px] text-[var(--agq-subtle)]">{lang === 'ar' ? 'سرعة / حيتان' : 'Vel / Whale'}</div>
                            <div className="font-bold text-[var(--agq-ink)]">
                              {tape.tradeVelocityPerMin.toFixed(0)}/m · {tape.largeTradesCount}
                            </div>
                          </div>
                        </div>

                        <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--agq-surface)]">
                          <div className="h-full bg-[var(--agq-bull)] transition-all" style={{ width: `${tape.buyAggressionPct}%` }} />
                          <div className="h-full bg-[var(--agq-bear)] transition-all" style={{ width: `${100 - tape.buyAggressionPct}%` }} />
                        </div>

                        <div className="max-h-56 overflow-y-auto overflow-x-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)]">
                          <table dir="ltr" className="w-full border-collapse font-mono text-[10px] tabular-nums">
                            <thead className="sticky top-0 bg-[var(--agq-card-soft)]">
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
                                    className={`border-b border-[var(--agq-border)]/40 last:border-b-0 ${
                                      tr.isWhale
                                        ? tr.side === 'BUY'
                                          ? 'bg-[var(--agq-bull-soft)]/70'
                                          : 'bg-[var(--agq-bear-soft)]/70'
                                        : ''
                                    }`}
                                  >
                                    <td className="px-2 py-1 text-left text-[var(--agq-subtle)]">{timeStr}</td>
                                    <td className="px-1.5 py-1 text-left text-[var(--agq-muted)]">
                                      {tr.venue}
                                      {tr.isWhale && (
                                        <span className="ms-1 font-bold text-[var(--agq-gold)]">●</span>
                                      )}
                                    </td>
                                    <td className={`px-1.5 py-1 text-right font-semibold ${tr.side === 'BUY' ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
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
                      <div className="h-24 animate-pulse rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card-soft)]/50" />
                    )
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)]">
                      <table dir="ltr" className="w-full border-collapse font-mono text-[10px] tabular-nums">
                        <thead>
                          <tr className="border-b border-[var(--agq-border)] bg-[var(--agq-card-soft)]/70 text-[9.5px] text-[var(--agq-subtle)]">
                            <th className="px-2 py-1.5 text-left font-medium">VENUE</th>
                            <th className="px-1.5 py-1.5 text-right font-medium">BID / ASK</th>
                            <th className="px-1.5 py-1.5 text-right font-medium">BASIS</th>
                            <th className="px-2 py-1.5 text-right font-medium">IMB</th>
                          </tr>
                        </thead>
                        <tbody>
                          {depth.venues.map((v) => (
                            <tr key={v.id} className="border-b border-[var(--agq-border)]/50 last:border-b-0">
                              <td className="px-2 py-1.5 text-left">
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
                                className={`px-2 py-1.5 text-right font-bold ${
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
                <div className="h-28 animate-pulse rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card-soft)]/50" />
              )}
            </div>

            {/* MTF Alignment Row */}
            <div className="flex flex-col gap-2 border-t border-[var(--agq-border)] pt-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-[var(--agq-ink)]">{t.mtfTitle}</span>
              </div>
              {mtfList.length > 0 ? (
                <div className="grid grid-cols-2 gap-2">
                  {mtfList.map((tf) => (
                    <div
                      key={tf.interval}
                      className="flex items-center justify-between rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card-soft)] px-3 py-2 text-[11px]"
                    >
                      <span className="font-mono font-bold text-[var(--agq-ink)]">{tf.interval.toUpperCase()}</span>
                      <span
                        className={`font-semibold ${
                          tf.bias === 'BULLISH'
                            ? 'text-[var(--agq-bull)]'
                            : tf.bias === 'BEARISH'
                              ? 'text-[var(--agq-bear)]'
                              : 'text-[var(--agq-muted)]'
                        }`}
                      >
                        {regimeLabel(tf.bias)}
                      </span>
                      <span className="font-mono tabular-nums text-[var(--agq-muted)]">{tf.rangePositionPct.toFixed(0)}%</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-[var(--agq-muted)]">—</p>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: INTELLIGENCE (Selected Setup + Bayesian + k-NN + Markov + Recent Signals) */}
        {deskTab === 'intel' && (
          <div className="flex flex-col gap-3.5 text-xs">
            {!signal ? (
              <p className="py-6 text-center text-[var(--agq-muted)]">{t.noSignalYet}</p>
            ) : (
              <>
                <div className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card-soft)] p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className={`font-bold ${isLong ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                      {isLong ? t.bottomLong : t.topShort} · {signal.grade}
                    </span>
                    <span className="font-mono text-base font-bold tabular-nums text-[var(--agq-gold)]">
                      {signal.posterior.toFixed(1)}%
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-[var(--agq-muted)]">
                    <span>{lang === 'ar' ? signal.patternLabelAr : signal.patternLabelEn}</span>
                    <span>·</span>
                    <span className="font-mono">Z {signal.zScore >= 0 ? '+' : ''}{signal.zScore.toFixed(2)}</span>
                    <span>·</span>
                    <span className="font-mono">ADX {signal.adxAtSignal.toFixed(0)}</span>
                    <span>·</span>
                    <span className="font-mono">{t.closeStrengthLabel} {(signal.closeStrength * 100).toFixed(0)}%</span>
                  </div>
                  <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 font-mono text-[11px] tabular-nums">
                    <div className="flex justify-between"><span className="text-[var(--agq-muted)]">{t.entry}</span><strong className="text-[var(--agq-gold)]">{formatPrice(signal.entry, symbol)}</strong></div>
                    <div className="flex justify-between"><span className="text-[var(--agq-muted)]">{t.stopLoss}</span><strong className="text-[var(--agq-bear)]">{formatPrice(signal.stopLoss, symbol)}</strong></div>
                    <div className="flex justify-between"><span className="text-[var(--agq-muted)]">{t.tp1} ({signal.rr1.toFixed(2)}R)</span><strong className="text-[var(--agq-bull)]">{formatPrice(signal.tp1, symbol)}</strong></div>
                    <div className="flex justify-between"><span className="text-[var(--agq-muted)]">{t.tp2} ({signal.rr2.toFixed(1)}R)</span><strong className="text-[var(--agq-bull)]">{formatPrice(signal.tp2, symbol)}</strong></div>
                  </div>
                </div>

                {/* IFCA Causal Court Assessment */}
                {signal.ifca && (
                  <div className="rounded-xl border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)]/55 p-3 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-bold text-[var(--agq-ink)]">
                        <Scale className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
                        {lang === 'ar' ? 'حكم محكمة IFCA' : 'IFCA Court'}
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold ${
                          signal.ifca.verdict === 'COLLAPSE_CONVICTION'
                            ? 'bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                            : signal.ifca.verdict === 'CONDITIONAL_STRIKE'
                              ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                              : signal.ifca.verdict === 'SCAR_VETO'
                                ? 'bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]'
                                : 'bg-[var(--agq-surface)] text-[var(--agq-muted)]'
                        }`}
                      >
                        {signal.ifca.verdict === 'COLLAPSE_CONVICTION'
                          ? (lang === 'ar' ? `حسم ${signal.ifca.sizeMultiplier.toFixed(2)}×` : `Conviction ${signal.ifca.sizeMultiplier.toFixed(2)}×`)
                          : signal.ifca.verdict === 'CONDITIONAL_STRIKE'
                            ? (lang === 'ar' ? `مشروط ${signal.ifca.sizeMultiplier.toFixed(2)}×` : `Conditional ${signal.ifca.sizeMultiplier.toFixed(2)}×`)
                            : signal.ifca.verdict === 'SCAR_VETO'
                              ? (lang === 'ar' ? 'إسقاط بندبة' : 'Scar Veto')
                              : (lang === 'ar' ? 'صمد المدافع' : 'Hold')}
                      </span>
                    </div>

                    <div className="mt-2 flex items-center gap-2 font-mono text-[10px] tabular-nums">
                      <span className="text-[var(--agq-bull)] font-semibold">
                        {lang === 'ar' ? 'المدّعي' : 'Pros'} {signal.ifca.prosecutorScore.toFixed(0)}
                      </span>
                      <div className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--agq-border)]">
                        <div
                          className="h-full bg-[var(--agq-bull)]"
                          style={{
                            width: `${Math.round((signal.ifca.prosecutorScore / Math.max(1, signal.ifca.prosecutorScore + signal.ifca.defenderScore)) * 100)}%`,
                          }}
                        />
                        <div
                          className="h-full bg-[var(--agq-bear)]/80"
                          style={{
                            width: `${Math.round((signal.ifca.defenderScore / Math.max(1, signal.ifca.prosecutorScore + signal.ifca.defenderScore)) * 100)}%`,
                          }}
                        />
                      </div>
                      <span className="text-[var(--agq-bear)] font-semibold">
                        {lang === 'ar' ? 'المدافع' : 'Def'} {signal.ifca.defenderScore.toFixed(0)}
                      </span>
                    </div>

                    <div className="mt-2 grid grid-cols-3 gap-1.5 text-center font-mono text-[10px] tabular-nums text-[var(--agq-muted)]">
                      <div className="rounded bg-[var(--agq-card)]/80 py-1">
                        <span>{lang === 'ar' ? 'الإلزام' : 'Oblig'} </span>
                        <strong className={signal.ifca.obligationNet >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}>
                          {signal.ifca.obligationNet >= 0 ? '+' : ''}{signal.ifca.obligationNet.toFixed(2)}
                        </strong>
                      </div>
                      <div className="rounded bg-[var(--agq-card)]/80 py-1">
                        <span>{lang === 'ar' ? 'الهامش' : 'Margin'} </span>
                        <strong className="text-[var(--agq-gold)]">
                          {signal.ifca.margin >= 0 ? '+' : ''}{signal.ifca.margin.toFixed(0)}
                        </strong>
                      </div>
                      <div className="rounded bg-[var(--agq-card)]/80 py-1">
                        <span>T{signal.ifca.tensionUnit} · E{signal.ifca.stageEpoch}</span>
                      </div>
                    </div>

                    <p className="mt-2 text-[11px] leading-snug text-[var(--agq-ink)]">
                      {lang === 'ar' ? signal.ifca.briefAr : signal.ifca.briefEn}
                    </p>
                    {ifcaPersonalStats && (ifcaPersonalStats.scars > 0 || ifcaPersonalStats.wins > 0) && (
                      <div className="mt-2 flex items-center justify-between border-t border-[var(--agq-gold-border)]/50 pt-1.5 text-[10px] text-[var(--agq-muted)]">
                        <span>{lang === 'ar' ? 'ذاكرة دفترك المحقونة في Vault C' : 'Personal Journal Seeds in Vault C'}</span>
                        <span className="font-mono font-semibold text-[var(--agq-gold)] tabular-nums">
                          {lang === 'ar'
                            ? `${ifcaPersonalStats.wins} فوز · ${ifcaPersonalStats.scars} ندبة`
                            : `${ifcaPersonalStats.wins}W · ${ifcaPersonalStats.scars}S`}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Unified Brain: Dynamic Exit Guard & Cross-Asset Risk */}
                {unifiedBrain && (
                  <div className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card-soft)] p-3 text-[11px] flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[var(--agq-ink)]">
                        {lang === 'ar' ? 'الحارس الموحد للخروج والمحفظة' : 'Unified Exit & Risk Guard'}
                      </span>
                      <span className="font-mono text-[10px] font-bold text-[var(--agq-gold)] tabular-nums">
                        {unifiedBrain.unifiedSizeMultiplier.toFixed(2)}× · {unifiedBrain.riskAdjustedPct.toFixed(2)}%
                      </span>
                    </div>

                    {unifiedBrain.exitGuard && (
                      <div
                        className={`rounded-lg px-2.5 py-1.5 text-[11px] leading-snug ${
                          unifiedBrain.exitGuard.status === 'PROTECT_PROFIT'
                            ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                            : unifiedBrain.exitGuard.status === 'THESIS_THREATENED' || unifiedBrain.exitGuard.status === 'STOPPED_OUT'
                              ? 'bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]'
                              : unifiedBrain.exitGuard.status === 'TARGET_REACHED'
                                ? 'bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                                : 'bg-[var(--agq-card)] text-[var(--agq-ink)]'
                        }`}
                      >
                        <div className="flex items-center justify-between font-mono text-[10px] font-bold mb-0.5">
                          <span>{unifiedBrain.exitGuard.status.replace('_', ' ')}</span>
                          <span>{unifiedBrain.exitGuard.openR >= 0 ? '+' : ''}{unifiedBrain.exitGuard.openR.toFixed(2)}R</span>
                        </div>
                        <p>{lang === 'ar' ? unifiedBrain.exitGuard.messageAr : unifiedBrain.exitGuard.messageEn}</p>
                      </div>
                    )}

                    <div className="flex flex-col gap-1 text-[10.5px] text-[var(--agq-muted)]">
                      <div>{lang === 'ar' ? unifiedBrain.crossAssetNoteAr : unifiedBrain.crossAssetNoteEn}</div>
                      <div>{lang === 'ar' ? unifiedBrain.sessionNoteAr : unifiedBrain.sessionNoteEn}</div>
                      <div
                        className={
                          unifiedBrain.depthBias === 'ALIGNED'
                            ? 'text-[var(--agq-bull)] font-medium'
                            : unifiedBrain.depthBias === 'OPPOSING'
                              ? 'text-[var(--agq-bear)] font-medium'
                              : ''
                        }
                      >
                        {lang === 'ar' ? unifiedBrain.depthNoteAr : unifiedBrain.depthNoteEn}
                      </div>
                      <div
                        className={
                          unifiedBrain.tapeBias === 'ALIGNED' || unifiedBrain.tapeBias === 'ABSORPTION_SUPPORT'
                            ? 'text-[var(--agq-bull)] font-medium'
                            : unifiedBrain.tapeBias === 'OPPOSING'
                              ? 'text-[var(--agq-bear)] font-medium'
                              : ''
                        }
                      >
                        {lang === 'ar' ? unifiedBrain.tapeNoteAr : unifiedBrain.tapeNoteEn}
                      </div>
                      <div className="text-[var(--agq-gold)]">
                        {lang === 'ar' ? unifiedBrain.strategyAdaptNoteAr : unifiedBrain.strategyAdaptNoteEn}
                      </div>
                      <div className="flex justify-between font-mono text-[10px] pt-1 border-t border-[var(--agq-border)]">
                        <span>{lang === 'ar' ? 'حرارة المحفظة المفتوحة' : 'Open Portfolio Heat'}</span>
                        <strong className={unifiedBrain.openPortfolioHeatPct >= 2.5 ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-ink)]'}>
                          {unifiedBrain.openPortfolioHeatPct.toFixed(2)}%
                        </strong>
                      </div>
                    </div>
                  </div>
                )}

                {/* Dual-Process Cognitive Architecture: FEP + BOCPD + Causal Gate + Global Workspace */}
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
                    <div className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card-soft)] overflow-hidden text-[11px]">
                      <div className="p-3 flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[var(--agq-ink)]">
                            {lang === 'ar' ? 'الإدراك الرياضي · FEP / GWT' : 'Cognitive Core · FEP / GWT'}
                          </span>
                          <span
                            className={`font-mono text-[9.5px] font-bold px-2 py-0.5 rounded-md border ${
                              isSys2
                                ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                                : 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                            }`}
                          >
                            {isSys2 ? 'SYS 2 · IGNITION' : 'SYS 1 · FAST'}
                          </span>
                        </div>

                        <div className="grid grid-cols-4 gap-1.5 text-center font-mono tabular-nums">
                          <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card)] py-1.5 px-1">
                            <div className="text-[9px] text-[var(--agq-subtle)]">F (FEP)</div>
                            <div className={`text-[11px] font-bold ${ws.predictive.status === 'SURPRISE' ? 'text-[var(--agq-bear)]' : ws.predictive.status === 'COHERENT' ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-gold)]'}`}>
                              {ws.predictive.freeEnergy.toFixed(2)}
                            </div>
                          </div>
                          <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card)] py-1.5 px-1">
                            <div className="text-[9px] text-[var(--agq-subtle)]">BOCPD</div>
                            <div className={`text-[11px] font-bold ${ws.bocpd.status === 'SHIFT_DETECTED' ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-ink)]'}`}>
                              {Math.round(ws.bocpd.latest.changepointProb * 100)}%
                            </div>
                          </div>
                          <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card)] py-1.5 px-1">
                            <div className="text-[9px] text-[var(--agq-subtle)]">{lang === 'ar' ? 'سببي' : 'Causal'}</div>
                            <div className="text-[11px] font-bold text-[var(--agq-ink)]">
                              {ws.causal.invariantScore}%
                            </div>
                          </div>
                          <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-card)] py-1.5 px-1">
                            <div className="text-[9px] text-[var(--agq-subtle)]">G(π)</div>
                            <div className={`text-[10.5px] font-bold truncate ${actionTone}`}>
                              {lang === 'ar' ? actionLabelAr[ws.dominantAction] : ws.dominantAction}
                            </div>
                          </div>
                        </div>

                        <p className="text-[10.5px] leading-snug text-[var(--agq-muted)]">
                          {lang === 'ar' ? ws.ignitionReasonAr : ws.ignitionReasonEn}
                        </p>

                        <div className="flex flex-col gap-0.5 text-[10px] text-[var(--agq-muted)]">
                          <div>{lang === 'ar' ? ws.predictive.noteAr : ws.predictive.noteEn}</div>
                          <div>{lang === 'ar' ? ws.bocpd.noteAr : ws.bocpd.noteEn}</div>
                          <div>{lang === 'ar' ? ws.causal.noteAr : ws.causal.noteEn}</div>
                          {ws.causal.journalCounterfactualNoteAr && (
                            <div className="text-[var(--agq-gold)]">
                              {lang === 'ar' ? ws.causal.journalCounterfactualNoteAr : ws.causal.journalCounterfactualNoteEn}
                            </div>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setIntelOpen((p) => ({ ...p, cognitive: !p.cognitive }))}
                        aria-expanded={intelOpen.cognitive}
                        className="flex w-full items-center justify-between border-t border-[var(--agq-border)] px-3 py-2 text-[10.5px] font-semibold text-[var(--agq-ink)] hover:bg-[var(--agq-card)]/70 transition-colors cursor-pointer"
                      >
                        <span>
                          {lang === 'ar'
                            ? `أوزان الانتباه GWT · القائد: ${ws.winningLabelAr}`
                            : `GWT Attention · Winner: ${ws.winningLabelEn}`}
                        </span>
                        <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${intelOpen.cognitive ? 'rotate-180' : ''}`} />
                      </button>

                      {intelOpen.cognitive && (
                        <div className="border-t border-[var(--agq-border)] px-3 py-2.5 flex flex-col gap-2.5 bg-[var(--agq-card)]/40">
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
                                    <span className="text-[var(--agq-ink)] font-medium">
                                      {lang === 'ar' ? a.labelAr : a.labelEn}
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
                            <div className="mb-1 text-[9.5px] font-bold text-[var(--agq-muted)]">
                              {lang === 'ar' ? 'سياسات الطاقة الحرة المتوقعة G(π) — الأقل أفضل' : 'Expected Free Energy G(π) — lower is better'}
                            </div>
                            <div className="grid grid-cols-2 gap-1.5 font-mono text-[9.5px] tabular-nums">
                              {ws.policy.policies.map((pol) => (
                                <div
                                  key={pol.action}
                                  className={`flex items-center justify-between rounded-md border px-2 py-1 ${
                                    pol.action === ws.policy.bestAction
                                      ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)] font-bold'
                                      : 'border-[var(--agq-border)] bg-[var(--agq-card)] text-[var(--agq-muted)]'
                                  }`}
                                >
                                  <span>{lang === 'ar' ? actionLabelAr[pol.action] : pol.action}</span>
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

                {/* Collapsible: Bayesian Factor Breakdown */}
                <div className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card-soft)]/50 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setIntelOpen((p) => ({ ...p, factors: !p.factors }))}
                    aria-expanded={intelOpen.factors}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-start text-[11.5px] font-semibold text-[var(--agq-ink)] hover:bg-[var(--agq-card-soft)] transition-colors cursor-pointer"
                  >
                    <span>{t.factorBreakdown}</span>
                    <span className="flex items-center gap-2 text-[10.5px] font-mono tabular-nums text-[var(--agq-muted)]">
                      <span>{signal.factors.filter((f) => f.active).length}/{signal.factors.length}</span>
                      <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${intelOpen.factors ? 'rotate-180' : ''}`} />
                    </span>
                  </button>
                  {intelOpen.factors && (
                    <div className="flex flex-col gap-1.5 border-t border-[var(--agq-border)] px-3 py-2.5">
                      {signal.factors.map((f) => {
                        const pos = f.logOddsDelta >= 0;
                        const pct = Math.min(100, Math.round((Math.abs(f.logOddsDelta) / 0.55) * 100));
                        return (
                          <div key={f.key} className="flex flex-col gap-0.5 text-[11px]">
                            <div className="flex items-center justify-between gap-2">
                              <span className={f.active ? 'text-[var(--agq-ink)]' : 'text-[var(--agq-subtle)]'}>
                                {lang === 'ar' ? f.detailAr : f.detailEn}
                              </span>
                              <span className={`font-mono tabular-nums ${pos ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                                {pos ? '+' : ''}{f.logOddsDelta.toFixed(2)}
                              </span>
                            </div>
                            <div className="h-1 w-full rounded-full bg-[var(--agq-surface)]">
                              <div
                                className={`h-full rounded-full ${pos ? 'bg-[var(--agq-bull)]' : 'bg-[var(--agq-bear)]'}`}
                                style={{ width: `${Math.max(5, pct)}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Collapsible: Historical Analogs (k-NN) & Markov Regime Matrix */}
                {(signal.analog || snapshot?.markov) && (
                  <div className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card-soft)]/50 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setIntelOpen((p) => ({ ...p, regime: !p.regime }))}
                      aria-expanded={intelOpen.regime}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-start text-[11.5px] font-semibold text-[var(--agq-ink)] hover:bg-[var(--agq-card-soft)] transition-colors cursor-pointer"
                    >
                      <span>{lang === 'ar' ? 'الذاكرة التاريخية ومصفوفة ماركوف' : 'Analogs (k-NN) & Markov'}</span>
                      <span className="flex items-center gap-2 text-[10.5px] font-mono tabular-nums text-[var(--agq-gold)]">
                        {signal.analog ? `WR ${signal.analog.winRatePct.toFixed(0)}%` : ''}
                        {signal.analog && snapshot?.markov ? ' · ' : ''}
                        {snapshot?.markov ? `${(snapshot.markov.reversalProbability * 100).toFixed(0)}%` : ''}
                        <ChevronDown className={`h-3.5 w-3.5 text-[var(--agq-muted)] transition-transform duration-200 ${intelOpen.regime ? 'rotate-180' : ''}`} />
                      </span>
                    </button>
                    {intelOpen.regime && (
                      <div className="flex flex-col gap-3 border-t border-[var(--agq-border)] px-3 py-2.5">
                        {signal.analog && (
                          <div className="text-[11px]">
                            <div className="flex items-baseline justify-between">
                              <span className="font-semibold text-[var(--agq-ink)]">{t.analogTitle}</span>
                              <span className="font-mono text-[var(--agq-muted)]">n={signal.analog.count} · {signal.analog.avgSimilarityPct}%</span>
                            </div>
                            <div className="mt-1.5 grid grid-cols-3 gap-2 font-mono tabular-nums">
                              <div><span className="text-[var(--agq-subtle)]">WR</span><div className="font-bold text-[var(--agq-ink)]">{signal.analog.winRatePct.toFixed(0)}%</div></div>
                              <div><span className="text-[var(--agq-subtle)]">Avg R</span><div className={signal.analog.avgR >= 0 ? 'font-bold text-[var(--agq-bull)]' : 'font-bold text-[var(--agq-bear)]'}>{signal.analog.avgR >= 0 ? '+' : ''}{signal.analog.avgR.toFixed(2)}R</div></div>
                              <div><span className="text-[var(--agq-subtle)]">Range</span><div className="text-[var(--agq-muted)]">{signal.analog.worstR.toFixed(1)}/+{signal.analog.bestR.toFixed(1)}</div></div>
                            </div>
                          </div>
                        )}
                        {snapshot?.markov && (
                          <div className={signal.analog ? 'border-t border-[var(--agq-border)] pt-2.5' : ''}>
                            <div className="flex items-baseline justify-between mb-1.5">
                              <span className="font-semibold text-[var(--agq-ink)]">{t.markovTitle}</span>
                              <span className="font-mono text-[11px] text-[var(--agq-gold)]">
                                {(snapshot.markov.reversalProbability * 100).toFixed(0)}%
                              </span>
                            </div>
                            <table className="w-full text-[11px] font-mono tabular-nums">
                              <thead>
                                <tr className="border-b border-[var(--agq-border)] text-[var(--agq-subtle)]">
                                  <th className="py-1 text-start font-medium">{t.fromTo}</th>
                                  {REGIME_KEYS.map((col) => <th key={col} className="py-1 text-end font-medium">{regimeLabel(col)}</th>)}
                                </tr>
                              </thead>
                              <tbody>
                                {REGIME_KEYS.map((row) => (
                                  <tr key={row} className={snapshot.markov.currentRegime === row ? 'bg-[var(--agq-gold-soft)]' : ''}>
                                    <td className="py-1 font-sans text-[var(--agq-ink)]">{regimeLabel(row)}</td>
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
              </>
            )}

            {/* Collapsible: Quick Recent Signals List */}
            {snapshot && snapshot.signals.length > 0 && (
              <div className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card-soft)]/50 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setIntelOpen((p) => ({ ...p, log: !p.log }))}
                  aria-expanded={intelOpen.log}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-start text-[11.5px] font-semibold text-[var(--agq-ink)] hover:bg-[var(--agq-card-soft)] transition-colors cursor-pointer"
                >
                  <span>{t.signalLogTitle}</span>
                  <span className="flex items-center gap-2 text-[10.5px] font-mono tabular-nums text-[var(--agq-muted)]">
                    <span>{Math.min(20, snapshot.signals.length)}</span>
                    <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${intelOpen.log ? 'rotate-180' : ''}`} />
                  </span>
                </button>
                {intelOpen.log && (
                  <div className="flex flex-col divide-y divide-[var(--agq-border)] border-t border-[var(--agq-border)] px-3 py-1">
                    {[...snapshot.signals].reverse().slice(0, 20).map((sg) => (
                      <button
                        key={sg.id}
                        type="button"
                        onClick={() => onSelectSignal(sg)}
                        className={`flex items-center justify-between gap-2 py-2 text-start text-[11px] cursor-pointer ${
                          signal?.id === sg.id ? 'bg-[var(--agq-gold-soft)] px-2 rounded-lg' : ''
                        }`}
                      >
                        <span className={`font-semibold ${sg.direction === 'BOTTOM_LONG' ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                          {sg.direction === 'BOTTOM_LONG' ? '▲ B' : '▼ S'} · {sg.grade}
                        </span>
                        <span className="truncate text-[var(--agq-muted)]">
                          {formatTimestamp(sg.time, sg.interval, lang)}
                        </span>
                        {sg.ifca && (
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${
                              sg.ifca.verdict === 'COLLAPSE_CONVICTION'
                                ? 'bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                                : sg.ifca.verdict === 'CONDITIONAL_STRIKE'
                                  ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                                  : sg.ifca.verdict === 'SCAR_VETO'
                                    ? 'bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]'
                                    : 'bg-[var(--agq-surface)] text-[var(--agq-muted)]'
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
        )}

        {/* TAB 3: PERFORMANCE SUMMARY */}
        {deskTab === 'perf' && (
          <div className="flex flex-col gap-3.5 text-xs">
            {backtest ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { lbl: t.metricWinRate, val: `${backtest.metrics.winRatePct.toFixed(1)}%`, tone: 'text-[var(--agq-ink)]' },
                    { lbl: t.metricProfitFactor, val: backtest.metrics.profitFactor.toFixed(2), tone: backtest.metrics.profitFactor >= 1 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]' },
                    { lbl: t.metricExpectancy, val: `${backtest.metrics.expectancyR >= 0 ? '+' : ''}${backtest.metrics.expectancyR.toFixed(2)}R`, tone: backtest.metrics.expectancyR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]' },
                    { lbl: t.metricMaxDd, val: `-${backtest.metrics.maxDrawdownPct.toFixed(1)}%`, tone: 'text-[var(--agq-bear)]' },
                  ].map((k) => (
                    <div key={k.lbl} className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card-soft)] p-3">
                      <div className="text-[10px] text-[var(--agq-muted)]">{k.lbl}</div>
                      <div className={`mt-1 font-mono text-base font-bold tabular-nums ${k.tone}`}>{k.val}</div>
                    </div>
                  ))}
                </div>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ highPrecisionOnly: !settings.highPrecisionOnly })}
                    className={`rounded-xl border px-3 py-2 text-start text-[11px] font-semibold cursor-pointer ${
                      settings.highPrecisionOnly
                        ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                        : 'border-[var(--agq-border)] bg-[var(--agq-card)] text-[var(--agq-muted)]'
                    }`}
                  >
                    {t.precisionLabel}: {settings.highPrecisionOnly ? t.precisionOn : t.precisionOff}
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ usePartialTp: !settings.usePartialTp })}
                    className={`rounded-xl border px-3 py-2 text-start text-[11px] font-semibold cursor-pointer ${
                      settings.usePartialTp
                        ? 'border-[var(--agq-info)] bg-[var(--agq-info-soft)] text-[var(--agq-info)]'
                        : 'border-[var(--agq-border)] bg-[var(--agq-card)] text-[var(--agq-muted)]'
                    }`}
                  >
                    {t.partialTpLabel}: {settings.usePartialTp ? t.partialTpOn : t.partialTpOff}
                  </button>
                </div>
              </>
            ) : (
              <p className="py-6 text-center text-[var(--agq-muted)]">—</p>
            )}
          </div>
        )}

        {/* TAB 4: CHART LAYERS — Executive Icon-Backed Interactive Cards + Instant Presets */}
        {deskTab === 'layers' && (
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[11px] font-bold text-[var(--agq-muted)]">
                {lang === 'ar' ? 'طبقات الشارت الاحترافية' : 'Chart Visual Layers'}
              </span>
              <span className="font-mono text-[10.5px] font-bold tabular-nums text-[var(--agq-gold)]">
                {activeOverlayCount}/{overlayRows.length} {lang === 'ar' ? 'مفعّلة' : 'ON'}
              </span>
            </div>

            {onApplyOverlayPreset && (
              <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)] p-1">
                {(
                  [
                    {
                      id: 'core',
                      label: lang === 'ar' ? 'نظيف (أساسي)' : 'Clean Core',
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
                      },
                    },
                    {
                      id: 'smc',
                      label: lang === 'ar' ? 'هيكلي SMC' : 'SMC Focus',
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
                      },
                    },
                    {
                      id: 'full',
                      label: lang === 'ar' ? 'الكل (9)' : 'Full Suite',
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
                      className={`rounded-lg px-2 py-1.5 text-[10.5px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                        isMatch
                          ? 'bg-[var(--agq-card)] text-[var(--agq-gold)] shadow-xs'
                          : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex flex-col gap-2">
              {overlayRows.map((row) => {
                const Icon = row.icon;
                const on = overlays[row.key];
                const iconTone = !on
                  ? 'border-[var(--agq-border)] bg-[var(--agq-surface)] text-[var(--agq-muted)]'
                  : row.accent === 'bull'
                    ? 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                    : row.accent === 'info'
                      ? 'border-[var(--agq-info)]/35 bg-[var(--agq-info-soft)] text-[var(--agq-info)]'
                      : 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]';
                return (
                  <button
                    key={row.key}
                    type="button"
                    onClick={() => onToggleOverlay(row.key)}
                    className={`group flex items-center justify-between gap-3 rounded-2xl border p-2.5 text-start transition-all cursor-pointer ${
                      on
                        ? 'border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)]/80 hover:border-[var(--agq-gold-border)]'
                        : 'border-[var(--agq-border)] bg-[var(--agq-card)]/60 opacity-75 hover:opacity-100'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-colors ${iconTone}`}>
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="flex flex-col min-w-0">
                        <span className="text-[11.5px] font-bold text-[var(--agq-ink)] truncate">
                          {lang === 'ar' ? row.ar : row.en}
                        </span>
                        <span className="text-[10px] text-[var(--agq-muted)] truncate">
                          {lang === 'ar' ? row.descAr : row.descEn}
                        </span>
                      </div>
                    </div>
                    <span
                      className={`relative inline-flex h-5.5 w-10 shrink-0 items-center rounded-full border transition-colors ${
                        on
                          ? 'border-[var(--agq-gold)] bg-[var(--agq-gold)]'
                          : 'border-[var(--agq-border-strong)] bg-[var(--agq-surface)]'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-all ${
                          on ? 'end-0.5' : 'start-0.5'
                        }`}
                      />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Quick Journal Actions, PWA Install & Desktop Shortcut Guide */}
        <div className="mt-4 flex flex-col gap-2.5 border-t border-[var(--agq-border)] pt-3">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleSave}
              disabled={!signal}
              className="flex items-center justify-center gap-1.5 rounded-xl bg-[var(--agq-gold)] px-3 py-2 text-[11px] font-bold text-white disabled:opacity-45 cursor-pointer"
            >
              {savedId === signal?.id ? <Check className="h-3.5 w-3.5 shrink-0" /> : <BookmarkPlus className="h-3.5 w-3.5 shrink-0" />}
              <span className="truncate">{savedId === signal?.id ? t.savedToast : t.saveToJournal}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('journal')}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] px-3 py-2 text-[11px] font-semibold text-[var(--agq-ink)] hover:border-[var(--agq-gold)] cursor-pointer"
            >
              <BookOpen className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{lang === 'ar' ? 'سجل الصفقات' : 'Journal'}</span>
            </button>
          </div>
          <PWAInstallButton lang={lang} />
          <div className="hidden lg:flex flex-col gap-1.5 rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/55 p-2.5 text-[10px]">
            <div className="font-bold text-[var(--agq-muted)]">
              {lang === 'ar' ? 'اختصارات لوحة المفاتيح' : 'Keyboard Shortcuts'}
            </div>
            <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[var(--agq-muted)]">
              {[
                { key: '1–6', label: lang === 'ar' ? 'الفريم' : 'Timeframe' },
                { key: 'D', label: lang === 'ar' ? 'المكتب' : 'Desk' },
                { key: 'R', label: lang === 'ar' ? 'ملاءمة' : 'Auto-fit' },
                { key: 'J', label: lang === 'ar' ? 'الأحدث' : 'Latest' },
                { key: 'F', label: lang === 'ar' ? 'ملء الشاشة' : 'Fullscreen' },
                { key: 'T', label: lang === 'ar' ? 'المظهر' : 'Theme' },
              ].map((s) => (
                <div key={s.key} className="flex items-center justify-between gap-1">
                  <span>{s.label}</span>
                  <kbd
                    dir="ltr"
                    className="rounded border border-[var(--agq-border-strong)] bg-[var(--agq-card)] px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-[var(--agq-ink)]"
                  >
                    {s.key}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      </aside>
    </>
  );
}
