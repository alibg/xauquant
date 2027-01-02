import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeAutoBacktestSuite,
  DEFAULT_LOCAL_DUKASCOPY_FEED,
  parseDukascopyTickFile,
  resolveDukascopyFeedUrl,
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
  remoteFeedInput: string;
  remoteFeedUrl: string | null;
  remoteFeedLoading: boolean;
  remoteFeedSource: string | null;
  remoteFeedUpdatedAt: string | null;
  remoteFeedError: string | null;
  refreshSubBars: () => void;
  importTickFile: (file: File) => Promise<void>;
  clearTickFile: () => void;
  saveRemoteFeed: (input: string) => void;
  syncRemoteFeed: () => void;
  clearRemoteFeed: () => void;
}

const SUBBAR_REFRESH_COOLDOWN_MS = 5 * 60_000;
const REMOTE_FEED_COOLDOWN_MS = 30 * 60_000;
const DUKASCOPY_FEED_STORAGE_KEY = 'agq_dukascopy_github_feed_v1';
const DUKASCOPY_CACHE_NAME = 'agq-dukascopy-ticks-v1';

const ENV_DUKASCOPY_FEED = String(
  (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_DUKASCOPY_FEED_URL ?? '',
).trim();

function readSavedFeedInput(): string {
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(DUKASCOPY_FEED_STORAGE_KEY) : null;
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // ignore storage errors
  }
  return ENV_DUKASCOPY_FEED;
}

