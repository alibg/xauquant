import {
  applyCausalBayesianSeed,
  buildCausalBayesianSeeds,
  computeMarkovState,
  createInitialBayesianState,
  scoreBayesianPosterior,
  updateBayesianState,
} from './bayesianMarkov';
import { buildCrossScaleResolver, computePhysicsSeries } from './crossScalePhysics';
import {
  computeADX,
  computeApproxDeltaAndCVD,
  computeATR,
  computeAtrPercentile,
  computeDealingRange,
  computeEMA,
  computeKeyLevels,
  computeRSI,
  computeVolumeRatio,
  computeZScore,
} from './indicators';
import {
  computeMetricsFromTrades,
  computeVolatilityExitSlippage,
  detectCvdDivergence,
  getTimeframeProfile,
  gradeSignal,
  isCandleStillForming,
  roundPrice,
  runMonteCarloSimulation,
} from './engineMetrics';
import { buildCausalMTFResolver, findHistoricalAnalogs } from './mtf';
import { computeFutureTraps } from './futureTraps';
import { computeQuantitativeScore } from './scoringEngine';
import { computeSniperScanState } from './sniper';
import { detectCausalSwings, detectFVGs, detectOrderBlocks, detectStructureBreaks } from './structure';
import { detectReversalTrapAtBar } from './traps';
import type {
  AnalysisSnapshot,
  BacktestResult,
  BacktestTrade,
  Candle,
  EngineSettings,
  FactorKey,
  JournalEntry,
  MarketSymbol,
  MTFContext,
  PatternStats,
  QuantSignal,
  Timeframe,
  TrapPattern,
} from './types';



