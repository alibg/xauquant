import type { AnalysisSnapshot, MarketSymbol, Timeframe } from './types';

export const MARKET_PATH_VERSION = '2.7.0';

export interface ProjectionWaypoint {
  barOffset: number;
  price: number;
  label: string;
}

export interface MarketPathStrengthPct {
  bullish: number;
  neutral: number;
  bearish: number;
}

export interface MarketPathProjection {
  version: string;
  symbol: MarketSymbol;
  interval: Timeframe;
  anchorBarIndex: number;
  anchorTime: number;
  currentPrice: number;
  atr: number;
  strengthPct: MarketPathStrengthPct;
  dominantScenario: 'BULLISH' | 'NEUTRAL' | 'BEARISH';
  bullishPath: ProjectionWaypoint[];
  bearishPath: ProjectionWaypoint[];
  neutralPath: ProjectionWaypoint[];
  neutralBand: { low: number; high: number };
  bullishInvalidation: number;
  bearishInvalidation: number;
  bullishConditionsAr: string[];
  bullishConditionsEn: string[];
  bearishConditionsAr: string[];
  bearishConditionsEn: string[];
  neutralConditionsAr: string[];
  neutralConditionsEn: string[];
  supportingFactorsAr: string[];
  supportingFactorsEn: string[];
  weakeningFactorsAr: string[];
  weakeningFactorsEn: string[];
  assumptionsEn: string;
  assumptionsAr: string;
  isGuaranteed: false;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function roundToSum100(rawBull: number, rawNeutral: number, rawBear: number): MarketPathStrengthPct {
  const safe = [
    Number.isFinite(rawBull) ? rawBull : 0,
    Number.isFinite(rawNeutral) ? rawNeutral : 0,
    Number.isFinite(rawBear) ? rawBear : 0,
  ];
  // Calibrated softmax with gentle temperature to avoid fake 0% / 100% certainty
  const temp = 1.25;
  const maxLogit = Math.max(...safe);
  const exps = safe.map((v) => Math.exp((v - maxLogit) / temp));
  const sumExp = exps[0] + exps[1] + exps[2] || 1;
  // Bound each probability gently in [5, 85] before final exact normalization
  const rawPct = exps.map((e) => clamp((e / sumExp) * 100, 5, 85));
  const rawTotal = rawPct[0] + rawPct[1] + rawPct[2];
  const scaled = rawPct.map((p) => (p / rawTotal) * 100);
  const floored = scaled.map((p) => Math.floor(p));
  let remainder = 100 - (floored[0] + floored[1] + floored[2]);
  const order = scaled
    .map((p, idx) => ({ idx, frac: p - floored[idx] }))
    .sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < order.length && remainder > 0; i++) {
    floored[order[i].idx] += 1;
    remainder -= 1;
  }
  return {
    bullish: floored[0],
    neutral: floored[1],
    bearish: floored[2],
  };
}

/**
 * Derives causal, non-lookahead directional scenario weights from current snapshot evidence.
 * Missing optional indicators cleanly contribute 0 (never fabricated).
 */
