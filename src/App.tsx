import { Minimize2 } from 'lucide-react';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppHeader } from './components/AppHeader';
import { ChartRadarOverlay } from './components/ChartRadarOverlay';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/OfflineIndicator';
import { TradingChart, type ChartOverlays } from './components/TradingChart';
import { TrapCageOverlay } from './components/TrapCageOverlay';
import type { DeskTab } from './components/IntelligenceDesk';
import { useFirebaseAuth } from './contexts/FirebaseContext';
import { useAutoTickBacktest } from './hooks/useAutoTickBacktest';
import { useAutoJournalSync, useCloudJournal } from './hooks/useCloudJournal';
import { useEconomicCalendar } from './hooks/useEconomicCalendar';
import { useLiveMarketFeed } from './hooks/useLiveMarketFeed';
import { useMacroIntel } from './hooks/useMacroIntel';
import { useMarketArchiveAndTraining } from './hooks/useMarketArchiveAndTraining';
import { useActiveSignalAudit, useRadarScanner } from './hooks/useRadarScanner';
import { useThrottledValue } from './hooks/useThrottledValue';
import { TRANSLATIONS } from './i18n/translations';
import { lazyWithRetry } from './lib/lazyRetry';
import { recordNonFatal } from './lib/safeError';
import { hydrateSettingsMap, readJsonStorage, STORAGE_KEYS, writeJsonStorage } from './lib/storage';
import { evaluateDataQuality, type DataQualityReport } from './quant/dataQuality';
import { runAnalysisAndBacktest } from './quant/engine';
import { applyBrokerPriceOffset, roundPrice } from './quant/engineMetrics';
import { evaluateIfcaBundle } from './quant/ifcaEngine';
import { buildMarketPathProjection } from './quant/marketPath';
import { getSniperWindowBars } from './quant/sniper';
import { resolveSignalOutcome } from './quant/tradeMap';
import { FAST_LOOKBACK_BARS, formatTrainingSpan } from './quant/trainingStatus';
import type {
  ActiveTab,
  BacktestTrade,
  Candle,
  EngineMode,
  EngineSettings,
  Language,
  MarketDataset,
  MarketSymbol,
  QuantSignal,
  Timeframe,
} from './quant/types';
import { evaluateUnifiedBrain } from './quant/unifiedBrain';
import { isPriceCompatible, TIMEFRAMES } from './services/marketClient';

const JournalView = lazyWithRetry(() =>
  import('./components/JournalView').then((m) => ({ default: m.JournalView })),
);
const IntelligenceDesk = lazyWithRetry(() =>
  import('./components/IntelligenceDesk').then((m) => ({ default: m.IntelligenceDesk })),
);

const EMPTY_TRADES: BacktestTrade[] = [];

const DEFAULT_OVERLAYS: ChartOverlays = {
  zones: true,
  smcFull: false,
  ote: false,
  signals: true,
  ema: true,
  sessions: false,
  cvd: true,
  volumeProfile: true,
  radarArcs: false,
  sniper: true,
};

