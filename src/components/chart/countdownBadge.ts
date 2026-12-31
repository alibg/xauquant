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

export function computeCandleCountdownState(
  interval: Timeframe,
  lastCandleTimeSec: number,
  nowSec: number,
): CountdownState {
  const bucketSec = INTERVAL_SECONDS[interval];
  if (!Number.isFinite(bucketSec) || !Number.isFinite(lastCandleTimeSec) || !Number.isFinite(nowSec)) {
    return { text: '--:--', isUrgent: false, isClosed: false };
  }
  const closeTimeSec = lastCandleTimeSec + bucketSec;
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