function computeScenarioStrengths(
  snapshot: AnalysisSnapshot,
  lastIdx: number,
  currentPrice: number,
  atr: number,
): { strengthPct: MarketPathStrengthPct; dominantScenario: 'BULLISH' | 'NEUTRAL' | 'BEARISH' } {
  let bull = 0;
  let bear = 0;
  let neutral = 0.25; // slight baseline prior toward range uncertainty

  // 1) Markov regime & next-bar transition matrix
  const markov = snapshot.markov;
  if (markov?.currentRegime) {
    const row = markov.matrix?.[markov.currentRegime];
    if (row && Number.isFinite(row.BULLISH) && Number.isFinite(row.BEARISH) && Number.isFinite(row.RANGING)) {
      bull += (row.BULLISH - 0.33) * 2.1;
      bear += (row.BEARISH - 0.33) * 2.1;
      neutral += (row.RANGING - 0.33) * 2.1;
    } else if (markov.currentRegime === 'BULLISH') {
      bull += 0.65;
    } else if (markov.currentRegime === 'BEARISH') {
      bear += 0.65;
    } else {
      neutral += 0.65;
    }
  }

  // 2) EMA trend stack relative to current price
  const e21 = snapshot.ema21?.[lastIdx];
  const e50 = snapshot.ema50?.[lastIdx];
  const e200 = snapshot.ema200?.[lastIdx];
  if (typeof e21 === 'number' && typeof e50 === 'number' && Number.isFinite(e21) && Number.isFinite(e50)) {
    const spreadAtr = (e21 - e50) / atr;
    if (spreadAtr > 0.15) {
      bull += clamp(spreadAtr * 0.35, 0.1, 0.75);
    } else if (spreadAtr < -0.15) {
      bear += clamp(-spreadAtr * 0.35, 0.1, 0.75);
    } else {
      neutral += 0.35;
    }
    if (currentPrice > e21 && e21 > e50) bull += 0.35;
    else if (currentPrice < e21 && e21 < e50) bear += 0.35;
  }
  if (typeof e200 === 'number' && Number.isFinite(e200)) {
    if (currentPrice > e200) bull += 0.25;
    else if (currentPrice < e200) bear += 0.25;
  }

  // 3) ADX trend intensity (low ADX strongly favors RANGE; high ADX reinforces directional leader)
  const adx = snapshot.adx?.[lastIdx];
  if (typeof adx === 'number' && Number.isFinite(adx)) {
    if (adx < 18) {
      neutral += clamp((18 - adx) * 0.09, 0.2, 0.95);
    } else if (adx < 23) {
      neutral += 0.2;
    } else {
      const boost = clamp((adx - 23) * 0.04, 0.1, 0.65);
      if (bull > bear) bull += boost;
      else if (bear > bull) bear += boost;
    }
  }

  // 4) Recent structural breaks (BOS / CHoCH, strictly <= lastIdx)
  if (Array.isArray(snapshot.breaks) && snapshot.breaks.length > 0) {
    const recentBreaks = snapshot.breaks
      .filter((b) => b.index <= lastIdx && lastIdx - b.index <= 45)
      .slice(-3);
    recentBreaks.forEach((b, i) => {
      const recencyWeight = (i + 1) / recentBreaks.length;
      const kindWeight = b.kind === 'CHoCH' ? 0.45 : 0.32;
      if (b.direction === 'BULLISH') bull += kindWeight * recencyWeight;
      else bear += kindWeight * recencyWeight;
    });
  }

  // 5) RSI momentum & equilibrium tension
  const rsi = snapshot.rsi?.[lastIdx];
  if (typeof rsi === 'number' && Number.isFinite(rsi)) {
    if (rsi >= 55 && rsi <= 72) bull += 0.35;
    else if (rsi <= 45 && rsi >= 28) bear += 0.35;
    else if (rsi > 74) {
      // Overbought tension tempers bullish chase and raises rotation risk
      bear += 0.25;
      neutral += 0.2;
    } else if (rsi < 26) {
      bull += 0.25;
      neutral += 0.2;
    } else {
      neutral += 0.25;
    }
  }

  // 6) Dealing range mean-reversion pressure
  const pos = snapshot.dealingRange?.positionPct;
  if (typeof pos === 'number' && Number.isFinite(pos)) {
    if (pos <= 32) {
      bull += clamp((32 - pos) * 0.018, 0.1, 0.45);
    } else if (pos >= 68) {
      bear += clamp((pos - 68) * 0.018, 0.1, 0.45);
    } else if (pos >= 42 && pos <= 58) {
      neutral += 0.3;
    }
  }

  // 7) Higher-timeframe alignment (when present)
  if (snapshot.mtf) {
    const netAlign = snapshot.mtf.alignmentLong - snapshot.mtf.alignmentShort;
    if (Math.abs(netAlign) < 18) {
      neutral += 0.35;
    } else if (netAlign > 0) {
      bull += clamp(netAlign / 75, 0.15, 0.85);
    } else {
      bear += clamp(-netAlign / 75, 0.15, 0.85);
    }
  }

  // 8) Recent order-flow delta (only when real non-zero volume exists)
  if (Array.isArray(snapshot.barDelta) && snapshot.barDelta.length > 0) {
    const lookback = Math.min(10, lastIdx + 1, snapshot.barDelta.length);
    let deltaSum = 0;
    let absSum = 0;
    for (let i = lastIdx - lookback + 1; i <= lastIdx; i++) {
      const d = snapshot.barDelta[i];
      if (typeof d === 'number' && Number.isFinite(d)) {
        deltaSum += d;
        absSum += Math.abs(d);
      }
    }
    if (absSum > 0) {
      const flowRatio = deltaSum / absSum; // -1..+1
      if (flowRatio > 0.15) bull += clamp(flowRatio * 0.45, 0.05, 0.4);
      else if (flowRatio < -0.15) bear += clamp(-flowRatio * 0.45, 0.05, 0.4);
    }
  }

  // 9) Future Trap proximity & readiness pressure (causal un-swept liquidity magnet)
  const ft = snapshot.futureTraps;
  if (ft?.nearestBullTrap && ft.nearestBullTrap.status !== 'WATCHING') {
    const w = clamp((ft.nearestBullTrap.readinessScore - 50) / 140, 0.05, 0.34);
    bear += ft.nearestBullTrap.status === 'ARMED' ? w : w * 0.55;
  }
  if (ft?.nearestBearTrap && ft.nearestBearTrap.status !== 'WATCHING') {
    const w = clamp((ft.nearestBearTrap.readinessScore - 50) / 140, 0.05, 0.34);
    bull += ft.nearestBearTrap.status === 'ARMED' ? w : w * 0.55;
  }

  const strengthPct = roundToSum100(bull, neutral, bear);
  const dominantScenario: 'BULLISH' | 'NEUTRAL' | 'BEARISH' =
    strengthPct.bullish >= strengthPct.neutral && strengthPct.bullish >= strengthPct.bearish
      ? 'BULLISH'
      : strengthPct.bearish >= strengthPct.neutral
        ? 'BEARISH'
        : 'NEUTRAL';

  return { strengthPct, dominantScenario };
}

