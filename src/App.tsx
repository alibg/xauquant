import { Minimize2 } from 'lucide-react';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppHeader } from './components/AppHeader';
import { ChartRadarOverlay } from './components/ChartRadarOverlay';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/OfflineIndicator';
import { TradingChart, type ChartOverlays } from './components/TradingChart';
import { TrapCageOverlay } from './components/TrapCageOverlay';
import { useFirebaseAuth } from './contexts/FirebaseContext';
import { useEconomicCalendar } from './hooks/useEconomicCalendar';
import { useLiveMarketFeed } from './hooks/useLiveMarketFeed';
import { useAutoTickBacktest } from './hooks/useAutoTickBacktest';
import { useMacroIntel } from './hooks/useMacroIntel';
import { useThrottledValue } from './hooks/useThrottledValue';
import { TRANSLATIONS } from './i18n/translations';
import { hydrateSettingsMap, readJsonStorage, STORAGE_KEYS, writeJsonStorage } from './lib/storage';
import { recordNonFatal } from './lib/safeError';
import {
  createCloudJournalEntry,
  deleteCloudJournalEntry,
  importCloudJournalEntries,
  subscribeJournalEntries,
  updateCloudJournalEntry,
} from './services/journalStore';
import { runAnalysisAndBacktest } from './quant/engine';
import { applyBrokerPriceOffset, roundPrice } from './quant/engineMetrics';
import { evaluateDataQuality, type DataQualityReport } from './quant/dataQuality';
import {
  buildAutoJournalCandidates,
  isAutoJournalId,
  planAutoJournalSync,
} from './quant/autoJournal';
import { playSniperTone } from './quant/format';
import { annotateSnapshotWithIfca, evaluateIfcaBundle } from './quant/ifcaEngine';
import { buildMarketPathProjection } from './quant/marketPath';
import { computeQuantitativeScore } from './quant/scoringEngine';
import { appendAuditEvents, loadAuditLog, saveAuditLog, type ImmutableSignalLogEntry } from './quant/signalAudit';
import { getSniperWindowBars } from './quant/sniper';
import {
  buildMTFContext,
  getCrossScaleFetchTimeframes,
  getHigherTimeframes,
  summarizeHigherTimeframe,
} from './quant/mtf';
import { resolveSignalOutcome } from './quant/tradeMap';
import { evaluateUnifiedBrain } from './quant/unifiedBrain';
import {
  CORE_TRAINING_TIMEFRAMES,
  DEEP_LOOKBACK_BARS,
  DEEP_READY_THRESHOLD,
  FAST_LOOKBACK_BARS,
  formatTrainingSpan,
  type ArchivedTimeframeSummary,
} from './quant/trainingStatus';
import {
  getFeedFamily,
  listArchivedSeriesSummary,
  readArchivedSeries,
  upsertArchivedSeries,
} from './services/historicalArchive';
import type {
  ActiveTab,
  BacktestTrade,
  Candle,
  EngineMode,
  EngineSettings,
  JournalEntry,
  Language,
  MarketDataset,
  MarketSymbol,
  MTFContext,
  QuantSignal,
  RadarOpportunity,
  Timeframe,
} from './quant/types';
import { fetchBrowserLiveDataset, isPriceCompatible, RADAR_PAIRS, TIMEFRAMES } from './services/marketClient';
import { IntelligenceDesk, type DeskTab } from './components/IntelligenceDesk';
import { lazyWithRetry } from './lib/lazyRetry';

