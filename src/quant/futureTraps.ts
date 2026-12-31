import type {
  Candle,
  CrossScaleTelemetry,
  DealingRange,
  FVGZone,
  FutureTrapKind,
  FutureTrapReport,
  FutureTrapZone,
  KeyLevels,
  OrderBlock,
  SignalDirection,
  StructureBreak,
  SwingPoint,
  Timeframe,
} from './types';

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, v));
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

interface LiquidityCandidate {
  id: string;
  side: 'ABOVE' | 'BELOW';
  level: number;
  kind: FutureTrapKind;
  baseWeight: number;
  tagAr: string;
  tagEn: string;
  isEqualPool?: boolean;
}

/**
 * Strictly causal Future Trap Predictor.
 * Scans resting un-swept liquidity pools, key daily/weekly reference levels,
 * unmitigated OB/FVG inducement magnets, and stochastic exhaustion physics
 * strictly up to `candles.length - 1` (zero future lookahead) to forecast
 * where liquidity traps are primed to spring next.
 */
export function computeFutureTraps(params: {
  interval?: Timeframe;
  candles: Candle[];
  swings: SwingPoint[];
  fvgs: FVGZone[];
  orderBlocks: OrderBlock[];
  breaks: StructureBreak[];
  keyLevels: KeyLevels;
  dealingRange: DealingRange;
  atr: Array<number | null>;
  rsi: Array<number | null>;
  zScore: number[];
  crossScaleLatest?: CrossScaleTelemetry | null;
  hawkesTopExhaustion?: number | null;
  hawkesBotExhaustion?: number | null;
  livePriceOverride?: number | null;
}): FutureTrapReport {
  const {
    interval,
    candles,
    swings,
    fvgs,
    orderBlocks,
    breaks,
    keyLevels,
    dealingRange,
    atr,
    rsi,
    zScore,
    crossScaleLatest = null,
    hawkesTopExhaustion = null,
    hawkesBotExhaustion = null,
    livePriceOverride = null,
  } = params;
  const isSmallTf =
    interval === '1m' || interval === '5m' || interval === '15m' || interval === '30m';
  const isLargeTf =
    interval === '1h' || interval === '4h' || interval === '1d' || interval === '1w';

  const empty: FutureTrapReport = {
    zones: [],
    nearestBullTrap: null,
    nearestBearTrap: null,
    primaryTrap: null,
    marketTrapBias: 'BALANCED',
  };

  const n = candles.length;
  if (n < 20) return empty;

  const lastIdx = n - 1;
  const lastCandle = candles[lastIdx];
  const refPrice =
    livePriceOverride !== null && Number.isFinite(livePriceOverride) && livePriceOverride > 0
      ? livePriceOverride
      : lastCandle.close;
  const localAtr = Math.max(
    0.5,
    atr[lastIdx] ?? Math.abs(lastCandle.high - lastCandle.low) ?? refPrice * 0.002,
  );
  const localRsi = rsi[lastIdx] ?? 50;
  const localZ = zScore[lastIdx] ?? 0;

  const maxScanDist = localAtr * 4.2;
  const minScanDist = localAtr * 0.08;
  const clusterTol = localAtr * 0.42;

  const candidates: LiquidityCandidate[] = [];

  // 1. Confirmed swings resting un-swept above/below live price + Equal Highs / Equal Lows
  const recentHighSwings: SwingPoint[] = [];
  const recentLowSwings: SwingPoint[] = [];
  for (let i = swings.length - 1; i >= 0; i--) {
    const s = swings[i];
    if (s.confirmIndex > lastIdx) continue;
    if (lastIdx - s.index > 160) break;
    if (s.type === 'HIGH') recentHighSwings.push(s);
    else recentLowSwings.push(s);
  }

  // Check if a confirmed swing level was already cleanly swept through the live bar (inclusive)
  const isLevelUnswept = (fromIdx: number, level: number, side: 'ABOVE' | 'BELOW'): boolean => {
    for (let k = fromIdx + 1; k <= lastIdx; k++) {
      if (side === 'ABOVE' && candles[k].high > level + localAtr * 0.12) return false;
      if (side === 'BELOW' && candles[k].low < level - localAtr * 0.12) return false;
    }
    return true;
  };

  for (let i = 0; i < recentHighSwings.length; i++) {
    const s = recentHighSwings[i];
    const dist = s.price - refPrice;
    if (dist < minScanDist || dist > maxScanDist) continue;
    if (!isLevelUnswept(s.index, s.price, 'ABOVE')) continue;

    let hasEqual = false;
    for (let j = 0; j < recentHighSwings.length; j++) {
      if (i !== j && Math.abs(recentHighSwings[j].price - s.price) <= localAtr * 0.34) {
        hasEqual = true;
        break;
      }
    }
    candidates.push({
      id: `sw-hi-${s.index}`,
      side: 'ABOVE',
      level: s.price,
      kind: 'LIQUIDITY_SWEEP_TRAP',
      baseWeight: hasEqual ? 36 : 24,
      tagAr: hasEqual ? 'قمم متساوية (EQH · سيولة بيعية)' : 'قمة هيكلية غير مسحوبة (BSL)',
      tagEn: hasEqual ? 'Equal Highs Pool (EQH · BSL)' : 'Unswept Swing High (BSL)',
      isEqualPool: hasEqual,
    });
  }

  for (let i = 0; i < recentLowSwings.length; i++) {
    const s = recentLowSwings[i];
    const dist = refPrice - s.price;
    if (dist < minScanDist || dist > maxScanDist) continue;
    if (!isLevelUnswept(s.index, s.price, 'BELOW')) continue;

    let hasEqual = false;
    for (let j = 0; j < recentLowSwings.length; j++) {
      if (i !== j && Math.abs(recentLowSwings[j].price - s.price) <= localAtr * 0.34) {
        hasEqual = true;
        break;
      }
    }
    candidates.push({
      id: `sw-lo-${s.index}`,
      side: 'BELOW',
      level: s.price,
      kind: 'LIQUIDITY_SWEEP_TRAP',
      baseWeight: hasEqual ? 36 : 24,
      tagAr: hasEqual ? 'قيعان متساوية (EQL · سيولة شرائية)' : 'قاع هيكلي غير مسحوب (SSL)',
      tagEn: hasEqual ? 'Equal Lows Pool (EQL · SSL)' : 'Unswept Swing Low (SSL)',
      isEqualPool: hasEqual,
    });
  }

  // 2. Institutional Key Levels (PDH / PDL / PWH / PWL) — exclude levels already swept in current UTC day/week
  const curDay = Math.floor(lastCandle.time / 86400);
  const curWeek = Math.floor((lastCandle.time + 3 * 86400) / (7 * 86400));
  let dayHighSoFar = lastCandle.high;
  let dayLowSoFar = lastCandle.low;
  let weekHighSoFar = lastCandle.high;
  let weekLowSoFar = lastCandle.low;
  for (let k = lastIdx - 1; k >= 0; k--) {
    const ck = candles[k];
    const ckDay = Math.floor(ck.time / 86400);
    const ckWeek = Math.floor((ck.time + 3 * 86400) / (7 * 86400));
    if (ckDay === curDay) {
      if (ck.high > dayHighSoFar) dayHighSoFar = ck.high;
      if (ck.low < dayLowSoFar) dayLowSoFar = ck.low;
    }
    if (ckWeek === curWeek) {
      if (ck.high > weekHighSoFar) weekHighSoFar = ck.high;
      if (ck.low < weekLowSoFar) weekLowSoFar = ck.low;
    } else if (ckDay < curDay && ckWeek < curWeek) {
      break;
    }
  }
  const keySweepTol = localAtr * 0.08;

  const keyDefs: Array<{
    key: string;
    price: number | null;
    side: 'ABOVE' | 'BELOW';
    weight: number;
    alreadySwept: boolean;
    tagAr: string;
    tagEn: string;
  }> = [
    {
      key: 'PDH',
      price: keyLevels.pdh,
      side: 'ABOVE',
      weight: 32,
      alreadySwept: keyLevels.pdh !== null && dayHighSoFar > keyLevels.pdh + keySweepTol,
      tagAr: 'قمة اليوم السابق (PDH)',
      tagEn: 'Previous Day High (PDH)',
    },
    {
      key: 'PWH',
      price: keyLevels.pwh,
      side: 'ABOVE',
      weight: 35,
      alreadySwept: keyLevels.pwh !== null && weekHighSoFar > keyLevels.pwh + keySweepTol,
      tagAr: 'قمة الأسبوع السابق (PWH)',
      tagEn: 'Previous Week High (PWH)',
    },
    {
      key: 'PDL',
      price: keyLevels.pdl,
      side: 'BELOW',
      weight: 32,
      alreadySwept: keyLevels.pdl !== null && dayLowSoFar < keyLevels.pdl - keySweepTol,
      tagAr: 'قاع اليوم السابق (PDL)',
      tagEn: 'Previous Day Low (PDL)',
    },
    {
      key: 'PWL',
      price: keyLevels.pwl,
      side: 'BELOW',
      weight: 35,
      alreadySwept: keyLevels.pwl !== null && weekLowSoFar < keyLevels.pwl - keySweepTol,
      tagAr: 'قاع الأسبوع السابق (PWL)',
      tagEn: 'Previous Week Low (PWL)',
    },
  ];
  for (const kd of keyDefs) {
    if (kd.price === null || !Number.isFinite(kd.price) || kd.alreadySwept) continue;
    const dist = kd.side === 'ABOVE' ? kd.price - refPrice : refPrice - kd.price;
    if (dist < minScanDist || dist > maxScanDist) continue;
    candidates.push({
      id: `kl-${kd.key}`,
      side: kd.side,
      level: kd.price,
      kind: 'KEY_LEVEL_TRAP',
      baseWeight: kd.weight,
      tagAr: kd.tagAr,
      tagEn: kd.tagEn,
    });
  }

  // 3. Unmitigated Order Blocks & FVGs acting as institutional trap anchors (recency-capped)
  const MAX_ZONE_AGE_BARS = 200;
  for (const ob of orderBlocks) {
    if (ob.mitigated) continue;
    const ageBars = lastIdx - ob.index;
    if (ageBars < 0 || ageBars > MAX_ZONE_AGE_BARS) continue;
    const freshnessBonus = ageBars <= 45 ? 3 : 0;
    if (ob.direction === 'BEARISH' && ob.bottom - refPrice >= minScanDist && ob.bottom - refPrice <= maxScanDist) {
      candidates.push({
        id: `ob-bear-${ob.index}`,
        side: 'ABOVE',
        level: ob.bottom,
        kind: 'OB_FVG_INDUCEMENT',
        baseWeight: 26 + freshnessBonus,
        tagAr: 'بلوك عرض مؤسسي غير مختبر (OB-)',
        tagEn: 'Unmitigated Bearish Order Block',
      });
    } else if (ob.direction === 'BULLISH' && refPrice - ob.top >= minScanDist && refPrice - ob.top <= maxScanDist) {
      candidates.push({
        id: `ob-bull-${ob.index}`,
        side: 'BELOW',
        level: ob.top,
        kind: 'OB_FVG_INDUCEMENT',
        baseWeight: 26 + freshnessBonus,
        tagAr: 'بلوك طلب مؤسسي غير مختبر (OB+)',
        tagEn: 'Unmitigated Bullish Order Block',
      });
    }
  }

  for (const fvg of fvgs) {
    if (fvg.mitigated) continue;
    const ageBars = lastIdx - fvg.startIndex;
    if (ageBars < 0 || ageBars > MAX_ZONE_AGE_BARS) continue;
    const freshnessBonus = ageBars <= 45 ? 3 : 0;
    const mid = (fvg.bottom + fvg.top) / 2;
    if (fvg.direction === 'BEARISH' && mid - refPrice >= minScanDist && mid - refPrice <= maxScanDist) {
      candidates.push({
        id: `fvg-bear-${fvg.startIndex}`,
        side: 'ABOVE',
        level: fvg.bottom,
        kind: 'OB_FVG_INDUCEMENT',
        baseWeight: 21 + freshnessBonus,
        tagAr: 'فجوة سعرية هابطة (FVG-)',
        tagEn: 'Unmitigated Bearish FVG',
      });
    } else if (fvg.direction === 'BULLISH' && refPrice - mid >= minScanDist && refPrice - mid <= maxScanDist) {
      candidates.push({
        id: `fvg-bull-${fvg.startIndex}`,
        side: 'BELOW',
        level: fvg.top,
        kind: 'OB_FVG_INDUCEMENT',
        baseWeight: 21 + freshnessBonus,
        tagAr: 'فجوة سعرية صاعدة (FVG+)',
        tagEn: 'Unmitigated Bullish FVG',
      });
    }
  }

  // Cluster nearby candidates on the same side into cohesive Future Trap Zones
  const clusters: Array<{
    side: 'ABOVE' | 'BELOW';
    items: LiquidityCandidate[];
    anchorLevel: number;
  }> = [];

  const sortedCandidates = [...candidates].sort((a, b) => b.baseWeight - a.baseWeight);
  for (const cand of sortedCandidates) {
    const match = clusters.find(
      (cl) => cl.side === cand.side && Math.abs(cl.anchorLevel - cand.level) <= clusterTol,
    );
    if (match) {
      match.items.push(cand);
    } else {
      clusters.push({
        side: cand.side,
        items: [cand],
        anchorLevel: cand.level,
      });
    }
  }

  const recentBullBos = breaks.some(
    (b) => b.index <= lastIdx && lastIdx - b.index <= 14 && b.direction === 'BULLISH',
  );
  const recentBearBos = breaks.some(
    (b) => b.index <= lastIdx && lastIdx - b.index <= 14 && b.direction === 'BEARISH',
  );

  const zones: FutureTrapZone[] = clusters.map((cl, idx) => {
    const isBullTrap = cl.side === 'ABOVE'; // Above price -> Buy-stop sweep -> expected TOP_SHORT reversal
    const expectedDirection: SignalDirection = isBullTrap ? 'TOP_SHORT' : 'BOTTOM_LONG';

    // Deduplicate reason tags while preserving priority
    const reasonsAr: string[] = [];
    const reasonsEn: string[] = [];
    for (const item of cl.items) {
      if (!reasonsAr.includes(item.tagAr)) reasonsAr.push(item.tagAr);
      if (!reasonsEn.includes(item.tagEn)) reasonsEn.push(item.tagEn);
    }

    const levels = cl.items.map((x) => x.level);
    const minLvl = Math.min(...levels);
    const maxLvl = Math.max(...levels);
    const triggerLevel = round2(cl.items[0].level);
    const zoneLow = round2(isBullTrap ? minLvl - localAtr * 0.08 : minLvl - localAtr * 0.34);
    const zoneHigh = round2(isBullTrap ? maxLvl + localAtr * 0.34 : maxLvl + localAtr * 0.08);
    const confirmLevel = round2(
      isBullTrap ? triggerLevel - localAtr * 0.14 : triggerLevel + localAtr * 0.14,
    );
    const invalidationLevel = round2(
      isBullTrap ? zoneHigh + localAtr * 0.42 : zoneLow - localAtr * 0.42,
    );

    const distanceAtr = Number(
      (Math.abs(triggerLevel - refPrice) / localAtr).toFixed(2),
    );

    // Causal readiness score (0..96)
    let score = cl.items[0].baseWeight;
    if (cl.items.length > 1) {
      score += Math.min(24, (cl.items.length - 1) * 11);
    }

    // Proximity boost (closer un-swept pools are more imminent traps)
    if (distanceAtr <= 0.65) score += 18;
    else if (distanceAtr <= 1.35) score += 12;
    else if (distanceAtr <= 2.2) score += 6;

    // Dealing range alignment (Premium favors Bull Trap, Discount favors Bear Trap)
    if (isBullTrap && dealingRange.positionPct >= 66) {
      score += 10;
      reasonsAr.push('منطقة تشبّع شرائي (Premium)');
      reasonsEn.push('Dealing Range Premium');
    } else if (!isBullTrap && dealingRange.positionPct <= 34) {
      score += 10;
      reasonsAr.push('منطقة خصم شرائي (Discount)');
      reasonsEn.push('Dealing Range Discount');
    }

    // Momentum & Physics readiness (RSI, Z-Score, Hawkes/Hurst)
    if (isBullTrap && (localRsi >= 62 || localZ >= 1.15)) {
      score += 8;
      reasonsAr.push('تمدد زخم علوي (تشبع)');
      reasonsEn.push('Upside Momentum Stretch');
    } else if (!isBullTrap && (localRsi <= 38 || localZ <= -1.15)) {
      score += 8;
      reasonsAr.push('تمدد زخم سفلي (تشبع)');
      reasonsEn.push('Downside Momentum Stretch');
    }

    if (crossScaleLatest && crossScaleLatest.hurst < 0.48) {
      score += 6;
      reasonsAr.push(`ميل ارتدادي (H=${crossScaleLatest.hurst.toFixed(2)})`);
      reasonsEn.push(`Mean-Reverting Regime (H=${crossScaleLatest.hurst.toFixed(2)})`);
    }
    const dirHawkes = isBullTrap ? hawkesTopExhaustion : hawkesBotExhaustion;
    if (dirHawkes !== null && Number.isFinite(dirHawkes) && dirHawkes >= 0.48) {
      score += 7;
      reasonsAr.push(isBullTrap ? 'استنفاد صاعد (هاوكس) وشيك' : 'استنفاد هابط (هاوكس) وشيك');
      reasonsEn.push(isBullTrap ? 'Upside Hawkes Exhaustion Primed' : 'Downside Hawkes Exhaustion Primed');
    }

    if (isBullTrap && recentBullBos) {
      score += 5;
      reasonsAr.push('زخم اختراق يجذب المشترين');
      reasonsEn.push('Breakout Inducement Flow');
    } else if (!isBullTrap && recentBearBos) {
      score += 5;
      reasonsAr.push('ضغط كسر يجذب البائعين');
      reasonsEn.push('Breakdown Inducement Flow');
    }

    // Timeframe Dual-Specialization Calibration:
    // - Small TFs (1m..30m): Anchor tightly onto Macro Key Levels & Dealing Range Extremes
    // - Large TFs (1h..1w): Prioritize fast local Micro OB/FVG & internal sweep traps near price
    const hasKeyOrEqualPool = cl.items.some((x) => x.kind === 'KEY_LEVEL_TRAP' || x.isEqualPool);
    const hasObOrFvg = cl.items.some((x) => x.kind === 'OB_FVG_INDUCEMENT');
    if (isSmallTf) {
      const inMacroExtreme = isBullTrap
        ? dealingRange.positionPct >= 66 || triggerLevel >= dealingRange.oteShortLow
        : dealingRange.positionPct <= 34 || triggerLevel <= dealingRange.oteLongHigh;
      if (hasKeyOrEqualPool || inMacroExtreme) {
        score += 9;
        reasonsAr.push('فخ قمة/قاع رئيسي للفريمات الصغيرة');
        reasonsEn.push('Macro Peak/Trough Trap Anchor');
      } else {
        score -= 8;
      }
    } else if (isLargeTf) {
      if (hasObOrFvg && distanceAtr <= 1.45) {
        score += 8;
        reasonsAr.push('فخ موضعي دقيق عند عرض/طلب');
        reasonsEn.push('Local Micro OB/FVG Precision Trap');
      } else if (distanceAtr <= 0.9) {
        score += 5;
      }
    }

    const readinessScore = Math.round(clamp(score, 22, 96));
    const status: FutureTrapZone['status'] =
      distanceAtr <= 0.72 && readinessScore >= 64
        ? 'ARMED'
        : distanceAtr <= 1.65 && readinessScore >= 52
          ? 'PRIMED'
          : 'WATCHING';

    const primaryKind =
      cl.items.some((x) => x.isEqualPool)
        ? 'LIQUIDITY_SWEEP_TRAP'
        : cl.items.some((x) => x.kind === 'KEY_LEVEL_TRAP')
          ? 'KEY_LEVEL_TRAP'
          : cl.items.some((x) => x.kind === 'OB_FVG_INDUCEMENT')
            ? 'OB_FVG_INDUCEMENT'
            : 'EXHAUSTION_SPRING';

    const labelAr = isBullTrap
      ? primaryKind === 'KEY_LEVEL_TRAP'
        ? 'فخ قمة مستقبلي · مستوى مرجعي'
        : primaryKind === 'OB_FVG_INDUCEMENT'
          ? 'فخ قمة مستقبلي · عرض مؤسسي'
          : 'فخ قمة مستقبلي · صيد سيولة'
      : primaryKind === 'KEY_LEVEL_TRAP'
        ? 'فخ قاع مستقبلي · مستوى مرجعي'
        : primaryKind === 'OB_FVG_INDUCEMENT'
          ? 'فخ قاع مستقبلي · طلب مؤسسي'
          : 'فخ قاع مستقبلي · صيد سيولة';

    const labelEn = isBullTrap
      ? primaryKind === 'KEY_LEVEL_TRAP'
        ? 'Future Bull Trap · Key Level'
        : primaryKind === 'OB_FVG_INDUCEMENT'
          ? 'Future Bull Trap · Supply Zone'
          : 'Future Bull Trap · Buy-Stop Pool'
      : primaryKind === 'KEY_LEVEL_TRAP'
        ? 'Future Bear Trap · Key Level'
        : primaryKind === 'OB_FVG_INDUCEMENT'
          ? 'Future Bear Trap · Demand Zone'
          : 'Future Bear Trap · Sell-Stop Pool';

    return {
      id: `ft-${cl.side}-${Math.round(triggerLevel * 100)}-${idx}`,
      kind: primaryKind,
      expectedDirection,
      triggerLevel,
      zoneLow,
      zoneHigh,
      confirmLevel,
      invalidationLevel,
      distanceAtr,
      readinessScore,
      status,
      labelAr,
      labelEn,
      reasonsAr: reasonsAr.slice(0, 4),
      reasonsEn: reasonsEn.slice(0, 4),
    };
  });

  // Sort by readiness & proximity (ARMED first, then highest readiness, then closest)
  const rankStatus = (st: FutureTrapZone['status']) =>
    st === 'ARMED' ? 0 : st === 'PRIMED' ? 1 : 2;
  zones.sort(
    (a, b) =>
      rankStatus(a.status) - rankStatus(b.status) ||
      b.readinessScore - a.readinessScore ||
      a.distanceAtr - b.distanceAtr,
  );

  const topZones = zones.slice(0, 6);
  const nearestBullTrap =
    topZones
      .filter((z) => z.expectedDirection === 'TOP_SHORT')
      .sort((a, b) => a.distanceAtr - b.distanceAtr || b.readinessScore - a.readinessScore)[0] ?? null;
  const nearestBearTrap =
    topZones
      .filter((z) => z.expectedDirection === 'BOTTOM_LONG')
      .sort((a, b) => a.distanceAtr - b.distanceAtr || b.readinessScore - a.readinessScore)[0] ?? null;
  const primaryTrap = topZones[0] ?? null;

  let marketTrapBias: FutureTrapReport['marketTrapBias'] = 'BALANCED';
  if (primaryTrap) {
    if (primaryTrap.status === 'ARMED' || primaryTrap.readinessScore >= 68) {
      marketTrapBias =
        primaryTrap.expectedDirection === 'TOP_SHORT'
          ? 'BULL_TRAP_IMMINENT'
          : 'BEAR_TRAP_IMMINENT';
    }
  }

  return {
    zones: topZones,
    nearestBullTrap,
    nearestBearTrap,
    primaryTrap,
    marketTrapBias,
  };
}
