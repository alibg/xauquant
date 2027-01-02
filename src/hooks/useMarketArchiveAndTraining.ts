import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { recordNonFatal } from '../lib/safeError';
import { getHigherTimeframes, getCrossScaleFetchTimeframes, buildMTFContext, summarizeHigherTimeframe } from '../quant/mtf';
import {
  CORE_TRAINING_TIMEFRAMES,
  DEEP_LOOKBACK_BARS,
  DEEP_READY_THRESHOLD,
  FAST_LOOKBACK_BARS,
  type ArchivedTimeframeSummary,
} from '../quant/trainingStatus';
import type { Candle, Language, MarketDataset, MarketSymbol, MTFContext, Timeframe } from '../quant/types';
import {
  getFeedFamily,
  listArchivedSeriesSummary,
  readArchivedSeries,
  upsertArchivedSeries,
} from '../services/historicalArchive';
import { fetchBrowserLiveDataset } from '../services/marketClient';
import { readJsonStorage, STORAGE_KEYS, writeJsonStorage } from '../lib/storage';

export type DeepTrainStatus = 'idle' | 'training' | 'batch' | 'ready' | 'partial' | 'error';

export interface DeepBatchProgress {
  done: number;
  total: number;
  currentTf: Timeframe | null;
}

interface UseMarketArchiveAndTrainingParams {
  symbol: MarketSymbol;
  interval: Timeframe;
  lookbackBars: number;
  lang: Language;
  resetLiveTickRef: MutableRefObject<() => void>;
  setDatasetIsFallbackRef: MutableRefObject<(isFallback: boolean) => void>;
}

export function useMarketArchiveAndTraining({
  symbol,
  interval,
  lookbackBars,
  lang,
  resetLiveTickRef,
  setDatasetIsFallbackRef,
}: UseMarketArchiveAndTrainingParams) {
  const [autoDeepTrain, setAutoDeepTrain] = useState<boolean>(() =>
    readJsonStorage<boolean>(STORAGE_KEYS.autoDeepTrain, true) !== false,
  );
  const [deepTrainStatus, setDeepTrainStatus] = useState<DeepTrainStatus>('idle');
  const [deepLastTrainedAt, setDeepLastTrainedAt] = useState<string | null>(null);
  const [deepBatchProgress, setDeepBatchProgress] = useState<DeepBatchProgress | null>(null);
  const [deepLastError, setDeepLastError] = useState<string | null>(null);
  const [archiveSummaries, setArchiveSummaries] = useState<ArchivedTimeframeSummary[]>([]);

  const [mtfContext, setMtfContext] = useState<MTFContext | null>(null);
  const [htfCandles, setHtfCandles] = useState<Partial<Record<Timeframe, Candle[]>>>({});

  const [dataset, setDataset] = useState<MarketDataset | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchSeqRef = useRef<number>(0);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const clientMarketCacheRef = useRef<Map<string, { dataset: MarketDataset; cachedAt: number }>>(new Map());
  const clientHtfCacheRef = useRef<Map<string, { candles: Candle[]; cachedAt: number }>>(new Map());
  const deepAttemptedAtRef = useRef<Map<string, number>>(new Map());
  const deepAbortRef = useRef<AbortController | null>(null);
  const deepBusyRef = useRef<boolean>(false);
  const activeIntervalRef = useRef<Timeframe>(interval);
  activeIntervalRef.current = interval;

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
        setDatasetIsFallbackRef.current(Boolean(cachedPrimary.dataset.isFallback));
        setDataset(cachedPrimary.dataset);
        applyHtfFromCacheOrFetch(cachedPrimary.dataset, []);
        setErrorMsg(null);
        resetLiveTickRef.current();
        if (now - cachedPrimary.cachedAt < freshPrimaryMs) {
          setLoading(false);
          return;
        }
        showSpinner = false;
      }

      if (showSpinner) setLoading(true);
      setErrorMsg(null);
      if (!hasInstantCache) {
        resetLiveTickRef.current();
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
              setDatasetIsFallbackRef.current(true);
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

        setDatasetIsFallbackRef.current(Boolean(data.isFallback));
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
          setDatasetIsFallbackRef.current(true);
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
    [refreshArchiveSummaries, resetLiveTickRef, setDatasetIsFallbackRef],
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
          setDatasetIsFallbackRef.current(false);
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
    [symbol, lang, fetchAndArchiveDeepSeries, refreshArchiveSummaries, setDatasetIsFallbackRef],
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
            setDatasetIsFallbackRef.current(false);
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
  }, [symbol, lang, fetchAndArchiveDeepSeries, refreshArchiveSummaries, setDatasetIsFallbackRef]);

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

  return {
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
  };
}
