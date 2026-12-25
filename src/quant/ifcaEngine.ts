import type {
  AnalysisSnapshot,
  BacktestResult,
  BacktestTrade,
  IfcaVerdict,
  QuantSignal,
  SignalDirection,
  SignalIfcaAssessment,
} from './types';

export type { IfcaVerdict };

export interface IfcaSideMetrics {
  tradesTaken: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  expectancyR: number;
  totalReturnPct: number;
  maxDrawdownPct: number;
  oosTrades: number;
  oosExpectancyR: number;
  oosWinRatePct: number;
}

export interface IfcaClockState {
  totalTensionUnits: number;
  latestTensionDensity: number;
  latestCompression: number;
  latestEfficiency: number;
  phaseLabel: 'AWAKENING' | 'ABSORPTION' | 'DEAD_CHOP' | 'EXPANSION';
}

export interface IfcaObligationSnapshot {
  alliedFuel: number;
  enemyFuel: number;
  netBalance: number; // -1..+1
  trappedLongs: number;
  trappedShorts: number;
  nearestPainPrice: number | null;
}

export interface IfcaVaultState {
  mechanicsStrength: {
    sweepRupture: number;
    obligationEdge: number;
    absorption: number;
    exhaustion: number;
  };
  stageEpoch: number;
  stageDemolitions: number;
  stageTrades: number;
  stageNetR: number;
  stageRuptureEnergy: number;
  scarCount: number;
  victoryArchetypeCount: number;
  scarVetoesCount: number;
}

export interface IfcaTrialRow {
  signalId: string;
  time: number;
  direction: SignalDirection;
  sampleSegment: 'IN_SAMPLE' | 'OUT_OF_SAMPLE';
  tensionUnit: number;
  tensionCompression: number;
  effortEfficiency: number;
  alliedFuel: number;
  enemyFuel: number;
  obligationNet: number;
  prosecutorScore: number;
  defenderScore: number;
  contradictionMargin: number;
  scarSimilarity: number;
  victorySimilarity: number;
  verdict: IfcaVerdict;
  sizeMultiplier: number;
  stageEpoch: number;
  demolishedAfter: boolean;
  actualNetR: number;
  weightedNetR: number;
  briefAr: string;
  briefEn: string;
  leadingProofAr: string;
  leadingProofEn: string;
  leadingDefenseAr: string;
  leadingDefenseEn: string;
}

export interface IfcaComparisonResult {
  symbol: AnalysisSnapshot['symbol'];
  interval: AnalysisSnapshot['interval'];
  totalCandidates: number;
  executedCount: number;
  convictionCount: number;
  conditionalCount: number;
  abstainedCount: number;
  scarVetoCount: number;
  avgMargin: number;
  avgObligationNet: number;
  returnDeltaPct: number;
  drawdownDeltaPct: number;
  expectancyDeltaR: number;
  overallVerdict: 'IFCA_BETTER' | 'BASELINE_BETTER' | 'NEUTRAL';
  baseline: IfcaSideMetrics;
  ifca: IfcaSideMetrics;
  baselineCurve: number[];
  ifcaCurve: number[];
  clock: IfcaClockState;
  latestObligation: IfcaObligationSnapshot;
  vaults: IfcaVaultState;
  demolitionTimes: number[];
  recentTrials: IfcaTrialRow[];
}

interface TensionBar {
  tension: number;
  cumTension: number;
  tensionUnit: number;
  compression: number;
  efficiency: number;
}

interface TrappedCohort {
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  painPrice: number; // forced stop / liquidation trigger
  mass: number;
  bornTension: number;
  bornBar: number;
}

interface FingerprintRecord {
  vec: [number, number, number, number, number, number];
  netR: number;
  tensionUnit: number;
}

interface PendingTrial {
  exitTime: number;
  netR: number;
  outcome: 0 | 1;
  verdict: IfcaVerdict;
  executed: boolean;
  prosecutorScore: number;
  laws: {
    sweepRupture: number;
    obligationEdge: number;
    absorption: number;
    exhaustion: number;
  };
  fingerprint: [number, number, number, number, number, number];
  tensionUnit: number;
  trialRowRef: IfcaTrialRow;
}

const TENSION_UNIT_SCALE = 2.25;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Pillar 1: Event-Tension Clock.
 * Replaces equal wall-clock candles with variable-density effort units.
 * Quiet chop compresses to silence; liquidity sweeps and displacements expand attention.
 * Strictly causal: uses only bars [0..i].
 */
function buildEventTensionClock(snapshot: AnalysisSnapshot): TensionBar[] {
  const { candles, atr } = snapshot;
  const n = candles.length;
  const out: TensionBar[] = new Array(n);
  if (n === 0) return out;

  // Causal rolling median/mean volume baseline (safe if volume === 0 on spot FX)
  let volEma = 0;
  let cumTension = 0;
  let tensionEma = 1.0;

  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const prev = i > 0 ? candles[i - 1] : c;
    const localAtr = Math.max(
      1e-8,
      atr[i] ?? (c.high - c.low > 0 ? c.high - c.low : Math.abs(c.close) * 0.002),
    );

    const disp = Math.abs(c.close - prev.close) / localAtr;
    const barRange = Math.max(0, c.high - c.low);
    const upperWick = Math.max(0, c.high - Math.max(c.open, c.close));
    const lowerWick = Math.max(0, Math.min(c.open, c.close) - c.low);
    const wickAsym = Math.abs(upperWick - lowerWick);
    const turb = (barRange + 0.65 * wickAsym) / (1.45 * localAtr);

    let volMult = 1.0;
    if (c.volume > 0) {
      if (volEma <= 0) {
        volEma = c.volume;
      } else {
        const ratio = c.volume / Math.max(1e-9, volEma);
        volMult = clamp(0.75 + 0.35 * Math.log1p(Math.max(0, ratio)), 0.72, 1.75);
        volEma = 0.92 * volEma + 0.08 * c.volume;
      }
    }

    const tension = clamp((0.52 * disp + 0.48 * turb) * volMult, 0.05, 5.0);
    cumTension += tension;
    tensionEma = 0.94 * tensionEma + 0.06 * tension;

    // 5-bar causal tension compression vs longer causal baseline
    let sum5 = tension;
    let count5 = 1;
    for (let k = Math.max(0, i - 4); k < i; k++) {
      sum5 += out[k].tension;
      count5 += 1;
    }
    const avg5 = sum5 / count5;
    const compression = clamp(avg5 / Math.max(0.25, tensionEma), 0.25, 3.0);

    // 6-bar causal displacement efficiency (net move / cumulative tension)
    const startIdx = Math.max(0, i - 5);
    const startAtr = Math.max(1e-8, atr[startIdx] ?? localAtr);
    const netMove = Math.abs(c.close - candles[startIdx].close) / Math.max(1e-8, (localAtr + startAtr) * 0.5);
    let pathTension = tension;
    for (let k = startIdx; k < i; k++) {
      pathTension += out[k].tension;
    }
    const efficiency = clamp(netMove / Math.max(0.35, pathTension), 0, 1.5);

    out[i] = {
      tension,
      cumTension,
      tensionUnit: Math.floor(cumTension / TENSION_UNIT_SCALE),
      compression,
      efficiency,
    };
  }

  return out;
}

