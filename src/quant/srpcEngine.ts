import { computeBocpdSeries } from './bayesianChangepoint';
import type { AnalysisSnapshot, BacktestResult, BacktestTrade, FactorKey, QuantSignal } from './types';

export interface SrpcSideMetrics {
  tradesTaken: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  expectancyR: number;
  totalReturnPct: number;
  maxDrawdownPct: number;
  brierScore: number;
  oosTrades: number;
  oosExpectancyR: number;
  oosWinRatePct: number;
}

export interface SrpcDecisionRow {
  signalId: string;
  time: number;
  direction: QuantSignal['direction'];
  sampleSegment: 'IN_SAMPLE' | 'OUT_OF_SAMPLE';
  surpriseZ: number;
  forgettingLambda: number;
  baselinePosterior: number;
  srpcPosterior: number;
  brierRolling: number;
  cvarR: number;
  sizeMultiplier: number;
  action: 'EXECUTE' | 'REDUCE' | 'ABSTAIN';
  actualNetR: number;
  weightedNetR: number;
  isShadow: boolean;
}

export interface SrpcComparisonResult {
  symbol: AnalysisSnapshot['symbol'];
  interval: AnalysisSnapshot['interval'];
  totalCandidates: number;
  abstainedCount: number;
  reducedCount: number;
  shadowLearnedCount: number;
  avgForgettingLambda: number;
  avgSurpriseZ: number;
  brierDelta: number; // Negative = SR-PC is better calibrated
  returnDeltaPct: number; // Positive = SR-PC earned more
  drawdownDeltaPct: number; // Negative = SR-PC had lower drawdown
  expectancyDeltaR: number; // Positive = SR-PC improved expectancy
  verdict: 'SRPC_BETTER' | 'BASELINE_BETTER' | 'NEUTRAL';
  baseline: SrpcSideMetrics;
  srpc: SrpcSideMetrics;
  baselineCurve: number[];
  srpcCurve: number[];
  recentDecisions: SrpcDecisionRow[];
  memoryCount: number;
  lastLambda: number;
  lastBrier: number;
  avgChangepointProb?: number;
  lastChangepointProb?: number;
  detectedShifts?: number;
}

interface EpisodicMemoryItem {
  features: [number, number, number, number, number];
  direction: QuantSignal['direction'];
  netR: number;
  won: boolean;
  surpriseZ: number;
  brierErr: number;
}

function sigmoid(x: number): number {
  const clamped = Math.max(-8, Math.min(8, x));
  return 1 / (1 + Math.exp(-clamped));
}

function logit(p: number): number {
  const clamped = Math.max(0.05, Math.min(0.95, p));
  return Math.log(clamped / (1 - clamped));
}

function computeKalmanSurpriseSeries(closes: number[]): number[] {
  const out = new Array<number>(closes.length).fill(0);
  if (closes.length < 3) return out;

  let est = 0; // estimated log return mean
  let p = 0.0004; // state variance
  let measVar = 0.0004; // adaptive measurement variance (EMA of squared error)
  const q = 0.000015; // process noise

  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1];
    const curr = closes[i];
    if (prev <= 0 || curr <= 0) continue;
    const ret = Math.log(curr / prev);

    // Predict
    const pPred = p + q;
    const innovation = ret - est;
    const innovationVar = Math.max(1e-8, pPred + measVar);
    out[i] = Math.min(6, Math.abs(innovation) / Math.sqrt(innovationVar));

    // Kalman update
    const gain = pPred / innovationVar;
    est = est + gain * innovation;
    p = (1 - gain) * pPred;

    // Slow adaptive measurement variance
    measVar = Math.max(1e-7, 0.94 * measVar + 0.06 * innovation * innovation);
  }

  return out;
}

