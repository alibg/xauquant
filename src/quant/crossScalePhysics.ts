/**
 * Cross-Scale Stochastic Physics & Bidirectional Top/Bottom Resonance Engine
 *
 * Implements five strictly causal mathematical modules:
 *   1. Multi-Scale Fractal Hurst Exponent H (Rescaled Range R/S over n in {8, 16, 32})
 *   2. Ornstein-Uhlenbeck (OU) Elastic Mean-Reversion Calibration (theta, mu, half-life tau, Z_OU)
 *   3. Volume-Synchronized Toxicity (VPIN via Bulk Volume Classification)
 *   4. Bivariate Self-Exciting Hawkes Exhaustion Intensity (lambda_buy, lambda_sell decay)
 *   5. LPPLS-Inspired Super-Exponential Acceleration & Oscillation Curvature (kappa)
 *
 * Bidirectional Cross-Scale Coupling:
 *   - MACRO -> MICRO: Projects 4H / 1D Major Tops & Bottoms, PDH/PDL, PWH/PWL, and
 *     unmitigated macro OB/FVG liquidity walls down onto 1m / 5m / 15m sniper executions.
 *   - MICRO -> MACRO: Inspects closed 5m / 15m microstructure inside 1H / 4H / 1D bars
 *     for LTF liquidity sweeps, LTF CHoCH breaks, and Hawkes/delta absorption shifts.
 */

import { computeATR, computeDealingRange, computeKeyLevels, computeRSI } from './indicators';
import { intervalSeconds, resampleCandles } from './mtf';
import { detectCausalSwings, detectFVGs, detectOrderBlocks, detectStructureBreaks } from './structure';
import type {
  Candle,
  CrossScaleTelemetry,
  FVGZone,
  OrderBlock,
  SignalDirection,
  StructureBreak,
  SwingPoint,
  Timeframe,
} from './types';

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(lo, Math.min(hi, v));
}

// Fast normal CDF approximation Phi(z) for Bulk Volume Classification
function normalCdfApprox(z: number): number {
  const cz = clamp(z, -6, 6);
  return 1 / (1 + Math.exp(-1.702 * cz));
}

export interface PhysicsSeries {
  hurst: Float64Array;
  ouZScore: Float64Array;
  ouHalfLife: Float64Array;
  vpin: Float64Array;
  hawkesTopExhaustion: Float64Array;
  hawkesBotExhaustion: Float64Array;
  lpplCurvature: Float64Array;
}

/**
 * Computes all causal stochastic physics arrays over [0..n-1] in ~1-2ms.
 */
