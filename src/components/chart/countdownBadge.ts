import { INTERVAL_SECONDS } from '../../../shared/marketCandleMath';
import type { Timeframe } from '../../quant/types';

export interface CountdownState {
  text: string;
  isUrgent: boolean;
  isClosed: boolean;
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

export function formatCandleCountdown(remainingSec: number): string {
  const safe = Math.max(0, Math.floor(remainingSec));
  if (safe >= 86400) {
    const days = Math.floor(safe / 86400);
    const hours = Math.floor((safe % 86400) / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    return `${days}d ${pad2(hours)}:${pad2(mins)}`;
  }
  if (safe >= 3600) {
    const hours = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const secs = safe % 60;
    return `${pad2(hours)}:${pad2(mins)}:${pad2(secs)}`;
  }
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${pad2(mins)}:${pad2(secs)}`;
}

/**
 * Returns New York DST offset in hours relative to UTC (EDT = -4, EST = -5).
 * US DST runs from the 2nd Sunday of March 02:00 EST (07:00 UTC)
 * until the 1st Sunday of November 02:00 EDT (06:00 UTC).
 */
export function getNewYorkUtcOffsetHours(unixSec: number): number {
  const d = new Date(unixSec * 1000);
  const year = d.getUTCFullYear();

  const marchFirstDow = new Date(Date.UTC(year, 2, 1)).getUTCDay();
  const secondSundayMarch = 1 + ((7 - marchFirstDow) % 7) + 7;
  const dstStartSec = Math.floor(Date.UTC(year, 2, secondSundayMarch, 7, 0, 0) / 1000);

  const novFirstDow = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  const firstSundayNov = 1 + ((7 - novFirstDow) % 7);
  const dstEndSec = Math.floor(Date.UTC(year, 10, firstSundayNov, 6, 0, 0) / 1000);

  return unixSec >= dstStartSec && unixSec < dstEndSec ? -4 : -5;
}

/** Returns true when spot XAUUSD is in its standard weekend closure (Fri 17:00 ET -> Sun 18:00 ET). */
export function isGoldSpotWeekendClosed(unixSec: number): boolean {
  const offsetHours = getNewYorkUtcOffsetHours(unixSec);
  const nyDate = new Date((unixSec + offsetHours * 3600) * 1000);
  const dow = nyDate.getUTCDay(); // 0=Sun .. 6=Sat
  const hour = nyDate.getUTCHours();
  if (dow === 6) return true;
  if (dow === 5 && hour >= 17) return true;
  if (dow === 0 && hour < 18) return true;
  return false;
}

/** Computes next New York 17:00 ET spot gold daily rollover Unix timestamp (UTC seconds). */
export function getNextGoldDailyRolloverSec(nowSec: number): number {
  const offsetHours = getNewYorkUtcOffsetHours(nowSec);
  const nyNow = new Date((nowSec + offsetHours * 3600) * 1000);
  const y = nyNow.getUTCFullYear();
  const m = nyNow.getUTCMonth();
  const day = nyNow.getUTCDate();
  const nyHour = nyNow.getUTCHours();

  // Candidate rollover is today 17:00 NY (or tomorrow 17:00 NY if already past 17:00)
  const targetDayOffset = nyHour >= 17 ? 1 : 0;
  const approxUtcSec = Math.floor(Date.UTC(y, m, day + targetDayOffset, 17 - offsetHours, 0, 0) / 1000);
  const targetOffset = getNewYorkUtcOffsetHours(approxUtcSec);
  return Math.floor(Date.UTC(y, m, day + targetDayOffset, 17 - targetOffset, 0, 0) / 1000);
}

/** Computes next Friday 17:00 ET spot gold weekly settlement Unix timestamp (UTC seconds). */
export function getNextGoldWeeklyCloseSec(nowSec: number): number {
  const offsetHours = getNewYorkUtcOffsetHours(nowSec);
  const nyNow = new Date((nowSec + offsetHours * 3600) * 1000);
  const y = nyNow.getUTCFullYear();
  const m = nyNow.getUTCMonth();
  const day = nyNow.getUTCDate();
  const dow = nyNow.getUTCDay(); // 0=Sun .. 5=Fri .. 6=Sat
  const nyHour = nyNow.getUTCHours();

  let daysUntilFri = (5 - dow + 7) % 7;
  if (daysUntilFri === 0 && nyHour >= 17) daysUntilFri = 7;

  const approxUtcSec = Math.floor(Date.UTC(y, m, day + daysUntilFri, 17 - offsetHours, 0, 0) / 1000);
  const targetOffset = getNewYorkUtcOffsetHours(approxUtcSec);
  return Math.floor(Date.UTC(y, m, day + daysUntilFri, 17 - targetOffset, 0, 0) / 1000);
}

export function computeCandleCountdownState(
  interval: Timeframe,
  lastCandleTimeSec: number,
  nowSec: number,
): CountdownState {
  const bucketSec = INTERVAL_SECONDS[interval];
  if (!Number.isFinite(bucketSec) || !Number.isFinite(lastCandleTimeSec) || !Number.isFinite(nowSec)) {
    return { text: '--:--', isUrgent: false, isClosed: false };
  }

  if (isGoldSpotWeekendClosed(nowSec)) {
    return { text: 'CLOSED', isUrgent: false, isClosed: true };
  }

  let closeTimeSec: number;
  if (interval === '1d') {
    closeTimeSec = getNextGoldDailyRolloverSec(nowSec);
  } else if (interval === '1w') {
    closeTimeSec = getNextGoldWeeklyCloseSec(nowSec);
  } else {
    closeTimeSec = lastCandleTimeSec + bucketSec;
  }

  const remainingSec = closeTimeSec - nowSec;
  if (remainingSec >= 0) {
    return {
      text: formatCandleCountdown(remainingSec),
      isUrgent: bucketSec <= 3600 && remainingSec <= 10,
      isClosed: false,
    };
  }
  if (remainingSec >= -60) {
    return {
      text: '00:00',
      isUrgent: true,
      isClosed: false,
    };
  }
  return {
    text: 'CLOSED',
    isUrgent: false,
    isClosed: true,
  };
}
