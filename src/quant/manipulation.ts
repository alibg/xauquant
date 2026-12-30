import { computeKeyLevels } from './indicators';
import type {
  AnalysisSnapshot,
  Candle,
  StructureBreak,
  SwingPoint,
} from './types';

export const MANIPULATION_ENGINE_VERSION = '1.0.0';

export type ManipulationPatternType =
  | 'LIQUIDITY_SWEEP'
  | 'STOP_HUNT'
  | 'FAKE_BREAKOUT'
  | 'BULL_TRAP'
  | 'BEAR_TRAP'
  | 'INDUCEMENT'
  | 'LIQUIDITY_GRAB'
  | 'FALSE_BOS'
  | 'FALSE_CHOCH'
  | 'DISPLACEMENT_TRAP';

export type ManipulationStatus =
  | 'POTENTIAL_MANIPULATION'
  | 'DEVELOPING_TRAP'
  | 'LIQUIDITY_SWEEP_DETECTED'
  | 'CONFIRMED_TRAP_PATTERN'
  | 'CONFIRMED_REVERSAL'
  | 'INVALIDATED_TRAP';

export interface ManipulationEvent {
  id: string;
  type: ManipulationPatternType;
  status: ManipulationStatus;
  direction: 'BULLISH' | 'BEARISH';
  barIndex: number;
  time: number;
  priceZone: {
    low: number;
    high: number;
    level: number;
  };
  /** Analytical evidence strength (0..100). NOT a calibrated statistical win rate. */
  evidenceScore: number;
  engineAgreementCount: number;
  confirmationLevel: number;
  invalidationLevel: number;
  volumeAvailable: boolean;
  labelAr: string;
  labelEn: string;
  evidenceAr: string[];
  evidenceEn: string[];
  conditionsAr: string[];
  conditionsEn: string[];
}

export interface InstitutionalManipulationReport {
  version: string;
  events: ManipulationEvent[];
  latestActive: ManipulationEvent | null;
  countsByStatus: Record<ManipulationStatus, number>;
  countsByType: Record<ManipulationPatternType, number>;
  summaryAr: string;
  summaryEn: string;
  disclaimerAr: string;
  disclaimerEn: string;
}

export const ALL_MANIPULATION_PATTERNS: readonly ManipulationPatternType[] = [
  'LIQUIDITY_SWEEP',
  'STOP_HUNT',
  'FAKE_BREAKOUT',
  'BULL_TRAP',
  'BEAR_TRAP',
  'INDUCEMENT',
  'LIQUIDITY_GRAB',
  'FALSE_BOS',
  'FALSE_CHOCH',
  'DISPLACEMENT_TRAP',
] as const;

export const ALL_MANIPULATION_STATUSES: readonly ManipulationStatus[] = [
  'POTENTIAL_MANIPULATION',
  'DEVELOPING_TRAP',
  'LIQUIDITY_SWEEP_DETECTED',
  'CONFIRMED_TRAP_PATTERN',
  'CONFIRMED_REVERSAL',
  'INVALIDATED_TRAP',
] as const;

const PATTERN_META: Record<
  ManipulationPatternType,
  { ar: string; en: string }
> = {
  LIQUIDITY_SWEEP: { ar: 'سحب سيولة', en: 'Liquidity Sweep' },
  STOP_HUNT: { ar: 'صيد أوامر وقف الخسارة', en: 'Stop Hunt' },
  FAKE_BREAKOUT: { ar: 'اختراق كاذب', en: 'Fake Breakout' },
  BULL_TRAP: { ar: 'مصيدة مشترين (Bull Trap)', en: 'Bull Trap' },
  BEAR_TRAP: { ar: 'مصيدة بائعين (Bear Trap)', en: 'Bear Trap' },
  INDUCEMENT: { ar: 'إغراء سعري (Inducement)', en: 'Inducement' },
  LIQUIDITY_GRAB: { ar: 'خطف سيولة سريع', en: 'Liquidity Grab' },
  FALSE_BOS: { ar: 'كسر هيكل كاذب (False BOS)', en: 'False BOS' },
  FALSE_CHOCH: { ar: 'تغير طابع كاذب (False CHoCH)', en: 'False CHoCH' },
  DISPLACEMENT_TRAP: { ar: 'مصيدة اندفاع سعري', en: 'Displacement Trap' },
};

