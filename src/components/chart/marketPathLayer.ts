import type { ISeriesApi } from 'lightweight-charts';
import type { InstitutionalManipulationReport } from '../../quant/manipulation';
import type { MarketPathProjection } from '../../quant/marketPath';
import type { FutureTrapReport, FutureTrapZone } from '../../quant/types';
import { drawRoundRect } from './canvasHelpers';

export interface MarketPathLayerParams {
  ctx: CanvasRenderingContext2D;
  series: ISeriesApi<'Candlestick'>;
  barToX: (idx: number, fallbackTime?: number) => number | null;
  mp: MarketPathProjection | null;
  manipulation: InstitutionalManipulationReport;
  futureTraps?: FutureTrapReport | null;
  lastBarIndex?: number;
  lastBarTime?: number;
  showZones: boolean;
  plotTop: number;
  plotBottom: number;
  plotRight: number;
  isDark: boolean;
  isAr: boolean;
  goldColor: string;
  bullColor: string;
  bearColor: string;
}

export function drawFutureTrapsLayer(params: MarketPathLayerParams): void {
  const {
    ctx,
    series,
    barToX,
    futureTraps,
    lastBarIndex,
    lastBarTime,
    showZones,
    plotTop,
    plotBottom,
    plotRight,
    isDark,
    isAr,
    goldColor,
    bullColor,
    bearColor,
  } = params;

  if (!showZones || !futureTraps || futureTraps.zones.length === 0) return;

  const traps: FutureTrapZone[] = [];
  if (futureTraps.nearestBullTrap) traps.push(futureTraps.nearestBullTrap);
  if (
    futureTraps.nearestBearTrap &&
    futureTraps.nearestBearTrap.id !== futureTraps.nearestBullTrap?.id
  ) {
    traps.push(futureTraps.nearestBearTrap);
  }
  if (traps.length === 0) return;

  const lastXRaw =
    typeof lastBarIndex === 'number' ? barToX(lastBarIndex, lastBarTime) : null;
  const startX =
    lastXRaw !== null
      ? Math.max(20, Math.min(plotRight - 58, Number(lastXRaw) + 8))
      : Math.max(20, plotRight - 92);
  const endX = Math.min(plotRight - 6, startX + 74);
  if (endX - startX < 24) return;

  for (const trap of traps) {
    const yTrigRaw = series.priceToCoordinate(trap.triggerLevel);
    const yHighRaw = series.priceToCoordinate(trap.zoneHigh);
    const yLowRaw = series.priceToCoordinate(trap.zoneLow);
    if (yTrigRaw === null || yHighRaw === null || yLowRaw === null) continue;

    const yTop = Math.min(Number(yHighRaw), Number(yLowRaw));
    const yBot = Math.max(Number(yHighRaw), Number(yLowRaw));
    const yTrig = Number(yTrigRaw);
    if (yBot < plotTop + 4 || yTop > plotBottom - 4) continue;

    const clampedTop = Math.max(plotTop + 4, yTop);
    const clampedBot = Math.min(plotBottom - 4, Math.max(clampedTop + 4, yBot));
    const isBullTrap = trap.expectedDirection === 'TOP_SHORT'; // Above price -> bearish reversal trap
    const baseCol = isBullTrap ? bearColor : bullColor;
    const isArmed = trap.status === 'ARMED';

    ctx.save();
    ctx.globalAlpha = isArmed ? (isDark ? 0.14 : 0.11) : (isDark ? 0.08 : 0.06);
    ctx.fillStyle = baseCol;
    ctx.fillRect(startX, clampedTop, endX - startX, clampedBot - clampedTop);

    // Dashed trigger rail + open-cage corner jaws at right end
    ctx.globalAlpha = isArmed ? 0.85 : 0.56;
    ctx.strokeStyle = isArmed ? goldColor : baseCol;
    ctx.lineWidth = isArmed ? 1.05 : 0.85;
    ctx.setLineDash([3, 2.5]);
    ctx.beginPath();
    ctx.moveTo(startX, Math.max(plotTop + 4, Math.min(plotBottom - 4, yTrig)));
    ctx.lineTo(endX, Math.max(plotTop + 4, Math.min(plotBottom - 4, yTrig)));
    ctx.stroke();
    ctx.setLineDash([]);

    // Miniature open trap jaws framing the right end
    ctx.strokeStyle = baseCol;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(endX - 6, clampedTop);
    ctx.lineTo(endX, clampedTop);
    ctx.lineTo(endX, clampedBot);
    ctx.lineTo(endX - 6, clampedBot);
    ctx.stroke();

    // Compact tag above bull trap / below bear trap
    const tagTxt = isAr
      ? `${isBullTrap ? 'فخ↓' : 'فخ↑'} ${trap.readinessScore}%`
      : `${isBullTrap ? 'TRAP↓' : 'TRAP↑'} ${trap.readinessScore}%`;
    ctx.font = isAr
      ? '700 7.5px "IBM Plex Sans Arabic", "IBM Plex Mono", sans-serif'
      : '700 7px "IBM Plex Mono", sans-serif';
    const tw = ctx.measureText(tagTxt).width + 8;
    const tx = Math.max(startX, endX - tw);
    const ty = isBullTrap
      ? Math.max(plotTop + 2, clampedTop - 13.5)
      : Math.min(plotBottom - 14, clampedBot + 2.5);

    ctx.globalAlpha = 0.92;
    ctx.fillStyle = isDark ? 'rgba(13, 16, 23, 0.88)' : 'rgba(252, 250, 246, 0.94)';
    ctx.strokeStyle = isArmed ? goldColor : baseCol;
    ctx.lineWidth = 0.7;
    drawRoundRect(ctx, tx, ty, tw, 11.5, 2.5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isArmed ? goldColor : baseCol;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(tagTxt, tx + 4, ty + 8.4);
    ctx.restore();
  }
}

export function drawManipulationZoneLayer(params: MarketPathLayerParams): void {
  const {
    ctx,
    series,
    barToX,
    manipulation,
    showZones,
    plotTop,
    plotBottom,
    plotRight,
    isDark,
    isAr,
    bullColor,
    bearColor,
  } = params;

  const activeManip = manipulation.latestActive;
  if (!activeManip || !showZones) return;
  const mxRaw = barToX(activeManip.barIndex, activeManip.time);
  const myHighRaw = series.priceToCoordinate(activeManip.priceZone.high);
  const myLowRaw = series.priceToCoordinate(activeManip.priceZone.low);
  if (mxRaw === null || myHighRaw === null || myLowRaw === null) return;

  const mx = Number(mxRaw);
  const yTop = Math.max(plotTop + 4, Math.min(Number(myHighRaw), Number(myLowRaw)));
  const yBot = Math.min(plotBottom - 4, Math.max(Number(myHighRaw), Number(myLowRaw)));
  const zoneH = Math.max(6, yBot - yTop);
  const zoneW = Math.max(26, Math.min(96, plotRight - mx - 6));
  if (mx < 0 || mx >= plotRight - 18 || yBot <= plotTop || yTop >= plotBottom) return;

  const mColor = activeManip.direction === 'BULLISH' ? bullColor : bearColor;
  ctx.save();
  ctx.globalAlpha = isDark ? 0.12 : 0.09;
  ctx.fillStyle = mColor;
  ctx.fillRect(mx, yTop, zoneW, zoneH);
  ctx.globalAlpha = 0.58;
  ctx.strokeStyle = mColor;
  ctx.setLineDash([3, 2.5]);
  ctx.lineWidth = 0.9;
  ctx.strokeRect(mx, yTop, zoneW, zoneH);
  ctx.setLineDash([]);

  const labelText = isAr ? activeManip.labelAr : activeManip.labelEn;
  const shortTag = `${labelText} · ${activeManip.evidenceScore}`;
  ctx.font = isAr
    ? '600 8px "IBM Plex Sans Arabic", "IBM Plex Mono", sans-serif'
    : '600 7.5px "IBM Plex Mono", sans-serif';
  const tw = ctx.measureText(shortTag).width + 8;
  const lx = Math.max(4, Math.min(plotRight - tw - 4, mx));
  const ly =
    activeManip.direction === 'BEARISH'
      ? Math.max(plotTop + 2, yTop - 14.5)
      : Math.min(plotBottom - 14.5, yBot + 4);
  ctx.globalAlpha = 0.90;
  ctx.fillStyle = isDark ? 'rgba(18, 16, 13, 0.88)' : 'rgba(252, 250, 246, 0.94)';
  drawRoundRect(ctx, lx, ly, tw, 12, 3);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = mColor;
  ctx.fillText(shortTag, lx + 4, ly + 8.6);
  ctx.restore();
}

export function drawMarketPathAndManipulationLayer(params: MarketPathLayerParams): void {
  drawManipulationZoneLayer(params);
  drawFutureTrapsLayer(params);
  const {
    ctx,
    series,
    barToX,
    mp,
    plotTop,
    plotBottom,
    plotRight,
    isDark,
    isAr,
    goldColor,
    bullColor,
    bearColor,
  } = params;

  if (!mp) return;
  const anchorXRaw = barToX(mp.anchorBarIndex, mp.anchorTime);
  const anchorYRaw = series.priceToCoordinate(mp.currentPrice);
  if (anchorXRaw === null || anchorYRaw === null) return;
  const anchorX = Number(anchorXRaw);
  const anchorY = Number(anchorYRaw);
  const rightSpace = plotRight - anchorX;
  if (rightSpace < 24) return;
  const maxSpanX = Math.min(130, Math.max(48, rightSpace - 14));

  const mapPts = (pts: typeof mp.bullishPath) =>
    pts
      .map((p) => {
        const py = series.priceToCoordinate(p.price);
        if (py === null) return null;
        return {
          x: Math.min(plotRight - 6, anchorX + (p.barOffset / 18) * maxSpanX),
          y: Math.max(plotTop + 14, Math.min(plotBottom - 14, Number(py))),
          label: p.label,
          price: p.price,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

  const scenarios = [
    {
      key: 'BULLISH' as const,
      pts: mapPts(mp.bullishPath),
      color: bullColor,
      fillSoft: isDark ? 'rgba(16, 185, 129, 0.16)' : 'rgba(14, 143, 100, 0.13)',
      tag: isAr ? 'صعود' : 'BULL',
      pct: mp.strengthPct.bullish,
      isDominant: mp.dominantScenario === 'BULLISH',
    },
    {
      key: 'NEUTRAL' as const,
      pts: mapPts(mp.neutralPath),
      color: goldColor,
      fillSoft: isDark ? 'rgba(245, 196, 81, 0.14)' : 'rgba(155, 112, 32, 0.12)',
      tag: isAr ? 'عرضي' : 'RANGE',
      pct: mp.strengthPct.neutral,
      isDominant: mp.dominantScenario === 'NEUTRAL',
    },
    {
      key: 'BEARISH' as const,
      pts: mapPts(mp.bearishPath),
      color: bearColor,
      fillSoft: isDark ? 'rgba(239, 68, 68, 0.16)' : 'rgba(201, 50, 50, 0.13)',
      tag: isAr ? 'هبوط' : 'BEAR',
      pct: mp.strengthPct.bearish,
      isDominant: mp.dominantScenario === 'BEARISH',
    },
  ].filter((s) => s.pts.length >= 2);

  // Enforce vertical separation so the 3 endpoint badges never collide
  const badgeH = 14;
  const badgeItems = scenarios
    .map((s) => {
      const end = s.pts[s.pts.length - 1];
      const preferredY = end.y < anchorY ? end.y - (badgeH + 3) : end.y + 4;
      return { s, end, by: Math.max(plotTop + 2, Math.min(plotBottom - (badgeH + 2), preferredY)) };
    })
    .sort((a, b) => a.by - b.by);

  const minGap = badgeH + 4;
  for (let i = 1; i < badgeItems.length; i++) {
    if (badgeItems[i].by - badgeItems[i - 1].by < minGap) {
      badgeItems[i].by = badgeItems[i - 1].by + minGap;
    }
  }
  if (badgeItems.length > 0 && badgeItems[badgeItems.length - 1].by > plotBottom - (badgeH + 2)) {
    const overflow = badgeItems[badgeItems.length - 1].by - (plotBottom - (badgeH + 2));
    for (const item of badgeItems) {
      item.by = Math.max(plotTop + 2, item.by - overflow);
    }
  }

  for (const { s, end, by } of badgeItems) {
    ctx.save();
    ctx.setLineDash(s.isDominant ? [4.5, 3] : [3.5, 4]);
    ctx.lineWidth = s.isDominant ? 1.8 : 1.15;
    ctx.strokeStyle = s.color;
    ctx.globalAlpha = s.isDominant ? 0.88 : 0.48;
    ctx.beginPath();
    ctx.moveTo(s.pts[0].x, s.pts[0].y);
    for (let i = 1; i < s.pts.length; i++) {
      ctx.lineTo(s.pts[i].x, s.pts[i].y);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = s.color;
    for (let i = 1; i < s.pts.length; i++) {
      ctx.beginPath();
      const dotR = i === s.pts.length - 1 ? (s.isDominant ? 2.5 : 1.9) : s.isDominant ? 1.55 : 1.15;
      ctx.arc(s.pts[i].x, s.pts[i].y, dotR, 0, Math.PI * 2);
      ctx.fill();
    }

    const nameTxt = `${s.tag}?`;
    const pctTxt = `${s.pct}%`;
    ctx.font = isAr
      ? '700 7.5px "IBM Plex Sans Arabic", "IBM Plex Mono", sans-serif'
      : '700 7px "IBM Plex Mono", sans-serif';
    const nameW = ctx.measureText(nameTxt).width;
    ctx.font = '700 7.2px "IBM Plex Mono", sans-serif';
    const pctW = ctx.measureText(pctTxt).width;
    const gap = 3.5;
    const padX = 4;
    const lw = padX * 2 + nameW + gap + pctW;
    const bx = Math.max(4, Math.min(plotRight - lw - 2, end.x - lw + 8));

    ctx.globalAlpha = s.isDominant ? 0.96 : 0.82;
    ctx.fillStyle = isDark ? 'rgba(15, 18, 25, 0.86)' : 'rgba(252, 250, 246, 0.92)';
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.isDominant ? 1.05 : 0.65;
    drawRoundRect(ctx, bx, by, lw, badgeH, 3);
    ctx.fill();
    ctx.stroke();

    // Subtle tinted backdrop + bottom proportional strength meter bar
    ctx.save();
    drawRoundRect(ctx, bx + 0.5, by + 0.5, lw - 1, badgeH - 1, 2.5);
    ctx.clip();
    ctx.fillStyle = s.fillSoft;
    ctx.fillRect(bx, by, lw, badgeH);
    const barTrackW = lw - 2;
    const barFillW = Math.max(2, (barTrackW * s.pct) / 100);
    ctx.globalAlpha = s.isDominant ? 0.85 : 0.5;
    ctx.fillStyle = s.color;
    ctx.fillRect(bx + 1, by + badgeH - 2.2, barFillW, 1.8);
    ctx.restore();

    ctx.globalAlpha = s.isDominant ? 1 : 0.85;
    ctx.fillStyle = s.color;
    ctx.textBaseline = 'alphabetic';
    ctx.font = isAr
      ? '700 7.5px "IBM Plex Sans Arabic", "IBM Plex Mono", sans-serif'
      : '700 7px "IBM Plex Mono", sans-serif';
    ctx.fillText(nameTxt, bx + padX, by + 9.2);

    ctx.font = '700 7.2px "IBM Plex Mono", sans-serif';
    ctx.fillStyle = isDark ? '#F5F2EB' : '#1B1916';
    ctx.fillText(pctTxt, bx + padX + nameW + gap, by + 9.2);
    ctx.restore();
  }

  ctx.save();
  ctx.fillStyle = goldColor;
  ctx.beginPath();
  ctx.arc(anchorX, anchorY, 2.5, 0, Math.PI * 2);
  ctx.fill();

  const drawInvTick = (price: number, color: string) => {
    const iy = series.priceToCoordinate(price);
    if (iy === null) return;
    const yNum = Number(iy);
    if (yNum < plotTop || yNum > plotBottom) return;
    ctx.strokeStyle = color;
    ctx.setLineDash([2, 2]);
    ctx.lineWidth = 0.9;
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.moveTo(anchorX, yNum);
    ctx.lineTo(Math.min(plotRight - 4, anchorX + 34), yNum);
    ctx.stroke();
    ctx.setLineDash([]);
  };
  drawInvTick(mp.bullishInvalidation, bullColor);
  drawInvTick(mp.bearishInvalidation, bearColor);
  ctx.restore();
}
