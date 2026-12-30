import { computeKeyLevels } from './indicators';
import type {
  AnalysisSnapshot,
  AnalogSummary,
  BacktestResult,
  BacktestTrade,
  CrossScaleTelemetry,
  IfcaVerdict,
  JournalEntry,
  QuantSignal,
  SessionEdgeRow,
  SignalDirection,
  SignalIfcaAssessment,
  TradingSessionKey,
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
  personalScarsUsed: number;
  personalVictoriesUsed: number;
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
  sessionBreakdown: SessionEdgeRow[];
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
  session: TradingSessionKey;
  trialRowRef?: IfcaTrialRow;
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
type ObligationResult = { snapshot: IfcaObligationSnapshot; sweepRupture: number };

interface IfcaEvalCaches {
  obligation: Map<string, ObligationResult>;
  keyLevels: Map<number, ReturnType<typeof computeKeyLevels>>;
}

function evaluateObligationField(
  snapshot: AnalysisSnapshot,
  clock: TensionBar[],
  barIndex: number,
  direction: SignalDirection,
  refPrice: number,
  caches?: IfcaEvalCaches,
): ObligationResult {
  const oblKey = caches ? `${barIndex}:${direction}:${refPrice}` : '';
  if (caches) {
    const hit = caches.obligation.get(oblKey);
    if (hit) return hit;
  }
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

  // Precompute suffix min-low / max-high in O(N) so each cohort liquidation check is O(1)
  const windowLen = Math.max(0, safeIdx - lookStart);
  const suffixMinLow = new Float64Array(windowLen + 1);
  const suffixMaxHigh = new Float64Array(windowLen + 1);
  suffixMinLow[windowLen] = Infinity;
  suffixMaxHigh[windowLen] = -Infinity;
  for (let idx = safeIdx - 1; idx >= lookStart; idx--) {
    const pos = idx - lookStart;
    const cj = candles[idx];
    suffixMinLow[pos] = cj.low < suffixMinLow[pos + 1] ? cj.low : suffixMinLow[pos + 1];
    suffixMaxHigh[pos] = cj.high > suffixMaxHigh[pos + 1] ? cj.high : suffixMaxHigh[pos + 1];
  }

  // Check causal liquidation/relief up to `safeIdx - 1`
  const active: TrappedCohort[] = [];
  for (const coh of cohorts) {
    const checkPos = coh.bornBar + 1 - lookStart;
    const blownOut =
      coh.side === 'LONG'
        ? suffixMinLow[checkPos] <= coh.painPrice
        : suffixMaxHigh[checkPos] >= coh.painPrice;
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

  // Active Sweep Rupture check against strictly causally confirmed swings (up to 4-bar reclaim window)
  const curBar = candles[safeIdx];
  let sweepRupture = 0;
  if (curBar) {
    const prevBar = safeIdx > 0 ? candles[safeIdx - 1] : curBar;
    let winHigh4 = curBar.high;
    let winLow4 = curBar.low;
    for (let k = Math.max(0, safeIdx - 4); k <= safeIdx; k++) {
      if (candles[k].high > winHigh4) winHigh4 = candles[k].high;
      if (candles[k].low < winLow4) winLow4 = candles[k].low;
    }

    for (let s = swings.length - 1; s >= 0; s--) {
      const sw = swings[s];
      if (sw.confirmIndex > safeIdx || sw.index >= safeIdx) continue;
      if (safeIdx - sw.index > 90) break;
      if (direction === 'TOP_SHORT' && sw.type === 'HIGH') {
        const pierced = winHigh4 > sw.price;
        const reclaimed = curBar.close < sw.price;
        if (pierced && reclaimed) {
          sweepRupture = curBar.high > sw.price || prevBar.high > sw.price ? 1.0 : 0.88;
          break;
        }
        if (Math.abs(curBar.high - sw.price) <= 0.35 * localAtr && curBar.close < sw.price) {
          sweepRupture = Math.max(sweepRupture, 0.58);
        }
      }
      if (direction === 'BOTTOM_LONG' && sw.type === 'LOW') {
        const pierced = winLow4 < sw.price;
        const reclaimed = curBar.close > sw.price;
        if (pierced && reclaimed) {
          sweepRupture = curBar.low < sw.price || prevBar.low < sw.price ? 1.0 : 0.88;
          break;
        }
        if (Math.abs(curBar.low - sw.price) <= 0.35 * localAtr && curBar.close > sw.price) {
          sweepRupture = Math.max(sweepRupture, 0.58);
        }
      }
    }

    // Causal sweep check against Prior Day / Prior Week institutional liquidity levels (PDH/PDL/PWH/PWL)
    let kl = caches?.keyLevels.get(safeIdx);
    if (!kl) {
      kl = computeKeyLevels(candles, safeIdx);
      caches?.keyLevels.set(safeIdx, kl);
    }
    const keyTargets =
      direction === 'TOP_SHORT' ? [kl.pdh, kl.pwh] : [kl.pdl, kl.pwl];
    for (const lvl of keyTargets) {
      if (lvl === null || !Number.isFinite(lvl)) continue;
      if (direction === 'TOP_SHORT') {
        const pierced = winHigh4 > lvl;
        const reclaimed = curBar.close < lvl;
        if (pierced && reclaimed) {
          sweepRupture = Math.max(sweepRupture, curBar.high > lvl || prevBar.high > lvl ? 1.0 : 0.9);
          break;
        }
        if (Math.abs(curBar.high - lvl) <= 0.35 * localAtr && reclaimed) {
          sweepRupture = Math.max(sweepRupture, 0.72);
        }
      } else {
        const pierced = winLow4 < lvl;
        const reclaimed = curBar.close > lvl;
        if (pierced && reclaimed) {
          sweepRupture = Math.max(sweepRupture, curBar.low < lvl || prevBar.low < lvl ? 1.0 : 0.9);
          break;
        }
        if (Math.abs(curBar.low - lvl) <= 0.35 * localAtr && reclaimed) {
          sweepRupture = Math.max(sweepRupture, 0.72);
        }
      }
    }
  }

  const res: ObligationResult = {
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
  if (caches) caches.obligation.set(oblKey, res);
  return res;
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

interface IfcaVaultContext {
  mechanics: {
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
  stageConsecLoss: number;
  postDemolitionCaution: number;
  surpriseBrake: number; // Continuous 0..1 causal hostility brake (heals only on real wins)
  scarVault: FingerprintRecord[];
  victoryVault: FingerprintRecord[];
  demolitionTimes: number[];
  sessionPerf: Record<TradingSessionKey, { n: number; wins: number; sumR: number }>;
}

interface CourtInput {
  barIdx: number;
  signalTime: number;
  direction: SignalDirection;
  refPrice: number;
  rangePos: number;
  closeStrength: number;
  adx: number;
  adxRollingOver: boolean;
  mtfScore: number;
  zScore: number;
  hasLiquidityTrapFactor: boolean;
  hasDivergenceFactor: boolean;
  hasZoneFactor: boolean;
  analog: AnalogSummary | null;
  crossScale?: CrossScaleTelemetry | null;
}

interface CourtEvaluation {
  tb: TensionBar;
  obl: IfcaObligationSnapshot;
  prosecutorScore: number;
  defenderScore: number;
  margin: number;
  scarSim: number;
  victorySim: number;
  verdict: IfcaVerdict;
  sizeMultiplier: number;
  stageEpochUsed: number;
  briefAr: string;
  briefEn: string;
  leadingProofAr: string;
  leadingProofEn: string;
  leadingDefenseAr: string;
  leadingDefenseEn: string;
  laws: {
    sweepRupture: number;
    obligationEdge: number;
    absorption: number;
    exhaustion: number;
  };
  fingerprint: [number, number, number, number, number, number];
}

function createIfcaVaultContext(): IfcaVaultContext {
  return {
    mechanics: {
      sweepRupture: 1.0,
      obligationEdge: 1.0,
      absorption: 1.0,
      exhaustion: 1.0,
    },
    stageEpoch: 1,
    stageDemolitions: 0,
    stageTrades: 0,
    stageNetR: 0,
    stageRuptureEnergy: 0,
    stageConsecLoss: 0,
    postDemolitionCaution: 0,
    surpriseBrake: 0,
    scarVault: [],
    victoryVault: [],
    demolitionTimes: [],
    sessionPerf: {
      ASIA: { n: 0, wins: 0, sumR: 0 },
      LONDON: { n: 0, wins: 0, sumR: 0 },
      NEW_YORK: { n: 0, wins: 0, sumR: 0 },
      OFF_HOURS: { n: 0, wins: 0, sumR: 0 },
    },
  };
}

interface PersonalMemorySeed {
  ts: number;
  kind: 'SCAR' | 'VICTORY';
  record: FingerprintRecord;
}

function buildPersonalMemorySeeds(
  journalEntries: JournalEntry[] | undefined,
  symbol: AnalysisSnapshot['symbol'],
): PersonalMemorySeed[] {
  if (!journalEntries || journalEntries.length === 0) return [];
  const seeds: PersonalMemorySeed[] = [];

  for (const j of journalEntries) {
    if (j.symbol !== symbol) continue;
    const isLoss = j.status === 'LOSS' || (typeof j.realizedR === 'number' && Number.isFinite(j.realizedR) && j.realizedR <= -0.45);
    const isWin = j.status === 'WIN' || (typeof j.realizedR === 'number' && Number.isFinite(j.realizedR) && j.realizedR >= 0.75);
    if (!isLoss && !isWin) continue;

    const ms = Date.parse(j.createdAt);
    if (!Number.isFinite(ms)) continue;
    const ts = Math.floor(ms / 1000);

    const netR =
      typeof j.realizedR === 'number' && Number.isFinite(j.realizedR)
        ? clamp(j.realizedR, -3, 6)
        : isWin
          ? 1.5
          : -1.0;

    const dirSign = j.direction === 'TOP_SHORT' ? -1 : 1;
    const hasVec =
      Array.isArray(j.ifcaFingerprint) &&
      j.ifcaFingerprint.length === 6 &&
      j.ifcaFingerprint.every((v) => typeof v === 'number' && Number.isFinite(v));

    const vec: [number, number, number, number, number, number] = hasVec
      ? ([...(j.ifcaFingerprint as [number, number, number, number, number, number])] as [
          number,
          number,
          number,
          number,
          number,
          number,
        ])
      : [dirSign, dirSign * -0.4, 0.1, 0, dirSign * 0.18, 0.25];

    seeds.push({
      ts,
      kind: isLoss ? 'SCAR' : 'VICTORY',
      record: { vec, netR, tensionUnit: 0 },
    });
  }

  return seeds.sort((a, b) => a.ts - b.ts);
}

function injectCausalPersonalSeeds(
  ctx: IfcaVaultContext,
  seeds: PersonalMemorySeed[],
  seedCursor: number,
  upToTime: number,
): { nextCursor: number; scarsAdded: number; victoriesAdded: number } {
  let cursor = seedCursor;
  let scarsAdded = 0;
  let victoriesAdded = 0;

  while (cursor < seeds.length && seeds[cursor].ts <= upToTime) {
    const s = seeds[cursor];
    if (s.kind === 'SCAR') {
      ctx.scarVault.push(s.record);
      if (ctx.scarVault.length > 40) ctx.scarVault.shift();
      scarsAdded += 1;
    } else {
      ctx.victoryVault.push(s.record);
      if (ctx.victoryVault.length > 40) ctx.victoryVault.shift();
      victoriesAdded += 1;
    }
    cursor += 1;
  }

  return { nextCursor: cursor, scarsAdded, victoriesAdded };
}

function classifyTradingSession(unixSeconds: number): TradingSessionKey {
  const d = new Date(unixSeconds * 1000);
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (mins >= 0 && mins < 7 * 60) return 'ASIA';
  if (mins >= 7 * 60 && mins < 12 * 60 + 30) return 'LONDON';
  if (mins >= 12 * 60 + 30 && mins < 20 * 60) return 'NEW_YORK';
  return 'OFF_HOURS';
}

function buildSessionBreakdown(
  rows: Array<{ time: number; baselineR: number; ifcaExecuted: boolean; ifcaWeightedR: number }>,
): SessionEdgeRow[] {
  const meta: Array<{ session: TradingSessionKey; labelAr: string; labelEn: string }> = [
    { session: 'ASIA', labelAr: 'آسيا (00:00-07:00 UTC)', labelEn: 'Asia (00:00-07:00)' },
    { session: 'LONDON', labelAr: 'لندن (07:00-12:30 UTC)', labelEn: 'London (07:00-12:30)' },
    { session: 'NEW_YORK', labelAr: 'نيويورك (12:30-20:00 UTC)', labelEn: 'New York (12:30-20:00)' },
    { session: 'OFF_HOURS', labelAr: 'خارج الذروة (20:00-24:00 UTC)', labelEn: 'Off-Hours (20:00-24:00)' },
  ];

  const accum = new Map<
    TradingSessionKey,
    { bN: number; bW: number; bSum: number; iN: number; iW: number; iSum: number }
  >();
  for (const m of meta) {
    accum.set(m.session, { bN: 0, bW: 0, bSum: 0, iN: 0, iW: 0, iSum: 0 });
  }

  for (const r of rows) {
    const bucket = accum.get(classifyTradingSession(r.time));
    if (!bucket) continue;
    bucket.bN += 1;
    if (r.baselineR > 0) bucket.bW += 1;
    bucket.bSum += r.baselineR;

    if (r.ifcaExecuted) {
      bucket.iN += 1;
      if (r.ifcaWeightedR > 0) bucket.iW += 1;
      bucket.iSum += r.ifcaWeightedR;
    }
  }

  return meta.map((m) => {
    const b = accum.get(m.session)!;
    return {
      session: m.session,
      labelAr: m.labelAr,
      labelEn: m.labelEn,
      baselineTrades: b.bN,
      baselineWinRatePct: b.bN > 0 ? Number(((b.bW / b.bN) * 100).toFixed(1)) : 0,
      baselineExpectancyR: b.bN > 0 ? Number((b.bSum / b.bN).toFixed(2)) : 0,
      baselineNetR: Number(b.bSum.toFixed(2)),
      ifcaTrades: b.iN,
      ifcaWinRatePct: b.iN > 0 ? Number(((b.iW / b.iN) * 100).toFixed(1)) : 0,
      ifcaExpectancyR: b.iN > 0 ? Number((b.iSum / b.iN).toFixed(2)) : 0,
      ifcaNetR: Number(b.iSum.toFixed(2)),
    };
  });
}

function resolveIfcaOutcome(ctx: IfcaVaultContext, entry: PendingTrial): boolean {
  const { netR, outcome, laws, fingerprint, tensionUnit, session } = entry;

  // 0. Update strictly causal Session Edge tracker
  const sessBucket = ctx.sessionPerf[session];
  if (sessBucket) {
    sessBucket.n += 1;
    if (outcome === 1) sessBucket.wins += 1;
    sessBucket.sumR += netR;
  }

  // 1. Update Vault A (Mechanics) very slowly — timeless structural truth
  const reward = clamp(netR, -1.5, 2.5);
  const updateLaw = (cur: number, activeStrength: number) => {
    if (activeStrength <= 0.2) return cur;
    const nudged = cur * 0.992 + (1.0 + 0.14 * reward * activeStrength) * 0.008;
    return clamp(nudged, 0.7, 1.38);
  };
  ctx.mechanics.sweepRupture = updateLaw(ctx.mechanics.sweepRupture, laws.sweepRupture);
  ctx.mechanics.obligationEdge = updateLaw(ctx.mechanics.obligationEdge, laws.obligationEdge);
  ctx.mechanics.absorption = updateLaw(ctx.mechanics.absorption, laws.absorption);
  ctx.mechanics.exhaustion = updateLaw(ctx.mechanics.exhaustion, laws.exhaustion);

  // 2. Update Vault C (Trap Scars & Victory Archetypes)
  if (netR <= -0.45) {
    ctx.scarVault.push({ vec: fingerprint, netR, tensionUnit });
    if (ctx.scarVault.length > 40) ctx.scarVault.shift();
  } else if (netR >= 0.75) {
    ctx.victoryVault.push({ vec: fingerprint, netR, tensionUnit });
    if (ctx.victoryVault.length > 40) ctx.victoryVault.shift();
  }

  // Update SR-PC Surprise Brake causally for every resolved setup
  if (outcome === 0) {
    const confidenceWeight = clamp(entry.prosecutorScore / 58, 0.7, 1.35);
    const lossScale = clamp(Math.abs(netR), 0.35, 1.3);
    ctx.surpriseBrake = clamp(ctx.surpriseBrake * 0.85 + 0.24 * confidenceWeight * lossScale, 0, 1);
  } else {
    ctx.surpriseBrake = Math.max(0, ctx.surpriseBrake * 0.56 - 0.14);
  }

  // 3. Update Vault B (Disposable Stage Map) & test Identity Collapse
  // Both executed and high-conviction shadow failures reveal structural reality
  const countsForStage = entry.executed || entry.prosecutorScore >= 52;
  if (!countsForStage) return false;

  ctx.stageTrades += 1;
  ctx.stageNetR += netR;
  if (outcome === 0) {
    ctx.stageConsecLoss += 1;
    const surprisePenalty = entry.prosecutorScore >= 56 ? 1.15 : 0.72;
    ctx.stageRuptureEnergy =
      ctx.stageRuptureEnergy * 0.88 + surprisePenalty * Math.min(1.3, Math.abs(netR));
  } else {
    ctx.stageConsecLoss = 0;
    ctx.stageRuptureEnergy = Math.max(0, ctx.stageRuptureEnergy * 0.65 - 0.35);
  }

  const identityCollapsed =
    (ctx.stageTrades >= 2 && ctx.stageRuptureEnergy >= 2.05) ||
    (ctx.stageConsecLoss >= 3 && ctx.stageNetR <= -2.1);

  if (identityCollapsed) {
    ctx.stageEpoch += 1;
    ctx.stageDemolitions += 1;
    ctx.stageTrades = 0;
    ctx.stageNetR = 0;
    ctx.stageRuptureEnergy = 0;
    ctx.stageConsecLoss = 0;
    ctx.postDemolitionCaution = 3; // Defender stays vigilant across next 3 trials
    ctx.surpriseBrake = Math.max(ctx.surpriseBrake, 0.45);
    ctx.demolitionTimes.push(entry.exitTime);
    if (entry.trialRowRef) {
      entry.trialRowRef.demolishedAfter = true;
    }
    return true;
  }

  return false;
}

function evaluateSignalInCourt(
  snapshot: AnalysisSnapshot,
  clock: TensionBar[],
  fallbackBar: TensionBar,
  ctx: IfcaVaultContext,
  input: CourtInput,
  caches?: IfcaEvalCaches,
): CourtEvaluation {
  const tb = clock[input.barIdx] ?? fallbackBar;
  const { snapshot: obl, sweepRupture } = evaluateObligationField(
    snapshot,
    clock,
    input.barIdx,
    input.direction,
    input.refPrice,
    caches,
  );

  const dirSign = input.direction === 'TOP_SHORT' ? -1 : 1;
  const rangeAlignment =
    input.direction === 'TOP_SHORT'
      ? clamp((input.rangePos - 40) / 55, 0, 1)
      : clamp((60 - input.rangePos) / 55, 0, 1);

  // Compact 6D causal fingerprint for Vault C (Trap Scars vs Victory Archetypes)
  const fingerprint: [number, number, number, number, number, number] = [
    dirSign,
    (input.rangePos - 50) / 50,
    clamp((tb.compression - 1.0) / 1.0, -1.2, 1.5),
    clamp((tb.efficiency - 0.5) / 0.5, -1.2, 1.5),
    obl.netBalance,
    clamp((input.closeStrength - 0.5) * 2, -1, 1),
  ];

  const scarSim = queryVaultSimilarity(ctx.scarVault, fingerprint);
  const victorySim = queryVaultSimilarity(ctx.victoryVault, fingerprint);
  const scarBlocked =
    ctx.scarVault.length >= 4 &&
    scarSim >= 0.92 &&
    scarSim - victorySim >= 0.28 &&
    victorySim < 0.62;

  const laws = {
    sweepRupture: Math.max(sweepRupture, input.hasLiquidityTrapFactor ? 0.72 : 0),
    obligationEdge: clamp((obl.netBalance + 0.15) / 0.95, 0, 1),
    absorption: clamp(
      (tb.efficiency < 0.48 ? 0.62 : 0.2) * (tb.compression >= 0.9 ? 1.0 : 0.65) +
        (input.closeStrength >= 0.58 ? 0.35 : 0) +
        (input.hasDivergenceFactor ? 0.25 : 0),
      0,
      1,
    ),
    exhaustion: clamp(
      0.55 * rangeAlignment +
        (Math.abs(input.zScore) >= 1.3 ? 0.25 : 0) +
        (input.hasZoneFactor ? 0.25 : 0) +
        (input.mtfScore > 15 ? 0.2 : 0),
      0,
      1,
    ),
  };

  // --- Pillar 3: Adversarial Proof Court (Unified: Laws + Analogs + Session Edge) ---
  const pSweep = 22 * laws.sweepRupture * ctx.mechanics.sweepRupture;
  const pObligation = 32 * laws.obligationEdge * ctx.mechanics.obligationEdge;
  const pAbsorption = 18 * laws.absorption * ctx.mechanics.absorption;
  const pExhaustion = 16 * laws.exhaustion * ctx.mechanics.exhaustion;
  const pVictoryEcho = ctx.victoryVault.length >= 2 && victorySim >= 0.68 ? 12 * victorySim : 0;

  const sigSession = classifyTradingSession(input.signalTime);
  const sessStats = ctx.sessionPerf[sigSession];
  let pSessionEdge = 0;
  let dSessionDanger = 0;
  if (sessStats && sessStats.n >= 4) {
    const sessWr = sessStats.wins / sessStats.n;
    const sessAvgR = sessStats.sumR / sessStats.n;
    if (sessAvgR >= 0.25 && sessWr >= 0.55) {
      pSessionEdge = clamp(4 + sessAvgR * 4, 4, 7);
    } else if (sessAvgR <= -0.25 && sessWr < 0.35) {
      dSessionDanger = clamp(5 + Math.abs(sessAvgR) * 5, 5, 10);
    }
  }

  let pAnalogEdge = 0;
  let dAnalogDanger = 0;
  if (input.analog && input.analog.count >= 4) {
    if (input.analog.winRatePct >= 60 && input.analog.avgR >= 0.25) {
      pAnalogEdge = clamp((input.analog.winRatePct - 55) * 0.35, 3, 9);
    } else if (input.analog.winRatePct <= 30 && input.analog.avgR <= -0.25) {
      dAnalogDanger = clamp((35 - input.analog.winRatePct) * 0.4, 4, 11);
    }
  }

  let pCrossScale = 0;
  let dCrossScaleDrift = 0;
  if (input.crossScale) {
    const cs = input.crossScale;
    const alignedOu = input.direction === 'TOP_SHORT' ? cs.ouZScore : -cs.ouZScore;
    if (cs.macroExtremeMatch) pCrossScale += 5.5;
    if (cs.ltfMicroConfirm) pCrossScale += 5.5;
    if (cs.hurst < 0.48 && alignedOu >= 1.0) pCrossScale += 3.5;
    if (cs.hawkesExhaustion >= 0.45) pCrossScale += 3.0;
    if (cs.crossScaleScore >= 25) pCrossScale += 2.5;
    pCrossScale = clamp(pCrossScale, 0, 14);

    if (cs.hurst > 0.58 && input.mtfScore < 10 && !cs.ltfMicroConfirm && !cs.macroExtremeMatch) {
      dCrossScaleDrift += clamp((cs.hurst - 0.56) * 55, 4, 11);
    }
    if (cs.crossScaleScore <= -18) {
      dCrossScaleDrift += clamp(Math.abs(cs.crossScaleScore) * 0.2, 3, 8);
    }
    dCrossScaleDrift = clamp(dCrossScaleDrift, 0, 14);
  }

  const pTrendResonance =
    input.mtfScore >= 16
      ? clamp(4 + (input.mtfScore - 16) * 0.18, 4, 9)
      : input.mtfScore >= 4 && input.hasZoneFactor
        ? 3.5
        : 0;

  const prosecutorScore = clamp(
    pSweep + pObligation + pAbsorption + pExhaustion + pVictoryEcho + pSessionEdge + pAnalogEdge + pCrossScale + pTrendResonance,
    0,
    100,
  );

  const proofItems = [
    { score: pObligation, ar: 'انحياز إلزام المتداولين المحاصرين', en: 'Trapped-mind obligation edge' },
    { score: pSweep, ar: 'كسر وإغلاق بعد سحب سيولة', en: 'Sweep rupture & reclaim' },
    { score: pAbsorption, ar: 'امتصاص عالٍ مع ضعف كفاءة الإزاحة', en: 'High-tension absorption' },
    { score: pExhaustion, ar: 'تشبع النطاق وتوافق الهيكل', en: 'Structural exhaustion & zone' },
    {
      score: pCrossScale,
      ar: input.crossScale?.macroExtremeMatch
        ? 'رنين قمة/قاع كبرى مع فريم التنفيذ (Hurst/OU)'
        : input.crossScale?.ltfMicroConfirm
          ? 'تأكيد مايكرو LTF Sweep/CHoCH للانعكاس الكلي'
          : 'رنين فيزيائي ارتدادي (Hurst/Hawkes/OU)',
      en: input.crossScale?.macroExtremeMatch
        ? 'Macro peak/trough resonance (Hurst/OU)'
        : input.crossScale?.ltfMicroConfirm
          ? 'LTF Sweep/CHoCH macro turn confirmation'
          : 'Cross-scale mean-reversion physics (Hurst/Hawkes)',
    },
    { score: pTrendResonance, ar: 'رنين ارتداد مع اتجاه الفريمات الأعلى', en: 'HTF trend-aligned pullback resonance' },
    { score: pAnalogEdge, ar: 'تطابق أشباه تاريخية رابحة (k-NN)', en: 'Favorable historical k-NN analogs' },
    { score: pSessionEdge, ar: 'أفضلية الجلسة الموثقة سببياً', en: 'Positive causal session edge' },
  ].sort((a, b) => b.score - a.score);

  const isFastTf =
    snapshot.interval === '1m' || snapshot.interval === '5m' || snapshot.interval === '15m';

  const dInertia = 10;
  const dMomentum =
    input.adx >= 26 && !input.adxRollingOver && input.closeStrength < 0.54 && input.mtfScore < 8
      ? 16 + clamp((input.adx - 26) * 0.6, 0, 12)
      : input.closeStrength < 0.42
        ? 12
        : 0;
  const dCounterObl = obl.netBalance < 0.24 ? clamp((0.24 - obl.netBalance) * 28, 3, 24) : 0;
  const isMidRange = input.rangePos > 34 && input.rangePos < 66;
  const midSupport = input.mtfScore >= 6 || obl.netBalance >= 0.3;
  const dMidNoMansLand = isMidRange ? (midSupport ? 4 : 11) : 0;
  const dWeakZone =
    (input.direction === 'TOP_SHORT' && input.rangePos < 52) ||
    (input.direction === 'BOTTOM_LONG' && input.rangePos > 48)
      ? (midSupport ? 5 : 13)
      : 0;
  const dDeadAir = tb.compression < 0.78 ? clamp((0.82 - tb.compression) * 32, 4, 16) : 0;
  const dScarAmmo = ctx.scarVault.length >= 2 ? Math.max(0, scarSim - victorySim * 0.45) * 24 : 0;
  const dStageCaution = ctx.postDemolitionCaution > 0 ? 10 : 0;
  const dSurpriseBrake = ctx.surpriseBrake >= 0.24 ? ctx.surpriseBrake * 18 : 0;
  const dFastChopPenalty =
    isFastTf && ctx.surpriseBrake >= 0.3 && (tb.compression < 1.0 || (input.adx >= 28 && !input.adxRollingOver))
      ? 7
      : 0;
  const dMtfFight = input.mtfScore < 0 ? clamp(Math.abs(input.mtfScore) * 0.55, 5, 22) : 0;

  const defenderScore = clamp(
    dInertia +
      dMomentum +
      dCounterObl +
      dMidNoMansLand +
      dWeakZone +
      dDeadAir +
      dScarAmmo +
      dStageCaution +
      dSurpriseBrake +
      dFastChopPenalty +
      dMtfFight +
      dSessionDanger +
      dAnalogDanger +
      dCrossScaleDrift,
    0,
    100,
  );

  const defenseItems = [
    { score: dCounterObl, ar: 'غياب أو انعكاس ضغط المحاصرين', en: 'Weak/counter trapped obligation' },
    { score: dWeakZone, ar: 'موقع السعر خارج منطقة الخصم/العلاوة', en: 'Weak Discount/Premium zone alignment' },
    { score: dScarAmmo, ar: 'تشابه مع ندبة فخ سابقة', en: 'Matches prior trap scar' },
    { score: dAnalogDanger, ar: 'تشابه مع أنماط خاسرة تاريخياً (k-NN)', en: 'Adverse historical k-NN analogs' },
    { score: dSessionDanger, ar: 'سجل سلبي في هذه الجلسة', en: 'Adverse causal session edge' },
    { score: dSurpriseBrake, ar: 'تفعيل مكبح المفاجآت بعد خسائر متتالية', en: 'Surprise brake active after misses' },
    { score: dMomentum, ar: 'زخم الاستمرار لم ينكسر', en: 'Continuation momentum intact' },
    { score: dCrossScaleDrift, ar: 'زخم اتجاهي مستمر (Hurst > 0.58) بلا تأكيد عكسي', en: 'Persistent Hurst drift without LTF confirm' },
    { score: dMidNoMansLand, ar: 'السعر وسط النطاق بلا حافة', en: 'Mid-range ambiguity' },
    { score: dDeadAir, ar: 'توتّر ضعيف وضجيج ركود', en: 'Low-tension chop noise' },
    { score: dStageCaution, ar: 'حذر ما بعد هدم فرضية المرحلة', en: 'Post-collapse stage rigor' },
    { score: dMtfFight, ar: 'مقاومة من الإطار الأعلى', en: 'Higher-timeframe conflict' },
  ].sort((a, b) => b.score - a.score);

  const margin = prosecutorScore - defenderScore;
  const hostileGate = ctx.surpriseBrake >= 0.42;
  const conditionalMinMargin = hostileGate ? 7 : 2;
  const conditionalMinObl = hostileGate ? -0.02 : -0.12;
  const rangeEdgeAligned =
    input.direction === 'TOP_SHORT' ? input.rangePos >= 50 : input.rangePos <= 50;
  const hasConcreteInstitutionalTrigger =
    laws.sweepRupture >= 0.5 ||
    input.hasDivergenceFactor ||
    input.mtfScore >= 12 ||
    Boolean(input.crossScale?.ltfMicroConfirm || input.crossScale?.macroExtremeMatch);
  const macroAnchorAllowed = Boolean(input.crossScale?.macroExtremeMatch && laws.sweepRupture >= 0.65);
  let verdict: IfcaVerdict;
  let sizeMultiplier = 0;

  if (scarBlocked) {
    verdict = 'SCAR_VETO';
    sizeMultiplier = 0;
  } else if (margin >= 20 && prosecutorScore >= 54 && obl.netBalance >= 0.16 && rangeEdgeAligned) {
    verdict = 'COLLAPSE_CONVICTION';
    sizeMultiplier =
      ctx.surpriseBrake >= 0.45
        ? 0.85
        : ctx.stageTrades >= 2 && ctx.stageNetR > 0.8
          ? 1.12
          : 1.05;
  } else if (
    margin >= conditionalMinMargin &&
    prosecutorScore >= 46 &&
    obl.netBalance >= conditionalMinObl &&
    (rangeEdgeAligned || macroAnchorAllowed) &&
    hasConcreteInstitutionalTrigger
  ) {
    verdict = 'CONDITIONAL_STRIKE';
    sizeMultiplier =
      ctx.postDemolitionCaution > 0 || ctx.surpriseBrake >= 0.45
        ? 0.72
        : margin >= 28 && obl.netBalance >= 0.22 && !isMidRange
          ? 1.0
          : isMidRange
            ? 0.86
            : 0.94;
  } else {
    verdict = 'DEFENDER_SURVIVES';
    sizeMultiplier = 0;
  }

  const stageEpochUsed = ctx.stageEpoch;
  if (ctx.postDemolitionCaution > 0) ctx.postDemolitionCaution -= 1;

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

  return {
    tb,
    obl,
    prosecutorScore,
    defenderScore,
    margin,
    scarSim,
    victorySim,
    verdict,
    sizeMultiplier,
    stageEpochUsed,
    briefAr,
    briefEn,
    leadingProofAr: proofItems[0].ar,
    leadingProofEn: proofItems[0].en,
    leadingDefenseAr: defenseItems[0].score > 0 ? defenseItems[0].ar : 'لا يوجد مخرج بنيوي',
    leadingDefenseEn: defenseItems[0].score > 0 ? defenseItems[0].en : 'No structural escape',
    laws,
    fingerprint,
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
  journalEntries?: JournalEntry[],
  precomputedClock?: TensionBar[],
  caches?: IfcaEvalCaches,
): IfcaComparisonResult {
  const clock = precomputedClock ?? buildEventTensionClock(snapshot);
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
    caches,
  ).snapshot;

  const signalById = new Map<string, QuantSignal>();
  for (const s of snapshot.signals) signalById.set(s.id, s);

  const chronTrades: BacktestTrade[] = [...backtest.trades].sort((a, b) => a.entryTime - b.entryTime);
  const ctx = createIfcaVaultContext();
  const pending: PendingTrial[] = [];
  const personalSeeds = buildPersonalMemorySeeds(journalEntries, snapshot.symbol);
  let personalSeedCursor = 0;
  let personalScarsUsed = 0;
  let personalVictoriesUsed = 0;

  const baselineEval: Array<{ weightedR: number; segment: 'IN_SAMPLE' | 'OUT_OF_SAMPLE' }> = [];
  const ifcaEval: Array<{ weightedR: number; segment: 'IN_SAMPLE' | 'OUT_OF_SAMPLE' }> = [];
  const sessionRows: Array<{ time: number; baselineR: number; ifcaExecuted: boolean; ifcaWeightedR: number }> = [];
  const trials: IfcaTrialRow[] = [];

  let convictionCount = 0;
  let conditionalCount = 0;
  let abstainedCount = 0;
  let scarVetoCount = 0;
  let marginSum = 0;
  let obligationSum = 0;
  let lastApprovedDir: SignalDirection | null = null;

  for (const tr of chronTrades) {
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i].exitTime <= tr.entryTime) {
        const done = pending.splice(i, 1)[0];
        resolveIfcaOutcome(ctx, done);
      }
    }
    const seeded = injectCausalPersonalSeeds(ctx, personalSeeds, personalSeedCursor, tr.entryTime);
    personalSeedCursor = seeded.nextCursor;
    personalScarsUsed += seeded.scarsAdded;
    personalVictoriesUsed += seeded.victoriesAdded;

    const sig = signalById.get(tr.signalId);
    const ev = evaluateSignalInCourt(snapshot, clock, latestBar, ctx, {
      barIdx: sig?.barIndex ?? 0,
      signalTime: tr.entryTime,
      direction: tr.direction,
      refPrice: sig?.entry ?? tr.entryPrice,
      rangePos: sig?.rangePositionPct ?? 50,
      closeStrength: sig?.closeStrength ?? 0.5,
      adx: sig?.adxAtSignal ?? 20,
      adxRollingOver: sig?.adxRollingOver ?? false,
      mtfScore: sig?.mtfScore ?? 0,
      zScore: sig?.zScore ?? 0,
      hasLiquidityTrapFactor: sig?.factors.some((f) => f.key === 'liquidityTrap' && f.active) ?? false,
      hasDivergenceFactor:
        sig?.factors.some((f) => (f.key === 'rsiDivergence' || f.key === 'cvdDivergence') && f.active) ?? false,
      hasZoneFactor:
        sig?.factors.some((f) => (f.key === 'zoneAlignment' || f.key === 'fvgObConfluence') && f.active) ?? false,
      analog: sig?.analog ?? null,
      crossScale: sig?.crossScale ?? null,
    }, caches);

    // Enforce strict causal alternating sequence (Bottom -> Top -> Bottom) among IFCA-approved trades
    let effectiveVerdict = ev.verdict;
    let effectiveSizeMultiplier = ev.sizeMultiplier;
    let effectiveBriefAr = ev.briefAr;
    let effectiveBriefEn = ev.briefEn;
    if (effectiveSizeMultiplier > 0 && lastApprovedDir === tr.direction) {
      effectiveVerdict = 'DEFENDER_SURVIVES';
      effectiveSizeMultiplier = 0;
      effectiveBriefAr = 'بانتظار الطرف المعاكس للحفاظ على تسلسل قاع ← قمة ← قاع';
      effectiveBriefEn = 'Awaiting opposite turn to preserve Top ↔ Bottom alternation';
    }

    if (effectiveVerdict === 'SCAR_VETO') {
      scarVetoCount += 1;
      abstainedCount += 1;
    } else if (effectiveVerdict === 'COLLAPSE_CONVICTION') {
      convictionCount += 1;
    } else if (effectiveVerdict === 'CONDITIONAL_STRIKE') {
      conditionalCount += 1;
    } else {
      abstainedCount += 1;
    }

    const executed = effectiveSizeMultiplier > 0;
    if (executed) lastApprovedDir = tr.direction;
    const weightedNetR = executed ? Number((tr.netR * effectiveSizeMultiplier).toFixed(3)) : 0;

    const row: IfcaTrialRow = {
      signalId: tr.signalId,
      time: tr.entryTime,
      direction: tr.direction,
      sampleSegment: tr.sampleSegment,
      tensionUnit: ev.tb.tensionUnit,
      tensionCompression: Number(ev.tb.compression.toFixed(2)),
      effortEfficiency: Number(ev.tb.efficiency.toFixed(2)),
      alliedFuel: ev.obl.alliedFuel,
      enemyFuel: ev.obl.enemyFuel,
      obligationNet: ev.obl.netBalance,
      prosecutorScore: Number(ev.prosecutorScore.toFixed(1)),
      defenderScore: Number(ev.defenderScore.toFixed(1)),
      contradictionMargin: Number(ev.margin.toFixed(1)),
      scarSimilarity: Number((ev.scarSim * 100).toFixed(0)),
      victorySimilarity: Number((ev.victorySim * 100).toFixed(0)),
      verdict: effectiveVerdict,
      sizeMultiplier: Number(effectiveSizeMultiplier.toFixed(2)),
      stageEpoch: ev.stageEpochUsed,
      demolishedAfter: false,
      actualNetR: Number(tr.netR.toFixed(2)),
      weightedNetR: Number(weightedNetR.toFixed(2)),
      briefAr: effectiveBriefAr,
      briefEn: effectiveBriefEn,
      leadingProofAr: ev.leadingProofAr,
      leadingProofEn: ev.leadingProofEn,
      leadingDefenseAr: ev.leadingDefenseAr,
      leadingDefenseEn: ev.leadingDefenseEn,
    };

    marginSum += ev.margin;
    obligationSum += ev.obl.netBalance;

    baselineEval.push({ weightedR: tr.netR, segment: tr.sampleSegment });
    ifcaEval.push({ weightedR: weightedNetR, segment: tr.sampleSegment });
    sessionRows.push({
      time: tr.entryTime,
      baselineR: tr.netR,
      ifcaExecuted: executed,
      ifcaWeightedR: weightedNetR,
    });
    trials.push(row);

    pending.push({
      exitTime: tr.exitTime,
      netR: tr.netR,
      outcome: tr.netR > 0 ? 1 : 0,
      verdict: effectiveVerdict,
      executed,
      prosecutorScore: ev.prosecutorScore,
      laws: ev.laws,
      fingerprint: ev.fingerprint,
      tensionUnit: ev.tb.tensionUnit,
      session: classifyTradingSession(tr.entryTime),
      trialRowRef: row,
    });
  }

  for (const done of pending) resolveIfcaOutcome(ctx, done);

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
        sweepRupture: Number(ctx.mechanics.sweepRupture.toFixed(2)),
        obligationEdge: Number(ctx.mechanics.obligationEdge.toFixed(2)),
        absorption: Number(ctx.mechanics.absorption.toFixed(2)),
        exhaustion: Number(ctx.mechanics.exhaustion.toFixed(2)),
      },
      stageEpoch: ctx.stageEpoch,
      stageDemolitions: ctx.stageDemolitions,
      stageTrades: ctx.stageTrades,
      stageNetR: Number(ctx.stageNetR.toFixed(2)),
      stageRuptureEnergy: Number(ctx.stageRuptureEnergy.toFixed(2)),
      scarCount: ctx.scarVault.length,
      victoryArchetypeCount: ctx.victoryVault.length,
      scarVetoesCount: scarVetoCount,
      personalScarsUsed,
      personalVictoriesUsed,
    },
    demolitionTimes: ctx.demolitionTimes,
    recentTrials: [...trials].reverse().slice(0, 14),
    sessionBreakdown: buildSessionBreakdown(sessionRows),
  };
}

