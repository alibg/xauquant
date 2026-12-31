export type SymbolKey = 'XAUUSD';
export type IntervalKey = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d' | '1w';
export type ConnectionStatusKey =
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'DELAYED'
  | 'SYNCHRONIZING'
  | 'HISTORICAL_ONLY'
  | 'LIVE_UNAVAILABLE';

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
  connectionStatus?: ConnectionStatusKey;
}

export interface QuotePayload {
  symbol: SymbolKey;
  price: number;
  source: string;
  isLive: boolean;
  fetchedAt: string;
  consensusCount?: number;
  spotSpreadUsd?: number;
}

export interface DepthLevel {
  price: number;
  qtyOz: number;
  usd: number;
  cumOz: number;
  depthPct: number;
  venuesCount: number;
}

export interface ExchangeDepthSummary {
  id: string;
  venue: string;
  pair: string;
  bestBid: number;
  bestAsk: number;
  mid: number;
  spreadUsd: number;
  spreadBps: number;
  basisToSpot: number;
  bidQtyOz: number;
  askQtyOz: number;
  imbalance: number;
}

export interface LiquidityWall {
  price: number;
  qtyOz: number;
  usd: number;
}

export interface MarketDepthPayload {
  symbol: SymbolKey;
  spotConsensus: number | null;
  spotSourcesCount: number;
  spotSpreadUsd: number;
  bestBid: number;
  bestAsk: number;
  midPrice: number;
  microprice: number;
  spreadUsd: number;
  spreadBps: number;
  totalBidOz: number;
  totalAskOz: number;
  totalBidUsd: number;
  totalAskUsd: number;
  imbalance: number;
  buyPressurePct: number;
  bidWall: LiquidityWall | null;
  askWall: LiquidityWall | null;
  bids: DepthLevel[];
  asks: DepthLevel[];
  venues: ExchangeDepthSummary[];
  venueCount: number;
  basisAligned: boolean;
  isLive: boolean;
  fetchedAt: string;
}

export interface LiveTradePrint {
  id: string;
  venue: string;
  pair: string;
  side: 'BUY' | 'SELL';
  price: number;
  qtyOz: number;
  usd: number;
  timeMs: number;
  isWhale: boolean;
}

