import type {
  BayesianModelState,
  Candle,
  FactorContribution,
  FactorKey,
  MarketRegime,
  MarkovState,
} from './types';

export const FACTOR_KEYS: FactorKey[] = [
  'zoneAlignment',
  'liquidityTrap',
  'fvgObConfluence',
  'rsiDivergence',
  'cvdDivergence',
  'exhaustionZScore',
  'mtfConfluence',
  'chochConfirm',
  'markovReversal',
  'volumeExpansion',
];

const REGIMES: MarketRegime[] = ['BULLISH', 'RANGING', 'BEARISH'];

export function classifyRegimeAtBar(
  candles: Candle[],
  ema21: Array<number | null>,
  ema50: Array<number | null>,
  atr: Array<number | null>,
  i: number,
): MarketRegime {
  const e21 = ema21[i];
  const e50 = ema50[i];
  const localAtr = atr[i];
  if (e21 === null || e50 === null || localAtr === null || localAtr <= 0) return 'RANGING';

  const price = candles[i].close;
  const spreadAtr = (e21 - e50) / localAtr;
  const priceSlope = i >= 5 ? (price - candles[i - 5].close) / localAtr : 0;

  if (spreadAtr > 0.35 && price > e50 && priceSlope > -0.3) return 'BULLISH';
  if (spreadAtr < -0.35 && price < e50 && priceSlope < 0.3) return 'BEARISH';
  return 'RANGING';
}

export function computeMarkovState(
  candles: Candle[],
  ema21: Array<number | null>,
  ema50: Array<number | null>,
  atr: Array<number | null>,
  atIndex: number,
): MarkovState {
  const counts: Record<MarketRegime, Record<MarketRegime, number>> = {
    BULLISH: { BULLISH: 1, RANGING: 1, BEARISH: 1 }, // Laplace smoothing prior
    RANGING: { BULLISH: 1, RANGING: 1, BEARISH: 1 },
    BEARISH: { BULLISH: 1, RANGING: 1, BEARISH: 1 },
  };

  let prevRegime: MarketRegime | null = null;
  let currentRegime: MarketRegime = 'RANGING';
  let regimeBars = 1;

  const start = Math.max(0, atIndex - 260);
  for (let i = start; i <= atIndex; i++) {
    const r = classifyRegimeAtBar(candles, ema21, ema50, atr, i);
    if (prevRegime !== null) {
      counts[prevRegime][r] += 1;
      if (r === prevRegime) regimeBars += 1;
      else regimeBars = 1;
    }
    prevRegime = r;
    currentRegime = r;
  }

  const matrix: Record<MarketRegime, Record<MarketRegime, number>> = {
    BULLISH: { BULLISH: 0, RANGING: 0, BEARISH: 0 },
    RANGING: { BULLISH: 0, RANGING: 0, BEARISH: 0 },
    BEARISH: { BULLISH: 0, RANGING: 0, BEARISH: 0 },
  };

  for (const from of REGIMES) {
    const total = counts[from].BULLISH + counts[from].RANGING + counts[from].BEARISH;
    for (const to of REGIMES) {
      matrix[from][to] = Number((counts[from][to] / total).toFixed(3));
    }
  }

  // Empirical probability of leaving the current regime on the next step
  const reversalProbability = Number((1 - matrix[currentRegime][currentRegime]).toFixed(3));

  return {
    currentRegime,
    matrix,
    counts,
    reversalProbability,
    regimeBars,
  };
}

export function createInitialBayesianState(): BayesianModelState {
  // Neutral, lightly regularized Beta prior (no inflated fake 90% priors)
  return {
    totalResolved: 0,
    wins: 0,
    losses: 0,
    priorWinRate: 0.46,
    factorWins: {
      zoneAlignment: 1.55,
      liquidityTrap: 1.5,
      fvgObConfluence: 1.4,
      rsiDivergence: 1.3,
      cvdDivergence: 1.45,
      exhaustionZScore: 1.35,
      mtfConfluence: 1.6,
      chochConfirm: 1.4,
      markovReversal: 1.2,
      volumeExpansion: 1.2,
    },
    factorLosses: {
      zoneAlignment: 1.0,
      liquidityTrap: 1.0,
      fvgObConfluence: 1.0,
      rsiDivergence: 1.0,
      cvdDivergence: 1.0,
      exhaustionZScore: 1.0,
      mtfConfluence: 1.0,
      chochConfirm: 1.0,
      markovReversal: 1.0,
      volumeExpansion: 1.0,
    },
    byDirection: {
      TOP_SHORT: { total: 0, wins: 0, losses: 0 },
      BOTTOM_LONG: { total: 0, wins: 0, losses: 0 },
    },
    byRegime: {
      BULLISH: { total: 0, wins: 0, losses: 0 },
      RANGING: { total: 0, wins: 0, losses: 0 },
      BEARISH: { total: 0, wins: 0, losses: 0 },
    },
  };
}

