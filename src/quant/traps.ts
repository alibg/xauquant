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
  STOP_HUNT_LONG: { ar: 'صيد ستوبات + اندفاع صاعد', en: 'Stop Hunt + Displacement' },
  STOP_HUNT_SHORT: { ar: 'صيد ستوبات + اندفاع هابط', en: 'Stop Hunt + Displacement' },
  JUDAS_SWING_LONG: { ar: 'حركة يهوذا (شراء الجلسة)', en: 'Judas Swing Long' },
  JUDAS_SWING_SHORT: { ar: 'حركة يهوذا (بيع الجلسة)', en: 'Judas Swing Short' },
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

  const div = detectRsiDivergence(confirmedSwings, barIndex, rsiValue, c.low, c.high);
  const isIntraday = interval === '1m' || interval === '5m' || interval === '15m' || interval === '1h';
  const session = isIntraday ? isKillzoneUtc(c.time) : null;

  // --- TOP / BEARISH REVERSAL PATTERNS ---
  const sweptKeyHigh = c.high > keyHigh && c.close < keyHigh;
  const swept20High = c.high > prior20High && c.close < prior20High;
  const prevSweptHigh = prev.high > prior20High && c.close < prior20High && c.close < c.open;

  if (session && (sweptKeyHigh || swept20High) && (upperWickRatio >= 0.36 || c.close < c.open)) {
    const p: TrapPattern = 'JUDAS_SWING_SHORT';
    return {
      direction: 'TOP_SHORT',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: 0.9,
      summaryAr: `سحب سيولة فوق القمة خلال افتتاح جلسة ${session === 'LONDON' ? 'لندن' : 'نيويورك'} ثم إغلاق هابط داخل النطاق.`,
      summaryEn: `Liquidity sweep above prior high during ${session} open followed by rejection close back inside range.`,
      hasDivergence: div.bear,
    };
  }

  if (sweptKeyHigh && (upperWickRatio >= 0.44 || volRatio >= 1.25)) {
    const p: TrapPattern = 'WYCKOFF_UTAD';
    return {
      direction: 'TOP_SHORT',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: 0.88,
      summaryAr: `اختراق كاذب أعلى قمة هيكلية مؤكدة مع ذيل رفض ${(upperWickRatio * 100).toFixed(0)}% وإغلاق داخل النطاق.`,
      summaryEn: `False breakout above confirmed swing high with ${(upperWickRatio * 100).toFixed(0)}% rejection wick and close back inside.`,
      hasDivergence: div.bear,
    };
  }

  if ((swept20High || prevSweptHigh) && c.close < c.open) {
    const p: TrapPattern = 'TURTLE_SOUP_SHORT';
    return {
      direction: 'TOP_SHORT',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: 0.82,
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
      strength: 0.84,
      summaryAr: 'ضرب ستوبات المشترين أعلى القمة السابقة تبعه شمعة اندفاع بيعية قوية.',
      summaryEn: 'Sweep above swing high followed by strong bearish displacement engulfing candle.',
      hasDivergence: div.bear,
    };
  }

  // --- BOTTOM / BULLISH REVERSAL PATTERNS ---
  const sweptKeyLow = c.low < keyLow && c.close > keyLow;
  const swept20Low = c.low < prior20Low && c.close > prior20Low;
  const prevSweptLow = prev.low < prior20Low && c.close > prior20Low && c.close > c.open;

  if (session && (sweptKeyLow || swept20Low) && (lowerWickRatio >= 0.36 || c.close > c.open)) {
    const p: TrapPattern = 'JUDAS_SWING_LONG';
    return {
      direction: 'BOTTOM_LONG',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: 0.9,
      summaryAr: `سحب سيولة أسفل القاع خلال افتتاح جلسة ${session === 'LONDON' ? 'لندن' : 'نيويورك'} ثم ارتداد صاعد داخل النطاق.`,
      summaryEn: `Liquidity sweep below prior low during ${session} open followed by bullish reclaim inside range.`,
      hasDivergence: div.bull,
    };
  }

  if (sweptKeyLow && (lowerWickRatio >= 0.44 || volRatio >= 1.25)) {
    const p: TrapPattern = 'WYCKOFF_SPRING';
    return {
      direction: 'BOTTOM_LONG',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: 0.88,
      summaryAr: `كسر كاذب أسفل قاع هيكلي مؤكد مع ذيل رفض ${(lowerWickRatio * 100).toFixed(0)}% واستعادة سريعة للنطاق.`,
      summaryEn: `False breakdown below confirmed swing low with ${(lowerWickRatio * 100).toFixed(0)}% rejection wick and reclaim.`,
      hasDivergence: div.bull,
    };
  }

  if ((swept20Low || prevSweptLow) && c.close > c.open) {
    const p: TrapPattern = 'TURTLE_SOUP_LONG';
    return {
      direction: 'BOTTOM_LONG',
      pattern: p,
      labelAr: PATTERN_LABELS[p].ar,
      labelEn: PATTERN_LABELS[p].en,
      strength: 0.82,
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
      strength: 0.84,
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
