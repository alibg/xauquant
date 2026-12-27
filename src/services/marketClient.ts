import type { Candle, MarketDataset, MarketSymbol, Timeframe } from '../quant/types';

export const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

export const RADAR_PAIRS: Array<{ symbol: MarketSymbol; interval: Timeframe }> = [
  { symbol: 'XAUUSD', interval: '15m' },
  { symbol: 'XAUUSD', interval: '1h' },
  { symbol: 'XAUUSD', interval: '4h' },
  { symbol: 'BTCUSD', interval: '15m' },
  { symbol: 'BTCUSD', interval: '1h' },
  { symbol: 'BTCUSD', interval: '4h' },
];

const BYBIT_CLIENT_IV: Record<Timeframe, string> = {
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '1h': '60',
  '4h': '240',
  '1d': 'D',
};

export function isPriceCompatible(price: number, refClose: number): boolean {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(refClose) || refClose <= 0) {
    return false;
  }
  return Math.abs(price - refClose) / refClose <= 0.25;
}

export function computeClient24hChange(candles: Candle[], interval: Timeframe): number {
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

function parseKlineRows(rows: Array<(string | number)[]>, sortAsc = false): Candle[] {
  const candles = rows
    .map((arr) => ({
      time: Math.floor(Number(arr[0]) / 1000),
      open: Number(arr[1]),
      high: Number(arr[2]),
      low: Number(arr[3]),
      close: Number(arr[4]),
      volume: Number(arr[5]),
    }))
    .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close) && c.close > 0);
  if (sortAsc) candles.sort((a, b) => a.time - b.time);
  return candles;
}

export async function fetchBrowserLiveDataset(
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
        const candles = parseKlineRows(rows);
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
          const candles = parseKlineRows(rows, true);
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
