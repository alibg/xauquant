import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeAutoBacktestSuite,
  parseDukascopyTickFile,
  verifyTradesWithSubBars,
  verifyTradesWithTicks,
  type AutoBacktestSuiteReport,
  type IntrabarVerificationReport,
  type TickPoint,
} from '../quant/precisionBacktest';
import { recordNonFatal } from '../lib/safeError';
import { formatTrainingSpan, type TrainingSpan } from '../quant/trainingStatus';
import { getFeedFamily, readArchivedSeries, upsertArchivedSeries } from '../services/historicalArchive';
import type { BacktestResult, Candle, EngineSettings, MarketDataset, MarketSymbol, Timeframe } from '../quant/types';

interface UseAutoTickBacktestOptions {
  symbol: MarketSymbol;
  interval: Timeframe;
  backtest: BacktestResult | null;
  settings: EngineSettings;
  enabled?: boolean;
}

export interface AutoTickBacktestState {
  subBarLoading: boolean;
  subBarSource: string | null;
  subBarCount: number;
  subBarSpan: TrainingSpan;
  lastSyncedAt: string | null;
  suite: AutoBacktestSuiteReport;
  intrabarReport: IntrabarVerificationReport | null;
  tickFileName: string | null;
  tickReport: IntrabarVerificationReport | null;
  tickError: string | null;
  refreshSubBars: () => void;
  importTickFile: (file: File) => Promise<void>;
  clearTickFile: () => void;
}

const SUBBAR_REFRESH_COOLDOWN_MS = 5 * 60_000;

export function useAutoTickBacktest({
  symbol,
  interval,
  backtest,
  settings,
  enabled = true,
}: UseAutoTickBacktestOptions): AutoTickBacktestState {
  const [subBars, setSubBars] = useState<Candle[]>([]);
  const [subBarSource, setSubBarSource] = useState<string | null>(null);
  const [subBarLoading, setSubBarLoading] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const [importedTicks, setImportedTicks] = useState<TickPoint[]>([]);
  const [tickFileName, setTickFileName] = useState<string | null>(null);
  const [tickError, setTickError] = useState<string | null>(null);

  const lastFetchAtRef = useRef<number>(0);
  const abortRef = useRef<AbortController | null>(null);
  const busyRef = useRef<boolean>(false);

  const fetchSubBars = useCallback(
    async (force = false) => {
      if (!enabled || busyRef.current) return;
      if (!force && Date.now() - lastFetchAtRef.current < SUBBAR_REFRESH_COOLDOWN_MS) return;

      busyRef.current = true;
      lastFetchAtRef.current = Date.now();
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setSubBarLoading(true);

      try {
        // Hydrate quickly from local IndexedDB 1m archive first
        const cached = await readArchivedSeries(symbol, '1m');
        if (cached && cached.candles.length >= 20 && !controller.signal.aborted) {
          setSubBars(cached.candles);
          setSubBarSource(cached.source);
          setLastSyncedAt(cached.updatedAt);
        }

        const res = await fetch(
          `/api/market/candles?symbol=${encodeURIComponent(symbol)}&interval=1m&limit=10000`,
          { signal: controller.signal },
        );
        const ct = res.headers.get('content-type') ?? '';
        if (res.ok && ct.includes('application/json')) {
          const json = (await res.json()) as MarketDataset;
          if (!json.isFallback && json.candles?.length >= 20 && !controller.signal.aborted) {
            const merged = await upsertArchivedSeries({
              symbol,
              interval: '1m',
              incoming: json.candles,
              source: json.source,
              fetchedAt: json.fetchedAt,
            });
            if (!controller.signal.aborted) {
              const useMerged =
                merged &&
                getFeedFamily(merged.source) === getFeedFamily(json.source) &&
                merged.candles.length > json.candles.length;
              const finalBars = useMerged ? merged.candles : json.candles;
              setSubBars(finalBars);
              setSubBarSource(useMerged ? merged.source : json.source);
              setLastSyncedAt(json.fetchedAt);
            }
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          recordNonFatal('useAutoTickBacktest:fetch1m', err);
        }
      } finally {
        busyRef.current = false;
        setSubBarLoading(false);
      }
    },
    [symbol, enabled],
  );

  useEffect(() => {
    if (!enabled) return;
    const bootTimer = window.setTimeout(() => {
      void fetchSubBars(false);
    }, 3_200);
    const pollTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void fetchSubBars(false);
    }, SUBBAR_REFRESH_COOLDOWN_MS);
    return () => {
      window.clearTimeout(bootTimer);
      window.clearInterval(pollTimer);
      abortRef.current?.abort();
    };
  }, [enabled, fetchSubBars]);

  const importTickFile = useCallback(async (file: File) => {
    setTickError(null);
    if (file.size > 40 * 1024 * 1024) {
      setTickError('حجم الملف كبير جداً (الحد الأقصى 40MB).');
      return;
    }
    try {
      const text = await file.text();
      const parsed = parseDukascopyTickFile(text);
      if (parsed.length < 10) {
        setTickError('لم يتم العثور على تيكات Ask/Bid صالحة داخل الملف.');
        return;
      }
      setImportedTicks(parsed);
      setTickFileName(file.name);
    } catch (err) {
      recordNonFatal('useAutoTickBacktest:importTickFile', err);
      setTickError('تعذّر قراءة ملف التيكات.');
    }
  }, []);

  const clearTickFile = useCallback(() => {
    setImportedTicks([]);
    setTickFileName(null);
    setTickError(null);
  }, []);

  const suite = useMemo(
    () => computeAutoBacktestSuite(backtest, settings),
    [backtest, settings],
  );

  const intrabarReport = useMemo(() => {
    if (!backtest || backtest.trades.length === 0 || subBars.length < 20) return null;
    if (interval === '1m') return null; // Already at 1m resolution
    return verifyTradesWithSubBars({
      trades: backtest.trades,
      subBars,
      interval,
      settings,
    });
  }, [backtest, subBars, interval, settings]);

  const tickReport = useMemo(() => {
    if (!backtest || backtest.trades.length === 0 || importedTicks.length < 10) return null;
    return verifyTradesWithTicks({
      trades: backtest.trades,
      ticks: importedTicks,
      settings,
    });
  }, [backtest, importedTicks, settings]);

  const subBarSpan = useMemo(() => formatTrainingSpan(subBars), [subBars]);

  return {
    subBarLoading,
    subBarSource,
    subBarCount: subBars.length,
    subBarSpan,
    lastSyncedAt,
    suite,
    intrabarReport,
    tickFileName,
    tickReport,
    tickError,
    refreshSubBars: () => void fetchSubBars(true),
    importTickFile,
    clearTickFile,
  };
}