export function computePhysicsSeries(
  candles: Candle[],
  atr: Array<number | null>,
): PhysicsSeries {
  const n = candles.length;
  const hurst = new Float64Array(n).fill(0.5);
  const ouZScore = new Float64Array(n).fill(0);
  const ouHalfLife = new Float64Array(n).fill(24);
  const vpin = new Float64Array(n).fill(0.35);
  const hawkesTopExhaustion = new Float64Array(n).fill(0);
  const hawkesBotExhaustion = new Float64Array(n).fill(0);
  const lpplCurvature = new Float64Array(n).fill(0);

  if (n < 12) {
    return {
      hurst,
      ouZScore,
      ouHalfLife,
      vpin,
      hawkesTopExhaustion,
      hawkesBotExhaustion,
      lpplCurvature,
    };
  }

  // 1. Precompute log returns & log prices
  const logClose = new Float64Array(n);
  const logRet = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const safeClose = Math.max(1e-6, candles[i].close);
    logClose[i] = Math.log(safeClose);
    logRet[i] = i > 0 ? logClose[i] - logClose[i - 1] : 0;
  }

  // 2. Multi-Scale Fractal Hurst Exponent H (R/S regression over scales 8, 16, 32)
  const scales = [8, 16, 32];
  const logScales = scales.map((s) => Math.log(s));
  const meanLogS = (logScales[0] + logScales[1] + logScales[2]) / 3;
  let denomLogS = 0;
  for (let k = 0; k < 3; k++) {
    const d = logScales[k] - meanLogS;
    denomLogS += d * d;
  }

  const rsLogs = new Float64Array(3);
  for (let i = 34; i < n; i++) {
    let validScales = 0;
    for (let sIdx = 0; sIdx < 3; sIdx++) {
      const len = scales[sIdx];
      const start = i - len + 1;
      let meanR = 0;
      for (let j = start; j <= i; j++) meanR += logRet[j];
      meanR /= len;

      let cum = 0;
      let minCum = 0;
      let maxCum = 0;
      let varSum = 0;
      for (let j = start; j <= i; j++) {
        const diff = logRet[j] - meanR;
        cum += diff;
        if (cum < minCum) minCum = cum;
        if (cum > maxCum) maxCum = cum;
        varSum += diff * diff;
      }
      const range = maxCum - minCum;
      const std = Math.sqrt(varSum / len);
      if (std > 1e-9 && range > 1e-9) {
        rsLogs[sIdx] = Math.log(range / std);
        validScales += 1;
      } else {
        rsLogs[sIdx] = Math.log(Math.sqrt(len));
      }
    }
    if (validScales >= 2 && denomLogS > 0) {
      const meanRs = (rsLogs[0] + rsLogs[1] + rsLogs[2]) / 3;
      let num = 0;
      for (let k = 0; k < 3; k++) {
        num += (logScales[k] - meanLogS) * (rsLogs[k] - meanRs);
      }
      hurst[i] = clamp(num / denomLogS, 0.18, 0.85);
    }
  }

  // 3. Ornstein-Uhlenbeck (OU) AR(1) Rolling Calibration (O(1) sliding window W = 40)
  const ouWin = 40;
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;
  let sumYY = 0;

  for (let i = 1; i < n; i++) {
    const x = logClose[i - 1];
    const y = logClose[i];
    sumX += x;
    sumY += y;
    sumXX += x * x;
    sumXY += x * y;
    sumYY += y * y;

    if (i > ouWin) {
      const ox = logClose[i - ouWin - 1];
      const oy = logClose[i - ouWin];
      sumX -= ox;
      sumY -= oy;
      sumXX -= ox * ox;
      sumXY -= ox * oy;
      sumYY -= oy * oy;
    }

    const cnt = Math.min(i, ouWin);
    if (cnt >= 20) {
      const mx = sumX / cnt;
      const my = sumY / cnt;
      const sxx = sumXX - cnt * mx * mx;
      const sxy = sumXY - cnt * mx * my;
      const syy = sumYY - cnt * my * my;
      if (sxx > 1e-12) {
        const b = clamp(sxy / sxx, 0.55, 0.996);
        const a = my - b * mx;
        const theta = -Math.log(b);
        const hl = theta > 1e-4 ? Math.log(2) / theta : 99;
        const mu = Math.abs(1 - b) > 1e-5 ? a / (1 - b) : my;

        const sse = Math.max(0, syy - 2 * a * sumY - 2 * b * sumXY + cnt * a * a + 2 * a * b * sumX + b * b * sumXX);
        const residVar = sse / Math.max(1, cnt - 2);
        const sigmaEq = Math.sqrt(Math.max(1e-12, residVar / Math.max(0.02, 1 - b * b)));
        const z = (y - mu) / sigmaEq;

        ouHalfLife[i] = clamp(hl, 1, 99);
        ouZScore[i] = clamp(z, -5, 5);
      }
    }
  }

  // 4. Bulk Volume Classification (BVC) + Rolling VPIN Toxicity + Bivariate Hawkes Exhaustion
  let retVarEma = 1e-6;
  let volEma = 0;
  const imbWin = 14;
  const imbHist = new Float64Array(n);
  const volHist = new Float64Array(n);
  let sumAbsImb = 0;
  let sumVol = 0;

  let lambdaBuy = 0.25;
  let lambdaSell = 0.25;
  let peakBuy = 0.25;
  let peakSell = 0.25;
  const hawkesMu = 0.22;
  const hawkesDecay = Math.exp(-0.28); // half-life ~2.5 bars
  const hawkesAlpha = 0.65;

  for (let i = 1; i < n; i++) {
    const c = candles[i];
    const r = logRet[i];
    retVarEma = 0.92 * retVarEma + 0.08 * r * r;
    const sigmaR = Math.sqrt(Math.max(1e-9, retVarEma));

    const v = c.volume > 0 ? c.volume : Math.max(1, c.high - c.low);
    volEma = volEma <= 0 ? v : 0.92 * volEma + 0.08 * v;
    const vRatio = v / Math.max(1e-9, volEma);

    const buyFrac = normalCdfApprox(r / sigmaR);
    const vBuy = v * buyFrac;
    const vSell = v * (1 - buyFrac);
    const absImb = Math.abs(vBuy - vSell);

    imbHist[i] = absImb;
    volHist[i] = v;
    sumAbsImb += absImb;
    sumVol += v;
    if (i > imbWin) {
      sumAbsImb -= imbHist[i - imbWin];
      sumVol -= volHist[i - imbWin];
    }
    if (i >= 10 && sumVol > 0) {
      vpin[i] = clamp(sumAbsImb / sumVol, 0.05, 0.98);
    }

    // Bivariate Hawkes shock impulses (close location + displacement weighted by volume effort)
    const span = Math.max(1e-6, c.high - c.low);
    const clv = ((c.close - c.low) - (c.high - c.close)) / span;
    const shockScale = clamp(Math.log1p(vRatio) * 0.75, 0.25, 2.2);
    const buyShock = Math.max(0, r / sigmaR) * 0.6 * shockScale + Math.max(0, clv) * 0.45 * shockScale;
    const sellShock = Math.max(0, -r / sigmaR) * 0.6 * shockScale + Math.max(0, -clv) * 0.45 * shockScale;

    lambdaBuy = hawkesMu + hawkesDecay * (lambdaBuy - hawkesMu) + hawkesAlpha * buyShock;
    lambdaSell = hawkesMu + hawkesDecay * (lambdaSell - hawkesMu) + hawkesAlpha * sellShock;

    peakBuy = Math.max(lambdaBuy, 0.88 * peakBuy);
    peakSell = Math.max(lambdaSell, 0.88 * peakSell);

    // Exhaustion = prior buying intensity peaked strongly, now decelerating while sell pressure surges (Top)
    const buyDecayRatio = peakBuy > 0.75 ? clamp((peakBuy - lambdaBuy) / peakBuy, 0, 1) : 0;
    const sellCounterPickup = clamp((lambdaSell - hawkesMu) / 1.4, 0, 1);
    hawkesTopExhaustion[i] = clamp(0.62 * buyDecayRatio + 0.38 * sellCounterPickup * (buyDecayRatio > 0.08 ? 1 : 0.3), 0, 1);

    // Symmetric Capitulation Bottom Exhaustion = sell intensity peaked and decays as buy absorption surges
    const sellDecayRatio = peakSell > 0.75 ? clamp((peakSell - lambdaSell) / peakSell, 0, 1) : 0;
    const buyCounterPickup = clamp((lambdaBuy - hawkesMu) / 1.4, 0, 1);
    hawkesBotExhaustion[i] = clamp(0.62 * sellDecayRatio + 0.38 * buyCounterPickup * (sellDecayRatio > 0.08 ? 1 : 0.3), 0, 1);

    // 5. LPPLS-Inspired Super-Exponential Acceleration Curvature (second derivative of log-price)
    if (i >= 14) {
      const localAtr = Math.max(1e-6, atr[i] ?? (c.high - c.low));
      const atrLog = localAtr / Math.max(1e-6, c.close);
      const slopeFast = (logClose[i] - logClose[i - 4]) / 4;
      const slopeSlow = (logClose[i - 4] - logClose[i - 12]) / 8;
      const accel = (slopeFast - slopeSlow) / Math.max(1e-6, atrLog);
      // Contracting range check (oscillation tightening near critical point t_c)
      const rRecent = Math.abs(candles[i].high - candles[i].low);
      const rPrev = Math.abs(candles[i - 3].high - candles[i - 3].low);
      const oscTight = rPrev > 0 && rRecent < rPrev * 1.1 ? 1.12 : 1.0;
      lpplCurvature[i] = clamp(accel * oscTight * 1.4, -3, 3);
    }
  }

  return {
    hurst,
    ouZScore,
    ouHalfLife,
    vpin,
    hawkesTopExhaustion,
    hawkesBotExhaustion,
    lpplCurvature,
  };
}