export interface MarketTradesPayload {
  symbol: SymbolKey;
  spotConsensus: number | null;
  venueCount: number;
  venues: string[];
  basisAligned: boolean;
  tradeCount: number;
  buyOz: number;
  sellOz: number;
  buyUsd: number;
  sellUsd: number;
  deltaOz: number;
  deltaPct: number; // -100..+100
  buyAggressionPct: number; // 0..100
  vwap: number;
  tradeVelocityPerMin: number;
  largeTradesCount: number;
  whaleBias: 'BUY' | 'SELL' | 'NEUTRAL';
  trades: LiveTradePrint[];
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

const VALID_SYMBOLS = new Set<SymbolKey>(['XAUUSD']);
const VALID_INTERVALS = new Set<IntervalKey>(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w']);

const candlesCache = new Map<string, CacheEntry<CandlesPayload>>();
const quoteCache = new Map<string, CacheEntry<QuotePayload>>();
const depthCache = new Map<string, CacheEntry<MarketDepthPayload>>();
const tradesCache = new Map<string, CacheEntry<MarketTradesPayload>>();
// Cloudflare Workers forbid awaiting I/O promises created in a different request handler (Error 1101).
const ALLOW_SHARED_INFLIGHT =
  typeof (globalThis as { WebSocketPair?: unknown }).WebSocketPair === 'undefined';

const inFlightCandles = new Map<string, Promise<{ status: number; body: CandlesPayload | { error: string }; cacheSeconds: number }>>();
const inFlightQuotes = new Map<string, Promise<{ status: number; body: QuotePayload | { symbol?: SymbolKey; isLive?: boolean; error: string }; cacheSeconds: number }>>();
const inFlightDepth = new Map<string, Promise<{ status: number; body: MarketDepthPayload | { symbol?: SymbolKey; isLive?: boolean; error: string }; cacheSeconds: number }>>();
const inFlightTrades = new Map<string, Promise<{ status: number; body: MarketTradesPayload | { symbol?: SymbolKey; isLive?: boolean; error: string }; cacheSeconds: number }>>();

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
  '30m': 1800,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
  '1w': 604800,
};

const YAHOO_CONFIG: Record<IntervalKey, { interval: string; range: string; aggregate4h?: boolean }> = {
  '1m': { interval: '1m', range: '7d' },
  '5m': { interval: '5m', range: '1mo' },
  '15m': { interval: '15m', range: '60d' },
  '30m': { interval: '30m', range: '60d' },
  '1h': { interval: '60m', range: '6mo' },
  '4h': { interval: '60m', range: '1y', aggregate4h: true },
  '1d': { interval: '1d', range: '5y' },
  '1w': { interval: '1wk', range: '10y' },
};

const TWELVEDATA_INTERVAL: Record<IntervalKey, string> = {
  '1m': '1min',
  '5m': '5min',
  '15m': '15min',
  '30m': '30min',
  '1h': '1h',
  '4h': '4h',
  '1d': '1day',
  '1w': '1week',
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
  const tdSymbol = 'XAU/USD';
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
  const tdSymbol = 'XAU/USD';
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
  if (interval === '1d' || interval === '1w') {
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
  pair: 'PAXGUSDT',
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

interface SpotQuoteResult {
  price: number;
  source: string;
  consensusCount: number;
  spotSpreadUsd: number;
}

interface RawSpotEntry {
  price: number;
  source: string;
  bboSpreadUsd?: number;
}

async function fetchSwissquoteSpot(): Promise<RawSpotEntry> {
  const json = (await fetchJsonWithTimeout(
    'https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD',
    1600,
  )) as Array<{
    spreadProfilePrices?: Array<{
      spreadProfile?: string;
      bid?: number;
      ask?: number;
    }>;
  }>;
  if (!Array.isArray(json)) throw new Error('Invalid Swissquote response');
  let bestMid = NaN;
  let bestSpread = Infinity;
  for (const node of json) {
    const profiles = node?.spreadProfilePrices;
    if (!Array.isArray(profiles)) continue;
    for (const p of profiles) {
      const bid = Number(p?.bid);
      const ask = Number(p?.ask);
      if (Number.isFinite(bid) && Number.isFinite(ask) && bid > 1000 && ask >= bid) {
        const sp = ask - bid;
        if (sp < bestSpread) {
          bestSpread = sp;
          bestMid = (bid + ask) / 2;
        }
      }
    }
  }
  if (!Number.isFinite(bestMid) || bestMid <= 1000) {
    throw new Error('No valid Swissquote XAU/USD profile');
  }
  return {
    price: bestMid,
    source: 'Swissquote BBO (XAU/USD)',
    bboSpreadUsd: Number(bestSpread.toFixed(2)),
  };
}

async function fetchBiquoteSpot(): Promise<RawSpotEntry> {
  const json = (await fetchJsonWithTimeout('https://biquote.io/api/XAUUSD', 1600)) as {
    bid?: number;
    ask?: number;
    mid?: number;
    spread?: number;
    stale?: boolean;
    quoteAgeSeconds?: number;
  };
  if (json?.stale === true) throw new Error('Stale Biquote quote');
  if (typeof json?.quoteAgeSeconds === 'number' && json.quoteAgeSeconds > 300) {
    throw new Error('Aged Biquote quote');
  }
  const bid = Number(json?.bid);
  const ask = Number(json?.ask);
  const midRaw = Number(json?.mid);
  const price =
    Number.isFinite(midRaw) && midRaw > 1000
      ? midRaw
      : Number.isFinite(bid) && Number.isFinite(ask) && bid > 1000 && ask >= bid
        ? (bid + ask) / 2
        : NaN;
  if (!Number.isFinite(price) || price <= 1000) {
    throw new Error('Invalid Biquote price');
  }
  const bboSpreadUsd =
    Number.isFinite(bid) && Number.isFinite(ask) && ask >= bid
      ? Number((ask - bid).toFixed(2))
      : typeof json?.spread === 'number' && Number.isFinite(json.spread) && json.spread >= 0
        ? Number(json.spread.toFixed(2))
        : undefined;
  return {
    price,
    source: 'Biquote OTC (XAUUSD)',
    bboSpreadUsd,
  };
}

async function fetchGoldSpotPrice(): Promise<SpotQuoteResult | null> {
  const checks: Array<Promise<RawSpotEntry>> = [
    fetchSwissquoteSpot(),
    fetchBiquoteSpot(),
    (async () => {
      const json = (await fetchJsonWithTimeout('https://api.gold-api.com/price/XAU', 1400)) as { price?: number };
      if (typeof json?.price === 'number' && Number.isFinite(json.price) && json.price > 1000) {
        return { price: json.price, source: 'Gold-API Spot (XAU)' };
      }
      throw new Error('Invalid Gold-API price');
    })(),
    (async () => {
      const json = (await fetchJsonWithTimeout('https://api.metalcharts.org/v1/gold', 1400)) as {
        price?: number;
        stale?: boolean;
      };
      if (typeof json?.price === 'number' && Number.isFinite(json.price) && json.price > 1000 && !json.stale) {
        return { price: json.price, source: 'MetalCharts Spot (XAU)' };
      }
      throw new Error('Invalid MetalCharts price');
    })(),
    (async () => {
      const json = (await fetchJsonWithTimeout('https://xaus.com/api/v1/spot', 1400)) as { spot_usd_oz?: number };
      if (typeof json?.spot_usd_oz === 'number' && Number.isFinite(json.spot_usd_oz) && json.spot_usd_oz > 1000) {
        return { price: json.spot_usd_oz, source: 'XAUS Spot (XAU)' };
      }
      throw new Error('Invalid XAUS price');
    })(),
  ];

  const settled = await Promise.allSettled(checks);
  const quotes: RawSpotEntry[] = [];
  for (const r of settled) {
    if (r.status === 'fulfilled') quotes.push(r.value);
  }
  if (quotes.length === 0) return null;
  if (quotes.length === 1) {
    return {
      price: Number(quotes[0].price.toFixed(2)),
      source: quotes[0].source,
      consensusCount: 1,
      spotSpreadUsd: quotes[0].bboSpreadUsd ?? 0,
    };
  }

  quotes.sort((a, b) => a.price - b.price);
  const rawMedian = quotes[Math.floor(quotes.length / 2)].price;
  const filtered = quotes.filter((q) => Math.abs(q.price - rawMedian) / rawMedian <= 0.015);
  const pool = filtered.length > 0 ? filtered : quotes;
  const midIdx = Math.floor(pool.length / 2);
  const medianPrice =
    pool.length % 2 === 1
      ? pool[midIdx].price
      : (pool[midIdx - 1].price + pool[midIdx].price) / 2;

  const bboSpreads = pool
    .map((q) => q.bboSpreadUsd)
    .filter((sp): sp is number => typeof sp === 'number' && Number.isFinite(sp) && sp >= 0);
  const spotSpreadUsd =
    bboSpreads.length > 0
      ? Number(Math.min(...bboSpreads).toFixed(2))
      : Number((pool[pool.length - 1].price - pool[0].price).toFixed(2));

  return {
    price: Number(medianPrice.toFixed(2)),
    source: `Spot Consensus (${pool.length} feeds)`,
    consensusCount: pool.length,
    spotSpreadUsd,
  };
}

async function fetchYahooFutures(
  _symbol: SymbolKey,
  interval: IntervalKey,
  limit: number,
): Promise<{ candles: RawCandle[]; source: string }> {
  const cfg = YAHOO_CONFIG[interval];
  const yahooTicker = 'GC=F';
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${yahooTicker}?interval=${cfg.interval}&range=${cfg.range}&includePrePost=false`;
  const json = (await fetchJsonWithTimeout(url, 4200, {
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
    throw new Error(`Yahoo ${yahooTicker} response empty`);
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
    throw new Error(`Insufficient ${yahooTicker} candles`);
  }
  return { candles: clean.slice(-limit), source: `COMEX Futures (${yahooTicker})` };
}

function aggregateWeeklyMondayUtc(daily: RawCandle[]): RawCandle[] {
  const buckets = new Map<number, RawCandle>();
  for (const c of daily) {
    // Shift Thursday (Unix epoch day 0) to Monday 00:00 UTC buckets
    const mondayKey = Math.floor((c.time + 3 * 86400) / 604800) * 604800 - 3 * 86400;
    const existing = buckets.get(mondayKey);
    if (!existing) {
      buckets.set(mondayKey, {
        time: mondayKey,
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

async function fetchBiquoteSpotCandles(
  interval: IntervalKey,
  limit: number,
): Promise<{ candles: RawCandle[]; source: string }> {
  const queryInterval = interval === '1w' ? '1d' : interval;
  const reqLimit = interval === '1w' ? 1000 : Math.min(1500, Math.max(200, limit));
  const url = `https://biquote.io/api/XAUUSD/ohlc?interval=${encodeURIComponent(queryInterval)}&limit=${reqLimit}`;
  const json = (await fetchJsonWithTimeout(url, 4200)) as {
    bars?: Array<{
      openTime?: string;
      open?: number;
      high?: number;
      low?: number;
      close?: number;
      volume?: number;
      tickVolume?: number;
    }>;
  };
  if (!Array.isArray(json?.bars) || json.bars.length < 20) {
    throw new Error('Biquote XAUUSD OHLC empty');
  }

  const parsed: RawCandle[] = [];
  for (const b of json.bars) {
    const ms = b?.openTime ? Date.parse(b.openTime) : NaN;
    const time = Number.isFinite(ms) ? Math.floor(ms / 1000) : NaN;
    const open = Number(Number(b?.open).toFixed(2));
    const high = Number(Number(b?.high).toFixed(2));
    const low = Number(Number(b?.low).toFixed(2));
    const close = Number(Number(b?.close).toFixed(2));
    const tv = Number(b?.tickVolume);
    const vol = Number(b?.volume);
    const volume =
      Number.isFinite(tv) && tv > 0
        ? tv
        : Number.isFinite(vol) && vol >= 0
          ? vol
          : 0;
    parsed.push({ time, open, high, low, close, volume });
  }

  let clean = sanitizeCandles(parsed);
  if (interval === '1w') {
    clean = aggregateWeeklyMondayUtc(clean);
  }
  if (clean.length < 20) {
    throw new Error('Insufficient Biquote XAUUSD candles');
  }
  return { candles: clean.slice(-limit), source: 'Biquote Spot (XAUUSD)' };
}

function medianNumber(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function stitchSpotWithHistoricalTail(
  spotCandles: RawCandle[],
  tailCandles: RawCandle[],
  interval: IntervalKey,
  limit: number,
  decimals = 2,
): { candles: RawCandle[]; stitched: boolean } {
  if (spotCandles.length >= limit || tailCandles.length === 0) {
    return { candles: spotCandles.slice(-limit), stitched: false };
  }

  const stepSec = INTERVAL_SECONDS[interval];
  const firstSpotTime = spotCandles[0].time;
  const maxMatchDelta = Math.max(60, Math.floor(stepSec * 0.55));

  const priceRatios: number[] = [];
  const volRatios: number[] = [];

  for (const s of spotCandles.slice(0, 32)) {
    let bestTail: RawCandle | null = null;
    let bestDist = Infinity;
    for (const t of tailCandles) {
      const dist = Math.abs(t.time - s.time);
      if (dist <= maxMatchDelta && dist < bestDist) {
        bestDist = dist;
        bestTail = t;
      }
    }
    if (bestTail && bestTail.close > 0) {
      const pr = s.close / bestTail.close;
      if (pr >= 0.95 && pr <= 1.05) priceRatios.push(pr);
      if (bestTail.volume > 0 && s.volume > 0) {
        const vr = s.volume / bestTail.volume;
        if (vr >= 0.01 && vr <= 1000) volRatios.push(vr);
      }
    }
    if (priceRatios.length >= 10) break;
  }

  let priceFactor = 1;
  if (priceRatios.length > 0) {
    priceFactor = medianNumber(priceRatios);
  } else {
    const lastSpot = spotCandles[spotCandles.length - 1];
    const lastTail = tailCandles[tailCandles.length - 1];
    if (lastTail && lastTail.close > 0) {
      const r = lastSpot.close / lastTail.close;
      if (r >= 0.95 && r <= 1.05) priceFactor = r;
    }
  }
  const volFactor = volRatios.length > 0 ? medianNumber(volRatios) : 1;

  const cutoffTime = firstSpotTime - Math.floor(stepSec * 0.45);
  const scaledTail: RawCandle[] = [];
  for (const t of tailCandles) {
    if (t.time >= cutoffTime) continue;
    scaledTail.push({
      time: t.time,
      open: Number((t.open * priceFactor).toFixed(decimals)),
      high: Number((t.high * priceFactor).toFixed(decimals)),
      low: Number((t.low * priceFactor).toFixed(decimals)),
      close: Number((t.close * priceFactor).toFixed(decimals)),
      volume: Math.max(0, Math.round(t.volume * volFactor)),
    });
  }

  if (scaledTail.length === 0) {
    return { candles: spotCandles.slice(-limit), stitched: false };
  }

  const merged = sanitizeCandles([...scaledTail, ...spotCandles]).slice(-limit);
  return { candles: merged, stitched: true };
}

function calibrateCandlesToSpot(
  candles: RawCandle[],
  spotPrice: number,
  decimals = 2,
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
      open: Number((c.open * factor).toFixed(decimals)),
      high: Number((c.high * factor).toFixed(decimals)),
      low: Number((c.low * factor).toFixed(decimals)),
      close: Number((c.close * factor).toFixed(decimals)),
      volume: c.volume,
    })),
  };
}