function computeSideMetrics(
  rows: Array<{ netR: number; weightedR: number; prob: number; outcome: 0 | 1; segment: 'IN_SAMPLE' | 'OUT_OF_SAMPLE' }>,
  startBalance: number,
  riskPct: number,
): { metrics: SrpcSideMetrics; curve: number[] } {
  const curve: number[] = [startBalance];
  let equity = startBalance;
  let peak = startBalance;
  let maxDd = 0;
  let wins = 0;
  let losses = 0;
  let grossWinR = 0;
  let grossLossR = 0;
  let sumR = 0;
  let brierSum = 0;
  let oosTrades = 0;
  let oosSumR = 0;
  let oosWins = 0;

  for (const r of rows) {
    brierSum += (r.prob - r.outcome) ** 2;
    if (r.weightedR === 0) {
      curve.push(Number(equity.toFixed(2)));
      continue;
    }

    const activeCounted = r.weightedR;
    if (activeCounted > 0) {
      wins += 1;
      grossWinR += activeCounted;
    } else {
      losses += 1;
      grossLossR += Math.abs(activeCounted);
    }
    sumR += activeCounted;

    equity = Math.max(0, equity + equity * (riskPct / 100) * activeCounted);
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 100;
    if (dd > maxDd) maxDd = dd;
    curve.push(Number(equity.toFixed(2)));

    if (r.segment === 'OUT_OF_SAMPLE') {
      oosTrades += 1;
      oosSumR += activeCounted;
      if (activeCounted > 0) oosWins += 1;
    }
  }

  const taken = wins + losses;
  const pf = grossLossR > 0 ? grossWinR / grossLossR : grossWinR > 0 ? 9.99 : 0;
  const totalReturnPct = startBalance > 0 ? ((equity - startBalance) / startBalance) * 100 : 0;

  return {
    curve,
    metrics: {
      tradesTaken: taken,
      wins,
      losses,
      winRatePct: taken > 0 ? Number(((wins / taken) * 100).toFixed(1)) : 0,
      profitFactor: Number(Math.min(9.99, pf).toFixed(2)),
      expectancyR: taken > 0 ? Number((sumR / taken).toFixed(2)) : 0,
      totalReturnPct: Number(totalReturnPct.toFixed(2)),
      maxDrawdownPct: Number(maxDd.toFixed(2)),
      brierScore: rows.length > 0 ? Number((brierSum / rows.length).toFixed(4)) : 0.25,
      oosTrades,
      oosExpectancyR: oosTrades > 0 ? Number((oosSumR / oosTrades).toFixed(2)) : 0,
      oosWinRatePct: oosTrades > 0 ? Number(((oosWins / oosTrades) * 100).toFixed(1)) : 0,
    },
  };
}

function queryEpisodicMemory(
  memory: EpisodicMemoryItem[],
  features: [number, number, number, number, number],
  direction: QuantSignal['direction'],
  k = 6,
): { winRate: number; avgR: number; cvarR: number; effectiveN: number } {
  if (memory.length === 0) {
    return { winRate: 0.48, avgR: 0, cvarR: -1.0, effectiveN: 0 };
  }

  const scored: Array<{ item: EpisodicMemoryItem; sim: number }> = [];
  for (const item of memory) {
    if (item.direction !== direction) continue;
    let distSq = 0;
    for (let d = 0; d < 5; d++) {
      const diff = item.features[d] - features[d];
      distSq += diff * diff;
    }
    const sim = Math.exp(-0.55 * distSq);
    scored.push({ item, sim });
  }

  if (scored.length === 0) {
    return { winRate: 0.48, avgR: 0, cvarR: -1.0, effectiveN: 0 };
  }

  scored.sort((a, b) => b.sim - a.sim);
  const top = scored.slice(0, k);
  let wSum = 0;
  let winWSum = 0;
  let rWSum = 0;
  for (const { item, sim } of top) {
    wSum += sim;
    if (item.won) winWSum += sim;
    rWSum += sim * item.netR;
  }

  const sortedRs = top.map((t) => t.item.netR).sort((a, b) => a - b);
  const tailCount = Math.max(1, Math.ceil(sortedRs.length * 0.35));
  const tailSlice = sortedRs.slice(0, tailCount);
  const cvarR = tailSlice.reduce((a, b) => a + b, 0) / tailSlice.length;

  return {
    winRate: wSum > 0 ? winWSum / wSum : 0.48,
    avgR: wSum > 0 ? rWSum / wSum : 0,
    cvarR,
    effectiveN: wSum,
  };
}

/**
 * Runs a strictly causal (zero-look-ahead) side-by-side comparison between
 * the current ALI QUANT baseline engine and the SR-PC fast-learning loop
 * over the exact same resolved historical trades.
 */
