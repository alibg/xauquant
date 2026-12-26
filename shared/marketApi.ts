export type SymbolKey = 'XAUUSD' | 'BTCUSD';
export type IntervalKey = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

export interface RawCandle {
  time: number; // Unix seconds UTC
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface CandlesPayload {
  symbol: SymbolKey;
  interval: IntervalKey;
  candles: RawCandle[];
  source: string;
  spotPrice: number | null;
  basisCalibrated: boolean;
  isLive: boolean;
  isFallback: boolean;
  change24hPct: number;
  fetchedAt: string;
  warning?: string;
}

export interface QuotePayload {
  symbol: SymbolKey;
  price: number;
  source: string;
  isLive: boolean;
  fetchedAt: string;
}

export interface MarketApiKeys {
  twelveDataApiKey?: string;
}

interface CacheEntry<T> {
  expiresAt: number;
  data: T;
}

const VALID_SYMBOLS = new Set<SymbolKey>(['XAUUSD', 'BTCUSD']);
const VALID_INTERVALS = new Set<IntervalKey>(['1m', '5m', '15m', '1h', '4h', '1d']);

const candlesCache = new Map<string, CacheEntry<CandlesPayload>>();
const quoteCache = new Map<string, CacheEntry<QuotePayload>>();
const inFlightCandles = new Map<string, Promise<{ status: number; body: CandlesPayload | { error: string }; cacheSeconds: number }>>();
const inFlightQuotes = new Map<string, Promise<{ status: number; body: QuotePayload | { symbol?: SymbolKey; isLive?: boolean; error: string }; cacheSeconds: number }>>();

function pruneCache<T>(cache: Map<string, CacheEntry<T>>, maxEntries = 60): void {
  const now = Date.now();
  for (const [k, v] of cache) {
    if (v.expiresAt <= now) cache.delete(k);
  }
  while (cache.size > maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

const INTERVAL_SECONDS: Record<IntervalKey, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
};

const COINBASE_GRANULARITY: Partial<Record<IntervalKey, number>> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '1d': 86400,
};

const YAHOO_CONFIG: Record<IntervalKey, { interval: string; range: string; aggregate4h?: boolean }> = {
  '1m': { interval: '1m', range: '7d' },
  '5m': { interval: '5m', range: '1mo' },
  '15m': { interval: '15m', range: '60d' },
  '1h': { interval: '60m', range: '6mo' },
  '4h': { interval: '60m', range: '1y', aggregate4h: true },
  '1d': { interval: '1d', range: '5y' },
};

const TWELVEDATA_INTERVAL: Record<IntervalKey, string> = {
  '1m': '1min',
  '5m': '5min',
  '15m': '15min',
  '1h': '1h',
  '4h': '4h',
  '1d': '1day',
};

function normalizeApiKey(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed.length >= 8 ? trimmed : null;
}

function parseTwelveDataTimestamp(datetime: string): number {
  const iso = datetime.includes(' ')
    ? `${datetime.replace(' ', 'T')}Z`
    : `${datetime}T00:00:00Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : NaN;
}

async function fetchTwelveDataCandles(
  symbol: SymbolKey,
  interval: IntervalKey,
  limit: number,
  apiKey: string,
): Promise<{ candles: RawCandle[]; source: string }> {
  const tdSymbol = symbol === 'XAUUSD' ? 'XAU/USD' : 'BTC/USD';
  const tdInterval = TWELVEDATA_INTERVAL[interval];
  const outputSize = Math.min(4000, Math.max(120, limit));
  const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(tdSymbol)}&interval=${encodeURIComponent(tdInterval)}&outputsize=${outputSize}&timezone=UTC`;

  const json = (await fetchJsonWithTimeout(url, 7000, {
    Authorization: `apikey ${apiKey}`,
  })) as {
    status?: string;
    message?: string;
    values?: Array<{
      datetime?: string;
      open?: string;
      high?: string;
      low?: string;
      close?: string;
      volume?: string;
    }>;
  };

  if (json?.status === 'error' || !Array.isArray(json?.values) || json.values.length < 20) {
    throw new Error('Twelve Data time_series unavailable');
  }

  const parsed: RawCandle[] = json.values
    .map((row) => {
      const time = row.datetime ? parseTwelveDataTimestamp(row.datetime) : NaN;
      const volRaw = row.volume !== undefined ? Number(row.volume) : 0;
      return {
        time,
        open: Number(row.open),
        high: Number(row.high),
        low: Number(row.low),
        close: Number(row.close),
        volume: Number.isFinite(volRaw) && volRaw >= 0 ? volRaw : 0,
      };
    });

  const clean = sanitizeCandles(parsed).slice(-outputSize);
  if (clean.length < 20) {
    throw new Error('Insufficient Twelve Data candles');
  }
  return { candles: clean, source: `Twelve Data Spot (${tdSymbol})` };
}

async function fetchTwelveDataPrice(
  symbol: SymbolKey,
  apiKey: string,
): Promise<{ price: number; source: string }> {
  const tdSymbol = symbol === 'XAUUSD' ? 'XAU/USD' : 'BTC/USD';
  const url = `https://api.twelvedata.com/price?symbol=${encodeURIComponent(tdSymbol)}`;
  const json = (await fetchJsonWithTimeout(url, 4000, {
    Authorization: `apikey ${apiKey}`,
  })) as { price?: string; status?: string };

  if (json?.status === 'error') {
    throw new Error('Twelve Data price unavailable');
  }
  const price = Number(json?.price);
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error('Invalid Twelve Data price');
  }
  return { price, source: `Twelve Data Spot (${tdSymbol})` };
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs = 5500,
  headers: Record<string, string> = {},
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; AliGoldQuant/1.0)',
        ...headers,
      },
    });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function isRateLimitOrBlock(err: unknown): boolean {
  const status = (err as { status?: number } | null)?.status;
  return status === 429 || status === 451 || status === 403 || status === 418;
}

