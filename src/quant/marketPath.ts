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
  bullishInvalidation: number;
  bearishInvalidation: number;
  assumptionsEn: string;
  assumptionsAr: string;
  isGuaranteed: false;
}

/**
 * Generates analytical bullish & bearish market-path scenarios anchored strictly to
 * current structure, dealing range, liquidity zones, and ATR volatility (Directive §10).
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
  const r2 = (n: number) => Number(n.toFixed(snapshot.symbol === 'XAGUSD' ? 3 : 2));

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
    bullishInvalidation: r2(bullishInvalidation),
    bearishInvalidation: r2(bearishInvalidation),
    assumptionsEn: 'Analytical scenario derived from current dealing range, ATR volatility, and structural liquidity — not a guaranteed forecast.',
    assumptionsAr: 'سيناريو تحليلي مشتق من النطاق السعري والتقلب (ATR) والسيولة الهيكلية — وليس توقعاً مضموناً.',
    isGuaranteed: false,
  };
}