export function runAnalysisAndBacktest(
  symbol: MarketSymbol,
  interval: Timeframe,
  candles: Candle[],
  settings: EngineSettings,
  mtf: MTFContext | null = null,
  externalHtfCandles?: Partial<Record<Timeframe, Candle[]>>,
  journalEntries?: JournalEntry[],
): { snapshot: AnalysisSnapshot; backtest: BacktestResult } {
  const profile = getTimeframeProfile(interval);
  const mtfResolver = buildCausalMTFResolver(interval, candles, externalHtfCandles);
  const ema21 = computeEMA(candles, 21);
  const ema50 = computeEMA(candles, 50);
  const ema200 = computeEMA(candles, 200);
  const rsi = computeRSI(candles, 14);
  const atr = computeATR(candles, 14);
  const { adx, plusDI, minusDI } = computeADX(candles, 14);
  const volRatio = computeVolumeRatio(candles, 20);
  const zScore = computeZScore(candles, 20);
  const atrPercentile = computeAtrPercentile(atr, 80);
  const { barDelta, cvd } = computeApproxDeltaAndCVD(candles);

  const swings = detectCausalSwings(candles, rsi, settings.pivotLeft, settings.pivotRight);
  const breaks = detectStructureBreaks(candles, swings);
  const fvgs = detectFVGs(candles, atr);
  const orderBlocks = detectOrderBlocks(candles, atr);
  const physics = computePhysicsSeries(candles, atr);
  const crossResolver = buildCrossScaleResolver({
    primaryInterval: interval,
    primaryCandles: candles,
    physics,
    externalCandles: externalHtfCandles,
  });

  // Causal Heikin-Ashi directional state (+1 bull, -1 bear) computed strictly sequentially
  const haDir: number[] = new Array(candles.length).fill(0);
  if (candles.length > 0) {
    let prevHaO = (candles[0].open + candles[0].close) / 2;
    let prevHaC = prevHaO;
    for (let k = 0; k < candles.length; k++) {
      const ck = candles[k];
      const haC = (ck.open + ck.high + ck.low + ck.close) / 4;
      const haO = k === 0 ? (ck.open + ck.close) / 2 : (prevHaO + prevHaC) / 2;
      haDir[k] = haC >= haO ? 1 : -1;
      prevHaO = haO;
      prevHaC = haC;
    }
  }

  let bayesian = createInitialBayesianState();
  const bayesianSeeds = buildCausalBayesianSeeds(journalEntries, symbol);
  let bayesianSeedCursor = 0;
  const signals: QuantSignal[] = [];
  const trades: BacktestTrade[] = [];

  const warmup = Math.max(45, settings.pivotLeft + settings.pivotRight + 16);
  const splitIdx = warmup + Math.floor((candles.length - warmup) * 0.6);

  let activeTrade: {
    signal: QuantSignal;
    targetPrice: number;
    currentStop: number;
    breakevenActive: boolean;
    partialTaken: boolean;
    realizedPartialR: number;
    entryBar: number;
    activeFactors: Record<FactorKey, boolean>;
    riskUsd: number;
    sampleSegment: 'IN_SAMPLE' | 'OUT_OF_SAMPLE';
  } | null = null;

  let lastSignalBar = -999;
  let lastSignalDir: 'TOP_SHORT' | 'BOTTOM_LONG' | null = null;
  let runningHighSinceSignal: number | null = null;
  let runningLowSinceSignal: number | null = null;
  let lastStopDir: 'TOP_SHORT' | 'BOTTOM_LONG' | null = null;
  let lastStopBar = -999;
  let equity = settings.accountBalance;
  let peakEquity = settings.accountBalance;
  const equityCurve: BacktestResult['equityCurve'] = [];

  if (candles.length > 0) {
    equityCurve.push({
      time: candles[Math.min(warmup, candles.length - 1)].time,
      equity,
      drawdownPct: 0,
      index: 0,
    });
  }

  const settleActiveTrade = (
    barTime: number,
    barIdx: number,
    rawExit: number,
    exitReason: BacktestTrade['exitReason'],
  ) => {
    if (!activeTrade) return;
    const {
      signal,
      targetPrice,
      currentStop,
      partialTaken,
      realizedPartialR,
      entryBar,
      activeFactors,
      riskUsd,
      sampleSegment,
    } = activeTrade;
    const isShort = signal.direction === 'TOP_SHORT';
    const directionMult = isShort ? -1 : 1;
    const grossMove = (rawExit - signal.entry) * directionMult;
    const remainingGrossR = signal.riskAmount > 0 ? grossMove / signal.riskAmount : 0;
    const grossR = partialTaken ? realizedPartialR + 0.5 * remainingGrossR : remainingGrossR;

    // Deduct spread/slippage + round-trip commission + conservative volatility-spike exit slippage
    const commissionPrice = signal.entry * (settings.commissionPct / 100);
    const exitSlippage = computeVolatilityExitSlippage(
      settings.spreadCost,
      atrPercentile[barIdx] ?? 50,
      exitReason,
    );
    const totalFrictionPrice = settings.spreadCost + commissionPrice + exitSlippage;
    const frictionR = signal.riskAmount > 0 ? totalFrictionPrice / signal.riskAmount : 0;
    const netR = Number((grossR - frictionR).toFixed(3));
    const pnlUsd = Number((netR * riskUsd).toFixed(2));
    equity = Number((equity + pnlUsd).toFixed(2));
    if (equity > peakEquity) peakEquity = equity;

    const ddPct = peakEquity > 0 ? Number((((peakEquity - equity) / peakEquity) * 100).toFixed(2)) : 0;

    trades.push({
      id: `tr-${trades.length + 1}`,
      signalId: signal.id,
      direction: signal.direction,
      pattern: signal.pattern,
      patternLabelAr: signal.patternLabelAr,
      patternLabelEn: signal.patternLabelEn,
      entryTime: signal.time,
      exitTime: barTime,
      entryPrice: signal.entry,
      exitPrice: roundPrice(rawExit, symbol),
      stopLoss: currentStop,
      targetPrice,
      exitReason,
      grossR: Number(grossR.toFixed(3)),
      netR,
      pnlUsd,
      equityAfter: equity,
      posterior: signal.posterior,
      sampleSegment,
      barsHeld: barIdx - entryBar,
    });

    equityCurve.push({
      time: barTime,
      equity,
      drawdownPct: ddPct,
      index: trades.length,
    });

    if (exitReason === 'SL') {
      lastStopDir = signal.direction;
      lastStopBar = barIdx;
    }

    // Update hierarchical Bayesian likelihoods STRICTLY AFTER trade resolves (pure scratch BE stays neutral)
    if (exitReason !== 'BE') {
      bayesian = updateBayesianState(
        bayesian,
        activeFactors,
        netR > 0,
        signal.direction,
        signal.regimeAtSignal,
      );
    }
    activeTrade = null;
  };

  let breakHead14 = 0;
  let breakHead4 = 0;
  let fvgHead = 0;
  let obHead = 0;

  for (let i = warmup; i < candles.length; i++) {
    const c = candles[i];
    if (runningHighSinceSignal !== null) runningHighSinceSignal = Math.max(runningHighSinceSignal, c.high);
    if (runningLowSinceSignal !== null) runningLowSinceSignal = Math.min(runningLowSinceSignal, c.low);

    // Strictly causal seeding from closed personal journal trades resolved prior to current bar
    while (
      bayesianSeedCursor < bayesianSeeds.length &&
      bayesianSeeds[bayesianSeedCursor].timeSec <= c.time
    ) {
      bayesian = applyCausalBayesianSeed(bayesian, bayesianSeeds[bayesianSeedCursor]);
      bayesianSeedCursor += 1;
    }

    // 1. Check active trade chronologically FIRST (conservative: SL wins ties!)
    if (activeTrade) {
      const {
        signal,
        targetPrice,
        currentStop,
        breakevenActive,
        partialTaken,
        entryBar,
      } = activeTrade;
      const isShort = signal.direction === 'TOP_SHORT';
      let exitReason: 'TP' | 'SL' | 'BE' | 'TP1+TP' | 'TP1+BE' | 'TP1+TO' | 'TIMEOUT' | null = null;
      let rawExit = c.close;

      const slHit = isShort ? c.high >= currentStop : c.low <= currentStop;
      const tp1Hit = isShort ? c.low <= signal.tp1 : c.high >= signal.tp1;
      const tpHit = isShort ? c.low <= targetPrice : c.high >= targetPrice;

      if (slHit) {
        exitReason = partialTaken ? 'TP1+BE' : breakevenActive ? 'BE' : 'SL';
        rawExit = currentStop;
      } else if (
        settings.usePartialTp &&
        settings.targetTp !== 'TP1' &&
        !partialTaken &&
        tp1Hit
      ) {
        // Smart Scale-Out: lock 50% at TP1 and move stop to true net-breakeven (spread + RT commission)
        const beOffset = (settings.spreadCost + signal.entry * (settings.commissionPct / 100)) * 1.05;
        activeTrade.partialTaken = true;
        activeTrade.realizedPartialR = 0.5 * signal.rr1;
        activeTrade.currentStop = isShort ? signal.entry - beOffset : signal.entry + beOffset;
        activeTrade.breakevenActive = true;
      } else if (tpHit) {
        exitReason = partialTaken ? 'TP1+TP' : 'TP';
        rawExit = targetPrice;
      } else if (i - entryBar >= profile.maxHoldBars) {
        exitReason = partialTaken ? 'TP1+TO' : 'TIMEOUT';
        rawExit = c.close;
      } else if (
        settings.useBreakeven &&
        settings.targetTp !== 'TP1' &&
        !partialTaken &&
        !breakevenActive &&
        signal.riskAmount > 0
      ) {
        // Ratchet stop to true net-breakeven (+friction cover) once price moves +0.95R in our favor
        const favorable = isShort ? signal.entry - c.low : c.high - signal.entry;
        if (favorable >= signal.riskAmount * 0.95) {
          const beOffset = (settings.spreadCost + signal.entry * (settings.commissionPct / 100)) * 1.05;
          activeTrade.currentStop = isShort ? signal.entry - beOffset : signal.entry + beOffset;
          activeTrade.breakevenActive = true;
        }
      }

      if (exitReason) {
        settleActiveTrade(c.time, i, rawExit, exitReason);
      }
    }

    // 2. Do not force-kill active trade early in high-precision mode; prevent micro-bar clustering
    if (settings.highPrecisionOnly && activeTrade) continue;
    if (i - lastSignalBar < profile.cooldownBars) continue;

    const localAtr = atr[i];
    const localRsi = rsi[i];
    if (localAtr === null || localRsi === null || localAtr <= 0) continue;

    // Strictly causal CHoCH check on [i-4..i] via monotonic cursor
    while (breakHead4 < breaks.length && i - breaks[breakHead4].index > 4) breakHead4++;
    let hasRecentBearChoch = false;
    let hasRecentBullChoch = false;
    for (let bi = breakHead4; bi < breaks.length; bi++) {
      const b = breaks[bi];
      if (b.index > i) break;
      if (b.kind === 'CHoCH') {
        if (b.direction === 'BEARISH') hasRecentBearChoch = true;
        else if (b.direction === 'BULLISH') hasRecentBullChoch = true;
        if (hasRecentBearChoch && hasRecentBullChoch) break;
      }
    }

    let trap = detectReversalTrapAtBar(candles, i, interval, swings, localAtr, localRsi, volRatio[i], {
      recentBearChoch: hasRecentBearChoch,
      recentBullChoch: hasRecentBullChoch,
    });
    const isSmallTf =
      interval === '1m' || interval === '5m' || interval === '15m' || interval === '30m';
    const isLargeTf = !isSmallTf;
    const dealingRange = computeDealingRange(candles, swings, i, profile.dealingLookback);
    const macroDealingRange = computeDealingRange(candles, swings, i, profile.majorLookback);

    // Causal Peak/Trough Heikin-Ashi Shift detector: catches clean structural Tops & Bottoms at range extremes
    if (!trap && settings.highPrecisionOnly) {
      const haBearFlip =
        haDir[i] === -1 && haDir[i - 1] === 1 && c.close < c.open && c.close < candles[i - 1].low;
      const haBullFlip =
        haDir[i] === 1 && haDir[i - 1] === -1 && c.close > c.open && c.close > candles[i - 1].high;
      const topFloor = isSmallTf ? 68 : 56;
      const botCeil = isSmallTf ? 32 : 44;

      if (haBearFlip && dealingRange.positionPct >= topFloor && hasRecentBearChoch) {
        let peak18 = -Infinity;
        let peakRecent = -Infinity;
        for (let k = Math.max(0, i - 18); k <= i; k++) {
          if (candles[k].high > peak18) peak18 = candles[k].high;
          if (k >= i - 6 && candles[k].high > peakRecent) peakRecent = candles[k].high;
        }
        if (peakRecent >= peak18 - localAtr * 0.35) {
          trap = {
            direction: 'TOP_SHORT',
            pattern: 'WYCKOFF_UTAD',
            labelAr: isSmallTf ? 'قمة كبرى انعكاسية' : 'قمة موضعية دقيقة',
            labelEn: isSmallTf ? 'Confirmed Macro Top Shift' : 'Confirmed Micro Top Shift',
            strength: 0.88,
            summaryAr: isSmallTf
              ? 'انعكاس قمة كبرى مؤكد عند الطرف العلوي للنطاق مع تحوّل الزخم وكسر هيكل CHoCH.'
              : 'انعكاس قمة موضعية دقيقة مع تحوّل الزخم وكسر هيكل CHoCH.',
            summaryEn: isSmallTf
              ? 'Confirmed major peak reversal at upper macro range extreme with momentum flip and CHoCH break.'
              : 'Confirmed local micro top shift with momentum flip and CHoCH break.',
            hasDivergence: localRsi >= 54,
          };
        }
      } else if (haBullFlip && dealingRange.positionPct <= botCeil && hasRecentBullChoch) {
        let trough18 = Infinity;
        let troughRecent = Infinity;
        for (let k = Math.max(0, i - 18); k <= i; k++) {
          if (candles[k].low < trough18) trough18 = candles[k].low;
          if (k >= i - 6 && candles[k].low < troughRecent) troughRecent = candles[k].low;
        }
        if (troughRecent <= trough18 + localAtr * 0.35) {
          trap = {
            direction: 'BOTTOM_LONG',
            pattern: 'WYCKOFF_SPRING',
            labelAr: isSmallTf ? 'قاع كبير انعكاسي' : 'قاع موضعي دقيق',
            labelEn: isSmallTf ? 'Confirmed Macro Bottom Shift' : 'Confirmed Micro Bottom Shift',
            strength: 0.88,
            summaryAr: isSmallTf
              ? 'انعكاس قاع كبير مؤكد عند الطرف السفلي للنطاق مع تحوّل الزخم وكسر هيكل CHoCH.'
              : 'انعكاس قاع موضعي دقيق مع تحوّل الزخم وكسر هيكل CHoCH.',
            summaryEn: isSmallTf
              ? 'Confirmed major trough reversal at lower macro range extreme with momentum flip and CHoCH break.'
              : 'Confirmed local micro bottom shift with momentum flip and CHoCH break.',
            hasDivergence: localRsi <= 46,
          };
        }
      }
    }
    if (!trap) continue;
    // Small TFs filter out internal stop-hunts unless positioned at Macro Peak/Trough; Large TFs keep micro stop-hunts!
    const macroDirPos =
      trap.direction === 'TOP_SHORT'
        ? macroDealingRange.positionPct
        : 100 - macroDealingRange.positionPct;
    if (
      settings.highPrecisionOnly &&
      isSmallTf &&
      macroDirPos < 70 &&
      (trap.pattern === 'STOP_HUNT_LONG' || trap.pattern === 'STOP_HUNT_SHORT')
    ) {
      continue;
    }

    // Enforce strict causal alternating sequence (Bottom -> Top -> Bottom)
    if (settings.highPrecisionOnly) {
      if (lastSignalDir === trap.direction) continue;
    } else if (activeTrade && activeTrade.signal.direction === trap.direction) {
      continue;
    }

    const isShort = trap.direction === 'TOP_SHORT';
    const markov = computeMarkovState(candles, ema21, ema50, atr, i);

    // Causal zone alignment check
    const inOptimalZone = isShort
      ? dealingRange.positionPct >= profile.rangeTopMin
      : dealingRange.positionPct <= profile.rangeBotMax;
    const inOte = isShort
      ? c.high >= dealingRange.oteShortLow
      : c.low <= dealingRange.oteLongHigh;

    // Causal unmitigated FVG or OB confluence nearby (monotonic sliding windows)
    while (fvgHead < fvgs.length && i - fvgs[fvgHead].startIndex > 85) fvgHead++;
    let nearFvg = false;
    const fvgDirNeeded = isShort ? 'BEARISH' : 'BULLISH';
    for (let fi = fvgHead; fi < fvgs.length; fi++) {
      const z = fvgs[fi];
      if (z.startIndex >= i - 1) break;
      if (z.mitigated && z.mitigatedIndex !== null && z.mitigatedIndex < i - 1) continue;
      if (z.direction !== fvgDirNeeded) continue;
      if (c.high >= z.bottom - localAtr * 0.5 && c.low <= z.top + localAtr * 0.5) {
        nearFvg = true;
        break;
      }
    }

    while (obHead < orderBlocks.length && i - orderBlocks[obHead].index > 95) obHead++;
    let nearOb = false;
    for (let oi = obHead; oi < orderBlocks.length; oi++) {
      const ob = orderBlocks[oi];
      if (ob.index >= i - 1) break;
      if (ob.mitigated && ob.mitigatedIndex !== null && ob.mitigatedIndex < i - 1) continue;
      if (ob.direction !== fvgDirNeeded) continue;
      if (c.high >= ob.bottom - localAtr * 0.45 && c.low <= ob.top + localAtr * 0.45) {
        nearOb = true;
        break;
      }
    }

    // Recent causal CHoCH confirmation
    while (breakHead14 < breaks.length && i - breaks[breakHead14].index > 14) breakHead14++;
    let recentChoch = false;
    for (let bi = breakHead14; bi < breaks.length; bi++) {
      const b = breaks[bi];
      if (b.index > i) break;
      if (b.kind === 'CHoCH' && b.direction === fvgDirNeeded) {
        recentChoch = true;
        break;
      }
    }

    const markovSupport =
      markov.reversalProbability >= 0.22 ||
      (isShort && markov.currentRegime === 'BEARISH') ||
      (!isShort && markov.currentRegime === 'BULLISH');

    const localZ = zScore[i] ?? 0;
    const localAtrPct = atrPercentile[i] ?? 50;
    const hasCvdDiv = detectCvdDivergence(candles, cvd, i, isShort);
    const hasZExhaustion = isShort ? localZ >= 1.4 : localZ <= -1.4;
    // Strictly causal closed higher-timeframe MTF alignment at bar timestamp c.time (never leak live future mtf)
    const barMtf = mtfResolver.atTime(c.time);
    const hasBarMtf = barMtf.timeframes.some((tf) => tf.available);
    const activeMtf = hasBarMtf ? barMtf : null;
    const mtfScore = activeMtf ? (isShort ? activeMtf.alignmentShort : activeMtf.alignmentLong) : 0;
    const hasMtfAlignment = activeMtf ? mtfScore >= 16 : false;

    const crossScale = crossResolver.evaluateAtSignal({
      barIndex: i,
      timeSec: c.time,
      direction: trap.direction,
      barHigh: c.high,
      barLow: c.low,
      barClose: c.close,
      localAtr,
    });

    const macroPos = isShort
      ? macroDealingRange.positionPct
      : 100 - macroDealingRange.positionPct;
    const zoneAlignedForTf = isSmallTf
      ? inOptimalZone && (macroPos >= 60 || crossScale.macroExtremeMatch)
      : inOptimalZone || inOte || crossScale.ltfMicroConfirm;

    const activeFactors: Record<FactorKey, boolean> = {
      zoneAlignment: zoneAlignedForTf,
      liquidityTrap: trap.strength >= 0.85,
      fvgObConfluence: nearFvg || nearOb,
      rsiDivergence: trap.hasDivergence,
      cvdDivergence: hasCvdDiv,
      exhaustionZScore: hasZExhaustion,
      mtfConfluence: hasMtfAlignment,
      chochConfirm: recentChoch,
      markovReversal: markovSupport,
      volumeExpansion: volRatio[i] >= 1.15,
    };

    const details: Record<FactorKey, { ar: string; en: string }> = {
      zoneAlignment: {
        ar: isSmallTf
          ? crossScale.macroExtremeMatch
            ? `ارتكاز قمة/قاع كبرى (${macroPos.toFixed(0)}%)`
            : `نطاق كلي ${macroPos.toFixed(0)}% · محلي ${dealingRange.positionPct.toFixed(0)}%`
          : crossScale.ltfMicroConfirm
            ? `تأكيد موضعي دقيق LTF (${dealingRange.positionPct.toFixed(0)}%)`
            : inOte
              ? `جيب OTE محلي (${dealingRange.positionPct.toFixed(0)}%)`
              : `النطاق المحلي ${dealingRange.positionPct.toFixed(0)}%`,
        en: isSmallTf
          ? crossScale.macroExtremeMatch
            ? `Macro Peak/Trough anchor (${macroPos.toFixed(0)}%)`
            : `Macro ${macroPos.toFixed(0)}% · Local ${dealingRange.positionPct.toFixed(0)}%`
          : crossScale.ltfMicroConfirm
            ? `LTF micro precision confirm (${dealingRange.positionPct.toFixed(0)}%)`
            : inOte
              ? `Local OTE pocket (${dealingRange.positionPct.toFixed(0)}%)`
              : `Local range ${dealingRange.positionPct.toFixed(0)}%`,
      },
      liquidityTrap: {
        ar: trap.labelAr,
        en: trap.labelEn,
      },
      fvgObConfluence: {
        ar: nearOb && nearFvg ? 'تطابق FVG + Order Block' : nearOb ? 'ارتكاز على Order Block' : nearFvg ? 'تغطية فراغ FVG' : 'خارج منطقة FVG/OB',
        en: nearOb && nearFvg ? 'FVG + Order Block overlap' : nearOb ? 'Order Block reaction' : nearFvg ? 'FVG mitigation' : 'No FVG/OB overlap',
      },
      rsiDivergence: {
        ar: trap.hasDivergence ? `دايفرجنس RSI (${localRsi.toFixed(1)})` : `RSI محايد (${localRsi.toFixed(1)})`,
        en: trap.hasDivergence ? `RSI divergence (${localRsi.toFixed(1)})` : `Neutral RSI (${localRsi.toFixed(1)})`,
      },
      cvdDivergence: {
        ar: hasCvdDiv ? 'امتصاص / دايفرجنس دلتا CVD' : 'تدفق دلتا موافق للسعر',
        en: hasCvdDiv ? 'CVD absorption / divergence' : 'CVD aligned with price',
      },
      exhaustionZScore: {
        ar: hasZExhaustion ? `تمدد إحصائي Z = ${localZ >= 0 ? '+' : ''}${localZ.toFixed(2)}` : `Z-Score طبيعي (${localZ.toFixed(2)})`,
        en: hasZExhaustion ? `Exhaustion stretch Z = ${localZ >= 0 ? '+' : ''}${localZ.toFixed(2)}` : `Normal Z-Score (${localZ.toFixed(2)})`,
      },
      mtfConfluence: {
        ar: activeMtf
          ? (hasMtfAlignment ? `توافق الفريمات الأعلى (${mtfScore >= 0 ? '+' : ''}${mtfScore})` : `فريمات أعلى غير داعمة (${mtfScore >= 0 ? '+' : ''}${mtfScore})`)
          : 'دون بيانات فريم أعلى',
        en: activeMtf
          ? (hasMtfAlignment ? `HTF confluence aligned (${mtfScore >= 0 ? '+' : ''}${mtfScore})` : `HTF neutral/headwind (${mtfScore >= 0 ? '+' : ''}${mtfScore})`)
          : 'No HTF context',
      },
      chochConfirm: {
        ar: recentChoch ? 'تأكيد تغير هيكل CHoCH' : 'قبل كسر الهيكل',
        en: recentChoch ? 'Recent CHoCH shift' : 'Pre-CHoCH anticipation',
      },
      markovReversal: {
        ar: `احتمال تغير النظام ${(markov.reversalProbability * 100).toFixed(0)}%`,
        en: `Regime flip odds ${(markov.reversalProbability * 100).toFixed(0)}%`,
      },
      volumeExpansion: {
        ar: `حجم التداول ${volRatio[i].toFixed(2)}× المتوسط`,
        en: `Volume ${volRatio[i].toFixed(2)}× average`,
      },
    };

    const scoredRaw = scoreBayesianPosterior(
      bayesian,
      activeFactors,
      details,
      trap.direction,
      markov.currentRegime,
    );
    const tfSpecShift = isSmallTf
      ? crossScale.macroExtremeMatch || macroPos >= 74
        ? 3.2
        : macroPos >= 60
          ? 1.0
          : -4.5
      : crossScale.ltfMicroConfirm
        ? 3.2
        : nearOb || nearFvg || recentChoch
          ? 1.4
          : 0;
    const crossPosteriorShift =
      Math.max(-4.5, Math.min(6.5, crossScale.crossScaleScore * 0.08)) + tfSpecShift;
    const scored = {
      ...scoredRaw,
      posterior: Number(Math.max(5, Math.min(95, scoredRaw.posterior + crossPosteriorShift)).toFixed(1)),
    };
    const confluenceCount = Object.values(activeFactors).filter(Boolean).length;

    // Dynamic post-stop cooldown: avoid repeatedly catching the same knife
    if (settings.highPrecisionOnly && lastStopDir === trap.direction && i - lastStopBar < profile.stopCooldownBars) continue;

    const barSpan = Math.max(0.0001, c.high - c.low);
    const closeStrength = isShort
      ? Number(((c.high - c.close) / barSpan).toFixed(2))
      : Number(((c.close - c.low) / barSpan).toFixed(2));

    const localAdx = adx[i] ?? 20;
    const prevAdx = i >= 2 ? (adx[i - 2] ?? localAdx) : localAdx;
    const adxRollingOver = localAdx >= 22 && localAdx < prevAdx;
    void plusDI;
    void minusDI;

    const e21 = ema21[i];
    const e50 = ema50[i];
    const e200 = ema200[i];

    // Structural Stop Loss anchored behind the actual swept liquidity Top/Bottom (12-bar for multi-bar stop hunts)
    const entry = roundPrice(c.close, symbol);
    const frictionPrice = settings.spreadCost + entry * (settings.commissionPct / 100);
    const stopLookback =
      trap.pattern === 'STOP_HUNT_SHORT' || trap.pattern === 'STOP_HUNT_LONG' ? 12 : 6;
    let sweepExtreme = isShort ? c.high : c.low;
    for (let k = Math.max(0, i - stopLookback); k < i; k++) {
      sweepExtreme = isShort ? Math.max(sweepExtreme, candles[k].high) : Math.min(sweepExtreme, candles[k].low);
    }
    const rawStop = isShort
      ? sweepExtreme + localAtr * settings.atrStopBuffer
      : sweepExtreme - localAtr * settings.atrStopBuffer;
    const minRisk = localAtr * profile.atrMinMult;
    const maxRisk = localAtr * 3.8;
    const unclampedRisk = Math.abs(rawStop - entry);
    const riskAmount = Math.min(maxRisk, Math.max(minRisk, unclampedRisk));
    const stopLoss = roundPrice(isShort ? entry + riskAmount : entry - riskAmount, symbol);

    const isMicroTf = interval === '1m' || interval === '5m';
    const minAnchorSwing = localAtr * (isMicroTf ? 1.1 : 0.88);
    if (settings.highPrecisionOnly && lastSignalDir) {
      if (
        isShort &&
        lastSignalDir === 'BOTTOM_LONG' &&
        runningLowSinceSignal !== null &&
        c.high < runningLowSinceSignal + minAnchorSwing
      ) {
        continue;
      }
      if (
        !isShort &&
        lastSignalDir === 'TOP_SHORT' &&
        runningHighSinceSignal !== null &&
        c.low > runningHighSinceSignal - minAnchorSwing
      ) {
        continue;
      }
    }

    // Require minimum Bayesian posterior AND high-precision confluence gates
    const effectiveMinPosterior = activeMtf
      ? Math.max(settings.highPrecisionOnly ? 46 : 48, settings.minPosterior - 4)
      : Math.max(settings.highPrecisionOnly ? 44 : 45, settings.minPosterior - 6);
    if (scored.posterior < effectiveMinPosterior || localAtrPct < profile.atrPctMin) continue;

    if (settings.highPrecisionOnly) {
      // 0a. Flash-news / blowoff volatility spike shield (avoid wide-spread whipsaw entries)
      if (barSpan > localAtr * 3.1 && localAtrPct > 94) continue;

      // 0b. Timeframe-Calibrated Friction-to-Risk Gate (scales slippage buffer during elevated volatility)
      const effectiveFrictionPrice = frictionPrice * (localAtrPct > 85 ? 1.35 : 1.0);
      const estFrictionR = riskAmount > 0 ? effectiveFrictionPrice / riskAmount : 1;
      if (estFrictionR > profile.maxFrictionR) continue;

      // 1. Directional Reversal Close & Candle Body Rejection Strength
      const directionalCandle = isShort ? c.close < c.open : c.close > c.open;
      if (!directionalCandle) continue;
      if (closeStrength < (isMicroTf ? 0.54 : 0.52)) continue;
      if (confluenceCount < 3) continue;

      // 2. Dual-Timeframe Specialized Precision Filter:
      //    - Small TFs (1m..30m): Strictly demand Major/Macro Peak & Trough Anchors (blocks mid-range noise)
      //    - Large TFs (1h..1w): Allow tactical Micro Precision reversals & local OB/FVG/LTF-confirmed entries
      const drPos = isShort ? dealingRange.positionPct : 100 - dealingRange.positionPct;
      const alignedZ = isShort ? localZ : -localZ;
      const e21Aligned = e21 !== null && e50 !== null ? (isShort ? e21 < e50 : e21 > e50) : false;
      const e200Aligned =
        e50 !== null && e200 !== null ? (isShort ? e50 < e200 : e50 > e200) : e21Aligned;

      if (isSmallTf) {
        const macroAnchored =
          crossScale.macroExtremeMatch || macroPos >= 60 || drPos >= 72;
        if (!macroAnchored) continue;
      }

      const strongHtfHeadwind = Boolean(activeMtf) && mtfScore <= -28;
      const overwhelmingReversal =
        recentChoch && trap.hasDivergence && drPos >= 76 && crossScale.hawkesExhaustion >= 0.35;

      const trendPullbackSetup =
        ((e21Aligned && e200Aligned && drPos >= (isSmallTf ? 56 : 42) && (!activeMtf || mtfScore >= -5)) ||
          (e21Aligned && drPos >= (isSmallTf ? 60 : 48) && (!activeMtf || mtfScore >= 2))) &&
        localAdx >= profile.minAdx;

      const exhaustionReversalSetup =
        (!strongHtfHeadwind || overwhelmingReversal) &&
        drPos >= (isSmallTf ? (isMicroTf ? 70 : 68) : 60) &&
        closeStrength >= (isMicroTf ? 0.56 : 0.53) &&
        (localAdx < 33 || adxRollingOver || recentChoch) &&
        ((alignedZ >= 0.9 &&
          (trap.hasDivergence ||
            hasCvdDiv ||
            crossScale.hawkesExhaustion >= 0.25 ||
            closeStrength >= 0.6)) ||
          (crossScale.hawkesExhaustion >= 0.32 && alignedZ >= 0.5) ||
          (trap.hasDivergence && drPos >= 70 && (!activeMtf || mtfScore >= -6)) ||
          (Boolean(activeMtf) && mtfScore >= 22 && drPos >= 65) ||
          (recentChoch && drPos >= 66 && alignedZ >= 0.45));

      const microPrecisionSetup =
        isLargeTf &&
        (!strongHtfHeadwind || overwhelmingReversal) &&
        drPos >= 50 &&
        closeStrength >= 0.52 &&
        (crossScale.ltfMicroConfirm ||
          ((nearOb || nearFvg) && (recentChoch || trap.strength >= 0.85)) ||
          (alignedZ >= 0.65 && (trap.hasDivergence || hasCvdDiv)));

      if (!trendPullbackSetup && !exhaustionReversalSetup && !microPrecisionSetup) continue;
    } else if (confluenceCount < 3) {
      continue;
    }

    // Smart Liquidity-Aware TP1 (Equilibrium 1.00R..1.30R) + Dynamic TP2/TP3 anchored before opposing pools
    const eqMove = isShort ? entry - dealingRange.equilibrium : dealingRange.equilibrium - entry;
    const eqR = riskAmount > 0 ? eqMove / riskAmount : 1.1;
    const tp1R = Number(Math.max(1.0, Math.min(1.3, eqR > 0.7 ? eqR : 1.1)).toFixed(2));

    const causalKeyLvls = computeKeyLevels(candles, i);
    const opposingObs = orderBlocks
      .filter(
        (ob) =>
          ob.index < i - 1 &&
          i - ob.index <= 160 &&
          (!ob.mitigated || (ob.mitigatedIndex !== null && ob.mitigatedIndex >= i - 1)) &&
          ob.direction !== fvgDirNeeded,
      )
      .map((ob) => (isShort ? ob.top : ob.bottom));
    const opposingRawLevels = [
      ...(isShort
        ? [causalKeyLvls.pdl, causalKeyLvls.pwl, dealingRange.anchorLow]
        : [causalKeyLvls.pdh, causalKeyLvls.pwh, dealingRange.anchorHigh]),
      ...opposingObs,
    ].filter((lvl): lvl is number => lvl !== null && Number.isFinite(lvl));

    const opposingRs = opposingRawLevels
      .map((lvl) => (riskAmount > 0 ? ((isShort ? entry - lvl : lvl - entry) - localAtr * 0.1) / riskAmount : 0))
      .filter((r) => r >= 1.45 && r <= 3.6)
      .sort((a, b) => a - b);

    const tp2Match = opposingRs.find((r) => r >= 1.45 && r <= 2.35);
    const tp2R = Number((tp2Match ?? 1.9).toFixed(2));
    const tp3Min = Math.max(tp2R + 0.65, 2.35);
    const tp3Match = opposingRs.find((r) => r >= tp3Min && r <= 3.6);
    const tp3R = Number((tp3Match ?? Math.max(3.0, tp3Min)).toFixed(2));

    const tp1 = roundPrice(isShort ? entry - riskAmount * tp1R : entry + riskAmount * tp1R, symbol);
    const tp2 = roundPrice(isShort ? entry - riskAmount * tp2R : entry + riskAmount * tp2R, symbol);
    const tp3 = roundPrice(isShort ? entry - riskAmount * tp3R : entry + riskAmount * tp3R, symbol);
    const grade = gradeSignal(
      scored.posterior,
      confluenceCount,
      mtfScore,
      Math.abs(localZ),
      isShort,
      dealingRange.positionPct,
      crossScale.crossScaleScore,
    );

    const signal: QuantSignal = {
      id: `sig-${symbol}-${interval}-${c.time}`,
      symbol,
      interval,
      barIndex: i,
      time: c.time,
      direction: trap.direction,
      pattern: trap.pattern,
      patternLabelAr: trap.labelAr,
      patternLabelEn: trap.labelEn,
      entry,
      stopLoss,
      tp1,
      tp2,
      tp3,
      riskAmount: roundPrice(riskAmount, symbol),
      rr1: tp1R,
      rr2: tp2R,
      rr3: tp3R,
      posterior: scored.posterior,
      priorUsed: scored.priorUsed,
      confluenceCount,
      maxConfluences: 10,
      grade,
      mtfScore,
      zScore: localZ,
      rsiAtSignal: Number(localRsi.toFixed(1)),
      adxAtSignal: localAdx,
      adxRollingOver,
      closeStrength,
      volRatioAtSignal: Number(volRatio[i].toFixed(2)),
      atrPctRank: localAtrPct,
      analog: null,
      factors: scored.contributions,
      regimeAtSignal: markov.currentRegime,
      rangePositionPct: Number(dealingRange.positionPct.toFixed(1)),
      atrAtSignal: roundPrice(localAtr, symbol),
      summaryAr: trap.summaryAr,
      summaryEn: trap.summaryEn,
      isForming:
        i === candles.length - 1 &&
        isCandleStillForming(c.time, interval),
      crossScale,
    };

    // Unify displayed 0..100 confluence score with actual trade-entry gating in high-precision mode
    if (settings.highPrecisionOnly) {
      const quantCheck = computeQuantitativeScore(signal, {
        volumeAvailable: c.volume > 0 && volRatio[i] > 0,
      });
      if (quantCheck.totalScore < 52) continue;
    }

    signals.push(signal);
    lastSignalBar = i;
    lastSignalDir = trap.direction;
    runningHighSinceSignal = Math.max(c.high, candles[Math.max(0, i - 1)].high);
    runningLowSinceSignal = Math.min(c.low, candles[Math.max(0, i - 1)].low);

    // Open simulated trade if no trade is currently open
    if (!activeTrade) {
      const targetPrice =
        settings.targetTp === 'TP1' ? tp1 : settings.targetTp === 'TP3' ? tp3 : tp2;
      const riskUsd = equity * (settings.riskPerTradePct / 100);
      activeTrade = {
        signal,
        targetPrice,
        currentStop: stopLoss,
        breakevenActive: false,
        partialTaken: false,
        realizedPartialR: 0,
        entryBar: i,
        activeFactors,
        riskUsd,
        sampleSegment: i < splitIdx ? 'IN_SAMPLE' : 'OUT_OF_SAMPLE',
      };
    }
  }

  // Final snapshot reflects current latest bar
  const lastIdx = Math.max(0, candles.length - 1);
  const dealingRange =
    candles.length > 0
      ? computeDealingRange(candles, swings, lastIdx, profile.dealingLookback)
      : {
          anchorHigh: 0,
          anchorLow: 0,
          anchorHighTime: 0,
          anchorLowTime: 0,
          equilibrium: 0,
          oteShortLow: 0,
          oteShortHigh: 0,
          oteLongHigh: 0,
          oteLongLow: 0,
          positionPct: 50,
          zone: 'EQUILIBRIUM' as const,
        };
  const markov = computeMarkovState(candles, ema21, ema50, atr, lastIdx);

  // Compute pattern stats
  const patternMap = new Map<TrapPattern, PatternStats>();
  for (const t of trades) {
    const existing = patternMap.get(t.pattern) ?? {
      pattern: t.pattern,
      labelAr: t.patternLabelAr,
      labelEn: t.patternLabelEn,
      trades: 0,
      wins: 0,
      winRatePct: 0,
      netR: 0,
    };
    existing.trades += 1;
    if (t.netR > 0) existing.wins += 1;
    existing.netR = Number((existing.netR + t.netR).toFixed(2));
    existing.winRatePct = Number(((existing.wins / existing.trades) * 100).toFixed(1));
    patternMap.set(t.pattern, existing);
  }

  const inSampleTrades = trades.filter((t) => t.sampleSegment === 'IN_SAMPLE');
  const outSampleTrades = trades.filter((t) => t.sampleSegment === 'OUT_OF_SAMPLE');
  const monteCarlo = runMonteCarloSimulation(
    trades,
    settings.accountBalance,
    settings.riskPerTradePct,
    400,
  );

  // Attach strictly causal k-NN Historical Analog statistics to each signal
  const resolvedBySignalId = new Map<string, BacktestTrade>();
  for (const t of trades) {
    resolvedBySignalId.set(t.signalId, t);
  }
  for (let idx = 0; idx < signals.length; idx++) {
    signals[idx].analog = findHistoricalAnalogs(
      signals[idx],
      signals.slice(0, idx),
      resolvedBySignalId,
      8,
    );
  }

  let crossScaleLatest: AnalysisSnapshot['crossScaleLatest'] = null;
  if (candles.length >= 25) {
    const lastBar = candles[lastIdx];
    const lastAtrVal = atr[lastIdx] ?? Math.max(0.5, lastBar.high - lastBar.low);
    crossScaleLatest = crossResolver.evaluateAtSignal({
      barIndex: lastIdx,
      timeSec: lastBar.time,
      direction: dealingRange.positionPct >= 50 ? 'TOP_SHORT' : 'BOTTOM_LONG',
      barHigh: lastBar.high,
      barLow: lastBar.low,
      barClose: lastBar.close,
      localAtr: lastAtrVal,
    });
  }

  const sniper = computeSniperScanState({
    interval,
    candles,
    rsi,
    atr,
    zScore,
  });

  const keyLevels =
    candles.length > 0 ? computeKeyLevels(candles, lastIdx) : { pdh: null, pdl: null, pwh: null, pwl: null };

  const futureTraps =
    candles.length > 0
      ? computeFutureTraps({
          interval,
          candles,
          swings,
          fvgs,
          orderBlocks,
          breaks,
          keyLevels,
          dealingRange,
          atr,
          rsi,
          zScore,
          crossScaleLatest,
          hawkesTopExhaustion: candles.length >= 25 ? physics.hawkesTopExhaustion[lastIdx] : null,
          hawkesBotExhaustion: candles.length >= 25 ? physics.hawkesBotExhaustion[lastIdx] : null,
        })
      : null;

  const snapshot: AnalysisSnapshot = {
    symbol,
    interval,
    candles,
    swings,
    breaks,
    fvgs,
    orderBlocks,
    dealingRange,
    markov,
    bayesianState: bayesian,
    signals,
    ema21,
    ema50,
    ema200,
    rsi,
    atr,
    adx,
    zScore,
    atrPercentile,
    barDelta,
    cvd,
    mtf: mtf ?? (mtfResolver.latest.timeframes.some((tf) => tf.available) ? mtfResolver.latest : null),
    keyLevels,
    crossScaleLatest,
    sniper,
    futureTraps,
  };

  const inSampleNetPnl = inSampleTrades.reduce((sum, t) => sum + t.pnlUsd, 0);
  const outOfSampleStartBalance = Math.max(
    1,
    Number((settings.accountBalance + inSampleNetPnl).toFixed(2)),
  );

  const backtest: BacktestResult = {
    id: `bt-${symbol}-${interval}-${Date.now()}`,
    createdAt: new Date().toISOString(),
    symbol,
    interval,
    candleCount: candles.length,
    settings,
    metrics: computeMetricsFromTrades(trades, settings.accountBalance),
    inSample: computeMetricsFromTrades(inSampleTrades, settings.accountBalance),
    outOfSample: computeMetricsFromTrades(outSampleTrades, outOfSampleStartBalance),
    trades: [...trades].reverse(),
    equityCurve,
    monteCarlo,
    patternStats: Array.from(patternMap.values()).sort((a, b) => b.netR - a.netR),
    bayesianFinal: bayesian,
  };

  return { snapshot, backtest };
}
