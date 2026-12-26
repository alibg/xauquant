import {
  BarChart3,
  BookOpen,
  ChevronDown,
  Crosshair,
  Maximize2,
  Minimize2,
  Moon,
  PanelRight,
  Sun,
  TrendingUp,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BacktestView } from './components/BacktestView';
import { BrandMark } from './components/BrandMark';
import { IntelligenceDesk } from './components/IntelligenceDesk';
import { JournalView } from './components/JournalView';
import { RadarView } from './components/RadarView';
import { TradingChart, type ChartOverlays } from './components/TradingChart';
import { TRANSLATIONS } from './i18n/translations';
import { runAnalysisAndBacktest } from './quant/engine';
import { formatPrice, getDefaultSettings, playSniperTone } from './quant/format';
import { annotateSnapshotWithIfca, runIfcaComparison } from './quant/ifcaEngine';
import { buildMTFContext, getHigherTimeframes, summarizeHigherTimeframe } from './quant/mtf';
import { runInSampleOptimizer } from './quant/optimizer';
import { resolveSignalOutcome } from './quant/tradeMap';
import { evaluateUnifiedBrain } from './quant/unifiedBrain';
import type {
  ActiveTab,
  BacktestResult,
  BacktestTrade,
  BtcOrderflowLive,
  Candle,
  EngineMode,
  EngineSettings,
  JournalEntry,
  Language,
  MarketDataset,
  MarketSymbol,
  MTFContext,
  OptimizerCandidate,
  QuantSignal,
  RadarOpportunity,
  Timeframe,
} from './quant/types';

const EMPTY_TRADES: BacktestTrade[] = [];
const LS_JOURNAL = 'agq_journal_v1';
const LS_REPORTS = 'agq_reports_v1';
const LS_SETTINGS = 'agq_settings_v3';
const LS_LANG = 'agq_lang_v1';
const LS_THEME = 'agq_theme_v1';
const LS_ENGINE_MODE = 'agq_engine_mode_v1';

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];
const RADAR_PAIRS: Array<{ symbol: MarketSymbol; interval: Timeframe }> = [
  { symbol: 'XAUUSD', interval: '15m' },
  { symbol: 'XAUUSD', interval: '1h' },
  { symbol: 'XAUUSD', interval: '4h' },
  { symbol: 'BTCUSD', interval: '15m' },
  { symbol: 'BTCUSD', interval: '1h' },
  { symbol: 'BTCUSD', interval: '4h' },
];

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function hydrateSettingsMap(
  raw: Partial<Record<MarketSymbol, Partial<EngineSettings>>> | null | undefined,
): Record<MarketSymbol, EngineSettings> {
  return {
    XAUUSD: { ...getDefaultSettings('XAUUSD'), ...(raw?.XAUUSD ?? {}) },
    BTCUSD: { ...getDefaultSettings('BTCUSD'), ...(raw?.BTCUSD ?? {}) },
  };
}

function isPriceCompatible(price: number, refClose: number): boolean {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(refClose) || refClose <= 0) {
    return false;
  }
  return Math.abs(price - refClose) / refClose <= 0.25;
}

const BYBIT_CLIENT_IV: Record<Timeframe, string> = {
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '1h': '60',
  '4h': '240',
  '1d': 'D',
};

function computeClient24hChange(candles: Candle[], interval: Timeframe): number {
  if (candles.length < 2) return 0;
  const last = candles[candles.length - 1];
  const targetTime = last.time - 86400;
  let ref = candles[0];
  if (interval === '1d') {
    ref = candles[Math.max(0, candles.length - 2)];
  } else {
    for (let i = candles.length - 1; i >= 0; i--) {
      if (candles[i].time <= targetTime) {
        ref = candles[i];
        break;
      }
    }
  }
  if (!ref || ref.close <= 0) return 0;
  return Number((((last.close - ref.close) / ref.close) * 100).toFixed(2));
}

async function fetchBrowserLiveDataset(
  symbol: MarketSymbol,
  interval: Timeframe,
  limit: number,
  signal: AbortSignal,
): Promise<MarketDataset | null> {
  const pair = symbol === 'BTCUSD' ? 'BTCUSDT' : 'PAXGUSDT';
  const reqLimit = Math.min(1000, Math.max(120, limit));

  try {
    const res = await fetch(
      `https://data-api.binance.vision/api/v3/klines?symbol=${pair}&interval=${interval}&limit=${reqLimit}`,
      { signal },
    );
    if (res.ok) {
      const rows = (await res.json()) as Array<(string | number)[]>;
      if (Array.isArray(rows) && rows.length >= 20) {
        const candles: Candle[] = rows
          .map((arr) => ({
            time: Math.floor(Number(arr[0]) / 1000),
            open: Number(arr[1]),
            high: Number(arr[2]),
            low: Number(arr[3]),
            close: Number(arr[4]),
            volume: Number(arr[5]),
          }))
          .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close) && c.close > 0);
        if (candles.length >= 20) {
          return {
            symbol,
            interval,
            candles,
            source: `Binance Vision Direct (${pair})`,
            spotPrice: candles[candles.length - 1].close,
            basisCalibrated: false,
            isLive: true,
            isFallback: false,
            change24hPct: computeClient24hChange(candles, interval),
            fetchedAt: new Date().toISOString(),
          };
        }
      }
    }
  } catch {
    if (signal.aborted) return null;
  }

  if (symbol === 'BTCUSD') {
    try {
      const res = await fetch(
        `https://api.bybit.com/v5/market/kline?category=spot&symbol=BTCUSDT&interval=${BYBIT_CLIENT_IV[interval]}&limit=${reqLimit}`,
        { signal },
      );
      if (res.ok) {
        const json = (await res.json()) as { result?: { list?: string[][] } };
        const rows = json?.result?.list;
        if (Array.isArray(rows) && rows.length >= 20) {
          const candles: Candle[] = rows
            .map((arr) => ({
              time: Math.floor(Number(arr[0]) / 1000),
              open: Number(arr[1]),
              high: Number(arr[2]),
              low: Number(arr[3]),
              close: Number(arr[4]),
              volume: Number(arr[5]),
            }))
            .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close) && c.close > 0)
            .sort((a, b) => a.time - b.time);
          if (candles.length >= 20) {
            return {
              symbol,
              interval,
              candles,
              source: 'Bybit Direct (BTCUSDT)',
              spotPrice: candles[candles.length - 1].close,
              basisCalibrated: false,
              isLive: true,
              isFallback: false,
              change24hPct: computeClient24hChange(candles, interval),
              fetchedAt: new Date().toISOString(),
            };
          }
        }
      }
    } catch {
      if (signal.aborted) return null;
    }
  }

  return null;
}

