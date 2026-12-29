import type { Candle, Timeframe } from './types';

export const DATA_QUALITY_VERSION = '2.7.0';

export type DataConnectionStatus =
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'DELAYED'
  | 'SYNCHRONIZING'
  | 'HISTORICAL_ONLY'
  | 'LIVE_UNAVAILABLE';

export interface DataQualityIssue {
  code:
    | 'EMPTY_DATASET'
    | 'INVALID_OHLC'
    | 'DUPLICATE_TIMESTAMP'
    | 'MISSING_INTERVALS'
    | 'NON_MONOTONIC_TIME'
    | 'OUTLIER_SPIKE'
    | 'HIGH_ZERO_VOLUME'
    | 'STALE_FEED'
    | 'FALLBACK_SOURCE';
  severity: 'INFO' | 'WARN' | 'ERROR';
  count: number;
  messageEn: string;
  messageAr: string;
}

export interface DataQualityReport {
  version: string;
  status: DataConnectionStatus;
  qualityScore: number; // 0..100
  barCount: number;
  expectedIntervalSec: number;
  duplicateCount: number;
  invalidOhlcCount: number;
  missingIntervalsCount: number;
  nonMonotonicCount: number;
  outlierCount: number;
  zeroVolumeCount: number;
  zeroVolumePct: number;
  firstTimestamp: number | null;
  lastTimestamp: number | null;
  ageSeconds: number | null;
  source: string;
  fetchedAt: string;
  volumeAvailable: boolean;
  isLive: boolean;
  isDelayed: boolean;
  issues: DataQualityIssue[];
}

export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
  '1w': 604800,
};

export function isValidOhlcBar(c: Candle): boolean {
  if (
    !Number.isFinite(c.time) ||
    c.time <= 0 ||
    !Number.isFinite(c.open) ||
    c.open <= 0 ||
    !Number.isFinite(c.high) ||
    c.high <= 0 ||
    !Number.isFinite(c.low) ||
    c.low <= 0 ||
    !Number.isFinite(c.close) ||
    c.close <= 0
  ) {
    return false;
  }
  if (!Number.isFinite(c.volume) || c.volume < 0) return false;
  if (c.high < Math.max(c.open, c.close)) return false;
  if (c.low > Math.min(c.open, c.close)) return false;
  if (c.high < c.low) return false;
  return true;
}

/**
 * Deduplicates, sorts chronologically, and drops corrupt OHLC bars without ever inventing missing candles.
 */
export function sanitizeAndNormalizeCandles(raw: Candle[]): {
  candles: Candle[];
  droppedInvalid: number;
  deduplicated: number;
  nonMonotonic: number;
} {
  let droppedInvalid = 0;
  let deduplicated = 0;
  let nonMonotonic = 0;
  let prevRawTime = -Infinity;
  const byTime = new Map<number, Candle>();

  for (const c of raw) {
    if (!Number.isFinite(c.time) || c.time <= 0) {
      droppedInvalid += 1;
      continue;
    }
    if (c.time < prevRawTime) nonMonotonic += 1;
    prevRawTime = c.time;

    if (!isValidOhlcBar(c)) {
      droppedInvalid += 1;
      continue;
    }
    const normalizedTime = Math.floor(c.time);
    if (byTime.has(normalizedTime)) {
      deduplicated += 1;
    }
    byTime.set(normalizedTime, {
      time: normalizedTime,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
    });
  }

  const candles = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  return { candles, droppedInvalid, deduplicated, nonMonotonic };
}

/**
 * Evaluates raw market candles for institutional data quality and truthful source reliability status.
 * Never fabricates missing prices or labels stale/offline data as live.
 */