export function runSrpcComparison(
  snapshot: AnalysisSnapshot,
  backtest: BacktestResult,
): SrpcComparisonResult {
  const closes = snapshot.candles.map((c) => c.close);
  const surpriseSeries = computeKalmanSurpriseSeries(closes);
  const bocpdSeries = computeBocpdSeries(closes);

  const signalById = new Map<string, QuantSignal>();
  for (const s of snapshot.signals) signalById.set(s.id, s);

  // Sort strictly chronologically (oldest -> newest)
  const chronTrades: BacktestTrade[] = [...backtest.trades].sort((a, b) => a.entryTime - b.entryTime);

  // Adaptive hierarchical online state
  let globalWins = 9.6; // Pseudo-prior ≈ 48% across 20 pseudo-trades
  let globalTotal = 20.0;
  const dirStats: Record<QuantSignal['direction'], { w: number; n: number }> = {
    BOTTOM_LONG: { w: 4.8, n: 10.0 },
    TOP_SHORT: { w: 4.8, n: 10.0 },
  };
  const regimeStats: Record<string, { w: number; n: number }> = {
    BULLISH: { w: 3.84, n: 8.0 },
    RANGING: { w: 3.84, n: 8.0 },
    BEARISH: { w: 3.84, n: 8.0 },
  };
  const factorLogWeights: Record<FactorKey, number> = {
    zoneAlignment: 0.03,
    liquidityTrap: 0.06,
    fvgObConfluence: 0.04,
    rsiDivergence: 0.05,
    cvdDivergence: 0.04,
    exhaustionZScore: 0.03,
    mtfConfluence: 0.05,
    chochConfirm: 0.05,
    markovReversal: 0.02,
    volumeExpansion: 0.02,
  };

  // Online pairwise co-activation matrix to penalize double-counting correlated factors
  const coOccur = new Map<string, number>();
  const getCo = (a: FactorKey, b: FactorKey) => coOccur.get(`${a}|${b}`) ?? 0;
  const updateCo = (active: FactorKey[], decay: number) => {
    for (const [k, v] of coOccur) coOccur.set(k, v * decay);
    for (let i = 0; i < active.length; i++) {
      for (let j = i + 1; j < active.length; j++) {
        const key = `${active[i]}|${active[j]}`;
        coOccur.set(key, Math.min(1, (coOccur.get(key) ?? 0) + (1 - decay) * 2.2));
      }
    }
  };

  const episodicMemory: EpisodicMemoryItem[] = [];
  const recentBrier: number[] = [];
  const recentNetRs: number[] = [];
  let rollingLambda = 0.96;
  let errorEwma = 0.24;

  // Pending trades awaiting strict causal exitTime <= next.entryTime resolution
  interface PendingEntry {
    exitTime: number;
    outcome: 0 | 1;
    netR: number;
    prob: number;
    direction: QuantSignal['direction'];
    regime: string;
    activeFactors: FactorKey[];
    features: [number, number, number, number, number];
    surpriseZ: number;
    changepointProb: number;
    isShadow: boolean;
  }
  const pending: PendingEntry[] = [];

  const applyOnlineUpdate = (entry: PendingEntry) => {
    const brierErr = (entry.prob - entry.outcome) ** 2;
    recentBrier.push(brierErr);
    if (recentBrier.length > 16) recentBrier.shift();
    recentNetRs.push(entry.netR);
    if (recentNetRs.length > 20) recentNetRs.shift();

    // Adaptive forgetting factor (BOCPD changepoint plasticity + rolling Brier surge)
    errorEwma = 0.82 * errorEwma + 0.18 * brierErr;
    const errorRatio = errorEwma / 0.23;
    const errorLambda = 0.97 - Math.max(0, errorRatio - 0.95) * 0.14;
    const bocpdLambda = 0.972 - entry.changepointProb * 0.17;
    rollingLambda = Math.max(0.82, Math.min(0.975, 0.55 * errorLambda + 0.45 * bocpdLambda));

    // Shadow learning uses slightly gentler weight (0.65) so virtual trials accelerate adaptation safely
    const sampleWeight = entry.isShadow ? 0.65 : 1.0;
    const surpriseBoost = 1 + Math.min(0.8, Math.max(0, entry.surpriseZ - 1.0) * 0.3);
    const learnRate = 0.09 * surpriseBoost * sampleWeight;
    const err = entry.outcome - entry.prob;

    // 1. Hierarchical decay + update
    globalWins = globalWins * rollingLambda + entry.outcome * sampleWeight;
    globalTotal = globalTotal * rollingLambda + sampleWeight;

    const ds = dirStats[entry.direction];
    ds.w = ds.w * rollingLambda + entry.outcome * sampleWeight;
    ds.n = ds.n * rollingLambda + sampleWeight;

    const rs = regimeStats[entry.regime] ?? { w: 3.84, n: 8.0 };
    rs.w = rs.w * rollingLambda + entry.outcome * sampleWeight;
    rs.n = rs.n * rollingLambda + sampleWeight;
    regimeStats[entry.regime] = rs;

    // 2. Surprise-weighted gradient update for active factor log-odds
    const perFactorStep = entry.activeFactors.length > 0 ? learnRate / Math.sqrt(entry.activeFactors.length) : 0;
    for (const fk of entry.activeFactors) {
      const next = factorLogWeights[fk] * 0.985 + perFactorStep * err;
      factorLogWeights[fk] = Math.max(-0.28, Math.min(0.45, next));
    }

    // 3. Pairwise co-activation matrix update
    updateCo(entry.activeFactors, rollingLambda);

    // 4. Instant O(1) Episodic Memory append
    episodicMemory.push({
      features: entry.features,
      direction: entry.direction,
      netR: entry.netR,
      won: entry.outcome === 1,
      surpriseZ: entry.surpriseZ,
      brierErr,
    });
    if (episodicMemory.length > 80) episodicMemory.shift();
  };

  const baselineEval: Array<{
    netR: number;
    weightedR: number;
    prob: number;
    outcome: 0 | 1;
    segment: 'IN_SAMPLE' | 'OUT_OF_SAMPLE';
  }> = [];
  const srpcEval: Array<{
    netR: number;
    weightedR: number;
    prob: number;
    outcome: 0 | 1;
    segment: 'IN_SAMPLE' | 'OUT_OF_SAMPLE';
  }> = [];
  const decisions: SrpcDecisionRow[] = [];

  let abstainedCount = 0;
  let reducedCount = 0;
  let shadowLearnedCount = 0;
  let lambdaSum = 0;
  let surpriseSum = 0;
  let cpProbSum = 0;
  let detectedShifts = 0;

  for (const tr of chronTrades) {
    // Strictly causal resolution of all previously completed real & shadow trades
    for (let pIdx = pending.length - 1; pIdx >= 0; pIdx--) {
      if (pending[pIdx].exitTime <= tr.entryTime) {
        const resolved = pending.splice(pIdx, 1)[0];
        applyOnlineUpdate(resolved);
      }
    }

    const sig = signalById.get(tr.signalId);
    const barIdx = sig?.barIndex ?? 0;
    const localSurprise = Math.max(
      surpriseSeries[barIdx] ?? 0,
      barIdx > 0 ? (surpriseSeries[barIdx - 1] ?? 0) : 0,
      barIdx > 1 ? (surpriseSeries[barIdx - 2] ?? 0) : 0,
    );
    const localCpProb = Math.max(
      bocpdSeries[barIdx]?.changepointProb ?? 0,
      barIdx > 0 ? (bocpdSeries[barIdx - 1]?.changepointProb ?? 0) : 0,
    );
    cpProbSum += localCpProb;
    if (localCpProb >= 0.34) detectedShifts += 1;

    const activeFactors: FactorKey[] = sig
      ? sig.factors.filter((f) => f.active).map((f) => f.key)
      : [];
    const regime = sig?.regimeAtSignal ?? 'RANGING';

    const features: [number, number, number, number, number] = sig
      ? [
          sig.zScore / 3,
          (sig.rsiAtSignal - 50) / 30,
          (sig.rangePositionPct - 50) / 50,
          (sig.adxAtSignal - 25) / 25,
          sig.closeStrength,
        ]
      : [0, 0, 0, 0, 0.5];

    // Hierarchical pooled prior
    const globalP = globalWins / Math.max(1, globalTotal);
    const dirP = dirStats[tr.direction].w / Math.max(1, dirStats[tr.direction].n);
    const regObj = regimeStats[regime] ?? { w: 3.84, n: 8.0 };
    const regP = regObj.w / Math.max(1, regObj.n);
    const prior = Math.max(0.32, Math.min(0.68, 0.45 * globalP + 0.30 * dirP + 0.25 * regP));

    // Anti-double-counting causal factor sum
    let logOdds = logit(prior);
    for (let i = 0; i < activeFactors.length; i++) {
      const fk = activeFactors[i];
      let corrSum = 0;
      for (let j = 0; j < activeFactors.length; j++) {
        if (i === j) continue;
        corrSum += getCo(fk, activeFactors[j]);
      }
      const avgCorr = activeFactors.length > 1 ? corrSum / (activeFactors.length - 1) : 0;
      const independenceDiscount = 1 / (1 + 0.45 * avgCorr);
      logOdds += factorLogWeights[fk] * independenceDiscount;
    }

    // Small surprise-momentum bonus when a real liquidity shock occurs
    if (localSurprise >= 1.6) {
      logOdds += Math.min(0.16, (localSurprise - 1.5) * 0.08);
    }

    // Episodic k-NN fast memory blend
    const knn = queryEpisodicMemory(episodicMemory, features, tr.direction, 6);
    const modelProb = sigmoid(logOdds);
    const memWeight = knn.effectiveN > 0 ? Math.min(0.35, knn.effectiveN / (knn.effectiveN + 6)) : 0;
    const srpcProb = Math.max(0.15, Math.min(0.85, modelProb * (1 - memWeight) + knn.winRate * memWeight));

    // Meta-cognition: rolling Brier calibration score + empirical CVaR tail risk
    const rollingBrierVal =
      recentBrier.length >= 3
        ? recentBrier.reduce((a, b) => a + b, 0) / recentBrier.length
        : 0.24;

    const sortedRecentR = [...recentNetRs].sort((a, b) => a - b);
    const empiricalCvar =
      sortedRecentR.length >= 4
        ? sortedRecentR
            .slice(0, Math.max(1, Math.ceil(sortedRecentR.length * 0.3)))
            .reduce((a, b) => a + b, 0) / Math.max(1, Math.ceil(sortedRecentR.length * 0.3))
        : knn.cvarR;

    // Decision & dynamic risk multiplier
    let sizeMultiplier = 1.0;
    let action: SrpcDecisionRow['action'] = 'EXECUTE';

    // Warm up cleanly for first 4 trades (still gathering initial memory)
    if (episodicMemory.length >= 4) {
      const poorCalibration = rollingBrierVal > 0.275;
      const weakEdge = srpcProb < 0.46;
      const severeTail = empiricalCvar < -1.05;
      const lowSurpriseNoise = localSurprise < 0.75;

      if ((poorCalibration && srpcProb < 0.50) || (weakEdge && lowSurpriseNoise)) {
        sizeMultiplier = 0;
        action = 'ABSTAIN';
      } else if (poorCalibration || weakEdge || severeTail || srpcProb < 0.50) {
        sizeMultiplier = 0.55;
        action = 'REDUCE';
      } else if (rollingBrierVal < 0.22 && srpcProb >= 0.54 && empiricalCvar > -0.95) {
        sizeMultiplier = 1.15;
        action = 'EXECUTE';
      } else {
        sizeMultiplier = 0.9;
        action = 'EXECUTE';
      }
    }

    const outcome: 0 | 1 = tr.netR > 0 ? 1 : 0;
    const weightedNetR = sizeMultiplier === 0 ? 0 : Number((tr.netR * sizeMultiplier).toFixed(3));
    const isShadow = sizeMultiplier === 0;

    if (action === 'ABSTAIN') {
      abstainedCount += 1;
      shadowLearnedCount += 1;
    } else if (action === 'REDUCE') {
      reducedCount += 1;
    }

    lambdaSum += rollingLambda;
    surpriseSum += localSurprise;

    baselineEval.push({
      netR: tr.netR,
      weightedR: tr.netR,
      prob: Math.max(0.05, Math.min(0.95, tr.posterior / 100)),
      outcome,
      segment: tr.sampleSegment,
    });
    srpcEval.push({
      netR: tr.netR,
      weightedR: weightedNetR,
      prob: srpcProb,
      outcome,
      segment: tr.sampleSegment,
    });

    decisions.push({
      signalId: tr.signalId,
      time: tr.entryTime,
      direction: tr.direction,
      sampleSegment: tr.sampleSegment,
      surpriseZ: Number(localSurprise.toFixed(2)),
      forgettingLambda: Number(rollingLambda.toFixed(3)),
      baselinePosterior: Number(tr.posterior.toFixed(1)),
      srpcPosterior: Number((srpcProb * 100).toFixed(1)),
      brierRolling: Number(rollingBrierVal.toFixed(3)),
      cvarR: Number(empiricalCvar.toFixed(2)),
      sizeMultiplier: Number(sizeMultiplier.toFixed(2)),
      action,
      actualNetR: Number(tr.netR.toFixed(2)),
      weightedNetR: Number(weightedNetR.toFixed(2)),
      isShadow,
    });

    pending.push({
      exitTime: tr.exitTime,
      outcome,
      netR: tr.netR,
      prob: srpcProb,
      direction: tr.direction,
      regime,
      activeFactors,
      features,
      surpriseZ: localSurprise,
      changepointProb: localCpProb,
      isShadow,
    });
  }

  // Flush remaining pending trades to report final live learned state
  for (const resolved of pending) applyOnlineUpdate(resolved);

  const startBal = backtest.settings.accountBalance;
  const riskPct = backtest.settings.riskPerTradePct;
  const baseRes = computeSideMetrics(baselineEval, startBal, riskPct);
  const srpcRes = computeSideMetrics(srpcEval, startBal, riskPct);

  const brierDelta = Number((srpcRes.metrics.brierScore - baseRes.metrics.brierScore).toFixed(4));
  const returnDeltaPct = Number((srpcRes.metrics.totalReturnPct - baseRes.metrics.totalReturnPct).toFixed(2));
  const drawdownDeltaPct = Number((srpcRes.metrics.maxDrawdownPct - baseRes.metrics.maxDrawdownPct).toFixed(2));
  const expectancyDeltaR = Number((srpcRes.metrics.expectancyR - baseRes.metrics.expectancyR).toFixed(2));

  // Honest scoring: SR-PC wins only if it materially improves risk-adjusted return, expectancy, or calibration
  let score = 0;
  if (brierDelta < -0.005) score += 1;
  else if (brierDelta > 0.008) score -= 1;
  if (returnDeltaPct > 0.25) score += 1;
  else if (returnDeltaPct < -0.25) score -= 1;
  if (drawdownDeltaPct < -0.25) score += 1;
  else if (drawdownDeltaPct > 0.25) score -= 1;
  if (expectancyDeltaR > 0.03) score += 1;
  else if (expectancyDeltaR < -0.03) score -= 1;

  const verdict: SrpcComparisonResult['verdict'] =
    score >= 1 ? 'SRPC_BETTER' : score <= -1 ? 'BASELINE_BETTER' : 'NEUTRAL';

  return {
    symbol: snapshot.symbol,
    interval: snapshot.interval,
    totalCandidates: chronTrades.length,
    abstainedCount,
    reducedCount,
    shadowLearnedCount,
    avgForgettingLambda: chronTrades.length > 0 ? Number((lambdaSum / chronTrades.length).toFixed(3)) : 0.96,
    avgSurpriseZ: chronTrades.length > 0 ? Number((surpriseSum / chronTrades.length).toFixed(2)) : 0,
    brierDelta,
    returnDeltaPct,
    drawdownDeltaPct,
    expectancyDeltaR,
    verdict,
    baseline: baseRes.metrics,
    srpc: srpcRes.metrics,
    baselineCurve: baseRes.curve,
    srpcCurve: srpcRes.curve,
    recentDecisions: [...decisions].reverse().slice(0, 14),
    memoryCount: episodicMemory.length,
    lastLambda: Number(rollingLambda.toFixed(3)),
    lastBrier:
      recentBrier.length > 0
        ? Number((recentBrier.reduce((a, b) => a + b, 0) / recentBrier.length).toFixed(4))
        : 0.24,
    avgChangepointProb:
      chronTrades.length > 0 ? Number((cpProbSum / chronTrades.length).toFixed(3)) : 0,
    lastChangepointProb:
      bocpdSeries.length > 0 ? bocpdSeries[bocpdSeries.length - 1].changepointProb : 0,
    detectedShifts,
  };
}
