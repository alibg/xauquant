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

export const INTERVAL_SECONDS: Record<IntervalKey, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
  '1w': 604800,
};

export function sanitizeCandles(list: RawCandle[]): RawCandle[] {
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

export function aggregateCandles(candles: RawCandle[], bucketSeconds: number): RawCandle[] {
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

export function aggregateWeeklyMondayUtc(daily: RawCandle[]): RawCandle[] {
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

export function compute24hChange(candles: RawCandle[], interval: IntervalKey): number {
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

export function medianNumber(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function stitchSpotWithHistoricalTail(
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

export function calibrateCandlesToSpot(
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