// ============================================================================
// Bidirectional Cross-Scale Resolvers (Strictly Causal, Zero Look-Ahead)
// ============================================================================

interface MacroPrecomputed {
  interval: Timeframe;
  bucketSec: number;
  candles: Candle[];
  atr: Array<number | null>;
  swings: SwingPoint[];
  fvgs: FVGZone[];
  obs: OrderBlock[];
}

interface MicroPrecomputed {
  interval: Timeframe;
  bucketSec: number;
  candles: Candle[];
  atr: Array<number | null>;
  swings: SwingPoint[];
  breaks: StructureBreak[];
  physics: PhysicsSeries;
}

export interface MacroExtremeHit {
  matched: boolean;
  label: string | null;
  scoreBoost: number; // -20..+45
}

export interface MicroConfirmHit {
  confirmed: boolean;
  microSweep: boolean;
  microChoch: boolean;
  microExhaustion: boolean;
  scoreBoost: number; // -20..+45
}

export interface CrossScaleResolver {
  evaluateAtSignal: (params: {
    barIndex: number;
    timeSec: number;
    direction: SignalDirection;
    barHigh: number;
    barLow: number;
    barClose: number;
    localAtr: number;
  }) => CrossScaleTelemetry;
}

function precomputeMacro(interval: Timeframe, candles: Candle[]): MacroPrecomputed {
  const atr = computeATR(candles, 14);
  const rsi = computeRSI(candles, 14);
  return {
    interval,
    bucketSec: intervalSeconds(interval),
    candles,
    atr,
    swings: detectCausalSwings(candles, rsi, 3, 2),
    fvgs: detectFVGs(candles, atr),
    obs: detectOrderBlocks(candles, atr),
  };
}

