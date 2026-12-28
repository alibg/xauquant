/**
 * Bayesian Online Changepoint Detection (Adams & MacKay, 2007)
 *
 * Strictly causal Student-t conjugate Normal-Inverse-Gamma run-length filter
 * operating on standardized log-returns. Detects structural regime breaks
 * without lookahead and produces an adaptive forgetting factor (lambda)
 * for downstream online Bayesian learners (SR-PC).
 */

export interface BocpdBarState {
  /** Posterior probability that a regime changepoint happened within the last 2 bars (0..1). */
  changepointProb: number;
  /** Exact posterior probability mass on run length r_t = 0. */
  zeroRunProb: number;
  /** Expected run length E[r_t | x_{1:t}] in bars. */
  expectedRunLength: number;
  /** Negative log predictive evidence -ln p(x_t | x_{1:t-1}) in nats (bounded). */
  surpriseNats: number;
  /** True when structural shift probability breaches detection threshold. */
  regimeShift: boolean;
  /** Adaptive forgetting factor recommended for online Bayesian updates (0.80..0.975). */
  recommendedLambda: number;
}

export interface BocpdSummary {
  latest: BocpdBarState;
  recentPeakShiftProb: number;
  shiftCount: number;
  avgRunLength: number;
  status: 'STABLE' | 'TRANSITION' | 'SHIFT_DETECTED';
  noteAr: string;
  noteEn: string;
}

interface NigParams {
  mu: number;
  kappa: number;
  alpha: number;
  beta: number;
}

const LOG_PI = Math.log(Math.PI);

/** Lanczos log-gamma approximation (accurate to ~1e-7 for positive real x). */
function logGamma(x: number): number {
  const c = [
    76.18009172947146,
    -86.50532032941677,
    24.01409824083091,
    -1.231739572450155,
    0.1208650973866179e-2,
    -0.5395239384953e-5,
  ];
  let y = x;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) {
    y += 1;
    ser += c[j] / y;
  }
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

/** Log Student-t predictive density from Normal-Inverse-Gamma parameters. */
function logStudentTPdf(x: number, p: NigParams): number {
  const nu = 2 * p.alpha;
  const scaleSq = (p.beta * (p.kappa + 1)) / (p.alpha * p.kappa);
  if (!Number.isFinite(scaleSq) || scaleSq <= 1e-12 || nu <= 0) return -10;
  const zSq = ((x - p.mu) * (x - p.mu)) / scaleSq;
  const lp =
    logGamma(0.5 * (nu + 1)) -
    logGamma(0.5 * nu) -
    0.5 * (Math.log(nu) + LOG_PI + Math.log(scaleSq)) -
    0.5 * (nu + 1) * Math.log1p(zSq / nu);
  return Math.max(-20, Math.min(4, lp));
}

function defaultState(): BocpdBarState {
  return {
    changepointProb: 0,
    zeroRunProb: 0,
    expectedRunLength: 1,
    surpriseNats: 0,
    regimeShift: false,
    recommendedLambda: 0.965,
  };
}

/**
 * Computes strictly causal BOCPD state at every bar index of `closes`.
 * Index `i` only sees returns `1..i`.
 */
