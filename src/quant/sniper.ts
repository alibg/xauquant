import type {
  Candle,
  SniperScanState,
  SniperTarget,
  Timeframe,
} from './types';

export function getSniperWindowBars(interval: Timeframe): number {
  return interval === '1m' || interval === '5m' || interval === '15m' || interval === '30m' ? 60 : 30;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Strictly causal Sniper Expert scanner.
 * Scans only the trailing 60 bars (1m / 5m / 15m / 30m) or 30 bars (1h / 4h / 1d / 1w)
 * up to `candles.length - 1` with zero future look-ahead.
 */
export function computeSniperScanState(params: {
  interval: Timeframe;
  candles: Candle[];
  rsi: Array<number | null>;
  atr: Array<number | null>;
  zScore: number[];
}): SniperScanState | null {
  const { interval, candles, rsi, atr, zScore } = params;
  const n = candles.length;
  if (n < 15) return null;

  const windowBars = getSniperWindowBars(interval);
  const endBarIndex = n - 1;
  const startBarIndex = Math.max(0, endBarIndex - windowBars + 1);
  const currentCandle = candles[endBarIndex];
  const currentClose = currentCandle.close;
  const liveAtr = Math.max(
    1e-6,
    (atr[endBarIndex] ?? Math.abs(currentCandle.high - currentCandle.low)) || currentClose * 0.002,
  );

  const isSmallTf =
    interval === '1m' || interval === '5m' || interval === '15m' || interval === '30m';

  // Window extremes for relative structural prominence
  let winHigh = -Infinity;
  let winLow = Infinity;
  for (let i = startBarIndex; i <= endBarIndex; i++) {
    if (candles[i].high > winHigh) winHigh = candles[i].high;
    if (candles[i].low < winLow) winLow = candles[i].low;
  }
  const winSpan = Math.max(liveAtr * 0.5, winHigh - winLow);

  // Macro structural bounds (trailing ~220 bars) for Small TF Major Peak/Trough anchoring
  const macroStart = Math.max(0, endBarIndex - 220);
  let macroHigh = -Infinity;
  let macroLow = Infinity;
  for (let i = macroStart; i <= endBarIndex; i++) {
    if (candles[i].high > macroHigh) macroHigh = candles[i].high;
    if (candles[i].low < macroLow) macroLow = candles[i].low;
  }
  const macroSpan = Math.max(liveAtr, macroHigh - macroLow);

  const scoreCandidate = (i: number, side: 'TOP_SHORT' | 'BOTTOM_LONG'): SniperTarget => {
    const c = candles[i];
    const barAtr = Math.max(1e-6, atr[i] ?? liveAtr);
    const barSpan = Math.max(1e-6, c.high - c.low);
    const bodyTop = Math.max(c.open, c.close);
    const bodyBot = Math.min(c.open, c.close);
    const isShort = side === 'TOP_SHORT';
    const price = isShort ? c.high : c.low;

    // 1. Structural & Macro extreme proximity
    const extremeRatio = isShort
      ? clamp((c.high - winLow) / winSpan, 0, 1)
      : clamp((winHigh - c.low) / winSpan, 0, 1);
    const macroRatio = isShort
      ? clamp((c.high - macroLow) / macroSpan, 0, 1)
      : clamp((macroHigh - c.low) / macroSpan, 0, 1);

    const extremePts = isSmallTf
      ? macroRatio * 24 + extremeRatio * 14 // 0..38 heavily favoring Macro Peaks/Troughs
      : extremeRatio * 22; // 0..22 on Large TF so local micro pivots can shine

    // 2. Wick rejection & directional close confirmation
    const wickRatio = isShort ? (c.high - bodyTop) / barSpan : (bodyBot - c.low) / barSpan;
    const closeReject = isShort ? (c.high - c.close) / barSpan : (c.close - c.low) / barSpan;
    const wickPts = clamp(wickRatio * 0.55 + closeReject * 0.45, 0, 1) * (isSmallTf ? 20 : 28);

    // 3. Causal local pivot & sweep of prior bars strictly < i
    let sweptPrior = false;
    let isLocalExtreme = true;
    const sweepStart = Math.max(0, i - (isSmallTf ? 10 : 7));
    for (let k = sweepStart; k < i; k++) {
      if (isShort) {
        if (candles[k].high > c.high) isLocalExtreme = false;
        if (k < i - 1 && c.high > candles[k].high && c.close < candles[k].high) sweptPrior = true;
      } else {
        if (candles[k].low < c.low) isLocalExtreme = false;
        if (k < i - 1 && c.low < candles[k].low && c.close > candles[k].low) sweptPrior = true;
      }
    }
    const rightBound = Math.min(endBarIndex, i + 2);
    for (let k = i + 1; k <= rightBound; k++) {
      if (isShort && candles[k].high > c.high) isLocalExtreme = false;
      if (!isShort && candles[k].low < c.low) isLocalExtreme = false;
    }
    const structurePts = isSmallTf
      ? (isLocalExtreme ? 10 : 2) + (sweptPrior ? 10 : 0)
      : (isLocalExtreme ? 10 : 4) + (sweptPrior ? 14 : 0);

    // 4. Exhaustion via RSI & Z-Score
    const r = rsi[i] ?? 50;
    const z = zScore[i] ?? 0;
    const rsiEdge = isShort ? clamp((r - 50) / 25, 0, 1) : clamp((50 - r) / 25, 0, 1);
    const zEdge = isShort ? clamp(z / 2.2, 0, 1) : clamp(-z / 2.2, 0, 1);
    const exhaustPts = (rsiEdge * 0.5 + zEdge * 0.5) * (isSmallTf ? 14 : 12);

    // 5. Recency freshness inside the 60/30-bar radar window
    const ageBars = endBarIndex - i;
    const ageFrac = clamp(1 - ageBars / Math.max(1, windowBars), 0, 1);
    const freshnessPts = ageFrac * (isSmallTf ? 8 : 14);

    // Live distance in ATR from current close
    const distanceAtr = Number((Math.abs(price - currentClose) / liveAtr).toFixed(2));
    let rawScore = extremePts + wickPts + structurePts + exhaustPts + freshnessPts;
    if (isSmallTf && macroRatio < 0.52) {
      rawScore *= 0.82; // Demote mid-range micro noise on small timeframes
    }
    const score = Math.round(clamp(rawScore, 0, 100));

    const isMacroAnchor = macroRatio >= 0.72;
    const labelAr = isSmallTf
      ? isShort
        ? sweptPrior
          ? isMacroAnchor
            ? 'قنص قمة كبرى · سحب سيولة'
            : 'قنص قمة · سحب سيولة'
          : isMacroAnchor
            ? 'قمة كبرى · ارتكاز'
            : 'قمة مراقبة'
        : sweptPrior
          ? isMacroAnchor
            ? 'قاع كبير · سحب سيولة'
            : 'قنص قاع · سحب سيولة'
          : isMacroAnchor
            ? 'قاع كبير · ارتكاز'
            : 'قاع مراقبة'
      : isShort
        ? sweptPrior
          ? 'قنص موضعي قمة · سحب دقيق'
          : isLocalExtreme
            ? 'قمة محلية · ارتكاز دقيق'
            : 'قمة موضعية'
        : sweptPrior
          ? 'قنص موضعي قاع · سحب دقيق'
          : isLocalExtreme
            ? 'قاع محلي · ارتكاز دقيق'
            : 'قاع موضعي';

    const labelEn = isSmallTf
      ? isShort
        ? sweptPrior
          ? isMacroAnchor
            ? 'Macro Peak Snipe · Sweep'
            : 'Peak Snipe · Liquidity Sweep'
          : isMacroAnchor
            ? 'Macro Peak · Anchor'
            : 'Peak Watch'
        : sweptPrior
          ? isMacroAnchor
            ? 'Macro Trough Snipe · Sweep'
            : 'Trough Snipe · Liquidity Sweep'
          : isMacroAnchor
            ? 'Macro Trough · Anchor'
            : 'Trough Watch'
      : isShort
        ? sweptPrior
          ? 'Micro Peak Snipe · Sweep'
          : isLocalExtreme
            ? 'Local Peak · Precision Pivot'
            : 'Local Peak Watch'
        : sweptPrior
          ? 'Micro Trough Snipe · Sweep'
          : isLocalExtreme
            ? 'Local Trough · Precision Pivot'
            : 'Local Trough Watch';

    const barReversal = isShort ? c.close < c.open : c.close > c.open;
    const status: SniperTarget['status'] =
      distanceAtr <= 0.85 && score >= 60
        ? 'LOCKED'
        : sweptPrior || (barReversal && score >= 64)
          ? 'ARMED'
          : 'SCANNING';

    void barAtr;

    return {
      barIndex: i,
      time: c.time,
      direction: side,
      price: Number(price.toFixed(2)),
      score,
      wickRatio: Number(wickRatio.toFixed(2)),
      sweptPrior,
      distanceAtr,
      ageBars,
      status,
      labelAr,
      labelEn,
    };
  };

  let bestTop: SniperTarget | null = null;
  let bestBottom: SniperTarget | null = null;
  const topCandidates: SniperTarget[] = [];
  const bottomCandidates: SniperTarget[] = [];

  for (let i = startBarIndex; i <= endBarIndex; i++) {
    const c = candles[i];
    let peakBroken = false;
    let troughBroken = false;
    for (let k = i + 1; k <= endBarIndex; k++) {
      if (candles[k].close > c.high) peakBroken = true;
      if (candles[k].close < c.low) troughBroken = true;
      if (peakBroken && troughBroken) break;
    }

    if (!peakBroken) {
      const t = scoreCandidate(i, 'TOP_SHORT');
      if (!bestTop || t.score > bestTop.score || (t.score === bestTop.score && t.barIndex > bestTop.barIndex)) {
        bestTop = t;
      }
      topCandidates.push(t);
    }

    if (!troughBroken) {
      const b = scoreCandidate(i, 'BOTTOM_LONG');
      if (!bestBottom || b.score > bestBottom.score || (b.score === bestBottom.score && b.barIndex > bestBottom.barIndex)) {
        bestBottom = b;
      }
      bottomCandidates.push(b);
    }
  }

  // Pick spaced-out alternating active candidates across the window for smooth live reticle sweep
  const pickSpaced = (list: SniperTarget[], maxCount: number): SniperTarget[] => {
    const minSpacing = Math.max(3, Math.floor(windowBars / 10));
    const sorted = [...list].sort((a, b) => b.score - a.score);
    const out: SniperTarget[] = [];
    for (const item of sorted) {
      if (out.every((o) => Math.abs(o.barIndex - item.barIndex) >= minSpacing)) {
        out.push(item);
        if (out.length >= maxCount) break;
      }
    }
    return out;
  };

  const scanPoints = [
    ...pickSpaced(topCandidates, 3),
    ...pickSpaced(bottomCandidates, 3),
  ].sort((a, b) => a.barIndex - b.barIndex);

  let activeTarget: SniperTarget | null = null;
  if (bestTop && bestBottom) {
    // Prefer whichever target is closer to current price when scores are close, otherwise higher score
    const topRank = bestTop.score - bestTop.distanceAtr * 2.2;
    const botRank = bestBottom.score - bestBottom.distanceAtr * 2.2;
    activeTarget = topRank >= botRank ? bestTop : bestBottom;
  } else {
    activeTarget = bestTop ?? bestBottom;
  }

  return {
    windowBars,
    startBarIndex,
    endBarIndex,
    windowHigh: Number(winHigh.toFixed(2)),
    windowLow: Number(winLow.toFixed(2)),
    topTarget: bestTop,
    bottomTarget: bestBottom,
    activeTarget,
    scanPoints,
  };
}