export default function App() {
  const [lang, setLang] = useState<Language>(() => {
    const saved = readJsonStorage<Language>(LS_LANG, 'ar');
    return saved === 'en' ? 'en' : 'ar';
  });
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = readJsonStorage<'light' | 'dark'>(LS_THEME, 'light');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [engineMode, setEngineMode] = useState<EngineMode>(() => {
    const saved = readJsonStorage<EngineMode>(LS_ENGINE_MODE, 'IFCA');
    return saved === 'BASELINE' ? 'BASELINE' : 'IFCA';
  });
  const [tab, setTab] = useState<ActiveTab>('terminal');
  const [symbol, setSymbol] = useState<MarketSymbol>('XAUUSD');
  const [interval, setInterval] = useState<Timeframe>('1h');
  const [deskOpen, setDeskOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : false,
  );
  const [tfMenuOpen, setTfMenuOpen] = useState<boolean>(false);
  const tfMenuRef = useRef<HTMLDivElement | null>(null);
  const [autoFitKey, setAutoFitKey] = useState(0);
  const [jumpLatestKey, setJumpLatestKey] = useState(0);
  const [chartFullscreen, setChartFullscreen] = useState(false);
  const shellRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setChartFullscreen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setChartFullscreen(false);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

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

  const [settingsBySymbol, setSettingsBySymbol] = useState<Record<MarketSymbol, EngineSettings>>(() =>
    hydrateSettingsMap(
      readJsonStorage<Partial<Record<MarketSymbol, Partial<EngineSettings>>>>(LS_SETTINGS, {}),
    ),
  );

  const [overlays, setOverlays] = useState<ChartOverlays>({
    zones: true,
    smcFull: true,
    ote: true,
    signals: true,
    ema: true,
    sessions: true,
    cvd: true,
    volumeProfile: true,
    radarArcs: true,
  });

  const [lookbackBars, setLookbackBars] = useState<number>(800);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [liveTick, setLiveTick] = useState<Candle | null>(null);
  const [livePriceOverride, setLivePriceOverride] = useState<number | null>(null);
  const pendingTickRef = useRef<Candle | null>(null);
  const [btcOrderflow, setBtcOrderflow] = useState<BtcOrderflowLive | null>(null);
  const orderflowRef = useRef<{
    topBidUsd: number;
    topAskUsd: number;
    bidAskImbalancePct: number;
    trades: Array<{ ts: number; usd: number; isBuy: boolean }>;
    dirty: boolean;
  }>({
    topBidUsd: 0,
    topAskUsd: 0,
    bidAskImbalancePct: 0,
    trades: [],
    dirty: false,
  });
  const [mtfContext, setMtfContext] = useState<MTFContext | null>(null);
  const [htfCandles, setHtfCandles] = useState<Partial<Record<Timeframe, Candle[]>>>({});
  const [optimizerResults, setOptimizerResults] = useState<OptimizerCandidate[]>([]);
  const [optimizing, setOptimizing] = useState<boolean>(false);

  const [dataset, setDataset] = useState<MarketDataset | null>(null);
  const lastCandleRef = useRef<{ symbol: MarketSymbol; candle: Candle } | null>(null);
  const datasetIsFallbackRef = useRef<boolean>(false);
  const fetchSeqRef = useRef<number>(0);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const clientMarketCacheRef = useRef<Map<string, { dataset: MarketDataset; cachedAt: number }>>(new Map());
  const clientHtfCacheRef = useRef<Map<string, { candles: Candle[]; cachedAt: number }>>(new Map());
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedSignalId, setSelectedSignalId] = useState<string | null>(null);
  const [focusSignalTime, setFocusSignalTime] = useState<number | null>(null);

  const [radarItems, setRadarItems] = useState<RadarOpportunity[]>([]);
  const [radarScanning, setRadarScanning] = useState<boolean>(false);
  const [soundAlerts, setSoundAlerts] = useState<boolean>(false);
  const knownLocksRef = useRef<Set<string>>(new Set());

  const [journal, setJournal] = useState<JournalEntry[]>(() => readJsonStorage<JournalEntry[]>(LS_JOURNAL, []));
  const [savedReports, setSavedReports] = useState<BacktestResult[]>(() => readJsonStorage<BacktestResult[]>(LS_REPORTS, []));

  const t = TRANSLATIONS[lang];
  const currentSettings = settingsBySymbol[symbol];

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    try {
      window.localStorage.setItem(LS_LANG, JSON.stringify(lang));
    } catch {
      // ignore
    }
  }, [lang]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem(LS_THEME, JSON.stringify(theme));
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LS_ENGINE_MODE, JSON.stringify(engineMode));
    } catch {
      // ignore
    }
  }, [engineMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LS_JOURNAL, JSON.stringify(journal));
    } catch {
      // ignore
    }
  }, [journal]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LS_REPORTS, JSON.stringify(savedReports));
    } catch {
      // ignore
    }
  }, [savedReports]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LS_SETTINGS, JSON.stringify(settingsBySymbol));
    } catch {
      // ignore
    }
  }, [settingsBySymbol]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === LS_JOURNAL && e.newValue) {
        try {
          setJournal(JSON.parse(e.newValue) as JournalEntry[]);
        } catch {
          // ignore
        }
      } else if (e.key === LS_REPORTS && e.newValue) {
        try {
          setSavedReports(JSON.parse(e.newValue) as BacktestResult[]);
        } catch {
          // ignore
        }
      } else if (e.key === LS_SETTINGS && e.newValue) {
        try {
          setSettingsBySymbol(
            hydrateSettingsMap(
              JSON.parse(e.newValue) as Partial<Record<MarketSymbol, Partial<EngineSettings>>>,
            ),
          );
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    setOptimizerResults([]);
  }, [symbol, interval]);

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

  const fetchMarketData = useCallback(async (sym: MarketSymbol, iv: Timeframe, limit: number, showSpinner = true) => {
    const seq = ++fetchSeqRef.current;
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    const primaryKey = `${sym}:${iv}:${limit}`;
    const htfList = getHigherTimeframes(iv);
    const htfLimit = Math.min(480, Math.max(260, Math.ceil(limit * 0.45)));
    const freshPrimaryMs = iv === '1m' ? 12_000 : iv === '5m' ? 18_000 : 28_000;
    const freshHtfMs = 45_000;
    const now = Date.now();

    const applyHtfFromCacheOrFetch = (
      primaryData: MarketDataset,
      htfFetched: Array<{ htf: Timeframe; data: MarketDataset | null }>,
    ) => {
      const htfMap: Partial<Record<Timeframe, Candle[]>> = {};
      const summaries = htfList.map((htf) => {
        const fetchedItem = htfFetched.find((x) => x.htf === htf)?.data ?? null;
        if (fetchedItem?.candles?.length && !fetchedItem.isFallback) {
          clientHtfCacheRef.current.set(`${sym}:${htf}`, { candles: fetchedItem.candles, cachedAt: Date.now() });
        }
        const cachedHtf = clientHtfCacheRef.current.get(`${sym}:${htf}`)?.candles;
        const useFetched = Boolean(fetchedItem?.candles?.length) && (primaryData.isFallback || !fetchedItem?.isFallback);
        const htfBars = useFetched && fetchedItem ? fetchedItem.candles : (cachedHtf ?? []);
        if (htfBars.length > 0) htfMap[htf] = htfBars;
        return summarizeHigherTimeframe(htf, htfBars);
      });
      setHtfCandles(htfMap);
      setMtfContext(buildMTFContext(summaries));
    };

    // Zero-wait SWR instant paint when switching back to any previously loaded symbol/timeframe
    const cachedPrimary = clientMarketCacheRef.current.get(primaryKey);
    const hasInstantCache = Boolean(cachedPrimary && !cachedPrimary.dataset.isFallback);
    if (cachedPrimary && hasInstantCache) {
      datasetIsFallbackRef.current = Boolean(cachedPrimary.dataset.isFallback);
      setDataset(cachedPrimary.dataset);
      applyHtfFromCacheOrFetch(cachedPrimary.dataset, []);
      setErrorMsg(null);
      setLiveTick(null);
      setLivePriceOverride(null);
      if (now - cachedPrimary.cachedAt < freshPrimaryMs) {
        setLoading(false);
        return;
      }
      showSpinner = false;
    }

    if (showSpinner) setLoading(true);
    setErrorMsg(null);
    if (!hasInstantCache) {
      setLiveTick(null);
      setLivePriceOverride(null);
    }
    try {
      const htfNeedFetch = htfList.filter((htf) => {
        const hit = clientHtfCacheRef.current.get(`${sym}:${htf}`);
        return !hit || now - hit.cachedAt > freshHtfMs;
      });

      const [primaryRes, ...htfResponses] = await Promise.all([
        fetch(`/api/market/candles?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(iv)}&limit=${limit}`, {
          signal: controller.signal,
        }),
        ...htfNeedFetch.map((htf) =>
          fetch(`/api/market/candles?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(htf)}&limit=${htfLimit}`, {
            signal: controller.signal,
          })
            .then((r) => (r.ok ? (r.json() as Promise<MarketDataset>) : null))
            .then((data) => ({ htf, data }))
            .catch(() => ({ htf, data: null as MarketDataset | null })),
        ),
      ]);

      if (!primaryRes.ok) {
        throw new Error(`HTTP ${primaryRes.status}`);
      }
      let data = (await primaryRes.json()) as MarketDataset;
      if (seq !== fetchSeqRef.current || controller.signal.aborted) return;

      // If Worker/server IP hit rate limit (HTTP 429) and returned offline fallback,
      // recover real live candles directly from CORS-enabled public hosts in the browser.
      if (data.isFallback) {
        const directLive = await fetchBrowserLiveDataset(sym, iv, limit, controller.signal);
        if (seq !== fetchSeqRef.current || controller.signal.aborted) return;
        if (directLive) {
          data = directLive;
        }
      }

      if (!data.isFallback) {
        clientMarketCacheRef.current.set(primaryKey, { dataset: data, cachedAt: Date.now() });
        if (clientMarketCacheRef.current.size > 24) {
          const oldest = clientMarketCacheRef.current.keys().next().value;
          if (oldest) clientMarketCacheRef.current.delete(oldest);
        }
        if (data.candles.length >= 120) {
          clientHtfCacheRef.current.set(`${sym}:${iv}`, { candles: data.candles, cachedAt: Date.now() });
        }
      }

      datasetIsFallbackRef.current = Boolean(data.isFallback);
      setDataset(data);
      applyHtfFromCacheOrFetch(data, htfResponses);

      // Silently warm-prefetch opposite asset so XAU <-> BTC toggle becomes 0ms instant
      const otherSym: MarketSymbol = sym === 'XAUUSD' ? 'BTCUSD' : 'XAUUSD';
      const otherKey = `${otherSym}:${iv}:${limit}`;
      if (!clientMarketCacheRef.current.has(otherKey)) {
        window.setTimeout(() => {
          if (controller.signal.aborted || clientMarketCacheRef.current.has(otherKey)) return;
          void fetch(`/api/market/candles?symbol=${otherSym}&interval=${iv}&limit=${limit}`)
            .then((r) => (r.ok ? (r.json() as Promise<MarketDataset>) : null))
            .then((warmData) => {
              if (warmData && !warmData.isFallback && warmData.candles?.length) {
                clientMarketCacheRef.current.set(otherKey, { dataset: warmData, cachedAt: Date.now() });
              }
            })
            .catch(() => {});
        }, 650);
      }
    } catch (err) {
      if (controller.signal.aborted || seq !== fetchSeqRef.current) return;
      if (!hasInstantCache) {
        setErrorMsg(err instanceof Error ? err.message : 'Network error');
      }
    } finally {
      if (showSpinner && seq === fetchSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchMarketData(symbol, interval, lookbackBars, true);
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [symbol, interval, lookbackBars, fetchMarketData]);

  // Real-time public WebSocket streaming for BTCUSD (kline + top-20 depth + aggTrade delta)
  useEffect(() => {
    setWsConnected(false);
    orderflowRef.current = {
      topBidUsd: 0,
      topAskUsd: 0,
      bidAskImbalancePct: 0,
      trades: [],
      dirty: false,
    };
    setBtcOrderflow(null);
    if (tab !== 'terminal' || symbol !== 'BTCUSD') return;

    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let reconnectAttempt = 0;
    let lastHeaderPriceMs = 0;
    pendingTickRef.current = null;
    const tickFlushTimer = window.setInterval(() => {
      if (closed || !pendingTickRef.current) return;
      const tick = pendingTickRef.current;
      pendingTickRef.current = null;
      const ref = lastCandleRef.current;
      if (datasetIsFallbackRef.current) return;
      if (ref && ref.symbol === 'BTCUSD' && !isPriceCompatible(tick.close, ref.candle.close)) return;
      setLiveTick(tick);
      const nowMs = Date.now();
      if (nowMs - lastHeaderPriceMs >= 380) {
        lastHeaderPriceMs = nowMs;
        setLivePriceOverride(tick.close);
      }
    }, 100);
    const flushTimer = window.setInterval(() => {
      if (closed || !orderflowRef.current.dirty) return;
      orderflowRef.current.dirty = false;
      const nowMs = Date.now();
      const cutoff = nowMs - 60_000;
      const recent = orderflowRef.current.trades.filter((tr) => tr.ts >= cutoff);
      orderflowRef.current.trades = recent;

      let buyUsd = 0;
      let sellUsd = 0;
      for (const tr of recent) {
        if (tr.isBuy) buyUsd += tr.usd;
        else sellUsd += tr.usd;
      }
      const totalTradeUsd = buyUsd + sellUsd;
      const liveBuyDeltaPct = totalTradeUsd > 0 ? Math.round((buyUsd / totalTradeUsd) * 100) : 50;

      setBtcOrderflow({
        bidAskImbalancePct: Number(orderflowRef.current.bidAskImbalancePct.toFixed(1)),
        topBidUsd: Math.round(orderflowRef.current.topBidUsd),
        topAskUsd: Math.round(orderflowRef.current.topAskUsd),
        liveBuyDeltaPct,
        netDeltaUsd: Math.round(buyUsd - sellUsd),
        tradeCount: recent.length,
        updatedAt: nowMs,
      });
    }, 2200);

    const connectWs = () => {
      if (closed) return;
      try {
        const streams = `btcusdt@kline_${interval}/btcusdt@depth20@1000ms/btcusdt@aggTrade`;
        ws = new WebSocket(`wss://data-stream.binance.vision/stream?streams=${streams}`);
        ws.onopen = () => {
          reconnectAttempt = 0;
          if (!closed) setWsConnected(true);
        };
        ws.onmessage = (event) => {
          try {
            const envelope = JSON.parse(String(event.data)) as {
              stream?: string;
              data?: {
                k?: { t: number; o: string; h: string; l: string; c: string; v: string; x?: boolean };
                bids?: Array<[string, string]>;
                asks?: Array<[string, string]>;
                p?: string;
                q?: string;
                m?: boolean;
                T?: number;
              };
            };
            const stream = envelope.stream ?? '';
            const payload = envelope.data ?? (envelope as unknown as typeof envelope.data);
            if (!payload) return;

            if (stream.includes('@depth20') || (Array.isArray(payload.bids) && Array.isArray(payload.asks))) {
              let bidSum = 0;
              let askSum = 0;
              for (const [p, q] of payload.bids ?? []) {
                const val = Number(p) * Number(q);
                if (Number.isFinite(val) && val > 0) bidSum += val;
              }
              for (const [p, q] of payload.asks ?? []) {
                const val = Number(p) * Number(q);
                if (Number.isFinite(val) && val > 0) askSum += val;
              }
              const denom = Math.max(1, bidSum + askSum);
              orderflowRef.current.topBidUsd = bidSum;
              orderflowRef.current.topAskUsd = askSum;
              orderflowRef.current.bidAskImbalancePct = ((bidSum - askSum) / denom) * 100;
              orderflowRef.current.dirty = true;
              return;
            }

            if (stream.includes('@aggTrade') && payload.p && payload.q) {
              const usd = Number(payload.p) * Number(payload.q);
              if (Number.isFinite(usd) && usd > 0) {
                const arr = orderflowRef.current.trades;
                arr.push({
                  ts: typeof payload.T === 'number' ? payload.T : Date.now(),
                  usd,
                  isBuy: payload.m === false,
                });
                if (arr.length > 600) {
                  arr.splice(0, arr.length - 600);
                }
                orderflowRef.current.dirty = true;
              }
              return;
            }

            const k = payload.k;
            if (!k) return;
            const tSec = Math.floor(k.t / 1000);
            const open = Number(k.o);
            const high = Number(k.h);
            const low = Number(k.l);
            const close = Number(k.c);
            const volume = Number(k.v);
            if (!Number.isFinite(close) || close <= 0) return;

            pendingTickRef.current = { time: tSec, open, high, low, close, volume };

            if (k.x) {
              setDataset((prev) => {
                if (!prev || prev.isFallback || prev.symbol !== 'BTCUSD' || prev.interval !== interval) return prev;
                const last = prev.candles[prev.candles.length - 1];
                if (last && !isPriceCompatible(close, last.close)) return prev;
                const candles = [...prev.candles];
                const incoming = { time: tSec, open, high, low, close, volume };
                if (last && last.time === tSec) candles[candles.length - 1] = incoming;
                else if (!last || tSec > last.time) candles.push(incoming);
                const next = { ...prev, candles, spotPrice: close, isLive: true };
                clientMarketCacheRef.current.set(`${prev.symbol}:${prev.interval}:${candles.length}`, {
                  dataset: next,
                  cachedAt: Date.now(),
                });
                return next;
              });
            }
          } catch {
            // ignore malformed WS frames
          }
        };
        ws.onerror = () => {
          if (!closed) setWsConnected(false);
        };
        ws.onclose = () => {
          if (closed) return;
          setWsConnected(false);
          if (reconnectAttempt < 4) {
            const delay = 1400 * Math.pow(2, reconnectAttempt);
            reconnectAttempt += 1;
            reconnectTimer = window.setTimeout(connectWs, delay);
          }
        };
      } catch {
        setWsConnected(false);
      }
    };

    connectWs();

    return () => {
      closed = true;
      pendingTickRef.current = null;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      window.clearInterval(tickFlushTimer);
      window.clearInterval(flushTimer);
      setWsConnected(false);
      setBtcOrderflow(null);
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        ws.close();
      }
    };
  }, [symbol, interval, tab]);

  useEffect(() => {
    datasetIsFallbackRef.current = Boolean(dataset?.isFallback);
    if (dataset && dataset.candles.length > 0) {
      lastCandleRef.current = {
        symbol: dataset.symbol,
        candle: dataset.candles[dataset.candles.length - 1],
      };
    } else {
      lastCandleRef.current = null;
    }
  }, [dataset]);

  useEffect(() => {
    if (tab !== 'terminal' || wsConnected) return;
    let active = true;
    let inFlight = false;

    const pollQuote = async () => {
      if (!active || inFlight || datasetIsFallbackRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        const res = await fetch(`/api/market/quote?symbol=${encodeURIComponent(symbol)}`);
        if (!res.ok || !active) return;
        const q = (await res.json()) as { symbol: MarketSymbol; price: number; isLive: boolean };
        if (!active || !q.isLive || !Number.isFinite(q.price) || q.symbol !== symbol) return;
        const ref = lastCandleRef.current;
        if (ref && ref.symbol === symbol && !isPriceCompatible(q.price, ref.candle.close)) return;
        setLivePriceOverride(q.price);
        if (ref && ref.symbol === symbol) {
          const last = ref.candle;
          setLiveTick({
            time: last.time,
            open: last.open,
            high: Math.max(last.high, q.price),
            low: Math.min(last.low, q.price),
            close: q.price,
            volume: last.volume,
          });
        }
      } catch {
        // Silent background tick error
      } finally {
        inFlight = false;
      }
    };

    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void pollQuote();
      }
    };

    const timer = window.setInterval(() => {
      void pollQuote();
    }, 1500);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [symbol, tab, wsConnected]);

  const computed = useMemo(() => {
    if (!dataset || dataset.symbol !== symbol || dataset.interval !== interval || dataset.candles.length < 30) {
      return null;
    }
    return runAnalysisAndBacktest(symbol, interval, dataset.candles, currentSettings, mtfContext, htfCandles, journal);
  }, [dataset, symbol, interval, currentSettings, mtfContext, htfCandles, journal]);

  const rawSnapshot = computed?.snapshot ?? null;
  const backtest = computed?.backtest ?? null;

  const hasRecentSignal = useMemo(() => {
    if (!rawSnapshot || rawSnapshot.signals.length === 0) return false;
    const lastSig = rawSnapshot.signals[rawSnapshot.signals.length - 1];
    return lastSig.barIndex >= rawSnapshot.candles.length - 2;
  }, [rawSnapshot]);

  const liveOrderflowForIfca =
    symbol === 'BTCUSD' && hasRecentSignal ? btcOrderflow : null;

  const ifcaEvaluated = useMemo(() => {
    if (!rawSnapshot) return null;
    return annotateSnapshotWithIfca(
      rawSnapshot,
      backtest,
      journal,
      liveOrderflowForIfca,
    );
  }, [rawSnapshot, backtest, journal, liveOrderflowForIfca]);

  const snapshot = ifcaEvaluated?.snapshot ?? rawSnapshot;

  const ifcaComparison = useMemo(() => {
    if (!rawSnapshot || !backtest) return null;
    return runIfcaComparison(rawSnapshot, backtest, journal);
  }, [rawSnapshot, backtest, journal]);

  const displaySnapshot = useMemo(() => {
    if (!snapshot) return null;
    if (engineMode === 'BASELINE') return snapshot;
    return {
      ...snapshot,
      signals: snapshot.signals.filter((s) => (s.ifca?.sizeMultiplier ?? 0) > 0),
    };
  }, [snapshot, engineMode]);

  const backtestTrades = useMemo(() => backtest?.trades ?? EMPTY_TRADES, [backtest]);

  const ifcaCounts = useMemo(
    () =>
      ifcaEvaluated
        ? { approved: ifcaEvaluated.approvedCount, total: ifcaEvaluated.totalCount }
        : null,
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
    const activeSnap = displaySnapshot;
    if (!activeSnap || activeSnap.signals.length === 0) return null;
    if (selectedSignalId) {
      const found = activeSnap.signals.find((s) => s.id === selectedSignalId);
      if (found) return found;
    }
    return activeSnap.signals[activeSnap.signals.length - 1];
  }, [displaySnapshot, selectedSignalId]);

  const handleSelectSignal = useCallback((sig: QuantSignal) => {
    setSelectedSignalId(sig.id);
    setFocusSignalTime(sig.time);
  }, []);

  const handleOpenDesk = useCallback(() => {
    setDeskOpen(true);
  }, []);

  const handleToggleEngineMode = useCallback(() => {
    setEngineMode((prev) => (prev === 'IFCA' ? 'BASELINE' : 'IFCA'));
  }, []);

  const runRadarScan = useCallback(async () => {
    setRadarScanning(true);
    try {
      // Reuse fresh client-cached HTF candles first so Radar completes near-instantly
      const htfBySymbol: Record<MarketSymbol, Partial<Record<Timeframe, Candle[]>>> = {
        XAUUSD: {},
        BTCUSD: {},
      };
      const nowRadar = Date.now();
      await Promise.allSettled(
        (['XAUUSD', 'BTCUSD'] as const).flatMap((sym) =>
          (['1h', '4h', '1d'] as const).map(async (iv) => {
            const cached = clientHtfCacheRef.current.get(`${sym}:${iv}`);
            if (cached && nowRadar - cached.cachedAt < 45_000 && cached.candles.length >= 120) {
              htfBySymbol[sym][iv] = cached.candles;
              return;
            }
            const res = await fetch(`/api/market/candles?symbol=${sym}&interval=${iv}&limit=480`);
            if (!res.ok) return;
            const data = (await res.json()) as MarketDataset;
            if (data.candles?.length) {
              htfBySymbol[sym][iv] = data.candles;
              if (!data.isFallback) {
                clientHtfCacheRef.current.set(`${sym}:${iv}`, { candles: data.candles, cachedAt: Date.now() });
              }
            }
          }),
        ),
      );

      const results = await Promise.allSettled(
        RADAR_PAIRS.map(async ({ symbol: sym, interval: iv }) => {
          const symHtf = htfBySymbol[sym];
          let candles = symHtf[iv];
          let spotPrice: number | null = null;
          let source = 'Cached HTF';
          let isLive = true;

          if (!candles || candles.length < 120) {
            const cached15m = clientHtfCacheRef.current.get(`${sym}:${iv}`);
            if (cached15m && nowRadar - cached15m.cachedAt < 45_000 && cached15m.candles.length >= 120) {
              candles = cached15m.candles;
            } else {
              const res = await fetch(`/api/market/candles?symbol=${sym}&interval=${iv}&limit=480`);
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              const data = (await res.json()) as MarketDataset;
              candles = data.candles;
              spotPrice = data.spotPrice;
              source = data.source;
              isLive = data.isLive;
            }
          }

          const s = settingsBySymbol[sym];
          const higherTfs = getHigherTimeframes(iv);
          const mtfSummaries = higherTfs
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
            journal,
          );
          const { snapshot: snap } = annotateSnapshotWithIfca(
            rawSnap,
            bt,
            journal,
            sym === 'BTCUSD' ? btcOrderflow : null,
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
            barsAgo <= 4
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

      const priority = (st: RadarOpportunity['status']) => (st === 'ACTIVE_LOCK' ? 0 : st === 'APPROACHING_ZONE' ? 1 : 2);
      opps.sort((a, b) => priority(a.status) - priority(b.status) || b.posterior - a.posterior);

      const newLocks = opps.filter((o) => o.status === 'ACTIVE_LOCK' && !knownLocksRef.current.has(o.id));
      if (newLocks.length > 0 && soundAlerts) {
        playSniperTone();
      }
      for (const o of opps) {
        if (o.status === 'ACTIVE_LOCK') knownLocksRef.current.add(o.id);
      }
      setRadarItems(opps);
    } finally {
      setRadarScanning(false);
    }
  }, [settingsBySymbol, soundAlerts, engineMode, journal, btcOrderflow]);

  const handleRunOptimizer = useCallback(() => {
    if (!dataset || dataset.candles.length < 120) return;
    setOptimizing(true);
    window.setTimeout(() => {
      try {
        const res = runInSampleOptimizer(symbol, interval, dataset.candles, currentSettings, mtfContext, htfCandles);
        setOptimizerResults(res);
      } finally {
        setOptimizing(false);
      }
    }, 30);
  }, [dataset, symbol, interval, currentSettings, mtfContext, htfCandles]);

  useEffect(() => {
    if (tab === 'radar' && radarItems.length === 0) {
      void runRadarScan();
    }
  }, [tab, radarItems.length, runRadarScan]);

  const handleOpenFromRadar = (sym: MarketSymbol, iv: Timeframe, sigTime: number) => {
    setSymbol(sym);
    setInterval(iv);
    setFocusSignalTime(sigTime);
    setTab('terminal');
  };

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
    setJournal((prev) => [entry, ...prev]);
  };

  const handleToggleFullscreen = () => {
    const el = shellRef.current;
    if (chartFullscreen || document.fullscreenElement) {
      setChartFullscreen(false);
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
      return;
    }
    setTab('terminal');
    setDeskOpen(false);
    setChartFullscreen(true);
    void el?.requestFullscreen?.().catch(() => {});
  };

  const navItems: Array<{ key: ActiveTab; label: string; icon: typeof TrendingUp }> = [
    { key: 'terminal', label: t.navTerminal, icon: TrendingUp },
    { key: 'radar', label: t.navRadar, icon: Crosshair },
    { key: 'backtest', label: t.navBacktest, icon: BarChart3 },
    { key: 'journal', label: t.navJournal, icon: BookOpen },
  ];

  const datasetLastClose = dataset?.candles.length ? dataset.candles[dataset.candles.length - 1].close : null;
  const safeLiveOverride =
    livePriceOverride !== null &&
    !dataset?.isFallback &&
    datasetLastClose !== null &&
    isPriceCompatible(livePriceOverride, datasetLastClose)
      ? livePriceOverride
      : null;
  const livePrice = safeLiveOverride ?? dataset?.spotPrice ?? datasetLastClose;
  const changePct = dataset?.change24hPct ?? 0;
  const sigIsLong = selectedSignal ? selectedSignal.direction === 'BOTTOM_LONG' : true;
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
        ? resolveSignalOutcome(
            selectedSignal,
            displaySnapshot.candles,
            selectedTrade,
            currentSettings,
            livePrice,
          )
        : null,
    [selectedSignal, displaySnapshot, selectedTrade, currentSettings, livePrice],
  );
  const selectedTradeClosed = Boolean(selectedOutcome?.isClosed);
  const selectedTradeStatus = selectedOutcome ? selectedOutcome.statusTag : '';
  const selectedTradeRLabel = selectedOutcome
    ? `${selectedOutcome.netR >= 0 ? '+' : ''}${selectedOutcome.netR.toFixed(1)}R`
    : '';

  const unifiedBrain = useMemo(
    () =>
      evaluateUnifiedBrain({
        symbol,
        snapshot: displaySnapshot,
        signal: selectedSignal,
        livePrice,
        settings: currentSettings,
        journal,
        radarItems,
        sessionRows: ifcaComparison?.sessionBreakdown,
        btcOrderflow: symbol === 'BTCUSD' ? btcOrderflow : null,
      }),
    [
      symbol,
      displaySnapshot,
      selectedSignal,
      livePrice,
      currentSettings,
      journal,
      radarItems,
      ifcaComparison,
      btcOrderflow,
    ],
  );

  const renderIntelligenceDesk = (isOverlayMode: boolean) => (
    <IntelligenceDesk
      open={deskOpen}
      onClose={() => setDeskOpen(false)}
      symbol={symbol}
      livePrice={livePrice}
      snapshot={displaySnapshot}
      backtest={backtest}
      signal={selectedSignal}
      onSelectSignal={handleSelectSignal}
      settings={currentSettings}
      onUpdateSettings={updateSettings}
      overlays={overlays}
      onToggleOverlay={toggleOverlay}
      onAutoFit={() => setAutoFitKey((k) => k + 1)}
      onJumpLatest={() => setJumpLatestKey((k) => k + 1)}
      onRefresh={() => void fetchMarketData(symbol, interval, lookbackBars, true)}
      onToggleFullscreen={handleToggleFullscreen}
      loading={loading}
      activeTab={tab}
      onNavigateTab={setTab}
      onSaveToJournal={handleSaveSignalToJournal}
      onToggleLang={() => setLang((prev) => (prev === 'ar' ? 'en' : 'ar'))}
      engineMode={engineMode}
      onToggleEngineMode={handleToggleEngineMode}
      ifcaCounts={ifcaCounts}
      btcOrderflow={symbol === 'BTCUSD' ? btcOrderflow : null}
      ifcaPersonalStats={ifcaPersonalStats}
      unifiedBrain={unifiedBrain}
      isOverlayMode={isOverlayMode}
      t={t}
      lang={lang}
    />
  );

  return (
    <div
      ref={shellRef}
      className={`flex flex-col bg-[var(--agq-bg)] text-[var(--agq-ink)] ${
        tab === 'terminal' ? 'h-dvh overflow-hidden' : 'min-h-dvh'
      }`}
    >
      {/* Single Compact Header: Maximizes Full-Screen Chart Height (hidden in chart fullscreen mode) */}
      {!(chartFullscreen && tab === 'terminal') && (
      <header className="sticky top-0 z-40 shrink-0 border-b border-[var(--agq-border)] bg-[var(--agq-bg)]/95 backdrop-blur">
        <div className="flex h-11.5 items-center justify-between gap-1.5 px-2.5 sm:px-3 md:h-13 md:px-4">
          {/* Brand Mark + Live Asset Quote */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 min-w-0" dir="ltr">
            <button
              type="button"
              onClick={() => setTab('terminal')}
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
                    dataset?.isLive ? 'bg-[var(--agq-bull)]' : 'bg-[var(--agq-gold)]'
                  }`}
                  title={dataset?.isLive ? (wsConnected ? t.wsLive : t.pollingLive) : t.offlineSnapshot}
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
                  onClick={() => setTab(item.key)}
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
                {/* Compact Timeframe Dropdown (< xl) */}
                <div ref={tfMenuRef} className="relative xl:hidden">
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
                              setInterval(iv);
                              setSelectedSignalId(null);
                              setFocusSignalTime(null);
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
                      onClick={() => {
                        setInterval(iv);
                        setSelectedSignalId(null);
                        setFocusSignalTime(null);
                      }}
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
                    onClick={() => setDeskOpen(true)}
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
                  onClick={() => {
                    setSymbol(s);
                    setSelectedSignalId(null);
                    setFocusSignalTime(null);
                  }}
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
              onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
              className="flex h-8 w-8 md:h-9 md:w-9 items-center justify-center rounded-lg sm:rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[var(--agq-ink)] hover:border-[var(--agq-gold)] cursor-pointer"
              aria-label={theme === 'light' ? (lang === 'ar' ? 'الوضع الليلي' : 'Dark Mode') : (lang === 'ar' ? 'الوضع النهاري' : 'Light Mode')}
              title={theme === 'light' ? (lang === 'ar' ? 'الوضع الليلي' : 'Dark Mode') : (lang === 'ar' ? 'الوضع النهاري' : 'Light Mode')}
            >
              {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>

            {/* Chart Fullscreen Toggle at the top of the chart */}
            {tab === 'terminal' && (
              <button
                type="button"
                onClick={handleToggleFullscreen}
                className="flex h-8 w-8 md:h-9 md:w-9 items-center justify-center rounded-lg sm:rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[var(--agq-ink)] hover:border-[var(--agq-gold)] cursor-pointer"
                aria-label={lang === 'ar' ? 'ملء الشاشة' : 'Fullscreen'}
                title={lang === 'ar' ? 'ملء الشاشة للشارت' : 'Chart Fullscreen'}
              >
                <Maximize2 className="h-4 w-4" />
              </button>
            )}

            {/* Single Unified Intelligence Desk Button (all pages, language, layers, risk) */}
            <button
              type="button"
              onClick={() => setDeskOpen((v) => !v)}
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
      )}

      {/* Main Content */}
      <main className={`flex flex-1 flex-col ${tab === 'terminal' ? 'min-h-0 overflow-hidden' : ''}`}>
        {tab === 'terminal' && (
          <div className="flex h-full min-h-0 flex-1 flex-col">
            {dataset?.warning && (
              <div className="shrink-0 border-b border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] px-4 py-1 text-[11px] text-[var(--agq-gold)]">
                {dataset.warning}
              </div>
            )}
            {errorMsg && (
              <div className="shrink-0 border-b border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)] px-4 py-1.5 text-xs text-[var(--agq-bear)]">
                {errorMsg}
              </div>
            )}

            {/* True Full-Screen Chart + Docked/Sheet Intelligence Desk */}
            <div className="relative flex min-h-0 flex-1 w-full flex-col lg:flex-row">
              <div className="relative flex-1 min-h-0 w-full">
                {loading && !dataset ? (
                  <div className="flex h-full items-center justify-center text-xs text-[var(--agq-muted)]">
                    {t.loadingMarket}
                  </div>
                ) : (
                  <TradingChart
                    snapshot={displaySnapshot}
                    liveTick={liveTick}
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
                    livePrice={livePrice}
                    isLiveFeed={Boolean(dataset?.isLive)}
                    engineMode={engineMode}
                    onToggleEngineMode={handleToggleEngineMode}
                    ifcaCounts={ifcaCounts}
                  />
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
              </div>

              {renderIntelligenceDesk(false)}
            </div>
          </div>
        )}

        {tab === 'radar' && (
          <RadarView
            opportunities={radarItems}
            scanning={radarScanning}
            soundEnabled={soundAlerts}
            onToggleSound={() => setSoundAlerts((v) => !v)}
            onScan={() => void runRadarScan()}
            onOpenChart={handleOpenFromRadar}
            t={t}
            lang={lang}
          />
        )}

        {tab === 'backtest' && (
          <BacktestView
            symbol={symbol}
            interval={interval}
            lookbackBars={lookbackBars}
            onChangeLookback={setLookbackBars}
            onChangeSymbol={setSymbol}
            onChangeInterval={setInterval}
            settings={currentSettings}
            onUpdateSettings={updateSettings}
            snapshot={snapshot}
            result={backtest}
            savedReports={savedReports}
            optimizerResults={optimizerResults}
            optimizing={optimizing}
            onRunOptimizer={handleRunOptimizer}
            onApplyCandidate={(c) =>
              updateSettings({
                minPosterior: c.minPosterior,
                atrStopBuffer: c.atrStopBuffer,
                targetTp: c.targetTp,
              })
            }
            onSaveReport={(rep) => setSavedReports((prev) => [rep, ...prev])}
            onDeleteReport={(id) => setSavedReports((prev) => prev.filter((r) => r.id !== id))}
            onRunRefresh={() => void fetchMarketData(symbol, interval, lookbackBars, true)}
            journal={journal}
            loading={loading}
            t={t}
            lang={lang}
          />
        )}

        {tab === 'journal' && (
          <JournalView
            entries={journal}
            onAdd={(entry) => setJournal((prev) => [entry, ...prev])}
            onUpdate={(id, patch) =>
              setJournal((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)))
            }
            onDelete={(id) => setJournal((prev) => prev.filter((e) => e.id !== id))}
            onImport={(imported) => setJournal(imported)}
            t={t}
          />
        )}
      </main>

      {/* Unified Intelligence Desk as overlay when navigating away from Terminal */}
      {tab !== 'terminal' && renderIntelligenceDesk(true)}
    </div>
  );
}