const DISCLAIMER_AR =
  'يكشف هذا المحرك أنماطاً سعرية محتملة من البيانات المتاحة فقط، ولا يدّعي معرفة نوايا المؤسسات أو هوية منفذي الحركة. درجة الأدلة تحليلية وليست نسبة نجاح إحصائية.';
const DISCLAIMER_EN =
  'This engine identifies candidate price patterns from available market data only and never claims institutional intent or participant identity. Evidence scores are analytical, not calibrated win rates.';

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function findEqualPool(
  swings: SwingPoint[],
  barIndex: number,
  atr: number,
  side: 'HIGH' | 'LOW',
): number | null {
  const tol = atr * 0.35;
  const candidates: SwingPoint[] = [];
  for (let i = swings.length - 1; i >= 0; i--) {
    const s = swings[i];
    if (s.type !== side) continue;
    if (s.confirmIndex > barIndex) continue;
    if (barIndex - s.index > 110) break;
    candidates.push(s);
    if (candidates.length >= 10) break;
  }
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      if (Math.abs(candidates[i].price - candidates[j].price) <= tol) {
        return side === 'HIGH'
          ? Math.max(candidates[i].price, candidates[j].price)
          : Math.min(candidates[i].price, candidates[j].price);
      }
    }
  }
  return null;
}

function recentBreakBefore(
  breaks: StructureBreak[],
  barIndex: number,
  maxAge: number,
  direction: 'BULLISH' | 'BEARISH',
): StructureBreak | null {
  for (let i = breaks.length - 1; i >= 0; i--) {
    const b = breaks[i];
    if (b.index > barIndex) continue;
    if (barIndex - b.index > maxAge) return null;
    if (b.direction === direction) return b;
  }
  return null;
}

function computeVolumeRatioAt(candles: Candle[], idx: number): { ratio: number; available: boolean } {
  const vol = candles[idx].volume;
  if (!Number.isFinite(vol) || vol <= 0) return { ratio: 1, available: false };
  const start = Math.max(0, idx - 20);
  let sum = 0;
  let count = 0;
  for (let j = start; j < idx; j++) {
    const v = candles[j].volume;
    if (Number.isFinite(v) && v > 0) {
      sum += v;
      count++;
    }
  }
  if (count < 5 || sum <= 0) return { ratio: 1, available: false };
  return { ratio: vol / (sum / count), available: true };
}

function initCountsByStatus(): Record<ManipulationStatus, number> {
  return {
    POTENTIAL_MANIPULATION: 0,
    DEVELOPING_TRAP: 0,
    LIQUIDITY_SWEEP_DETECTED: 0,
    CONFIRMED_TRAP_PATTERN: 0,
    CONFIRMED_REVERSAL: 0,
    INVALIDATED_TRAP: 0,
  };
}

function initCountsByType(): Record<ManipulationPatternType, number> {
  return {
    LIQUIDITY_SWEEP: 0,
    STOP_HUNT: 0,
    FAKE_BREAKOUT: 0,
    BULL_TRAP: 0,
    BEAR_TRAP: 0,
    INDUCEMENT: 0,
    LIQUIDITY_GRAB: 0,
    FALSE_BOS: 0,
    FALSE_CHOCH: 0,
    DISPLACEMENT_TRAP: 0,
  };
}

function buildEmptyReport(): InstitutionalManipulationReport {
  return {
    version: MANIPULATION_ENGINE_VERSION,
    events: [],
    latestActive: null,
    countsByStatus: initCountsByStatus(),
    countsByType: initCountsByType(),
    summaryAr: 'لا توجد بيانات كافية لتحليل أنماط الخداع السعري بعد.',
    summaryEn: 'Insufficient bar history to evaluate price manipulation patterns.',
    disclaimerAr: DISCLAIMER_AR,
    disclaimerEn: DISCLAIMER_EN,
  };
}