function precomputeMicro(interval: Timeframe, candles: Candle[]): MicroPrecomputed {
  const atr = computeATR(candles, 14);
  const rsi = computeRSI(candles, 14);
  const swings = detectCausalSwings(candles, rsi, 3, 2);
  const breaks = detectStructureBreaks(candles, swings);
  const physics = computePhysicsSeries(candles, atr);
  return {
    interval,
    bucketSec: intervalSeconds(interval),
    candles,
    atr,
    swings,
    breaks,
    physics,
  };
}

export function buildCrossScaleResolver(params: {
  primaryInterval: Timeframe;
  primaryCandles: Candle[];
  physics: PhysicsSeries;
  externalCandles?: Partial<Record<Timeframe, Candle[]>>;
}): CrossScaleResolver {
  const { primaryInterval, primaryCandles, physics, externalCandles } = params;
  const primarySec = intervalSeconds(primaryInterval);

  // Macro anchors for LTF & intraday: always evaluate 4h and 1d (if strictly higher than primary)
  const macroCandidateFrames: Timeframe[] = (['4h', '1d'] as Timeframe[]).filter(
    (tf) => intervalSeconds(tf) > primarySec,
  );
  const macroSeries: MacroPrecomputed[] = macroCandidateFrames
    .map((tf) => {
      const ext = externalCandles?.[tf];
      const resampled = resampleCandles(primaryCandles, tf);
      let source: Candle[];
      if (ext && ext.length >= 30) {
        const firstExt = ext[0].time;
        const prefix = resampled.filter((c) => c.time < firstExt);
        source = prefix.length > 0 ? [...prefix, ...ext] : ext;
      } else {
        source = resampled;
      }
      return precomputeMacro(tf, source);
    })
    .filter((m) => m.candles.length >= 25);

  // Micro confirmation series for HTF (1h, 4h, 1d): inspect closed 15m or 5m sub-bars
  const microCandidateFrames: Timeframe[] =
    primarySec >= 3600
      ? (['15m', '5m'] as Timeframe[]).filter((tf) => {
          const arr = externalCandles?.[tf];
          return Boolean(arr && arr.length >= 40);
        })
      : [];

  const microSeries: MicroPrecomputed[] = microCandidateFrames
    .slice(0, 1) // strongest available LTF feed
    .map((tf) => precomputeMicro(tf, externalCandles![tf]!));

  const macroPtrs = macroSeries.map(() => -1);
  const microPtrs = microSeries.map(() => -1);

  const evaluateAtSignal: CrossScaleResolver['evaluateAtSignal'] = ({
    barIndex,
    timeSec,
    direction,
    barHigh,
    barLow,
    barClose,
    localAtr,
  }) => {
    const isShort = direction === 'TOP_SHORT';
    const safeIdx = Math.max(0, Math.min(barIndex, primaryCandles.length - 1));

    const hVal = Number(physics.hurst[safeIdx].toFixed(2));
    const zOu = Number(physics.ouZScore[safeIdx].toFixed(2));
    const hlOu = Number(physics.ouHalfLife[safeIdx].toFixed(1));
    const vpinVal = Number(physics.vpin[safeIdx].toFixed(2));
    const hawkesEx = Number(
      (isShort ? physics.hawkesTopExhaustion[safeIdx] : physics.hawkesBotExhaustion[safeIdx]).toFixed(2),
    );
    const lpplVal = Number(physics.lpplCurvature[safeIdx].toFixed(2));

    // A. MACRO -> MICRO inspection (when primary <= 15m or 1h looking at 4h/1d)
    let macroExtremeMatch = false;
    let macroAnchorLabel: string | null = null;
    let macroBoost = 0;

    for (let m = 0; m < macroSeries.length; m++) {
      const mac = macroSeries[m];
      let p = macroPtrs[m];
      if (p >= 0 && mac.candles[p].time + mac.bucketSec > timeSec) p = -1;
      while (p + 1 < mac.candles.length && mac.candles[p + 1].time + mac.bucketSec <= timeSec) {
        p++;
      }
      macroPtrs[m] = p;
      if (p < 20) continue;

      const macAtr = mac.atr[p] ?? Math.max(0.5, mac.candles[p].high - mac.candles[p].low);
      const macDr = computeDealingRange(mac.candles, mac.swings, p, 80);
      const tol = Math.max(localAtr * 1.4, macAtr * 0.38);

      // Major macro swing high / low extremes
      const macSwings = mac.swings.filter(
        (s) => s.confirmIndex <= p && p - s.index <= 90 && s.type === (isShort ? 'HIGH' : 'LOW'),
      );
      const sweptOrTaggedSwing = macSwings.some((s) =>
        isShort
          ? barHigh >= s.price - tol && barClose <= s.price + tol * 0.65
          : barLow <= s.price + tol && barClose >= s.price - tol * 0.65,
      );

      // Macro key levels (PDH/PDL, PWH/PWL)
      const macLvls = computeKeyLevels(mac.candles, p);
      const macKeyHit = isShort
        ? [macLvls.pdh, macLvls.pwh].some(
            (lvl) => lvl !== null && barHigh >= lvl - tol && barClose <= lvl + tol * 0.5,
          )
        : [macLvls.pdl, macLvls.pwl].some(
            (lvl) => lvl !== null && barLow <= lvl + tol && barClose >= lvl - tol * 0.5,
          );

      // Unmitigated Macro OB / FVG reaction
      const inMacroZone =
        mac.obs.some(
          (ob) =>
            ob.index < p &&
            p - ob.index <= 85 &&
            (!ob.mitigated || (ob.mitigatedIndex ?? Infinity) >= p) &&
            ob.direction === (isShort ? 'BEARISH' : 'BULLISH') &&
            barHigh >= ob.bottom - tol * 0.6 &&
            barLow <= ob.top + tol * 0.6,
        ) ||
        mac.fvgs.some(
          (f) =>
            f.startIndex < p &&
            p - f.startIndex <= 75 &&
            (!f.mitigated || (f.mitigatedIndex ?? Infinity) >= p) &&
            f.direction === (isShort ? 'BEARISH' : 'BULLISH') &&
            barHigh >= f.bottom - tol * 0.6 &&
            barLow <= f.top + tol * 0.6,
        );

      const inMacroExtremePct = isShort ? macDr.positionPct >= 72 : macDr.positionPct <= 28;
      const counterMacroPct = isShort ? macDr.positionPct <= 24 : macDr.positionPct >= 76;

      if (sweptOrTaggedSwing || macKeyHit || inMacroZone || inMacroExtremePct) {
        macroExtremeMatch = true;
        const tfTag = mac.interval.toUpperCase();
        macroAnchorLabel = sweptOrTaggedSwing
          ? `${tfTag} ${isShort ? 'Major Peak' : 'Major Trough'}`
          : macKeyHit
            ? `${tfTag} ${isShort ? 'PDH/PWH' : 'PDL/PWL'}`
            : inMacroZone
              ? `${tfTag} OB/FVG`
              : `${tfTag} ${isShort ? 'Macro Premium' : 'Macro Discount'}`;
        macroBoost = Math.max(
          macroBoost,
          (sweptOrTaggedSwing ? 22 : 0) +
            (macKeyHit ? 16 : 0) +
            (inMacroZone ? 16 : 0) +
            (inMacroExtremePct ? 12 : 0),
        );
      } else if (counterMacroPct) {
        macroBoost -= 16;
      }
    }

    // B. MICRO -> MACRO inspection (when primary >= 1h and real 5m/15m data exists)
    let ltfMicroConfirm = false;
    let microBoost = 0;

    for (let k = 0; k < microSeries.length; k++) {
      const mic = microSeries[k];
      let p = microPtrs[k];
      const windowEnd = timeSec + primarySec;
      // Causal ceiling: ONLY LTF candles whose close time <= current primary candle close time!
      const causalEndSec = timeSec + primarySec;
      if (p >= 0 && mic.candles[p].time + mic.bucketSec > causalEndSec) p = -1;
      while (p + 1 < mic.candles.length && mic.candles[p + 1].time + mic.bucketSec <= causalEndSec) {
        p++;
      }
      microPtrs[k] = p;
      if (p < 12) continue;

      const lookbackWindowStart = timeSec - primarySec * 1.5;
      let startM = p;
      while (startM > 0 && mic.candles[startM].time >= lookbackWindowStart) {
        startM--;
      }
      if (mic.candles[p].time < lookbackWindowStart || windowEnd <= 0) continue;

      // 1) LTF CHoCH in trade direction within the HTF reversal window
      const hasLtfChoch = mic.breaks.some(
        (b) =>
          b.index >= startM &&
          b.index <= p &&
          b.kind === 'CHoCH' &&
          b.direction === (isShort ? 'BEARISH' : 'BULLISH'),
      );

      // 2) LTF Micro-Sweep & reclaim of local LTF extreme inside the HTF bar
      let micMaxHigh = -Infinity;
      let micMinLow = Infinity;
      let maxHawkesEx = 0;
      for (let j = startM; j <= p; j++) {
        if (mic.candles[j].high > micMaxHigh) micMaxHigh = mic.candles[j].high;
        if (mic.candles[j].low < micMinLow) micMinLow = mic.candles[j].low;
        const hex = isShort
          ? mic.physics.hawkesTopExhaustion[j]
          : mic.physics.hawkesBotExhaustion[j];
        if (hex > maxHawkesEx) maxHawkesEx = hex;
      }
      const lastMic = mic.candles[p];
      const micSweepReclaim = isShort
        ? micMaxHigh >= barHigh - localAtr * 0.25 && lastMic.close < micMaxHigh - localAtr * 0.15
        : micMinLow <= barLow + localAtr * 0.25 && lastMic.close > micMinLow + localAtr * 0.15;

      const micExhOk = maxHawkesEx >= 0.42;

      if (hasLtfChoch || (micSweepReclaim && micExhOk)) {
        ltfMicroConfirm = true;
        microBoost = (hasLtfChoch ? 22 : 0) + (micSweepReclaim ? 14 : 0) + (micExhOk ? 12 : 0);
      } else {
        microBoost = -6;
      }
    }

    // Aggregate Cross-Scale Mathematical Edge Score (-100..+100)
    let score = 0;

    // Hurst contribution: <0.48 favors elastic mean reversion; >0.57 warns against blind fading
    if (hVal < 0.48) score += Math.round((0.48 - hVal) * 85);
    else if (hVal > 0.57) score -= Math.round((hVal - 0.57) * 65);

    // Ornstein-Uhlenbeck elastic stretch & half-life speed
    const alignedOu = isShort ? zOu : -zOu;
    if (alignedOu >= 1.25) {
      score += Math.min(24, Math.round((alignedOu - 1.0) * 14));
      if (hlOu <= 22) score += 8;
    } else if (alignedOu <= -0.8) {
      score -= 14;
    }

    // Hawkes exhaustion + VPIN toxicity at turning point
    if (hawkesEx >= 0.45) {
      score += Math.min(22, Math.round(hawkesEx * 26));
    }
    if (vpinVal >= 0.55 && hawkesEx >= 0.35) {
      score += 8;
    }

    // LPPL super-exponential curvature aligned with blow-off top (+) / panic bottom (-)
    const alignedLppl = isShort ? lpplVal : -lpplVal;
    if (alignedLppl >= 0.75) {
      score += Math.min(14, Math.round(alignedLppl * 7));
    }

    score += macroBoost + microBoost;
    const crossScaleScore = Math.max(-100, Math.min(100, Math.round(score)));

    const mode: CrossScaleTelemetry['mode'] =
      primarySec <= 900 && macroExtremeMatch
        ? 'MACRO_TO_MICRO'
        : primarySec >= 3600 && ltfMicroConfirm
          ? 'MICRO_TO_MACRO'
          : 'BALANCED';

    const regimeAr = hVal < 0.48 ? 'ارتدادي مرن' : hVal > 0.56 ? 'زخم ممتد' : 'متوازن';
    const regimeEn = hVal < 0.48 ? 'Mean-Reverting' : hVal > 0.56 ? 'Trending' : 'Balanced';

    const crossTagAr =
      mode === 'MACRO_TO_MICRO'
        ? `استخراج على قمة/قاع كبرى (${macroAnchorLabel ?? '4H/1D'})`
        : mode === 'MICRO_TO_MACRO'
          ? 'تأكيد مايكرو (LTF Sweep + CHoCH) للانعكاس الكبير'
          : macroExtremeMatch
            ? `قرب مستوى كلي (${macroAnchorLabel ?? 'HTF'})`
            : 'توازن متعدد الأطر';

    const crossTagEn =
      mode === 'MACRO_TO_MICRO'
        ? `Macro extreme (${macroAnchorLabel ?? '4H/1D'}) -> LTF sniper`
        : mode === 'MICRO_TO_MACRO'
          ? 'LTF micro-sweep/CHoCH confirmed macro turn'
          : macroExtremeMatch
            ? `Macro zone (${macroAnchorLabel ?? 'HTF'})`
            : 'Cross-scale balanced';

    const summaryAr = `${crossTagAr} · هيرست H=${hVal.toFixed(2)} (${regimeAr}) · OU Z=${zOu >= 0 ? '+' : ''}${zOu.toFixed(1)} (τ=${hlOu.toFixed(0)}) · هوكس ${(hawkesEx * 100).toFixed(0)}% · VPIN ${(vpinVal * 100).toFixed(0)}%`;
    const summaryEn = `${crossTagEn} · H=${hVal.toFixed(2)} (${regimeEn}) · OU Z=${zOu >= 0 ? '+' : ''}${zOu.toFixed(1)} (τ=${hlOu.toFixed(0)}) · Hawkes ${(hawkesEx * 100).toFixed(0)}% · VPIN ${(vpinVal * 100).toFixed(0)}%`;

    return {
      hurst: hVal,
      ouZScore: zOu,
      ouHalfLife: hlOu,
      vpin: vpinVal,
      hawkesExhaustion: hawkesEx,
      lpplCurvature: lpplVal,
      macroExtremeMatch,
      macroAnchorLabel,
      ltfMicroConfirm,
      mode,
      crossScaleScore,
      summaryAr,
      summaryEn,
    };
  };

  return { evaluateAtSignal };
}
