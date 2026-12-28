/**
 * Causal Invariance Gate & Counterfactual Attribution Engine
 *
 * Inspired by Judea Pearl's Structural Causal Models (SCM) and Invariant
 * Causal Prediction:
 *   1. Tests whether each factor's realized R lift stays sign-consistent
 *      across market regimes (BULLISH, RANGING, BEARISH).
 *   2. Applies empirical Bayes shrinkage n / (n + 6) to avoid overfitting
 *      small samples.
 *   3. Penalizes spurious correlations that flip sign between regimes.
 *   4. Computes counterfactual attribution across the user's live Journal.
 */

import type { BacktestTrade, FactorKey, JournalEntry, MarketRegime, QuantSignal } from './types';

export interface CausalFactorScore {
  key: FactorKey;
  /** Empirical-Bayes shrunk counterfactual R lift: E[R|k=1] - E[R|k=0]. */
  counterfactualLiftR: number;
  /** Cross-regime sign stability score (0..1, 1 = invariant across regimes). */
  invariance: number;
  activeTrades: number;
  regimesTested: number;
  verdict: 'CAUSAL_CORE' | 'CONDITIONAL' | 'SPURIOUS';
}

export interface CausalGateSummary {
  /** Aggregate invariance score for the active signal's factors (0..100). */
  invariantScore: number;
  /** Number of active factors flagged as unstable/spurious across regimes. */
  spuriousWarningCount: number;
  /** Bounded causal position multiplier (0.72..1.18). */
  causalMultiplier: number;
  topCausalDrivers: CausalFactorScore[];
  unstableFactors: CausalFactorScore[];
  journalSampleCount: number;
  journalCounterfactualNoteAr: string | null;
  journalCounterfactualNoteEn: string | null;
  noteAr: string;
  noteEn: string;
}

const REGIMES: MarketRegime[] = ['BULLISH', 'RANGING', 'BEARISH'];

function computeJournalCounterfactual(
  journal: JournalEntry[],
  activeSignal: QuantSignal | null,
): { noteAr: string | null; noteEn: string | null; count: number; adj: number } {
  const closed = journal.filter(
    (j) =>
      (j.status === 'WIN' || j.status === 'LOSS' || j.status === 'BREAKEVEN') &&
      typeof j.realizedR === 'number' &&
      Number.isFinite(j.realizedR),
  );
  if (closed.length < 4) {
    return { noteAr: null, noteEn: null, count: closed.length, adj: 0 };
  }

  const allMeanR = closed.reduce((a, b) => a + (b.realizedR ?? 0), 0) / closed.length;

  if (activeSignal) {
    const sameDir = closed.filter((j) => j.direction === activeSignal.direction);
    if (sameDir.length >= 2) {
      const dirMeanR = sameDir.reduce((a, b) => a + (b.realizedR ?? 0), 0) / sameDir.length;
      const lift = dirMeanR - allMeanR;
      const shrunk = lift * (sameDir.length / (sameDir.length + 5));
      const dirAr = activeSignal.direction === 'BOTTOM_LONG' ? 'الشراء' : 'البيع';
      const dirEn = activeSignal.direction === 'BOTTOM_LONG' ? 'LONG' : 'SHORT';
      return {
        count: closed.length,
        adj: Math.max(-0.08, Math.min(0.08, shrunk * 0.14)),
        noteAr: `الواقع المضاد لدفترك (${sameDir.length}/${closed.length} صفقات ${dirAr}): فرق الأداء ${shrunk >= 0 ? '+' : ''}${shrunk.toFixed(2)}R مقابل متوسطك العام.`,
        noteEn: `Journal counterfactual (${sameDir.length}/${closed.length} ${dirEn}): ${shrunk >= 0 ? '+' : ''}${shrunk.toFixed(2)}R vs portfolio baseline.`,
      };
    }
  }

  return {
    count: closed.length,
    adj: 0,
    noteAr: `دفترك الشخصي (${closed.length} صفقات مغلقة): متوسط العائد ${allMeanR >= 0 ? '+' : ''}${allMeanR.toFixed(2)}R.`,
    noteEn: `Personal journal (${closed.length} closed): mean ${allMeanR >= 0 ? '+' : ''}${allMeanR.toFixed(2)}R.`,
  };
}

