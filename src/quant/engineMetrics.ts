import { getMaxHoldBars } from './tradeMap';
import type {
  BacktestMetrics,
  BacktestTrade,
  Candle,
  MarketSymbol,
  MonteCarloResult,
  SignalGrade,
  Timeframe,
} from './types';

export function roundPrice(value: number, _symbol: MarketSymbol = 'XAUUSD'): number {
  return Number(value.toFixed(2));
}

/** Shifts OHLC prices by a trader-configured broker basis offset without mutating input candles. */
export function applyBrokerPriceOffset(candles: Candle[], offset: number): Candle[] {
  if (!Number.isFinite(offset) || Math.abs(offset) < 1e-6 || candles.length === 0) {
    return candles;
  }
  return candles.map((c) => ({
    ...c,
    open: roundPrice(c.open + offset),
    high: roundPrice(c.high + offset),
    low: roundPrice(c.low + offset),
    close: roundPrice(c.close + offset),
  }));
}

export function makeEmptyMetrics(): BacktestMetrics {
  return {
    totalTrades: 0,
    wins: 0,
    losses: 0,
    winRatePct: 0,
    avgR: 0,
    expectancyR: 0,
    profitFactor: 0,
    sharpeRatio: 0,
    maxDrawdownR: 0,
    maxDrawdownPct: 0,
    totalReturnPct: 0,
    netPnlUsd: 0,
    avgBarsHeld: 0,
  };
}

export function computeMetricsFromTrades(trades: BacktestTrade[], startBalance: number): BacktestMetrics {
  if (trades.length === 0) return makeEmptyMetrics();

  let wins = 0;
  let losses = 0;
  let grossWinR = 0;
  let grossLossR = 0;
  let sumR = 0;
  let totalBars = 0;
  let equity = startBalance;
  let peakEquity = startBalance;
  let peakR = 0;
  let cumR = 0;
  let maxDdPct = 0;
  let maxDdR = 0;

  const returnsR: number[] = [];

  for (const t of trades) {
    if (t.netR > 0) {
      wins++;
      grossWinR += t.netR;
    } else {
      losses++;
      grossLossR += Math.abs(t.netR);
    }
    sumR += t.netR;
    cumR += t.netR;
    totalBars += t.barsHeld;
    returnsR.push(t.netR);

    equity += t.pnlUsd;
    if (equity > peakEquity) peakEquity = equity;
    if (cumR > peakR) peakR = cumR;

    const ddPct = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    const ddR = peakR - cumR;
    if (ddPct > maxDdPct) maxDdPct = ddPct;
    if (ddR > maxDdR) maxDdR = ddR;
  }

  const meanR = sumR / trades.length;
  const variance =
    trades.length > 1
      ? returnsR.reduce((acc, r) => acc + (r - meanR) ** 2, 0) / (trades.length - 1)
      : 0;
  const stdR = Math.sqrt(variance);
  // Trade-level Sharpe scaled by sqrt(min(trades, 52)) as conservative indicator
  const sharpeRatio = stdR > 0 ? (meanR / stdR) * Math.sqrt(Math.min(trades.length, 52)) : 0;
  const profitFactor = grossLossR > 0 ? grossWinR / grossLossR : grossWinR > 0 ? 9.99 : 0;
  const netPnlUsd = equity - startBalance;

  return {
    totalTrades: trades.length,
    wins,
    losses,
    winRatePct: Number(((wins / trades.length) * 100).toFixed(1)),
    avgR: Number(meanR.toFixed(2)),
    expectancyR: Number(meanR.toFixed(2)),
    profitFactor: Number(Math.min(9.99, profitFactor).toFixed(2)),
    sharpeRatio: Number(sharpeRatio.toFixed(2)),
    maxDrawdownR: Number(maxDdR.toFixed(2)),
    maxDrawdownPct: Number(maxDdPct.toFixed(2)),
    totalReturnPct: Number(((netPnlUsd / startBalance) * 100).toFixed(2)),
    netPnlUsd: Number(netPnlUsd.toFixed(2)),
    avgBarsHeld: Number((totalBars / trades.length).toFixed(1)),
  };
}