// NOTE (v2.7.0): Live API handlers never fabricate candles when upstream feeds fail.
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
  const priceDecimals = 2;

  if (!VALID_SYMBOLS.has(symbolRaw)) {
    return { status: 400, body: { error: 'Unsupported symbol. Only XAUUSD is supported.' }, cacheSeconds: 0 };
  }
  if (!VALID_INTERVALS.has(intervalRaw)) {
    return {
      status: 400,
      body: { error: 'Unsupported interval. Use 1m, 5m, 15m, 30m, 1h, 4h, 1d, or 1w.' },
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
  // Bucket upstream fetch/cache limits into multiples of 100 so arbitrary ?limit= values cannot bypass cache.
  const fetchLimit = Math.min(4000, Math.ceil(limit / 100) * 100);
  const cacheKey = `${symbolRaw}:${intervalRaw}:${fetchLimit}`;

  const slicePayload = (data: CandlesPayload): CandlesPayload => {
    if (data.candles.length <= limit) return data;
    const sliced = data.candles.slice(-limit);
    return {
      ...data,
      candles: sliced,
      change24hPct: compute24hChange(sliced, intervalRaw),
    };
  };

  const cached = candlesCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    const isErr = cached.data.isFallback;
    return {
      status: isErr ? 503 : 200,
      body: isErr ? cached.data : slicePayload(cached.data),
      cacheSeconds: isErr ? 0 : 4,
    };
  }

  if (ALLOW_SHARED_INFLIGHT) {
    const existingFlight = inFlightCandles.get(cacheKey);
    if (existingFlight) {
      return existingFlight.then((res) => {
        if (res.status !== 200 || !('candles' in res.body)) return res;
        return { ...res, body: slicePayload(res.body) };
      });
    }
  }

  const flight = (async () => {
    try {
      let payload: CandlesPayload | null = null;
      let usedTwelveData = false;

      // Prefer Twelve Data real spot OHLC when TWELVEDATA_API_KEY is configured
      if (tdKey) {
        try {
          const tdData = await fetchTwelveDataCandles(symbolRaw, intervalRaw, fetchLimit, tdKey);
          const last = tdData.candles[tdData.candles.length - 1];
          usedTwelveData = true;
          payload = {
            symbol: symbolRaw,
            interval: intervalRaw,
            candles: tdData.candles,
            source: tdData.source,
            spotPrice: last?.close ?? null,
            basisCalibrated: false,
            isLive: true,
            isFallback: false,
            change24hPct: compute24hChange(tdData.candles, intervalRaw),
            fetchedAt: new Date().toISOString(),
            connectionStatus: 'CONNECTED',
          };
        } catch (err) {
          if (typeof process !== 'undefined' && process.env?.DEBUG_MARKET_FEED === '1') {
            console.warn('[marketApi] TwelveData candles fallback:', err instanceof Error ? err.message : err);
          }
        }
      }

      if (!payload) {
        const logFallback = (label: string, err: unknown) => {
          if (typeof process !== 'undefined' && process.env?.DEBUG_MARKET_FEED === '1') {
            console.warn(`[marketApi] ${label} fallback:`, err instanceof Error ? err.message : err);
          }
          return null;
        };
        const [spotResult, biquoteRes, historyRes] = await Promise.all([
          fetchGoldSpotPrice(),
          fetchBiquoteSpotCandles(intervalRaw, fetchLimit).catch((err) => logFallback('Biquote candles', err)),
          (async () => {
            try {
              return await fetchYahooFutures('XAUUSD', intervalRaw, fetchLimit);
            } catch (err) {
              logFallback('Yahoo Futures', err);
              return await fetchBinanceKlines('PAXGUSDT', intervalRaw, fetchLimit);
            }
          })().catch((err) => logFallback('History candles', err)),
        ]);

        let finalCandles: RawCandle[] = [];
        let basisCalibrated = false;
        let sourceLabel = 'DATA UNAVAILABLE';

        if (biquoteRes && biquoteRes.candles.length >= 20) {
          if (biquoteRes.candles.length < fetchLimit && historyRes && historyRes.candles.length >= 20) {
            const stitched = stitchSpotWithHistoricalTail(
              biquoteRes.candles,
              historyRes.candles,
              intervalRaw,
              fetchLimit,
              priceDecimals,
            );
            finalCandles = stitched.candles;
            basisCalibrated = stitched.stitched;
            sourceLabel = stitched.stitched
              ? `${biquoteRes.source} + ${historyRes.source}`
              : biquoteRes.source;
          } else {
            finalCandles = biquoteRes.candles.slice(-fetchLimit);
            sourceLabel = biquoteRes.source;
          }
        } else if (historyRes && historyRes.candles.length >= 20) {
          finalCandles = historyRes.candles;
          sourceLabel = historyRes.source;
          if (spotResult) {
            const calibrated = calibrateCandlesToSpot(finalCandles, spotResult.price, priceDecimals);
            if (calibrated.applied) {
              finalCandles = calibrated.candles;
              basisCalibrated = true;
              sourceLabel = `${historyRes.source} → ${spotResult.source}`;
            }
          }
        } else {
          throw new Error('Both Spot XAUUSD and COMEX/Binance history feeds unavailable');
        }

        const lastBarTime = finalCandles[finalCandles.length - 1]?.time ?? 0;
        const barAgeSec = Math.max(0, Math.floor(Date.now() / 1000) - lastBarTime);
        const maxLiveAge = Math.max(1800, INTERVAL_SECONDS[intervalRaw] * 3);
        const isDelayed = barAgeSec > maxLiveAge;

        payload = {
          symbol: symbolRaw,
          interval: intervalRaw,
          candles: finalCandles,
          source: sourceLabel,
          spotPrice: spotResult?.price ?? finalCandles[finalCandles.length - 1]?.close ?? null,
          basisCalibrated,
          isLive: !isDelayed,
          isFallback: false,
          change24hPct: compute24hChange(finalCandles, intervalRaw),
          fetchedAt: new Date().toISOString(),
          connectionStatus: isDelayed ? 'DELAYED' : 'CONNECTED',
        };
      }

      const ttlMs = usedTwelveData
        ? intervalRaw === '1m'
          ? 24_000
          : intervalRaw === '5m'
            ? 35_000
            : intervalRaw === '15m' || intervalRaw === '30m'
              ? 45_000
              : 75_000
        : intervalRaw === '1m'
          ? 6_000
          : intervalRaw === '5m'
            ? 10_000
            : intervalRaw === '15m' || intervalRaw === '30m'
              ? 16_000
              : 24_000;
      pruneCache(candlesCache, 128);
      candlesCache.set(cacheKey, { expiresAt: Date.now() + ttlMs, data: payload });
      return { status: 200, body: slicePayload(payload), cacheSeconds: Math.round(ttlMs / 1000) };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Upstream market data unavailable';
      // v2.7.0 non-negotiable rule: NEVER invent or simulate candles in live mode.
      const payload: CandlesPayload = {
        symbol: symbolRaw,
        interval: intervalRaw,
        candles: [],
        source: 'DATA UNAVAILABLE',
        spotPrice: null,
        basisCalibrated: false,
        isLive: false,
        isFallback: true,
        change24hPct: 0,
        fetchedAt: new Date().toISOString(),
        connectionStatus: 'LIVE_UNAVAILABLE',
        warning: `DATA UNAVAILABLE — Live feeds unreachable (${message}).`,
      };
      pruneCache(candlesCache, 128);
      candlesCache.set(cacheKey, { expiresAt: Date.now() + 5_000, data: payload });
      return { status: 503, body: payload, cacheSeconds: 0 };
    } finally {
      if (ALLOW_SHARED_INFLIGHT) inFlightCandles.delete(cacheKey);
    }
  })();

  if (ALLOW_SHARED_INFLIGHT) inFlightCandles.set(cacheKey, flight);
  return flight;
}