/**
 * Resolves the lifecycle status of a detected manipulation event strictly using
 * closed/available bars in `[eventIdx, endIdx]` (zero look-ahead beyond `candles.length - 1`).
 */
function resolveEventStatus(
  candles: Candle[],
  eventIdx: number,
  endIdx: number,
  direction: 'BULLISH' | 'BEARISH',
  confirmationLevel: number,
  invalidationLevel: number,
  hasImmediateReversalConfirm: boolean,
  baseScore: number,
): ManipulationStatus {
  // Check subsequent available bars up to current endIdx strictly in chronological order
  for (let j = eventIdx + 1; j <= endIdx; j++) {
    const bar = candles[j];
    if (direction === 'BEARISH') {
      if (bar.close > invalidationLevel) return 'INVALIDATED_TRAP';
      if (bar.close < confirmationLevel) return 'CONFIRMED_REVERSAL';
    } else {
      if (bar.close < invalidationLevel) return 'INVALIDATED_TRAP';
      if (bar.close > confirmationLevel) return 'CONFIRMED_REVERSAL';
    }
  }

  if (hasImmediateReversalConfirm) return 'CONFIRMED_TRAP_PATTERN';
  if (baseScore >= 62) return 'LIQUIDITY_SWEEP_DETECTED';
  if (baseScore >= 46) return 'DEVELOPING_TRAP';
  return 'POTENTIAL_MANIPULATION';
}

/**
 * Strictly causal Institutional Manipulation Detection Engine for XAUUSD.
 * Every decision at bar `i` uses ONLY bars `<= i`, confirmed swings (`confirmIndex <= i`),
 * structure breaks (`index <= i`), and indicators at `i`. Lifecycle status updates only
 * from closed/available bars `<= candles.length - 1`.
 */
