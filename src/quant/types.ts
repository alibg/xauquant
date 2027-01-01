import type { DataConnectionStatus } from './dataQuality';
import type { ReversalLifecycleStage, SignalTier } from './scoringEngine';

export type MarketSymbol = 'XAUUSD';
export type Timeframe = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d' | '1w';
export type Language = 'ar' | 'en';
export type ActiveTab = 'terminal' | 'journal';

export interface Candle {
  time: number; // Unix timestamp in seconds (UTC)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface MarketDataset {
  symbol: MarketSymbol;
  interval: Timeframe;
  candles: Candle[];
  source: string;
  spotPrice: number | null;
  basisCalibrated: boolean;
  isLive: boolean;
  isFallback: boolean;
  change24hPct: number;
  fetchedAt: string;
  warning?: string;
  connectionStatus?: DataConnectionStatus;
}

export type SwingType = 'HIGH' | 'LOW';

export interface SwingPoint {
  index: number;
  confirmIndex: number; // First bar index where this pivot is causally known
  time: number;
  price: number;
  type: SwingType;
  label: 'HH' | 'HL' | 'LH' | 'LL' | 'H' | 'L';
  rsi: number;
}

export interface StructureBreak {
  index: number;
  time: number;
  price: number;
  direction: 'BULLISH' | 'BEARISH';
  kind: 'BOS' | 'CHoCH';
}

export interface FVGZone {
  id: string;
  direction: 'BULLISH' | 'BEARISH';
  startIndex: number;
  startTime: number;
  top: number;
  bottom: number;
  mitigated: boolean;
  mitigatedIndex: number | null;
}

export interface OrderBlock {
  id: string;
  direction: 'BULLISH' | 'BEARISH';
  index: number;
  time: number;
  top: number;
  bottom: number;
  strength: number; // displacement / ATR ratio
  mitigated: boolean;
  mitigatedIndex: number | null;
}

export type TrapPattern =
  | 'WYCKOFF_SPRING'
  | 'WYCKOFF_UTAD'
  | 'TURTLE_SOUP_LONG'
  | 'TURTLE_SOUP_SHORT'
  | 'STOP_HUNT_LONG'
  | 'STOP_HUNT_SHORT'
  | 'JUDAS_SWING_LONG'
  | 'JUDAS_SWING_SHORT'
  | 'RSI_DIVERGENCE_LONG'
  | 'RSI_DIVERGENCE_SHORT';

export interface DealingRange {
  anchorHigh: number;
  anchorLow: number;
  anchorHighTime: number;
  anchorLowTime: number;
  equilibrium: number; // 50%
  oteShortLow: number; // 61.8% up from low
  oteShortHigh: number; // 78.6% up from low
  oteLongHigh: number; // 38.2% up from low (61.8% retracement from high)
  oteLongLow: number; // 21.4% up from low (78.6% retracement from high)
  positionPct: number; // 0 = at low, 100 = at high
  zone: 'PREMIUM' | 'DISCOUNT' | 'EQUILIBRIUM';
}

export type MarketRegime = 'BULLISH' | 'RANGING' | 'BEARISH';

export interface MarkovState {
  currentRegime: MarketRegime;
  matrix: Record<MarketRegime, Record<MarketRegime, number>>;
  counts: Record<MarketRegime, Record<MarketRegime, number>>;
  reversalProbability: number; // Probability next regime flips or enters transition
  regimeBars: number;
}

export type FactorKey =
  | 'zoneAlignment'
  | 'liquidityTrap'
  | 'fvgObConfluence'
  | 'rsiDivergence'
  | 'cvdDivergence'
  | 'exhaustionZScore'
  | 'mtfConfluence'
  | 'chochConfirm'
  | 'markovReversal'
  | 'volumeExpansion';

export interface MTFTimeframeSummary {
  interval: Timeframe;
  bias: MarketRegime;
  rangePositionPct: number;
  zone: 'PREMIUM' | 'DISCOUNT' | 'EQUILIBRIUM';
  inBearObOrFvg: boolean;
  inBullObOrFvg: boolean;
  available: boolean;
}