const JournalView = lazyWithRetry(() =>
  import('./components/JournalView').then((m) => ({ default: m.JournalView })),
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
  const [autoDeepTrain, setAutoDeepTrain] = useState<boolean>(() =>
    readJsonStorage<boolean>(STORAGE_KEYS.autoDeepTrain, true) !== false,
  );
  const [deepTrainStatus, setDeepTrainStatus] = useState<'idle' | 'training' | 'batch' | 'ready' | 'partial' | 'error'>('idle');
  const [deepLastTrainedAt, setDeepLastTrainedAt] = useState<string | null>(null);
  const [deepBatchProgress, setDeepBatchProgress] = useState<{
    done: number;
    total: number;
    currentTf: Timeframe | null;
  } | null>(null);
  const [deepLastError, setDeepLastError] = useState<string | null>(null);
  const [archiveSummaries, setArchiveSummaries] = useState<ArchivedTimeframeSummary[]>([]);

  const [mtfContext, setMtfContext] = useState<MTFContext | null>(null);
  const [htfCandles, setHtfCandles] = useState<Partial<Record<Timeframe, Candle[]>>>({});

  const [dataset, setDataset] = useState<MarketDataset | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedSignalId, setSelectedSignalId] = useState<string | null>(null);
  const [focusSignalTime, setFocusSignalTime] = useState<number | null>(null);

  const [radarItems, setRadarItems] = useState<RadarOpportunity[]>([]);
  const [radarScanning, setRadarScanning] = useState<boolean>(false);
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
  const isCloudJournalActive = Boolean(authReady && user && user.emailVerified && profileReady);
  const cloudUid = isCloudJournalActive && user ? user.uid : null;

  const [localJournal, setLocalJournal] = useState<JournalEntry[]>(() =>
    readJsonStorage<JournalEntry[]>(STORAGE_KEYS.journal, []),
  );
  const [cloudJournal, setCloudJournal] = useState<JournalEntry[]>([]);
  const [cloudLoading, setCloudLoading] = useState<boolean>(false);
  const [cloudSyncedUid, setCloudSyncedUid] = useState<string | null>(null);
  const [journalSyncError, setJournalSyncError] = useState<string | null>(null);
  const [migratingLocal, setMigratingLocal] = useState<boolean>(false);
  const [autoJournalEnabled, setAutoJournalEnabled] = useState<boolean>(
    () => readJsonStorage<boolean>(STORAGE_KEYS.autoJournal, true) !== false,
  );
  const [autoSyncBusy, setAutoSyncBusy] = useState<boolean>(false);
  const [dismissedAutoIds, setDismissedAutoIds] = useState<string[]>(() =>
    readJsonStorage<string[]>(STORAGE_KEYS.dismissedAutoIds, []),
  );

  const journal = cloudUid ? cloudJournal : localJournal;
  const journalRef = useRef<JournalEntry[]>(journal);
  journalRef.current = journal;

  const fetchSeqRef = useRef<number>(0);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const clientMarketCacheRef = useRef<Map<string, { dataset: MarketDataset; cachedAt: number }>>(new Map());
  const clientHtfCacheRef = useRef<Map<string, { candles: Candle[]; cachedAt: number }>>(new Map());
  const knownLocksRef = useRef<Set<string>>(new Set());
  const attemptedAutoIdsRef = useRef<Set<string>>(new Set());
  const autoSyncInFlightRef = useRef<boolean>(false);
  const deepAttemptedAtRef = useRef<Map<string, number>>(new Map());
  const deepAbortRef = useRef<AbortController | null>(null);
  const deepBusyRef = useRef<boolean>(false);
  const activeIntervalRef = useRef<Timeframe>(interval);
  activeIntervalRef.current = interval;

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
    writeJsonStorage(STORAGE_KEYS.journal, localJournal);
  }, [localJournal]);

  useEffect(() => {
    writeJsonStorage(STORAGE_KEYS.autoJournal, autoJournalEnabled);
  }, [autoJournalEnabled]);

  useEffect(() => {
    writeJsonStorage(STORAGE_KEYS.dismissedAutoIds, dismissedAutoIds.slice(-300));
  }, [dismissedAutoIds]);

  useEffect(() => {
    attemptedAutoIdsRef.current.clear();
    if (!cloudUid) {
      setCloudJournal([]);
      setCloudLoading(false);
      setCloudSyncedUid(null);
      setJournalSyncError(null);
      return;
    }
    setCloudLoading(true);
    setCloudSyncedUid(null);
    setJournalSyncError(null);
    const unsubscribe = subscribeJournalEntries(
      cloudUid,
      (items) => {
        setCloudJournal(items);
        setCloudLoading(false);
        setCloudSyncedUid(cloudUid);
      },
      (err) => {
        setCloudLoading(false);
        setJournalSyncError(err.message);
      },
    );
    return unsubscribe;
  }, [cloudUid]);

  useEffect(() => {
    writeJsonStorage(STORAGE_KEYS.settings, settingsBySymbol);
  }, [settingsBySymbol]);

  useEffect(() => {
    writeJsonStorage(STORAGE_KEYS.autoDeepTrain, autoDeepTrain);
  }, [autoDeepTrain]);

  const refreshArchiveSummaries = useCallback(async () => {
    try {
      const rows = await listArchivedSeriesSummary(symbol, CORE_TRAINING_TIMEFRAMES, DEEP_READY_THRESHOLD);
      setArchiveSummaries(rows);
    } catch (err) {
      recordNonFatal('app:archiveSummary', err);
    }
  }, [symbol]);

  useEffect(() => {
    void refreshArchiveSummaries();
    return () => {
      deepAbortRef.current?.abort();
    };
  }, [refreshArchiveSummaries]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!e.newValue) return;
      try {
        if (e.key === STORAGE_KEYS.journal) {
          setLocalJournal(JSON.parse(e.newValue) as JournalEntry[]);
        } else if (e.key === STORAGE_KEYS.settings) {
          setSettingsBySymbol(
            hydrateSettingsMap(
              JSON.parse(e.newValue) as Partial<Record<MarketSymbol, Partial<EngineSettings>>>,
            ),
          );
        }
      } catch (err) {
        recordNonFatal('app:crossTabStorageSync', err);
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

  const fetchMarketData = useCallback(
    async (sym: MarketSymbol, iv: Timeframe, limit: number, showSpinner = true) => {
      const seq = ++fetchSeqRef.current;
      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      const primaryKey = `${sym}:${iv}:${limit}`;
      const htfList = getHigherTimeframes(iv);
      const crossList = getCrossScaleFetchTimeframes(iv);
      const htfLimit = Math.min(480, Math.max(320, Math.ceil(limit * 0.6)));
      const freshPrimaryMs = iv === '1m' ? 20_000 : iv === '5m' ? 30_000 : 60_000;
      const freshHtfMs = 180_000;
      const now = Date.now();

      const applyHtfFromCacheOrFetch = (
        primaryData: MarketDataset,
        htfFetched: Array<{ htf: Timeframe; data: MarketDataset | null }>,
      ) => {
        const htfMap: Partial<Record<Timeframe, Candle[]>> = {};
        for (const tf of crossList) {
          const fetchedItem = htfFetched.find((x) => x.htf === tf)?.data ?? null;
          if (fetchedItem?.candles?.length && !fetchedItem.isFallback) {
            clientHtfCacheRef.current.set(`${sym}:${tf}`, {
              candles: fetchedItem.candles,
              cachedAt: Date.now(),
            });
          }
          const cachedTf = clientHtfCacheRef.current.get(`${sym}:${tf}`)?.candles;
          const useFetched =
            Boolean(fetchedItem?.candles?.length) && (primaryData.isFallback || !fetchedItem?.isFallback);
          const tfBars = useFetched && fetchedItem ? fetchedItem.candles : (cachedTf ?? []);
          if (tfBars.length > 0) htfMap[tf] = tfBars;
        }
        const summaries = htfList.map((htf) => summarizeHigherTimeframe(htf, htfMap[htf] ?? []));
        setHtfCandles(htfMap);
        setMtfContext(buildMTFContext(summaries));
      };

      // Zero-wait SWR instant paint when switching back to any previously loaded symbol/timeframe
      const cachedPrimary = clientMarketCacheRef.current.get(primaryKey);
      const hasInstantCache = Boolean(cachedPrimary && !cachedPrimary.dataset.isFallback);
      if (cachedPrimary && hasInstantCache) {
        setDatasetIsFallback(Boolean(cachedPrimary.dataset.isFallback));
        setDataset(cachedPrimary.dataset);
        applyHtfFromCacheOrFetch(cachedPrimary.dataset, []);
        setErrorMsg(null);
        resetLiveTick();
        if (now - cachedPrimary.cachedAt < freshPrimaryMs) {
          setLoading(false);
          return;
        }
        showSpinner = false;
      }

      if (showSpinner) setLoading(true);
      setErrorMsg(null);
      if (!hasInstantCache) {
        resetLiveTick();
      }

      try {
        const htfNeedFetch = crossList.filter((htf) => {
          const hit = clientHtfCacheRef.current.get(`${sym}:${htf}`);
          return !hit || now - hit.cachedAt > freshHtfMs;
        });

        let livePrimaryArrived = false;
        // Stage 1: Sub-10ms local SWR paint from IndexedDB while network fetches
        if (!hasInstantCache) {
          void readArchivedSeries(sym, iv).then((archived) => {
            if (livePrimaryArrived || seq !== fetchSeqRef.current || controller.signal.aborted) return;
            if (archived && archived.candles.length >= 20) {
              setDatasetIsFallback(true);
              setDataset({
                symbol: sym,
                interval: iv,
                candles: archived.candles,
                source: `Archive (${archived.source})`,
                spotPrice: archived.candles[archived.candles.length - 1].close,
                basisCalibrated: false,
                isLive: false,
                isFallback: true,
                change24hPct: 0,
                fetchedAt: archived.updatedAt,
                connectionStatus: 'HISTORICAL_ONLY',
              });
              applyHtfFromCacheOrFetch(
                {
                  symbol: sym,
                  interval: iv,
                  candles: archived.candles,
                  source: archived.source,
                  spotPrice: archived.candles[archived.candles.length - 1].close,
                  basisCalibrated: false,
                  isLive: false,
                  isFallback: true,
                  change24hPct: 0,
                  fetchedAt: archived.updatedAt,
                },
                [],
              );
              setLoading(false);
            }
          });
        }

        // Stage 2: Await primary candles ONLY and paint chart immediately (no HTF burst on boot)
        const primaryRes = await fetch(
          `/api/market/candles?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(iv)}&limit=${limit}`,
          { signal: controller.signal },
        );

        const proxyRateLimited =
          primaryRes.status === 429 ||
          (primaryRes.ok && !(primaryRes.headers.get('content-type') ?? '').includes('application/json'));

        let data: MarketDataset;
        if (!primaryRes.ok) {
          let fallbackJson: MarketDataset | null = null;
          try {
            fallbackJson = (await primaryRes.json()) as MarketDataset;
          } catch (err) {
            recordNonFatal('app:primaryErrorJsonParse', err);
            fallbackJson = null;
          }
          data = fallbackJson ?? {
            symbol: sym,
            interval: iv,
            candles: [],
            source: 'DATA UNAVAILABLE',
            spotPrice: null,
            basisCalibrated: false,
            isLive: false,
            isFallback: true,
            change24hPct: 0,
            fetchedAt: new Date().toISOString(),
            connectionStatus: 'LIVE_UNAVAILABLE',
            warning: `DATA UNAVAILABLE (HTTP ${primaryRes.status})`,
          };
        } else if (proxyRateLimited) {
          data = {
            symbol: sym,
            interval: iv,
            candles: [],
            source: 'DATA UNAVAILABLE',
            spotPrice: null,
            basisCalibrated: false,
            isLive: false,
            isFallback: true,
            change24hPct: 0,
            fetchedAt: new Date().toISOString(),
            connectionStatus: 'LIVE_UNAVAILABLE',
            warning: 'Proxy rate limit reached — switching to direct live feed',
          };
        } else {
          data = (await primaryRes.json()) as MarketDataset;
        }
        if (seq !== fetchSeqRef.current || controller.signal.aborted) return;

        if (data.isFallback || data.candles.length === 0) {
          const directLive = await fetchBrowserLiveDataset(sym, iv, limit, controller.signal);
          if (seq !== fetchSeqRef.current || controller.signal.aborted) return;
          if (directLive) {
            data = directLive;
          } else {
            const archived = await readArchivedSeries(sym, iv);
            if (seq !== fetchSeqRef.current || controller.signal.aborted) return;
            if (archived && archived.candles.length >= 20) {
              data = {
                symbol: sym,
                interval: iv,
                candles: archived.candles,
                source: `Archive (${archived.source})`,
                spotPrice: archived.candles[archived.candles.length - 1].close,
                basisCalibrated: false,
                isLive: false,
                isFallback: true,
                change24hPct: 0,
                fetchedAt: archived.updatedAt,
                connectionStatus: 'HISTORICAL_ONLY',
                warning: `HISTORICAL ONLY — Live feed unreachable. Showing archived candles last updated ${archived.updatedAt.slice(0, 16).replace('T', ' ')}Z.`,
              };
            }
          }
        }

        livePrimaryArrived = true;
        if (!data.isFallback && data.candles.length >= 20) {
          // Merge with IndexedDB archive so periodic 800-bar refreshes never shrink a deep 4000-bar training series
          const mergedRec = await upsertArchivedSeries({
            symbol: sym,
            interval: iv,
            incoming: data.candles,
            source: data.source,
            fetchedAt: data.fetchedAt,
          });
          if (seq !== fetchSeqRef.current || controller.signal.aborted) return;
          if (
            mergedRec &&
            getFeedFamily(mergedRec.source) === getFeedFamily(data.source) &&
            mergedRec.candles.length > data.candles.length
          ) {
            data = {
              ...data,
              candles: mergedRec.candles,
            };
          }
          clientMarketCacheRef.current.set(primaryKey, { dataset: data, cachedAt: Date.now() });
          if (clientMarketCacheRef.current.size > 24) {
            const oldest = clientMarketCacheRef.current.keys().next().value;
            if (oldest) clientMarketCacheRef.current.delete(oldest);
          }
          if (data.candles.length >= 120) {
            clientHtfCacheRef.current.set(`${sym}:${iv}`, { candles: data.candles, cachedAt: Date.now() });
          }
          void refreshArchiveSummaries();
        }

        setDatasetIsFallback(Boolean(data.isFallback));
        setDataset(data);
        applyHtfFromCacheOrFetch(data, []);
        if (seq === fetchSeqRef.current) setLoading(false);

        // Stage 3: Hydrate HTF frames asynchronously without bursting or delaying primary chart render
        if (htfNeedFetch.length > 0 && !controller.signal.aborted && seq === fetchSeqRef.current) {
          let skipProxyHtf = proxyRateLimited;
          const htfResponses: Array<{ htf: Timeframe; data: MarketDataset | null }> = [];
          for (let htfIdx = 0; htfIdx < htfNeedFetch.length; htfIdx++) {
            const htf = htfNeedFetch[htfIdx];
            if (controller.signal.aborted || seq !== fetchSeqRef.current) break;
            if (htfIdx > 0) {
              await new Promise((r) => window.setTimeout(r, 280));
              if (controller.signal.aborted || seq !== fetchSeqRef.current) break;
            }
            try {
              if (!skipProxyHtf) {
                const r = await fetch(
                  `/api/market/candles?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(htf)}&limit=${htfLimit}`,
                  { signal: controller.signal },
                );
                if (r.status === 429) {
                  skipProxyHtf = true;
                } else {
                  const ct = r.headers.get('content-type') ?? '';
                  if (r.ok && ct.includes('application/json')) {
                    const payload = (await r.json()) as MarketDataset;
                    if (!payload.isFallback && payload.candles?.length) {
                      htfResponses.push({ htf, data: payload });
                      continue;
                    }
                  } else if (r.ok) {
                    skipProxyHtf = true;
                  }
                }
              }
              const directHtf = await fetchBrowserLiveDataset(sym, htf, htfLimit, controller.signal);
              htfResponses.push({ htf, data: directHtf });
            } catch (err) {
              if (!controller.signal.aborted) {
                recordNonFatal(`app:htfFetch:${htf}`, err);
              }
              htfResponses.push({ htf, data: null });
            }
          }
          if (seq === fetchSeqRef.current && !controller.signal.aborted) {
            applyHtfFromCacheOrFetch(data, htfResponses);
          }
        }
      } catch (err) {
        if (controller.signal.aborted || seq !== fetchSeqRef.current) return;
        const archived = await readArchivedSeries(sym, iv);
        if (controller.signal.aborted || seq !== fetchSeqRef.current) return;
        if (archived && archived.candles.length >= 20) {
          setDatasetIsFallback(true);
          setDataset({
            symbol: sym,
            interval: iv,
            candles: archived.candles,
            source: `Archive (${archived.source})`,
            spotPrice: archived.candles[archived.candles.length - 1].close,
            basisCalibrated: false,
            isLive: false,
            isFallback: true,
            change24hPct: 0,
            fetchedAt: archived.updatedAt,
            connectionStatus: 'HISTORICAL_ONLY',
            warning: `HISTORICAL ONLY — Network unavailable. Showing archived candles from ${archived.updatedAt.slice(0, 16).replace('T', ' ')}Z.`,
          });
        } else if (!hasInstantCache) {
          setErrorMsg(err instanceof Error ? err.message : 'DATA UNAVAILABLE');
        }
      } finally {
        if (showSpinner && seq === fetchSeqRef.current) setLoading(false);
      }
    },
    [resetLiveTick, setDatasetIsFallback],
  );

  useEffect(() => {
    void fetchMarketData(symbol, interval, lookbackBars, true);
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [symbol, interval, lookbackBars, fetchMarketData]);

  const fetchAndArchiveDeepSeries = useCallback(
    async (sym: MarketSymbol, iv: Timeframe, signal: AbortSignal) => {
      let deepData: MarketDataset | null = null;
      try {
        const res = await fetch(
          `/api/market/candles?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(iv)}&limit=${DEEP_LOOKBACK_BARS}`,
          { signal },
        );
        const ct = res.headers.get('content-type') ?? '';
        if (res.ok && ct.includes('application/json')) {
          const json = (await res.json()) as MarketDataset;
          if (!json.isFallback && json.candles?.length >= 20) {
            deepData = json;
          }
        }
      } catch (err) {
        if (signal.aborted) return null;
        recordNonFatal(`app:deepTrainProxy:${iv}`, err);
      }

      if (!deepData && !signal.aborted) {
        deepData = await fetchBrowserLiveDataset(sym, iv, DEEP_LOOKBACK_BARS, signal);
      }
      if (!deepData || signal.aborted || deepData.candles.length < 20) return null;

      const mergedRec = await upsertArchivedSeries({
        symbol: sym,
        interval: iv,
        incoming: deepData.candles,
        source: deepData.source,
        fetchedAt: deepData.fetchedAt,
      });
      if (!mergedRec || signal.aborted) return null;
      const sameFamily = getFeedFamily(mergedRec.source) === getFeedFamily(deepData.source);
      const enriched: MarketDataset = {
        ...deepData,
        candles: sameFamily ? mergedRec.candles : deepData.candles,
      };
      clientMarketCacheRef.current.set(`${sym}:${iv}:${FAST_LOOKBACK_BARS}`, {
        dataset: enriched,
        cachedAt: Date.now(),
      });
      if (enriched.candles.length >= 120) {
        clientHtfCacheRef.current.set(`${sym}:${iv}`, { candles: enriched.candles, cachedAt: Date.now() });
      }
      return {
        enriched,
        barCount: sameFamily ? mergedRec.candles.length : deepData.candles.length,
        fetchedAt: sameFamily ? mergedRec.updatedAt : deepData.fetchedAt,
      };
    },
    [],
  );

  const runDeepTrainForInterval = useCallback(
    async (iv: Timeframe, force = false) => {
      if (deepBusyRef.current) return;
      const attemptKey = `${symbol}:${iv}`;
      const lastAttempt = deepAttemptedAtRef.current.get(attemptKey) ?? 0;
      if (!force && Date.now() - lastAttempt < 10 * 60_000) return;

      deepAttemptedAtRef.current.set(attemptKey, Date.now());
      deepBusyRef.current = true;
      deepAbortRef.current?.abort();
      const controller = new AbortController();
      deepAbortRef.current = controller;

      setDeepTrainStatus('training');
      setDeepLastError(null);
      try {
        const result = await fetchAndArchiveDeepSeries(symbol, iv, controller.signal);
        if (controller.signal.aborted) return;
        if (!result) {
          setDeepTrainStatus('error');
          setDeepLastError(
            lang === 'ar'
              ? 'تعذّر جلب تاريخ أعمق الآن — سيُحافَظ على الأرشيف الحالي ويعاد المحاولة لاحقاً.'
              : 'Could not fetch deeper history right now — existing archive preserved.',
          );
          return;
        }
        if (activeIntervalRef.current === iv) {
          setDataset((prev) => {
            if (!prev || prev.symbol !== symbol || prev.interval !== iv) return prev;
            if (result.enriched.candles.length < prev.candles.length && !prev.isFallback) return prev;
            return {
              ...prev,
              ...result.enriched,
              isFallback: false,
            };
          });
          setDatasetIsFallback(false);
        }
        setDeepLastTrainedAt(result.fetchedAt);
        setDeepTrainStatus(result.barCount >= DEEP_READY_THRESHOLD ? 'ready' : 'partial');
        await refreshArchiveSummaries();
      } catch (err) {
        if (!controller.signal.aborted) {
          recordNonFatal(`app:deepTrain:${iv}`, err);
          setDeepTrainStatus('error');
        }
      } finally {
        deepBusyRef.current = false;
      }
    },
    [symbol, lang, fetchAndArchiveDeepSeries, refreshArchiveSummaries, setDatasetIsFallback],
  );

  const handleTriggerDeepTrainAll = useCallback(async () => {
    if (deepBusyRef.current) return;
    deepBusyRef.current = true;
    deepAbortRef.current?.abort();
    const controller = new AbortController();
    deepAbortRef.current = controller;

    setDeepLastError(null);
    setDeepTrainStatus('batch');
    const total = CORE_TRAINING_TIMEFRAMES.length;
    let succeeded = 0;
    try {
      for (let i = 0; i < total; i += 1) {
        if (controller.signal.aborted) break;
        const tf = CORE_TRAINING_TIMEFRAMES[i];
        setDeepBatchProgress({ done: i, total, currentTf: tf });
        deepAttemptedAtRef.current.set(`${symbol}:${tf}`, Date.now());
        if (i > 0) {
          await new Promise((r) => window.setTimeout(r, 450));
          if (controller.signal.aborted) break;
        }
        const result = await fetchAndArchiveDeepSeries(symbol, tf, controller.signal);
        if (result && !controller.signal.aborted) {
          succeeded += 1;
          setDeepLastTrainedAt(result.fetchedAt);
          if (activeIntervalRef.current === tf) {
            setDataset((prev) => {
              if (!prev || prev.symbol !== symbol || prev.interval !== tf) return prev;
              if (result.enriched.candles.length < prev.candles.length && !prev.isFallback) return prev;
              return { ...prev, ...result.enriched, isFallback: false };
            });
            setDatasetIsFallback(false);
          }
          await refreshArchiveSummaries();
        }
        setDeepBatchProgress({ done: i + 1, total, currentTf: tf });
      }
      if (!controller.signal.aborted) {
        if (succeeded === 0) {
          setDeepTrainStatus('error');
          setDeepLastError(
            lang === 'ar'
              ? 'تعذّر مزامنة الأرشيف الآن — تحقّق من الاتصال وأعد المحاولة.'
              : 'Archive sync failed — check connectivity and retry.',
          );
        } else {
          setDeepTrainStatus(succeeded === total ? 'ready' : 'partial');
        }
      }
    } finally {
      setDeepBatchProgress(null);
      deepBusyRef.current = false;
    }
  }, [symbol, lang, fetchAndArchiveDeepSeries, refreshArchiveSummaries, setDatasetIsFallback]);

  useEffect(() => {
    setDeepLastError(null);
    setDeepTrainStatus((prev) => (prev === 'batch' || prev === 'training' ? prev : 'idle'));
  }, [interval]);

  // Automatic silent deep training after fast 800-bar initial paint
  useEffect(() => {
    if (!autoDeepTrain || !dataset || dataset.isFallback) return;
    if (dataset.symbol !== symbol || dataset.interval !== interval) return;
    if (dataset.candles.length >= DEEP_READY_THRESHOLD) {
      if (deepTrainStatus === 'idle') setDeepTrainStatus('ready');
      return;
    }
    const timer = window.setTimeout(() => {
      void runDeepTrainForInterval(interval, false);
    }, 1_400);
    return () => window.clearTimeout(timer);
  }, [autoDeepTrain, dataset, symbol, interval, deepTrainStatus, runDeepTrainForInterval]);

  // Only closed WIN/LOSS/realizedR entries affect Bayesian/IFCA learning seeds; ignore PLANNED/OPEN mutations
  const closedJournalSigRef = useRef<string>('');
  const closedJournalSeedsRef = useRef<JournalEntry[]>([]);
  const seedJournalEntries = useMemo(() => {
    const filtered = journal.filter(
      (j) => j.status === 'WIN' || j.status === 'LOSS' || typeof j.realizedR === 'number',
    );
    const sig = filtered.map((j) => `${j.id}:${j.status}:${j.realizedR ?? ''}:${j.createdAt}`).join('|');
    if (sig !== closedJournalSigRef.current) {
      closedJournalSigRef.current = sig;
      closedJournalSeedsRef.current = filtered;
    }
    return closedJournalSeedsRef.current;
  }, [journal]);

  const computed = useMemo(() => {
    if (!calibratedDataset || calibratedDataset.symbol !== symbol || calibratedDataset.interval !== interval || calibratedDataset.candles.length < 30) {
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

  const auditLogRef = useRef<ImmutableSignalLogEntry[] | null>(null);

  // Scope the floating radar HUD strictly to freshly discovered active signals on the current symbol & timeframe
  const activeTimeframeRadarItems = useMemo<RadarOpportunity[]>(() => {
    if (!chartDisplaySnapshot || freshSignals.length === 0) return [];
    const candles = chartDisplaySnapshot.candles;
    const lastBar = candles[candles.length - 1];
    if (!lastBar) return [];
    const lastAtr =
      chartDisplaySnapshot.atr[chartDisplaySnapshot.atr.length - 1] ?? Math.max(0.01, lastBar.high - lastBar.low);
    const liveSpot =
      calibratedSlowLiveOverride !== null &&
      !calibratedDataset?.isFallback &&
      isPriceCompatible(calibratedSlowLiveOverride, lastBar.close)
        ? calibratedSlowLiveOverride
        : calibratedDataset?.spotPrice ?? lastBar.close;

    const latestFresh = [...freshSignals].sort((a, b) => b.time - a.time);

    return latestFresh.map((sig) => {
      const barsAgo = Math.max(0, candles.length - 1 - sig.barIndex);
      const distanceAtr = lastAtr > 0 ? Math.abs(lastBar.close - sig.entry) / lastAtr : 0;
      const status: RadarOpportunity['status'] =
        barsAgo <= 4
          ? 'ACTIVE_LOCK'
          : distanceAtr <= 1.25
            ? 'APPROACHING_ZONE'
            : 'WATCH';
      const scored = computeQuantitativeScore(sig, {
        volumeAvailable: dataQuality?.volumeAvailable,
        isInvalidated: false,
      });
      const radarStatus: RadarOpportunity['radarStatus'] =
        status === 'ACTIVE_LOCK'
          ? 'ACTIVE'
          : scored.reversalStage === 'CONFIRMED'
            ? 'CONFIRMED'
            : scored.reversalStage === 'DEVELOPING'
              ? 'DEVELOPING'
              : 'WATCHING';
      const activeEvidence = sig.factors.filter((f) => f.active);

      return {
        id: `tf-${symbol}-${interval}-${sig.id}`,
        symbol,
        interval,
        spotPrice: liveSpot,
        direction: sig.direction,
        patternLabelAr: sig.patternLabelAr,
        patternLabelEn: sig.patternLabelEn,
        posterior: sig.posterior,
        rangePositionPct: chartDisplaySnapshot.dealingRange.positionPct,
        distanceAtr: Number(distanceAtr.toFixed(2)),
        entry: sig.entry,
        stopLoss: sig.stopLoss,
        tp1: sig.tp1,
        tp2: sig.tp2,
        tp3: sig.tp3,
        rr1: sig.rr1,
        rr2: sig.rr2,
        rr3: sig.rr3,
        status,
        signalTime: sig.time,
        regime: chartDisplaySnapshot.markov.currentRegime,
        source: dataset?.source ?? 'Live',
        isLive: Boolean(dataset?.isLive),
        ifcaVerdict: sig.ifca?.verdict,
        ifcaMargin: sig.ifca?.margin,
        ifcaSizeMultiplier: sig.ifca?.sizeMultiplier,
        score: scored.totalScore,
        scoreTier: scored.tier,
        scoreTierAr: scored.tierLabelAr,
        scoreTierEn: scored.tierLabelEn,
        reversalStage: scored.reversalStage,
        reversalLabelAr: scored.reversalLabelAr,
        reversalLabelEn: scored.reversalLabelEn,
        invalidation: sig.stopLoss,
        radarStatus,
        evidenceAr: activeEvidence.map((f) => f.detailAr),
        evidenceEn: activeEvidence.map((f) => f.detailEn),
      };
    });
  }, [chartDisplaySnapshot, freshSignals, symbol, interval, dataset, slowLiveOverride, dataQuality]);

  // Append-only immutable signal audit log (separating PROVISIONAL vs CONFIRMED events)
  useEffect(() => {
    if (activeTimeframeRadarItems.length === 0) return;
    if (auditLogRef.current === null) {
      auditLogRef.current = loadAuditLog();
    }
    const events = activeTimeframeRadarItems.map((item) => ({
      signalId: item.id,
      signalTime: item.signalTime,
      symbol: item.symbol,
      interval: item.interval,
      direction: item.direction,
      certainty: (item.reversalStage === 'CONFIRMED' ? 'CONFIRMED' : 'PROVISIONAL') as 'CONFIRMED' | 'PROVISIONAL',
      status: item.radarStatus ?? 'WATCHING',
      entry: item.entry,
      stopLoss: item.stopLoss,
      tp1: item.tp1 ?? item.tp2,
      tp2: item.tp2,
      tp3: item.tp3 ?? item.tp2,
      score: item.score ?? Math.round(item.posterior),
      note: item.reversalLabelEn ?? item.patternLabelEn,
    }));
    const nextLog = appendAuditEvents(auditLogRef.current, events);
    if (nextLog.length !== auditLogRef.current.length) {
      auditLogRef.current = nextLog;
      saveAuditLog(nextLog);
    }
  }, [activeTimeframeRadarItems]);

  // Automatic Extraction & Firebase Persistence Loop (feeds Vault C, Bayesian, Causal Gate & Adaptive Sizing)
  useEffect(() => {
    if (!autoJournalEnabled) return;
    if (!authReady || (cloudUid && (cloudLoading || cloudSyncedUid !== cloudUid))) return;
    if (!dataset || dataset.isFallback || !snapshot || !displaySnapshot) return;
    if (autoSyncInFlightRef.current) return;

    const liveSpot =
      slowLiveOverride !== null &&
      dataset.candles.length > 0 &&
      isPriceCompatible(slowLiveOverride, dataset.candles[dataset.candles.length - 1].close)
        ? slowLiveOverride
        : dataset.spotPrice;

    const candidates = buildAutoJournalCandidates({
      snapshot: displaySnapshot,
      approvedSignals: displaySnapshot.signals,
      backtestTrades,
      settings: currentSettings,
      livePrice: liveSpot,
      lang,
    });

    const dismissedSet = new Set(dismissedAutoIds);
    const plan = planAutoJournalSync({
      candidates,
      allSignals: snapshot.signals,
      snapshot,
      backtestTrades,
      settings: currentSettings,
      livePrice: liveSpot,
      lang,
      existingJournal: journal,
      dismissedIds: dismissedSet,
      attemptedCreateIds: attemptedAutoIdsRef.current,
    });

    if (plan.toCreate.length === 0 && plan.toUpdate.length === 0) return;

    if (cloudUid) {
      autoSyncInFlightRef.current = true;
      setAutoSyncBusy(true);
      for (const item of plan.toCreate) attemptedAutoIdsRef.current.add(item.id);
      const existingIds = new Set(cloudJournal.map((e) => e.id));

      void (async () => {
        try {
          if (plan.toCreate.length > 0) {
            await importCloudJournalEntries(cloudUid, plan.toCreate, existingIds);
          }
          for (const upd of plan.toUpdate) {
            await updateCloudJournalEntry(cloudUid, upd.existing.id, upd.existing, upd.patch);
          }
        } catch (err) {
          setJournalSyncError(err instanceof Error ? err.message : 'Auto-journal sync error');
        } finally {
          autoSyncInFlightRef.current = false;
          setAutoSyncBusy(false);
        }
      })();
      return;
    }

    // Local fallback before Google sign-in so intelligence & Vault C immediately learn
    if (plan.toCreate.length > 0) {
      for (const item of plan.toCreate) attemptedAutoIdsRef.current.add(item.id);
    }
    setLocalJournal((prev) => {
      const existingSet = new Set(prev.map((e) => e.id));
      const fresh = plan.toCreate.filter((c) => !existingSet.has(c.id));
      const patchById = new Map(plan.toUpdate.map((u) => [u.existing.id, u.patch]));
      if (fresh.length === 0 && patchById.size === 0) return prev;
      const updated = prev.map((e) => {
        const patch = patchById.get(e.id);
        return patch ? { ...e, ...patch } : e;
      });
      return [...fresh.reverse(), ...updated];
    });
  }, [
    autoJournalEnabled,
    authReady,
    cloudUid,
    cloudLoading,
    cloudSyncedUid,
    cloudJournal,
    dataset,
    snapshot,
    displaySnapshot,
    backtestTrades,
    currentSettings,
    slowLiveOverride,
    lang,
    journal,
    dismissedAutoIds,
  ]);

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

  const runRadarScan = useCallback(async () => {
    setRadarScanning(true);
    try {
      const htfBySymbol: Record<MarketSymbol, Partial<Record<Timeframe, Candle[]>>> = {
        XAUUSD: {},
      };
      const nowRadar = Date.now();
      const targetPairs = RADAR_PAIRS.filter((p) => p.symbol === symbol);
      const scanFrames = TIMEFRAMES.filter((iv) => iv !== '1m');
      let rateLimited = false;
      const staleFrames = scanFrames.filter((iv) => {
        const cached = clientHtfCacheRef.current.get(`${symbol}:${iv}`);
        if (cached && nowRadar - cached.cachedAt < 180_000 && cached.candles.length >= 120) {
          htfBySymbol[symbol][iv] = cached.candles;
          return false;
        }
        return true;
      });
      // Fetch stale frames in gentle sequential pairs to avoid triggering preview proxy rate limits
      for (let i = 0; i < staleFrames.length; i += 2) {
        const chunk = staleFrames.slice(i, i + 2);
        await Promise.allSettled(
          chunk.map(async (iv) => {
            let data: MarketDataset | null = null;
            if (!rateLimited) {
              const res = await fetch(`/api/market/candles?symbol=${symbol}&interval=${iv}&limit=320`);
              const ct = res.headers.get('content-type') ?? '';
              if (res.status === 429 || !ct.includes('application/json')) {
                rateLimited = true;
              } else if (res.ok) {
                data = (await res.json()) as MarketDataset;
              }
            }
            if ((!data || data.isFallback || !data.candles?.length) && rateLimited) {
              const ac = new AbortController();
              const tId = window.setTimeout(() => ac.abort(), 5_000);
              try {
                data = await fetchBrowserLiveDataset(symbol, iv, 320, ac.signal);
              } finally {
                window.clearTimeout(tId);
              }
            }
            if (data?.candles?.length) {
              htfBySymbol[symbol][iv] = data.candles;
              if (!data.isFallback) {
                clientHtfCacheRef.current.set(`${symbol}:${iv}`, { candles: data.candles, cachedAt: Date.now() });
              }
            }
          }),
        );
        if (i + 2 < staleFrames.length) {
          await new Promise((r) => window.setTimeout(r, 150));
        }
      }

      const results = await Promise.allSettled(
        targetPairs.map(async ({ symbol: sym, interval: iv }) => {
          const symHtf = htfBySymbol[sym];
          let candles = symHtf[iv];
          let spotPrice: number | null = null;
          let source = 'Cached HTF';
          let isLive = true;

          if (!candles || candles.length < 120) {
            const cachedLocal = clientHtfCacheRef.current.get(`${sym}:${iv}`);
            if (cachedLocal && nowRadar - cachedLocal.cachedAt < 180_000 && cachedLocal.candles.length >= 120) {
              candles = cachedLocal.candles;
            } else {
              let data: MarketDataset | null = null;
              if (!rateLimited) {
                const res = await fetch(`/api/market/candles?symbol=${sym}&interval=${iv}&limit=480`);
                const ct = res.headers.get('content-type') ?? '';
                if (res.status === 429 || !ct.includes('application/json')) {
                  rateLimited = true;
                } else if (res.ok) {
                  data = (await res.json()) as MarketDataset;
                }
              }
              if (!data || data.isFallback || !data.candles?.length) {
                const ac = new AbortController();
                const tId = window.setTimeout(() => ac.abort(), 5_000);
                try {
                  data = await fetchBrowserLiveDataset(sym, iv, 480, ac.signal);
                } finally {
                  window.clearTimeout(tId);
                }
              }
              if (!data || !data.candles?.length) {
                throw new Error('Data unavailable');
              }
              candles = data.candles;
              spotPrice = data.spotPrice;
              source = data.source;
              isLive = data.isLive;
            }
          }

          const s = settingsBySymbol[sym];
          const mtfSummaries = getHigherTimeframes(iv)
            .map((htf) => {
              const hc = symHtf[htf];
              return hc && hc.length >= 40 ? summarizeHigherTimeframe(htf, hc) : null;
            })
            .filter((x): x is NonNullable<typeof x> => x !== null);
          const pairMtf = mtfSummaries.length > 0 ? buildMTFContext(mtfSummaries) : null;

          const { snapshot: rawSnap, backtest: bt } = runAnalysisAndBacktest(
            sym,
            iv,
            candles,
            s,
            pairMtf,
            symHtf,
            journalRef.current,
          );
          const { snapshot: snap } = annotateSnapshotWithIfca(
            rawSnap,
            bt,
            journalRef.current,
          );
          const lastBar = snap.candles[snap.candles.length - 1];
          const lastAtr = snap.atr[snap.atr.length - 1] ?? Math.max(0.01, lastBar.high - lastBar.low);
          const ifcaApproved = snap.signals.filter((sg) => (sg.ifca?.sizeMultiplier ?? 0) > 0);
          const latestSig =
            engineMode === 'IFCA' && ifcaApproved.length > 0
              ? ifcaApproved[ifcaApproved.length - 1]
              : snap.signals[snap.signals.length - 1];
          if (!latestSig || !lastBar) return null;

          const barsAgo = snap.candles.length - 1 - latestSig.barIndex;
          const distanceAtr = lastAtr > 0 ? Math.abs(lastBar.close - latestSig.entry) / lastAtr : 0;
          const status: RadarOpportunity['status'] =
            barsAgo <= 4 && !latestSig.isForming
              ? 'ACTIVE_LOCK'
              : distanceAtr <= 1.25 || snap.dealingRange.positionPct >= 72 || snap.dealingRange.positionPct <= 28
                ? 'APPROACHING_ZONE'
                : 'WATCH';

          const opp: RadarOpportunity = {
            id: `rad-${sym}-${iv}-${latestSig.time}`,
            symbol: sym,
            interval: iv,
            spotPrice: spotPrice ?? lastBar.close,
            direction: latestSig.direction,
            patternLabelAr: latestSig.patternLabelAr,
            patternLabelEn: latestSig.patternLabelEn,
            posterior: latestSig.posterior,
            rangePositionPct: snap.dealingRange.positionPct,
            distanceAtr: Number(distanceAtr.toFixed(2)),
            entry: latestSig.entry,
            stopLoss: latestSig.stopLoss,
            tp2: latestSig.tp2,
            rr2: latestSig.rr2,
            status,
            signalTime: latestSig.time,
            regime: snap.markov.currentRegime,
            source,
            isLive,
            ifcaVerdict: latestSig.ifca?.verdict,
            ifcaMargin: latestSig.ifca?.margin,
            ifcaSizeMultiplier: latestSig.ifca?.sizeMultiplier,
          };
          return opp;
        }),
      );

      const opps: RadarOpportunity[] = [];
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value) opps.push(r.value);
      }

      const priority = (st: RadarOpportunity['status']) =>
        st === 'ACTIVE_LOCK' ? 0 : st === 'APPROACHING_ZONE' ? 1 : 2;
      opps.sort((a, b) => priority(a.status) - priority(b.status) || b.posterior - a.posterior);

      const newLocks = opps.filter((o) => o.status === 'ACTIVE_LOCK' && !knownLocksRef.current.has(o.id));
      if (newLocks.length > 0 && soundAlerts && !newsLockout.isLocked) playSniperTone();
      for (const o of opps) {
        if (o.status === 'ACTIVE_LOCK') knownLocksRef.current.add(o.id);
      }
      setRadarItems(opps);
    } finally {
      setRadarScanning(false);
    }
  }, [symbol, settingsBySymbol, soundAlerts, engineMode, newsLockout.isLocked]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runRadarScan();
    }, 9_000);
    return () => window.clearTimeout(timer);
  }, [runRadarScan]);

  // Gentle auto-sync (WS handles live ticks & bar rollover continuously without hitting the proxy)
  useEffect(() => {
    if (tab !== 'terminal') return;
    let tickCount = 0;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      tickCount += 1;
      void fetchMarketData(symbol, interval, lookbackBars, false);
      if (tickCount % 2 === 0) {
        void runRadarScan();
      }
    }, 90_000);
    return () => window.clearInterval(timer);
  }, [tab, symbol, interval, lookbackBars, fetchMarketData, runRadarScan]);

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

  const handleJournalAdd = useCallback(
    async (entry: JournalEntry) => {
      if (cloudUid) {
        setJournalSyncError(null);
        try {
          await createCloudJournalEntry(cloudUid, entry);
        } catch (err) {
          setJournalSyncError(err instanceof Error ? err.message : 'Failed to save trade.');
        }
        return;
      }
      setLocalJournal((prev) => [entry, ...prev]);
    },
    [cloudUid],
  );

  const handleJournalUpdate = useCallback(
    async (id: string, patch: Partial<JournalEntry>) => {
      if (cloudUid) {
        const existing = cloudJournal.find((e) => e.id === id);
        if (!existing) return;
        setJournalSyncError(null);
        try {
          await updateCloudJournalEntry(cloudUid, id, existing, patch);
        } catch (err) {
          setJournalSyncError(err instanceof Error ? err.message : 'Failed to update trade.');
        }
        return;
      }
      setLocalJournal((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));
    },
    [cloudUid, cloudJournal],
  );

  const handleJournalDelete = useCallback(
    async (id: string) => {
      if (isAutoJournalId(id)) {
        setDismissedAutoIds((prev) => (prev.includes(id) ? prev : [...prev.slice(-299), id]));
      }
      if (cloudUid) {
        setJournalSyncError(null);
        try {
          await deleteCloudJournalEntry(cloudUid, id);
        } catch (err) {
          setJournalSyncError(err instanceof Error ? err.message : 'Failed to delete trade.');
        }
        return;
      }
      setLocalJournal((prev) => prev.filter((e) => e.id !== id));
    },
    [cloudUid],
  );

  const handleJournalImport = useCallback(
    async (imported: JournalEntry[]) => {
      if (cloudUid) {
        setJournalSyncError(null);
        try {
          await importCloudJournalEntries(
            cloudUid,
            imported,
            new Set(cloudJournal.map((e) => e.id)),
          );
        } catch (err) {
          setJournalSyncError(err instanceof Error ? err.message : 'Failed to import trades.');
        }
        return;
      }
      setLocalJournal(imported);
    },
    [cloudUid, cloudJournal],
  );

  const handleMigrateLocalToCloud = useCallback(async () => {
    if (!cloudUid || localJournal.length === 0) return;
    setMigratingLocal(true);
    setJournalSyncError(null);
    try {
      await importCloudJournalEntries(
        cloudUid,
        localJournal,
        new Set(cloudJournal.map((e) => e.id)),
      );
      setLocalJournal([]);
    } catch (err) {
      setJournalSyncError(err instanceof Error ? err.message : 'Failed to sync local trades.');
    } finally {
      setMigratingLocal(false);
    }
  }, [cloudUid, localJournal, cloudJournal]);

  const handleSaveSignalToJournal = (sig: QuantSignal, positionUnits: number, riskUsd: number) => {
    const dirSign = sig.direction === 'TOP_SHORT' ? -1 : 1;
    const clampVal = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    const ifcaFingerprint: [number, number, number, number, number, number] | undefined = sig.ifca
      ? [
          dirSign,
          (sig.rangePositionPct - 50) / 50,
          clampVal((sig.ifca.tensionCompression - 1.0) / 1.0, -1.2, 1.5),
          clampVal((sig.ifca.effortEfficiency - 0.5) / 0.5, -1.2, 1.5),
          sig.ifca.obligationNet,
          clampVal((sig.closeStrength - 0.5) * 2, -1, 1),
        ]
      : undefined;

    const entry: JournalEntry = {
      id: `jrn-${sig.id}-${Date.now()}`,
      createdAt: new Date().toISOString(),
      symbol: sig.symbol,
      interval: sig.interval,
      direction: sig.direction,
      patternLabel: lang === 'ar' ? sig.patternLabelAr : sig.patternLabelEn,
      status: 'PLANNED',
      entry: sig.entry,
      stopLoss: sig.stopLoss,
      takeProfit: sig.tp2,
      positionSize: Number(positionUnits.toFixed(4)),
      riskUsd: Number(riskUsd.toFixed(2)),
      posterior: sig.posterior,
      ifcaFingerprint,
      notes: lang === 'ar' ? sig.summaryAr : sig.summaryEn,
    };
    void handleJournalAdd(entry);
  };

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

  const renderIntelligenceDesk = (isOverlayMode: boolean) => (
    <Suspense fallback={null}>
      <IntelligenceDesk
      open={deskOpen}
      onClose={() => setDeskOpen(false)}
      symbol={symbol}
      livePrice={deskOpen ? livePrice : slowLivePrice}
      depth={deskOpen ? depth : slowDepth}
      tape={deskOpen ? tape : slowTape}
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
            localDraftCount={
              cloudUid
                ? localJournal.filter((e) => !cloudJournal.some((c) => c.id === e.id)).length
                : 0
            }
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