export function detectInstitutionalManipulation(
  snapshot: AnalysisSnapshot | null,
  maxEvents = 12,
): InstitutionalManipulationReport {
  if (!snapshot || snapshot.candles.length < 30) return buildEmptyReport();

  const { candles, swings, breaks, atr: atrArr, rsi: rsiArr } = snapshot;
  const endIdx = candles.length - 1;
  const lookbackStart = Math.max(25, candles.length - 160);
  const events: ManipulationEvent[] = [];

  for (let i = lookbackStart; i <= endIdx; i++) {
    const c = candles[i];
    const prev = candles[i - 1];
    const atrRaw = atrArr[i];
    const atr = Number.isFinite(atrRaw) && (atrRaw as number) > 0
      ? (atrRaw as number)
      : Math.max(0.01, c.high - c.low);
    const range = Math.max(0.0001, c.high - c.low);
    const body = Math.abs(c.close - c.open);
    const upperWick = c.high - Math.max(c.open, c.close);
    const lowerWick = Math.min(c.open, c.close) - c.low;
    const upperWickRatio = upperWick / range;
    const lowerWickRatio = lowerWick / range;
    const rsiRaw = rsiArr[i];
    const rsi = Number.isFinite(rsiRaw) ? (rsiRaw as number) : 50;
    const volInfo = computeVolumeRatioAt(candles, i);
    const volBoost = volInfo.available && volInfo.ratio >= 1.25 ? 10 : volInfo.available && volInfo.ratio >= 1.05 ? 4 : 0;

    // Strictly prior 20-bar range (indices [i-20, i-1])
    let priorHigh = -Infinity;
    let priorLow = Infinity;
    for (let j = i - 20; j < i; j++) {
      if (candles[j].high > priorHigh) priorHigh = candles[j].high;
      if (candles[j].low < priorLow) priorLow = candles[j].low;
    }

    // Confirmed swings available causally at bar i
    let lastSwingHigh: SwingPoint | null = null;
    let prevSwingHigh: SwingPoint | null = null;
    let lastSwingLow: SwingPoint | null = null;
    let prevSwingLow: SwingPoint | null = null;
    for (let k = swings.length - 1; k >= 0; k--) {
      const s = swings[k];
      if (s.confirmIndex > i) continue;
      if (s.type === 'HIGH') {
        if (!lastSwingHigh) lastSwingHigh = s;
        else if (!prevSwingHigh) prevSwingHigh = s;
      } else {
        if (!lastSwingLow) lastSwingLow = s;
        else if (!prevSwingLow) prevSwingLow = s;
      }
      if (prevSwingHigh && prevSwingLow) break;
    }

    const eqHigh = findEqualPool(swings, i, atr, 'HIGH');
    const eqLow = findEqualPool(swings, i, atr, 'LOW');
    const keyLvls = computeKeyLevels(candles, i);

    const highTargets = [lastSwingHigh?.price, eqHigh, keyLvls.pdh, keyLvls.pwh, priorHigh].filter(
      (v): v is number => v !== null && v !== undefined && Number.isFinite(v),
    );
    const lowTargets = [lastSwingLow?.price, eqLow, keyLvls.pdl, keyLvls.pwl, priorLow].filter(
      (v): v is number => v !== null && v !== undefined && Number.isFinite(v),
    );

    const recentBullBreak = recentBreakBefore(breaks, i - 1, 5, 'BULLISH');
    const recentBearBreak = recentBreakBefore(breaks, i - 1, 5, 'BEARISH');
    const currentBearChoch = breaks.some((b) => b.index === i && b.direction === 'BEARISH' && b.kind === 'CHoCH');
    const currentBullChoch = breaks.some((b) => b.index === i && b.direction === 'BULLISH' && b.kind === 'CHoCH');

    // ---------------- BEARISH MANIPULATION (UPSIDE SWEEP / TRAP) ----------------
    const sweptHighLvl = highTargets.find((lvl) => (c.high > lvl || prev.high > lvl) && c.close < lvl);
    const bearCloseRejection = c.close < c.open && (c.high - c.close) / range >= 0.52;
    const isStrongUpperWick = upperWickRatio >= 0.36;

    if (sweptHighLvl !== undefined && (isStrongUpperWick || bearCloseRejection)) {
      const sweepHigh = Math.max(c.high, prev.high > sweptHighLvl ? prev.high : c.high);
      const isDisplacementUpFailed =
        prev.close > prev.open &&
        Math.abs(prev.close - prev.open) >= atr * 0.9 &&
        c.close < prev.open &&
        c.close < sweptHighLvl;
      const isFalseChoch = recentBullBreak?.kind === 'CHoCH' && c.close < recentBullBreak.price;
      const isFalseBos = recentBullBreak?.kind === 'BOS' && c.close < recentBullBreak.price;
      const isBullTrap =
        c.close < sweptHighLvl &&
        prev.close > sweptHighLvl &&
        body >= atr * 0.45 &&
        c.close < c.open;
      const isStopHunt =
        (eqHigh !== null && sweepHigh > eqHigh && c.close < eqHigh) ||
        (keyLvls.pdh !== null && sweepHigh > keyLvls.pdh && c.close < keyLvls.pdh);
      const isInducement =
        lastSwingHigh !== null &&
        prevSwingHigh !== null &&
        lastSwingHigh.price < prevSwingHigh.price &&
        sweepHigh > lastSwingHigh.price &&
        sweepHigh < prevSwingHigh.price;
      const isLiquidityGrab = upperWickRatio >= 0.55 && upperWick >= atr * 0.55;
      const isFakeBreakout = prev.high > priorHigh && c.close < priorHigh;

      let type: ManipulationPatternType = 'LIQUIDITY_SWEEP';
      if (isFalseChoch) type = 'FALSE_CHOCH';
      else if (isFalseBos) type = 'FALSE_BOS';
      else if (isDisplacementUpFailed) type = 'DISPLACEMENT_TRAP';
      else if (isBullTrap) type = 'BULL_TRAP';
      else if (isStopHunt && bearCloseRejection) type = 'STOP_HUNT';
      else if (isInducement) type = 'INDUCEMENT';
      else if (isLiquidityGrab) type = 'LIQUIDITY_GRAB';
      else if (isFakeBreakout) type = 'FAKE_BREAKOUT';

      const engineChecks = [
        true, // liquidity level breach & reclaim
        isStrongUpperWick || bearCloseRejection,
        isStopHunt || isFalseBos || isFalseChoch || currentBearChoch,
        rsi >= 56,
        volInfo.available && volInfo.ratio >= 1.15,
      ];
      const engineAgreementCount = engineChecks.filter(Boolean).length;

      let score = 38;
      if (isStrongUpperWick) score += 12;
      if (bearCloseRejection) score += 12;
      if (isStopHunt) score += 11;
      if (isFalseChoch || isFalseBos || currentBearChoch) score += 13;
      if (rsi >= 60) score += 7;
      score += volBoost;
      const evidenceScore = clamp(Math.round(score), 0, 100);

      const confirmationLevel = round2(Math.min(c.low, prev.close) - atr * 0.12);
      const invalidationLevel = round2(sweepHigh + atr * 0.25);
      const status = resolveEventStatus(
        candles,
        i,
        endIdx,
        'BEARISH',
        confirmationLevel,
        invalidationLevel,
        currentBearChoch || (isDisplacementUpFailed && bearCloseRejection),
        evidenceScore,
      );

      const evidenceAr: string[] = [
        `اختراق سيولة علوية عند ${round2(sweptHighLvl)} ثم إغلاق عائد أسفل المستوى`,
      ];
      const evidenceEn: string[] = [
        `Price breached upside liquidity at ${round2(sweptHighLvl)} and closed back below`,
      ];
      if (isStrongUpperWick) {
        evidenceAr.push(`ذيل رفض علوي بنسبة ${Math.round(upperWickRatio * 100)}% من مدى الشمعة`);
        evidenceEn.push(`Upper rejection wick equals ${Math.round(upperWickRatio * 100)}% of bar range`);
      }
      if (isFalseChoch || isFalseBos || currentBearChoch) {
        evidenceAr.push('فشل كسر هيكل صاعد / ظهور كسر هيكل معاكس CHoCH');
        evidenceEn.push('Failed upside structure break / opposing bearish CHoCH present');
      }
      if (volInfo.available) {
        evidenceAr.push(`نسبة حجم التداول المتاح ${volInfo.ratio.toFixed(2)}×`);
        evidenceEn.push(`Available volume ratio ${volInfo.ratio.toFixed(2)}x`);
      } else {
        evidenceAr.push('حجم التداول غير متاح لهذه الشمعة (تم استبعاده من الترجيح)');
        evidenceEn.push('Volume unavailable on this bar (excluded from weighting)');
      }

      events.push({
        id: `manip-${i}-B-${type}`,
        type,
        status,
        direction: 'BEARISH',
        barIndex: i,
        time: c.time,
        priceZone: {
          low: round2(Math.min(sweptHighLvl, c.close)),
          high: round2(sweepHigh),
          level: round2(sweptHighLvl),
        },
        evidenceScore,
        engineAgreementCount,
        confirmationLevel,
        invalidationLevel,
        volumeAvailable: volInfo.available,
        labelAr: PATTERN_META[type].ar,
        labelEn: PATTERN_META[type].en,
        evidenceAr,
        evidenceEn,
        conditionsAr: [
          `التأكيد: إغلاق واضح أسفل ${confirmationLevel}`,
          `الإبطال: إغلاق واضح أعلى ${invalidationLevel}`,
        ],
        conditionsEn: [
          `Confirm: sustained close below ${confirmationLevel}`,
          `Invalidate: sustained close above ${invalidationLevel}`,
        ],
      });
      continue;
    }

    // ---------------- BULLISH MANIPULATION (DOWNSIDE SWEEP / TRAP) ----------------
    const sweptLowLvl = lowTargets.find((lvl) => (c.low < lvl || prev.low < lvl) && c.close > lvl);
    const bullCloseRejection = c.close > c.open && (c.close - c.low) / range >= 0.52;
    const isStrongLowerWick = lowerWickRatio >= 0.36;

    if (sweptLowLvl !== undefined && (isStrongLowerWick || bullCloseRejection)) {
      const sweepLow = Math.min(c.low, prev.low < sweptLowLvl ? prev.low : c.low);
      const isDisplacementDownFailed =
        prev.close < prev.open &&
        Math.abs(prev.close - prev.open) >= atr * 0.9 &&
        c.close > prev.open &&
        c.close > sweptLowLvl;
      const isFalseChoch = recentBearBreak?.kind === 'CHoCH' && c.close > recentBearBreak.price;
      const isFalseBos = recentBearBreak?.kind === 'BOS' && c.close > recentBearBreak.price;
      const isBearTrap =
        c.close > sweptLowLvl &&
        prev.close < sweptLowLvl &&
        body >= atr * 0.45 &&
        c.close > c.open;
      const isStopHunt =
        (eqLow !== null && sweepLow < eqLow && c.close > eqLow) ||
        (keyLvls.pdl !== null && sweepLow < keyLvls.pdl && c.close > keyLvls.pdl);
      const isInducement =
        lastSwingLow !== null &&
        prevSwingLow !== null &&
        lastSwingLow.price > prevSwingLow.price &&
        sweepLow < lastSwingLow.price &&
        sweepLow > prevSwingLow.price;
      const isLiquidityGrab = lowerWickRatio >= 0.55 && lowerWick >= atr * 0.55;
      const isFakeBreakout = prev.low < priorLow && c.close > priorLow;

      let type: ManipulationPatternType = 'LIQUIDITY_SWEEP';
      if (isFalseChoch) type = 'FALSE_CHOCH';
      else if (isFalseBos) type = 'FALSE_BOS';
      else if (isDisplacementDownFailed) type = 'DISPLACEMENT_TRAP';
      else if (isBearTrap) type = 'BEAR_TRAP';
      else if (isStopHunt && bullCloseRejection) type = 'STOP_HUNT';
      else if (isInducement) type = 'INDUCEMENT';
      else if (isLiquidityGrab) type = 'LIQUIDITY_GRAB';
      else if (isFakeBreakout) type = 'FAKE_BREAKOUT';

      const engineChecks = [
        true,
        isStrongLowerWick || bullCloseRejection,
        isStopHunt || isFalseBos || isFalseChoch || currentBullChoch,
        rsi <= 44,
        volInfo.available && volInfo.ratio >= 1.15,
      ];
      const engineAgreementCount = engineChecks.filter(Boolean).length;

      let score = 38;
      if (isStrongLowerWick) score += 12;
      if (bullCloseRejection) score += 12;
      if (isStopHunt) score += 11;
      if (isFalseChoch || isFalseBos || currentBullChoch) score += 13;
      if (rsi <= 40) score += 7;
      score += volBoost;
      const evidenceScore = clamp(Math.round(score), 0, 100);

      const confirmationLevel = round2(Math.max(c.high, prev.close) + atr * 0.12);
      const invalidationLevel = round2(sweepLow - atr * 0.25);
      const status = resolveEventStatus(
        candles,
        i,
        endIdx,
        'BULLISH',
        confirmationLevel,
        invalidationLevel,
        currentBullChoch || (isDisplacementDownFailed && bullCloseRejection),
        evidenceScore,
      );

      const evidenceAr: string[] = [
        `اختراق سيولة سفلية عند ${round2(sweptLowLvl)} ثم إغلاق عائد أعلى المستوى`,
      ];
      const evidenceEn: string[] = [
        `Price breached downside liquidity at ${round2(sweptLowLvl)} and closed back above`,
      ];
      if (isStrongLowerWick) {
        evidenceAr.push(`ذيل رفض سفلي بنسبة ${Math.round(lowerWickRatio * 100)}% من مدى الشمعة`);
        evidenceEn.push(`Lower rejection wick equals ${Math.round(lowerWickRatio * 100)}% of bar range`);
      }
      if (isFalseChoch || isFalseBos || currentBullChoch) {
        evidenceAr.push('فشل كسر هيكل هابط / ظهور كسر هيكل معاكس CHoCH');
        evidenceEn.push('Failed downside structure break / opposing bullish CHoCH present');
      }
      if (volInfo.available) {
        evidenceAr.push(`نسبة حجم التداول المتاح ${volInfo.ratio.toFixed(2)}×`);
        evidenceEn.push(`Available volume ratio ${volInfo.ratio.toFixed(2)}x`);
      } else {
        evidenceAr.push('حجم التداول غير متاح لهذه الشمعة (تم استبعاده من الترجيح)');
        evidenceEn.push('Volume unavailable on this bar (excluded from weighting)');
      }

      events.push({
        id: `manip-${i}-L-${type}`,
        type,
        status,
        direction: 'BULLISH',
        barIndex: i,
        time: c.time,
        priceZone: {
          low: round2(sweepLow),
          high: round2(Math.max(sweptLowLvl, c.close)),
          level: round2(sweptLowLvl),
        },
        evidenceScore,
        engineAgreementCount,
        confirmationLevel,
        invalidationLevel,
        volumeAvailable: volInfo.available,
        labelAr: PATTERN_META[type].ar,
        labelEn: PATTERN_META[type].en,
        evidenceAr,
        evidenceEn,
        conditionsAr: [
          `التأكيد: إغلاق واضح أعلى ${confirmationLevel}`,
          `الإبطال: إغلاق واضح أسفل ${invalidationLevel}`,
        ],
        conditionsEn: [
          `Confirm: sustained close above ${confirmationLevel}`,
          `Invalidate: sustained close below ${invalidationLevel}`,
        ],
      });
    }
  }

  // Deduplicate adjacent identical-direction clusters within 3 bars, keeping the stronger evidence event
  const compacted: ManipulationEvent[] = [];
  for (const ev of events) {
    const prev = compacted[compacted.length - 1];
    if (prev && prev.direction === ev.direction && ev.barIndex - prev.barIndex <= 3) {
      if (ev.evidenceScore >= prev.evidenceScore) {
        compacted[compacted.length - 1] = ev;
      }
    } else {
      compacted.push(ev);
    }
  }

  const recentEvents = compacted.slice(-Math.max(1, maxEvents));
  const countsByStatus = initCountsByStatus();
  const countsByType = initCountsByType();
  for (const ev of recentEvents) {
    countsByStatus[ev.status]++;
    countsByType[ev.type]++;
  }

  const latestActive =
    [...recentEvents].reverse().find((ev) => ev.status !== 'INVALIDATED_TRAP') ?? null;

  const summaryAr = latestActive
    ? `أحدث نمط نشط: ${latestActive.labelAr} (${latestActive.direction === 'BULLISH' ? 'صاعد محتمل' : 'هابط محتمل'}) بدرجة أدلة ${latestActive.evidenceScore}/100.`
    : 'لم يتم رصد نمط خداع سعري نشط غير مبطل في النافذة الحالية.';
  const summaryEn = latestActive
    ? `Latest active pattern: ${latestActive.labelEn} (${latestActive.direction === 'BULLISH' ? 'Bullish bias' : 'Bearish bias'}) with ${latestActive.evidenceScore}/100 evidence score.`
    : 'No active un-invalidated manipulation pattern detected in the current window.';

  return {
    version: MANIPULATION_ENGINE_VERSION,
    events: recentEvents,
    latestActive,
    countsByStatus,
    countsByType,
    summaryAr,
    summaryEn,
    disclaimerAr: DISCLAIMER_AR,
    disclaimerEn: DISCLAIMER_EN,
  };
}
