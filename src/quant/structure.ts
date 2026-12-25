import type { Candle, FVGZone, OrderBlock, StructureBreak, SwingPoint } from './types';

export function detectCausalSwings(
  candles: Candle[],
  rsi: Array<number | null>,
  leftBars: number,
  rightBars: number,
): SwingPoint[] {
  const swings: SwingPoint[] = [];
  let lastHighPrice: number | null = null;
  let lastLowPrice: number | null = null;

  for (let i = leftBars; i < candles.length - rightBars; i++) {
    const c = candles[i];
    let isHigh = true;
    let isLow = true;

    for (let j = i - leftBars; j <= i + rightBars; j++) {
      if (j === i) continue;
      if (candles[j].high >= c.high) isHigh = false;
      if (candles[j].low <= c.low) isLow = false;
      if (!isHigh && !isLow) break;
    }

    if (isHigh) {
      const label = lastHighPrice === null ? 'H' : c.high > lastHighPrice ? 'HH' : 'LH';
      lastHighPrice = c.high;
      swings.push({
        index: i,
        confirmIndex: i + rightBars,
        time: c.time,
        price: c.high,
        type: 'HIGH',
        label,
        rsi: rsi[i] ?? 50,
      });
    } else if (isLow) {
      const label = lastLowPrice === null ? 'L' : c.low > lastLowPrice ? 'HL' : 'LL';
      lastLowPrice = c.low;
      swings.push({
        index: i,
        confirmIndex: i + rightBars,
        time: c.time,
        price: c.low,
        type: 'LOW',
        label,
        rsi: rsi[i] ?? 50,
      });
    }
  }

  return swings;
}

export function detectStructureBreaks(candles: Candle[], swings: SwingPoint[]): StructureBreak[] {
  const breaks: StructureBreak[] = [];
  let trend: 'BULLISH' | 'BEARISH' | 'NONE' = 'NONE';
  let activeHigh: SwingPoint | null = null;
  let activeLow: SwingPoint | null = null;
  let brokenHighId = -1;
  let brokenLowId = -1;
  let sPtr = 0;

  for (let i = 0; i < candles.length; i++) {
    while (sPtr < swings.length && swings[sPtr].confirmIndex <= i) {
      const sw = swings[sPtr];
      if (sw.type === 'HIGH') activeHigh = sw;
      else activeLow = sw;
      sPtr++;
    }

    const c = candles[i];
    if (activeHigh && activeHigh.index !== brokenHighId && c.close > activeHigh.price) {
      const kind: 'BOS' | 'CHoCH' = trend === 'BEARISH' ? 'CHoCH' : 'BOS';
      breaks.push({
        index: i,
        time: c.time,
        price: activeHigh.price,
        direction: 'BULLISH',
        kind,
      });
      trend = 'BULLISH';
      brokenHighId = activeHigh.index;
    } else if (activeLow && activeLow.index !== brokenLowId && c.close < activeLow.price) {
      const kind: 'BOS' | 'CHoCH' = trend === 'BULLISH' ? 'CHoCH' : 'BOS';
      breaks.push({
        index: i,
        time: c.time,
        price: activeLow.price,
        direction: 'BEARISH',
        kind,
      });
      trend = 'BEARISH';
      brokenLowId = activeLow.index;
    }
  }

  return breaks;
}

export function detectFVGs(candles: Candle[], atr: Array<number | null>): FVGZone[] {
  const zones: FVGZone[] = [];

  for (let i = 2; i < candles.length; i++) {
    const a = candles[i - 2];
    const b = candles[i - 1];
    const c = candles[i];
    const localAtr = atr[i] ?? Math.max(0.0001, b.high - b.low);
    const minGap = localAtr * 0.22;

    if (c.low > a.high + minGap) {
      zones.push({
        id: `fvg-bull-${i}`,
        direction: 'BULLISH',
        startIndex: i - 1,
        startTime: b.time,
        top: c.low,
        bottom: a.high,
        mitigated: false,
        mitigatedIndex: null,
      });
    } else if (c.high < a.low - minGap) {
      zones.push({
        id: `fvg-bear-${i}`,
        direction: 'BEARISH',
        startIndex: i - 1,
        startTime: b.time,
        top: a.low,
        bottom: c.high,
        mitigated: false,
        mitigatedIndex: null,
      });
    }
  }

  // Track mitigation strictly forward in time
  for (const z of zones) {
    for (let i = z.startIndex + 2; i < candles.length; i++) {
      const c = candles[i];
      if (z.direction === 'BULLISH' && c.low <= z.bottom) {
        z.mitigated = true;
        z.mitigatedIndex = i;
        break;
      }
      if (z.direction === 'BEARISH' && c.high >= z.top) {
        z.mitigated = true;
        z.mitigatedIndex = i;
        break;
      }
    }
  }

  return zones;
}

export function detectOrderBlocks(candles: Candle[], atr: Array<number | null>): OrderBlock[] {
  const blocks: OrderBlock[] = [];

  for (let i = 2; i < candles.length; i++) {
    const prev = candles[i - 1];
    const curr = candles[i];
    const localAtr = atr[i] ?? 0;
    if (localAtr <= 0) continue;

    const body = Math.abs(curr.close - curr.open);
    const strength = body / localAtr;
    if (strength < 1.35) continue;

    // Bullish OB: bearish candle immediately before strong bullish displacement
    if (curr.close > curr.open && prev.close < prev.open && curr.close > prev.high) {
      blocks.push({
        id: `ob-bull-${i - 1}`,
        direction: 'BULLISH',
        index: i - 1,
        time: prev.time,
        top: prev.high,
        bottom: prev.low,
        strength: Number(strength.toFixed(2)),
        mitigated: false,
        mitigatedIndex: null,
      });
    }
    // Bearish OB: bullish candle immediately before strong bearish displacement
    else if (curr.close < curr.open && prev.close > prev.open && curr.close < prev.low) {
      blocks.push({
        id: `ob-bear-${i - 1}`,
        direction: 'BEARISH',
        index: i - 1,
        time: prev.time,
        top: prev.high,
        bottom: prev.low,
        strength: Number(strength.toFixed(2)),
        mitigated: false,
        mitigatedIndex: null,
      });
    }
  }

  for (const ob of blocks) {
    for (let i = ob.index + 2; i < candles.length; i++) {
      const c = candles[i];
      if (ob.direction === 'BULLISH' && c.close < ob.bottom) {
        ob.mitigated = true;
        ob.mitigatedIndex = i;
        break;
      }
      if (ob.direction === 'BEARISH' && c.close > ob.top) {
        ob.mitigated = true;
        ob.mitigatedIndex = i;
        break;
      }
    }
  }

  return blocks;
}
