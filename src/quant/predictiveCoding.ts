/**
 * Hierarchical Precision-Weighted Predictive Coding & Variational Free Energy
 *
 * Models the six Gold timeframes (1d -> 4h -> 1h -> 15m -> 5m -> 1m) as a
 * cortical predictive hierarchy:
 *   - Higher layers send descending Gaussian priors (mu_p, var_p)
 *   - Lower layers send precision-weighted prediction errors upward
 *   - Total Variational Free Energy balances Complexity (KL) vs Accuracy
 *
 * F = D_KL(q || p) - E_q[ln p(y | theta)]
 */

import type { AnalysisSnapshot, MarketRegime, QuantSignal, Timeframe } from './types';

const HIERARCHY_ORDER: Timeframe[] = ['1w', '1d', '4h', '1h', '30m', '15m', '5m', '1m'];

const LAYER_WEIGHT: Record<Timeframe, number> = {
  '1w': 1.45,
  '1d': 1.35,
  '4h': 1.2,
  '1h': 1.0,
  '30m': 0.92,
  '15m': 0.85,
  '5m': 0.7,
  '1m': 0.55,
};

export interface PredictiveLayerError {
  interval: Timeframe;
  bias: MarketRegime;
  mu: number; // -1..+1 directional/range belief
  precision: number; // inverse variance Pi = 1/sigma^2
  error: number; // bottom-up minus top-down prediction
  weightedError: number; // Pi * error
  zone: 'PREMIUM' | 'DISCOUNT' | 'EQUILIBRIUM';
}

export interface PredictiveCodingSummary {
  /** Variational Free Energy F = Complexity - Accuracy (bounded >= 0 in normalized score). */
  freeEnergy: number;
  /** Exact Gaussian KL(q || p) divergence measuring belief surprise vs higher timeframes. */
  complexityKl: number;
  /** Expected log-likelihood accuracy proxy (0..1). */
  accuracyScore: number;
  /** Effective precision weight Pi = 1 / sigma_q^2 (normalized 0.2..3.0). */
  precisionWeight: number;
  /** Signed precision-weighted prediction error aligned with candidate signal direction. */
  predictionError: number;
  /** Higher-timeframe top-down prior mean (-1 bearish .. +1 bullish). */
  topDownPriorMu: number;
  /** Recognition posterior mean from current timeframe + signal (-1..+1). */
  posteriorMu: number;
  /** Proportion of available layers agreeing with active direction (0..1). */
  regimeAgreement: number;
  status: 'COHERENT' | 'TENSION' | 'SURPRISE';
  layerErrors: PredictiveLayerError[];
  noteAr: string;
  noteEn: string;
}

function regimeToMu(regime: MarketRegime, rangePositionPct: number): number {
  const dir = regime === 'BULLISH' ? 0.6 : regime === 'BEARISH' ? -0.6 : 0;
  // Mean-reversion pull from extremes: high range (80+) creates negative top-down pull for longs
  const extremePull = -((rangePositionPct - 50) / 50) * 0.4;
  return Math.max(-0.98, Math.min(0.98, dir + extremePull));
}

function gaussianKl(muQ: number, varQ: number, muP: number, varP: number): number {
  const safeQ = Math.max(0.04, varQ);
  const safeP = Math.max(0.06, varP);
  const kl = 0.5 * ((safeQ + (muQ - muP) * (muQ - muP)) / safeP - 1 + Math.log(safeP / safeQ));
  return Math.max(0, Math.min(6, kl));
}

/**
 * Evaluates hierarchical predictive coding across available timeframes strictly causally.
 */
