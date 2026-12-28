/**
 * Active Inference Policy Selection via Expected Free Energy G(pi)
 *
 * Replaces rigid binary thresholds with a variational decision rule comparing
 * four discrete actions: ENTER, REDUCE, WAIT, and ABSTAIN.
 *
 *   G(pi) = Risk(pi) + Ambiguity(pi) - EpistemicValue(pi)
 *
 * The policy minimizing Expected Free Energy G(pi) wins.
 */

import type { BocpdSummary } from './bayesianChangepoint';
import type { PredictiveCodingSummary } from './predictiveCoding';
import type { QuantSignal } from './types';

export type ActivePolicyAction = 'ENTER' | 'REDUCE' | 'WAIT' | 'ABSTAIN';

export interface PolicyEvaluation {
  action: ActivePolicyAction;
  expectedFreeEnergy: number; // G(pi): lower is better
  risk: number;
  ambiguity: number;
  epistemicValue: number;
  sizeScale: number;
}

export interface ActiveInferencePolicySummary {
  bestAction: ActivePolicyAction;
  bestG: number;
  sizeScale: number;
  /** Softmax probability / confidence of the winning policy (0..1). */
  confidence: number;
  policies: PolicyEvaluation[];
  noteAr: string;
  noteEn: string;
}

/**
 * Evaluates Expected Free Energy G(pi) across all four policies strictly causally.
 */
