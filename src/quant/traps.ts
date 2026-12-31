import { computeKeyLevels } from './indicators';
import type { Candle, SignalDirection, SwingPoint, Timeframe, TrapPattern } from './types';

export interface DetectedTrap {
  direction: SignalDirection;
  pattern: TrapPattern;
  labelAr: string;
  labelEn: string;
  strength: number; // 0..1
  summaryAr: string;
  summaryEn: string;
  hasDivergence: boolean;
}

const PATTERN_LABELS: Record<TrapPattern, { ar: string; en: string }> = {
  WYCKOFF_SPRING: { ar: 'سبرينج وايكوف', en: 'Wyckoff Spring' },
  WYCKOFF_UTAD: { ar: 'فخ وايكوف (UTAD)', en: 'Wyckoff UTAD' },
  TURTLE_SOUP_LONG: { ar: 'حساء السلاحف (شراء)', en: 'Turtle Soup Long' },
  TURTLE_SOUP_SHORT: { ar: 'حساء السلاحف (بيع)', en: 'Turtle Soup Short' },
  STOP_HUNT_LONG: { ar: 'صيد ستوبات مؤسساتي + اندفاع صاعد', en: 'Institutional Stop Hunt + Displacement' },
  STOP_HUNT_SHORT: { ar: 'صيد ستوبات مؤسساتي + اندفاع هابط', en: 'Institutional Stop Hunt + Displacement' },
  JUDAS_SWING_LONG: { ar: 'حركة يهوذا المؤسساتية (شراء الجلسة)', en: 'Institutional Judas Swing Long' },
  JUDAS_SWING_SHORT: { ar: 'حركة يهوذا المؤسساتية (بيع الجلسة)', en: 'Institutional Judas Swing Short' },
  RSI_DIVERGENCE_LONG: { ar: 'دايفرجنس قاع RSI', en: 'RSI Bullish Divergence' },
  RSI_DIVERGENCE_SHORT: { ar: 'دايفرجنس قمة RSI', en: 'RSI Bearish Divergence' },
};

export function getPatternLabel(pattern: TrapPattern): { ar: string; en: string } {
  return PATTERN_LABELS[pattern];
}

function isKillzoneUtc(unixSeconds: number): 'LONDON' | 'NY' | null {
  const d = new Date(unixSeconds * 1000);
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (mins >= 7 * 60 && mins <= 10 * 60) return 'LONDON';
  if (mins >= 12 * 60 + 30 && mins <= 15 * 60 + 30) return 'NY';
  return null;
}

function detectRsiDivergence(
  confirmedSwings: SwingPoint[],
  atIndex: number,
  currentRsi: number,
  recentLow: number,
  recentHigh: number,
): { bull: boolean; bear: boolean } {
  const recentLows = confirmedSwings.filter((s) => s.type === 'LOW' && s.confirmIndex <= atIndex && atIndex - s.index <= 65);
  const recentHighs = confirmedSwings.filter((s) => s.type === 'HIGH' && s.confirmIndex <= atIndex && atIndex - s.index <= 65);

  let bull = false;
  if (recentLows.length >= 1) {
    const ref = recentLows[recentLows.length - 1];
    if (recentLow <= ref.price * 1.0005 && currentRsi > ref.rsi + 3.0 && currentRsi < 48) {
      bull = true;
    }
  }

  let bear = false;
  if (recentHighs.length >= 1) {
    const ref = recentHighs[recentHighs.length - 1];
    if (recentHigh >= ref.price * 0.9995 && currentRsi < ref.rsi - 3.0 && currentRsi > 52) {
      bear = true;
    }
  }

  return { bull, bear };
}

/**
 * Finds prior resting retail Equal Highs / Equal Lows liquidity pools (EQH/EQL)
 * strictly from confirmed structural swings prior to `barIndex` that institutions
 * target for stop-hunts & inducement.
 */