export interface MTFContext {
  timeframes: MTFTimeframeSummary[];
  alignmentShort: number; // -100..+100
  alignmentLong: number; // -100..+100
}

export interface AnalogSummary {
  count: number;
  wins: number;
  winRatePct: number;
  avgR: number;
  bestR: number;
  worstR: number;
  avgSimilarityPct: number;
}

export type SignalGrade = 'A+' | 'A' | 'B' | 'C';

export interface OptimizerCandidate {
  id: string;
  minPosterior: number;
  atrStopBuffer: number;
  targetTp: 'TP1' | 'TP2' | 'TP3';
  score: number;
  inSample: BacktestMetrics;
  outOfSample: BacktestMetrics;
}

export interface FactorContribution {
  key: FactorKey;
  active: boolean;
  likelihoodWin: number;
  likelihoodLoss: number;
  logOddsDelta: number;
  detailAr: string;
  detailEn: string;
}

export interface BayesianBucket {
  total: number;
  wins: number;
  losses: number;
}

export interface BayesianModelState {
  totalResolved: number;
  wins: number;
  losses: number;
  priorWinRate: number;
  factorWins: Record<FactorKey, number>;
  factorLosses: Record<FactorKey, number>;
  byDirection: Record<SignalDirection, BayesianBucket>;
  byRegime: Record<MarketRegime, BayesianBucket>;
}

export type SignalDirection = 'TOP_SHORT' | 'BOTTOM_LONG';
export type EngineMode = 'IFCA' | 'BASELINE';

export type IfcaVerdict =
  | 'COLLAPSE_CONVICTION'
  | 'CONDITIONAL_STRIKE'
  | 'DEFENDER_SURVIVES'
  | 'SCAR_VETO';

export interface SignalIfcaAssessment {
  verdict: IfcaVerdict;
  prosecutorScore: number;
  defenderScore: number;
  margin: number;
  obligationNet: number;
  tensionUnit: number;
  tensionCompression: number;
  effortEfficiency: number;
  stageEpoch: number;
  scarSimilarity: number;
  victorySimilarity: number;
  sizeMultiplier: number;
  briefAr: string;
  briefEn: string;
  leadingProofAr: string;
  leadingProofEn: string;
  leadingDefenseAr: string;
  leadingDefenseEn: string;
}

export interface QuantSignal {
  id: string;
  symbol: MarketSymbol;
  interval: Timeframe;
  barIndex: number;
  time: number;
  direction: SignalDirection;
  pattern: TrapPattern;
  patternLabelAr: string;
  patternLabelEn: string;
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  riskAmount: number; // abs(entry - stopLoss)
  rr1: number;
  rr2: number;
  rr3: number;
  posterior: number; // 0..100 Bayesian probability estimate
  priorUsed: number; // 0..100 base prior before evidence
  confluenceCount: number;
  maxConfluences: number;
  grade: SignalGrade;
  mtfScore: number; // -100..+100 alignment with HTF bias/zones
  zScore: number;
  rsiAtSignal: number;
  adxAtSignal: number;
  adxRollingOver: boolean;
  closeStrength: number; // 0..1 rejection close quality
  volRatioAtSignal: number;
  atrPctRank: number;
  analog: AnalogSummary | null;
  factors: FactorContribution[];
  regimeAtSignal: MarketRegime;
  rangePositionPct: number;
  atrAtSignal: number;
  summaryAr: string;
  summaryEn: string;
  isForming?: boolean;
  ifca?: SignalIfcaAssessment;
  crossScale?: CrossScaleTelemetry;
}

