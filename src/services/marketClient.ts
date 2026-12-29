import type { Candle, MarketDataset, MarketSymbol, Timeframe } from '../quant/types';

export const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];

export const RADAR_PAIRS: Array<{ symbol: MarketSymbol; interval: Timeframe }> = [
  ...TIMEFRAMES.map((interval) => ({ symbol: 'XAUUSD' as MarketSymbol, interval })),
  ...TIMEFRAMES.map((interval) => ({ symbol: 'XAGUSD' as MarketSymbol, interval })),
];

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

function parseKlineRows(rows: Array<(string | number)[]>): Candle[] {
  const byTime = new Map<number, Candle>();
  for (const arr of rows) {
    const time = Math.floor(Number(arr[0]) / 1000);
    const open = Number(arr[1]);
    const rawHigh = Number(arr[2]);
    const rawLow = Number(arr[3]);
    const close = Number(arr[4]);
    const rawVol = Number(arr[5]);
    if (
      !Number.isFinite(time) ||
      time <= 0 ||
      !Number.isFinite(open) ||
      open <= 0 ||
      !Number.isFinite(rawHigh) ||
      rawHigh <= 0 ||
      !Number.isFinite(rawLow) ||
      rawLow <= 0 ||
      !Number.isFinite(close) ||
      close <= 0
    ) {
      continue;
    }
    const high = Math.max(rawHigh, open, close);
    const low = Math.min(rawLow, open, close);
    const volume = Number.isFinite(rawVol) && rawVol >= 0 ? rawVol : 0;
    byTime.set(time, { time, open, high, low, close, volume });
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

export async function fetchBrowserLiveDataset(
  symbol: MarketSymbol,
  interval: Timeframe,
  limit: number,
  signal: AbortSignal,
): Promise<MarketDataset | null> {
  // Never substitute gold (PAXGUSDT) candles for silver (XAGUSD).
  if (symbol !== 'XAUUSD') return null;

  const pair = 'PAXGUSDT';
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
            connectionStatus: 'CONNECTED',
          };
        }
      }
    }
  } catch {
    if (signal.aborted) return null;
  }

  return null;
}