/**
 * Pillar 2: Trapped-Mind Obligation Field.
 * Builds a strictly causal ledger of forced obligations (trapped longs & shorts)
 * created prior to `barIndex`, decayed in Event-Tension Time (NOT wall-clock bars).
 */
function evaluateObligationField(
  snapshot: AnalysisSnapshot,
  clock: TensionBar[],
  barIndex: number,
  direction: SignalDirection,
  refPrice: number,
): { snapshot: IfcaObligationSnapshot; sweepRupture: number } {
  const { candles, atr, swings } = snapshot;
  const safeIdx = clamp(barIndex, 0, Math.max(0, candles.length - 1));
  const localAtr = Math.max(
    1e-8,
    atr[safeIdx] ?? Math.abs(refPrice) * 0.003,
  );
  const currentTension = clock[safeIdx]?.cumTension ?? 0;

  // Build recent causal trapped cohorts (lookback 72 bars strictly <= safeIdx)
  const lookStart = Math.max(5, safeIdx - 72);
  const cohorts: TrappedCohort[] = [];

  for (let i = lookStart; i < safeIdx; i++) {
    const c = candles[i];
    const barAtr = Math.max(1e-8, atr[i] ?? localAtr);
    const body = Math.abs(c.close - c.open);
    const range = Math.max(1e-8, c.high - c.low);
    const closePos = (c.close - c.low) / range;

    // Look back 5 bars for local breakout reference (strictly causal)
    let prevHi = -Infinity;
    let prevLo = Infinity;
    for (let k = Math.max(0, i - 5); k < i; k++) {
      if (candles[k].high > prevHi) prevHi = candles[k].high;
      if (candles[k].low < prevLo) prevLo = candles[k].low;
    }

    // Longs chase upside breaks or strong upper rejections that subsequently fail to follow through
    const brokeUp = c.high > prevHi;
    const upperWickReject = (c.high - Math.max(c.open, c.close)) / range >= 0.42;
    if (brokeUp || (closePos >= 0.72 && body >= 0.35 * barAtr)) {
      const mass = clamp((brokeUp ? 1.15 : 0.75) + (upperWickReject ? 0.55 : 0) + (body / barAtr) * 0.25, 0.4, 2.4);
      cohorts.push({
        side: 'LONG',
        entryPrice: (c.high + c.close) * 0.5,
        painPrice: c.low - 0.15 * barAtr,
        mass,
        bornTension: clock[i]?.cumTension ?? 0,
        bornBar: i,
      });
    }

    // Shorts chase downside breaks or strong lower rejections
    const brokeDn = c.low < prevLo;
    const lowerWickReject = (Math.min(c.open, c.close) - c.low) / range >= 0.42;
    if (brokeDn || (closePos <= 0.28 && body >= 0.35 * barAtr)) {
      const mass = clamp((brokeDn ? 1.15 : 0.75) + (lowerWickReject ? 0.55 : 0) + (body / barAtr) * 0.25, 0.4, 2.4);
      cohorts.push({
        side: 'SHORT',
        entryPrice: (c.low + c.close) * 0.5,
        painPrice: c.high + 0.15 * barAtr,
        mass,
        bornTension: clock[i]?.cumTension ?? 0,
        bornBar: i,
      });
    }
  }

  // Simulate causal liquidation/relief up to `safeIdx - 1`
  const active: TrappedCohort[] = [];
  for (const coh of cohorts) {
    let blownOut = false;
    const maxScan = safeIdx;
    for (let j = coh.bornBar + 1; j < maxScan; j++) {
      const cj = candles[j];
      if (coh.side === 'LONG' && cj.low <= coh.painPrice) {
        blownOut = true;
        break;
      }
      if (coh.side === 'SHORT' && cj.high >= coh.painPrice) {
        blownOut = true;
        break;
      }
    }
    if (blownOut) continue;

    // Event-tension age decay: chop keeps obligations alive; fast displacement ages them
    const ageT = Math.max(0, currentTension - coh.bornTension);
    const decay = Math.exp(-ageT / 26);
    if (decay < 0.18) continue;

    // Underwater amplification: trapped traders who are already offside feel forced pressure
    const offsideDist =
      coh.side === 'LONG'
        ? (coh.entryPrice - refPrice) / localAtr
        : (refPrice - coh.entryPrice) / localAtr;
    const offsideBoost = offsideDist > 0 ? 1 + clamp(offsideDist * 0.35, 0, 0.85) : 0.65;

    active.push({
      ...coh,
      mass: coh.mass * decay * offsideBoost,
    });
  }

  let longMassNear = 0;
  let shortMassNear = 0;
  let trappedLongs = 0;
  let trappedShorts = 0;
  let nearestPainPrice: number | null = null;
  let bestPainDist = Infinity;

  for (const a of active) {
    const distAtr = Math.abs(a.painPrice - refPrice) / localAtr;
    if (a.side === 'LONG') {
      trappedLongs += 1;
      if (distAtr <= 3.8) longMassNear += a.mass / (1 + 0.3 * distAtr);
      if (direction === 'TOP_SHORT' && a.painPrice < refPrice && distAtr < bestPainDist) {
        bestPainDist = distAtr;
        nearestPainPrice = a.painPrice;
      }
    } else {
      trappedShorts += 1;
      if (distAtr <= 3.8) shortMassNear += a.mass / (1 + 0.3 * distAtr);
      if (direction === 'BOTTOM_LONG' && a.painPrice > refPrice && distAtr < bestPainDist) {
        bestPainDist = distAtr;
        nearestPainPrice = a.painPrice;
      }
    }
  }

  const alliedFuel = direction === 'TOP_SHORT' ? longMassNear : shortMassNear;
  const enemyFuel = direction === 'TOP_SHORT' ? shortMassNear : longMassNear;
  const netBalance = clamp((alliedFuel - enemyFuel) / (alliedFuel + enemyFuel + 1.2), -1, 1);

  // Active Sweep Rupture check against strictly causally confirmed swings
  const curBar = candles[safeIdx];
  let sweepRupture = 0;
  if (curBar) {
    const prevBar = safeIdx > 0 ? candles[safeIdx - 1] : curBar;
    for (let s = swings.length - 1; s >= 0; s--) {
      const sw = swings[s];
      if (sw.confirmIndex > safeIdx || sw.index >= safeIdx) continue;
      if (safeIdx - sw.index > 90) break;
      if (direction === 'TOP_SHORT' && sw.type === 'HIGH') {
        const pierced = curBar.high > sw.price || prevBar.high > sw.price;
        const reclaimed = curBar.close < sw.price;
        if (pierced && reclaimed) {
          sweepRupture = 1.0;
          break;
        }
        if (Math.abs(curBar.high - sw.price) <= 0.35 * localAtr && curBar.close < sw.price) {
          sweepRupture = Math.max(sweepRupture, 0.55);
        }
      }
      if (direction === 'BOTTOM_LONG' && sw.type === 'LOW') {
        const pierced = curBar.low < sw.price || prevBar.low < sw.price;
        const reclaimed = curBar.close > sw.price;
        if (pierced && reclaimed) {
          sweepRupture = 1.0;
          break;
        }
        if (Math.abs(curBar.low - sw.price) <= 0.35 * localAtr && curBar.close > sw.price) {
          sweepRupture = Math.max(sweepRupture, 0.55);
        }
      }
    }
  }

  return {
    sweepRupture,
    snapshot: {
      alliedFuel: Number(alliedFuel.toFixed(2)),
      enemyFuel: Number(enemyFuel.toFixed(2)),
      netBalance: Number(netBalance.toFixed(3)),
      trappedLongs,
      trappedShorts,
      nearestPainPrice,
    },
  };
}

