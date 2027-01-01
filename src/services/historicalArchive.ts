import { evaluateDataQuality, sanitizeAndNormalizeCandles, type DataQualityReport } from '../quant/dataQuality';
import { recordNonFatal } from '../lib/safeError';
import type { Candle, MarketSymbol, Timeframe } from '../quant/types';

export const ARCHIVE_VERSION = '2.7.0';
const DB_NAME = 'agq_historical_archive_v27';
const STORE_NAME = 'candles_series';
export const MAX_BARS_PER_SERIES = 10000;
export const MAX_SUBBAR_1M_SERIES = 24000;

export interface ArchiveSeriesRecord {
  key: string;
  symbol: MarketSymbol;
  interval: Timeframe;
  source: string;
  updatedAt: string;
  candles: Candle[];
  quality: DataQualityReport;
}

const memoryFallback = new Map<string, ArchiveSeriesRecord>();

function makeKey(symbol: MarketSymbol, interval: Timeframe): string {
  return `${symbol}:${interval}`;
}

function openArchiveDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (err) {
      recordNonFatal('historicalArchive:openDb', err);
      resolve(null);
    }
  });
}

/**
 * Pure incremental merge utility (deterministic, testable outside the browser).
 * Rejects invalid OHLC, deduplicates by UTC timestamp, sorts chronologically, never invents missing bars.
 */
export function mergeArchiveCandles(
  existing: Candle[],
  incoming: Candle[],
  maxBars = MAX_BARS_PER_SERIES,
): Candle[] {
  const combined = [...existing, ...incoming];
  const { candles } = sanitizeAndNormalizeCandles(combined);
  if (candles.length <= maxBars) return candles;
  return candles.slice(-maxBars);
}

export async function readArchivedSeries(
  symbol: MarketSymbol,
  interval: Timeframe,
): Promise<ArchiveSeriesRecord | null> {
  const key = makeKey(symbol, interval);
  const db = await openArchiveDb();
  if (!db) {
    return memoryFallback.get(key) ?? null;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as ArchiveSeriesRecord | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(memoryFallback.get(key) ?? null);
      };
    } catch (err) {
      recordNonFatal(`historicalArchive:read:${key}`, err);
      db.close();
      resolve(memoryFallback.get(key) ?? null);
    }
  });
}

export type ArchiveFeedFamily = 'XAUUSD_SPOT' | 'XAUUSD_FUTURES' | 'CRYPTO_PROXY' | 'UNKNOWN';

export function getFeedFamily(source: string | null | undefined): ArchiveFeedFamily {
  const s = String(source ?? '').toLowerCase();
  if (!s) return 'UNKNOWN';
  if (s.includes('paxg') || s.includes('xaut') || s.includes('binance') || s.includes('okx') || s.includes('bybit')) {
    return 'CRYPTO_PROXY';
  }
  if (s.includes('deriv') || s.includes('twelve data') || s.includes('twelvedata') || s.includes('biquote') || s.includes('gold-api')) {
    return 'XAUUSD_SPOT';
  }
  if (s.includes('gc=f') || s.includes('comex') || s.includes('yahoo')) {
    return 'XAUUSD_FUTURES';
  }
  return 'UNKNOWN';
}

export function getFeedPriority(family: ArchiveFeedFamily): number {
  switch (family) {
    case 'XAUUSD_SPOT':
      return 3;
    case 'XAUUSD_FUTURES':
      return 2;
    case 'CRYPTO_PROXY':
      return 1;
    default:
      return 0;
  }
}