/**
 * Strictly causally evaluates EVERY QuantSignal in `snapshot.signals` (including live/recent
 * signals that may not have resolved in `backtest.trades` yet) and attaches `sig.ifca`.
 */
export function annotateSnapshotWithIfca(
  snapshot: AnalysisSnapshot,
  backtest: BacktestResult | null,
  journalEntries?: JournalEntry[],
  precomputedClock?: TensionBar[],
  caches?: IfcaEvalCaches,
): {
  snapshot: AnalysisSnapshot;
  approvedCount: number;
  convictionCount: number;
  vetoedCount: number;
  totalCount: number;
  personalScarsUsed: number;
  personalVictoriesUsed: number;
} {
  if (snapshot.signals.length === 0) {
    return {
      snapshot,
      approvedCount: 0,
      convictionCount: 0,
      vetoedCount: 0,
      totalCount: 0,
      personalScarsUsed: 0,
      personalVictoriesUsed: 0,
    };
  }

  const clock = precomputedClock ?? buildEventTensionClock(snapshot);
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
  const ctx = createIfcaVaultContext();
  const pending: PendingTrial[] = [];
  const personalSeeds = buildPersonalMemorySeeds(journalEntries, snapshot.symbol);
  let personalSeedCursor = 0;
  let personalScarsUsed = 0;
  let personalVictoriesUsed = 0;

  const assessments = new Map<string, SignalIfcaAssessment>();
  let approvedCount = 0;
  let convictionCount = 0;
  let vetoedCount = 0;
  let lastApprovedDir: SignalDirection | null = null;

  for (const sig of chronSignals) {
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i].exitTime <= sig.time) {
        const done = pending.splice(i, 1)[0];
        resolveIfcaOutcome(ctx, done);
      }
    }
    const seeded = injectCausalPersonalSeeds(ctx, personalSeeds, personalSeedCursor, sig.time);
    personalSeedCursor = seeded.nextCursor;
    personalScarsUsed += seeded.scarsAdded;
    personalVictoriesUsed += seeded.victoriesAdded;

    const ev = evaluateSignalInCourt(snapshot, clock, fallbackBar, ctx, {
      barIdx: sig.barIndex,
      signalTime: sig.time,
      direction: sig.direction,
      refPrice: sig.entry,
      rangePos: sig.rangePositionPct,
      closeStrength: sig.closeStrength,
      adx: sig.adxAtSignal,
      adxRollingOver: sig.adxRollingOver,
      mtfScore: sig.mtfScore,
      zScore: sig.zScore,
      hasLiquidityTrapFactor: sig.factors.some((f) => f.key === 'liquidityTrap' && f.active),
      hasDivergenceFactor: sig.factors.some(
        (f) => (f.key === 'rsiDivergence' || f.key === 'cvdDivergence') && f.active,
      ),
      hasZoneFactor: sig.factors.some(
        (f) => (f.key === 'zoneAlignment' || f.key === 'fvgObConfluence') && f.active,
      ),
      analog: sig.analog ?? null,
      crossScale: sig.crossScale ?? null,
    }, caches);

    // Enforce strict causal alternating sequence (Bottom -> Top -> Bottom) on chart signals
    let effectiveVerdict = ev.verdict;
    let effectiveSizeMultiplier = ev.sizeMultiplier;
    let effectiveBriefAr = ev.briefAr;
    let effectiveBriefEn = ev.briefEn;
    if (effectiveSizeMultiplier > 0 && lastApprovedDir === sig.direction) {
      effectiveVerdict = 'DEFENDER_SURVIVES';
      effectiveSizeMultiplier = 0;
      effectiveBriefAr = 'بانتظار الطرف المعاكس للحفاظ على تسلسل قاع ← قمة ← قاع';
      effectiveBriefEn = 'Awaiting opposite turn to preserve Top ↔ Bottom alternation';
    }

    if (effectiveVerdict === 'SCAR_VETO') {
      vetoedCount += 1;
    } else if (effectiveVerdict === 'COLLAPSE_CONVICTION') {
      approvedCount += 1;
      convictionCount += 1;
    } else if (effectiveVerdict === 'CONDITIONAL_STRIKE') {
      approvedCount += 1;
    }

    if (effectiveSizeMultiplier > 0) {
      lastApprovedDir = sig.direction;
    }

    assessments.set(sig.id, {
      verdict: effectiveVerdict,
      prosecutorScore: Number(ev.prosecutorScore.toFixed(1)),
      defenderScore: Number(ev.defenderScore.toFixed(1)),
      margin: Number(ev.margin.toFixed(1)),
      obligationNet: ev.obl.netBalance,
      tensionUnit: ev.tb.tensionUnit,
      tensionCompression: Number(ev.tb.compression.toFixed(2)),
      effortEfficiency: Number(ev.tb.efficiency.toFixed(2)),
      stageEpoch: ev.stageEpochUsed,
      scarSimilarity: Number((ev.scarSim * 100).toFixed(0)),
      victorySimilarity: Number((ev.victorySim * 100).toFixed(0)),
      sizeMultiplier: Number(effectiveSizeMultiplier.toFixed(2)),
      briefAr: effectiveBriefAr,
      briefEn: effectiveBriefEn,
      leadingProofAr: ev.leadingProofAr,
      leadingProofEn: ev.leadingProofEn,
      leadingDefenseAr: ev.leadingDefenseAr,
      leadingDefenseEn: ev.leadingDefenseEn,
    });

    const resolvedTrade = tradeBySignalId.get(sig.id);
    if (resolvedTrade) {
      pending.push({
        exitTime: resolvedTrade.exitTime,
        netR: resolvedTrade.netR,
        outcome: resolvedTrade.netR > 0 ? 1 : 0,
        verdict: effectiveVerdict,
        executed: effectiveSizeMultiplier > 0,
        prosecutorScore: ev.prosecutorScore,
        laws: ev.laws,
        fingerprint: ev.fingerprint,
        tensionUnit: ev.tb.tensionUnit,
        session: classifyTradingSession(sig.time),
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
    personalScarsUsed,
    personalVictoriesUsed,
  };
}

/**
 * Single-pass IFCA entry point that builds the Event-Tension Clock once and shares it
 * between live signal annotation and baseline-vs-IFCA comparison.
 */
export function evaluateIfcaBundle(
  snapshot: AnalysisSnapshot,
  backtest: BacktestResult | null,
  journalEntries?: JournalEntry[],
): {
  evaluated: ReturnType<typeof annotateSnapshotWithIfca>;
  comparison: IfcaComparisonResult | null;
} {
  const sharedClock = buildEventTensionClock(snapshot);
  const sharedCaches: IfcaEvalCaches = {
    obligation: new Map(),
    keyLevels: new Map(),
  };
  const evaluated = annotateSnapshotWithIfca(snapshot, backtest, journalEntries, sharedClock, sharedCaches);
  const comparison = backtest
    ? runIfcaComparison(snapshot, backtest, journalEntries, sharedClock, sharedCaches)
    : null;
  return { evaluated, comparison };
}