export async function handleQuoteRequest(
  symbolParam: string | null | undefined,
  apiKeys?: MarketApiKeys,
): Promise<{ status: number; body: QuotePayload | { symbol?: SymbolKey; isLive?: boolean; error: string }; cacheSeconds: number }> {
  const symbolRaw = String(symbolParam ?? 'XAUUSD').toUpperCase() as SymbolKey;
  if (!VALID_SYMBOLS.has(symbolRaw)) {
    return { status: 400, body: { error: 'Unsupported symbol. Only XAUUSD is supported.' }, cacheSeconds: 0 };
  }

  const priceDecimals = 2;
  const tdKey = normalizeApiKey(apiKeys?.twelveDataApiKey);
  const cached = quoteCache.get(symbolRaw);
  if (cached && cached.expiresAt > Date.now()) {
    return { status: 200, body: cached.data, cacheSeconds: 1 };
  }

  if (ALLOW_SHARED_INFLIGHT) {
    const existingFlight = inFlightQuotes.get(symbolRaw);
    if (existingFlight) return existingFlight;
  }

  const flight = (async () => {
    try {
      let payload: QuotePayload | null = null;
      let usedTwelveData = false;

      if (tdKey) {
        try {
          const td = await fetchTwelveDataPrice(symbolRaw, tdKey);
          usedTwelveData = true;
          payload = {
            symbol: symbolRaw,
            price: Number(td.price.toFixed(priceDecimals)),
            source: td.source,
            isLive: true,
            fetchedAt: new Date().toISOString(),
          };
        } catch (err) {
          void err; // Graceful fallback to Gold-API Spot / PAXGUSDT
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
            consensusCount: spot.consensusCount,
            spotSpreadUsd: spot.spotSpreadUsd,
          };
        } else {
          const paxg = (await fetchJsonWithTimeout(
            'https://data-api.binance.vision/api/v3/ticker/bookTicker?symbol=PAXGUSDT',
            1300,
          )) as { bidPrice?: string; askPrice?: string };
          const bid = Number(paxg?.bidPrice);
          const ask = Number(paxg?.askPrice);
          const price =
            Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask > 0
              ? (bid + ask) / 2
              : NaN;
          if (!Number.isFinite(price) || price <= 0) throw new Error('No gold quote available');
          payload = {
            symbol: 'XAUUSD',
            price: Number(price.toFixed(2)),
            source: 'Binance Vision (PAXGUSDT)',
            isLive: true,
            fetchedAt: new Date().toISOString(),
            consensusCount: 1,
            spotSpreadUsd: Number(Math.max(0, ask - bid).toFixed(2)),
          };
        }
      }

      const ttlMs = usedTwelveData ? 4_000 : 1_500;
      pruneCache(quoteCache, 16);
      quoteCache.set(symbolRaw, { expiresAt: Date.now() + ttlMs, data: payload });
      return { status: 200, body: payload, cacheSeconds: usedTwelveData ? 4 : 1 };
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Live quote temporarily unavailable';
      return {
        status: 503,
        body: {
          symbol: symbolRaw,
          isLive: false,
          error: detail || 'Live quote temporarily unavailable',
        },
        cacheSeconds: 0,
      };
    } finally {
      if (ALLOW_SHARED_INFLIGHT) inFlightQuotes.delete(symbolRaw);
    }
  })();

  if (ALLOW_SHARED_INFLIGHT) inFlightQuotes.set(symbolRaw, flight);
  return flight;
}

interface RawBookEntry {
  price: number;
  qtyOz: number;
}

interface RawVenueBook {
  id: string;
  venue: string;
  pair: string;
  bids: RawBookEntry[];
  asks: RawBookEntry[];
}

function parseDepthTuples(rows: unknown, maxLevels = 60): RawBookEntry[] {
  if (!Array.isArray(rows)) return [];
  const out: RawBookEntry[] = [];
  for (let i = 0; i < rows.length && out.length < maxLevels; i++) {
    const r = rows[i] as (string | number)[];
    if (!Array.isArray(r) || r.length < 2) continue;
    const price = Number(r[0]);
    const qtyOz = Number(r[1]);
    if (Number.isFinite(price) && price > 500 && Number.isFinite(qtyOz) && qtyOz > 0) {
      out.push({ price, qtyOz });
    }
  }
  return out;
}

async function fetchBinanceDepth(): Promise<RawVenueBook> {
  const json = (await fetchJsonWithTimeout(
    'https://data-api.binance.vision/api/v3/depth?symbol=PAXGUSDT&limit=100',
    2600,
  )) as { bids?: unknown; asks?: unknown };
  const bids = parseDepthTuples(json?.bids, 100);
  const asks = parseDepthTuples(json?.asks, 100);
  if (bids.length === 0 || asks.length === 0) throw new Error('Empty Binance depth');
  return { id: 'binance-paxg', venue: 'Binance', pair: 'PAXG/USDT', bids, asks };
}

