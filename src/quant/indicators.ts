import type { Candle, DealingRange, KeyLevels, SwingPoint } from './types';

export function computeEMA(candles: Candle[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(candles.length).fill(null);
  if (candles.length < period || period <= 0) return out;

  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += candles[i].close;
  }
  let ema = sum / period;
  out[period - 1] = ema;

  for (let i = period; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function computeATR(candles: Candle[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;

  const trs: number[] = new Array(candles.length).fill(0);
  trs[0] = Math.max(0.0001, candles[0].high - candles[0].low);
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    trs[i] = Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose),
    );
  }

  let sum = 0;
  for (let i = 1; i <= period; i++) {
    sum += trs[i];
  }
  let atr = sum / period;
  out[period] = atr;

  for (let i = period + 1; i < candles.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out[i] = atr;
  }
  return out;
}

export function computeRSI(candles: Candle[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;

  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const delta = candles[i].close - candles[i - 1].close;
    if (delta >= 0) gains += delta;
    else losses -= delta;
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < candles.length; i++) {
    const delta = candles[i].close - candles[i - 1].close;
    const gain = delta > 0 ? delta : 0;
    const loss = delta < 0 ? -delta : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function computeVolumeRatio(candles: Candle[], period = 20): number[] {
  const out: number[] = new Array(candles.length).fill(1);
  let rollingSum = 0;
  for (let i = 0; i < candles.length; i++) {
    if (i >= period) {
      const avg = rollingSum / period;
      out[i] = avg > 0 ? candles[i].volume / avg : 1;
      rollingSum -= candles[i - period].volume;
    }
    rollingSum += candles[i].volume;
  }
  return out;
}

/**
 * Approximates buying vs. selling pressure per candle using Close Location Value (CLV):
 * delta = volume * ((close - low) - (high - close)) / (high - low)
 */
export function computeApproxDeltaAndCVD(candles: Candle[]): { barDelta: number[]; cvd: number[] } {
  const barDelta: number[] = new Array(candles.length).fill(0);
  const cvd: number[] = new Array(candles.length).fill(0);
  let cumulative = 0;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const span = c.high - c.low;
    const clv = span > 0 ? ((c.close - c.low) - (c.high - c.close)) / span : 0;
    const delta = c.volume * clv;
    barDelta[i] = Number(delta.toFixed(2));
    cumulative += delta;
    cvd[i] = Number(cumulative.toFixed(2));
  }

  return { barDelta, cvd };
}

/**
 * Rolling statistical Z-Score of price close vs SMA(period) to measure exhaustion stretch.
 */
export function computeZScore(candles: Candle[], period = 20): number[] {
  const out: number[] = new Array(candles.length).fill(0);
  if (candles.length < period) return out;

  for (let i = period - 1; i < candles.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += candles[j].close;
    const mean = sum / period;
    let varSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = candles[j].close - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(varSum / period);
    out[i] = std > 0 ? Number(((candles[i].close - mean) / std).toFixed(2)) : 0;
  }
  return out;
}

/**
 * Rolling percentile rank (0..100) of ATR(14) over the trailing window to detect dead chop vs expanded volatility.
 */
export function computeAtrPercentile(atr: Array<number | null>, window = 80): number[] {
  const out: number[] = new Array(atr.length).fill(50);
  for (let i = 0; i < atr.length; i++) {
    const cur = atr[i];
    if (cur === null) continue;
    const start = Math.max(0, i - window + 1);
    let count = 0;
    let below = 0;
    for (let j = start; j <= i; j++) {
      const v = atr[j];
      if (v === null) continue;
      count += 1;
      if (v <= cur) below += 1;
    }
    out[i] = count > 0 ? Math.round((below / count) * 100) : 50;
  }
  return out;
}

/**
 * True Wilder's ADX(14) with +DI / -DI for trend strength & exhaustion rollover detection.
 */
export function computeADX(
  candles: Candle[],
  period = 14,
): { adx: Array<number | null>; plusDI: Array<number | null>; minusDI: Array<number | null> } {
  const n = candles.length;
  const adx: Array<number | null> = new Array(n).fill(null);
  const plusDI: Array<number | null> = new Array(n).fill(null);
  const minusDI: Array<number | null> = new Array(n).fill(null);
  if (n <= period * 2) return { adx, plusDI, minusDI };

  const tr: number[] = new Array(n).fill(0);
  const dmPlus: number[] = new Array(n).fill(0);
  const dmMinus: number[] = new Array(n).fill(0);

  for (let i = 1; i < n; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    tr[i] = Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close));
    const upMove = cur.high - prev.high;
    const downMove = prev.low - cur.low;
    dmPlus[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    dmMinus[i] = downMove > upMove && downMove > 0 ? downMove : 0;
  }

  let sTr = 0;
  let sPlus = 0;
  let sMinus = 0;
  for (let i = 1; i <= period; i++) {
    sTr += tr[i];
    sPlus += dmPlus[i];
    sMinus += dmMinus[i];
  }

  const dxArr: number[] = new Array(n).fill(0);
  for (let i = period; i < n; i++) {
    if (i > period) {
      sTr = sTr - sTr / period + tr[i];
      sPlus = sPlus - sPlus / period + dmPlus[i];
      sMinus = sMinus - sMinus / period + dmMinus[i];
    }
    const pdi = sTr > 0 ? (100 * sPlus) / sTr : 0;
    const mdi = sTr > 0 ? (100 * sMinus) / sTr : 0;
    plusDI[i] = Number(pdi.toFixed(1));
    minusDI[i] = Number(mdi.toFixed(1));
    const diSum = pdi + mdi;
    dxArr[i] = diSum > 0 ? (100 * Math.abs(pdi - mdi)) / diSum : 0;
  }

  let adxSum = 0;
  for (let i = period; i < period * 2; i++) {
    adxSum += dxArr[i];
  }
  let curAdx = adxSum / period;
  adx[period * 2 - 1] = Number(curAdx.toFixed(1));

  for (let i = period * 2; i < n; i++) {
    curAdx = (curAdx * (period - 1) + dxArr[i]) / period;
    adx[i] = Number(curAdx.toFixed(1));
  }

  return { adx, plusDI, minusDI };
}