export function computeBocpdSeries(
  closes: number[],
  options?: { hazardLambda?: number; maxRun?: number; shiftThreshold?: number },
): BocpdBarState[] {
  const n = closes.length;
  const out: BocpdBarState[] = Array.from({ length: n }, defaultState);
  if (n < 4) return out;

  const hazardLambda = Math.max(12, options?.hazardLambda ?? 48);
  const hazard = 1 / hazardLambda;
  const maxRun = Math.max(16, Math.min(80, options?.maxRun ?? 56));
  const shiftThreshold = options?.shiftThreshold ?? 0.34;

  // Prior hyperparameters on standardized log-returns (mean 0, unit-ish scale)
  const prior: NigParams = { mu: 0, kappa: 0.6, alpha: 2.0, beta: 1.0 };

  let runProbs: number[] = [1.0];
  let params: NigParams[] = [{ ...prior }];

  // Causal rolling EWMA scale so Gold behaves identically across 1m..1d
  let ewmaVar = 1e-6;
  let warmCount = 0;

  for (let i = 1; i < n; i++) {
    const prev = closes[i - 1];
    const curr = closes[i];
    if (!Number.isFinite(prev) || !Number.isFinite(curr) || prev <= 0 || curr <= 0) {
      out[i] = { ...out[i - 1] };
      continue;
    }

    const rawRet = Math.log(curr / prev);
    const stdScale = Math.sqrt(Math.max(1e-10, ewmaVar));
    const x = warmCount < 3 ? 0 : Math.max(-6, Math.min(6, rawRet / stdScale));

    // Update scale causally AFTER computing standardized return (zero lookahead)
    const decay = warmCount < 10 ? 0.8 : 0.94;
    ewmaVar = decay * ewmaVar + (1 - decay) * rawRet * rawRet;
    warmCount += 1;

    if (warmCount <= 3) {
      out[i] = defaultState();
      continue;
    }

    const m = runProbs.length;
    const logPreds = new Array<number>(m);
    let maxLogP = -Infinity;
    for (let r = 0; r < m; r++) {
      const lp = logStudentTPdf(x, params[r]);
      logPreds[r] = lp;
      if (lp > maxLogP) maxLogP = lp;
    }

    // Numerically stable predictive probabilities
    const preds = new Array<number>(m);
    let marginal = 0;
    for (let r = 0; r < m; r++) {
      const pVal = Math.exp(logPreds[r] - maxLogP);
      preds[r] = pVal;
      marginal += runProbs[r] * pVal;
    }
    const logEvidence = maxLogP + Math.log(Math.max(1e-15, marginal));
    const surpriseNats = Math.max(0, Math.min(10, -logEvidence));

    // Growth probabilities + Changepoint probability (r_t = 0)
    const nextLen = Math.min(maxRun, m + 1);
    const nextProbs = new Array<number>(nextLen).fill(0);
    let cpMass = 0;
    for (let r = 0; r < m; r++) {
      const joint = runProbs[r] * preds[r];
      cpMass += joint * hazard;
      if (r + 1 < nextLen) {
        nextProbs[r + 1] += joint * (1 - hazard);
      } else {
        // Fold tail mass into oldest bucket to preserve total probability = 1
        nextProbs[nextLen - 1] += joint * (1 - hazard);
      }
    }
    nextProbs[0] = cpMass;

    let norm = 0;
    for (let r = 0; r < nextLen; r++) norm += nextProbs[r];
    if (norm <= 1e-18 || !Number.isFinite(norm)) {
      nextProbs.fill(0);
      nextProbs[0] = 1;
    } else {
      for (let r = 0; r < nextLen; r++) nextProbs[r] /= norm;
    }

    // Conjugate Normal-Inverse-Gamma parameter updates
    const nextParams: NigParams[] = new Array<NigParams>(nextLen);
    nextParams[0] = { ...prior };
    for (let r = 0; r < m; r++) {
      const targetIdx = Math.min(nextLen - 1, r + 1);
      const p = params[r];
      const kappaN = p.kappa + 1;
      const muN = (p.kappa * p.mu + x) / kappaN;
      const alphaN = p.alpha + 0.5;
      const diff = x - p.mu;
      const betaN = p.beta + (p.kappa * diff * diff) / (2 * kappaN);
      nextParams[targetIdx] = {
        mu: muN,
        kappa: Math.min(200, kappaN),
        alpha: Math.min(100, alphaN),
        beta: Math.max(0.05, Math.min(200, betaN)),
      };
    }

    runProbs = nextProbs;
    params = nextParams;

    let expectedRun = 0;
    let shortRunMass = 0;
    for (let r = 0; r < runProbs.length; r++) {
      expectedRun += r * runProbs[r];
      if (r <= 2) shortRunMass += runProbs[r];
    }

    const zeroRunProb = runProbs[0] ?? 0;
    const changepointProb = Math.max(0, Math.min(1, shortRunMass));
    const regimeShift = changepointProb >= shiftThreshold;

    // Map changepoint risk smoothly into online forgetting factor lambda
    const recommendedLambda = Number(
      Math.max(0.80, Math.min(0.975, 0.972 - changepointProb * 0.17)).toFixed(4),
    );

    out[i] = {
      changepointProb: Number(changepointProb.toFixed(4)),
      zeroRunProb: Number(zeroRunProb.toFixed(4)),
      expectedRunLength: Number(expectedRun.toFixed(2)),
      surpriseNats: Number(surpriseNats.toFixed(3)),
      regimeShift,
      recommendedLambda,
    };
  }

  return out;
}

