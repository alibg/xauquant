import { classifyRegimeAtBar } from './bayesianMarkov';
import { computeATR, computeDealingRange, computeEMA, computeRSI } from './indicators';
import { detectCausalSwings, detectFVGs, detectOrderBlocks } from './structure';
import type {
  AnalogSummary,
  BacktestTrade,
  Candle,
  MTFContext,
  MTFTimeframeSummary,
  QuantSignal,
  Timeframe,
} from './types';

export function getHigherTimeframes(interval: Timeframe): Timeframe[] {
  if (interval === '1m') return ['5m', '15m'];
  if (interval === '5m') return ['15m', '30m'];
  if (interval === '15m') return ['30m', '1h'];
  if (interval === '30m') return ['1h', '4h'];
  if (interval === '1h') return ['4h', '1d'];
  if (interval === '4h') return ['1d', '1w'];
  if (interval === '1d') return ['1w'];
  return [];
}

/**
 * Bidirectional Cross-Scale frames to fetch alongside primary chart:
 * includes higher macro anchors (4H/1D/1W) for lower frames AND lower micro frames (5m/15m) for higher frames.
 */
export function getCrossScaleFetchTimeframes(interval: Timeframe): Timeframe[] {
  switch (interval) {
    case '1m':
      return ['5m', '15m', '4h', '1d'];
    case '5m':
      return ['15m', '30m', '4h', '1d'];
    case '15m':
      return ['5m', '30m', '1h', '4h', '1d'];
    case '30m':
      return ['15m', '1h', '4h', '1d'];
    case '1h':
      return ['15m', '30m', '4h', '1d'];
    case '4h':
      return ['15m', '1h', '1d', '1w'];
    case '1d':
      return ['15m', '1h', '4h', '1w'];
    case '1w':
      return ['1h', '4h', '1d'];
  }
}

export function summarizeHigherTimeframe(interval: Timeframe, candles: Candle[]): MTFTimeframeSummary {
  if (candles.length < 40) {
    return {
      interval,
      bias: 'RANGING',
      rangePositionPct: 50,
      zone: 'EQUILIBRIUM',
      inBearObOrFvg: false,
      inBullObOrFvg: false,
      available: false,
    };
  }

  const ema21 = computeEMA(candles, 21);
  const ema50 = computeEMA(candles, 50);
  const atr = computeATR(candles, 14);
  const rsi = computeRSI(candles, 14);
  const swings = detectCausalSwings(candles, rsi, 3, 2);
  const fvgs = detectFVGs(candles, atr);
  const obs = detectOrderBlocks(candles, atr);
  const lastIdx = candles.length - 1;
  const last = candles[lastIdx];
  const localAtr = atr[lastIdx] ?? Math.max(0.01, last.high - last.low);
  const bias = classifyRegimeAtBar(candles, ema21, ema50, atr, lastIdx);
  const dr = computeDealingRange(candles, swings, lastIdx, 90);

  const inBearObOrFvg =
    obs.some(
      (ob) =>
        !ob.mitigated &&
        ob.direction === 'BEARISH' &&
        last.high >= ob.bottom - localAtr * 0.5 &&
        last.low <= ob.top + localAtr * 0.5,
    ) ||
    fvgs.some(
      (f) =>
        !f.mitigated &&
        f.direction === 'BEARISH' &&
        last.high >= f.bottom - localAtr * 0.45 &&
        last.low <= f.top + localAtr * 0.45,
    );

  const inBullObOrFvg =
    obs.some(
      (ob) =>
        !ob.mitigated &&
        ob.direction === 'BULLISH' &&
        last.high >= ob.bottom - localAtr * 0.5 &&
        last.low <= ob.top + localAtr * 0.5,
    ) ||
    fvgs.some(
      (f) =>
        !f.mitigated &&
        f.direction === 'BULLISH' &&
        last.high >= f.bottom - localAtr * 0.45 &&
        last.low <= f.top + localAtr * 0.45,
    );

  return {
    interval,
    bias,
    rangePositionPct: Number(dr.positionPct.toFixed(1)),
    zone: dr.zone,
    inBearObOrFvg,
    inBullObOrFvg,
    available: true,
  };
}

