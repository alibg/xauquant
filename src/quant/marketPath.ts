import type { AnalysisSnapshot, MarketSymbol, Timeframe } from './types';

export const MARKET_PATH_VERSION = '2.7.0';

export interface ProjectionWaypoint {
  barOffset: number;
  price: number;
  label: string;
}

export interface MarketPathProjection {
  version: string;
  symbol: MarketSymbol;
  interval: Timeframe;
  anchorBarIndex: number;
  anchorTime: number;
  currentPrice: number;
  atr: number;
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

  const supportingFactorsAr: string[] = [];
  const supportingFactorsEn: string[] = [];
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
