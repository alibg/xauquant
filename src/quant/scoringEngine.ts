import type { QuantSignal } from './types';

export const SCORING_ENGINE_VERSION = '2.7.0';

export type SignalTier =
  | 'WEAK'
  | 'MODERATE'
  | 'DEVELOPING'
  | 'HIGH_QUALITY'
  | 'EXCEPTIONAL';

export type ReversalLifecycleStage =
  | 'EARLY_WARNING'
  | 'DEVELOPING'
  | 'CONFIRMED'
  | 'FAILED'
  | 'CONTINUATION';

export interface ScoreComponent {
  key:
    | 'structure'
    | 'liquidity'
    | 'priceAction'
    | 'momentum'
    | 'volume'
    | 'mtf'
    | 'volatility';
  labelAr: string;
  labelEn: string;
  baseWeightPct: number;
  effectiveWeightPct: number;
  rawScore: number; // 0..100
  available: boolean;
}

export interface QuantitativeScoreBreakdown {
  version: string;
  totalScore: number; // 0..100 transparent confluence score (NOT win probability)
  tier: SignalTier;
  tierLabelAr: string;
  tierLabelEn: string;
  reversalStage: ReversalLifecycleStage;
  reversalLabelAr: string;
  reversalLabelEn: string;
  volumeAvailable: boolean;
  components: ScoreComponent[];
  disclaimerEn: string;
  disclaimerAr: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function classifyTier(score: number): { tier: SignalTier; ar: string; en: string } {
  if (score >= 90) return { tier: 'EXCEPTIONAL', ar: 'توافق استثنائي', en: 'Exceptional Confluence' };
  if (score >= 75) return { tier: 'HIGH_QUALITY', ar: 'فرصة عالية الجودة', en: 'High-Quality Setup' };
  if (score >= 60) return { tier: 'DEVELOPING', ar: 'فرصة قيد التطوّر', en: 'Developing Opportunity' };
  if (score >= 40) return { tier: 'MODERATE', ar: 'توافق متوسط', en: 'Moderate' };
  return { tier: 'WEAK', ar: 'ضعيف', en: 'Weak' };
}

/**
 * Transparent 0–100 quantitative confluence scoring model (Directive §6).
 * Missing volume data is NEVER treated as positive confirmation — its 10% weight is
 * re-normalized cleanly across the remaining available modules.
 */
export function computeQuantitativeScore(
  signal: QuantSignal,
  options?: { volumeAvailable?: boolean; isInvalidated?: boolean },
): QuantitativeScoreBreakdown {
  const hasFactor = (key: string) => signal.factors.some((f) => f.key === key && f.active);
  const volumeAvailable = options?.volumeAvailable ?? (signal.volRatioAtSignal > 0);
  const isShort = signal.direction === 'TOP_SHORT';

  // 1. Market Structure (20%)
  const choch = hasFactor('chochConfirm') ? 45 : 0;
  const fvgOb = hasFactor('fvgObConfluence') ? 35 : 0;
  const zone = hasFactor('zoneAlignment') ? 20 : 0;
  const structureRaw = clamp(choch + fvgOb + zone, 0, 100);

  // 2. Liquidity Analysis (20%)
  const trap = hasFactor('liquidityTrap') ? 60 : 0;
  const zoneExtreme =
    (isShort && signal.rangePositionPct >= 70) || (!isShort && signal.rangePositionPct <= 30) ? 40 : 18;
  const liquidityRaw = clamp(trap + zoneExtreme, 0, 100);

  // 3. Price Action (15%)
  const rejectionPts = clamp(signal.closeStrength * 100, 0, 100);
  const priceActionRaw = clamp(rejectionPts * 0.78 + (hasFactor('fvgObConfluence') ? 22 : 8), 0, 100);

  // 4. Momentum & Exhaustion (15%)
  const rsiEdge = isShort
    ? clamp(((signal.rsiAtSignal - 50) / 28) * 50, 0, 50)
    : clamp(((50 - signal.rsiAtSignal) / 28) * 50, 0, 50);
  const divPts = hasFactor('rsiDivergence') ? 35 : 0;
  const zPts = hasFactor('exhaustionZScore') ? 15 : 0;
  const momentumRaw = clamp(rsiEdge + divPts + zPts, 0, 100);

  // 5. Volume Confirmation (10% — neutral/excluded when feed lacks volume)
  const volumeRaw = volumeAvailable
    ? clamp(
        (hasFactor('volumeExpansion') ? 50 : 15) +
          (hasFactor('cvdDivergence') ? 35 : 0) +
          clamp((signal.volRatioAtSignal - 0.8) * 20, 0, 15),
        0,
        100,
      )
    : 0;

  // 6. Multi-Timeframe Alignment (10%)
  // engine.ts already computes mtfScore direction-aligned (+ = aligned with trade, - = opposing) for both longs & shorts
  const alignedMtf = signal.mtfScore;
  const mtfRaw = clamp(50 + alignedMtf * 0.5, 0, 100);

  // 7. Volatility & Market Conditions (10%)
  const atrHealthy = signal.atrPctRank >= 18 && signal.atrPctRank <= 85 ? 65 : 35;
  const adxTurn = signal.adxRollingOver ? 35 : signal.adxAtSignal >= 18 && signal.adxAtSignal <= 42 ? 22 : 10;
  const volatilityRaw = clamp(atrHealthy + adxTurn, 0, 100);

  const rawComponents: Array<Omit<ScoreComponent, 'effectiveWeightPct'>> = [
    { key: 'structure', labelAr: 'هيكل السوق', labelEn: 'Market Structure', baseWeightPct: 20, rawScore: Math.round(structureRaw), available: true },
    { key: 'liquidity', labelAr: 'تحليل السيولة', labelEn: 'Liquidity Analysis', baseWeightPct: 20, rawScore: Math.round(liquidityRaw), available: true },
    { key: 'priceAction', labelAr: 'السلوك السعري', labelEn: 'Price Action', baseWeightPct: 15, rawScore: Math.round(priceActionRaw), available: true },
    { key: 'momentum', labelAr: 'الزخم والإنهاك', labelEn: 'Momentum', baseWeightPct: 15, rawScore: Math.round(momentumRaw), available: true },
    { key: 'volume', labelAr: 'تأكيد الحجم', labelEn: 'Volume Confirmation', baseWeightPct: 10, rawScore: Math.round(volumeRaw), available: volumeAvailable },
    { key: 'mtf', labelAr: 'توافق الفريمات', labelEn: 'MTF Alignment', baseWeightPct: 10, rawScore: Math.round(mtfRaw), available: true },
    { key: 'volatility', labelAr: 'التقلب وظروف السوق', labelEn: 'Volatility & Regime', baseWeightPct: 10, rawScore: Math.round(volatilityRaw), available: true },
  ];

  const availableWeightSum = rawComponents.reduce((sum, c) => sum + (c.available ? c.baseWeightPct : 0), 0);
  const components: ScoreComponent[] = rawComponents.map((c) => ({
    ...c,
    effectiveWeightPct: c.available && availableWeightSum > 0
      ? Number(((c.baseWeightPct / availableWeightSum) * 100).toFixed(1))
      : 0,
  }));

  const totalScore = Math.round(
    clamp(
      components.reduce((acc, c) => acc + (c.available ? (c.rawScore * c.effectiveWeightPct) / 100 : 0), 0),
      0,
      100,
    ),
  );
  const tierMeta = classifyTier(totalScore);

  // Reversal lifecycle distinction (Directive §5)
  let reversalStage: ReversalLifecycleStage = 'EARLY_WARNING';
  let reversalLabelAr = 'تحذير انعكاس مبكر';
  let reversalLabelEn = 'Early Reversal Warning';

  if (options?.isInvalidated) {
    reversalStage = 'FAILED';
    reversalLabelAr = 'انعكاس فاشل / ملغى';
    reversalLabelEn = 'Failed Reversal';
  } else if (hasFactor('chochConfirm') && hasFactor('liquidityTrap') && totalScore >= 68) {
    reversalStage = 'CONFIRMED';
    reversalLabelAr = 'انعكاس مؤكد هيكلياً';
    reversalLabelEn = 'Structurally Confirmed Reversal';
  } else if ((hasFactor('liquidityTrap') || hasFactor('rsiDivergence')) && totalScore >= 52) {
    reversalStage = 'DEVELOPING';
    reversalLabelAr = 'انعكاس قيد التطوّر';
    reversalLabelEn = 'Developing Reversal';
  } else if ((isShort && signal.regimeAtSignal === 'BULLISH' && totalScore < 48) || (!isShort && signal.regimeAtSignal === 'BEARISH' && totalScore < 48)) {
    reversalStage = 'CONTINUATION';
    reversalLabelAr = 'استمرار اتجاه';
    reversalLabelEn = 'Trend Continuation';
  }

  return {
    version: SCORING_ENGINE_VERSION,
    totalScore,
    tier: tierMeta.tier,
    tierLabelAr: tierMeta.ar,
    tierLabelEn: tierMeta.en,
    reversalStage,
    reversalLabelAr,
    reversalLabelEn,
    volumeAvailable,
    components,
    disclaimerEn: 'Analytical confluence score (0–100), not a statistically proven probability of winning.',
    disclaimerAr: 'درجة توافق تحليلي (0–100) وليست احتمال فوز إحصائياً مضموناً.',
  };
}