export function buildMTFContext(summaries: MTFTimeframeSummary[]): MTFContext {
  const valid = summaries.filter((s) => s.available);
  if (valid.length === 0) {
    return { timeframes: summaries, alignmentShort: 0, alignmentLong: 0 };
  }

  let shortScore = 0;
  let longScore = 0;

  for (const s of valid) {
    // Reward selling when HTF is in Premium / Bearish OB-FVG / Bearish bias
    shortScore += (s.rangePositionPct - 50) * 1.1; // -55..+55
    if (s.bias === 'BEARISH') shortScore += 28;
    else if (s.bias === 'BULLISH') shortScore -= 20;
    if (s.inBearObOrFvg) shortScore += 24;

    // Reward buying when HTF is in Discount / Bullish OB-FVG / Bullish bias
    longScore += (50 - s.rangePositionPct) * 1.1; // -55..+55
    if (s.bias === 'BULLISH') longScore += 28;
    else if (s.bias === 'BEARISH') longScore -= 20;
    if (s.inBullObOrFvg) longScore += 24;
  }

  const clamp = (v: number) => Math.max(-100, Math.min(100, Math.round(v / valid.length)));
  return {
    timeframes: summaries,
    alignmentShort: clamp(shortScore),
    alignmentLong: clamp(longScore),
  };
}

/**
 * Specification-aligned AI Radar timeframe weights (higher frames dominate directional context).
 */
export const RADAR_TIMEFRAME_WEIGHTS: Readonly<Record<Timeframe, number>> = {
  '1w': 3.2,
  '1d': 3.0,
  '4h': 2.4,
  '1h': 1.8,
  '30m': 1.2,
  '15m': 0.9,
  '5m': 0.6,
  '1m': 0.4,
} as const;

export interface WeightedMtfAssessment {
  weightedScore: number; // -100..+100 (positive = bullish consensus, negative = bearish)
  bullishWeight: number;
  bearishWeight: number;
  totalWeight: number;
  consensus: 'BULLISH' | 'BEARISH' | 'MIXED';
}

export function computeWeightedMtfScore(summaries: MTFTimeframeSummary[]): WeightedMtfAssessment {
  let num = 0;
  let totalWeight = 0;
  let bullishWeight = 0;
  let bearishWeight = 0;

  for (const s of summaries) {
    if (!s.available) continue;
    const w = RADAR_TIMEFRAME_WEIGHTS[s.interval];
    totalWeight += w;
    if (s.bias === 'BULLISH') {
      num += w * 100;
      bullishWeight += w;
    } else if (s.bias === 'BEARISH') {
      num -= w * 100;
      bearishWeight += w;
    }
  }

  const weightedScore = totalWeight > 0 ? Math.max(-100, Math.min(100, Math.round(num / totalWeight))) : 0;
  const consensus: WeightedMtfAssessment['consensus'] =
    weightedScore >= 25 ? 'BULLISH' : weightedScore <= -25 ? 'BEARISH' : 'MIXED';

  return {
    weightedScore,
    bullishWeight: Number(bullishWeight.toFixed(2)),
    bearishWeight: Number(bearishWeight.toFixed(2)),
    totalWeight: Number(totalWeight.toFixed(2)),
    consensus,
  };
}

export interface HigherTimeframeVetoResult {
  vetoed: boolean;
  blockingFrames: Timeframe[];
  reasonAr: string | null;
  reasonEn: string | null;
}

/**
 * Checks whether dominant higher timeframes (4H / 1D / 1W) strongly oppose a directional entry.
 * Additive advisory check — does not alter existing engine thresholds.
 */