/**
 * Evaluates causal invariance strictly using trades resolved before the
 * active signal's bar time (zero lookahead when `signal` is historical).
 */
export function evaluateCausalGate(params: {
  signals: QuantSignal[];
  trades: BacktestTrade[];
  activeSignal: QuantSignal | null;
  journal: JournalEntry[];
}): CausalGateSummary {
  const { signals, trades, activeSignal, journal } = params;

  const journalCf = computeJournalCounterfactual(journal, activeSignal);

  if (trades.length < 5 || signals.length === 0) {
    return {
      invariantScore: 55,
      spuriousWarningCount: 0,
      causalMultiplier: Number((1 + journalCf.adj).toFixed(2)),
      topCausalDrivers: [],
      unstableFactors: [],
      journalSampleCount: journalCf.count,
      journalCounterfactualNoteAr: journalCf.noteAr,
      journalCounterfactualNoteEn: journalCf.noteEn,
      noteAr: 'عينة الصفقات غير كافية بعد لقياس الثبات السببي عبر الأنظمة.',
      noteEn: 'Sample still warming up for cross-regime causal invariance testing.',
    };
  }

  const sigById = new Map<string, QuantSignal>();
  for (const s of signals) sigById.set(s.id, s);

  const cutoffTime = activeSignal ? activeSignal.time : Infinity;
  const resolved = trades.filter((t) => t.exitTime <= cutoffTime);
  const sample = resolved.length >= 5 ? resolved : [];

  if (sample.length < 5) {
    return {
      invariantScore: 55,
      spuriousWarningCount: 0,
      causalMultiplier: Number((1 + journalCf.adj).toFixed(2)),
      topCausalDrivers: [],
      unstableFactors: [],
      journalSampleCount: journalCf.count,
      journalCounterfactualNoteAr: journalCf.noteAr,
      journalCounterfactualNoteEn: journalCf.noteEn,
      noteAr: 'لا توجد صفقات محسومة قبل هذه الإشارة لقياس الثبات السببي.',
      noteEn: 'No prior resolved trades available before this signal timestamp.',
    };
  }

  const factorKeys = new Set<FactorKey>();
  for (const t of sample) {
    const sig = sigById.get(t.signalId);
    if (!sig) continue;
    for (const f of sig.factors) factorKeys.add(f.key);
  }

  const scores: CausalFactorScore[] = [];

  for (const key of factorKeys) {
    let onSum = 0;
    let onN = 0;
    let offSum = 0;
    let offN = 0;

    const regLiftSigns: number[] = [];

    for (const regime of REGIMES) {
      let rOn = 0;
      let rOnN = 0;
      let rOff = 0;
      let rOffN = 0;

      for (const t of sample) {
        const sig = sigById.get(t.signalId);
        if (!sig) continue;
        const active = sig.factors.some((f) => f.key === key && f.active);
        if (active) {
          if (regime === REGIMES[0]) {
            onSum += t.netR;
            onN += 1;
          }
          if (sig.regimeAtSignal === regime) {
            rOn += t.netR;
            rOnN += 1;
          }
        } else {
          if (regime === REGIMES[0]) {
            offSum += t.netR;
            offN += 1;
          }
          if (sig.regimeAtSignal === regime) {
            rOff += t.netR;
            rOffN += 1;
          }
        }
      }

      if (rOnN >= 2 && rOffN >= 2) {
        const diff = rOn / rOnN - rOff / rOffN;
        if (Math.abs(diff) > 0.05) regLiftSigns.push(diff >= 0 ? 1 : -1);
      }
    }

    const rawLift = onN >= 2 && offN >= 2 ? onSum / onN - offSum / offN : 0;
    const minN = Math.min(onN, offN);
    const shrink = minN / (minN + 6);
    const shrunkLift = rawLift * shrink;

    let invariance = 0.6;
    if (regLiftSigns.length >= 2) {
      const posCount = regLiftSigns.filter((s) => s > 0).length;
      const negCount = regLiftSigns.length - posCount;
      const consensus = Math.max(posCount, negCount) / regLiftSigns.length;
      // Reward invariant positive lifts; penalize sign-flipping spurious relationships
      invariance = shrunkLift >= 0 ? consensus : Math.max(0.15, 1 - consensus * 0.6);
    } else if (shrunkLift > 0.06) {
      invariance = 0.72;
    } else if (shrunkLift < -0.06) {
      invariance = 0.32;
    }

    const verdict: CausalFactorScore['verdict'] =
      invariance >= 0.7 && shrunkLift >= 0.03
        ? 'CAUSAL_CORE'
        : invariance < 0.45 || shrunkLift < -0.06
          ? 'SPURIOUS'
          : 'CONDITIONAL';

    scores.push({
      key,
      counterfactualLiftR: Number(shrunkLift.toFixed(3)),
      invariance: Number(invariance.toFixed(2)),
      activeTrades: onN,
      regimesTested: regLiftSigns.length,
      verdict,
    });
  }

  scores.sort((a, b) => b.counterfactualLiftR * b.invariance - a.counterfactualLiftR * a.invariance);

  const activeSet = new Set<FactorKey>(
    activeSignal ? activeSignal.factors.filter((f) => f.active).map((f) => f.key) : [],
  );
  const relevantScores =
    activeSet.size > 0 ? scores.filter((s) => activeSet.has(s.key)) : scores;

  const avgInvariance =
    relevantScores.length > 0
      ? relevantScores.reduce((a, b) => a + b.invariance, 0) / relevantScores.length
      : 0.55;

  const spuriousWarningCount = relevantScores.filter((s) => s.verdict === 'SPURIOUS').length;
  const invariantScore = Math.round(Math.max(10, Math.min(98, avgInvariance * 100 - spuriousWarningCount * 6)));

  const rawMult =
    0.85 +
    (invariantScore / 100) * 0.30 -
    spuriousWarningCount * 0.06 +
    journalCf.adj;
  const causalMultiplier = Number(Math.max(0.72, Math.min(1.18, rawMult)).toFixed(2));

  const topCausalDrivers = scores.filter((s) => s.verdict === 'CAUSAL_CORE').slice(0, 3);
  const unstableFactors = scores.filter((s) => s.verdict === 'SPURIOUS').slice(0, 3);

  const noteAr =
    spuriousWarningCount >= 2
      ? `تحذير سببي (${invariantScore}% ثبات): ${spuriousWarningCount} عوامل غير مستقرة عبر الأنظمة — خفض الوزن.`
      : topCausalDrivers.length > 0
        ? `ثبات سببي قوي (${invariantScore}%) مدعوم بـ ${topCausalDrivers.length} عوامل مستقرة عبر الأنظمة.`
        : `ثبات سببي متوازن (${invariantScore}%) عبر ${sample.length} صفقة محسومة.`;

  const noteEn =
    spuriousWarningCount >= 2
      ? `Causal warning (${invariantScore}% invariant): ${spuriousWarningCount} regime-unstable factors damped.`
      : topCausalDrivers.length > 0
        ? `Strong causal invariance (${invariantScore}%) backed by ${topCausalDrivers.length} core factors.`
        : `Balanced causal invariance (${invariantScore}%) across ${sample.length} resolved trades.`;

  return {
    invariantScore,
    spuriousWarningCount,
    causalMultiplier,
    topCausalDrivers,
    unstableFactors,
    journalSampleCount: journalCf.count,
    journalCounterfactualNoteAr: journalCf.noteAr,
    journalCounterfactualNoteEn: journalCf.noteEn,
    noteAr,
    noteEn,
  };
}