export function runMonteCarloSimulation(
  trades: BacktestTrade[],
  startBalance: number,
  riskPct: number,
  iterations = 400,
): MonteCarloResult {
  const n = trades.length;
  if (n < 3) {
    return {
      iterations: 0,
      tradeCount: n,
      p5Equity: startBalance,
      p50Equity: startBalance,
      p95Equity: startBalance,
      p95MaxDdPct: 0,
      drawdown20ProbPct: 0,
      p5Curve: [startBalance],
      p50Curve: [startBalance],
      p95Curve: [startBalance],
      samplePaths: [],
    };
  }

  const rs = trades.map((t) => t.netR);
  // Deterministic PRNG so identical backtests produce stable Monte Carlo distributions
  let seed = 20261224 + n * 31;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const finalEquities = new Float64Array(iterations);
  const maxDds = new Float64Array(iterations);
  const stepBuckets: Float64Array[] = Array.from({ length: n + 1 }, () => new Float64Array(iterations));
  const samplePaths: number[][] = [];
  let dd20Count = 0;

  for (let it = 0; it < iterations; it++) {
    let eq = startBalance;
    let peak = startBalance;
    let maxDd = 0;
    const path: number[] | null = it < 16 ? [startBalance] : null;
    stepBuckets[0][it] = startBalance;

    for (let s = 1; s <= n; s++) {
      const r = rs[Math.floor(rand() * n)];
      eq = Math.max(0, eq + eq * (riskPct / 100) * r);
      if (eq > peak) peak = eq;
      const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 100;
      if (dd > maxDd) maxDd = dd;
      stepBuckets[s][it] = eq;
      if (path) path.push(Number(eq.toFixed(2)));
    }

    if (path) samplePaths.push(path);
    finalEquities[it] = eq;
    maxDds[it] = maxDd;
    if (maxDd >= 20) dd20Count += 1;
  }

  const percentile = (sorted: Float64Array, p: number) => {
    if (sorted.length === 0) return startBalance;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
    return Number(sorted[idx].toFixed(2));
  };

  finalEquities.sort();
  maxDds.sort();

  const p5Curve: number[] = new Array(n + 1);
  const p50Curve: number[] = new Array(n + 1);
  const p95Curve: number[] = new Array(n + 1);

  for (let s = 0; s <= n; s++) {
    const arr = stepBuckets[s].sort();
    p5Curve[s] = percentile(arr, 0.05);
    p50Curve[s] = percentile(arr, 0.5);
    p95Curve[s] = percentile(arr, 0.95);
  }

  return {
    iterations,
    tradeCount: n,
    p5Equity: percentile(finalEquities, 0.05),
    p50Equity: percentile(finalEquities, 0.5),
    p95Equity: percentile(finalEquities, 0.95),
    p95MaxDdPct: Number(percentile(maxDds, 0.95).toFixed(2)),
    drawdown20ProbPct: Number(((dd20Count / iterations) * 100).toFixed(1)),
    p5Curve,
    p50Curve,
    p95Curve,
    samplePaths,
  };
}

export function gradeSignal(
  posterior: number,
  confluenceCount: number,
  mtfScore: number,
  zScoreAbs: number,
  isShort: boolean,
  rangePos: number,
  crossScaleScore = 0,
): SignalGrade {
  const zoneStrong = isShort ? rangePos >= 62 : rangePos <= 38;
  if (posterior >= 68 && confluenceCount >= 7 && (mtfScore >= 20 || crossScaleScore >= 36) && zoneStrong) {
    return 'A+';
  }
  if (posterior >= 61 && confluenceCount >= 6 && (mtfScore >= 0 || zScoreAbs >= 1.5 || crossScaleScore >= 26)) {
    return 'A';
  }
  if (posterior >= 54 && confluenceCount >= 4) return 'B';
  return 'C';
}

export function detectCvdDivergence(
  candles: Candle[],
  cvd: number[],
  barIndex: number,
  isShort: boolean,
): boolean {
  if (barIndex < 22) return false;
  const lookbackStart = Math.max(0, barIndex - 20);
  const current = candles[barIndex];
  const currentCvd = cvd[barIndex];

  if (isShort) {
    let refPrice = -Infinity;
    let refCvd = -Infinity;
    for (let j = lookbackStart; j < barIndex - 2; j++) {
      if (candles[j].high > refPrice) {
        refPrice = candles[j].high;
        refCvd = cvd[j];
      }
    }
    return current.high >= refPrice * 0.999 && currentCvd < refCvd;
  }

  let refPrice = Infinity;
  let refCvd = Infinity;
  for (let j = lookbackStart; j < barIndex - 2; j++) {
    if (candles[j].low < refPrice) {
      refPrice = candles[j].low;
      refCvd = cvd[j];
    }
  }
  return current.low <= refPrice * 1.001 && currentCvd > refCvd;
}

export interface TimeframeProfile {
  dealingLookback: number;
  majorLookback: number;
  maxHoldBars: number;
  cooldownBars: number;
  stopCooldownBars: number;
  maxFrictionR: number;
  minAdx: number;
  atrPctMin: number;
  minBodyAtr: number;
  atrMinMult: number;
  minStretchZ: number;
  rangeTopMin: number;
  rangeBotMax: number;
  strongTopMin: number;
  strongBotMax: number;
}

