import type { Candle, Timeframe } from './types';

export const FAST_LOOKBACK_BARS = 1200;
export const DEEP_LOOKBACK_BARS = 10000;
export const DEEP_READY_THRESHOLD = 9000;
export const CORE_TRAINING_TIMEFRAMES: Timeframe[] = ['5m', '15m', '1h', '4h', '1d'];
export const TARGET_RESOLVED_TRADES = 100;

export type TrainingMaturityTier = 'SEED' | 'BUILDING' | 'MATURING' | 'DEEP';

export interface ArchivedTimeframeSummary {
  interval: Timeframe;
  barCount: number;
  updatedAt: string | null;
  source: string | null;
  isDeep: boolean;
}

export interface TrainingMaturityReport {
  tier: TrainingMaturityTier;
  barProgressPct: number;
  tradeProgressPct: number;
  labelAr: string;
  labelEn: string;
  noteAr: string;
  noteEn: string;
  targetBars: number;
  targetTrades: number;
}

export interface TrainingSpan {
  startDate: string | null;
  endDate: string | null;
  days: number;
}

export function formatTrainingSpan(candles: Candle[]): TrainingSpan {
  if (!candles || candles.length === 0) {
    return { startDate: null, endDate: null, days: 0 };
  }
  const firstSec = candles[0].time;
  const lastSec = candles[candles.length - 1].time;
  if (!Number.isFinite(firstSec) || !Number.isFinite(lastSec) || lastSec < firstSec) {
    return { startDate: null, endDate: null, days: 0 };
  }
  const startDate = new Date(firstSec * 1000).toISOString().slice(0, 10);
  const endDate = new Date(lastSec * 1000).toISOString().slice(0, 10);
  const days = Math.max(1, Math.round((lastSec - firstSec) / 86_400));
  return { startDate, endDate, days };
}

export function evaluateTrainingMaturity(params: {
  activeBars: number;
  archivedBars: number;
  resolvedTrades: number;
  personalClosed: number;
  interval: Timeframe;
}): TrainingMaturityReport {
  const effectiveBars = Math.max(params.activeBars, params.archivedBars);
  const barProgressPct = Math.max(0, Math.min(100, Math.round((effectiveBars / DEEP_LOOKBACK_BARS) * 100)));
  const tradeProgressPct = Math.max(
    0,
    Math.min(100, Math.round((params.resolvedTrades / TARGET_RESOLVED_TRADES) * 100)),
  );

  // Higher timeframes naturally emit fewer trades per 10000 bars than intraday frames
  const highTf = params.interval === '4h' || params.interval === '1d' || params.interval === '1w';
  const targetTrades = highTf ? 45 : TARGET_RESOLVED_TRADES;

  if (effectiveBars >= DEEP_READY_THRESHOLD && params.resolvedTrades >= targetTrades) {
    return {
      tier: 'DEEP',
      barProgressPct,
      tradeProgressPct: Math.min(100, Math.round((params.resolvedTrades / targetTrades) * 100)),
      labelAr: 'عميق · ناضج',
      labelEn: 'Deep · Mature',
      noteAr: `تعلّم إحصائي مستقر على ${params.resolvedTrades} صفقة مغلقة و${params.personalClosed} صفقة شخصية مسجلة.`,
      noteEn: `Statistically stable across ${params.resolvedTrades} closed causal trades and ${params.personalClosed} personal trades.`,
      targetBars: DEEP_LOOKBACK_BARS,
      targetTrades,
    };
  }

  if (effectiveBars >= 2000 || params.resolvedTrades >= Math.round(targetTrades * 0.45)) {
    return {
      tier: 'MATURING',
      barProgressPct,
      tradeProgressPct: Math.min(100, Math.round((params.resolvedTrades / targetTrades) * 100)),
      labelAr: 'جيد · يتراكم',
      labelEn: 'Good · Maturing',
      noteAr: `السجل أعمق الآن (${effectiveBars} شمعة). الهدف للثقة الإحصائية الأعلى هو ${targetTrades} صفقة مغلقة.`,
      noteEn: `History is deepening (${effectiveBars} bars). Target ${targetTrades} closed trades for stronger confidence.`,
      targetBars: DEEP_LOOKBACK_BARS,
      targetTrades,
    };
  }

  if (effectiveBars >= 700 || params.resolvedTrades >= 12) {
    return {
      tier: 'BUILDING',
      barProgressPct,
      tradeProgressPct: Math.min(100, Math.round((params.resolvedTrades / targetTrades) * 100)),
      labelAr: 'قيد التعميق',
      labelEn: 'Deepening',
      noteAr: `عيّنة متوسطة (${params.resolvedTrades} صفقة). التعميق التلقائي يرفع العمق حتى ${DEEP_LOOKBACK_BARS} شمعة.`,
      noteEn: `Moderate sample (${params.resolvedTrades} trades). Auto-deepening expands history up to ${DEEP_LOOKBACK_BARS} bars.`,
      targetBars: DEEP_LOOKBACK_BARS,
      targetTrades,
    };
  }

  return {
    tier: 'SEED',
    barProgressPct,
    tradeProgressPct: Math.min(100, Math.round((params.resolvedTrades / targetTrades) * 100)),
    labelAr: 'عيّنة أولية',
    labelEn: 'Seed Sample',
    noteAr: 'العينة ما تزال صغيرة إحصائياً — اضغط «تعميق» أو اترك الوضع التلقائي يملأ الأرشيف.',
    noteEn: 'Sample is still small — tap Deepen or leave Auto-Training enabled to fill the archive.',
    targetBars: DEEP_LOOKBACK_BARS,
    targetTrades,
  };
}