export function checkHigherTimeframeVeto(
  direction: 'TOP_SHORT' | 'BOTTOM_LONG',
  mtfContext: MTFContext | null,
): HigherTimeframeVetoResult {
  if (!mtfContext || mtfContext.timeframes.length === 0) {
    return { vetoed: false, blockingFrames: [], reasonAr: null, reasonEn: null };
  }
  const htfFrames = new Set<Timeframe>(['4h', '1d', '1w']);
  const opposingBias = direction === 'TOP_SHORT' ? 'BULLISH' : 'BEARISH';
  const blockingFrames: Timeframe[] = [];
  let opposingWeight = 0;
  let totalHtfWeight = 0;

  for (const s of mtfContext.timeframes) {
    if (!s.available || !htfFrames.has(s.interval)) continue;
    const w = RADAR_TIMEFRAME_WEIGHTS[s.interval];
    totalHtfWeight += w;
    if (s.bias === opposingBias) {
      blockingFrames.push(s.interval);
      opposingWeight += w;
    }
  }

  const vetoed = totalHtfWeight > 0 && opposingWeight / totalHtfWeight >= 0.65;
  if (!vetoed) {
    return { vetoed: false, blockingFrames, reasonAr: null, reasonEn: null };
  }
  const framesLabel = blockingFrames.map((f) => f.toUpperCase()).join(' / ');
  return {
    vetoed: true,
    blockingFrames,
    reasonAr: `تعارض قوي مع اتجاه الفريمات الكبرى (${framesLabel}).`,
    reasonEn: `Strong opposition from higher timeframes (${framesLabel}).`,
  };
}

export function intervalSeconds(iv: Timeframe): number {
  switch (iv) {
    case '1m':
      return 60;
    case '5m':
      return 300;
    case '15m':
      return 900;
    case '30m':
      return 1800;
    case '1h':
      return 3600;
    case '4h':
      return 14400;
    case '1d':
      return 86400;
    case '1w':
      return 604800;
  }
}

/**
 * Resample lower-timeframe candles into aligned UTC buckets strictly without look-ahead.
 * Each output candle carries `time` = bucket start; it is ONLY considered CLOSED when `currentBarTime >= time + bucketSec`.
 */
export function resampleCandles(candles: Candle[], targetInterval: Timeframe): Candle[] {
  const bucketSec = intervalSeconds(targetInterval);
  const out: Candle[] = [];
  let curBucket = -1;
  let cur: Candle | null = null;

  for (const c of candles) {
    const b = Math.floor(c.time / bucketSec) * bucketSec;
    if (b !== curBucket) {
      if (cur) out.push(cur);
      curBucket = b;
      cur = { time: b, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume };
    } else if (cur) {
      cur.high = Math.max(cur.high, c.high);
      cur.low = Math.min(cur.low, c.low);
      cur.close = c.close;
      cur.volume += c.volume;
    }
  }
  if (cur) out.push(cur);
  return out;
}

interface PrecomputedHTF {
  interval: Timeframe;
  bucketSec: number;
  candles: Candle[];
  ema21: Array<number | null>;
  ema50: Array<number | null>;
  atr: Array<number | null>;
  rsi: Array<number | null>;
  swings: ReturnType<typeof detectCausalSwings>;
  fvgs: ReturnType<typeof detectFVGs>;
  obs: ReturnType<typeof detectOrderBlocks>;
}

function precomputeHTF(interval: Timeframe, candles: Candle[]): PrecomputedHTF {
  const atr = computeATR(candles, 14);
  const rsi = computeRSI(candles, 14);
  return {
    interval,
    bucketSec: intervalSeconds(interval),
    candles,
    ema21: computeEMA(candles, 21),
    ema50: computeEMA(candles, 50),
    atr,
    rsi,
    swings: detectCausalSwings(candles, rsi, 3, 2),
    fvgs: detectFVGs(candles, atr),
    obs: detectOrderBlocks(candles, atr),
  };
}