function writeSavedFeedInput(value: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (value.trim()) localStorage.setItem(DUKASCOPY_FEED_STORAGE_KEY, value.trim());
    else localStorage.removeItem(DUKASCOPY_FEED_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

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

  const [manualTicks, setManualTicks] = useState<TickPoint[]>([]);
  const [tickFileName, setTickFileName] = useState<string | null>(null);
  const [tickError, setTickError] = useState<string | null>(null);

  const [remoteFeedInput, setRemoteFeedInput] = useState<string>(() => readSavedFeedInput());
  const [remoteTicks, setRemoteTicks] = useState<TickPoint[]>([]);
  const [remoteFeedLoading, setRemoteFeedLoading] = useState<boolean>(false);
  const [remoteFeedSource, setRemoteFeedSource] = useState<string | null>(null);
  const [remoteFeedUpdatedAt, setRemoteFeedUpdatedAt] = useState<string | null>(null);
  const [remoteFeedError, setRemoteFeedError] = useState<string | null>(null);

  const lastFetchAtRef = useRef<number>(0);
  const abortRef = useRef<AbortController | null>(null);
  const busyRef = useRef<boolean>(false);

  const lastRemoteFetchAtRef = useRef<number>(0);
  const remoteAbortRef = useRef<AbortController | null>(null);
  const remoteBusyRef = useRef<boolean>(false);

  const remoteFeedUrl = useMemo(
    () => resolveDukascopyFeedUrl(remoteFeedInput),
    [remoteFeedInput],
  );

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

  const fetchRemoteDukascopyFeed = useCallback(
    async (explicitInput?: string, force = false) => {
      if (!enabled || (remoteBusyRef.current && !force)) return;
      const targetInput = explicitInput !== undefined ? explicitInput.trim() : remoteFeedInput.trim();
      const isCustom = Boolean(targetInput);
      const targetUrl = isCustom ? resolveDukascopyFeedUrl(targetInput) : DEFAULT_LOCAL_DUKASCOPY_FEED;

      if (!targetUrl) {
        setRemoteFeedError('الرابط غير مدعوم — أدخل owner/repo أو رابط raw.githubusercontent.com');
        return;
      }
      if (!force && Date.now() - lastRemoteFetchAtRef.current < REMOTE_FEED_COOLDOWN_MS) return;

      remoteBusyRef.current = true;
      lastRemoteFetchAtRef.current = Date.now();
      remoteAbortRef.current?.abort();
      const controller = new AbortController();
      remoteAbortRef.current = controller;

      if (isCustom) {
        setRemoteFeedLoading(true);
        setRemoteFeedError(null);
      }

      try {
        // Hydrate instantly from browser Cache Storage while checking upstream when stale/forced
        if (!force && typeof caches !== 'undefined') {
          try {
            const cache = await caches.open(DUKASCOPY_CACHE_NAME);
            const cachedRes = await cache.match(targetUrl);
            if (cachedRes) {
              const cachedText = await cachedRes.text();
              const cachedParsed = parseDukascopyTickFile(cachedText);
              if (cachedParsed.length >= 10 && !controller.signal.aborted) {
                let cachedGen: string | null = null;
                if (cachedText.trimStart().startsWith('{')) {
                  try {
                    const meta = JSON.parse(cachedText) as { generatedAt?: string };
                    if (typeof meta?.generatedAt === 'string') cachedGen = meta.generatedAt;
                  } catch {
                    // ignore
                  }
                }
                setRemoteTicks(cachedParsed);
                setRemoteFeedSource(
                  isCustom ? `GitHub Auto (${targetInput})` : 'Dukascopy Auto (Local Repo)',
                );
                setRemoteFeedUpdatedAt(cachedGen);
              }
            }
          } catch {
            // ignore Cache Storage errors in restricted contexts
          }
        }

        const res = await fetch(targetUrl, {
          signal: controller.signal,
          cache: force ? 'no-cache' : 'default',
        });
        if (!res.ok) {
          if (isCustom && !controller.signal.aborted) {
            let msg =
              res.status === 404
                ? 'ملف التيكات غير موجود بعد — انتظر دقيقة بعد الدفع لـ GitHub أو شغّل Actions ثم اضغط مزامنة.'
                : `تعذّر جلب ملف التيكات (${res.status}).`;
            const repoMatch = targetInput.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:@.*)?$/);
            if (res.status === 404 && repoMatch) {
              try {
                const apiRes = await fetch(
                  `https://api.github.com/repos/${repoMatch[1]}/${repoMatch[2].replace(/\.git$/i, '')}/actions/runs?per_page=1`,
                  { signal: controller.signal },
                );
                if (apiRes.ok) {
                  const apiJson = (await apiRes.json()) as {
                    workflow_runs?: Array<{ status?: string; conclusion?: string }>;
                  };
                  const latestRun = apiJson.workflow_runs?.[0];
                  if (latestRun?.status === 'queued' || latestRun?.status === 'in_progress') {
                    msg = 'جاري سحب التيكات الآن على GitHub Actions — انتظر ~60 ثانية ثم اضغط مزامنة.';
                  } else if (latestRun?.conclusion === 'failure') {
                    msg = 'فشل تشغيل Workflow على GitHub — ادفع التحديث الأخير لـ GitHub ليعمل تلقائياً.';
                  }
                }
              } catch {
                // ignore secondary diagnostic fetch error
              }
            }
            if (!controller.signal.aborted) setRemoteFeedError(msg);
          }
          return;
        }
        const ct = res.headers.get('content-type') ?? '';
        const text = await res.text();
        if (controller.signal.aborted) return;

        // Ignore HTML SPA fallbacks quietly when probing default local path
        if (!ct.includes('json') && !ct.includes('csv') && !ct.includes('text/plain')) {
          if (text.trimStart().startsWith('<')) return;
        }
        if (text.length > 35 * 1024 * 1024) {
          if (isCustom) setRemoteFeedError('ملف GitHub أكبر من الحد المسموح (35MB).');
          return;
        }

        const parsed = parseDukascopyTickFile(text);
        if (parsed.length < 10) {
          if (isCustom) setRemoteFeedError('لم يتم العثور على تيكات Bid/Ask صالحة في الملف.');
          return;
        }

        if (typeof caches !== 'undefined') {
          try {
            const cache = await caches.open(DUKASCOPY_CACHE_NAME);
            await cache.put(
              targetUrl,
              new Response(text, {
                headers: { 'Content-Type': ct || 'application/json' },
              }),
            );
          } catch {
            // ignore Cache Storage errors
          }
        }

        let generatedAt: string | null = null;
        if (text.trimStart().startsWith('{')) {
          try {
            const meta = JSON.parse(text) as { generatedAt?: string };
            if (typeof meta?.generatedAt === 'string') generatedAt = meta.generatedAt;
          } catch {
            // ignore metadata parse
          }
        }

        setRemoteTicks(parsed);
        setRemoteFeedSource(
          isCustom ? `GitHub Auto (${targetInput})` : 'Dukascopy Auto (Local Repo)',
        );
        setRemoteFeedUpdatedAt(generatedAt ?? new Date().toISOString());
        setRemoteFeedError(null);
      } catch (err) {
        if (!controller.signal.aborted && isCustom) {
          recordNonFatal('useAutoTickBacktest:fetchRemoteFeed', err);
          setRemoteFeedError('تعذّر الاتصال بمصدر تيكات GitHub.');
        }
      } finally {
        remoteBusyRef.current = false;
        setRemoteFeedLoading(false);
      }
    },
    [enabled, remoteFeedInput],
  );

  useEffect(() => {
    if (!enabled) return;
    const bootTimer = window.setTimeout(() => {
      void fetchSubBars(false);
    }, 3_200);
    const remoteBootTimer = window.setTimeout(() => {
      void fetchRemoteDukascopyFeed(undefined, false);
    }, 4_400);
    const pollTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void fetchSubBars(false);
      void fetchRemoteDukascopyFeed(undefined, false);
    }, SUBBAR_REFRESH_COOLDOWN_MS);
    return () => {
      window.clearTimeout(bootTimer);
      window.clearTimeout(remoteBootTimer);
      window.clearInterval(pollTimer);
      abortRef.current?.abort();
      remoteAbortRef.current?.abort();
    };
  }, [enabled, fetchSubBars, fetchRemoteDukascopyFeed]);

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
      setManualTicks(parsed);
      setTickFileName(file.name);
    } catch (err) {
      recordNonFatal('useAutoTickBacktest:importTickFile', err);
      setTickError('تعذّر قراءة ملف التيكات.');
    }
  }, []);

  const clearTickFile = useCallback(() => {
    setManualTicks([]);
    setTickFileName(null);
    setTickError(null);
  }, []);

  const saveRemoteFeed = useCallback(
    (input: string) => {
      const clean = input.trim();
      if (!clean) {
        writeSavedFeedInput('');
        setRemoteFeedInput('');
        setRemoteTicks([]);
        setRemoteFeedSource(null);
        setRemoteFeedUpdatedAt(null);
        setRemoteFeedError(null);
        return;
      }
      const resolved = resolveDukascopyFeedUrl(clean);
      if (!resolved) {
        setRemoteFeedError('الرابط غير مدعوم — أدخل owner/repo أو رابط raw.githubusercontent.com');
        return;
      }
      writeSavedFeedInput(clean);
      setRemoteFeedInput(clean);
      setRemoteFeedError(null);
      void fetchRemoteDukascopyFeed(clean, true);
    },
    [fetchRemoteDukascopyFeed],
  );

  const clearRemoteFeed = useCallback(() => {
    remoteAbortRef.current?.abort();
    writeSavedFeedInput('');
    setRemoteFeedInput('');
    setRemoteTicks([]);
    setRemoteFeedSource(null);
    setRemoteFeedUpdatedAt(null);
    setRemoteFeedError(null);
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

  const activeTicks = manualTicks.length >= 10 ? manualTicks : remoteTicks;

  const tickReport = useMemo(() => {
    if (!backtest || backtest.trades.length === 0 || activeTicks.length < 10) return null;
    return verifyTradesWithTicks({
      trades: backtest.trades,
      ticks: activeTicks,
      settings,
    });
  }, [backtest, activeTicks, settings]);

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
    remoteFeedInput,
    remoteFeedUrl,
    remoteFeedLoading,
    remoteFeedSource,
    remoteFeedUpdatedAt,
    remoteFeedError,
    refreshSubBars: () => void fetchSubBars(true),
    importTickFile,
    clearTickFile,
    saveRemoteFeed,
    syncRemoteFeed: () => void fetchRemoteDukascopyFeed(undefined, true),
    clearRemoteFeed,
  };
}