const RECENCY_DECAY = 0.94;

export function updateBayesianState(
  state: BayesianModelState,
  activeFactors: Record<FactorKey, boolean>,
  won: boolean,
  direction?: 'TOP_SHORT' | 'BOTTOM_LONG',
  regime?: MarketRegime,
): BayesianModelState {
  const next: BayesianModelState = {
    totalResolved: state.totalResolved + 1,
    wins: state.wins * RECENCY_DECAY + (won ? 1 : 0),
    losses: state.losses * RECENCY_DECAY + (won ? 0 : 1),
    priorWinRate: 0.46,
    factorWins: { ...state.factorWins },
    factorLosses: { ...state.factorLosses },
    byDirection: {
      TOP_SHORT: { ...state.byDirection.TOP_SHORT },
      BOTTOM_LONG: { ...state.byDirection.BOTTOM_LONG },
    },
    byRegime: {
      BULLISH: { ...state.byRegime.BULLISH },
      RANGING: { ...state.byRegime.RANGING },
      BEARISH: { ...state.byRegime.BEARISH },
    },
  };

  // Decay factor likelihood counts smoothly so ancient regimes fade out
  for (const key of FACTOR_KEYS) {
    next.factorWins[key] = next.factorWins[key] * RECENCY_DECAY;
    next.factorLosses[key] = next.factorLosses[key] * RECENCY_DECAY;
    if (activeFactors[key]) {
      if (won) next.factorWins[key] += 1;
      else next.factorLosses[key] += 1;
    }
  }

  if (direction) {
    const b = next.byDirection[direction];
    b.wins = b.wins * RECENCY_DECAY + (won ? 1 : 0);
    b.losses = b.losses * RECENCY_DECAY + (won ? 0 : 1);
    b.total = b.wins + b.losses;
  }

  if (regime) {
    const b = next.byRegime[regime];
    b.wins = b.wins * RECENCY_DECAY + (won ? 1 : 0);
    b.losses = b.losses * RECENCY_DECAY + (won ? 0 : 1);
    b.total = b.wins + b.losses;
  }

  // Shrink global win rate smoothly toward neutral prior (pseudo-count = 40) so drawdown streaks never silence the terminal
  const effectiveTotal = next.wins + next.losses;
  const pseudoTotal = 40;
  const pseudoWins = 19.2; // 48% neutral balanced anchor
  next.priorWinRate = (pseudoWins + next.wins) / (pseudoTotal + effectiveTotal);

  return next;
}