/** Summarizes the latest BOCPD state over the trailing causal window. */
export function summarizeLatestBocpd(closes: number[], tailLookback = 12): BocpdSummary {
  const series = computeBocpdSeries(closes);
  if (series.length === 0) {
    return {
      latest: defaultState(),
      recentPeakShiftProb: 0,
      shiftCount: 0,
      avgRunLength: 1,
      status: 'STABLE',
      noteAr: 'بيانات غير كافية لرصد تحوّل النظام.',
      noteEn: 'Insufficient bars for Bayesian changepoint estimation.',
    };
  }

  const latest = series[series.length - 1];
  const start = Math.max(0, series.length - tailLookback);
  let recentPeakShiftProb = 0;
  let shiftCount = 0;
  let runSum = 0;
  for (let i = start; i < series.length; i++) {
    if (series[i].changepointProb > recentPeakShiftProb) recentPeakShiftProb = series[i].changepointProb;
    if (series[i].regimeShift) shiftCount += 1;
    runSum += series[i].expectedRunLength;
  }
  const avgRunLength = runSum / Math.max(1, series.length - start);

  const status: BocpdSummary['status'] =
    latest.changepointProb >= 0.34
      ? 'SHIFT_DETECTED'
      : recentPeakShiftProb >= 0.24 || latest.surpriseNats >= 2.1
        ? 'TRANSITION'
        : 'STABLE';

  const pct = Math.round(latest.changepointProb * 100);
  const peakPct = Math.round(recentPeakShiftProb * 100);

  const noteAr =
    status === 'SHIFT_DETECTED'
      ? `رصد تحوّل نظام فوري (${pct}% · طول متوقع ${latest.expectedRunLength.toFixed(0)} شمعة) — تفعيل نسيان متسارع λ=${latest.recommendedLambda.toFixed(2)}.`
      : status === 'TRANSITION'
        ? `منطقة انتقال بنيوي (ذروة ${peakPct}% · مفاجأة ${latest.surpriseNats.toFixed(2)} nats) — حذر عند الدخول.`
        : `النظام مستقر (تحوّل ${pct}% · عمر السلسلة ${latest.expectedRunLength.toFixed(0)} شمعة · λ=${latest.recommendedLambda.toFixed(2)}).`;

  const noteEn =
    status === 'SHIFT_DETECTED'
      ? `Regime shift detected (${pct}% · run ${latest.expectedRunLength.toFixed(0)} bars) — faster decay λ=${latest.recommendedLambda.toFixed(2)}.`
      : status === 'TRANSITION'
        ? `Structural transition watch (peak ${peakPct}% · surprise ${latest.surpriseNats.toFixed(2)} nats).`
        : `Regime stable (shift ${pct}% · run ${latest.expectedRunLength.toFixed(0)} bars · λ=${latest.recommendedLambda.toFixed(2)}).`;

  return {
    latest,
    recentPeakShiftProb: Number(recentPeakShiftProb.toFixed(4)),
    shiftCount,
    avgRunLength: Number(avgRunLength.toFixed(2)),
    status,
    noteAr,
    noteEn,
  };
}