export function evaluatePredictiveCoding(
  snapshot: AnalysisSnapshot | null,
  signal: QuantSignal | null,
): PredictiveCodingSummary {
  if (!snapshot) {
    return {
      freeEnergy: 0.5,
      complexityKl: 0.2,
      accuracyScore: 0.5,
      precisionWeight: 1,
      predictionError: 0,
      topDownPriorMu: 0,
      posteriorMu: 0,
      regimeAgreement: 0.5,
      status: 'TENSION',
      layerErrors: [],
      noteAr: 'بانتظار بيانات الشارت لحساب الترميز التنبئي.',
      noteEn: 'Waiting for chart data to compute predictive coding.',
    };
  }

  const currentIdx = HIERARCHY_ORDER.indexOf(snapshot.interval);
  const available = snapshot.mtf?.timeframes.filter((tf) => tf.available) ?? [];

  // Higher timeframes form the descending Top-Down Gaussian prior (mu_p, var_p)
  let priorPrecSum = 0;
  let priorWeightedMu = 0;
  let agreementHits = 0;
  let totalLayers = 0;

  const targetDirSign = signal
    ? signal.direction === 'BOTTOM_LONG'
      ? 1
      : -1
    : snapshot.markov.currentRegime === 'BULLISH'
      ? 1
      : snapshot.markov.currentRegime === 'BEARISH'
        ? -1
        : 0;

  const layerErrors: PredictiveLayerError[] = [];

  for (const tf of available) {
    const layerIdx = HIERARCHY_ORDER.indexOf(tf.interval);
    const mu = regimeToMu(tf.bias, tf.rangePositionPct);
    const zoneBonus =
      (tf.zone === 'PREMIUM' && targetDirSign < 0) || (tf.zone === 'DISCOUNT' && targetDirSign > 0)
        ? 0.22
        : 0;
    const obBonus =
      (tf.inBearObOrFvg && targetDirSign < 0) || (tf.inBullObOrFvg && targetDirSign > 0) ? 0.18 : 0;

    // Higher-order layers carry higher precision when outside equilibrium noise
    const distFromEq = Math.abs(tf.rangePositionPct - 50) / 50;
    const varLayer = Math.max(0.12, 0.52 - 0.18 * distFromEq - zoneBonus * 0.45 - obBonus * 0.35);
    const prec = (LAYER_WEIGHT[tf.interval] ?? 0.8) / varLayer;

    // Only higher-or-equal layers shape the top-down prior
    if (layerIdx <= currentIdx || currentIdx === -1) {
      priorPrecSum += prec;
      priorWeightedMu += prec * mu;
    }

    totalLayers += 1;
    if (
      targetDirSign === 0 ||
      (targetDirSign > 0 && (tf.zone === 'DISCOUNT' || tf.inBullObOrFvg || tf.bias === 'BULLISH')) ||
      (targetDirSign < 0 && (tf.zone === 'PREMIUM' || tf.inBearObOrFvg || tf.bias === 'BEARISH'))
    ) {
      agreementHits += 1;
    }

    const currMu = regimeToMu(snapshot.markov.currentRegime, snapshot.dealingRange.positionPct);
    const err = mu - currMu;
    layerErrors.push({
      interval: tf.interval,
      bias: tf.bias,
      mu: Number(mu.toFixed(2)),
      precision: Number(Math.min(4, prec).toFixed(2)),
      error: Number(err.toFixed(2)),
      weightedError: Number(Math.max(-4, Math.min(4, prec * err)).toFixed(2)),
      zone: tf.zone,
    });
  }

  const topDownPriorMu =
    priorPrecSum > 0
      ? Math.max(-0.98, Math.min(0.98, priorWeightedMu / priorPrecSum))
      : regimeToMu(snapshot.markov.currentRegime, snapshot.dealingRange.positionPct);
  const priorVar = priorPrecSum > 0 ? Math.max(0.10, Math.min(0.85, 1.5 / priorPrecSum)) : 0.48;

  // Recognition posterior q(theta) from the active signal + current bar structure
  const posteriorProb = signal ? Math.max(0.15, Math.min(0.9, signal.posterior / 100)) : 0.5;
  const confMagnitude = (posteriorProb - 0.5) * 2; // -0.7..+0.8
  const posteriorMu = signal
    ? Math.max(-0.98, Math.min(0.98, targetDirSign * Math.max(0.15, 0.35 + confMagnitude * 0.75)))
    : regimeToMu(snapshot.markov.currentRegime, snapshot.dealingRange.positionPct);

  // Higher confluence and stronger rejection close sharpen recognition precision
  const confluenceRatio = signal ? signal.confluenceCount / Math.max(1, signal.maxConfluences) : 0.45;
  const closeQuality = signal ? signal.closeStrength : 0.5;
  const posteriorVar = Math.max(
    0.08,
    Math.min(0.75, 0.58 - 0.24 * confluenceRatio - 0.16 * closeQuality),
  );
  const precisionWeight = Number(Math.max(0.25, Math.min(3.0, 0.45 / posteriorVar)).toFixed(2));

  // Complexity = D_KL(q || p)
  const complexityKl = gaussianKl(posteriorMu, posteriorVar, topDownPriorMu, priorVar);

  // Accuracy = expected evidence of the reversal setup in the dealing range + momentum
  const rangeAligned = signal
    ? (signal.direction === 'BOTTOM_LONG' ? 100 - signal.rangePositionPct : signal.rangePositionPct) / 100
    : Math.abs(snapshot.dealingRange.positionPct - 50) / 50;
  const accuracyScore = Math.max(
    0.08,
    Math.min(0.98, 0.38 * posteriorProb + 0.34 * rangeAligned + 0.28 * confluenceRatio),
  );
  const negLogAccuracy = -Math.log(accuracyScore); // 0.02..2.52

  // Variational Free Energy F = Complexity + (-ln Accuracy)
  const freeEnergy = Number(Math.max(0.05, Math.min(5.0, 0.65 * complexityKl + 0.55 * negLogAccuracy)).toFixed(3));

  // Signed precision-weighted prediction error aligned with target trade direction
  const rawMismatch = posteriorMu - topDownPriorMu;
  const alignedErr = targetDirSign !== 0 ? targetDirSign * rawMismatch : rawMismatch;
  const predictionError = Number(Math.max(-3.5, Math.min(3.5, precisionWeight * alignedErr)).toFixed(2));

  const regimeAgreement = totalLayers > 0 ? Number((agreementHits / totalLayers).toFixed(2)) : 0.5;

  const status: PredictiveCodingSummary['status'] =
    freeEnergy >= 1.45 || complexityKl >= 1.35
      ? 'SURPRISE'
      : freeEnergy >= 0.85 || regimeAgreement < 0.55
        ? 'TENSION'
        : 'COHERENT';

  const noteAr =
    status === 'COHERENT'
      ? `تطابق هرمي عالي الدقة (F=${freeEnergy.toFixed(2)} · KL=${complexityKl.toFixed(2)} · دقة ${Math.round(accuracyScore * 100)}%).`
      : status === 'TENSION'
        ? `توتر تنبئي بين الفريمات (F=${freeEnergy.toFixed(2)} · توافق ${Math.round(regimeAgreement * 100)}%) — يتطلب تدقيقاً.`
        : `مفاجأة هرمية مرتفعة (F=${freeEnergy.toFixed(2)} · KL=${complexityKl.toFixed(2)}) — عكس التيار الأعلى أو ضجيج عالٍ.`;

  const noteEn =
    status === 'COHERENT'
      ? `Coherent hierarchy (F=${freeEnergy.toFixed(2)} · KL=${complexityKl.toFixed(2)} · Acc ${Math.round(accuracyScore * 100)}%).`
      : status === 'TENSION'
        ? `Cross-timeframe tension (F=${freeEnergy.toFixed(2)} · Align ${Math.round(regimeAgreement * 100)}%).`
        : `High hierarchical surprise (F=${freeEnergy.toFixed(2)} · KL=${complexityKl.toFixed(2)}) — counter-HTF or high noise.`;

  return {
    freeEnergy,
    complexityKl: Number(complexityKl.toFixed(3)),
    accuracyScore: Number(accuracyScore.toFixed(3)),
    precisionWeight,
    predictionError,
    topDownPriorMu: Number(topDownPriorMu.toFixed(2)),
    posteriorMu: Number(posteriorMu.toFixed(2)),
    regimeAgreement,
    status,
    layerErrors,
    noteAr,
    noteEn,
  };
}
