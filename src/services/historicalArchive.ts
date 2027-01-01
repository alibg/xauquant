import { evaluateDataQuality, sanitizeAndNormalizeCandles, type DataQualityReport } from '../quant/dataQuality';
import { recordNonFatal } from '../lib/safeError';
import type { Candle, MarketSymbol, Timeframe } from '../quant/types';

export const ARCHIVE_VERSION = '2.7.0';
const DB_NAME = 'agq_historical_archive_v27';
const STORE_NAME = 'candles_series';
const MAX_BARS_PER_SERIES = 4000;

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
  const merged = mergeArchiveCandles(prev?.candles ?? [], incoming, MAX_BARS_PER_SERIES);
  const updatedAt = params.fetchedAt ?? new Date().toISOString();
  const quality = evaluateDataQuality({
    candles: merged,
    interval,
    source,
    fetchedAt: updatedAt,
    isLive: false,
    isFallback: false,
  });

  const record: ArchiveSeriesRecord = {
    key,
    symbol,
    interval,
    source,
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
  deepThreshold = 3600,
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