export interface CrossScaleTelemetry {
  /** Multi-scale Fractal Hurst Exponent H (0.15..0.85; <0.48 mean-reverting, >0.55 trending). */
  hurst: number;
  /** Ornstein-Uhlenbeck elastic Z-score from equilibrium anchor (-5..+5). */
  ouZScore: number;
  /** Ornstein-Uhlenbeck half-life in bars (capped 1..99). */
  ouHalfLife: number;
  /** Volume-Synchronized Probability of Informed Trading toxicity proxy (0..1). */
  vpin: number;
  /** Hawkes self-exciting exhaustion index for active direction (0..1, >0.55 = peak & decay). */
  hawkesExhaustion: number;
  /** LPPL-inspired log-periodic super-exponential curvature (-3..+3). */
  lpplCurvature: number;
  /** True when LTF signal triggers directly inside/at a Macro (4h/1d) Major Top or Bottom. */
  macroExtremeMatch: boolean;
  /** Macro level or zone description when aligned (e.g., 4H/1D Peak/Trough/PDH/PWH). */
  macroAnchorLabel: string | null;
  /** True when HTF Major Top/Bottom is confirmed by LTF (5m/15m) sweep/CHoCH/absorption. */
  ltfMicroConfirm: boolean;
  /** Cross-scale mode active for this evaluation. */
  mode: 'MACRO_TO_MICRO' | 'MICRO_TO_MACRO' | 'BALANCED';
  /** Composite cross-scale edge score (-100..+100). */
  crossScaleScore: number;
  summaryAr: string;
  summaryEn: string;
}

export interface EngineSettings {
  pivotLeft: number;
  pivotRight: number;
  minPosterior: number; // 40..85
  atrStopBuffer: number; // 0.3..1.5
  spreadCost: number; // in price units (e.g., 0.35 for XAUUSD)
  commissionPct: number; // round-trip %
  riskPerTradePct: number; // 0.25..5
  accountBalance: number;
  targetTp: 'TP1' | 'TP2' | 'TP3';
  useBreakeven: boolean;
  usePartialTp: boolean;
  highPrecisionOnly: boolean;
  brokerPriceOffset?: number; // price units added to shift feed toward broker quote
  newsShieldEnabled?: boolean; // lock live signal entries around high-impact USD/XAU events
}

export interface SniperTarget {
  barIndex: number;
  time: number;
  direction: 'TOP_SHORT' | 'BOTTOM_LONG';
  price: number;
  score: number;
  wickRatio: number;
  sweptPrior: boolean;
  distanceAtr: number;
  ageBars: number;
  status: 'LOCKED' | 'ARMED' | 'SCANNING';
  labelAr: string;
  labelEn: string;
}

export interface SniperScanState {
  windowBars: number;
  startBarIndex: number;
  endBarIndex: number;
  windowHigh: number;
  windowLow: number;
  topTarget: SniperTarget | null;
  bottomTarget: SniperTarget | null;
  activeTarget: SniperTarget | null;
  scanPoints: SniperTarget[];
}

export type FutureTrapKind =
  | 'LIQUIDITY_SWEEP_TRAP'
  | 'KEY_LEVEL_TRAP'
  | 'OB_FVG_INDUCEMENT'
  | 'EXHAUSTION_SPRING';

export type FutureTrapStatus = 'ARMED' | 'PRIMED' | 'WATCHING';

export interface FutureTrapZone {
  id: string;
  kind: FutureTrapKind;
  expectedDirection: SignalDirection; // BOTTOM_LONG = bear trap below price -> long; TOP_SHORT = bull trap above -> short
  triggerLevel: number;
  zoneLow: number;
  zoneHigh: number;
  confirmLevel: number;
  invalidationLevel: number;
  distanceAtr: number;
  readinessScore: number; // 0..99 causal readiness estimate
  status: FutureTrapStatus;
  labelAr: string;
  labelEn: string;
  reasonsAr: string[];
  reasonsEn: string[];
}

export interface FutureTrapReport {
  zones: FutureTrapZone[];
  nearestBullTrap: FutureTrapZone | null; // Above price -> expected TOP_SHORT reversal
  nearestBearTrap: FutureTrapZone | null; // Below price -> expected BOTTOM_LONG reversal
  primaryTrap: FutureTrapZone | null;
  marketTrapBias: 'BULL_TRAP_IMMINENT' | 'BEAR_TRAP_IMMINENT' | 'BALANCED';
}