function similarity(
  a: [number, number, number, number, number, number],
  b: [number, number, number, number, number, number],
): number {
  let distSq = 0;
  for (let i = 0; i < 6; i++) {
    const diff = a[i] - b[i];
    distSq += diff * diff;
  }
  return Math.exp(-0.95 * distSq);
}

function queryVaultSimilarity(
  records: FingerprintRecord[],
  vec: [number, number, number, number, number, number],
): number {
  if (records.length === 0) return 0;
  let best = 0;
  for (const r of records) {
    // Only compare same-direction structural fingerprints cleanly (vec[0] = ±1)
    if (r.vec[0] !== vec[0]) continue;
    const sim = similarity(r.vec, vec);
    if (sim > best) best = sim;
  }
  return best;
}

function computeSideMetrics(
  rows: Array<{ weightedR: number; segment: 'IN_SAMPLE' | 'OUT_OF_SAMPLE' }>,
  startBalance: number,
  riskPct: number,
): { metrics: IfcaSideMetrics; curve: number[] } {
  const curve: number[] = [startBalance];
  let equity = startBalance;
  let peak = startBalance;
  let maxDd = 0;
  let wins = 0;
  let losses = 0;
  let grossWinR = 0;
  let grossLossR = 0;
  let sumR = 0;
  let oosTrades = 0;
  let oosSumR = 0;
  let oosWins = 0;

  for (const r of rows) {
    if (r.weightedR === 0) {
      curve.push(Number(equity.toFixed(2)));
      continue;
    }
    if (r.weightedR > 0) {
      wins += 1;
      grossWinR += r.weightedR;
    } else {
      losses += 1;
      grossLossR += Math.abs(r.weightedR);
    }
    sumR += r.weightedR;

    equity = Math.max(0, equity + equity * (riskPct / 100) * r.weightedR);
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 100;
    if (dd > maxDd) maxDd = dd;
    curve.push(Number(equity.toFixed(2)));

    if (r.segment === 'OUT_OF_SAMPLE') {
      oosTrades += 1;
      oosSumR += r.weightedR;
      if (r.weightedR > 0) oosWins += 1;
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
      oosTrades,
      oosExpectancyR: oosTrades > 0 ? Number((oosSumR / oosTrades).toFixed(2)) : 0,
      oosWinRatePct: oosTrades > 0 ? Number(((oosWins / oosTrades) * 100).toFixed(1)) : 0,
    },
  };
}

/**
 * Runs the complete strictly causal IFCA (Intent-Field Contradiction Architecture):
 *  1) Event-Tension Clock (variable-density effort units)
 *  2) Trapped-Mind Obligation Field (forced stop/exit asymmetry decayed in tension time)
 *  3) Adversarial Proof Court (Reversal Prosecutor vs Continuation Defender — Contradiction Collapse)
 *  4) Regret-Free Stratified Causal Vaults (Mechanics / Disposable Stage / Trap Scars)
 */