export function computeDealingRange(
  candles: Candle[],
  confirmedSwings: SwingPoint[],
  atIndex: number,
  lookbackBars = 90,
): DealingRange {
  const startIdx = Math.max(0, atIndex - lookbackBars + 1);
  const recentHighs = confirmedSwings.filter((s) => s.type === 'HIGH' && s.confirmIndex <= atIndex && s.index >= startIdx);
  const recentLows = confirmedSwings.filter((s) => s.type === 'LOW' && s.confirmIndex <= atIndex && s.index >= startIdx);

  let anchorHigh = -Infinity;
  let anchorHighTime = candles[atIndex].time;
  let anchorLow = Infinity;
  let anchorLowTime = candles[atIndex].time;

  if (recentHighs.length > 0 && recentLows.length > 0) {
    for (const h of recentHighs) {
      if (h.price > anchorHigh) {
        anchorHigh = h.price;
        anchorHighTime = h.time;
      }
    }
    for (const l of recentLows) {
      if (l.price < anchorLow) {
        anchorLow = l.price;
        anchorLowTime = l.time;
      }
    }
  }

  // Fallback to rolling high/low if confirmed pivots don't yet span the range
  if (!Number.isFinite(anchorHigh) || !Number.isFinite(anchorLow) || anchorHigh <= anchorLow) {
    anchorHigh = -Infinity;
    anchorLow = Infinity;
    for (let i = startIdx; i <= atIndex; i++) {
      if (candles[i].high > anchorHigh) {
        anchorHigh = candles[i].high;
        anchorHighTime = candles[i].time;
      }
      if (candles[i].low < anchorLow) {
        anchorLow = candles[i].low;
        anchorLowTime = candles[i].time;
      }
    }
  }

  const span = Math.max(0.0001, anchorHigh - anchorLow);
  const equilibrium = anchorLow + span * 0.5;
  const price = candles[atIndex].close;
  const rawPct = ((price - anchorLow) / span) * 100;
  const positionPct = Math.max(0, Math.min(100, rawPct));

  let zone: DealingRange['zone'] = 'EQUILIBRIUM';
  if (positionPct >= 56) zone = 'PREMIUM';
  else if (positionPct <= 44) zone = 'DISCOUNT';

  return {
    anchorHigh,
    anchorLow,
    anchorHighTime,
    anchorLowTime,
    equilibrium,
    oteShortLow: anchorLow + span * 0.618,
    oteShortHigh: anchorLow + span * 0.786,
    oteLongHigh: anchorHigh - span * 0.618,
    oteLongLow: anchorHigh - span * 0.786,
    positionPct,
    zone,
  };
}

/**
 * Strictly causal institutional reference liquidity levels (PDH/PDL & PWH/PWL)
 * using only completed UTC days and Monday-aligned UTC weeks strictly prior to `atIndex`.
 */
export function computeKeyLevels(candles: Candle[], atIndex: number): KeyLevels {
  if (candles.length === 0) {
    return { pdh: null, pdl: null, pwh: null, pwl: null };
  }
  const safeIdx = Math.max(0, Math.min(atIndex, candles.length - 1));
  const curTime = candles[safeIdx].time;
  const curDay = Math.floor(curTime / 86400);
  // 1970-01-01 was Thursday (+3 days aligns week boundaries cleanly to Monday 00:00 UTC)
  const curWeek = Math.floor((curTime + 3 * 86400) / (7 * 86400));

  let prevDayKey: number | null = null;
  let pdh: number | null = null;
  let pdl: number | null = null;

  let prevWeekKey: number | null = null;
  let pwh: number | null = null;
  let pwl: number | null = null;

  for (let i = safeIdx - 1; i >= 0; i--) {
    const c = candles[i];
    const dayKey = Math.floor(c.time / 86400);
    const weekKey = Math.floor((c.time + 3 * 86400) / (7 * 86400));

    if (dayKey < curDay) {
      if (prevDayKey === null) {
        prevDayKey = dayKey;
        pdh = c.high;
        pdl = c.low;
      } else if (dayKey === prevDayKey) {
        if (pdh === null || c.high > pdh) pdh = c.high;
        if (pdl === null || c.low < pdl) pdl = c.low;
      }
    }

    if (weekKey < curWeek) {
      if (prevWeekKey === null) {
        prevWeekKey = weekKey;
        pwh = c.high;
        pwl = c.low;
      } else if (weekKey === prevWeekKey) {
        if (pwh === null || c.high > pwh) pwh = c.high;
        if (pwl === null || c.low < pwl) pwl = c.low;
      } else if (prevDayKey !== null && dayKey < prevDayKey && weekKey < prevWeekKey) {
        break;
      }
    }
  }

  return { pdh, pdl, pwh, pwl };
}