export interface AnalysisSnapshot {
  symbol: MarketSymbol;
  interval: Timeframe;
  candles: Candle[];
  swings: SwingPoint[];
  breaks: StructureBreak[];
  fvgs: FVGZone[];
  orderBlocks: OrderBlock[];
  dealingRange: DealingRange;
  markov: MarkovState;
  bayesianState: BayesianModelState;
  signals: QuantSignal[];
  ema21: Array<number | null>;
  ema50: Array<number | null>;
  ema200: Array<number | null>;
  rsi: Array<number | null>;
  atr: Array<number | null>;
  adx: Array<number | null>;
  zScore: number[];
  atrPercentile: number[];
  barDelta: number[];
  cvd: number[];
  mtf: MTFContext | null;
  keyLevels: KeyLevels;
  crossScaleLatest?: CrossScaleTelemetry | null;
  sniper?: SniperScanState | null;
  futureTraps?: FutureTrapReport | null;
}

export interface KeyLevels {
  pdh: number | null;
  pdl: number | null;
  pwh: number | null;
  pwl: number | null;
}

export type TradingSessionKey = 'ASIA' | 'LONDON' | 'NEW_YORK' | 'OFF_HOURS';

export interface SessionEdgeRow {
  session: TradingSessionKey;
  labelAr: string;
  labelEn: string;
  baselineTrades: number;
  baselineWinRatePct: number;
  baselineExpectancyR: number;
  baselineNetR: number;
  ifcaTrades: number;
  ifcaWinRatePct: number;
  ifcaExpectancyR: number;
  ifcaNetR: number;
}

export interface MonteCarloResult {
  iterations: number;
  tradeCount: number;
  p5Equity: number;
  p50Equity: number;
  p95Equity: number;
  p95MaxDdPct: number;
  drawdown20ProbPct: number;
  p5Curve: number[];
  p50Curve: number[];
  p95Curve: number[];
  samplePaths: number[][];
}

export interface BacktestTrade {
  id: string;
  signalId: string;
  direction: SignalDirection;
  pattern: TrapPattern;
  patternLabelAr: string;
  patternLabelEn: string;
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  targetPrice: number;
  exitReason: 'TP' | 'SL' | 'BE' | 'TP1+TP' | 'TP1+BE' | 'TP1+TO' | 'TIMEOUT' | 'OPEN';
  grossR: number;
  netR: number;
  pnlUsd: number;
  equityAfter: number;
  posterior: number;
  sampleSegment: 'IN_SAMPLE' | 'OUT_OF_SAMPLE';
  barsHeld: number;
}

export interface BacktestMetrics {
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  avgR: number;
  expectancyR: number;
  profitFactor: number;
  sharpeRatio: number;
  maxDrawdownR: number;
  maxDrawdownPct: number;
  totalReturnPct: number;
  netPnlUsd: number;
  avgBarsHeld: number;
}

export interface PatternStats {
  pattern: TrapPattern;
  labelAr: string;
  labelEn: string;
  trades: number;
  wins: number;
  winRatePct: number;
  netR: number;
}

export interface BacktestResult {
  id: string;
  createdAt: string;
  symbol: MarketSymbol;
  interval: Timeframe;
  candleCount: number;
  settings: EngineSettings;
  metrics: BacktestMetrics;
  inSample: BacktestMetrics;
  outOfSample: BacktestMetrics;
  trades: BacktestTrade[];
  equityCurve: Array<{ time: number; equity: number; drawdownPct: number; index: number }>;
  monteCarlo: MonteCarloResult;
  patternStats: PatternStats[];
  bayesianFinal: BayesianModelState;
}