function sanitizeCandles(list: RawCandle[]): RawCandle[] {
  const byTime = new Map<number, RawCandle>();
  for (const c of list) {
    if (
      !Number.isFinite(c.time) ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      c.open <= 0 ||
      c.close <= 0
    ) {
      continue;
    }
    const time = Math.floor(c.time);
    const high = Math.max(c.high, c.open, c.close);
    const low = Math.min(c.low, c.open, c.close);
    byTime.set(time, {
      time,
      open: c.open,
      high,
      low,
      close: c.close,
      volume: Number.isFinite(c.volume) && c.volume >= 0 ? c.volume : 0,
    });
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

function aggregateCandles(candles: RawCandle[], bucketSeconds: number): RawCandle[] {
  const buckets = new Map<number, RawCandle>();
  for (const c of candles) {
    const key = Math.floor(c.time / bucketSeconds) * bucketSeconds;
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        time: key,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      });
    } else {
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
      existing.volume += c.volume;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

function compute24hChange(candles: RawCandle[], interval: IntervalKey): number {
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

async function fetchBinanceKlines(
  pair: 'BTCUSDT' | 'PAXGUSDT',
  interval: IntervalKey,
  limit: number,
): Promise<{ candles: RawCandle[]; source: string }> {
  const hostBases = [
    { base: 'https://data-api.binance.vision/api/v3/klines', label: `Binance Vision (${pair})` },
    { base: 'https://api.binance.com/api/v3/klines', label: `Binance Spot (${pair})` },
  ];

  const target = Math.min(4000, Math.max(120, limit));
  let lastErr: unknown = null;

  for (const host of hostBases) {
    try {
      const collected: RawCandle[] = [];
      let endTime: number | undefined;
      let pages = 0;

      while (collected.length < target && pages < 4) {
        const batchSize = Math.min(1000, target - collected.length);
        const endParam = endTime !== undefined ? `&endTime=${endTime}` : '';
        const url = `${host.base}?symbol=${pair}&interval=${interval}&limit=${batchSize}${endParam}`;
        const json = await fetchJsonWithTimeout(url, 3200);
        if (!Array.isArray(json) || json.length === 0) break;

        const batch: RawCandle[] = json.map((row: unknown) => {
          const arr = row as (string | number)[];
          return {
            time: Math.floor(Number(arr[0]) / 1000),
            open: Number(arr[1]),
            high: Number(arr[2]),
            low: Number(arr[3]),
            close: Number(arr[4]),
            volume: Number(arr[5]),
          };
        });

        collected.push(...batch);
        const oldestMs = Number((json[0] as (string | number)[])[0]);
        if (!Number.isFinite(oldestMs) || json.length < batchSize) break;
        endTime = oldestMs - 1;
        pages += 1;
      }

      const clean = sanitizeCandles(collected).slice(-target);
      if (clean.length >= 20) {
        return { candles: clean, source: host.label };
      }
      throw new Error('Empty klines payload');
    } catch (err) {
      lastErr = err;
      if (isRateLimitOrBlock(err)) break;
    }
  }
  throw lastErr ?? new Error('Binance hosts unavailable');
}

const BYBIT_INTERVAL: Record<IntervalKey, string> = {
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '1h': '60',
  '4h': '240',
  '1d': 'D',
};

const OKX_BAR: Record<IntervalKey, string> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1h': '1H',
  '4h': '4H',
  '1d': '1D',
};

const KRAKEN_INTERVAL: Record<IntervalKey, number> = {
  '1m': 1,
  '5m': 5,
  '15m': 15,
  '1h': 60,
  '4h': 240,
  '1d': 1440,
};

async function fetchBybitBtcCandles(
  interval: IntervalKey,
  limit: number,
): Promise<{ candles: RawCandle[]; source: string }> {
  const bybitIv = BYBIT_INTERVAL[interval];
  const reqLimit = Math.min(1000, Math.max(120, limit));
  const url = `https://api.bybit.com/v5/market/kline?category=spot&symbol=BTCUSDT&interval=${bybitIv}&limit=${reqLimit}`;
  const json = (await fetchJsonWithTimeout(url, 3500)) as {
    result?: { list?: string[][] };
  };
  const list = json?.result?.list;
  if (!Array.isArray(list) || list.length < 20) {
    throw new Error('Bybit candles unavailable');
  }
  const parsed: RawCandle[] = list.map((arr) => ({
    time: Math.floor(Number(arr[0]) / 1000),
    open: Number(arr[1]),
    high: Number(arr[2]),
    low: Number(arr[3]),
    close: Number(arr[4]),
    volume: Number(arr[5]),
  }));
  const clean = sanitizeCandles(parsed).slice(-limit);
  if (clean.length < 20) throw new Error('Insufficient Bybit candles');
  return { candles: clean, source: 'Bybit Spot (BTCUSDT)' };
}

async function fetchOkxBtcCandles(
  interval: IntervalKey,
  limit: number,
): Promise<{ candles: RawCandle[]; source: string }> {
  const bar = OKX_BAR[interval];
  const reqLimit = Math.min(300, Math.max(120, limit));
  const url = `https://www.okx.com/api/v5/market/candles?instId=BTC-USDT&bar=${encodeURIComponent(bar)}&limit=${reqLimit}`;
  const json = (await fetchJsonWithTimeout(url, 3500)) as {
    data?: string[][];
  };
  const list = json?.data;
  if (!Array.isArray(list) || list.length < 20) {
    throw new Error('OKX candles unavailable');
  }
  const parsed: RawCandle[] = list.map((arr) => ({
    time: Math.floor(Number(arr[0]) / 1000),
    open: Number(arr[1]),
    high: Number(arr[2]),
    low: Number(arr[3]),
    close: Number(arr[4]),
    volume: Number(arr[5]),
  }));
  const clean = sanitizeCandles(parsed).slice(-limit);
  if (clean.length < 20) throw new Error('Insufficient OKX candles');
  return { candles: clean, source: 'OKX Spot (BTC-USDT)' };
}

async function fetchKrakenBtcCandles(
  interval: IntervalKey,
  limit: number,
): Promise<{ candles: RawCandle[]; source: string }> {
  const iv = KRAKEN_INTERVAL[interval];
  const url = `https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=${iv}`;
  const json = (await fetchJsonWithTimeout(url, 3500)) as {
    result?: Record<string, unknown>;
  };
  const result = json?.result;
  const rows = (result?.XXBTZUSD ?? result?.XBTUSD) as (string | number)[][] | undefined;
  if (!Array.isArray(rows) || rows.length < 20) {
    throw new Error('Kraken candles unavailable');
  }
  const parsed: RawCandle[] = rows.map((arr) => ({
    time: Number(arr[0]),
    open: Number(arr[1]),
    high: Number(arr[2]),
    low: Number(arr[3]),
    close: Number(arr[4]),
    volume: Number(arr[6] ?? 0),
  }));
  const clean = sanitizeCandles(parsed).slice(-limit);
  if (clean.length < 20) throw new Error('Insufficient Kraken candles');
  return { candles: clean, source: 'Kraken Spot (BTC/USD)' };
}

async function fetchBitstampBtcCandles(
  interval: IntervalKey,
  limit: number,
): Promise<{ candles: RawCandle[]; source: string }> {
  const step = INTERVAL_SECONDS[interval];
  const reqLimit = Math.min(1000, Math.max(120, limit));
  const url = `https://www.bitstamp.net/api/v2/ohlc/btcusd/?step=${step}&limit=${reqLimit}`;
  const json = (await fetchJsonWithTimeout(url, 3500)) as {
    data?: { ohlc?: Array<{ timestamp: string; open: string; high: string; low: string; close: string; volume: string }> };
  };
  const rows = json?.data?.ohlc;
  if (!Array.isArray(rows) || rows.length < 20) {
    throw new Error('Bitstamp candles unavailable');
  }
  const parsed: RawCandle[] = rows.map((r) => ({
    time: Number(r.timestamp),
    open: Number(r.open),
    high: Number(r.high),
    low: Number(r.low),
    close: Number(r.close),
    volume: Number(r.volume),
  }));
  const clean = sanitizeCandles(parsed).slice(-limit);
  if (clean.length < 20) throw new Error('Insufficient Bitstamp candles');
  return { candles: clean, source: 'Bitstamp Spot (BTC/USD)' };
}

async function fetchCoinbaseBtcCandles(
  interval: IntervalKey,
  limit: number,
): Promise<{ candles: RawCandle[]; source: string }> {
  const gran = COINBASE_GRANULARITY[interval] ?? 3600;
  const target = Math.min(4000, Math.max(120, limit));
  const collected: RawCandle[] = [];
  let end = Math.floor(Date.now() / 1000);
  let pages = 0;

  while (collected.length < target && pages < 3) {
    const chunkBars = Math.min(300, target - collected.length);
    const start = end - gran * chunkBars;
    const url = `https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=${gran}&start=${start}&end=${end}`;
    const json = await fetchJsonWithTimeout(url, 3800);
    if (!Array.isArray(json) || json.length === 0) break;

    const batch: RawCandle[] = json.map((row: unknown) => {
      const arr = row as number[];
      return {
        time: Number(arr[0]),
        low: Number(arr[1]),
        high: Number(arr[2]),
        open: Number(arr[3]),
        close: Number(arr[4]),
        volume: Number(arr[5]),
      };
    });
    collected.push(...batch);
    if (json.length < Math.min(chunkBars, 200)) break;
    end = start;
    pages += 1;
  }

  let clean = sanitizeCandles(collected);
  if (clean.length < 20) {
    throw new Error('Coinbase candles unavailable');
  }
  if (interval === '4h') {
    clean = aggregateCandles(clean, 14400);
  }
  return { candles: clean.slice(-target), source: 'Coinbase Exchange (BTC-USD)' };
}

async function fetchGoldSpotPrice(): Promise<{ price: number; source: string } | null> {
  const checks: Array<Promise<{ price: number; source: string }>> = [
    (async () => {
      const json = (await fetchJsonWithTimeout('https://api.gold-api.com/price/XAU', 2200)) as { price?: number };
      if (typeof json?.price === 'number' && Number.isFinite(json.price) && json.price > 1000) {
        return { price: json.price, source: 'Gold-API Spot (XAU)' };
      }
      throw new Error('Invalid Gold-API price');
    })(),
    (async () => {
      const json = (await fetchJsonWithTimeout('https://api.metalcharts.org/v1/gold', 2200)) as {
        price?: number;
        stale?: boolean;
      };
      if (typeof json?.price === 'number' && Number.isFinite(json.price) && json.price > 1000 && !json.stale) {
        return { price: json.price, source: 'MetalCharts Spot (XAU)' };
      }
      throw new Error('Invalid MetalCharts price');
    })(),
    (async () => {
      const json = (await fetchJsonWithTimeout('https://xaus.com/api/v1/spot', 2200)) as { spot_usd_oz?: number };
      if (typeof json?.spot_usd_oz === 'number' && Number.isFinite(json.spot_usd_oz) && json.spot_usd_oz > 1000) {
        return { price: json.spot_usd_oz, source: 'XAUS Spot (XAU)' };
      }
      throw new Error('Invalid XAUS price');
    })(),
  ];

  try {
    return await Promise.any(checks);
  } catch {
    return null;
  }
}

async function fetchYahooGoldFutures(
  interval: IntervalKey,
  limit: number,
): Promise<{ candles: RawCandle[]; source: string }> {
  const cfg = YAHOO_CONFIG[interval];
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/GC=F?interval=${cfg.interval}&range=${cfg.range}&includePrePost=false`;
  const json = (await fetchJsonWithTimeout(url, 3800, {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  })) as {
    chart?: {
      result?: Array<{
        timestamp?: number[];
        indicators?: {
          quote?: Array<{
            open?: Array<number | null>;
            high?: Array<number | null>;
            low?: Array<number | null>;
            close?: Array<number | null>;
            volume?: Array<number | null>;
          }>;
        };
      }>;
    };
  };

  const result = json?.chart?.result?.[0];
  const timestamps = result?.timestamp;
  const quote = result?.indicators?.quote?.[0];
  if (!Array.isArray(timestamps) || !quote || timestamps.length < 20) {
    throw new Error('Yahoo GC=F response empty');
  }

  const parsed: RawCandle[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const o = quote.open?.[i];
    const h = quote.high?.[i];
    const l = quote.low?.[i];
    const c = quote.close?.[i];
    const v = quote.volume?.[i] ?? 0;
    if (o == null || h == null || l == null || c == null) continue;
    parsed.push({
      time: timestamps[i],
      open: o,
      high: h,
      low: l,
      close: c,
      volume: v,
    });
  }

  let clean = sanitizeCandles(parsed);
  if (cfg.aggregate4h) {
    clean = aggregateCandles(clean, 14400);
  }
  if (clean.length < 20) {
    throw new Error('Insufficient GC=F candles');
  }
  return { candles: clean.slice(-limit), source: 'COMEX Futures (GC=F)' };
}

function calibrateCandlesToSpot(
  candles: RawCandle[],
  spotPrice: number,
): { candles: RawCandle[]; applied: boolean } {
  if (candles.length === 0 || !Number.isFinite(spotPrice) || spotPrice <= 0) {
    return { candles, applied: false };
  }
  const lastClose = candles[candles.length - 1].close;
  if (lastClose <= 0) return { candles, applied: false };
  const ratio = spotPrice / lastClose;
  if (ratio < 0.95 || ratio > 1.05) {
    return { candles, applied: false };
  }
  if (Math.abs(1 - ratio) < 0.0001) {
    return { candles, applied: true };
  }
  const factor = ratio;
  return {
    applied: true,
    candles: candles.map((c) => ({
      time: c.time,
      open: Number((c.open * factor).toFixed(2)),
      high: Number((c.high * factor).toFixed(2)),
      low: Number((c.low * factor).toFixed(2)),
      close: Number((c.close * factor).toFixed(2)),
      volume: c.volume,
    })),
  };
}

// Deterministic offline snapshot generator ONLY used if all upstream live APIs are unreachable
function buildOfflineSnapshot(symbol: SymbolKey, interval: IntervalKey, limit: number): RawCandle[] {
  const step = INTERVAL_SECONDS[interval];
  const now = Math.floor(Date.now() / step) * step;
  const count = Math.min(limit, 4000);
  const base = symbol === 'XAUUSD' ? 2920 : 94200;
  const volScale =
    symbol === 'XAUUSD'
      ? interval === '1m'
        ? 0.0007
        : interval === '5m'
          ? 0.0014
          : interval === '15m'
            ? 0.0022
            : interval === '1h'
              ? 0.0042
              : interval === '4h'
                ? 0.0078
                : 0.013
      : interval === '1m'
        ? 0.0015
        : interval === '5m'
          ? 0.0032
          : interval === '15m'
            ? 0.0051
            : interval === '1h'
              ? 0.0095
              : interval === '4h'
                ? 0.0165
                : 0.028;

  let seed = (symbol === 'XAUUSD' ? 19487 : 77123) + step;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const candles: RawCandle[] = [];
  let price = base;
  let phase = 0;

  for (let i = count; i >= 1; i--) {
    const t = now - i * step;
    phase += 0.085 + (rand() - 0.5) * 0.04;
    const waveDrift = Math.sin(phase) * volScale * 0.65 + Math.cos(phase * 0.37) * volScale * 0.32;
    const shock = (rand() - 0.5) * volScale * 1.45;
    const isSweep = rand() < 0.07;

    const open = price;
    const close = open * (1 + waveDrift + shock * 0.62);
    const bodyHi = Math.max(open, close);
    const bodyLo = Math.min(open, close);
    const upperWick = bodyHi * (volScale * (0.18 + rand() * (isSweep ? 0.95 : 0.48)));
    const lowerWick = bodyLo * (volScale * (0.18 + rand() * (isSweep ? 0.95 : 0.48)));

    const decimals = symbol === 'XAUUSD' ? 2 : 1;
    candles.push({
      time: t,
      open: Number(open.toFixed(decimals)),
      high: Number((bodyHi + upperWick).toFixed(decimals)),
      low: Number((bodyLo - lowerWick).toFixed(decimals)),
      close: Number(close.toFixed(decimals)),
      volume: Number((1000 + rand() * 3200 + (isSweep ? 4200 : 0)).toFixed(0)),
    });
    price = close;
  }

  return candles;
}

export async function handleCandlesRequest(
  symbolParam: string | null | undefined,
  intervalParam: string | null | undefined,
  limitParam: string | null | undefined,
  apiKeys?: MarketApiKeys,
): Promise<{ status: number; body: CandlesPayload | { error: string }; cacheSeconds: number }> {
  const symbolRaw = String(symbolParam ?? 'XAUUSD').toUpperCase() as SymbolKey;
  const intervalRaw = String(intervalParam ?? '1h').toLowerCase() as IntervalKey;
  const limitTrimmed = limitParam === null || limitParam === undefined ? '' : String(limitParam).trim();
  const tdKey = normalizeApiKey(apiKeys?.twelveDataApiKey);

  if (!VALID_SYMBOLS.has(symbolRaw)) {
    return { status: 400, body: { error: 'Unsupported symbol. Use XAUUSD or BTCUSD.' }, cacheSeconds: 0 };
  }
  if (!VALID_INTERVALS.has(intervalRaw)) {
    return {
      status: 400,
      body: { error: 'Unsupported interval. Use 1m, 5m, 15m, 1h, 4h, or 1d.' },
      cacheSeconds: 0,
    };
  }
  if (limitTrimmed !== '' && !/^\d{1,5}$/.test(limitTrimmed)) {
    return {
      status: 400,
      body: { error: 'Invalid limit parameter. Use an integer between 120 and 4000.' },
      cacheSeconds: 0,
    };
  }

  const limitRaw = limitTrimmed === '' ? 420 : Number.parseInt(limitTrimmed, 10);
  const limit = Math.min(Math.max(limitRaw, 120), 4000);
  const cacheKey = `${symbolRaw}:${intervalRaw}:${limit}`;

  const cached = candlesCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { status: 200, body: cached.data, cacheSeconds: cached.data.isFallback ? 0 : 4 };
  }

  const existingFlight = inFlightCandles.get(cacheKey);
  if (existingFlight) return existingFlight;

  const flight = (async () => {
    try {
      let payload: CandlesPayload | null = null;
      let usedTwelveData = false;

      if (symbolRaw === 'BTCUSD') {
        const makePayload = (candles: RawCandle[], source: string): CandlesPayload => {
          const last = candles[candles.length - 1];
          return {
            symbol: 'BTCUSD',
            interval: intervalRaw,
            candles,
            source,
            spotPrice: last?.close ?? null,
            basisCalibrated: false,
            isLive: true,
            isFallback: false,
            change24hPct: compute24hChange(candles, intervalRaw),
            fetchedAt: new Date().toISOString(),
          };
        };

        try {
          const bin = await fetchBinanceKlines('BTCUSDT', intervalRaw, limit);
          payload = makePayload(bin.candles, bin.source);
        } catch {
          if (tdKey) {
            try {
              const tdData = await fetchTwelveDataCandles('BTCUSD', intervalRaw, limit, tdKey);
              usedTwelveData = true;
              payload = makePayload(tdData.candles, tdData.source);
            } catch {
              // continue to exchange race
            }
          }
          if (!payload) {
            try {
              const fastAlt = await Promise.any([
                fetchBybitBtcCandles(intervalRaw, limit),
                fetchOkxBtcCandles(intervalRaw, limit),
              ]);
              payload = makePayload(fastAlt.candles, fastAlt.source);
            } catch {
              const backupAlt = await Promise.any([
                fetchKrakenBtcCandles(intervalRaw, limit),
                fetchBitstampBtcCandles(intervalRaw, limit),
                fetchCoinbaseBtcCandles(intervalRaw, limit),
              ]);
              payload = makePayload(backupAlt.candles, backupAlt.source);
            }
          }
        }
      } else {
        // XAUUSD: Prefer Twelve Data real spot OHLC when TWELVEDATA_API_KEY is configured
        if (tdKey) {
          try {
            const tdData = await fetchTwelveDataCandles('XAUUSD', intervalRaw, limit, tdKey);
            const last = tdData.candles[tdData.candles.length - 1];
            usedTwelveData = true;
            payload = {
              symbol: 'XAUUSD',
              interval: intervalRaw,
              candles: tdData.candles,
              source: tdData.source,
              spotPrice: last?.close ?? null,
              basisCalibrated: false,
              isLive: true,
              isFallback: false,
              change24hPct: compute24hChange(tdData.candles, intervalRaw),
              fetchedAt: new Date().toISOString(),
            };
          } catch {
            // Graceful fallback to Yahoo GC=F / Gold-API Spot if key invalid or rate-limited
          }
        }

        if (!payload) {
          const [spotResult, candleResult] = await Promise.all([
            fetchGoldSpotPrice(),
            (async () => {
              try {
                return await fetchYahooGoldFutures(intervalRaw, limit);
              } catch {
                return await fetchBinanceKlines('PAXGUSDT', intervalRaw, limit);
              }
            })(),
          ]);

          let finalCandles = candleResult.candles;
          let basisCalibrated = false;
          let sourceLabel = candleResult.source;

          if (spotResult) {
            const calibrated = calibrateCandlesToSpot(finalCandles, spotResult.price);
            if (calibrated.applied) {
              finalCandles = calibrated.candles;
              basisCalibrated = true;
              sourceLabel = `${candleResult.source} → ${spotResult.source}`;
            }
          }

          payload = {
            symbol: 'XAUUSD',
            interval: intervalRaw,
            candles: finalCandles,
            source: sourceLabel,
            spotPrice: spotResult?.price ?? finalCandles[finalCandles.length - 1]?.close ?? null,
            basisCalibrated,
            isLive: true,
            isFallback: false,
            change24hPct: compute24hChange(finalCandles, intervalRaw),
            fetchedAt: new Date().toISOString(),
          };
        }
      }

      const ttlMs = usedTwelveData
        ? intervalRaw === '1m'
          ? 24_000
          : intervalRaw === '5m'
            ? 35_000
            : intervalRaw === '15m'
              ? 45_000
              : 75_000
        : intervalRaw === '1m'
          ? 6_000
          : intervalRaw === '5m'
            ? 10_000
            : intervalRaw === '15m'
              ? 16_000
              : 24_000;
      pruneCache(candlesCache, 96);
      candlesCache.set(cacheKey, { expiresAt: Date.now() + ttlMs, data: payload });
      return { status: 200, body: payload, cacheSeconds: Math.round(ttlMs / 1000) };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Upstream market data unavailable';
      const fallbackCandles = buildOfflineSnapshot(symbolRaw, intervalRaw, limit);
      const payload: CandlesPayload = {
        symbol: symbolRaw,
        interval: intervalRaw,
        candles: fallbackCandles,
        source: 'Offline Reference Snapshot',
        spotPrice: fallbackCandles[fallbackCandles.length - 1]?.close ?? null,
        basisCalibrated: false,
        isLive: false,
        isFallback: true,
        change24hPct: compute24hChange(fallbackCandles, intervalRaw),
        fetchedAt: new Date().toISOString(),
        warning: `Live feeds unreachable (${message}). Displaying offline reference dataset for analysis & backtest testing.`,
      };
      pruneCache(candlesCache, 96);
      candlesCache.set(cacheKey, { expiresAt: Date.now() + 8_000, data: payload });
      return { status: 200, body: payload, cacheSeconds: 0 };
    } finally {
      inFlightCandles.delete(cacheKey);
    }
  })();

  inFlightCandles.set(cacheKey, flight);
  return flight;
}

export async function handleQuoteRequest(
  symbolParam: string | null | undefined,
  apiKeys?: MarketApiKeys,
): Promise<{ status: number; body: QuotePayload | { symbol?: SymbolKey; isLive?: boolean; error: string }; cacheSeconds: number }> {
  const symbolRaw = String(symbolParam ?? 'XAUUSD').toUpperCase() as SymbolKey;
  if (!VALID_SYMBOLS.has(symbolRaw)) {
    return { status: 400, body: { error: 'Unsupported symbol. Use XAUUSD or BTCUSD.' }, cacheSeconds: 0 };
  }

  const tdKey = normalizeApiKey(apiKeys?.twelveDataApiKey);
  const cached = quoteCache.get(symbolRaw);
  if (cached && cached.expiresAt > Date.now()) {
    return { status: 200, body: cached.data, cacheSeconds: 1 };
  }

  const existingFlight = inFlightQuotes.get(symbolRaw);
  if (existingFlight) return existingFlight;

  const flight = (async () => {
    try {
      let payload: QuotePayload | null = null;
      let usedTwelveData = false;

      if (symbolRaw === 'XAUUSD') {
        if (tdKey) {
          try {
            const td = await fetchTwelveDataPrice('XAUUSD', tdKey);
            usedTwelveData = true;
            payload = {
              symbol: 'XAUUSD',
              price: Number(td.price.toFixed(2)),
              source: td.source,
              isLive: true,
              fetchedAt: new Date().toISOString(),
            };
          } catch {
            // Graceful fallback to Gold-API Spot / PAXGUSDT
          }
        }

        if (!payload) {
          const spot = await fetchGoldSpotPrice();
          if (spot) {
            payload = {
              symbol: 'XAUUSD',
              price: Number(spot.price.toFixed(2)),
              source: spot.source,
              isLive: true,
              fetchedAt: new Date().toISOString(),
            };
          } else {
            const paxg = (await fetchJsonWithTimeout(
              'https://data-api.binance.vision/api/v3/ticker/price?symbol=PAXGUSDT',
              2200,
            )) as { price?: string };
            const price = Number(paxg?.price);
            if (!Number.isFinite(price) || price <= 0) throw new Error('No gold quote available');
            payload = {
              symbol: 'XAUUSD',
              price: Number(price.toFixed(2)),
              source: 'Binance Vision (PAXGUSDT)',
              isLive: true,
              fetchedAt: new Date().toISOString(),
            };
          }
        }
      } else {
        const btcQuoteRace: Array<Promise<QuotePayload>> = [
          (async () => {
            const ticker = (await fetchJsonWithTimeout(
              'https://data-api.binance.vision/api/v3/ticker/price?symbol=BTCUSDT',
              2000,
            )) as { price?: string };
            const price = Number(ticker?.price);
            if (!Number.isFinite(price) || price <= 0) throw new Error('No BTC quote available');
            return {
              symbol: 'BTCUSD',
              price: Number(price.toFixed(1)),
              source: 'Binance Vision (BTCUSDT)',
              isLive: true,
              fetchedAt: new Date().toISOString(),
            };
          })(),
          (async () => {
            const ticker = (await fetchJsonWithTimeout(
              'https://api.exchange.coinbase.com/products/BTC-USD/ticker',
              2200,
            )) as { price?: string };
            const price = Number(ticker?.price);
            if (!Number.isFinite(price) || price <= 0) throw new Error('No Coinbase BTC quote');
            return {
              symbol: 'BTCUSD',
              price: Number(price.toFixed(1)),
              source: 'Coinbase (BTC-USD)',
              isLive: true,
              fetchedAt: new Date().toISOString(),
            };
          })(),
          (async () => {
            const json = (await fetchJsonWithTimeout(
              'https://api.kraken.com/0/public/Ticker?pair=XBTUSD',
              2200,
            )) as { result?: Record<string, { c?: string[] }> };
            const pair = json?.result?.XXBTZUSD ?? json?.result?.XBTUSD;
            const price = Number(pair?.c?.[0]);
            if (!Number.isFinite(price) || price <= 0) throw new Error('No Kraken BTC quote');
            return {
              symbol: 'BTCUSD',
              price: Number(price.toFixed(1)),
              source: 'Kraken (BTC/USD)',
              isLive: true,
              fetchedAt: new Date().toISOString(),
            };
          })(),
        ];

        try {
          payload = await Promise.any(btcQuoteRace);
        } catch {
          if (tdKey) {
            const td = await fetchTwelveDataPrice('BTCUSD', tdKey);
            usedTwelveData = true;
            payload = {
              symbol: 'BTCUSD',
              price: Number(td.price.toFixed(1)),
              source: td.source,
              isLive: true,
              fetchedAt: new Date().toISOString(),
            };
          } else {
            throw new Error('No BTC quote available');
          }
        }
      }

      const ttlMs = usedTwelveData ? 6_000 : 1_000;
      pruneCache(quoteCache, 16);
      quoteCache.set(symbolRaw, { expiresAt: Date.now() + ttlMs, data: payload });
      return { status: 200, body: payload, cacheSeconds: Math.max(1, Math.round(ttlMs / 1000)) };
    } catch {
      return {
        status: 503,
        body: {
          symbol: symbolRaw,
          isLive: false,
          error: 'Live quote temporarily unavailable',
        },
        cacheSeconds: 0,
      };
    } finally {
      inFlightQuotes.delete(symbolRaw);
    }
  })();

  inFlightQuotes.set(symbolRaw, flight);
  return flight;
}