export function getTimeframeProfile(interval: Timeframe): TimeframeProfile {
  switch (interval) {
    case '1m':
      return {
        dealingLookback: 110,
        majorLookback: 220,
        maxHoldBars: getMaxHoldBars('1m'),
        cooldownBars: 7,
        stopCooldownBars: 9,
        maxFrictionR: 0.26,
        minAdx: 11,
        atrPctMin: 12,
        minBodyAtr: 0.12,
        atrMinMult: 1.55,
        minStretchZ: 0.55,
        rangeTopMin: 66,
        rangeBotMax: 34,
        strongTopMin: 74,
        strongBotMax: 26,
      };
    case '5m':
      return {
        dealingLookback: 110,
        majorLookback: 220,
        maxHoldBars: getMaxHoldBars('5m'),
        cooldownBars: 6,
        stopCooldownBars: 8,
        maxFrictionR: 0.24,
        minAdx: 11,
        atrPctMin: 12,
        minBodyAtr: 0.12,
        atrMinMult: 1.55,
        minStretchZ: 0.55,
        rangeTopMin: 66,
        rangeBotMax: 34,
        strongTopMin: 74,
        strongBotMax: 26,
      };
    case '15m':
      return {
        dealingLookback: 115,
        majorLookback: 230,
        maxHoldBars: getMaxHoldBars('15m'),
        cooldownBars: 6,
        stopCooldownBars: 8,
        maxFrictionR: 0.22,
        minAdx: 11,
        atrPctMin: 12,
        minBodyAtr: 0.12,
        atrMinMult: 1.55,
        minStretchZ: 0.55,
        rangeTopMin: 66,
        rangeBotMax: 34,
        strongTopMin: 72,
        strongBotMax: 28,
      };
    case '30m':
      return {
        dealingLookback: 120,
        majorLookback: 240,
        maxHoldBars: getMaxHoldBars('30m'),
        cooldownBars: 6,
        stopCooldownBars: 8,
        maxFrictionR: 0.21,
        minAdx: 11,
        atrPctMin: 12,
        minBodyAtr: 0.12,
        atrMinMult: 1.55,
        minStretchZ: 0.52,
        rangeTopMin: 66,
        rangeBotMax: 34,
        strongTopMin: 72,
        strongBotMax: 28,
      };
    case '1h':
      return {
        dealingLookback: 56,
        majorLookback: 220,
        maxHoldBars: getMaxHoldBars('1h'),
        cooldownBars: 5,
        stopCooldownBars: 7,
        maxFrictionR: 0.2,
        minAdx: 11,
        atrPctMin: 10,
        minBodyAtr: 0.11,
        atrMinMult: 1.45,
        minStretchZ: 0.45,
        rangeTopMin: 54,
        rangeBotMax: 46,
        strongTopMin: 64,
        strongBotMax: 36,
      };
    case '4h':
      return {
        dealingLookback: 52,
        majorLookback: 200,
        maxHoldBars: getMaxHoldBars('4h'),
        cooldownBars: 5,
        stopCooldownBars: 7,
        maxFrictionR: 0.18,
        minAdx: 11,
        atrPctMin: 10,
        minBodyAtr: 0.11,
        atrMinMult: 1.42,
        minStretchZ: 0.4,
        rangeTopMin: 54,
        rangeBotMax: 46,
        strongTopMin: 64,
        strongBotMax: 36,
      };
    case '1d':
      return {
        dealingLookback: 48,
        majorLookback: 180,
        maxHoldBars: getMaxHoldBars('1d'),
        cooldownBars: 4,
        stopCooldownBars: 7,
        maxFrictionR: 0.16,
        minAdx: 10,
        atrPctMin: 6,
        minBodyAtr: 0.1,
        atrMinMult: 1.38,
        minStretchZ: 0.38,
        rangeTopMin: 54,
        rangeBotMax: 46,
        strongTopMin: 64,
        strongBotMax: 36,
      };
    case '1w':
      return {
        dealingLookback: 44,
        majorLookback: 160,
        maxHoldBars: getMaxHoldBars('1w'),
        cooldownBars: 4,
        stopCooldownBars: 6,
        maxFrictionR: 0.14,
        minAdx: 10,
        atrPctMin: 5,
        minBodyAtr: 0.1,
        atrMinMult: 1.35,
        minStretchZ: 0.35,
        rangeTopMin: 54,
        rangeBotMax: 46,
        strongTopMin: 64,
        strongBotMax: 36,
      };
  }
}

/**
 * Computes conservative extra execution slippage on market-filled exits (SL / BE / TIMEOUT)
 * during extreme volatility spikes, approximating wider XAUUSD spot spreads & stop gaps.
 */
export function computeVolatilityExitSlippage(
  baseSpreadCost: number,
  atrPctRank: number,
  exitReason: BacktestTrade['exitReason'],
): number {
  if (exitReason === 'TP' || exitReason === 'TP1+TP') return 0;
  if (atrPctRank >= 95) return baseSpreadCost * 0.75;
  if (atrPctRank >= 88) return baseSpreadCost * 0.35;
  return 0;
}

const FORMING_TF_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
  '1w': 604800,
};

/**
 * Returns true if the given candle's timeframe bucket has not yet closed relative to nowSec.
 * Used to mark live-forming signals so traders wait for bar close before executing.
 */
export function isCandleStillForming(
  candleTimeSec: number,
  interval: Timeframe,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  if (!Number.isFinite(candleTimeSec) || candleTimeSec <= 0) return false;
  const span = FORMING_TF_SECONDS[interval] ?? 900;
  return nowSec >= candleTimeSec && nowSec < candleTimeSec + span;
}