export interface RadarOpportunity {
  id: string;
  symbol: MarketSymbol;
  interval: Timeframe;
  spotPrice: number;
  direction: SignalDirection;
  patternLabelAr: string;
  patternLabelEn: string;
  posterior: number;
  rangePositionPct: number;
  distanceAtr: number;
  entry: number;
  stopLoss: number;
  tp1?: number;
  tp2: number;
  tp3?: number;
  rr1?: number;
  rr2: number;
  rr3?: number;
  status: 'ACTIVE_LOCK' | 'APPROACHING_ZONE' | 'WATCH';
  signalTime: number;
  regime: MarketRegime;
  source: string;
  isLive: boolean;
  ifcaVerdict?: IfcaVerdict;
  ifcaMargin?: number;
  ifcaSizeMultiplier?: number;
  // v2.7.0 Institutional Intelligence Fields
  score?: number;
  scoreTier?: SignalTier;
  scoreTierAr?: string;
  scoreTierEn?: string;
  reversalStage?: ReversalLifecycleStage;
  reversalLabelAr?: string;
  reversalLabelEn?: string;
  invalidation?: number;
  radarStatus?: 'WATCHING' | 'DEVELOPING' | 'CONFIRMED' | 'ACTIVE' | 'INVALIDATED' | 'COMPLETED';
  evidenceAr?: string[];
  evidenceEn?: string[];
}

export interface JournalEntry {
  id: string;
  createdAt: string;
  symbol: MarketSymbol;
  interval: Timeframe;
  direction: SignalDirection;
  patternLabel: string;
  status: 'PLANNED' | 'OPEN' | 'WIN' | 'LOSS' | 'BREAKEVEN';
  entry: number;
  stopLoss: number;
  takeProfit: number;
  exitPrice?: number;
  positionSize: number;
  riskUsd: number;
  realizedR?: number;
  realizedPnl?: number;
  posterior?: number;
  ifcaFingerprint?: [number, number, number, number, number, number];
  notes: string;
}

export interface DepthLevel {
  price: number;
  qtyOz: number;
  usd: number;
  cumOz: number;
  depthPct: number;
  venuesCount: number;
}

export interface ExchangeDepthSummary {
  id: string;
  venue: string;
  pair: string;
  bestBid: number;
  bestAsk: number;
  mid: number;
  spreadUsd: number;
  spreadBps: number;
  basisToSpot: number;
  bidQtyOz: number;
  askQtyOz: number;
  imbalance: number;
}

export interface LiquidityWall {
  price: number;
  qtyOz: number;
  usd: number;
}

export interface MarketDepthSnapshot {
  symbol: MarketSymbol;
  spotConsensus: number | null;
  spotSourcesCount: number;
  spotSpreadUsd: number;
  bestBid: number;
  bestAsk: number;
  midPrice: number;
  microprice: number;
  spreadUsd: number;
  spreadBps: number;
  totalBidOz: number;
  totalAskOz: number;
  totalBidUsd: number;
  totalAskUsd: number;
  imbalance: number;
  buyPressurePct: number;
  bidWall: LiquidityWall | null;
  askWall: LiquidityWall | null;
  bids: DepthLevel[];
  asks: DepthLevel[];
  venues: ExchangeDepthSummary[];
  venueCount: number;
  basisAligned: boolean;
  isLive: boolean;
  fetchedAt: string;
}

export interface LiveTradePrint {
  id: string;
  venue: string;
  pair: string;
  side: 'BUY' | 'SELL';
  price: number;
  qtyOz: number;
  usd: number;
  timeMs: number;
  isWhale: boolean;
}

export interface MarketTapeSnapshot {
  symbol: MarketSymbol;
  spotConsensus: number | null;
  venueCount: number;
  venues: string[];
  basisAligned: boolean;
  tradeCount: number;
  buyOz: number;
  sellOz: number;
  buyUsd: number;
  sellUsd: number;
  deltaOz: number;
  deltaPct: number;
  buyAggressionPct: number;
  vwap: number;
  tradeVelocityPerMin: number;
  largeTradesCount: number;
  whaleBias: 'BUY' | 'SELL' | 'NEUTRAL';
  trades: LiveTradePrint[];
  isLive: boolean;
  fetchedAt: string;
}