async function fetchKrakenDepth(pair: 'PAXGUSD' | 'XAUTUSD'): Promise<RawVenueBook> {
  const json = (await fetchJsonWithTimeout(
    `https://api.kraken.com/0/public/Depth?pair=${pair}&count=50`,
    2600,
  )) as { error?: unknown[]; result?: Record<string, { bids?: unknown; asks?: unknown }> };
  const firstKey = json?.result ? Object.keys(json.result)[0] : undefined;
  const book = firstKey ? json.result?.[firstKey] : undefined;
  const bids = parseDepthTuples(book?.bids, 50);
  const asks = parseDepthTuples(book?.asks, 50);
  if (bids.length === 0 || asks.length === 0) throw new Error(`Empty Kraken ${pair} depth`);
  return {
    id: `kraken-${pair.toLowerCase()}`,
    venue: 'Kraken',
    pair: pair === 'PAXGUSD' ? 'PAXG/USD' : 'XAUT/USD',
    bids,
    asks,
  };
}

async function fetchCoinbaseDepth(): Promise<RawVenueBook> {
  const json = (await fetchJsonWithTimeout(
    'https://api.exchange.coinbase.com/products/PAXG-USD/book?level=2',
    2600,
  )) as { bids?: unknown; asks?: unknown };
  const bids = parseDepthTuples(json?.bids, 50);
  const asks = parseDepthTuples(json?.asks, 50);
  if (bids.length === 0 || asks.length === 0) throw new Error('Empty Coinbase depth');
  return { id: 'coinbase-paxg', venue: 'Coinbase', pair: 'PAXG/USD', bids, asks };
}

async function fetchOkxDepth(): Promise<RawVenueBook> {
  const json = (await fetchJsonWithTimeout(
    'https://www.okx.com/api/v5/market/books?instId=XAUT-USDT&sz=50',
    2600,
  )) as { data?: Array<{ bids?: unknown; asks?: unknown }> };
  const book = json?.data?.[0];
  const bids = parseDepthTuples(book?.bids, 50);
  const asks = parseDepthTuples(book?.asks, 50);
  if (bids.length === 0 || asks.length === 0) throw new Error('Empty OKX depth');
  return { id: 'okx-xaut', venue: 'OKX', pair: 'XAUT/USDT', bids, asks };
}

async function fetchBybitDepth(): Promise<RawVenueBook> {
  const json = (await fetchJsonWithTimeout(
    'https://api.bybit.com/v5/market/orderbook?category=spot&symbol=XAUTUSDT&limit=50',
    2600,
  )) as { result?: { b?: unknown; a?: unknown } };
  const bids = parseDepthTuples(json?.result?.b, 50);
  const asks = parseDepthTuples(json?.result?.a, 50);
  if (bids.length === 0 || asks.length === 0) throw new Error('Empty Bybit depth');
  return { id: 'bybit-xaut', venue: 'Bybit', pair: 'XAUT/USDT', bids, asks };
}