function findEqualLiquidityLevel(
  confirmedSwings: SwingPoint[],
  barIndex: number,
  atrValue: number,
  side: 'HIGH' | 'LOW',
): number | null {
  const tol = atrValue * 0.32;
  const swings = confirmedSwings.filter(
    (s) => s.type === side && s.confirmIndex <= barIndex && barIndex - s.index <= 120,
  );
  for (let i = swings.length - 1; i >= 1; i--) {
    const p1 = swings[i].price;
    for (let j = i - 1; j >= 0; j--) {
      const p2 = swings[j].price;
      if (Math.abs(p1 - p2) <= tol) {
        return side === 'HIGH' ? Math.max(p1, p2) : Math.min(p1, p2);
      }
    }
  }
  return null;
}

export interface TrapDetectionOptions {
  recentBearChoch?: boolean;
  recentBullChoch?: boolean;
}

export function detectReversalTrapAtBar(
  candles: Candle[],
  barIndex: number,
  interval: Timeframe,
  confirmedSwings: SwingPoint[],
  atrValue: number,
  rsiValue: number,
  volRatio: number,
  options?: TrapDetectionOptions,
): DetectedTrap | null {
  if (barIndex < 25 || atrValue <= 0) return null;

  const c = candles[barIndex];
  const prev = candles[barIndex - 1];
  const range = Math.max(0.0001, c.high - c.low);
  const body = Math.abs(c.close - c.open);
  const upperWick = c.high - Math.max(c.open, c.close);
  const lowerWick = Math.min(c.open, c.close) - c.low;
  const upperWickRatio = upperWick / range;
  const lowerWickRatio = lowerWick / range;
  const bearCloseStrength = (c.high - c.close) / range;
  const bullCloseStrength = (c.close - c.low) / range;

  // 20-bar prior high/low (strictly excluding current bar & trailing 2-bar sweep cluster)
  let prior20High = -Infinity;
  let prior20Low = Infinity;
  for (let j = barIndex - 20; j < barIndex; j++) {
    if (candles[j].high > prior20High) prior20High = candles[j].high;
    if (candles[j].low < prior20Low) prior20Low = candles[j].low;
  }

  let prior20ExPrevHigh = -Infinity;
  let prior20ExPrevLow = Infinity;
  for (let j = Math.max(0, barIndex - 24); j < barIndex - 2; j++) {
    if (candles[j].high > prior20ExPrevHigh) prior20ExPrevHigh = candles[j].high;
    if (candles[j].low < prior20ExPrevLow) prior20ExPrevLow = candles[j].low;
  }

  let win4High = c.high;
  let win4Low = c.low;
  for (let j = Math.max(0, barIndex - 4); j <= barIndex; j++) {
    if (candles[j].high > win4High) win4High = candles[j].high;
    if (candles[j].low < win4Low) win4Low = candles[j].low;
  }

  let win12High = c.high;
  let win12Low = c.low;
  for (let j = Math.max(0, barIndex - 12); j <= barIndex; j++) {
    if (candles[j].high > win12High) win12High = candles[j].high;
    if (candles[j].low < win12Low) win12Low = candles[j].low;
  }

  const recentHighs = confirmedSwings.filter((s) => s.type === 'HIGH' && s.confirmIndex <= barIndex && barIndex - s.index <= 85);
  const recentLows = confirmedSwings.filter((s) => s.type === 'LOW' && s.confirmIndex <= barIndex && barIndex - s.index <= 85);
  const keyHigh = recentHighs.length > 0 ? recentHighs[recentHighs.length - 1].price : prior20High;
  const keyLow = recentLows.length > 0 ? recentLows[recentLows.length - 1].price : prior20Low;

  // Institutional liquidity pools: Confirmed Swing Equal Highs/Lows + Prior Day/Week highs/lows
  const eqHigh = findEqualLiquidityLevel(confirmedSwings, barIndex, atrValue, 'HIGH');
  const eqLow = findEqualLiquidityLevel(confirmedSwings, barIndex, atrValue, 'LOW');
  const keyLvls = computeKeyLevels(candles, barIndex);

  const div = detectRsiDivergence(confirmedSwings, barIndex, rsiValue, Math.min(c.low, prev.low), Math.max(c.high, prev.high));
  const isIntraday =
    interval === '1m' || interval === '5m' || interval === '15m' || interval === '30m' || interval === '1h';
  const session = isIntraday ? isKillzoneUtc(c.time) : null;
  const meaningfulBody = body >= atrValue * 0.12;

  // --- TOP / BEARISH INSTITUTIONAL MANIPULATION PATTERNS ---
  const sweptKeyHigh = (c.high > keyHigh || prev.high > keyHigh) && c.close < keyHigh;
  const swept20High = c.high > prior20High && c.close < prior20High;
  const prevSweptHigh = prev.high > prior20ExPrevHigh && c.close < prior20ExPrevHigh && c.close < c.open;
  const instHighTargets = [eqHigh, keyLvls.pdh, keyLvls.pwh].filter(
    (lvl): lvl is number => lvl !== null && Number.isFinite(lvl),
  );
  const sweptInstHigh = instHighTargets.some((lvl) => (c.high > lvl || prev.high > lvl) && c.close < lvl);
  const highPoolTargets = [keyHigh, ...instHighTargets];
  const minHighPool = Math.min(...highPoolTargets);
  const doubleTopTestHigh = highPoolTargets.some(
    (lvl) => Math.max(c.high, prev.high) >= lvl - atrValue * 0.16 && c.close < lvl,
  );
  const multiBarSweptHigh =
    win12High > minHighPool &&
    c.close < keyHigh &&
    win12High - c.close <= atrValue * 3.0;
  const multiBarDoubleTopChoch =
    Boolean(options?.recentBearChoch) &&
    highPoolTargets.some((lvl) => win12High >= lvl - atrValue * 0.16 && c.close < lvl) &&
    win12High - c.close <= atrValue * 3.2;

  if (
    session &&
    c.close < c.open &&
    meaningfulBody &&
    (sweptKeyHigh || swept20High || sweptInstHigh) &&
    (upperWickRatio >= 0.32 || bearCloseStrength >= 0.56 || body >= 0.42 * atrValue)
  ) {
    const p: TrapPattern = 'JUDAS_SWING_SHORT';
    return {
      direction: 'TOP_SHORT',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: sweptInstHigh ? 0.94 : 0.9,
      summaryAr: `خدعة سيولة مؤسساتية فوق القمة خلال افتتاح جلسة ${session === 'LONDON' ? 'لندن' : 'نيويورك'} ثم إغلاق هابط داخل النطاق.`,
      summaryEn: `Institutional liquidity sweep above prior high during ${session} open followed by rejection close back inside range.`,
      hasDivergence: div.bear,
    };
  }

  if (
    c.close < c.open &&
    meaningfulBody &&
    (sweptKeyHigh || sweptInstHigh || (doubleTopTestHigh && (div.bear || Boolean(options?.recentBearChoch)))) &&
    (upperWickRatio >= 0.34 || bearCloseStrength >= 0.58 || (volRatio >= 1.2 && upperWickRatio >= 0.25))
  ) {
    const p: TrapPattern = 'WYCKOFF_UTAD';
    return {
      direction: 'TOP_SHORT',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: sweptInstHigh || options?.recentBearChoch ? 0.92 : 0.88,
      summaryAr: sweptInstHigh
        ? `تلاعب مؤسساتي أعلى سيولة قمم متساوية/يومية مع رفض ${(bearCloseStrength * 100).toFixed(0)}% وإغلاق بيعي داخل النطاق.`
        : `قمة مزدوجة / اختراق كاذب عند سيولة القمة مع رفض ${(bearCloseStrength * 100).toFixed(0)}% وإغلاق بيعي مؤكد.`,
      summaryEn: sweptInstHigh
        ? `Institutional stop-run above equal/daily liquidity with ${(bearCloseStrength * 100).toFixed(0)}% rejection close and bearish reclaim.`
        : `Double-top failure swing / false breakout at structural high with ${(bearCloseStrength * 100).toFixed(0)}% rejection close.`,
      hasDivergence: div.bear,
    };
  }

  if (
    (swept20High || prevSweptHigh) &&
    c.close < c.open &&
    meaningfulBody &&
    (upperWickRatio >= 0.30 || bearCloseStrength >= 0.56 || body >= 0.42 * atrValue)
  ) {
    const p: TrapPattern = 'TURTLE_SOUP_SHORT';
    return {
      direction: 'TOP_SHORT',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: 0.85,
      summaryAr: 'كسر قمة 20 شمعة ثم فشل فوري وإغلاق بيعي أسفل المستوى.',
      summaryEn: '20-bar breakout high swept and immediately rejected back below structure.',
      hasDivergence: div.bear,
    };
  }

  if (
    c.close < c.open &&
    bearCloseStrength >= 0.56 &&
    ((prev.high > keyHigh && body >= 0.72 * atrValue && c.close < prev.low) ||
      (multiBarSweptHigh && (options?.recentBearChoch || (body >= 0.60 * atrValue && c.close < prev.low && (sweptInstHigh || div.bear)))) ||
      (multiBarDoubleTopChoch && body >= 0.40 * atrValue) ||
      (win4High > prior20ExPrevHigh && options?.recentBearChoch && body >= 0.52 * atrValue))
  ) {
    const p: TrapPattern = 'STOP_HUNT_SHORT';
    return {
      direction: 'TOP_SHORT',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: options?.recentBearChoch || sweptInstHigh ? 0.91 : 0.86,
      summaryAr: 'ضرب ستوبات المشترين أو اختبار قمة مزدوجة تلاه كسر هيكل CHoCH واندفاع بيعي واضح.',
      summaryEn: 'Sweep or double-top failure above swing/liquidity high followed by CHoCH and bearish displacement.',
      hasDivergence: div.bear,
    };
  }

  // --- BOTTOM / BULLISH INSTITUTIONAL MANIPULATION PATTERNS ---
  const sweptKeyLow = (c.low < keyLow || prev.low < keyLow) && c.close > keyLow;
  const swept20Low = c.low < prior20Low && c.close > prior20Low;
  const prevSweptLow = prev.low < prior20ExPrevLow && c.close > prior20ExPrevLow && c.close > c.open;
  const instLowTargets = [eqLow, keyLvls.pdl, keyLvls.pwl].filter(
    (lvl): lvl is number => lvl !== null && Number.isFinite(lvl),
  );
  const sweptInstLow = instLowTargets.some((lvl) => (c.low < lvl || prev.low < lvl) && c.close > lvl);
  const lowPoolTargets = [keyLow, ...instLowTargets];
  const maxLowPool = Math.max(...lowPoolTargets);
  const doubleBottomTestLow = lowPoolTargets.some(
    (lvl) => Math.min(c.low, prev.low) <= lvl + atrValue * 0.16 && c.close > lvl,
  );
  const multiBarSweptLow =
    win12Low < maxLowPool &&
    c.close > keyLow &&
    c.close - win12Low <= atrValue * 3.0;
  const multiBarDoubleBottomChoch =
    Boolean(options?.recentBullChoch) &&
    lowPoolTargets.some((lvl) => win12Low <= lvl + atrValue * 0.16 && c.close > lvl) &&
    c.close - win12Low <= atrValue * 3.2;

  if (
    session &&
    c.close > c.open &&
    meaningfulBody &&
    (sweptKeyLow || swept20Low || sweptInstLow) &&
    (lowerWickRatio >= 0.32 || bullCloseStrength >= 0.56 || body >= 0.42 * atrValue)
  ) {
    const p: TrapPattern = 'JUDAS_SWING_LONG';
    return {
      direction: 'BOTTOM_LONG',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: sweptInstLow ? 0.94 : 0.9,
      summaryAr: `خدعة سيولة مؤسساتية أسفل القاع خلال افتتاح جلسة ${session === 'LONDON' ? 'لندن' : 'نيويورك'} ثم ارتداد صاعد داخل النطاق.`,
      summaryEn: `Institutional liquidity sweep below prior low during ${session} open followed by bullish reclaim inside range.`,
      hasDivergence: div.bull,
    };
  }

  if (
    c.close > c.open &&
    meaningfulBody &&
    (sweptKeyLow || sweptInstLow || (doubleBottomTestLow && (div.bull || Boolean(options?.recentBullChoch)))) &&
    (lowerWickRatio >= 0.34 || bullCloseStrength >= 0.58 || (volRatio >= 1.2 && lowerWickRatio >= 0.25))
  ) {
    const p: TrapPattern = 'WYCKOFF_SPRING';
    return {
      direction: 'BOTTOM_LONG',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: sweptInstLow || options?.recentBullChoch ? 0.92 : 0.88,
      summaryAr: sweptInstLow
        ? `تلاعب مؤسساتي أسفل سيولة قيعان متساوية/يومية مع قوة إغلاق ${(bullCloseStrength * 100).toFixed(0)}% واستعادة شرائية.`
        : `قاع مزدوج / كسر كاذب أسفل سيولة القاع مع قوة إغلاق ${(bullCloseStrength * 100).toFixed(0)}% واستعادة شرائية.`,
      summaryEn: sweptInstLow
        ? `Institutional stop-run below equal/daily liquidity with ${(bullCloseStrength * 100).toFixed(0)}% close strength and bullish reclaim.`
        : `Double-bottom failure swing / false breakdown at structural low with ${(bullCloseStrength * 100).toFixed(0)}% bullish reclaim.`,
      hasDivergence: div.bull,
    };
  }

  if (
    (swept20Low || prevSweptLow) &&
    c.close > c.open &&
    meaningfulBody &&
    (lowerWickRatio >= 0.30 || bullCloseStrength >= 0.56 || body >= 0.42 * atrValue)
  ) {
    const p: TrapPattern = 'TURTLE_SOUP_LONG';
    return {
      direction: 'BOTTOM_LONG',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: 0.85,
      summaryAr: 'كسر قاع 20 شمعة ثم فشل فوري وإغلاق شرائي أعلى المستوى.',
      summaryEn: '20-bar breakdown low swept and immediately reclaimed above structure.',
      hasDivergence: div.bull,
    };
  }

  if (
    c.close > c.open &&
    bullCloseStrength >= 0.56 &&
    ((prev.low < keyLow && body >= 0.72 * atrValue && c.close > prev.high) ||
      (multiBarSweptLow && (options?.recentBullChoch || (body >= 0.60 * atrValue && c.close > prev.high && (sweptInstLow || div.bull)))) ||
      (multiBarDoubleBottomChoch && body >= 0.40 * atrValue) ||
      (win4Low < prior20ExPrevLow && options?.recentBullChoch && body >= 0.52 * atrValue))
  ) {
    const p: TrapPattern = 'STOP_HUNT_LONG';
    return {
      direction: 'BOTTOM_LONG',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: options?.recentBullChoch || sweptInstLow ? 0.91 : 0.86,
      summaryAr: 'ضرب ستوبات البائعين أو قاع مزدوج عند السيولة تلاه كسر هيكل CHoCH واندفاع صاعد.',
      summaryEn: 'Sweep or double-bottom failure at swing/liquidity low followed by CHoCH and bullish displacement.',
      hasDivergence: div.bull,
    };
  }

  // Pure RSI divergence reversal at clear rejection candle
  if (div.bear && upperWickRatio >= 0.38 && c.close < c.open && rsiValue >= 58) {
    const p: TrapPattern = 'RSI_DIVERGENCE_SHORT';
    return {
      direction: 'TOP_SHORT',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: 0.78,
      summaryAr: 'دايفرجنس هابط واضح على مؤشر RSI بالتزامن مع شمعة رفض علوية.',
      summaryEn: 'Regular bearish RSI divergence paired with upper wick rejection candle.',
      hasDivergence: true,
    };
  }

  if (div.bull && lowerWickRatio >= 0.38 && c.close > c.open && rsiValue <= 42) {
    const p: TrapPattern = 'RSI_DIVERGENCE_LONG';
    return {
      direction: 'BOTTOM_LONG',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: 0.78,
      summaryAr: 'دايفرجنس صاعد واضح على مؤشر RSI بالتزامن مع شمعة رفض سفلية.',
      summaryEn: 'Regular bullish RSI divergence paired with lower wick rejection candle.',
      hasDivergence: true,
    };
  }

  return null;
}
