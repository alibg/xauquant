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
  currentLow: number,
  currentHigh: number,
): { bull: boolean; bear: boolean } {
  const recentLows = confirmedSwings.filter((s) => s.type === 'LOW' && s.confirmIndex <= atIndex && atIndex - s.index <= 65);
  const recentHighs = confirmedSwings.filter((s) => s.type === 'HIGH' && s.confirmIndex <= atIndex && atIndex - s.index <= 65);

  let bull = false;
  if (recentLows.length >= 1) {
    const ref = recentLows[recentLows.length - 1];
    if (currentLow <= ref.price && currentRsi > ref.rsi + 3.2 && currentRsi < 46) {
      bull = true;
    }
  }

  let bear = false;
  if (recentHighs.length >= 1) {
    const ref = recentHighs[recentHighs.length - 1];
    if (currentHigh >= ref.price && currentRsi < ref.rsi - 3.2 && currentRsi > 54) {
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
  const tol = atrValue * 0.28;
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

export function detectReversalTrapAtBar(
  candles: Candle[],
  barIndex: number,
  interval: Timeframe,
  confirmedSwings: SwingPoint[],
  atrValue: number,
  rsiValue: number,
  volRatio: number,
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

  // 20-bar prior high/low (strictly excluding current bar)
  let prior20High = -Infinity;
  let prior20Low = Infinity;
  for (let j = barIndex - 20; j < barIndex; j++) {
    if (candles[j].high > prior20High) prior20High = candles[j].high;
    if (candles[j].low < prior20Low) prior20Low = candles[j].low;
  }

  const recentHighs = confirmedSwings.filter((s) => s.type === 'HIGH' && s.confirmIndex <= barIndex && barIndex - s.index <= 80);
  const recentLows = confirmedSwings.filter((s) => s.type === 'LOW' && s.confirmIndex <= barIndex && barIndex - s.index <= 80);
  const keyHigh = recentHighs.length > 0 ? recentHighs[recentHighs.length - 1].price : prior20High;
  const keyLow = recentLows.length > 0 ? recentLows[recentLows.length - 1].price : prior20Low;

  // Institutional liquidity pools: Confirmed Swing Equal Highs/Lows + Prior Day/Week highs/lows
  const eqHigh = findEqualLiquidityLevel(confirmedSwings, barIndex, atrValue, 'HIGH');
  const eqLow = findEqualLiquidityLevel(confirmedSwings, barIndex, atrValue, 'LOW');
  const keyLvls = computeKeyLevels(candles, barIndex);

  const div = detectRsiDivergence(confirmedSwings, barIndex, rsiValue, c.low, c.high);
  const isIntraday = interval === '1m' || interval === '5m' || interval === '15m' || interval === '1h';
  const session = isIntraday ? isKillzoneUtc(c.time) : null;

  // --- TOP / BEARISH INSTITUTIONAL MANIPULATION PATTERNS ---
  const sweptKeyHigh = c.high > keyHigh && c.close < keyHigh;
  const swept20High = c.high > prior20High && c.close < prior20High;
  const prevSweptHigh = prev.high > prior20High && c.close < prior20High && c.close < c.open;
  const sweptInstHigh =
    (eqHigh !== null && c.high > eqHigh && c.close < eqHigh) ||
    (keyLvls.pdh !== null && c.high > keyLvls.pdh && c.close < keyLvls.pdh) ||
    (keyLvls.pwh !== null && c.high > keyLvls.pwh && c.close < keyLvls.pwh);

  if (
    session &&
    c.close < c.open &&
    (sweptKeyHigh || swept20High || sweptInstHigh) &&
    (upperWickRatio >= 0.34 || body >= 0.45 * atrValue)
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
    (sweptKeyHigh || sweptInstHigh) &&
    (upperWickRatio >= 0.38 || (volRatio >= 1.25 && upperWickRatio >= 0.28))
  ) {
    const p: TrapPattern = 'WYCKOFF_UTAD';
    return {
      direction: 'TOP_SHORT',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: sweptInstHigh ? 0.92 : 0.88,
      summaryAr: sweptInstHigh
        ? `تلاعب مؤسساتي أعلى سيولة قمم متساوية/يومية مع ذيل رفض ${(upperWickRatio * 100).toFixed(0)}% وإغلاق بيعي داخل النطاق.`
        : `اختراق كاذب أعلى قمة هيكلية مؤكدة مع ذيل رفض ${(upperWickRatio * 100).toFixed(0)}% وإغلاق بيعي داخل النطاق.`,
      summaryEn: sweptInstHigh
        ? `Institutional stop-run above equal/daily liquidity with ${(upperWickRatio * 100).toFixed(0)}% rejection wick and bearish reclaim.`
        : `False breakout above confirmed swing high with ${(upperWickRatio * 100).toFixed(0)}% rejection wick and bearish close inside.`,
      hasDivergence: div.bear,
    };
  }

  if (
    (swept20High || prevSweptHigh) &&
    c.close < c.open &&
    (upperWickRatio >= 0.32 || body >= 0.45 * atrValue)
  ) {
    const p: TrapPattern = 'TURTLE_SOUP_SHORT';
    return {
      direction: 'TOP_SHORT',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: 0.84,
      summaryAr: 'كسر قمة 20 شمعة ثم فشل فوري وإغلاق بيعي أسفل المستوى.',
      summaryEn: '20-bar breakout high swept and immediately rejected back below structure.',
      hasDivergence: div.bear,
    };
  }

  if (prev.high > keyHigh && c.close < c.open && body / atrValue >= 1.0 && c.close < prev.low) {
    const p: TrapPattern = 'STOP_HUNT_SHORT';
    return {
      direction: 'TOP_SHORT',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: 0.86,
      summaryAr: 'ضرب ستوبات المشترين أعلى القمة السابقة تبعه شمعة اندفاع بيعية قوية.',
      summaryEn: 'Sweep above swing high followed by strong bearish displacement engulfing candle.',
      hasDivergence: div.bear,
    };
  }

  // --- BOTTOM / BULLISH INSTITUTIONAL MANIPULATION PATTERNS ---
  const sweptKeyLow = c.low < keyLow && c.close > keyLow;
  const swept20Low = c.low < prior20Low && c.close > prior20Low;
  const prevSweptLow = prev.low < prior20Low && c.close > prior20Low && c.close > c.open;
  const sweptInstLow =
    (eqLow !== null && c.low < eqLow && c.close > eqLow) ||
    (keyLvls.pdl !== null && c.low < keyLvls.pdl && c.close > keyLvls.pdl) ||
    (keyLvls.pwl !== null && c.low < keyLvls.pwl && c.close > keyLvls.pwl);

  if (
    session &&
    c.close > c.open &&
    (sweptKeyLow || swept20Low || sweptInstLow) &&
    (lowerWickRatio >= 0.34 || body >= 0.45 * atrValue)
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
    (sweptKeyLow || sweptInstLow) &&
    (lowerWickRatio >= 0.38 || (volRatio >= 1.25 && lowerWickRatio >= 0.28))
  ) {
    const p: TrapPattern = 'WYCKOFF_SPRING';
    return {
      direction: 'BOTTOM_LONG',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: sweptInstLow ? 0.92 : 0.88,
      summaryAr: sweptInstLow
        ? `تلاعب مؤسساتي أسفل سيولة قيعان متساوية/يومية مع ذيل رفض ${(lowerWickRatio * 100).toFixed(0)}% واستعادة شرائية.`
        : `كسر كاذب أسفل قاع هيكلي مؤكد مع ذيل رفض ${(lowerWickRatio * 100).toFixed(0)}% واستعادة شرائية للنطاق.`,
      summaryEn: sweptInstLow
        ? `Institutional stop-run below equal/daily liquidity with ${(lowerWickRatio * 100).toFixed(0)}% rejection wick and bullish reclaim.`
        : `False breakdown below confirmed swing low with ${(lowerWickRatio * 100).toFixed(0)}% rejection wick and bullish reclaim.`,
      hasDivergence: div.bull,
    };
  }

  if (
    (swept20Low || prevSweptLow) &&
    c.close > c.open &&
    (lowerWickRatio >= 0.32 || body >= 0.45 * atrValue)
  ) {
    const p: TrapPattern = 'TURTLE_SOUP_LONG';
    return {
      direction: 'BOTTOM_LONG',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: 0.84,
      summaryAr: 'كسر قاع 20 شمعة ثم فشل فوري وإغلاق شرائي أعلى المستوى.',
      summaryEn: '20-bar breakdown low swept and immediately reclaimed above structure.',
      hasDivergence: div.bull,
    };
  }

  if (prev.low < keyLow && c.close > c.open && body / atrValue >= 1.0 && c.close > prev.high) {
    const p: TrapPattern = 'STOP_HUNT_LONG';
    return {
      direction: 'BOTTOM_LONG',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: 0.86,
      summaryAr: 'ضرب ستوبات البائعين أسفل القاع السابق تبعه شمعة اندفاع شرائية قوية.',
      summaryEn: 'Sweep below swing low followed by strong bullish displacement candle.',
      hasDivergence: div.bull,
    };
  }

  // Pure RSI divergence reversal at clear rejection candle
  if (div.bear && upperWickRatio >= 0.42 && c.close < c.open && rsiValue >= 60) {
    const p: TrapPattern = 'RSI_DIVERGENCE_SHORT';
    return {
      direction: 'TOP_SHORT',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: 0.72,
      summaryAr: 'دايفرجنس هابط واضح على مؤشر RSI بالتزامن مع شمعة رفض علوية.',
      summaryEn: 'Regular bearish RSI divergence paired with upper wick rejection candle.',
      hasDivergence: true,
    };
  }

  if (div.bull && lowerWickRatio >= 0.42 && c.close > c.open && rsiValue <= 40) {
    const p: TrapPattern = 'RSI_DIVERGENCE_LONG';
    return {
      direction: 'BOTTOM_LONG',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: 0.72,
      summaryAr: 'دايفرجنس صاعد واضح على مؤشر RSI بالتزامن مع شمعة رفض سفلية.',
      summaryEn: 'Regular bullish RSI divergence paired with lower wick rejection candle.',
      hasDivergence: true,
    };
  }

  return null;
}
