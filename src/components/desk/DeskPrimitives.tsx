import type { ReactNode } from 'react';
import type { AnalysisSnapshot, MarketRegime } from '../../quant/types';

export const REGIME_KEYS: MarketRegime[] = ['BULLISH', 'RANGING', 'BEARISH'];

export function computeRealSessionMetrics(snapshot: AnalysisSnapshot | null) {
  if (!snapshot || snapshot.candles.length === 0) {
    return {
      vwap: 0,
      poc: 0,
      buyPct: 50,
      sellPct: 50,
      recentDelta: 0,
      adx: 0,
      atr: 0,
      sessionAr: '—',
      sessionEn: '—',
    };
  }
  const bars = snapshot.candles;
  const slice = bars.slice(-96);
  let pv = 0;
  let volSum = 0;
  let minP = Infinity;
  let maxP = -Infinity;
  for (const b of slice) {
    const typ = (b.high + b.low + b.close) / 3;
    pv += typ * b.volume;
    volSum += b.volume;
    if (b.low < minP) minP = b.low;
    if (b.high > maxP) maxP = b.high;
  }
  const vwap = volSum > 0 ? pv / volSum : bars[bars.length - 1].close;

  let poc = vwap;
  if (Number.isFinite(minP) && Number.isFinite(maxP) && maxP > minP) {
    const bins = 24;
    const step = (maxP - minP) / bins;
    const volBins = new Array<number>(bins).fill(0);
    for (const b of slice) {
      const typ = (b.high + b.low + b.close) / 3;
      const idx = Math.min(bins - 1, Math.max(0, Math.floor((typ - minP) / step)));
      volBins[idx] += b.volume;
    }
    let bestIdx = 0;
    for (let k = 1; k < bins; k++) {
      if (volBins[k] > volBins[bestIdx]) bestIdx = k;
    }
    poc = minP + (bestIdx + 0.5) * step;
  }

  const lastDeltas = snapshot.barDelta.slice(-20);
  let buyVol = 0;
  let sellVol = 0;
  let netDelta = 0;
  for (const d of lastDeltas) {
    if (d >= 0) buyVol += d;
    else sellVol += Math.abs(d);
    netDelta += d;
  }
  const totalFlow = buyVol + sellVol;
  const buyPct = totalFlow > 0 ? Math.round((buyVol / totalFlow) * 100) : 50;
  const sellPct = 100 - buyPct;

  const lastIdx = bars.length - 1;
  const adx = snapshot.adx[lastIdx] ?? 0;
  const atr = snapshot.atr[lastIdx] ?? 0;

  const dt = new Date(bars[lastIdx].time * 1000);
  const mins = dt.getUTCHours() * 60 + dt.getUTCMinutes();
  let sessionAr = 'آسيا · بناء النطاق';
  let sessionEn = 'Asia · Range Build';
  if (mins >= 7 * 60 && mins < 12 * 60 + 30) {
    sessionAr = 'لندن · سيولة نشطة';
    sessionEn = 'London · Active';
  } else if (mins >= 12 * 60 + 30 && mins < 20 * 60) {
    sessionAr = 'نيويورك · ذروة الزخم';
    sessionEn = 'New York · Peak Flow';
  }

  return { vwap, poc, buyPct, sellPct, recentDelta: netDelta, adx, atr, sessionAr, sessionEn };
}

export function SectionLabel({
  children,
  right,
}: {
  children: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-2 px-0.5">
      <span className="text-[10.5px] font-semibold tracking-wide text-[var(--agq-subtle)]">
        {children}
      </span>
      {right}
    </div>
  );
}

export function SwitchKnob({ on }: { on: boolean }) {
  return (
    <span
      className={`relative inline-flex h-[19px] w-[34px] shrink-0 items-center rounded-full transition-colors duration-200 ${
        on ? 'bg-[var(--agq-gold)]' : 'bg-[var(--agq-border-strong)]'
      }`}
    >
      <span
        className={`absolute top-[2px] h-[15px] w-[15px] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.2)] transition-all duration-200 ${
          on ? 'end-[2px]' : 'start-[2px]'
        }`}
      />
    </span>
  );
}