export async function handleDepthRequest(
  symbolParam: string | null | undefined,
  apiKeys?: MarketApiKeys,
): Promise<{ status: number; body: MarketDepthPayload | { symbol?: SymbolKey; isLive?: boolean; error: string }; cacheSeconds: number }> {
  const symbolRaw = String(symbolParam ?? 'XAUUSD').toUpperCase() as SymbolKey;
  if (!VALID_SYMBOLS.has(symbolRaw)) {
    return { status: 400, body: { error: 'Unsupported symbol. Only XAUUSD is supported.' }, cacheSeconds: 0 };
  }

  const cached = depthCache.get(symbolRaw);
  if (cached && cached.expiresAt > Date.now()) {
    return { status: 200, body: cached.data, cacheSeconds: 2 };
  }

  if (ALLOW_SHARED_INFLIGHT) {
    const existingFlight = inFlightDepth.get(symbolRaw);
    if (existingFlight) return existingFlight;
  }

  const tdKey = normalizeApiKey(apiKeys?.twelveDataApiKey);

  const flight = (async () => {
    try {
      const [spotConsensusRes, tdSpotRes, ...venueResults] = await Promise.allSettled([
        fetchGoldSpotPrice(),
        tdKey ? fetchTwelveDataPrice('XAUUSD', tdKey) : Promise.resolve(null),
        fetchBinanceDepth(),
        fetchKrakenDepth('PAXGUSD'),
        fetchCoinbaseDepth(),
        fetchKrakenDepth('XAUTUSD'),
        fetchOkxDepth(),
        fetchBybitDepth(),
      ]);

      const rawSpot = spotConsensusRes.status === 'fulfilled' ? spotConsensusRes.value : null;
      const tdSpot = tdSpotRes.status === 'fulfilled' ? tdSpotRes.value : null;
      const spotPrice = tdSpot?.price ?? rawSpot?.price ?? null;
      const spotSourcesCount = rawSpot ? rawSpot.consensusCount + (tdSpot ? 1 : 0) : tdSpot ? 1 : 0;
      const spotSpreadUsd = rawSpot?.spotSpreadUsd ?? 0;

      const rawVenues: RawVenueBook[] = [];
      for (const r of venueResults) {
        if (r.status === 'fulfilled') rawVenues.push(r.value);
      }

      if (rawVenues.length === 0) {
        throw new Error('All gold exchange L2 order books unreachable');
      }

      const venueMids = rawVenues
        .map((rv) => {
          const b0 = Math.max(...rv.bids.map((x) => x.price));
          const a0 = Math.min(...rv.asks.map((x) => x.price));
          return (b0 + a0) / 2;
        })
        .filter((m) => Number.isFinite(m) && m > 500)
        .sort((a, b) => a - b);
      const anchorPrice =
        spotPrice ??
        (venueMids.length > 0 ? venueMids[Math.floor(venueMids.length / 2)] : null);

      const venues: ExchangeDepthSummary[] = [];
      const bidBuckets = new Map<number, { qtyOz: number; usd: number; venues: Set<string> }>();
      const askBuckets = new Map<number, { qtyOz: number; usd: number; venues: Set<string> }>();

      const tickSize = 0.5;
      const bucketPrice = (p: number, isBid: boolean) =>
        isBid ? Math.floor(p / tickSize) * tickSize : Math.ceil(p / tickSize) * tickSize;

      let totalBidOz = 0;
      let totalAskOz = 0;
      let totalBidUsd = 0;
      let totalAskUsd = 0;
      let microNum = 0;
      let microDen = 0;
      let aggBestBid = -Infinity;
      let aggBestAsk = Infinity;
      let basisAligned = false;

      for (const v of rawVenues) {
        const bidsSorted = [...v.bids].sort((a, b) => b.price - a.price);
        const asksSorted = [...v.asks].sort((a, b) => a.price - b.price);
        const bestBidRaw = bidsSorted[0].price;
        const bestAskRaw = asksSorted[0].price;
        if (bestAskRaw <= 0 || bestBidRaw <= 0 || bestAskRaw <= bestBidRaw) continue;

        const venueMid = (bestBidRaw + bestAskRaw) / 2;
        const spreadUsd = Math.max(0, bestAskRaw - bestBidRaw);
        const spreadBps = venueMid > 0 ? Number(((spreadUsd / venueMid) * 10_000).toFixed(2)) : 0;

        const canAlign = anchorPrice !== null && Math.abs(anchorPrice - venueMid) / venueMid <= 0.035;
        if (anchorPrice !== null && !canAlign) continue;
        const offset = canAlign && anchorPrice !== null ? anchorPrice - venueMid : 0;
        if (canAlign && spotPrice !== null) basisAligned = true;

        const alignedBidTop = bestBidRaw + offset;
        const alignedAskTop = bestAskRaw + offset;
        if (alignedBidTop > aggBestBid) aggBestBid = alignedBidTop;
        if (alignedAskTop < aggBestAsk) aggBestAsk = alignedAskTop;

        const topBidQty = bidsSorted[0].qtyOz;
        const topAskQty = asksSorted[0].qtyOz;
        if (topBidQty + topAskQty > 0) {
          const vMicro = (alignedBidTop * topAskQty + alignedAskTop * topBidQty) / (topBidQty + topAskQty);
          const weight = topBidQty + topAskQty;
          microNum += vMicro * weight;
          microDen += weight;
        }

        // Measure liquidity depth within ±1.2% of venue mid
        const bandLo = venueMid * 0.988;
        const bandHi = venueMid * 1.012;
        let vBidOz = 0;
        let vAskOz = 0;

        for (const b of bidsSorted) {
          if (b.price < bandLo) break;
          vBidOz += b.qtyOz;
          const pAligned = b.price + offset;
          totalBidOz += b.qtyOz;
          totalBidUsd += b.qtyOz * pAligned;
          const key = Number(bucketPrice(pAligned, true).toFixed(2));
          const prev = bidBuckets.get(key);
          if (prev) {
            prev.qtyOz += b.qtyOz;
            prev.usd += b.qtyOz * pAligned;
            prev.venues.add(v.id);
          } else {
            bidBuckets.set(key, { qtyOz: b.qtyOz, usd: b.qtyOz * pAligned, venues: new Set([v.id]) });
          }
        }

        for (const a of asksSorted) {
          if (a.price > bandHi) break;
          vAskOz += a.qtyOz;
          const pAligned = a.price + offset;
          totalAskOz += a.qtyOz;
          totalAskUsd += a.qtyOz * pAligned;
          const key = Number(bucketPrice(pAligned, false).toFixed(2));
          const prev = askBuckets.get(key);
          if (prev) {
            prev.qtyOz += a.qtyOz;
            prev.usd += a.qtyOz * pAligned;
            prev.venues.add(v.id);
          } else {
            askBuckets.set(key, { qtyOz: a.qtyOz, usd: a.qtyOz * pAligned, venues: new Set([v.id]) });
          }
        }

        const vImb = vBidOz + vAskOz > 0 ? (vBidOz - vAskOz) / (vBidOz + vAskOz) : 0;
        venues.push({
          id: v.id,
          venue: v.venue,
          pair: v.pair,
          bestBid: Number(bestBidRaw.toFixed(2)),
          bestAsk: Number(bestAskRaw.toFixed(2)),
          mid: Number(venueMid.toFixed(2)),
          spreadUsd: Number(spreadUsd.toFixed(2)),
          spreadBps,
          basisToSpot: spotPrice !== null ? Number((venueMid - spotPrice).toFixed(2)) : 0,
          bidQtyOz: Number(vBidOz.toFixed(2)),
          askQtyOz: Number(vAskOz.toFixed(2)),
          imbalance: Number(vImb.toFixed(3)),
        });
      }

      if (venues.length === 0) throw new Error('No valid gold L2 depth venues');
      venues.sort((a, b) => (b.bidQtyOz + b.askQtyOz) - (a.bidQtyOz + a.askQtyOz));

      if (
        !Number.isFinite(aggBestBid) ||
        !Number.isFinite(aggBestAsk) ||
        aggBestBid <= 0 ||
        aggBestAsk <= 0 ||
        aggBestAsk <= aggBestBid
      ) {
        throw new Error('Invalid aggregated gold order book');
      }

      const bestBid = Math.floor(aggBestBid * 100) / 100;
      const bestAsk = Math.ceil(aggBestAsk * 100) / 100;
      const midPrice =
        basisAligned && spotPrice !== null
          ? Number(spotPrice.toFixed(2))
          : Number(((bestBid + bestAsk) / 2).toFixed(2));
      const microprice = microDen > 0 ? Number((microNum / microDen).toFixed(2)) : midPrice;
      const spreadUsd = Number(Math.max(0, bestAsk - bestBid).toFixed(2));
      const spreadBps = midPrice > 0 ? Number(((spreadUsd / midPrice) * 10_000).toFixed(2)) : 0;

      const sortedBidsRaw = Array.from(bidBuckets.entries())
        .sort((a, b) => b[0] - a[0])
        .slice(0, 10);
      const sortedAsksRaw = Array.from(askBuckets.entries())
        .sort((a, b) => a[0] - b[0])
        .slice(0, 10);

      let bidCum = 0;
      const bidMaxCum = sortedBidsRaw.reduce((acc, [, v]) => acc + v.qtyOz, 0);
      const bids: DepthLevel[] = sortedBidsRaw.map(([price, val]) => {
        bidCum += val.qtyOz;
        return {
          price,
          qtyOz: Number(val.qtyOz.toFixed(2)),
          usd: Math.round(val.usd),
          cumOz: Number(bidCum.toFixed(2)),
          depthPct: bidMaxCum > 0 ? Math.round((bidCum / bidMaxCum) * 100) : 0,
          venuesCount: val.venues.size,
        };
      });

      let askCum = 0;
      const askMaxCum = sortedAsksRaw.reduce((acc, [, v]) => acc + v.qtyOz, 0);
      const asks: DepthLevel[] = sortedAsksRaw.map(([price, val]) => {
        askCum += val.qtyOz;
        return {
          price,
          qtyOz: Number(val.qtyOz.toFixed(2)),
          usd: Math.round(val.usd),
          cumOz: Number(askCum.toFixed(2)),
          depthPct: askMaxCum > 0 ? Math.round((askCum / askMaxCum) * 100) : 0,
          venuesCount: val.venues.size,
        };
      });

      // Detect strongest Bid & Ask liquidity walls from full consolidated buckets
      let bidWall: LiquidityWall | null = null;
      for (const [price, val] of bidBuckets) {
        if (!bidWall || val.qtyOz > bidWall.qtyOz) {
          bidWall = { price, qtyOz: Number(val.qtyOz.toFixed(2)), usd: Math.round(val.usd) };
        }
      }
      let askWall: LiquidityWall | null = null;
      for (const [price, val] of askBuckets) {
        if (!askWall || val.qtyOz > askWall.qtyOz) {
          askWall = { price, qtyOz: Number(val.qtyOz.toFixed(2)), usd: Math.round(val.usd) };
        }
      }

      const denomOz = totalBidOz + totalAskOz;
      const imbalance = denomOz > 0 ? Number(((totalBidOz - totalAskOz) / denomOz).toFixed(3)) : 0;
      const buyPressurePct = denomOz > 0 ? Math.round((totalBidOz / denomOz) * 100) : 50;

      const payload: MarketDepthPayload = {
        symbol: symbolRaw,
        spotConsensus: spotPrice !== null ? Number(spotPrice.toFixed(2)) : null,
        spotSourcesCount,
        spotSpreadUsd,
        bestBid,
        bestAsk,
        midPrice,
        microprice,
        spreadUsd,
        spreadBps,
        totalBidOz: Number(totalBidOz.toFixed(2)),
        totalAskOz: Number(totalAskOz.toFixed(2)),
        totalBidUsd: Math.round(totalBidUsd),
        totalAskUsd: Math.round(totalAskUsd),
        imbalance,
        buyPressurePct,
        bidWall,
        askWall,
        bids,
        asks,
        venues,
        venueCount: venues.length,
        basisAligned,
        isLive: true,
        fetchedAt: new Date().toISOString(),
      };

      pruneCache(depthCache, 8);
      depthCache.set(symbolRaw, { expiresAt: Date.now() + 4_000, data: payload });
      return { status: 200, body: payload, cacheSeconds: 4 };
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Exchange gold order books temporarily unavailable';
      return {
        status: 503,
        body: {
          symbol: symbolRaw,
          isLive: false,
          error: detail || 'Exchange gold order books temporarily unavailable',
        },
        cacheSeconds: 0,
      };
    } finally {
      if (ALLOW_SHARED_INFLIGHT) inFlightDepth.delete(symbolRaw);
    }
  })();

  if (ALLOW_SHARED_INFLIGHT) inFlightDepth.set(symbolRaw, flight);
  return flight;
}