export function resolveArchiveMerge(params: {
  existingCandles: Candle[];
  existingSource: string | null;
  incomingCandles: Candle[];
  incomingSource: string;
  maxBars?: number;
}): { action: 'MERGE' | 'REPLACE' | 'SKIP'; candles: Candle[]; source: string; family: ArchiveFeedFamily } {
  const maxBars = params.maxBars ?? MAX_BARS_PER_SERIES;
  const incomingClean = sanitizeAndNormalizeCandles(params.incomingCandles).candles;
  const incomingFamily = getFeedFamily(params.incomingSource);

  if (!params.existingCandles.length || !params.existingSource) {
    return {
      action: 'REPLACE',
      candles: incomingClean.slice(-maxBars),
      source: params.incomingSource,
      family: incomingFamily,
    };
  }

  const existingFamily = getFeedFamily(params.existingSource);
  // Same family: safe incremental merge without ever shrinking history
  if (existingFamily === incomingFamily || existingFamily === 'UNKNOWN') {
    return {
      action: 'MERGE',
      candles: mergeArchiveCandles(params.existingCandles, incomingClean, maxBars),
      source: params.incomingSource,
      family: incomingFamily === 'UNKNOWN' ? existingFamily : incomingFamily,
    };
  }

  // Different families: never blend crypto proxy candles into spot/futures history
  const inPrio = getFeedPriority(incomingFamily);
  const exPrio = getFeedPriority(existingFamily);
  if (inPrio > exPrio && incomingClean.length >= 120) {
    return {
      action: 'REPLACE',
      candles: incomingClean.slice(-maxBars),
      source: params.incomingSource,
      family: incomingFamily,
    };
  }

  // Lower-priority temporary fallback must not overwrite or poison a cleaner archive
  return {
    action: 'SKIP',
    candles: params.existingCandles,
    source: params.existingSource,
    family: existingFamily,
  };
}

export async function upsertArchivedSeries(params: {
  symbol: MarketSymbol;
  interval: Timeframe;
  incoming: Candle[];
  source: string;
  fetchedAt?: string;
}): Promise<ArchiveSeriesRecord | null> {
  const { symbol, interval, incoming, source } = params;
  if (!incoming || incoming.length === 0) return null;

  const key = makeKey(symbol, interval);
  const prev = await readArchivedSeries(symbol, interval);
  const maxBarsForInterval = interval === '1m' ? MAX_SUBBAR_1M_SERIES : MAX_BARS_PER_SERIES;
  const decision = resolveArchiveMerge({
    existingCandles: prev?.candles ?? [],
    existingSource: prev?.source ?? null,
    incomingCandles: incoming,
    incomingSource: source,
    maxBars: maxBarsForInterval,
  });

  if (decision.action === 'SKIP') {
    return prev;
  }

  const merged = decision.candles;
  const updatedAt = params.fetchedAt ?? new Date().toISOString();
  const quality = evaluateDataQuality({
    candles: merged,
    interval,
    source: decision.source,
    fetchedAt: updatedAt,
    isLive: false,
    isFallback: false,
  });

  const record: ArchiveSeriesRecord = {
    key,
    symbol,
    interval,
    source: decision.source,
    updatedAt,
    candles: merged,
    quality: {
      ...quality,
      status: 'HISTORICAL_ONLY',
    },
  };

  memoryFallback.set(key, record);
  const db = await openArchiveDb();
  if (!db) return record;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve(record);
      };
      tx.onerror = () => {
        db.close();
        resolve(record);
      };
    } catch (err) {
      recordNonFatal(`historicalArchive:write:${key}`, err);
      db.close();
      resolve(record);
    }
  });
}

export async function listArchivedSeriesSummary(
  symbol: MarketSymbol,
  timeframes: Timeframe[],
  deepThreshold = 9000,
): Promise<Array<{ interval: Timeframe; barCount: number; updatedAt: string | null; source: string | null; isDeep: boolean }>> {
  const results = await Promise.all(
    timeframes.map(async (interval) => {
      const rec = await readArchivedSeries(symbol, interval);
      const barCount = rec?.candles.length ?? 0;
      return {
        interval,
        barCount,
        updatedAt: rec?.updatedAt ?? null,
        source: rec?.source ?? null,
        isDeep: barCount >= deepThreshold,
      };
    }),
  );
  return results;
}