export function evaluateActiveInferencePolicy(params: {
  signal: QuantSignal | null;
  predictive: PredictiveCodingSummary;
  bocpd: BocpdSummary;
  causalInvariantScore: number; // 0..100
  cvarR?: number; // negative expected shortfall in R (e.g. -1.0)
}): ActiveInferencePolicySummary {
  const { signal, predictive, bocpd, causalInvariantScore, cvarR = -0.95 } = params;

  if (!signal) {
    const policies: PolicyEvaluation[] = [
      { action: 'WAIT', expectedFreeEnergy: 0.25, risk: 0.0, ambiguity: 0.35, epistemicValue: 0.1, sizeScale: 0 },
      { action: 'ABSTAIN', expectedFreeEnergy: 0.42, risk: 0.0, ambiguity: 0.42, epistemicValue: 0, sizeScale: 0 },
      { action: 'REDUCE', expectedFreeEnergy: 1.25, risk: 0.85, ambiguity: 0.4, epistemicValue: 0, sizeScale: 0.55 },
      { action: 'ENTER', expectedFreeEnergy: 1.65, risk: 1.15, ambiguity: 0.5, epistemicValue: 0, sizeScale: 1.0 },
    ];
    return {
      bestAction: 'WAIT',
      bestG: 0.25,
      sizeScale: 0,
      confidence: 0.62,
      policies,
      noteAr: 'لا توجد إشارة مكتملة — الانتظار هو السياسة الأقل طاقة حرة.',
      noteEn: 'No active setup — WAIT minimizes expected free energy.',
    };
  }

  const pWin = Math.max(0.15, Math.min(0.88, signal.posterior / 100));
  const pLoss = 1 - pWin;
  const tailPenalty = Math.max(0, Math.abs(Math.min(0, cvarR)) - 0.85) * 0.6;
  const rrExpectancy = pWin * signal.rr1 - pLoss * 1.0;
  const invRatio = Math.max(0, Math.min(1, causalInvariantScore / 100));

  // Pragmatic risk of entering full size right now
  const baseRisk = Math.max(
    0.05,
    pLoss * 1.15 + tailPenalty + Math.max(0, -rrExpectancy) * 0.9 - Math.max(0, rrExpectancy) * 0.35,
  );

  // Ambiguity from hierarchical disagreement, regime shift risk, and low precision
  const shiftRisk = bocpd.latest.changepointProb;
  const lowClosePenalty = Math.max(0, 0.55 - signal.closeStrength) * 0.7;
  const baseAmbiguity = Math.max(
    0.04,
    0.35 * Math.min(2, predictive.freeEnergy) +
      0.75 * shiftRisk +
      0.42 * (1 - invRatio) +
      lowClosePenalty,
  );

  // Epistemic value of waiting one more bar for confirmation (highest when uncertain)
  const waitEpistemic = Math.max(
    0.05,
    Math.min(
      0.95,
      0.45 * shiftRisk +
        0.35 * Math.max(0, predictive.complexityKl - 0.35) +
        0.30 * Math.max(0, 0.6 - signal.closeStrength) +
        0.18 * (1 - predictive.regimeAgreement),
    ),
  );

  // Opportunity cost of missing a strong aligned reversal
  const missedEdgeCost = Math.max(0, rrExpectancy) * (0.55 + 0.45 * invRatio);

  const enterG = baseRisk + baseAmbiguity - 0.14 * predictive.accuracyScore;
  const reduceG =
    0.58 * baseRisk + 0.66 * baseAmbiguity - 0.08 * predictive.accuracyScore + 0.06;
  const waitG = 0.24 * missedEdgeCost + 0.52 * baseAmbiguity + 0.22 - waitEpistemic;
  const abstainG =
    0.42 * missedEdgeCost +
    0.25 * (1 - shiftRisk) +
    0.38 -
    0.45 * Math.max(0, baseRisk + baseAmbiguity - 1.1);

  const round = (v: number) => Number(v.toFixed(3));

  const policies: PolicyEvaluation[] = [
    {
      action: 'ENTER',
      expectedFreeEnergy: round(enterG),
      risk: round(baseRisk),
      ambiguity: round(baseAmbiguity),
      epistemicValue: round(0.14 * predictive.accuracyScore),
      sizeScale: pWin >= 0.56 && predictive.freeEnergy < 0.75 && invRatio >= 0.65 ? 1.12 : 1.0,
    },
    {
      action: 'REDUCE',
      expectedFreeEnergy: round(reduceG),
      risk: round(0.58 * baseRisk),
      ambiguity: round(0.66 * baseAmbiguity),
      epistemicValue: round(0.08 * predictive.accuracyScore),
      sizeScale: 0.6,
    },
    {
      action: 'WAIT',
      expectedFreeEnergy: round(waitG),
      risk: round(0.24 * missedEdgeCost),
      ambiguity: round(0.52 * baseAmbiguity),
      epistemicValue: round(waitEpistemic),
      sizeScale: 0,
    },
    {
      action: 'ABSTAIN',
      expectedFreeEnergy: round(abstainG),
      risk: round(0.42 * missedEdgeCost),
      ambiguity: round(0.25 * (1 - shiftRisk)),
      epistemicValue: round(0.45 * Math.max(0, baseRisk + baseAmbiguity - 1.1)),
      sizeScale: 0,
    },
  ];
  policies.sort((a, b) => a.expectedFreeEnergy - b.expectedFreeEnergy);

  const winner = policies[0];

  // Softmax confidence over negative G(pi) (lower G => higher probability)
  const temp = 0.35;
  const exps = policies.map((p) => Math.exp(-(p.expectedFreeEnergy - winner.expectedFreeEnergy) / temp));
  const expSum = exps.reduce((a, b) => a + b, 0);
  const confidence = Number((exps[0] / Math.max(1e-9, expSum)).toFixed(2));

  const actionAr: Record<ActivePolicyAction, string> = {
    ENTER: 'دخول كامل',
    REDUCE: 'دخول مخفّض',
    WAIT: 'انتظار تأكيد',
    ABSTAIN: 'امتناع',
  };

  const noteAr = `سياسة الاستدلال النشط: ${actionAr[winner.action]} (G=${winner.expectedFreeEnergy.toFixed(2)} · ثقة ${Math.round(confidence * 100)}%).`;
  const noteEn = `Active Inference policy: ${winner.action} (G=${winner.expectedFreeEnergy.toFixed(2)} · conf ${Math.round(confidence * 100)}%).`;

  return {
    bestAction: winner.action,
    bestG: winner.expectedFreeEnergy,
    sizeScale: winner.sizeScale,
    confidence,
    policies,
    noteAr,
    noteEn,
  };
}