interface RawVenueTrade {
  venue: string;
  pair: string;
  id: string;
  side: 'BUY' | 'SELL';
  price: number;
  qtyOz: number;
  timeMs: number;
}

async function fetchBinanceTrades(): Promise<RawVenueTrade[]> {
  const json = (await fetchJsonWithTimeout(
    'https://data-api.binance.vision/api/v3/trades?symbol=PAXGUSDT&limit=40',
    2500,
  )) as Array<{ id?: number | string; price?: string; qty?: string; time?: number; isBuyerMaker?: boolean }>;
  if (!Array.isArray(json)) throw new Error('Empty Binance trades');
  const out: RawVenueTrade[] = [];
  for (const r of json) {
    const price = Number(r?.price);
    const qtyOz = Number(r?.qty);
    const timeMs = Number(r?.time);
    if (!Number.isFinite(price) || price <= 500 || !Number.isFinite(qtyOz) || qtyOz <= 0 || !Number.isFinite(timeMs)) continue;
    // isBuyerMaker === false => buyer was taker => aggressive BUY
    out.push({
      venue: 'Binance',
      pair: 'PAXG/USDT',
      id: `bn-${String(r.id ?? `${timeMs}-${price}`)}`,
      side: r.isBuyerMaker === false ? 'BUY' : 'SELL',
      price,
      qtyOz,
      timeMs,
    });
  }
  if (out.length === 0) throw new Error('No valid Binance trades');
  return out;
}

async function fetchKrakenTrades(pair: 'PAXGUSD' | 'XAUTUSD'): Promise<RawVenueTrade[]> {
  const json = (await fetchJsonWithTimeout(
    `https://api.kraken.com/0/public/Trades?pair=${pair}&count=30`,
    2500,
  )) as { error?: string[]; result?: Record<string, unknown> };
  if (Array.isArray(json?.error) && json.error.length > 0) throw new Error('Kraken trades error');
  const rowsKey = Object.keys(json?.result ?? {}).find((k) => k !== 'last' && Array.isArray(json.result?.[k]));
  const rows = rowsKey ? (json.result?.[rowsKey] as unknown[]) : [];
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('Empty Kraken trades');
  const out: RawVenueTrade[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length < 4) continue;
    const price = Number(row[0]);
    const qtyOz = Number(row[1]);
    const timeSec = Number(row[2]);
    const sideRaw = String(row[3] ?? '').toLowerCase();
    if (!Number.isFinite(price) || price <= 500 || !Number.isFinite(qtyOz) || qtyOz <= 0 || !Number.isFinite(timeSec)) continue;
    out.push({
      venue: 'Kraken',
      pair: pair === 'PAXGUSD' ? 'PAXG/USD' : 'XAUT/USD',
      id: `kr-${pair}-${row[6] ?? `${timeSec}-${i}`}`,
      side: sideRaw === 'b' ? 'BUY' : 'SELL',
      price,
      qtyOz,
      timeMs: Math.round(timeSec * 1000),
    });
  }
  if (out.length === 0) throw new Error('No valid Kraken trades');
  return out;
}

async function fetchCoinbaseTrades(): Promise<RawVenueTrade[]> {
  const json = (await fetchJsonWithTimeout(
    'https://api.exchange.coinbase.com/products/PAXG-USD/trades?limit=30',
    2500,
  )) as Array<{ trade_id?: number | string; price?: string; size?: string; side?: string; time?: string }>;
  if (!Array.isArray(json)) throw new Error('Empty Coinbase trades');
  const out: RawVenueTrade[] = [];
  for (const r of json) {
    const price = Number(r?.price);
    const qtyOz = Number(r?.size);
    const timeMs = r?.time ? Date.parse(r.time) : NaN;
    if (!Number.isFinite(price) || price <= 500 || !Number.isFinite(qtyOz) || qtyOz <= 0 || !Number.isFinite(timeMs)) continue;
    // Coinbase `side` is the MAKER side: maker=sell => taker=BUY
    out.push({
      venue: 'Coinbase',
      pair: 'PAXG/USD',
      id: `cb-${String(r.trade_id ?? `${timeMs}-${price}`)}`,
      side: String(r.side ?? '').toLowerCase() === 'sell' ? 'BUY' : 'SELL',
      price,
      qtyOz,
      timeMs,
    });
  }
  if (out.length === 0) throw new Error('No valid Coinbase trades');
  return out;
}

async function fetchOkxTrades(): Promise<RawVenueTrade[]> {
  const json = (await fetchJsonWithTimeout(
    'https://www.okx.com/api/v5/market/trades?instId=XAUT-USDT&limit=30',
    2500,
  )) as { data?: Array<{ tradeId?: string; px?: string; sz?: string; side?: string; ts?: string }> };
  const rows = json?.data ?? [];
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('Empty OKX trades');
  const out: RawVenueTrade[] = [];
  for (const r of rows) {
    const price = Number(r?.px);
    const qtyOz = Number(r?.sz);
    const timeMs = Number(r?.ts);
    if (!Number.isFinite(price) || price <= 500 || !Number.isFinite(qtyOz) || qtyOz <= 0 || !Number.isFinite(timeMs)) continue;
    out.push({
      venue: 'OKX',
      pair: 'XAUT/USDT',
      id: `okx-${String(r.tradeId ?? `${timeMs}-${price}`)}`,
      side: String(r.side ?? '').toLowerCase() === 'buy' ? 'BUY' : 'SELL',
      price,
      qtyOz,
      timeMs,
    });
  }
  if (out.length === 0) throw new Error('No valid OKX trades');
  return out;
}

async function fetchBybitTrades(): Promise<RawVenueTrade[]> {
  const json = (await fetchJsonWithTimeout(
    'https://api.bybit.com/v5/market/recent-trade?category=spot&symbol=XAUTUSDT&limit=30',
    2500,
  )) as { result?: { list?: Array<{ execId?: string; price?: string; size?: string; side?: string; time?: string }> } };
  const rows = json?.result?.list ?? [];
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('Empty Bybit trades');
  const out: RawVenueTrade[] = [];
  for (const r of rows) {
    const price = Number(r?.price);
    const qtyOz = Number(r?.size);
    const timeMs = Number(r?.time);
    if (!Number.isFinite(price) || price <= 500 || !Number.isFinite(qtyOz) || qtyOz <= 0 || !Number.isFinite(timeMs)) continue;
    out.push({
      venue: 'Bybit',
      pair: 'XAUT/USDT',
      id: `bb-${String(r.execId ?? `${timeMs}-${price}`)}`,
      side: String(r.side ?? '').toLowerCase() === 'buy' ? 'BUY' : 'SELL',
      price,
      qtyOz,
      timeMs,
    });
  }
  if (out.length === 0) throw new Error('No valid Bybit trades');
  return out;
}