export function runIfcaComparison(
  snapshot: AnalysisSnapshot,
  backtest: BacktestResult,
): IfcaComparisonResult {
  const clock = buildEventTensionClock(snapshot);
  const lastIdx = Math.max(0, clock.length - 1);
  const latestBar = clock[lastIdx] ?? {
    tension: 0,
    cumTension: 0,
    tensionUnit: 0,
    compression: 1,
    efficiency: 0.5,
  };

  let phaseLabel: IfcaClockState['phaseLabel'] = 'AWAKENING';
  if (latestBar.compression < 0.72) {
    phaseLabel = 'DEAD_CHOP';
  } else if (latestBar.compression >= 1.15 && latestBar.efficiency < 0.48) {
    phaseLabel = 'ABSORPTION';
  } else if (latestBar.compression >= 1.2 && latestBar.efficiency >= 0.65) {
    phaseLabel = 'EXPANSION';
  }

  const latestClose = snapshot.candles[lastIdx]?.close ?? 0;
  const latestDir: SignalDirection =
    snapshot.dealingRange.positionPct >= 50 ? 'TOP_SHORT' : 'BOTTOM_LONG';
  const latestObligation = evaluateObligationField(
    snapshot,
    clock,
    lastIdx,
    latestDir,
    latestClose,
  ).snapshot;

  const signalById = new Map<string, QuantSignal>();
  for (const s of snapshot.signals) signalById.set(s.id, s);

  const chronTrades: BacktestTrade[] = [...backtest.trades].sort((a, b) => a.entryTime - b.entryTime);

  // Pillar 4: Three Strictly Isolated Causal Vaults
  // Vault A: Slow Mechanics Laws (never wiped by one bad week)
  const mechanics = {
    sweepRupture: 1.0,
    obligationEdge: 1.0,
    absorption: 1.0,
    exhaustion: 1.0,
  };

  // Vault B: Disposable Stage Map (demolished completely on Identity Collapse)
  let stageEpoch = 1;
  let stageDemolitions = 0;
  let stageTrades = 0;
  let stageNetR = 0;
  let stageRuptureEnergy = 0;
  let stageConsecLoss = 0;
  let postDemolitionCaution = 0; // Brief defensive skepticism after tearing down an illusion

  // Vault C: Trap Scar Vault & Victory Archetypes
  const scarVault: FingerprintRecord[] = [];
  const victoryVault: FingerprintRecord[] = [];
  const demolitionTimes: number[] = [];

  const pending: PendingTrial[] = [];

  const resolvePending = (entry: PendingTrial) => {
    const { netR, outcome, laws, fingerprint, tensionUnit } = entry;

    // 1. Update Vault A (Mechanics) very slowly — timeless structural truth
    const reward = clamp(netR, -1.5, 2.5);
    const updateLaw = (cur: number, activeStrength: number) => {
      if (activeStrength <= 0.2) return cur;
      const nudged = cur * 0.992 + (1.0 + 0.14 * reward * activeStrength) * 0.008;
      return clamp(nudged, 0.7, 1.38);
    };
    mechanics.sweepRupture = updateLaw(mechanics.sweepRupture, laws.sweepRupture);
    mechanics.obligationEdge = updateLaw(mechanics.obligationEdge, laws.obligationEdge);
    mechanics.absorption = updateLaw(mechanics.absorption, laws.absorption);
    mechanics.exhaustion = updateLaw(mechanics.exhaustion, laws.exhaustion);

    // 2. Update Vault C (Trap Scars & Victory Archetypes)
    if (netR <= -0.6) {
      scarVault.push({ vec: fingerprint, netR, tensionUnit });
      if (scarVault.length > 40) scarVault.shift();
    } else if (netR >= 0.75) {
      victoryVault.push({ vec: fingerprint, netR, tensionUnit });
      if (victoryVault.length > 40) victoryVault.shift();
    }

    // 3. Update Vault B (Disposable Stage Map) & test Identity Collapse
    // Both executed and high-conviction shadow failures reveal structural reality
    const countsForStage = entry.executed || entry.prosecutorScore >= 52;
    if (!countsForStage) return;

    stageTrades += 1;
    stageNetR += netR;
    if (outcome === 0) {
      stageConsecLoss += 1;
      const surprisePenalty = entry.prosecutorScore >= 56 ? 1.15 : 0.72;
      stageRuptureEnergy = stageRuptureEnergy * 0.88 + surprisePenalty * Math.min(1.3, Math.abs(netR));
    } else {
      stageConsecLoss = 0;
      stageRuptureEnergy = Math.max(0, stageRuptureEnergy * 0.65 - 0.35);
    }

    // Identity Collapse Rule: demolish the entire current stage map without touching Vault A or C
    const identityCollapsed =
      (stageTrades >= 2 && stageRuptureEnergy >= 2.05) ||
      (stageConsecLoss >= 3 && stageNetR <= -2.1);

    if (identityCollapsed) {
      stageEpoch += 1;
      stageDemolitions += 1;
      stageTrades = 0;
      stageNetR = 0;
      stageRuptureEnergy = 0;
      stageConsecLoss = 0;
      postDemolitionCaution = 2; // Defender gets temporary rigor on next 2 trials
      demolitionTimes.push(entry.exitTime);
      entry.trialRowRef.demolishedAfter = true;
    }
  };

  const baselineEval: Array<{ weightedR: number; segment: 'IN_SAMPLE' | 'OUT_OF_SAMPLE' }> = [];
  const ifcaEval: Array<{ weightedR: number; segment: 'IN_SAMPLE' | 'OUT_OF_SAMPLE' }> = [];
  const trials: IfcaTrialRow[] = [];

  let convictionCount = 0;
  let conditionalCount = 0;
  let abstainedCount = 0;
  let scarVetoCount = 0;
  let marginSum = 0;
  let obligationSum = 0;

  for (const tr of chronTrades) {
    // Strictly causal resolution of completed prior trials
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i].exitTime <= tr.entryTime) {
        const done = pending.splice(i, 1)[0];
        resolvePending(done);
      }
    }

    const sig = signalById.get(tr.signalId);
    const barIdx = sig?.barIndex ?? 0;
    const tb = clock[barIdx] ?? latestBar;
    const refPrice = sig?.entry ?? tr.entryPrice;

    const { snapshot: obl, sweepRupture } = evaluateObligationField(
      snapshot,
      clock,
      barIdx,
      tr.direction,
      refPrice,
    );

    const rangePos = sig?.rangePositionPct ?? 50;
    const closeStrength = sig?.closeStrength ?? 0.5;
    const adx = sig?.adxAtSignal ?? 20;
    const adxRollingOver = sig?.adxRollingOver ?? false;
    const mtfScore = sig?.mtfScore ?? 0;
    const zScore = sig?.zScore ?? 0;
    const hasLiquidityTrapFactor =
      sig?.factors.some((f) => f.key === 'liquidityTrap' && f.active) ?? false;
    const hasDivergenceFactor =
      sig?.factors.some((f) => (f.key === 'rsiDivergence' || f.key === 'cvdDivergence') && f.active) ?? false;
    const hasZoneFactor =
      sig?.factors.some((f) => (f.key === 'zoneAlignment' || f.key === 'fvgObConfluence') && f.active) ?? false;

    const dirSign = tr.direction === 'TOP_SHORT' ? -1 : 1;
    const rangeAlignment =
      tr.direction === 'TOP_SHORT'
        ? clamp((rangePos - 40) / 55, 0, 1)
        : clamp((60 - rangePos) / 55, 0, 1);

    // Compact 6D causal fingerprint for Vault C (Trap Scars vs Victory Archetypes)
    const fingerprint: [number, number, number, number, number, number] = [
      dirSign,
      (rangePos - 50) / 50,
      clamp((tb.compression - 1.0) / 1.0, -1.2, 1.5),
      clamp((tb.efficiency - 0.5) / 0.5, -1.2, 1.5),
      obl.netBalance,
      clamp((closeStrength - 0.5) * 2, -1, 1),
    ];

    const scarSim = queryVaultSimilarity(scarVault, fingerprint);
    const victorySim = queryVaultSimilarity(victoryVault, fingerprint);
    const scarBlocked =
      scarVault.length >= 3 &&
      scarSim >= 0.82 &&
      scarSim - victorySim >= 0.22;

    // Raw structural law activations (0..1)
    const laws = {
      sweepRupture: Math.max(sweepRupture, hasLiquidityTrapFactor ? 0.72 : 0),
      obligationEdge: clamp((obl.netBalance + 0.15) / 0.95, 0, 1),
      absorption: clamp(
        (tb.efficiency < 0.48 ? 0.62 : 0.2) * (tb.compression >= 0.9 ? 1.0 : 0.65) +
          (closeStrength >= 0.58 ? 0.35 : 0) +
          (hasDivergenceFactor ? 0.25 : 0),
        0,
        1,
      ),
      exhaustion: clamp(
        0.55 * rangeAlignment +
          (Math.abs(zScore) >= 1.3 ? 0.25 : 0) +
          (hasZoneFactor ? 0.25 : 0) +
          (mtfScore > 15 ? 0.2 : 0),
        0,
        1,
      ),
    };

    // --- Pillar 3: Adversarial Proof Court ---
    // Agent A: REVERSAL PROSECUTOR (builds independent causal proofs scaled by Vault A)
    const pSweep = 22 * laws.sweepRupture * mechanics.sweepRupture;
    const pObligation = 32 * laws.obligationEdge * mechanics.obligationEdge;
    const pAbsorption = 18 * laws.absorption * mechanics.absorption;
    const pExhaustion = 16 * laws.exhaustion * mechanics.exhaustion;
    const pVictoryEcho = victoryVault.length >= 2 && victorySim >= 0.68 ? 12 * victorySim : 0;

    const prosecutorScore = clamp(pSweep + pObligation + pAbsorption + pExhaustion + pVictoryEcho, 0, 100);

    const proofItems = [
      { score: pObligation, ar: 'انحياز إلزام المتداولين المحاصرين', en: 'Trapped-mind obligation edge' },
      { score: pSweep, ar: 'كسر وإغلاق بعد سحب سيولة', en: 'Sweep rupture & reclaim' },
      { score: pAbsorption, ar: 'امتصاص عالٍ مع ضعف كفاءة الإزاحة', en: 'High-tension absorption' },
      { score: pExhaustion, ar: 'تشبع النطاق وتوافق الهيكل', en: 'Structural exhaustion & zone' },
    ].sort((a, b) => b.score - a.score);

    // Agent B: CONTINUATION DEFENDER
    // Carries real null-hypothesis inertia: a reversal must *defeat* continuation, not merely exist.
    const dInertia = 20;
    const dMomentum =
      adx >= 24 && !adxRollingOver && closeStrength < 0.56
        ? 18 + clamp((adx - 24) * 0.7, 0, 14)
        : closeStrength < 0.42
          ? 12
          : 0;
    const dCounterObl =
      obl.netBalance < 0.28
        ? clamp((0.28 - obl.netBalance) * 34, 4, 34)
        : 0;
    const dMidNoMansLand = rangePos > 34 && rangePos < 66 ? 16 : 0;
    const dDeadAir = tb.compression < 0.8 ? clamp((0.85 - tb.compression) * 36, 5, 20) : 0;
    const dScarAmmo = scarVault.length >= 2 ? Math.max(0, scarSim - victorySim * 0.45) * 26 : 0;
    const dStageCaution = postDemolitionCaution > 0 ? 12 : 0;
    const dMtfFight = mtfScore < -15 ? 12 : 0;

    const defenderScore = clamp(
      dInertia + dMomentum + dCounterObl + dMidNoMansLand + dDeadAir + dScarAmmo + dStageCaution + dMtfFight,
      0,
      100,
    );

    const defenseItems = [
      { score: dCounterObl, ar: 'غياب أو انعكاس ضغط المحاصرين', en: 'Weak/counter trapped obligation' },
      { score: dScarAmmo, ar: 'تشابه مع ندبة فخ سابقة', en: 'Matches prior trap scar' },
      { score: dMomentum, ar: 'زخم الاستمرار لم ينكسر', en: 'Continuation momentum intact' },
      { score: dMidNoMansLand, ar: 'السعر وسط النطاق بلا حافة', en: 'Mid-range ambiguity' },
      { score: dDeadAir, ar: 'توتّر ضعيف وضجيج ركود', en: 'Low-tension chop noise' },
      { score: dStageCaution, ar: 'حذر ما بعد هدم فرضية المرحلة', en: 'Post-collapse stage rigor' },
      { score: dMtfFight, ar: 'مقاومة من الإطار الأعلى', en: 'Higher-timeframe conflict' },
    ].sort((a, b) => b.score - a.score);

    const margin = prosecutorScore - defenderScore;

    let verdict: IfcaVerdict;
    let sizeMultiplier = 0;

    if (scarBlocked) {
      verdict = 'SCAR_VETO';
      sizeMultiplier = 0;
      scarVetoCount += 1;
      abstainedCount += 1;
    } else if (margin >= 24 && prosecutorScore >= 60 && obl.netBalance >= 0.22) {
      verdict = 'COLLAPSE_CONVICTION';
      sizeMultiplier = stageTrades >= 2 && stageNetR > 0.6 ? 1.18 : 1.05;
      convictionCount += 1;
    } else if (margin >= 6 && prosecutorScore >= 48) {
      verdict = 'CONDITIONAL_STRIKE';
      sizeMultiplier = postDemolitionCaution > 0 ? 0.55 : 0.78;
      conditionalCount += 1;
    } else {
      verdict = 'DEFENDER_SURVIVES';
      sizeMultiplier = 0;
      abstainedCount += 1;
    }

    if (postDemolitionCaution > 0) postDemolitionCaution -= 1;

    const executed = sizeMultiplier > 0;
    const weightedNetR = executed ? Number((tr.netR * sizeMultiplier).toFixed(3)) : 0;

    const briefAr =
      verdict === 'SCAR_VETO'
        ? `تم الإسقاط فوراً: البصمة تشبه ندبة فخ سابقة (${(scarSim * 100).toFixed(0)}%)`
        : verdict === 'COLLAPSE_CONVICTION'
          ? `انهارت حجة المدافع (+${margin.toFixed(0)}): ${proofItems[0].ar}`
          : verdict === 'CONDITIONAL_STRIKE'
            ? `رجحان مشروط (+${margin.toFixed(0)}): تنفيذ بحجم مخفّف مقابل ${defenseItems[0].ar}`
            : `صمد المدافع (${margin.toFixed(0)}): صمت أمام ${defenseItems[0].ar}`;

    const briefEn =
      verdict === 'SCAR_VETO'
        ? `Vetoed instantly: matches documented trap scar (${(scarSim * 100).toFixed(0)}%)`
        : verdict === 'COLLAPSE_CONVICTION'
          ? `Defense collapsed (+${margin.toFixed(0)}): ${proofItems[0].en}`
          : verdict === 'CONDITIONAL_STRIKE'
            ? `Conditional edge (+${margin.toFixed(0)}): scaled vs ${defenseItems[0].en}`
            : `Defender held (${margin.toFixed(0)}): silent against ${defenseItems[0].en}`;

    const row: IfcaTrialRow = {
      signalId: tr.signalId,
      time: tr.entryTime,
      direction: tr.direction,
      sampleSegment: tr.sampleSegment,
      tensionUnit: tb.tensionUnit,
      tensionCompression: Number(tb.compression.toFixed(2)),
      effortEfficiency: Number(tb.efficiency.toFixed(2)),
      alliedFuel: obl.alliedFuel,
      enemyFuel: obl.enemyFuel,
      obligationNet: obl.netBalance,
      prosecutorScore: Number(prosecutorScore.toFixed(1)),
      defenderScore: Number(defenderScore.toFixed(1)),
      contradictionMargin: Number(margin.toFixed(1)),
      scarSimilarity: Number((scarSim * 100).toFixed(0)),
      victorySimilarity: Number((victorySim * 100).toFixed(0)),
      verdict,
      sizeMultiplier: Number(sizeMultiplier.toFixed(2)),
      stageEpoch,
      demolishedAfter: false,
      actualNetR: Number(tr.netR.toFixed(2)),
      weightedNetR: Number(weightedNetR.toFixed(2)),
      briefAr,
      briefEn,
      leadingProofAr: proofItems[0].ar,
      leadingProofEn: proofItems[0].en,
      leadingDefenseAr: defenseItems[0].score > 0 ? defenseItems[0].ar : 'لا يوجد مخرج بنيوي',
      leadingDefenseEn: defenseItems[0].score > 0 ? defenseItems[0].en : 'No structural escape',
    };

    marginSum += margin;
    obligationSum += obl.netBalance;

    baselineEval.push({ weightedR: tr.netR, segment: tr.sampleSegment });
    ifcaEval.push({ weightedR: weightedNetR, segment: tr.sampleSegment });
    trials.push(row);

    pending.push({
      exitTime: tr.exitTime,
      netR: tr.netR,
      outcome: tr.netR > 0 ? 1 : 0,
      verdict,
      executed,
      prosecutorScore,
      laws,
      fingerprint,
      tensionUnit: tb.tensionUnit,
      trialRowRef: row,
    });
  }

  for (const done of pending) resolvePending(done);

  const startBal = backtest.settings.accountBalance;
  const riskPct = backtest.settings.riskPerTradePct;
  const baseRes = computeSideMetrics(baselineEval, startBal, riskPct);
  const ifcaRes = computeSideMetrics(ifcaEval, startBal, riskPct);

  const returnDeltaPct = Number((ifcaRes.metrics.totalReturnPct - baseRes.metrics.totalReturnPct).toFixed(2));
  const drawdownDeltaPct = Number((ifcaRes.metrics.maxDrawdownPct - baseRes.metrics.maxDrawdownPct).toFixed(2));
  const expectancyDeltaR = Number((ifcaRes.metrics.expectancyR - baseRes.metrics.expectancyR).toFixed(2));

  let score = 0;
  if (returnDeltaPct > 0.25) score += 1;
  else if (returnDeltaPct < -0.25) score -= 1;
  if (drawdownDeltaPct < -0.25) score += 1;
  else if (drawdownDeltaPct > 0.25) score -= 1;
  if (expectancyDeltaR > 0.04) score += 1;
  else if (expectancyDeltaR < -0.04) score -= 1;
  if (ifcaRes.metrics.profitFactor > baseRes.metrics.profitFactor + 0.08) score += 1;
  else if (ifcaRes.metrics.profitFactor < baseRes.metrics.profitFactor - 0.08) score -= 1;

  const overallVerdict: IfcaComparisonResult['overallVerdict'] =
    score >= 1 ? 'IFCA_BETTER' : score <= -1 ? 'BASELINE_BETTER' : 'NEUTRAL';

  return {
    symbol: snapshot.symbol,
    interval: snapshot.interval,
    totalCandidates: chronTrades.length,
    executedCount: convictionCount + conditionalCount,
    convictionCount,
    conditionalCount,
    abstainedCount,
    scarVetoCount,
    avgMargin: chronTrades.length > 0 ? Number((marginSum / chronTrades.length).toFixed(1)) : 0,
    avgObligationNet: chronTrades.length > 0 ? Number((obligationSum / chronTrades.length).toFixed(2)) : 0,
    returnDeltaPct,
    drawdownDeltaPct,
    expectancyDeltaR,
    overallVerdict,
    baseline: baseRes.metrics,
    ifca: ifcaRes.metrics,
    baselineCurve: baseRes.curve,
    ifcaCurve: ifcaRes.curve,
    clock: {
      totalTensionUnits: latestBar.tensionUnit,
      latestTensionDensity: Number(latestBar.tension.toFixed(2)),
      latestCompression: Number(latestBar.compression.toFixed(2)),
      latestEfficiency: Number(latestBar.efficiency.toFixed(2)),
      phaseLabel,
    },
    latestObligation,
    vaults: {
      mechanicsStrength: {
        sweepRupture: Number(mechanics.sweepRupture.toFixed(2)),
        obligationEdge: Number(mechanics.obligationEdge.toFixed(2)),
        absorption: Number(mechanics.absorption.toFixed(2)),
        exhaustion: Number(mechanics.exhaustion.toFixed(2)),
      },
      stageEpoch,
      stageDemolitions,
      stageTrades,
      stageNetR: Number(stageNetR.toFixed(2)),
      stageRuptureEnergy: Number(stageRuptureEnergy.toFixed(2)),
      scarCount: scarVault.length,
      victoryArchetypeCount: victoryVault.length,
      scarVetoesCount: scarVetoCount,
    },
    demolitionTimes,
    recentTrials: [...trials].reverse().slice(0, 14),
  };
}