export function evaluateDataQuality(params: {
  candles: Candle[];
  interval: Timeframe;
  source: string;
  fetchedAt: string;
  isLive: boolean;
  isFallback?: boolean;
  nowMs?: number;
}): DataQualityReport {
  const { candles: raw, interval, source, fetchedAt, isLive, isFallback = false } = params;
  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  const expectedIntervalSec = TIMEFRAME_SECONDS[interval];
  const issues: DataQualityIssue[] = [];

  if (!raw || raw.length === 0) {
    issues.push({
      code: 'EMPTY_DATASET',
      severity: 'ERROR',
      count: 1,
      messageEn: 'DATA UNAVAILABLE — no market candles returned from source.',
      messageAr: 'البيانات غير متاحة — لم يُرجع المصدر أي شموع سوقية.',
    });
    return {
      version: DATA_QUALITY_VERSION,
      status: 'LIVE_UNAVAILABLE',
      qualityScore: 0,
      barCount: 0,
      expectedIntervalSec,
      duplicateCount: 0,
      invalidOhlcCount: 0,
      missingIntervalsCount: 0,
      nonMonotonicCount: 0,
      outlierCount: 0,
      zeroVolumeCount: 0,
      zeroVolumePct: 100,
      firstTimestamp: null,
      lastTimestamp: null,
      ageSeconds: null,
      source,
      fetchedAt,
      volumeAvailable: false,
      isLive: false,
      isDelayed: false,
      issues,
    };
  }

  const norm = sanitizeAndNormalizeCandles(raw);
  const clean = norm.candles;

  let missingIntervalsCount = 0;
  let zeroVolumeCount = 0;
  const ranges: number[] = [];

  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (c.volume <= 0) zeroVolumeCount += 1;
    ranges.push(Math.max(1e-8, c.high - c.low));
    if (i > 0) {
      const gap = c.time - clean[i - 1].time;
      // Only flag genuine gaps larger than expected step (ignore weekend closure > 40h on intraday frames)
      const isWeekendGap =
        (interval === '1m' || interval === '5m' || interval === '15m' || interval === '30m' || interval === '1h' || interval === '4h') &&
        gap >= 36 * 3600 &&
        gap <= 72 * 3600;
      if (!isWeekendGap && gap > expectedIntervalSec * 1.5) {
        missingIntervalsCount += Math.min(50, Math.floor(gap / expectedIntervalSec) - 1);
      }
    }
  }

  const sortedRanges = [...ranges].sort((a, b) => a - b);
  const medianRange = sortedRanges[Math.floor(sortedRanges.length / 2)] ?? 1;
  let outlierCount = 0;
  for (const r of ranges) {
    if (r > medianRange * 8.5) outlierCount += 1;
  }

  const firstTimestamp = clean.length > 0 ? clean[0].time : null;
  const lastTimestamp = clean.length > 0 ? clean[clean.length - 1].time : null;
  const ageSeconds = lastTimestamp !== null ? Math.max(0, nowSec - lastTimestamp) : null;
  const zeroVolumePct = clean.length > 0 ? Number(((zeroVolumeCount / clean.length) * 100).toFixed(1)) : 100;
  const volumeAvailable = zeroVolumePct < 80;

  // Determine stale threshold conservatively by timeframe
  const staleThresholdSec = Math.max(expectedIntervalSec * 3.5, 240);
  const isDelayed = isLive && ageSeconds !== null && ageSeconds > staleThresholdSec && interval !== '1w' && interval !== '1d';

  let status: DataConnectionStatus = 'CONNECTED';
  if (isFallback || (!isLive && clean.length === 0)) {
    status = 'LIVE_UNAVAILABLE';
  } else if (!isLive) {
    status = 'HISTORICAL_ONLY';
  } else if (isDelayed) {
    status = 'DELAYED';
  }

  let score = 100;
  if (isFallback) {
    score -= 60;
    issues.push({
      code: 'FALLBACK_SOURCE',
      severity: 'ERROR',
      count: 1,
      messageEn: 'Live feed unavailable — dataset is historical/fallback only.',
      messageAr: 'البث الحي غير متاح — البيانات المعروضة تاريخية/احتياطية فقط.',
    });
  }
  if (norm.droppedInvalid > 0) {
    score -= Math.min(35, norm.droppedInvalid * 6);
    issues.push({
      code: 'INVALID_OHLC',
      severity: 'ERROR',
      count: norm.droppedInvalid,
      messageEn: `${norm.droppedInvalid} invalid OHLC bar(s) rejected.`,
      messageAr: `تم رفض ${norm.droppedInvalid} شمعة بقيم OHLC غير صالحة.`,
    });
  }
  if (norm.deduplicated > 0) {
    score -= Math.min(15, norm.deduplicated * 2);
    issues.push({
      code: 'DUPLICATE_TIMESTAMP',
      severity: 'WARN',
      count: norm.deduplicated,
      messageEn: `${norm.deduplicated} duplicate timestamp(s) removed.`,
      messageAr: `تمت إزالة ${norm.deduplicated} طابع زمني مكرر.`,
    });
  }
  if (norm.nonMonotonic > 0) {
    score -= Math.min(10, norm.nonMonotonic * 2);
    issues.push({
      code: 'NON_MONOTONIC_TIME',
      severity: 'WARN',
      count: norm.nonMonotonic,
      messageEn: `${norm.nonMonotonic} out-of-order candle(s) re-sorted chronologically.`,
      messageAr: `تمت إعادة ترتيب ${norm.nonMonotonic} شمعة زمنياً.`,
    });
  }
  if (missingIntervalsCount > 0) {
    score -= Math.min(20, Math.round(missingIntervalsCount * 0.5));
    issues.push({
      code: 'MISSING_INTERVALS',
      severity: missingIntervalsCount > 10 ? 'WARN' : 'INFO',
      count: missingIntervalsCount,
      messageEn: `${missingIntervalsCount} missing bar gap(s) detected (no synthetic fill applied).`,
      messageAr: `تم رصد ${missingIntervalsCount} فجوة زمنية بدون ملء مصطنع.`,
    });
  }
  if (outlierCount > 0) {
    score -= Math.min(15, outlierCount * 3);
    issues.push({
      code: 'OUTLIER_SPIKE',
      severity: 'WARN',
      count: outlierCount,
      messageEn: `${outlierCount} abnormal volatility spike(s) flagged (>8.5× median range).`,
      messageAr: `تم رصد ${outlierCount} قفزة سعرية شاذة (>8.5× متوسط المدى).`,
    });
  }
  if (!volumeAvailable) {
    score -= 12;
    issues.push({
      code: 'HIGH_ZERO_VOLUME',
      severity: 'INFO',
      count: zeroVolumeCount,
      messageEn: 'Volume largely unavailable on this feed — scoring weights exclude volume transparently.',
      messageAr: 'الحجم غير متاح في هذا المصدر — يتم تحييد وزن الحجم بشفافية في التقييم.',
    });
  }
  if (isDelayed && ageSeconds !== null) {
    score -= 15;
    issues.push({
      code: 'STALE_FEED',
      severity: 'WARN',
      count: ageSeconds,
      messageEn: `Data delayed by ~${Math.round(ageSeconds / 60)}m relative to UTC clock.`,
      messageAr: `البيانات متأخرة بنحو ${Math.round(ageSeconds / 60)} دقيقة عن التوقيت العالمي.`,
    });
  }

  return {
    version: DATA_QUALITY_VERSION,
    status,
    qualityScore: Math.max(0, Math.min(100, Math.round(score))),
    barCount: clean.length,
    expectedIntervalSec,
    duplicateCount: norm.deduplicated,
    invalidOhlcCount: norm.droppedInvalid,
    missingIntervalsCount,
    nonMonotonicCount: norm.nonMonotonic,
    outlierCount,
    zeroVolumeCount,
    zeroVolumePct,
    firstTimestamp,
    lastTimestamp,
    ageSeconds,
    source,
    fetchedAt,
    volumeAvailable,
    isLive: isLive && !isFallback && !isDelayed,
    isDelayed,
    issues,
  };
}