export async function handleTradesRequest(
  symbolParam: string | null | undefined,
  apiKeys?: MarketApiKeys,
): Promise<{ status: number; body: MarketTradesPayload | { symbol?: SymbolKey; isLive?: boolean; error: string }; cacheSeconds: number }> {
  const symbolRaw = String(symbolParam ?? 'XAUUSD').toUpperCase() as SymbolKey;
  if (!VALID_SYMBOLS.has(symbolRaw)) {
    return { status: 400, body: { error: 'Unsupported symbol. Only XAUUSD is supported.' }, cacheSeconds: 0 };
  }

  const cached = tradesCache.get(symbolRaw);
  if (cached && cached.expiresAt > Date.now()) {
    return { status: 200, body: cached.data, cacheSeconds: 2 };
  }

  if (ALLOW_SHARED_INFLIGHT) {
    const existingFlight = inFlightTrades.get(symbolRaw);
    if (existingFlight) return existingFlight;
  }

  const tdKey = normalizeApiKey(apiKeys?.twelveDataApiKey);

  const flight = (async () => {
    try {
      const [spotRes, tdSpotRes, ...tradeResults] = await Promise.allSettled([
        fetchGoldSpotPrice(),
        tdKey ? fetchTwelveDataPrice('XAUUSD', tdKey) : Promise.resolve(null),
        fetchBinanceTrades(),
        fetchKrakenTrades('PAXGUSD'),
        fetchCoinbaseTrades(),
        fetchKrakenTrades('XAUTUSD'),
        fetchOkxTrades(),
        fetchBybitTrades(),
      ]);

      const rawSpot = spotRes.status === 'fulfilled' ? spotRes.value : null;
      const tdSpot = tdSpotRes.status === 'fulfilled' ? tdSpotRes.value : null;
      const spotPrice = tdSpot?.price ?? rawSpot?.price ?? null;

      const venueBatches: RawVenueTrade[][] = [];
      for (const res of tradeResults) {
        if (res.status === 'fulfilled' && res.value.length > 0) {
          venueBatches.push(res.value);
        }
      }
      if (venueBatches.length === 0) {
        throw new Error('All gold exchange trade feeds unreachable');
      }

      // Compute median venue anchor price when spot price is unavailable
      const venueMedians = venueBatches
        .map((batch) => {
          const sorted = batch.map((t) => t.price).sort((a, b) => a - b);
          return sorted[Math.floor(sorted.length / 2)];
        })
        .filter((p) => Number.isFinite(p) && p > 500)
        .sort((a, b) => a - b);
      const anchorPrice =
        spotPrice ?? (venueMedians.length > 0 ? venueMedians[Math.floor(venueMedians.length / 2)] : null);

      const WHALE_USD_THRESHOLD = 18_000;
      const WHALE_OZ_THRESHOLD = 5.0;

      const alignedPrints: LiveTradePrint[] = [];
      const activeVenueSet = new Set<string>();
      let basisAligned = false;

      for (const batch of venueBatches) {
        const prices = batch.map((t) => t.price).sort((a, b) => a - b);
        const venueMed = prices[Math.floor(prices.length / 2)];
        const canAlign = anchorPrice !== null && Math.abs(anchorPrice - venueMed) / venueMed <= 0.035;
        if (anchorPrice !== null && !canAlign) continue;
        const offset = canAlign && anchorPrice !== null ? anchorPrice - venueMed : 0;
        if (canAlign && spotPrice !== null) basisAligned = true;

        activeVenueSet.add(batch[0].venue);
        for (const t of batch) {
          const pAligned = Number((t.price + offset).toFixed(2));
          if (!Number.isFinite(pAligned) || pAligned <= 0) continue;
          const usd = Math.round(pAligned * t.qtyOz);
          alignedPrints.push({
            id: t.id,
            venue: t.venue,
            pair: t.pair,
            side: t.side,
            price: pAligned,
            qtyOz: Number(t.qtyOz.toFixed(3)),
            usd,
            timeMs: t.timeMs,
            isWhale: usd >= WHALE_USD_THRESHOLD || t.qtyOz >= WHALE_OZ_THRESHOLD,
          });
        }
      }

      if (alignedPrints.length === 0) throw new Error('No basis-aligned trades available');

      // Sort newest -> oldest and keep top 120 for flow metrics, top 40 for UI tape
      alignedPrints.sort((a, b) => b.timeMs - a.timeMs);
      const windowTrades = alignedPrints.slice(0, 120);

      let buyOz = 0;
      let sellOz = 0;
      let buyUsd = 0;
      let sellUsd = 0;
      let pvSum = 0;
      let totalOz = 0;
      let whaleBuyOz = 0;
      let whaleSellOz = 0;
      let largeTradesCount = 0;

      for (const t of windowTrades) {
        pvSum += t.price * t.qtyOz;
        totalOz += t.qtyOz;
        if (t.side === 'BUY') {
          buyOz += t.qtyOz;
          buyUsd += t.usd;
          if (t.isWhale) whaleBuyOz += t.qtyOz;
        } else {
          sellOz += t.qtyOz;
          sellUsd += t.usd;
          if (t.isWhale) whaleSellOz += t.qtyOz;
        }
        if (t.isWhale) largeTradesCount += 1;
      }

      const deltaOz = buyOz - sellOz;
      const deltaPct = totalOz > 0 ? Math.round((deltaOz / totalOz) * 100) : 0;
      const buyAggressionPct = totalOz > 0 ? Math.round((buyOz / totalOz) * 100) : 50;
      const vwap = totalOz > 0 ? Number((pvSum / totalOz).toFixed(2)) : windowTrades[0].price;

      const oldestMs = windowTrades[windowTrades.length - 1].timeMs;
      const newestMs = windowTrades[0].timeMs;
      const spanMin = Math.max(0.25, (newestMs - oldestMs) / 60_000);
      const tradeVelocityPerMin = Number(Math.min(999, windowTrades.length / spanMin).toFixed(1));

      const whaleTotal = whaleBuyOz + whaleSellOz;
      const whaleBias: MarketTradesPayload['whaleBias'] =
        whaleTotal <= 0
          ? 'NEUTRAL'
          : whaleBuyOz > whaleSellOz * 1.35
            ? 'BUY'
            : whaleSellOz > whaleBuyOz * 1.35
              ? 'SELL'
              : 'NEUTRAL';

      const payload: MarketTradesPayload = {
        symbol: symbolRaw,
        spotConsensus: spotPrice !== null ? Number(spotPrice.toFixed(2)) : null,
        venueCount: activeVenueSet.size,
        venues: Array.from(activeVenueSet),
        basisAligned,
        tradeCount: windowTrades.length,
        buyOz: Number(buyOz.toFixed(2)),
        sellOz: Number(sellOz.toFixed(2)),
        buyUsd: Math.round(buyUsd),
        sellUsd: Math.round(sellUsd),
        deltaOz: Number(deltaOz.toFixed(2)),
        deltaPct,
        buyAggressionPct,
        vwap,
        tradeVelocityPerMin,
        largeTradesCount,
        whaleBias,
        trades: windowTrades.slice(0, 40),
        isLive: true,
        fetchedAt: new Date().toISOString(),
      };

      pruneCache(tradesCache, 8);
      tradesCache.set(symbolRaw, { expiresAt: Date.now() + 4_000, data: payload });
      return { status: 200, body: payload, cacheSeconds: 4 };
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Exchange gold live trade tape temporarily unavailable';
      return {
        status: 503,
        body: {
          symbol: symbolRaw,
          isLive: false,
          error: detail || 'Exchange gold live trade tape temporarily unavailable',
        },
        cacheSeconds: 0,
      };
    } finally {
      if (ALLOW_SHARED_INFLIGHT) inFlightTrades.delete(symbolRaw);
    }
  })();

  if (ALLOW_SHARED_INFLIGHT) inFlightTrades.set(symbolRaw, flight);
  return flight;
}

