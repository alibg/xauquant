import type { BacktestTrade } from './types';

export type CalibrationVerdict =
  | 'INSUFFICIENT_SAMPLE'
  | 'PROVISIONAL'
  | 'STATISTICALLY_NOTABLE';

export interface WalkForwardFold {
  foldIndex: number;
  trades: number;
  winRatePct: number;
  expectancyR: number;
  netR: number;
}

export interface StatisticalCalibrationReport {
  sampleSize: number;
  numTrials: number;
  /** Per-trade Sharpe ratio (mean(R) / std(R)) */
  tradeSharpe: number;
  /** Sample skewness of trade R-multiples */
  skewness: number;
  /** Sample Pearson kurtosis of trade R-multiples (3 = normal) */
  kurtosis: number;
  /** Deflated Sharpe Ratio probability in [0, 1] (Bailey & López de Prado) */
  deflatedSharpeProb: number;
  /** Deterministic Moving Block Bootstrap confidence intervals */
  bootstrap: {
    iterations: number;
    blockSize: number;
    expectancyP5R: number;
    expectancyP50R: number;
    expectancyP95R: number;
    winRateP5Pct: number;
    winRateP95Pct: number;
    maxDrawdownP95R: number;
  };
  /** Chronological out-of-sample walk-forward folds */
  walkForwardFolds: WalkForwardFold[];
  verdict: CalibrationVerdict;
  summaryAr: string;
  summaryEn: string;
}

const EULER_MASCHERONI = 0.5772156649015329;