function lowerBoundOb(obs: PrecomputedHTF['obs'], minIdx: number): number {
  let lo = 0;
  let hi = obs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (obs[mid].index < minIdx) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function lowerBoundFvg(fvgs: PrecomputedHTF['fvgs'], minIdx: number): number {
  let lo = 0;
  let hi = fvgs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (fvgs[mid].startIndex < minIdx) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function summarizePrecomputedAt(htf: PrecomputedHTF, idx: number): MTFTimeframeSummary {
  if (idx < 25 || idx >= htf.candles.length) {
    return {
      interval: htf.interval,
      bias: 'RANGING',
      rangePositionPct: 50,
      zone: 'EQUILIBRIUM',
      inBearObOrFvg: false,
      inBullObOrFvg: false,
      available: false,
    };
  }
  const bar = htf.candles[idx];
  const localAtr = htf.atr[idx] ?? Math.max(0.01, bar.high - bar.low);
  const bias = classifyRegimeAtBar(htf.candles, htf.ema21, htf.ema50, htf.atr, idx);
  const dr = computeDealingRange(htf.candles, htf.swings, idx, 90);

  let inBearObOrFvg = false;
  let inBullObOrFvg = false;
  const obFloor = bar.high + localAtr * 0.5;
  const obCeil = bar.low - localAtr * 0.5;

  for (let i = lowerBoundOb(htf.obs, idx - 80); i < htf.obs.length; i++) {
    const ob = htf.obs[i];
    if (ob.index >= idx) break;
    if (ob.mitigated && ob.mitigatedIndex !== null && ob.mitigatedIndex < idx) continue;
    if (obFloor >= ob.bottom && obCeil <= ob.top) {
      if (ob.direction === 'BEARISH') inBearObOrFvg = true;
      else inBullObOrFvg = true;
      if (inBearObOrFvg && inBullObOrFvg) break;
    }
  }

  if (!inBearObOrFvg || !inBullObOrFvg) {
    const fvgFloor = bar.high + localAtr * 0.45;
    const fvgCeil = bar.low - localAtr * 0.45;
    for (let i = lowerBoundFvg(htf.fvgs, idx - 70); i < htf.fvgs.length; i++) {
      const f = htf.fvgs[i];
      if (f.startIndex >= idx) break;
      if (f.mitigated && f.mitigatedIndex !== null && f.mitigatedIndex < idx) continue;
      if (fvgFloor >= f.bottom && fvgCeil <= f.top) {
        if (f.direction === 'BEARISH') inBearObOrFvg = true;
        else inBullObOrFvg = true;
        if (inBearObOrFvg && inBullObOrFvg) break;
      }
    }
  }

  return {
    interval: htf.interval,
    bias,
    rangePositionPct: Number(dr.positionPct.toFixed(1)),
    zone: dr.zone,
    inBearObOrFvg,
    inBullObOrFvg,
    available: true,
  };
}

/**
 * Returns a fast strictly causal resolver giving the closed higher-timeframe MTFContext at any bar timestamp.
 * Uses real fetched HTF series when provided (falling back to causally resampled primary bars if missing).
 */
export function buildCausalMTFResolver(
  primaryInterval: Timeframe,
  primaryCandles: Candle[],
  externalHtfCandles?: Partial<Record<Timeframe, Candle[]>>,
): { atTime: (unixSeconds: number) => MTFContext; latest: MTFContext } {
  const htfList = getHigherTimeframes(primaryInterval);
  const series = htfList
    .map((iv) => {
      const ext = externalHtfCandles?.[iv];
      const resampled = resampleCandles(primaryCandles, iv);
      let source: Candle[];
      if (ext && ext.length >= 40) {
        const firstExtTime = ext[0].time;
        const prefix = resampled.filter((c) => c.time < firstExtTime);
        source = prefix.length > 0 ? [...prefix, ...ext] : ext;
      } else {
        source = resampled;
      }
      return precomputeHTF(iv, source);
    })
    .filter((h) => h.candles.length >= 26);

  const pointers = series.map(() => -1);
  const cache = new Map<number, MTFContext>();

  const atTime = (unixSeconds: number): MTFContext => {
    const cached = cache.get(unixSeconds);
    if (cached) return cached;

    const summaries: MTFTimeframeSummary[] = [];
    for (let s = 0; s < series.length; s++) {
      const htf = series[s];
      // Strict zero look-ahead: only allow HTF candles that have ALREADY CLOSED by unixSeconds
      let p = pointers[s];
      // Handle non-monotonic lookup gracefully
      if (p >= 0 && htf.candles[p].time + htf.bucketSec > unixSeconds) {
        p = -1;
      }
      while (p + 1 < htf.candles.length && htf.candles[p + 1].time + htf.bucketSec <= unixSeconds) {
        p++;
      }
      pointers[s] = p;
      summaries.push(summarizePrecomputedAt(htf, p));
    }
    const ctx = buildMTFContext(summaries);
    cache.set(unixSeconds, ctx);
    return ctx;
  };

  const latest =
    primaryCandles.length > 0
      ? atTime(primaryCandles[primaryCandles.length - 1].time + intervalSeconds(primaryInterval))
      : buildMTFContext([]);

  return { atTime, latest };
}

/**
 * k-NN Historical Analog Matcher (strictly causal: only compares against earlier RESOLVED trades).
 */
export function findHistoricalAnalogs(
  target: QuantSignal,
  priorSignals: QuantSignal[],
  resolvedBySignalId: Map<string, BacktestTrade>,
  k = 8,
): AnalogSummary | null {
  const scored: Array<{ dist: number; trade: BacktestTrade }> = [];

  for (const s of priorSignals) {
    if (s.barIndex >= target.barIndex) continue;
    const trade = resolvedBySignalId.get(s.id);
    if (!trade || trade.exitTime > target.time) continue;

    // Normalized feature vector distance
    const dDir = s.direction === target.direction ? 0 : 0.9;
    const dZone = Math.abs(s.rangePositionPct - target.rangePositionPct) / 100;
    const dRsi = Math.abs(s.rsiAtSignal - target.rsiAtSignal) / 60;
    const dZ = Math.abs(s.zScore - target.zScore) / 3.0;
    const dVol = Math.min(1, Math.abs(s.volRatioAtSignal - target.volRatioAtSignal) / 2.5);
    const dConf = Math.abs(s.confluenceCount - target.confluenceCount) / 8;

    const dist = Math.sqrt(
      dDir * dDir * 1.8 +
        dZone * dZone * 1.4 +
        dRsi * dRsi * 1.1 +
        dZ * dZ * 1.3 +
        dVol * dVol * 0.6 +
        dConf * dConf * 0.8,
    );
    scored.push({ dist, trade });
  }

  if (scored.length < 2) return null;
  scored.sort((a, b) => a.dist - b.dist);
  const top = scored.slice(0, Math.min(k, scored.length));

  let wins = 0;
  let sumR = 0;
  let bestR = -Infinity;
  let worstR = Infinity;
  let simSum = 0;

  for (const item of top) {
    const r = item.trade.netR;
    if (r > 0) wins += 1;
    sumR += r;
    if (r > bestR) bestR = r;
    if (r < worstR) worstR = r;
    simSum += Math.max(0, Math.min(100, (1 - item.dist / 2.2) * 100));
  }

  return {
    count: top.length,
    wins,
    winRatePct: Number(((wins / top.length) * 100).toFixed(1)),
    avgR: Number((sumR / top.length).toFixed(2)),
    bestR: Number(bestR.toFixed(2)),
    worstR: Number(worstR.toFixed(2)),
    avgSimilarityPct: Math.round(simSum / top.length),
  };
}