/**
 * Generates analytical bullish, bearish & neutral market-path scenarios anchored strictly to
 * current structure, dealing range, liquidity zones, and ATR volatility.
 * Never presented as guaranteed future prices.
 */
export function buildMarketPathProjection(snapshot: AnalysisSnapshot | null): MarketPathProjection | null {
  if (!snapshot || snapshot.candles.length < 30) return null;
  const lastIdx = snapshot.candles.length - 1;
  const lastBar = snapshot.candles[lastIdx];
  const currentPrice = lastBar.close;
  const atr = Math.max(
    1e-4,
    (snapshot.atr[lastIdx] ?? Math.abs(lastBar.high - lastBar.low)) || currentPrice * 0.0025,
  );
  const dr = snapshot.dealingRange;
  const r2 = (n: number) => Number(n.toFixed(2));
  const { strengthPct, dominantScenario } = computeScenarioStrengths(snapshot, lastIdx, currentPrice, atr);

  // Derive realistic structural liquidity / resistance & support magnets
  const bullTarget1 =
    dr.equilibrium > currentPrice + atr * 0.4
      ? dr.equilibrium
      : dr.oteShortLow > currentPrice + atr * 0.5
        ? dr.oteShortLow
        : currentPrice + atr * 1.4;
  const bullTarget2 =
    dr.anchorHigh > bullTarget1 + atr * 0.4
      ? dr.anchorHigh
      : bullTarget1 + atr * 1.6;
  const bullishInvalidation = Math.min(currentPrice - atr * 1.15, Math.max(dr.anchorLow - atr * 0.25, currentPrice - atr * 3.0));

  const bearTarget1 =
    dr.equilibrium < currentPrice - atr * 0.4
      ? dr.equilibrium
      : dr.oteLongHigh < currentPrice - atr * 0.5
        ? dr.oteLongHigh
        : currentPrice - atr * 1.4;
  const bearTarget2 =
    dr.anchorLow < bearTarget1 - atr * 0.4
      ? dr.anchorLow
      : bearTarget1 - atr * 1.6;
  const bearishInvalidation = Math.max(currentPrice + atr * 1.15, Math.min(dr.anchorHigh + atr * 0.25, currentPrice + atr * 3.0));

  // Neutral / range-bound equilibrium drift anchored between current price and equilibrium
  const eqAnchor =
    Math.abs(dr.equilibrium - currentPrice) <= atr * 2.5
      ? dr.equilibrium
      : currentPrice + (dr.equilibrium > currentPrice ? atr * 0.45 : -atr * 0.45);
  const neutralHalfBand = atr * 0.55;
  const neutralLow = r2(Math.min(currentPrice, eqAnchor) - neutralHalfBand);
  const neutralHigh = r2(Math.max(currentPrice, eqAnchor) + neutralHalfBand);

  const supportingFactorsAr: string[] = [
    `أوزان القوة الاحتمالية: صعود ${strengthPct.bullish}% · عرضي ${strengthPct.neutral}% · هبوط ${strengthPct.bearish}%.`,
  ];
  const supportingFactorsEn: string[] = [
    `Directional scenario weights: Bullish ${strengthPct.bullish}% · Range ${strengthPct.neutral}% · Bearish ${strengthPct.bearish}%.`,
  ];
  const weakeningFactorsAr: string[] = [];
  const weakeningFactorsEn: string[] = [];

  if (dr.zone === 'DISCOUNT') {
    supportingFactorsAr.push(`السعر في منطقة خصم (${dr.positionPct.toFixed(0)}%) مما يدعم السيناريو الصاعد المشروط.`);
    supportingFactorsEn.push(`Price is in discount (${dr.positionPct.toFixed(0)}%), favoring conditional upside mean-reversion.`);
  } else if (dr.zone === 'PREMIUM') {
    supportingFactorsAr.push(`السعر في منطقة علاوة (${dr.positionPct.toFixed(0)}%) مما يدعم السيناريو الهابط المشروط.`);
    supportingFactorsEn.push(`Price is in premium (${dr.positionPct.toFixed(0)}%), favoring conditional downside rotation.`);
  } else {
    supportingFactorsAr.push(`السعر قرب نقطة التوازن (${dr.positionPct.toFixed(0)}%) مما يرفع احتمال التذبذب العرضي.`);
    supportingFactorsEn.push(`Price sits near equilibrium (${dr.positionPct.toFixed(0)}%), elevating neutral range odds.`);
  }

  const regime = snapshot.markov?.currentRegime;
  if (regime) {
    supportingFactorsAr.push(
      `النظام الحالي (Markov): ${regime === 'BULLISH' ? 'صاعد' : regime === 'BEARISH' ? 'هابط' : 'عرضي'}.`,
    );
    supportingFactorsEn.push(`Current Markov regime: ${regime}.`);
  }

  if (snapshot.mtf) {
    const align = snapshot.mtf.alignmentLong - snapshot.mtf.alignmentShort;
    if (Math.abs(align) < 20) {
      weakeningFactorsAr.push('توافق الفريمات الأعلى ضعيف أو متضارب، ما يزيد احتمال الحركة العرضية.');
      weakeningFactorsEn.push('Higher-timeframe alignment is mixed, weakening directional follow-through.');
    }
  } else {
    weakeningFactorsAr.push('بيانات الفريمات الأعلى غير مكتملة حالياً؛ قراءة التوافق محدودة.');
    weakeningFactorsEn.push('Higher-timeframe context is unavailable; alignment evidence is limited.');
  }

  const adx = snapshot.adx?.[lastIdx];
  if (typeof adx === 'number' && Number.isFinite(adx) && adx < 18) {
    weakeningFactorsAr.push(`زخم الاتجاه منخفض (ADX ${adx.toFixed(0)})؛ خطر التذبذب العرضي مرتفع.`);
    weakeningFactorsEn.push(`Low trend strength (ADX ${adx.toFixed(0)}); elevated range/chop risk.`);
  }

  return {
    version: MARKET_PATH_VERSION,
    symbol: snapshot.symbol,
    interval: snapshot.interval,
    anchorBarIndex: lastIdx,
    anchorTime: lastBar.time,
    currentPrice: r2(currentPrice),
    atr: r2(atr),
    strengthPct,
    dominantScenario,
    bullishPath: [
      { barOffset: 0, price: r2(currentPrice), label: 'NOW' },
      { barOffset: 5, price: r2(currentPrice + (bullTarget1 - currentPrice) * 0.45), label: 'B-LEG' },
      { barOffset: 11, price: r2(bullTarget1), label: 'BSL1' },
      { barOffset: 18, price: r2(bullTarget2), label: 'BSL2' },
    ],
    bearishPath: [
      { barOffset: 0, price: r2(currentPrice), label: 'NOW' },
      { barOffset: 5, price: r2(currentPrice + (bearTarget1 - currentPrice) * 0.45), label: 'S-LEG' },
      { barOffset: 11, price: r2(bearTarget1), label: 'SSL1' },
      { barOffset: 18, price: r2(bearTarget2), label: 'SSL2' },
    ],
    neutralPath: [
      { barOffset: 0, price: r2(currentPrice), label: 'NOW' },
      { barOffset: 6, price: r2(currentPrice + (eqAnchor - currentPrice) * 0.5 + neutralHalfBand * 0.28), label: 'RNG+' },
      { barOffset: 12, price: r2(eqAnchor - neutralHalfBand * 0.22), label: 'EQ' },
      { barOffset: 18, price: r2(eqAnchor), label: 'RNG' },
    ],
    neutralBand: { low: neutralLow, high: neutralHigh },
    bullishInvalidation: r2(bullishInvalidation),
    bearishInvalidation: r2(bearishInvalidation),
    bullishConditionsAr: [
      `ثبات أعلى ${r2(bullishInvalidation)} واستهداف السيولة عند ${r2(bullTarget1)} ثم ${r2(bullTarget2)}.`,
    ],
    bullishConditionsEn: [
      `Hold above ${r2(bullishInvalidation)} to target liquidity at ${r2(bullTarget1)} then ${r2(bullTarget2)}.`,
    ],
    bearishConditionsAr: [
      `بقاء السعر أسفل ${r2(bearishInvalidation)} واستهداف السيولة عند ${r2(bearTarget1)} ثم ${r2(bearTarget2)}.`,
    ],
    bearishConditionsEn: [
      `Remain below ${r2(bearishInvalidation)} to target liquidity at ${r2(bearTarget1)} then ${r2(bearTarget2)}.`,
    ],
    neutralConditionsAr: [
      `تذبذب داخل النطاق ${neutralLow} – ${neutralHigh} لحين كسر أحد حدي السيولة بإغلاق واضح.`,
    ],
    neutralConditionsEn: [
      `Range rotation between ${neutralLow} and ${neutralHigh} until a decisive close breaks either side.`,
    ],
    supportingFactorsAr,
    supportingFactorsEn,
    weakeningFactorsAr,
    weakeningFactorsEn,
    assumptionsEn: 'Analytical scenarios derived from current dealing range, ATR volatility, and structural liquidity — not guaranteed forecasts.',
    assumptionsAr: 'سيناريوهات تحليلية مشتقة من النطاق السعري والتقلب (ATR) والسيولة الهيكلية — وليست توقعات مضمونة.',
    isGuaranteed: false,
  };
}