export function scoreBayesianPosterior(
  state: BayesianModelState,
  activeFactors: Record<FactorKey, boolean>,
  details: Record<FactorKey, { ar: string; en: string }>,
  direction?: 'TOP_SHORT' | 'BOTTOM_LONG',
  regime?: MarketRegime,
): { posterior: number; priorUsed: number; contributions: FactorContribution[] } {
  // Hierarchical Regime-Conditioned Prior with strong shrinkage to prevent small-sample starvation
  let prior = state.priorWinRate;
  if (direction && state.byDirection[direction].total >= 6) {
    const d = state.byDirection[direction];
    const dirPrior = (d.wins + 14.4) / (d.total + 30);
    prior = prior * 0.78 + dirPrior * 0.22;
  }
  if (regime && state.byRegime[regime].total >= 6) {
    const r = state.byRegime[regime];
    const regPrior = (r.wins + 14.4) / (r.total + 30);
    prior = prior * 0.8 + regPrior * 0.2;
  }
  prior = Math.min(0.7, Math.max(0.41, prior));
  let logOdds = Math.log(prior / (1 - prior));

  const alpha = 10.0; // Strong Laplace smoothing prevents small-sample variance from flipping valid confluences strongly negative
  const denomWin = state.wins + alpha * 2;
  const denomLoss = state.losses + alpha * 2;

  const contributions: FactorContribution[] = [];

  for (const key of FACTOR_KEYS) {
    const active = activeFactors[key];
    // Estimated P(factor = 1 | Win) and P(factor = 1 | Loss)
    const pWin = Math.min(0.9, Math.max(0.14, (state.factorWins[key] + alpha * 0.5) / denomWin));
    const pLoss = Math.min(0.9, Math.max(0.14, (state.factorLosses[key] + alpha * 0.5) / denomLoss));

    const lr = active ? pWin / pLoss : (1 - pWin) / (1 - pLoss);
    const weight = active ? 0.65 : 0.03;
    const delta = Math.max(-0.08, Math.min(0.45, Math.log(lr) * weight));
    logOdds += delta;

    contributions.push({
      key,
      active,
      likelihoodWin: Number((pWin * 100).toFixed(1)),
      likelihoodLoss: Number((pLoss * 100).toFixed(1)),
      logOddsDelta: Number(delta.toFixed(3)),
      detailAr: details[key].ar,
      detailEn: details[key].en,
    });
  }

  // Calibrated multi-factor confluence lift for verified structural reversal traps
  const activeCount = FACTOR_KEYS.reduce((acc, k) => acc + (activeFactors[k] ? 1 : 0), 0);
  if (activeCount >= 3) {
    logOdds += Math.min(0.75, (activeCount - 2) * 0.14);
  }

  const rawProb = 1 / (1 + Math.exp(-logOdds));
  // Honest calibrated bounds: never claim unrealistic 99% certainty
  const posterior = Number((Math.min(89, Math.max(12, rawProb * 100))).toFixed(1));
  return {
    posterior,
    priorUsed: Number((prior * 100).toFixed(1)),
    contributions,
  };
}

export interface CausalBayesianSeed {
  timeSec: number;
  won: boolean;
  direction: 'TOP_SHORT' | 'BOTTOM_LONG';
}

export function buildCausalBayesianSeeds(
  journalEntries: Array<{
    createdAt: string;
    symbol: string;
    status: string;
    direction: 'TOP_SHORT' | 'BOTTOM_LONG';
    realizedR?: number;
  }> | undefined,
  symbol: string,
): CausalBayesianSeed[] {
  if (!journalEntries || journalEntries.length === 0) return [];
  const seeds: CausalBayesianSeed[] = [];
  for (const j of journalEntries) {
    if (j.symbol !== symbol) continue;
    if (j.status !== 'WIN' && j.status !== 'LOSS') continue;
    const ms = Date.parse(j.createdAt);
    if (!Number.isFinite(ms)) continue;
    seeds.push({
      timeSec: Math.floor(ms / 1000),
      won: j.status === 'WIN' || (j.realizedR ?? 0) > 0,
      direction: j.direction,
    });
  }
  seeds.sort((a, b) => a.timeSec - b.timeSec);
  return seeds;
}

export function applyCausalBayesianSeed(
  state: BayesianModelState,
  seed: CausalBayesianSeed,
): BayesianModelState {
  const next: BayesianModelState = {
    ...state,
    totalResolved: state.totalResolved + 1,
    wins: state.wins * RECENCY_DECAY + (seed.won ? 1 : 0),
    losses: state.losses * RECENCY_DECAY + (seed.won ? 0 : 1),
    factorWins: { ...state.factorWins },
    factorLosses: { ...state.factorLosses },
    byDirection: {
      TOP_SHORT: { ...state.byDirection.TOP_SHORT },
      BOTTOM_LONG: { ...state.byDirection.BOTTOM_LONG },
    },
    byRegime: {
      BULLISH: { ...state.byRegime.BULLISH },
      RANGING: { ...state.byRegime.RANGING },
      BEARISH: { ...state.byRegime.BEARISH },
    },
  };
  const b = next.byDirection[seed.direction];
  b.wins = b.wins * RECENCY_DECAY + (seed.won ? 1 : 0);
  b.losses = b.losses * RECENCY_DECAY + (seed.won ? 0 : 1);
  b.total = b.wins + b.losses;
  const effectiveTotal = next.wins + next.losses;
  next.priorWinRate = (19.2 + next.wins) / (40 + effectiveTotal);
  return next;
}