export default function App() {
  const [lang, setLang] = useState<Language>(() =>
    readJsonStorage<Language>(STORAGE_KEYS.lang, 'ar') === 'en' ? 'en' : 'ar',
  );
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEYS.theme);
      if (saved) {
        const parsed = JSON.parse(saved) as string;
        if (parsed === 'dark' || parsed === 'light') return parsed;
      }
      if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark';
    } catch (err) {
      recordNonFatal('app:themeInit', err);
    }
    return 'light';
  });
  const [engineMode, setEngineMode] = useState<EngineMode>(() =>
    readJsonStorage<EngineMode>(STORAGE_KEYS.engineMode, 'IFCA') === 'BASELINE' ? 'BASELINE' : 'IFCA',
  );
  const [tab, setTab] = useState<ActiveTab>('terminal');
  const symbol: MarketSymbol = 'XAUUSD';
  const [interval, setInterval] = useState<Timeframe>('15m');
  const [deskOpen, setDeskOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : false,
  );
  const [requestedDeskTab, setRequestedDeskTab] = useState<{ tab: DeskTab; nonce: number } | null>(null);
  const deskReqSeqRef = useRef(0);
  const [autoFitKey, setAutoFitKey] = useState(0);
  const [jumpLatestKey, setJumpLatestKey] = useState(0);
  const [chartFullscreen, setChartFullscreen] = useState(false);
  const shellRef = useRef<HTMLDivElement | null>(null);

  const [settingsBySymbol, setSettingsBySymbol] = useState<Record<MarketSymbol, EngineSettings>>(() =>
    hydrateSettingsMap(
      readJsonStorage<Partial<Record<MarketSymbol, Partial<EngineSettings>>>>(STORAGE_KEYS.settings, {}),
    ),
  );
  const [overlays, setOverlays] = useState<ChartOverlays>(DEFAULT_OVERLAYS);
  const lookbackBars = FAST_LOOKBACK_BARS;

  const [selectedSignalId, setSelectedSignalId] = useState<string | null>(null);
  const [focusSignalTime, setFocusSignalTime] = useState<number | null>(null);
  const [soundAlerts, setSoundAlerts] = useState<boolean>(false);

  const {
    user,
    authReady,
    profileReady,
    authBusy,
    authError,
    signInWithGoogle,
    signOutUser,
  } = useFirebaseAuth();

  const {
    isCloudJournalActive,
    cloudUid,
    localJournal,
    cloudJournal,
    cloudLoading,
    cloudSyncedUid,
    journalSyncError,
    setJournalSyncError,
    migratingLocal,
    autoJournalEnabled,
    setAutoJournalEnabled,
    autoSyncBusy,
    setAutoSyncBusy,
    dismissedAutoIds,
    journal,
    journalRef,
    seedJournalEntries,
    localDraftCount,
    attemptedAutoIdsRef,
    autoSyncInFlightRef,
    setLocalJournal,
    handleJournalAdd,
    handleJournalUpdate,
    handleJournalDelete,
    handleJournalImport,
    handleMigrateLocalToCloud,
    handleSaveSignalToJournal,
  } = useCloudJournal({ user, authReady, profileReady, lang });

  const resetLiveTickRef = useRef<() => void>(() => {});
  const setDatasetIsFallbackRef = useRef<(isFallback: boolean) => void>(() => {});

  const {
    dataset,
    loading,
    errorMsg,
    mtfContext,
    htfCandles,
    autoDeepTrain,
    setAutoDeepTrain,
    deepTrainStatus,
    deepLastTrainedAt,
    deepBatchProgress,
    deepLastError,
    archiveSummaries,
    clientHtfCacheRef,
    fetchMarketData,
    runDeepTrainForInterval,
    handleTriggerDeepTrainAll,
  } = useMarketArchiveAndTraining({
    symbol,
    interval,
    lookbackBars,
    lang,
    resetLiveTickRef,
    setDatasetIsFallbackRef,
  });

  const {
    wsConnected,
    primaryVenue,
    connectedVenues,
    lastTickAt,
    liveTick,
    livePriceOverride,
    depth,
    tape,
    subscribeLiveTick,
    resetLiveTick,
    setDatasetIsFallback,
  } = useLiveMarketFeed({
    tab,
    symbol,
    dataset,
  });
  resetLiveTickRef.current = resetLiveTick;
  setDatasetIsFallbackRef.current = setDatasetIsFallback;

  const slowLiveOverride = useThrottledValue(livePriceOverride, 750);
  const slowDepth = useThrottledValue(depth, 750);
  const slowTape = useThrottledValue(tape, 750);

  const t = TRANSLATIONS[lang];
  const currentSettings = settingsBySymbol[symbol];
  const newsShieldEnabled = currentSettings.newsShieldEnabled !== false;
  const { lockout: newsLockout, available: calendarAvailable } = useEconomicCalendar(newsShieldEnabled);
  const macroIntel = useMacroIntel(true);
  const brokerOffset =
    typeof currentSettings.brokerPriceOffset === 'number' && Number.isFinite(currentSettings.brokerPriceOffset)
      ? currentSettings.brokerPriceOffset
      : 0;

  const calibratedDataset = useMemo<MarketDataset | null>(() => {
    if (!dataset) return null;
    if (Math.abs(brokerOffset) < 1e-6) return dataset;
    return {
      ...dataset,
      candles: applyBrokerPriceOffset(dataset.candles, brokerOffset),
      spotPrice: dataset.spotPrice !== null ? roundPrice(dataset.spotPrice + brokerOffset) : null,
    };
  }, [dataset, brokerOffset]);

  const calibratedHtfCandles = useMemo<Partial<Record<Timeframe, Candle[]>>>(() => {
    if (Math.abs(brokerOffset) < 1e-6) return htfCandles;
    const shifted: Partial<Record<Timeframe, Candle[]>> = {};
    for (const [k, bars] of Object.entries(htfCandles)) {
      if (bars && bars.length > 0) {
        shifted[k as Timeframe] = applyBrokerPriceOffset(bars, brokerOffset);
      }
    }
    return shifted;
  }, [htfCandles, brokerOffset]);

  const calibratedLiveOverride =
    livePriceOverride !== null ? roundPrice(livePriceOverride + brokerOffset) : null;
  const calibratedSlowLiveOverride =
    slowLiveOverride !== null ? roundPrice(slowLiveOverride + brokerOffset) : null;

  const calibratedLiveTick = useMemo(() => {
    if (!liveTick || Math.abs(brokerOffset) < 1e-6) return liveTick;
    return {
      ...liveTick,
      open: roundPrice(liveTick.open + brokerOffset),
      high: roundPrice(liveTick.high + brokerOffset),
      low: roundPrice(liveTick.low + brokerOffset),
      close: roundPrice(liveTick.close + brokerOffset),
    };
  }, [liveTick, brokerOffset]);

  const subscribeCalibratedLiveTick = useCallback(
    (listener: (tick: Candle) => void) => {
      if (Math.abs(brokerOffset) < 1e-6) return subscribeLiveTick(listener);
      return subscribeLiveTick((tick) => {
        listener({
          ...tick,
          open: roundPrice(tick.open + brokerOffset),
          high: roundPrice(tick.high + brokerOffset),
          low: roundPrice(tick.low + brokerOffset),
          close: roundPrice(tick.close + brokerOffset),
        });
      });
    },
    [subscribeLiveTick, brokerOffset],
  );

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) setChartFullscreen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setChartFullscreen(false);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key >= '1' && e.key <= '8') {
        const nextIv = TIMEFRAMES[Number(e.key) - 1];
        if (nextIv) {
          e.preventDefault();
          setInterval(nextIv);
          setSelectedSignalId(null);
          setFocusSignalTime(null);
          setTab('terminal');
        }
        return;
      }

      const lower = e.key.toLowerCase();
      if (lower === 'd') {
        e.preventDefault();
        setDeskOpen((v) => !v);
      } else if (lower === 't') {
        e.preventDefault();
        setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
      } else if (tab === 'terminal') {
        if (lower === 'r') {
          e.preventDefault();
          setAutoFitKey((k) => k + 1);
        } else if (lower === 'j') {
          e.preventDefault();
          setJumpLatestKey((k) => k + 1);
        } else if (lower === 'f') {
          e.preventDefault();
          const el = shellRef.current;
          if (document.fullscreenElement) {
            setChartFullscreen(false);
            void document.exitFullscreen().catch(() => {});
          } else {
            setChartFullscreen((prev) => {
              const next = !prev;
              if (next) {
                setDeskOpen(false);
                void el?.requestFullscreen?.().catch(() => {});
              }
              return next;
            });
          }
        }
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [tab]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    writeJsonStorage(STORAGE_KEYS.lang, lang);
  }, [lang]);

  useEffect(() => {
    const isDark = theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    const metaColor = isDark ? '#0B0F17' : '#FAF8F4';
    document.querySelectorAll('meta[name="theme-color"]').forEach((el) => {
      el.setAttribute('content', metaColor);
    });
    writeJsonStorage(STORAGE_KEYS.theme, theme);
  }, [theme]);

  useEffect(() => {
    writeJsonStorage(STORAGE_KEYS.engineMode, engineMode);
  }, [engineMode]);

  useEffect(() => {
    writeJsonStorage(STORAGE_KEYS.settings, settingsBySymbol);
  }, [settingsBySymbol]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!e.newValue || e.key !== STORAGE_KEYS.settings) return;
      try {
        setSettingsBySymbol(
          hydrateSettingsMap(
            JSON.parse(e.newValue) as Partial<Record<MarketSymbol, Partial<EngineSettings>>>,
          ),
        );
      } catch (err) {
        recordNonFatal('app:crossTabSettingsSync', err);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const updateSettings = useCallback(
    (patch: Partial<EngineSettings>) => {
      setSettingsBySymbol((prev) => ({
        ...prev,
        [symbol]: { ...prev[symbol], ...patch },
      }));
    },
    [symbol],
  );

  const toggleOverlay = useCallback((key: keyof ChartOverlays) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const applyOverlayPreset = useCallback((next: ChartOverlays) => {
    setOverlays(next);
  }, []);

  const computed = useMemo(() => {
    if (
      !calibratedDataset ||
      calibratedDataset.symbol !== symbol ||
      calibratedDataset.interval !== interval ||
      calibratedDataset.candles.length < 30
    ) {
      return null;
    }
    return runAnalysisAndBacktest(
      symbol,
      interval,
      calibratedDataset.candles,
      currentSettings,
      mtfContext,
      calibratedHtfCandles,
      seedJournalEntries,
    );
  }, [calibratedDataset, symbol, interval, currentSettings, mtfContext, calibratedHtfCandles, seedJournalEntries]);

  const rawSnapshot = computed?.snapshot ?? null;
  const backtest = computed?.backtest ?? null;

  const autoBacktest = useAutoTickBacktest({
    symbol,
    interval,
    backtest,
    settings: currentSettings,
    enabled: true,
  });

  const ifcaBundle = useMemo(() => {
    if (!rawSnapshot) return null;
    return evaluateIfcaBundle(rawSnapshot, backtest, seedJournalEntries);
  }, [rawSnapshot, backtest, seedJournalEntries]);

  const ifcaEvaluated = ifcaBundle?.evaluated ?? null;
  const snapshot = ifcaEvaluated?.snapshot ?? rawSnapshot;
  const ifcaComparison = ifcaBundle?.comparison ?? null;

  const displaySnapshot = useMemo(() => {
    if (!snapshot) return null;
    if (engineMode === 'BASELINE') return snapshot;
    return {
      ...snapshot,
      signals: snapshot.signals.filter((s) => (s.ifca?.sizeMultiplier ?? 0) > 0),
    };
  }, [snapshot, engineMode]);

  const backtestTrades = useMemo(() => backtest?.trades ?? EMPTY_TRADES, [backtest]);

  const tradeBySignalId = useMemo(() => {
    const map = new Map<string, BacktestTrade>();
    for (const tr of backtestTrades) map.set(tr.signalId, tr);
    return map;
  }, [backtestTrades]);

  // Keep ONLY freshly discovered, active/live (unclosed) signals within the active timeframe's discovery window (60 small / 30 large)
  const prevFreshSnapRef = useRef<typeof displaySnapshot>(null);
  const prevFreshKeyRef = useRef<string>('');
  const prevFreshArrRef = useRef<QuantSignal[]>([]);
  const freshSignals = useMemo<QuantSignal[]>(() => {
    if (!displaySnapshot || displaySnapshot.symbol !== symbol || displaySnapshot.interval !== interval) {
      prevFreshSnapRef.current = null;
      prevFreshKeyRef.current = '';
      prevFreshArrRef.current = [];
      return prevFreshArrRef.current;
    }
    const candles = displaySnapshot.candles;
    if (candles.length === 0 || displaySnapshot.signals.length === 0) {
      prevFreshSnapRef.current = displaySnapshot;
      prevFreshKeyRef.current = '';
      if (prevFreshArrRef.current.length !== 0) {
        prevFreshArrRef.current = [];
      }
      return prevFreshArrRef.current;
    }
    const windowBars = getSniperWindowBars(interval);
    const lastIdx = candles.length - 1;
    const liveSpot =
      calibratedSlowLiveOverride !== null &&
      !calibratedDataset?.isFallback &&
      isPriceCompatible(calibratedSlowLiveOverride, candles[lastIdx].close)
        ? calibratedSlowLiveOverride
        : calibratedDataset?.spotPrice ?? candles[lastIdx].close;

    const next = displaySnapshot.signals.filter((sig) => {
      const barsAgo = lastIdx - sig.barIndex;
      if (barsAgo < 0 || barsAgo > windowBars) return false;
      const tr = tradeBySignalId.get(sig.id) ?? null;
      const outcome = resolveSignalOutcome(sig, candles, tr, currentSettings, liveSpot);
      return !outcome.isClosed;
    });
    const nextKey = next.map((s) => s.id).join('|');
    if (prevFreshSnapRef.current === displaySnapshot && prevFreshKeyRef.current === nextKey) {
      return prevFreshArrRef.current;
    }
    prevFreshSnapRef.current = displaySnapshot;
    prevFreshKeyRef.current = nextKey;
    prevFreshArrRef.current = next;
    return next;
  }, [displaySnapshot, symbol, interval, calibratedDataset, calibratedSlowLiveOverride, tradeBySignalId, currentSettings]);

  const chartDisplaySnapshot = useMemo(() => {
    if (!displaySnapshot) return null;
    if (displaySnapshot.symbol !== symbol || displaySnapshot.interval !== interval) return null;
    return {
      ...displaySnapshot,
      signals: freshSignals,
    };
  }, [displaySnapshot, symbol, interval, freshSignals]);

  const activeTimeframeSniper = useMemo(() => {
    if (!chartDisplaySnapshot) return null;
    return chartDisplaySnapshot.sniper ?? null;
  }, [chartDisplaySnapshot]);

  const dataQuality = useMemo<DataQualityReport | null>(() => {
    if (!dataset) return null;
    const report = evaluateDataQuality({
      candles: dataset.candles,
      interval: dataset.interval,
      source: dataset.source,
      fetchedAt: dataset.fetchedAt,
      isLive: dataset.isLive,
      isFallback: dataset.isFallback,
    });
    return dataset.connectionStatus === 'HISTORICAL_ONLY'
      ? { ...report, status: 'HISTORICAL_ONLY', isLive: false }
      : report;
  }, [dataset]);

  const marketPath = useMemo(() => buildMarketPathProjection(chartDisplaySnapshot), [chartDisplaySnapshot]);

  const activeTimeframeRadarItems = useActiveSignalAudit({
    chartDisplaySnapshot,
    freshSignals,
    symbol,
    interval,
    dataset,
    calibratedDataset,
    calibratedSlowLiveOverride,
    dataQuality,
  });

  useAutoJournalSync({
    autoJournalEnabled,
    authReady,
    cloudUid,
    cloudLoading,
    cloudSyncedUid,
    cloudJournal,
    journal,
    dismissedAutoIds,
    dataset,
    snapshot,
    displaySnapshot,
    backtestTrades,
    currentSettings,
    slowLiveOverride,
    lang,
    attemptedAutoIdsRef,
    autoSyncInFlightRef,
    setAutoSyncBusy,
    setJournalSyncError,
    setLocalJournal,
  });

  const { radarItems, radarScanning, runRadarScan } = useRadarScanner({
    symbol,
    interval,
    lookbackBars,
    tab,
    settingsBySymbol,
    soundAlerts,
    engineMode,
    newsLocked: newsLockout.isLocked,
    clientHtfCacheRef,
    journalRef,
    fetchMarketData,
  });

  const ifcaCounts = useMemo(
    () => (ifcaEvaluated ? { approved: ifcaEvaluated.approvedCount, total: ifcaEvaluated.totalCount } : null),
    [ifcaEvaluated],
  );

  const ifcaPersonalStats = useMemo(
    () =>
      ifcaEvaluated
        ? { scars: ifcaEvaluated.personalScarsUsed, wins: ifcaEvaluated.personalVictoriesUsed }
        : null,
    [ifcaEvaluated],
  );

  const selectedSignal = useMemo<QuantSignal | null>(() => {
    if (freshSignals.length === 0) return null;
    if (selectedSignalId) {
      const found = freshSignals.find((s) => s.id === selectedSignalId);
      if (found) return found;
    }
    return freshSignals[freshSignals.length - 1];
  }, [freshSignals, selectedSignalId]);

  const handleSelectSignal = useCallback((sig: QuantSignal) => {
    setSelectedSignalId(sig.id);
    setFocusSignalTime(sig.time);
  }, []);

  const handleOpenDesk = useCallback((section?: DeskTab) => {
    if (section) {
      setRequestedDeskTab({ tab: section, nonce: ++deskReqSeqRef.current });
    }
    setDeskOpen(true);
  }, []);
  const handleToggleEngineMode = useCallback(
    () => setEngineMode((prev) => (prev === 'IFCA' ? 'BASELINE' : 'IFCA')),
    [],
  );

  const handleChangeInterval = useCallback((nextIv: Timeframe) => {
    setInterval(nextIv);
    setSelectedSignalId(null);
    setFocusSignalTime(null);
  }, []);

  const handleOpenFromRadar = useCallback(
    (sym: MarketSymbol, iv: Timeframe, sigTime: number) => {
      setInterval(iv);
      setFocusSignalTime(sigTime);
      if (sym === symbol && iv === interval) {
        const match = freshSignals.find((s) => s.time === sigTime);
        if (match) setSelectedSignalId(match.id);
      }
      setTab('terminal');
    },
    [symbol, interval, freshSignals],
  );

  const handleToggleFullscreen = useCallback(() => {
    const el = shellRef.current;
    if (chartFullscreen || document.fullscreenElement) {
      setChartFullscreen(false);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      return;
    }
    setTab('terminal');
    setDeskOpen(false);
    setChartFullscreen(true);
    void el?.requestFullscreen?.().catch(() => {});
  }, [chartFullscreen]);

  const handleToggleTheme = useCallback(
    () => setTheme((prev) => (prev === 'light' ? 'dark' : 'light')),
    [],
  );

  const handleToggleDesk = useCallback(() => {
    if (tab !== 'terminal') {
      setDeskOpen(false);
      setTab('terminal');
      return;
    }
    setDeskOpen((v) => !v);
  }, [tab]);

  const handleToggleSniper = useCallback(() => toggleOverlay('sniper'), [toggleOverlay]);
  const handleFocusSniper = useCallback((time: number) => {
    setFocusSignalTime(time);
    setTab('terminal');
  }, []);
  const handleToggleSound = useCallback(() => setSoundAlerts((v) => !v), []);
  const handleToggleLang = useCallback(
    () => setLang((prev) => (prev === 'ar' ? 'en' : 'ar')),
    [],
  );
  const handleAutoFit = useCallback(() => setAutoFitKey((k) => k + 1), []);
  const handleJumpLatest = useCallback(() => setJumpLatestKey((k) => k + 1), []);
  const handleRefresh = useCallback(() => {
    void fetchMarketData(symbol, interval, lookbackBars, true);
  }, [fetchMarketData, symbol, interval, lookbackBars]);
  const handleRadarScanAll = useCallback(() => {
    void fetchMarketData(symbol, interval, lookbackBars, true);
    void runRadarScan();
  }, [fetchMarketData, symbol, interval, lookbackBars, runRadarScan]);

  const handleNavigateTab = useCallback((target: ActiveTab) => {
    setTab(target);
    if (target === 'terminal') {
      setDeskOpen(false);
    }
  }, []);

  const datasetLastClose = calibratedDataset?.candles.length
    ? calibratedDataset.candles[calibratedDataset.candles.length - 1].close
    : null;
  const safeLiveOverride =
    calibratedLiveOverride !== null &&
    !calibratedDataset?.isFallback &&
    datasetLastClose !== null &&
    isPriceCompatible(calibratedLiveOverride, datasetLastClose)
      ? calibratedLiveOverride
      : null;
  const livePrice = safeLiveOverride ?? calibratedDataset?.spotPrice ?? datasetLastClose;
  const slowLivePrice = useThrottledValue(livePrice, 600);
  const baseChangePct = calibratedDataset?.change24hPct ?? 0;
  const changePct = (() => {
    if (
      livePrice !== null &&
      datasetLastClose !== null &&
      datasetLastClose > 0 &&
      Number.isFinite(baseChangePct) &&
      baseChangePct > -99
    ) {
      const ref24h = datasetLastClose / (1 + baseChangePct / 100);
      if (ref24h > 0 && Number.isFinite(ref24h)) {
        return Number((((livePrice - ref24h) / ref24h) * 100).toFixed(2));
      }
    }
    return baseChangePct;
  })();

  const selectedTrade = useMemo(
    () =>
      selectedSignal && backtest
        ? backtest.trades.find((tr) => tr.signalId === selectedSignal.id) ?? null
        : null,
    [selectedSignal, backtest],
  );
  const selectedOutcome = useMemo(
    () =>
      selectedSignal && displaySnapshot
        ? resolveSignalOutcome(selectedSignal, displaySnapshot.candles, selectedTrade, currentSettings, slowLivePrice)
        : null,
    [selectedSignal, displaySnapshot, selectedTrade, currentSettings, slowLivePrice],
  );
  const selectedTradeClosed = Boolean(selectedOutcome?.isClosed);
  const selectedTradeStatus = selectedOutcome ? selectedOutcome.statusTag : '';
  const selectedTradeRLabel = selectedOutcome
    ? `${selectedOutcome.netR >= 0 ? '+' : ''}${selectedOutcome.netR.toFixed(1)}R`
    : '';

  // Latest active sniped trade captured into the bottom-right Trap Cage
  const cageCapturedSignal = useMemo<QuantSignal | null>(() => {
    if (freshSignals.length === 0) return null;
    return freshSignals.reduce(
      (best, cur) => (cur.time >= best.time ? cur : best),
      freshSignals[0],
    );
  }, [freshSignals]);

  const cageCapturedOutcome = useMemo(
    () =>
      cageCapturedSignal && displaySnapshot
        ? resolveSignalOutcome(
            cageCapturedSignal,
            displaySnapshot.candles,
            tradeBySignalId.get(cageCapturedSignal.id) ?? null,
            currentSettings,
            slowLivePrice,
          )
        : null,
    [cageCapturedSignal, displaySnapshot, tradeBySignalId, currentSettings, slowLivePrice],
  );

  const handleFocusCageSignal = useCallback(
    (sig: QuantSignal) => {
      setSelectedSignalId(sig.id);
      setFocusSignalTime(sig.time);
      setTab('terminal');
    },
    [],
  );

  const unifiedBrain = useMemo(
    () =>
      evaluateUnifiedBrain({
        symbol,
        snapshot: displaySnapshot,
        signal: selectedSignal,
        livePrice: slowLivePrice,
        settings: currentSettings,
        journal,
        radarItems,
        sessionRows: ifcaComparison?.sessionBreakdown,
        depth: slowDepth,
        tape: slowTape,
        backtestTrades,
      }),
    [
      symbol,
      displaySnapshot,
      selectedSignal,
      slowLivePrice,
      currentSettings,
      journal,
      radarItems,
      ifcaComparison,
      slowDepth,
      slowTape,
      backtestTrades,
    ],
  );

  const renderIntelligenceDesk = (isOverlayMode: boolean) => {
    if (!deskOpen) return null;
    return (
      <Suspense fallback={null}>
        <IntelligenceDesk
          open={deskOpen}
          onClose={() => setDeskOpen(false)}
          symbol={symbol}
          livePrice={livePrice}
          depth={depth}
          tape={tape}
          snapshot={displaySnapshot}
          backtest={backtest}
          signal={selectedSignal}
          onSelectSignal={handleSelectSignal}
          settings={currentSettings}
          onUpdateSettings={updateSettings}
          overlays={overlays}
          onToggleOverlay={toggleOverlay}
          onApplyOverlayPreset={applyOverlayPreset}
          onAutoFit={handleAutoFit}
          onJumpLatest={handleJumpLatest}
          onRefresh={handleRefresh}
          onToggleFullscreen={handleToggleFullscreen}
          loading={loading}
          activeTab={tab}
          onNavigateTab={handleNavigateTab}
          onSaveToJournal={handleSaveSignalToJournal}
          journal={journal}
          onUpdateJournal={(id, patch) => void handleJournalUpdate(id, patch)}
          onDeleteJournal={(id) => void handleJournalDelete(id)}
          autoSyncEnabled={autoJournalEnabled}
          onToggleAutoSync={() => setAutoJournalEnabled((v) => !v)}
          autoSyncBusy={autoSyncBusy}
          onToggleLang={handleToggleLang}
          engineMode={engineMode}
          onToggleEngineMode={handleToggleEngineMode}
          ifcaCounts={ifcaCounts}
          ifcaPersonalStats={ifcaPersonalStats}
          unifiedBrain={unifiedBrain}
          macro={macroIntel}
          connectionInfo={{
            wsConnected,
            primaryVenue,
            connectedVenues,
            lastTickAt,
            datasetSource: dataset?.source ?? null,
            basisCalibrated: Boolean(dataset?.basisCalibrated),
            isLive: Boolean(dataset?.isLive),
            isFallback: Boolean(dataset?.isFallback),
            candleCount: dataset?.candles.length ?? 0,
            brokerOffset,
            newsShieldEnabled,
            calendarAvailable,
            macro: macroIntel,
            dataQuality,
          }}
          trainingInfo={(() => {
            const span = formatTrainingSpan(dataset?.candles ?? []);
            const currentSummary = archiveSummaries.find((s) => s.interval === interval);
            return {
              interval,
              autoEnabled: autoDeepTrain,
              onToggleAuto: () => setAutoDeepTrain((v) => !v),
              status: deepTrainStatus,
              activeBars: dataset?.candles.length ?? 0,
              archivedBars: currentSummary?.barCount ?? dataset?.candles.length ?? 0,
              resolvedTrades: snapshot?.bayesianState.totalResolved ?? 0,
              priorWinRatePct: snapshot?.bayesianState.priorWinRate ?? 0,
              personalClosed: (ifcaPersonalStats?.wins ?? 0) + (ifcaPersonalStats?.scars ?? 0),
              spanStartDate: span.startDate,
              spanEndDate: span.endDate,
              spanDays: span.days,
              lastTrainedAt: deepLastTrainedAt ?? currentSummary?.updatedAt ?? null,
              batchProgress: deepBatchProgress,
              lastError: deepLastError,
              summaries: archiveSummaries,
              onTrainCurrent: () => void runDeepTrainForInterval(interval, true),
              onTrainAll: () => void handleTriggerDeepTrainAll(),
            };
          })()}
          autoBacktest={autoBacktest}
          isOverlayMode={isOverlayMode}
          requestedDeskTab={requestedDeskTab}
          t={t}
          lang={lang}
        />
      </Suspense>
    );
  };

  return (
    <div
      ref={shellRef}
      className={`flex flex-col bg-[var(--agq-bg)] text-[var(--agq-ink)] ${
        tab === 'terminal' ? 'h-dvh overflow-hidden' : 'min-h-dvh'
      }`}
    >
      {!(chartFullscreen && tab === 'terminal') && (
        <AppHeader
          tab={tab}
          onChangeTab={handleNavigateTab}
          symbol={symbol}
          interval={interval}
          onChangeInterval={handleChangeInterval}
          livePrice={livePrice}
          changePct={changePct}
          selectedSignal={selectedSignal}
          selectedOutcome={selectedOutcome}
          selectedTradeClosed={selectedTradeClosed}
          selectedTradeStatus={selectedTradeStatus}
          selectedTradeRLabel={selectedTradeRLabel}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onToggleFullscreen={handleToggleFullscreen}
          deskOpen={deskOpen}
          onToggleDesk={handleToggleDesk}
          onOpenDesk={handleOpenDesk}
          engineMode={engineMode}
          onToggleEngineMode={handleToggleEngineMode}
          ifcaCounts={ifcaCounts}
          soundAlerts={soundAlerts}
          onToggleSound={handleToggleSound}
          onToggleLang={handleToggleLang}
          onAutoFit={handleAutoFit}
          onJumpLatest={handleJumpLatest}
          onRefresh={handleRefresh}
          loading={loading}
          journalCount={journal.length}
          settings={currentSettings}
          onUpdateSettings={updateSettings}
          autoSyncEnabled={autoJournalEnabled}
          onToggleAutoSync={() => setAutoJournalEnabled((v) => !v)}
          t={t}
          lang={lang}
        />
      )}

      <main className={`flex flex-1 flex-col ${tab === 'terminal' ? 'min-h-0 overflow-hidden' : 'pb-[env(safe-area-inset-bottom)]'}`}>
        {tab === 'terminal' && (
          <div className="flex h-full min-h-0 flex-1 flex-col">
            {dataset?.warning && (
              <div className="shrink-0 border-b border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] px-4 py-1 text-[11px] text-[var(--agq-gold)]">
                {dataset.warning}
              </div>
            )}
            {newsShieldEnabled && newsLockout.isLocked && (
              <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)] px-4 py-1 text-[11px] font-semibold text-[var(--agq-bear)]">
                <span>{lang === 'ar' ? newsLockout.reasonAr : newsLockout.reasonEn}</span>
                <span className="font-mono text-[10px] opacity-85" dir="ltr">
                  {newsLockout.activeEvent?.currency} · HIGH
                </span>
              </div>
            )}
            {newsShieldEnabled &&
              !newsLockout.isLocked &&
              newsLockout.nextHighEvent &&
              newsLockout.minutesUntilNext !== null &&
              newsLockout.minutesUntilNext <= 60 && (
                <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] px-4 py-1 text-[11px] text-[var(--agq-gold)]">
                  <span>
                    {lang === 'ar'
                      ? `خبر عالي التأثير قادم: ${newsLockout.nextHighEvent.title} (بعد ${newsLockout.minutesUntilNext} د)`
                      : `Upcoming high-impact news: ${newsLockout.nextHighEvent.title} (in ${newsLockout.minutesUntilNext}m)`}
                  </span>
                  <span className="font-mono text-[10px] opacity-85" dir="ltr">
                    {newsLockout.nextHighEvent.currency} · HIGH
                  </span>
                </div>
              )}
            {errorMsg && (
              <div className="shrink-0 border-b border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)] px-4 py-1.5 text-xs text-[var(--agq-bear)]">
                {errorMsg}
              </div>
            )}

            <div className="relative flex min-h-0 flex-1 w-full flex-col lg:flex-row">
              <div className="relative flex-1 min-h-0 w-full flex flex-col">
                <div className="relative flex-1 min-h-0 w-full">
                  {loading && !dataset ? (
                    <div className="flex h-full items-center justify-center text-xs text-[var(--agq-muted)]">
                      {t.loadingMarket}
                    </div>
                  ) : (
                    <ErrorBoundary fallbackTitle={lang === 'ar' ? 'تعذّر عرض الشارت' : 'Chart rendering error'}>
                      <TradingChart
                        snapshot={chartDisplaySnapshot}
                        liveTick={calibratedLiveTick}
                        subscribeLiveTick={subscribeCalibratedLiveTick}
                        selectedSignal={selectedSignal}
                        trades={backtestTrades}
                        isExplicitSelection={selectedSignalId !== null}
                        onSelectSignal={handleSelectSignal}
                        onOpenDesk={handleOpenDesk}
                        overlays={overlays}
                        lang={lang}
                        theme={theme}
                        focusSignalTime={focusSignalTime}
                        autoFitKey={autoFitKey}
                        jumpLatestKey={jumpLatestKey}
                        riskUsd={currentSettings.accountBalance * (currentSettings.riskPerTradePct / 100)}
                        settings={currentSettings}
                        livePrice={slowLivePrice}
                        isLiveFeed={Boolean(dataset?.isLive)}
                        engineMode={engineMode}
                        onToggleEngineMode={handleToggleEngineMode}
                        ifcaCounts={ifcaCounts}
                        onToggleOverlay={toggleOverlay}
                        onToggleLang={handleToggleLang}
                        onToggleTheme={handleToggleTheme}
                        dataQuality={dataQuality}
                        marketPath={marketPath}
                      />
                    </ErrorBoundary>
                  )}
                  {chartFullscreen && (
                    <button
                      type="button"
                      onClick={handleToggleFullscreen}
                      aria-label={lang === 'ar' ? 'إنهاء ملء الشاشة' : 'Exit Fullscreen'}
                      title={lang === 'ar' ? 'إنهاء ملء الشاشة' : 'Exit Fullscreen'}
                      className="absolute top-2 right-20 z-30 flex h-8 items-center gap-1 rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-card)]/90 px-2.5 text-[11px] font-bold text-[var(--agq-ink)] shadow-sm backdrop-blur-sm hover:border-[var(--agq-gold)] cursor-pointer"
                    >
                      <Minimize2 className="h-3.5 w-3.5 text-[var(--agq-gold)]" />
                      <span className="hidden sm:inline">{lang === 'ar' ? 'تصغير' : 'Exit'}</span>
                    </button>
                  )}

                  {/* Circular Rotating Intelligence Radar HUD + Floating Trade Message Box (active symbol & timeframe only) */}
                  <ChartRadarOverlay
                    activeSymbol={symbol}
                    activeInterval={interval}
                    opportunities={activeTimeframeRadarItems}
                    sniper={activeTimeframeSniper}
                    sniperEnabled={overlays.sniper}
                    onToggleSniper={handleToggleSniper}
                    onFocusSniper={handleFocusSniper}
                    scanning={loading || radarScanning}
                    soundEnabled={soundAlerts}
                    onToggleSound={handleToggleSound}
                    onScan={handleRadarScanAll}
                    onOpenChart={handleOpenFromRadar}
                    t={t}
                    lang={lang}
                  />

                  {/* Bottom-Right Future Traps & Sniped Trade Cage HUD opposite the Radar */}
                  <TrapCageOverlay
                    activeSymbol={symbol}
                    activeInterval={interval}
                    futureTraps={chartDisplaySnapshot?.futureTraps ?? null}
                    sniper={activeTimeframeSniper}
                    capturedSignal={cageCapturedSignal}
                    capturedOutcome={cageCapturedOutcome}
                    livePrice={slowLivePrice}
                    lang={lang}
                    onFocusSignal={handleFocusCageSignal}
                    onFocusSniper={handleFocusSniper}
                    onOpenDesk={handleOpenDesk}
                  />
                </div>
              </div>

              {renderIntelligenceDesk(false)}
            </div>
          </div>
        )}

        {tab === 'journal' && (
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center py-24 text-xs text-[var(--agq-muted)]">
                {t.loadingMarket}
              </div>
            }
          >
            <JournalView
              entries={journal}
              onAdd={(entry) => void handleJournalAdd(entry)}
              onUpdate={(id, patch) => void handleJournalUpdate(id, patch)}
              onDelete={(id) => void handleJournalDelete(id)}
              onImport={(imported) => void handleJournalImport(imported)}
              cloudUser={user ? { displayName: user.displayName ?? user.email ?? 'Trader', email: user.email, emailVerified: user.emailVerified } : null}
              authBusy={authBusy}
              cloudActive={isCloudJournalActive}
              cloudLoading={cloudLoading}
              syncError={journalSyncError ?? authError}
              localDraftCount={localDraftCount}
              migratingLocal={migratingLocal}
              onSignIn={() => void signInWithGoogle()}
              onSignOut={() => void signOutUser()}
              onMigrateLocal={() => void handleMigrateLocalToCloud()}
              autoSyncEnabled={autoJournalEnabled}
              autoSyncBusy={autoSyncBusy}
              onToggleAutoSync={() => setAutoJournalEnabled((v) => !v)}
              onBackToTerminal={() => setTab('terminal')}
              adaptiveNote={lang === 'ar' ? unifiedBrain.strategyAdaptNoteAr : unifiedBrain.strategyAdaptNoteEn}
              vaultStats={ifcaPersonalStats}
              defaultEntryPrice={livePrice ?? undefined}
              t={t}
              lang={lang}
            />
          </Suspense>
        )}
      </main>

      {tab !== 'terminal' && renderIntelligenceDesk(true)}
      <OfflineIndicator lang={lang} />
    </div>
  );
}