/**
 * Strictly causally evaluates EVERY QuantSignal in `snapshot.signals` (including live/recent
 * signals that may not have resolved in `backtest.trades` yet) and attaches `sig.ifca`.
 */
export function annotateSnapshotWithIfca(
  snapshot: AnalysisSnapshot,
  backtest: BacktestResult | null,
): {
  snapshot: AnalysisSnapshot;
  approvedCount: number;
  convictionCount: number;
  vetoedCount: number;
  totalCount: number;
} {
  if (snapshot.signals.length === 0) {
    return { snapshot, approvedCount: 0, convictionCount: 0, vetoedCount: 0, totalCount: 0 };
  }

  const clock = buildEventTensionClock(snapshot);
  const lastIdx = Math.max(0, clock.length - 1);
  const fallbackBar = clock[lastIdx] ?? {
    tension: 0,
    cumTension: 0,
    tensionUnit: 0,
    compression: 1,
    efficiency: 0.5,
  };

  const tradeBySignalId = new Map<string, BacktestTrade>();
  if (backtest) {
    for (const tr of backtest.trades) tradeBySignalId.set(tr.signalId, tr);
  }

  const chronSignals = [...snapshot.signals].sort((a, b) => a.time - b.time);

  const mechanics = {
    sweepRupture: 1.0,
    obligationEdge: 1.0,
    absorption: 1.0,
    exhaustion: 1.0,
  };
  let stageEpoch = 1;
  let stageTrades = 0;
  let stageNetR = 0;
  let stageRuptureEnergy = 0;
  let stageConsecLoss = 0;
  let postDemolitionCaution = 0;
  const scarVault: FingerprintRecord[] = [];
  const victoryVault: FingerprintRecord[] = [];

  interface PendingSigEval {
    exitTime: number;
    netR: number;
    outcome: 0 | 1;
    executed: boolean;
    prosecutorScore: number;
    laws: { sweepRupture: number; obligationEdge: number; absorption: number; exhaustion: number };
    fingerprint: [number, number, number, number, number, number];
    tensionUnit: number;
  }
  const pending: PendingSigEval[] = [];

  const resolvePending = (entry: PendingSigEval) => {
    const { netR, outcome, laws, fingerprint, tensionUnit } = entry;
    const reward = clamp(netR, -1.5, 2.5);
    const updateLaw = (cur: number, activeStrength: number) => {
      if (activeStrength <= 0.2) return cur;
      const nudged = cur * 0.992 + (1.0 + 0.14 * reward * activeStrength) * 0.008;
      return clamp(nudged, 0.7, 1.38);
    };
    mechanics.sweepRupture = updateLaw(mechanics.sweepRupture, laws.sweepRupture);
    mechanics.obligationEdge = updateLaw(mechanics.obligationEdge, laws.obligationEdge);
    mechanics.absorption = updateLaw(mechanics.absorption, laws.absorption);
    mechanics.exhaustion = updateLaw(mechanics.exhaustion, laws.exhaustion);

    if (netR <= -0.6) {
      scarVault.push({ vec: fingerprint, netR, tensionUnit });
      if (scarVault.length > 40) scarVault.shift();
    } else if (netR >= 0.75) {
      victoryVault.push({ vec: fingerprint, netR, tensionUnit });
      if (victoryVault.length > 40) victoryVault.shift();
    }

    const countsForStage = entry.executed || entry.prosecutorScore >= 52;
    if (!countsForStage) return;

    stageTrades += 1;
    stageNetR += netR;
    if (outcome === 0) {
      stageConsecLoss += 1;
      const surprisePenalty = entry.prosecutorScore >= 56 ? 1.15 : 0.72;
      stageRuptureEnergy = stageRuptureEnergy * 0.88 + surprisePenalty * Math.min(1.3, Math.abs(netR));
    } else {
      stageConsecLoss = 0;
      stageRuptureEnergy = Math.max(0, stageRuptureEnergy * 0.65 - 0.35);
    }

    const identityCollapsed =
      (stageTrades >= 2 && stageRuptureEnergy >= 2.05) ||
      (stageConsecLoss >= 3 && stageNetR <= -2.1);

    if (identityCollapsed) {
      stageEpoch += 1;
      stageTrades = 0;
      stageNetR = 0;
      stageRuptureEnergy = 0;
      stageConsecLoss = 0;
      postDemolitionCaution = 2;
    }
  };

  const assessments = new Map<string, SignalIfcaAssessment>();
  let approvedCount = 0;
  let convictionCount = 0;
  let vetoedCount = 0;

  for (const sig of chronSignals) {
    // Strictly causal resolution of completed backtest outcomes before evaluating `sig.time`
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i].exitTime <= sig.time) {
        const done = pending.splice(i, 1)[0];
        resolvePending(done);
      }
    }

    const barIdx = sig.barIndex;
    const tb = clock[barIdx] ?? fallbackBar;
    const { snapshot: obl, sweepRupture } = evaluateObligationField(
      snapshot,
      clock,
      barIdx,
      sig.direction,
      sig.entry,
    );

    const rangePos = sig.rangePositionPct;
    const closeStrength = sig.closeStrength;
    const adx = sig.adxAtSignal;
    const adxRollingOver = sig.adxRollingOver;
    const mtfScore = sig.mtfScore;
    const zScore = sig.zScore;
    const hasLiquidityTrapFactor = sig.factors.some((f) => f.key === 'liquidityTrap' && f.active);
    const hasDivergenceFactor = sig.factors.some(
      (f) => (f.key === 'rsiDivergence' || f.key === 'cvdDivergence') && f.active,
    );
    const hasZoneFactor = sig.factors.some(
      (f) => (f.key === 'zoneAlignment' || f.key === 'fvgObConfluence') && f.active,
    );

    const dirSign = sig.direction === 'TOP_SHORT' ? -1 : 1;
    const rangeAlignment =
      sig.direction === 'TOP_SHORT'
        ? clamp((rangePos - 40) / 55, 0, 1)
        : clamp((60 - rangePos) / 55, 0, 1);

    const fingerprint: [number, number, number, number, number, number] = [
      dirSign,
      (rangePos - 50) / 50,
      clamp((tb.compression - 1.0) / 1.0, -1.2, 1.5),
      clamp((tb.efficiency - 0.5) / 0.5, -1.2, 1.5),
      obl.netBalance,
      clamp((closeStrength - 0.5) * 2, -1, 1),
    ];

    const scarSim = queryVaultSimilarity(scarVault, fingerprint);
    const victorySim = queryVaultSimilarity(victoryVault, fingerprint);
    const scarBlocked =
      scarVault.length >= 3 &&
      scarSim >= 0.82 &&
      scarSim - victorySim >= 0.22;

    const laws = {
      sweepRupture: Math.max(sweepRupture, hasLiquidityTrapFactor ? 0.72 : 0),
      obligationEdge: clamp((obl.netBalance + 0.15) / 0.95, 0, 1),
      absorption: clamp(
        (tb.efficiency < 0.48 ? 0.62 : 0.2) * (tb.compression >= 0.9 ? 1.0 : 0.65) +
          (closeStrength >= 0.58 ? 0.35 : 0) +
          (hasDivergenceFactor ? 0.25 : 0),
        0,
        1,
      ),
      exhaustion: clamp(
        0.55 * rangeAlignment +
          (Math.abs(zScore) >= 1.3 ? 0.25 : 0) +
          (hasZoneFactor ? 0.25 : 0) +
          (mtfScore > 15 ? 0.2 : 0),
        0,
        1,
      ),
    };

    const pSweep = 22 * laws.sweepRupture * mechanics.sweepRupture;
    const pObligation = 32 * laws.obligationEdge * mechanics.obligationEdge;
    const pAbsorption = 18 * laws.absorption * mechanics.absorption;
    const pExhaustion = 16 * laws.exhaustion * mechanics.exhaustion;
    const pVictoryEcho = victoryVault.length >= 2 && victorySim >= 0.68 ? 12 * victorySim : 0;
    const prosecutorScore = clamp(pSweep + pObligation + pAbsorption + pExhaustion + pVictoryEcho, 0, 100);

    const proofItems = [
      { score: pObligation, ar: 'انحياز إلزام المتداولين المحاصرين', en: 'Trapped-mind obligation edge' },
      { score: pSweep, ar: 'كسر وإغلاق بعد سحب سيولة', en: 'Sweep rupture & reclaim' },
      { score: pAbsorption, ar: 'امتصاص عالٍ مع ضعف كفاءة الإزاحة', en: 'High-tension absorption' },
      { score: pExhaustion, ar: 'تشبع النطاق وتوافق الهيكل', en: 'Structural exhaustion & zone' },
    ].sort((a, b) => b.score - a.score);

    const dInertia = 20;
    const dMomentum =
      adx >= 24 && !adxRollingOver && closeStrength < 0.56
        ? 18 + clamp((adx - 24) * 0.7, 0, 14)
        : closeStrength < 0.42
          ? 12
          : 0;
    const dCounterObl = obl.netBalance < 0.28 ? clamp((0.28 - obl.netBalance) * 34, 4, 34) : 0;
    const dMidNoMansLand = rangePos > 34 && rangePos < 66 ? 16 : 0;
    const dDeadAir = tb.compression < 0.8 ? clamp((0.85 - tb.compression) * 36, 5, 20) : 0;
    const dScarAmmo = scarVault.length >= 2 ? Math.max(0, scarSim - victorySim * 0.45) * 26 : 0;
    const dStageCaution = postDemolitionCaution > 0 ? 12 : 0;
    const dMtfFight = mtfScore < -15 ? 12 : 0;
    const defenderScore = clamp(
      dInertia + dMomentum + dCounterObl + dMidNoMansLand + dDeadAir + dScarAmmo + dStageCaution + dMtfFight,
      0,
      100,
    );

    const defenseItems = [
      { score: dCounterObl, ar: 'غياب أو انعكاس ضغط المحاصرين', en: 'Weak/counter trapped obligation' },
      { score: dScarAmmo, ar: 'تشابه مع ندبة فخ سابقة', en: 'Matches prior trap scar' },
      { score: dMomentum, ar: 'زخم الاستمرار لم ينكسر', en: 'Continuation momentum intact' },
      { score: dMidNoMansLand, ar: 'السعر وسط النطاق بلا حافة', en: 'Mid-range ambiguity' },
      { score: dDeadAir, ar: 'توتّر ضعيف وضجيج ركود', en: 'Low-tension chop noise' },
      { score: dStageCaution, ar: 'حذر ما بعد هدم فرضية المرحلة', en: 'Post-collapse stage rigor' },
      { score: dMtfFight, ar: 'مقاومة من الإطار الأعلى', en: 'Higher-timeframe conflict' },
    ].sort((a, b) => b.score - a.score);

    const margin = prosecutorScore - defenderScore;
    let verdict: IfcaVerdict;
    let sizeMultiplier = 0;

    if (scarBlocked) {
      verdict = 'SCAR_VETO';
      sizeMultiplier = 0;
      vetoedCount += 1;
    } else if (margin >= 24 && prosecutorScore >= 60 && obl.netBalance >= 0.22) {
      verdict = 'COLLAPSE_CONVICTION';
      sizeMultiplier = stageTrades >= 2 && stageNetR > 0.6 ? 1.18 : 1.05;
      approvedCount += 1;
      convictionCount += 1;
    } else if (margin >= 6 && prosecutorScore >= 48) {
      verdict = 'CONDITIONAL_STRIKE';
      sizeMultiplier = postDemolitionCaution > 0 ? 0.55 : 0.78;
      approvedCount += 1;
    } else {
      verdict = 'DEFENDER_SURVIVES';
      sizeMultiplier = 0;
    }

    if (postDemolitionCaution > 0) postDemolitionCaution -= 1;

    const briefAr =
      verdict === 'SCAR_VETO'
        ? `تم الإسقاط فوراً: البصمة تشبه ندبة فخ سابقة (${(scarSim * 100).toFixed(0)}%)`
        : verdict === 'COLLAPSE_CONVICTION'
          ? `انهارت حجة المدافع (+${margin.toFixed(0)}): ${proofItems[0].ar}`
          : verdict === 'CONDITIONAL_STRIKE'
            ? `رجحان مشروط (+${margin.toFixed(0)}): تنفيذ مخفّف مقابل ${defenseItems[0].ar}`
            : `صمد المدافع (${margin.toFixed(0)}): صمت أمام ${defenseItems[0].ar}`;

    const briefEn =
      verdict === 'SCAR_VETO'
        ? `Vetoed instantly: matches documented trap scar (${(scarSim * 100).toFixed(0)}%)`
        : verdict === 'COLLAPSE_CONVICTION'
          ? `Defense collapsed (+${margin.toFixed(0)}): ${proofItems[0].en}`
          : verdict === 'CONDITIONAL_STRIKE'
            ? `Conditional edge (+${margin.toFixed(0)}): scaled vs ${defenseItems[0].en}`
            : `Defender held (${margin.toFixed(0)}): silent against ${defenseItems[0].en}`;

    assessments.set(sig.id, {
      verdict,
      prosecutorScore: Number(prosecutorScore.toFixed(1)),
      defenderScore: Number(defenderScore.toFixed(1)),
      margin: Number(margin.toFixed(1)),
      obligationNet: obl.netBalance,
      tensionUnit: tb.tensionUnit,
      tensionCompression: Number(tb.compression.toFixed(2)),
      effortEfficiency: Number(tb.efficiency.toFixed(2)),
      stageEpoch,
      scarSimilarity: Number((scarSim * 100).toFixed(0)),
      victorySimilarity: Number((victorySim * 100).toFixed(0)),
      sizeMultiplier: Number(sizeMultiplier.toFixed(2)),
      briefAr,
      briefEn,
      leadingProofAr: proofItems[0].ar,
      leadingProofEn: proofItems[0].en,
      leadingDefenseAr: defenseItems[0].score > 0 ? defenseItems[0].ar : 'لا يوجد مخرج بنيوي',
      leadingDefenseEn: defenseItems[0].score > 0 ? defenseItems[0].en : 'No structural escape',
    });

    const resolvedTrade = tradeBySignalId.get(sig.id);
    if (resolvedTrade) {
      pending.push({
        exitTime: resolvedTrade.exitTime,
        netR: resolvedTrade.netR,
        outcome: resolvedTrade.netR > 0 ? 1 : 0,
        executed: sizeMultiplier > 0,
        prosecutorScore,
        laws,
        fingerprint,
        tensionUnit: tb.tensionUnit,
      });
    }
  }

  return {
    snapshot: {
      ...snapshot,
      signals: snapshot.signals.map((sig) => ({
        ...sig,
        ifca: assessments.get(sig.id),
      })),
    },
    approvedCount,
    convictionCount,
    vetoedCount,
    totalCount: snapshot.signals.length,
  };
}