/** Standard normal CDF approximation (Abramowitz & Stegun 7.1.26). */
function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp(-0.5 * z * z);
  const p =
    d *
    t *
    (0.31938153 +
      t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

/** Inverse standard normal approximation (Acklam). */
function normalInvCdf(p: number): number {
  const clamped = Math.max(1e-9, Math.min(1 - 1e-9, p));
  const a1 = -39.69683028665376, a2 = 220.9460984245205, a3 = -275.9285104469687;
  const a4 = 138.357751867269, a5 = -30.66479806614716, a6 = 2.506628277459239;
  const b1 = -54.47609879822406, b2 = 161.5858368580409, b3 = -155.6989798598866;
  const b4 = 66.80131188771972, b5 = -13.28068155288572;
  const c1 = -0.007784894002430293, c2 = -0.3223964580411365, c3 = -2.400758277161838;
  const c4 = -2.549732539343734, c5 = 4.374664141464968, c6 = 2.938163982698783;
  const d1 = 0.007784695709041462, d2 = 0.3224671290700398, d3 = 2.445134137142996;
  const d4 = 3.754408661907416;
  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (clamped < pLow) {
    const q = Math.sqrt(-2 * Math.log(clamped));
    return (
      (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
      ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
    );
  }
  if (clamped <= pHigh) {
    const q = clamped - 0.5;
    const r = q * q;
    return (
      ((((((a1 * r + a2) * r + a3) * r + a4) * r + a5) * r + a6) * q) /
      (((((b1 * r + b2) * r + b3) * r + b4) * r + b5) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - clamped));
  return (
    -(((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
    ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
  );
}

/** Deterministic Mulberry32 PRNG for reproducible bootstrap estimates. */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((p / 100) * (sorted.length - 1))));
  return sorted[idx];
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function round3(n: number): number {
  return Number(n.toFixed(3));
}

/**
 * Computes Deflated Sharpe Ratio (DSR), deterministic Moving Block Bootstrap CIs,
 * and chronological Rolling Walk-Forward folds over resolved backtest trades.
 * Never overclaims statistical significance on small samples.
 */
export function evaluateStatisticalCalibration(
  trades: BacktestTrade[],
  options?: { numTrials?: number; bootstrapIterations?: number; folds?: number },
): StatisticalCalibrationReport {
  const closed = trades
    .filter((t) => t.exitReason !== 'OPEN' && Number.isFinite(t.netR))
    .sort((a, b) => a.entryTime - b.entryTime);
  const returns = closed.map((t) => t.netR);
  const n = returns.length;
  const numTrials = Math.max(1, Math.floor(options?.numTrials ?? 6));
  const iterations = Math.max(100, Math.min(1000, Math.floor(options?.bootstrapIterations ?? 400)));
  const foldCount = Math.max(2, Math.min(6, Math.floor(options?.folds ?? 4)));

  if (n < 5) {
    return {
      sampleSize: n,
      numTrials,
      tradeSharpe: 0,
      skewness: 0,
      kurtosis: 3,
      deflatedSharpeProb: 0,
      bootstrap: {
        iterations: 0,
        blockSize: 0,
        expectancyP5R: 0,
        expectancyP50R: 0,
        expectancyP95R: 0,
        winRateP5Pct: 0,
        winRateP95Pct: 0,
        maxDrawdownP95R: 0,
      },
      walkForwardFolds: [],
      verdict: 'INSUFFICIENT_SAMPLE',
      summaryAr: `العينة الحالية (${n} صفقات) أصغر من الحد الأدنى المطلوب للمعايرة الإحصائية المستقلة.`,
      summaryEn: `Current sample (${n} trades) is below the minimum required for statistical calibration.`,
    };
  }

  // Moments
  const mean = returns.reduce((acc, r) => acc + r, 0) / n;
  const variance = returns.reduce((acc, r) => acc + (r - mean) ** 2, 0) / Math.max(1, n - 1);
  const std = Math.sqrt(Math.max(1e-9, variance));
  const tradeSharpe = mean / std;
  const m3 = returns.reduce((acc, r) => acc + ((r - mean) / std) ** 3, 0) / n;
  const m4 = returns.reduce((acc, r) => acc + ((r - mean) / std) ** 4, 0) / n;
  const skewness = Number.isFinite(m3) ? m3 : 0;
  const kurtosis = Number.isFinite(m4) ? m4 : 3;

  // Deflated Sharpe Ratio (Bailey & López de Prado, 2014)
  // Expected max Sharpe across `numTrials` independent strategies under null:
  const srNullStd = 1 / Math.sqrt(Math.max(1, n - 1));
  const srStar =
    numTrials <= 1
      ? 0
      : srNullStd *
        ((1 - EULER_MASCHERONI) * normalInvCdf(1 - 1 / numTrials) +
          EULER_MASCHERONI * normalInvCdf(1 - 1 / (numTrials * Math.E)));
  const srDenomSq = Math.max(
    1e-6,
    1 - skewness * tradeSharpe + ((kurtosis - 1) / 4) * tradeSharpe * tradeSharpe,
  );
  const zDsr = ((tradeSharpe - srStar) * Math.sqrt(Math.max(1, n - 1))) / Math.sqrt(srDenomSq);
  const deflatedSharpeProb = Math.max(0, Math.min(1, normalCdf(zDsr)));

  // Deterministic Moving Block Bootstrap preserving autocorrelation
  const blockSize = Math.max(2, Math.min(Math.floor(n / 3), Math.round(Math.cbrt(n))));
  const rng = createRng(0x51a7c9e3 ^ n);
  const expSamples: number[] = [];
  const winSamples: number[] = [];
  const ddSamples: number[] = [];

  for (let b = 0; b < iterations; b++) {
    let sumR = 0;
    let wins = 0;
    let eq = 0;
    let peak = 0;
    let maxDd = 0;
    let filled = 0;

    while (filled < n) {
      const start = Math.floor(rng() * (n - blockSize + 1));
      for (let k = 0; k < blockSize && filled < n; k++) {
        const r = returns[start + k];
        sumR += r;
        if (r > 0) wins++;
        eq += r;
        if (eq > peak) peak = eq;
        const dd = peak - eq;
        if (dd > maxDd) maxDd = dd;
        filled++;
      }
    }
    expSamples.push(sumR / n);
    winSamples.push((wins / n) * 100);
    ddSamples.push(maxDd);
  }

  expSamples.sort((a, b) => a - b);
  winSamples.sort((a, b) => a - b);
  ddSamples.sort((a, b) => a - b);

  // Rolling chronological walk-forward folds
  const walkForwardFolds: WalkForwardFold[] = [];
  const actualFolds = Math.min(foldCount, Math.max(2, Math.floor(n / 5)));
  const chunk = Math.floor(n / actualFolds);
  for (let f = 0; f < actualFolds; f++) {
    const start = f * chunk;
    const end = f === actualFolds - 1 ? n : (f + 1) * chunk;
    const slice = returns.slice(start, end);
    if (slice.length === 0) continue;
    const wins = slice.filter((r) => r > 0).length;
    const netR = slice.reduce((a, r) => a + r, 0);
    walkForwardFolds.push({
      foldIndex: f + 1,
      trades: slice.length,
      winRatePct: round2((wins / slice.length) * 100),
      expectancyR: round2(netR / slice.length),
      netR: round2(netR),
    });
  }

  const verdict: CalibrationVerdict =
    n < 20
      ? 'INSUFFICIENT_SAMPLE'
      : n >= 60 && deflatedSharpeProb >= 0.5
        ? 'STATISTICALLY_NOTABLE'
        : 'PROVISIONAL';

  const summaryAr =
    verdict === 'INSUFFICIENT_SAMPLE'
      ? `عينة أولية (${n} صفقة) — غير كافية للحكم الإحصائي المستقل؛ النتائج للاطلاع فقط.`
      : verdict === 'STATISTICALLY_NOTABLE'
        ? `العينة (${n} صفقة) تتجاوز عتبة المعايرة الأولية باحتمالية DSR ${(deflatedSharpeProb * 100).toFixed(0)}%.`
        : `نتائج مؤقتة (${n} صفقة · DSR ${(deflatedSharpeProb * 100).toFixed(0)}%) — تتطلب المزيد من الصفقات خارج العينة للتأكيد.`;

  const summaryEn =
    verdict === 'INSUFFICIENT_SAMPLE'
      ? `Small sample (${n} trades) — insufficient for independent statistical claims; informational only.`
      : verdict === 'STATISTICALLY_NOTABLE'
        ? `Sample (${n} trades) clears baseline calibration with ${(deflatedSharpeProb * 100).toFixed(0)}% DSR probability.`
        : `Provisional sample (${n} trades · DSR ${(deflatedSharpeProb * 100).toFixed(0)}%) — requires more out-of-sample trades.`;

  return {
    sampleSize: n,
    numTrials,
    tradeSharpe: round3(tradeSharpe),
    skewness: round2(skewness),
    kurtosis: round2(kurtosis),
    deflatedSharpeProb: round3(deflatedSharpeProb),
    bootstrap: {
      iterations,
      blockSize,
      expectancyP5R: round2(percentile(expSamples, 5)),
      expectancyP50R: round2(percentile(expSamples, 50)),
      expectancyP95R: round2(percentile(expSamples, 95)),
      winRateP5Pct: round2(percentile(winSamples, 5)),
      winRateP95Pct: round2(percentile(winSamples, 95)),
      maxDrawdownP95R: round2(percentile(ddSamples, 95)),
    },
    walkForwardFolds,
    verdict,
    summaryAr,
    summaryEn,
  };
}
