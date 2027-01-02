import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import type { InstitutionalManipulationReport } from '../../quant/manipulation';
import type { MarketPathProjection } from '../../quant/marketPath';
import type { AnalysisSnapshot, Candle, Language, SniperTarget } from '../../quant/types';
import { drawRoundRect, measureTextCached } from './canvasHelpers';
import type { AnnotationHitbox, AnnotationInfo, ChartOverlays } from './chartTypes';
import { drawMarketPathAndManipulationLayer } from './marketPathLayer';

export interface SniperAnimationState {
  startMs: number;
  seenTradeKey: string;
  discoveryMs: number;
  lastAnchorPos: { x: number; y: number } | null;
  canvasCleared: boolean;
}

export interface SniperOverlayDrawParams {
  nowMs: number;
  staticLock?: boolean;
  canvas: HTMLCanvasElement;
  chart: IChartApi;
  series: ISeriesApi<'Candlestick'>;
  snap: AnalysisSnapshot;
  container: HTMLDivElement;
  overlays: ChartOverlays;
  showMarketPath: boolean;
  marketPath: MarketPathProjection | null;
  manipulation: InstitutionalManipulationReport;
  theme: 'light' | 'dark';
  lang: Language;
  livePrice: number | null;
  liveTick: Candle | null;
  animState: SniperAnimationState;
}

export function drawSniperCanvasLayer({
  nowMs,
  staticLock = false,
  canvas,
  chart,
  series,
  snap,
  container,
  overlays,
  showMarketPath,
  marketPath,
  manipulation,
  theme,
  lang,
  livePrice,
  liveTick,
  animState,
}: SniperOverlayDrawParams): AnnotationHitbox[] {
  const sniper = snap?.sniper ?? null;
  const mp = showMarketPath ? marketPath : null;
  const hasSniperToDraw = Boolean(overlays.sniper && sniper && snap && snap.candles.length > 0);
  const hasPathToDraw = Boolean(mp && snap && snap.candles.length >= 30);
  const hasManipToDraw = Boolean(overlays.zones && manipulation.latestActive);
  const hasFutureTrapsToDraw = Boolean(overlays.zones && snap?.futureTraps?.zones.length);

  if (!hasSniperToDraw && !hasPathToDraw && !hasManipToDraw && !hasFutureTrapsToDraw) {
    if (!animState.canvasCleared) {
      const c = canvas.getContext('2d');
      c?.clearRect(0, 0, canvas.width, canvas.height);
      animState.canvasCleared = true;
    }
    return [];
  }

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssWidth = container.clientWidth;
  const cssHeight = container.clientHeight;
  if (cssWidth <= 0 || cssHeight <= 0) return [];
  const targetW = Math.floor(cssWidth * dpr);
  const targetH = Math.floor(cssHeight * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];

  animState.canvasCleared = false;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);

  const timeScale = chart.timeScale();
  const plotRight = cssWidth - 76;
  const plotTop = 12;
  const plotBottom = cssHeight - 28;
  const isDark = theme === 'dark';
  const isAr = lang === 'ar';
  const isNarrow = plotRight < 420;
  const goldColor = isDark ? '#F5C451' : '#9B7020';
  const bullColor = isDark ? '#10B981' : '#0E8F64';
  const bearColor = isDark ? '#EF4444' : '#C93232';

  const barToX = (idx: number, fallbackTime?: number): number | null => {
    const clampedIdx = Math.max(0, Math.min(snap.candles.length - 1, idx));
    const t = fallbackTime ?? snap.candles[clampedIdx]?.time;
    if (t !== undefined) {
      const tx = timeScale.timeToCoordinate(t as UTCTimestamp);
      if (tx !== null) return tx;
    }
    return timeScale.logicalToCoordinate(idx as unknown as Parameters<typeof timeScale.logicalToCoordinate>[0]);
  };

  const drawMarketPathLayer = (ctx2: CanvasRenderingContext2D) => {
    const lastBarIdx = snap.candles.length - 1;
    drawMarketPathAndManipulationLayer({
      ctx: ctx2,
      series,
      barToX,
      mp,
      manipulation,
      futureTraps: snap.futureTraps ?? null,
      lastBarIndex: lastBarIdx,
      lastBarTime: snap.candles[lastBarIdx]?.time,
      showZones: overlays.zones,
      plotTop,
      plotBottom,
      plotRight,
      isDark,
      isAr,
      goldColor,
      bullColor,
      bearColor,
    });
  };

  if (!hasSniperToDraw || !sniper) {
    drawMarketPathLayer(ctx);
    return [];
  }

  const startXRaw = barToX(sniper.startBarIndex);
  const endXRaw = barToX(sniper.endBarIndex);
  if (startXRaw === null && endXRaw === null) return [];

  const startX = Math.max(4, Math.min(plotRight - 10, startXRaw ?? 4));
  const endX = Math.max(startX + 12, Math.min(plotRight - 2, endXRaw ?? plotRight - 2));
  const spanX = Math.max(12, endX - startX);

  if (animState.startMs === 0) animState.startMs = nowMs;
  const elapsedSec = Math.max(0, (nowMs - animState.startMs) / 1000);

  const rawSequence: SniperTarget[] = sniper.scanPoints.length > 0
    ? sniper.scanPoints
    : [sniper.topTarget, sniper.bottomTarget].filter((x): x is SniperTarget => Boolean(x));
  const active = sniper.activeTarget ?? rawSequence[rawSequence.length - 1] ?? null;
  if (rawSequence.length === 0 || !active) return [];

  const pts = rawSequence
    .map((target) => {
      const x = barToX(target.barIndex, target.time);
      const y = series.priceToCoordinate(target.price);
      if (x === null || y === null) return null;
      return { target, x: Number(x), y: Number(y) };
    })
    .filter((p): p is { target: SniperTarget; x: number; y: number } => p !== null);

  if (pts.length === 0) return [];

  const lastIdx = snap.candles.length - 1;
  const lastCandle = snap.candles[lastIdx];
  const latestSig =
    snap.signals.length > 0
      ? snap.signals.reduce((best, cur) => (cur.time >= best.time ? cur : best), snap.signals[0])
      : null;

  const pairKey = `${snap.symbol}:${snap.interval}`;
  const sigPart = latestSig ? latestSig.id : '';
  const lockedPart = active.status === 'LOCKED' ? `${active.time}:${active.direction}` : '';
  const tradeKey = `${pairKey}|${sigPart}|${lockedPart}`;
  const prevKey = animState.seenTradeKey;
  if (!prevKey.startsWith(`${pairKey}|`)) {
    animState.seenTradeKey = tradeKey;
    animState.discoveryMs = 0;
    animState.lastAnchorPos = null;
  } else if (prevKey !== tradeKey) {
    animState.seenTradeKey = tradeKey;
    animState.discoveryMs = nowMs;
  }

  const discoveryAgeSec = animState.discoveryMs > 0 ? Math.max(0, (nowMs - animState.discoveryMs) / 1000) : Infinity;
  const isGlidingNew = !staticLock && discoveryAgeSec < 0.9;
  const showNewPulse = !staticLock && discoveryAgeSec < 6;

  const liveAnchorPrice = livePrice ?? liveTick?.close ?? lastCandle.close;
  const lastCandleXRaw = barToX(lastIdx, lastCandle.time);
  const lastCandleYRaw = series.priceToCoordinate(liveAnchorPrice);

  const nextSniperHitboxes: AnnotationHitbox[] = [];
  ctx.save();

  const frameTop = plotTop + (isNarrow ? 44 : 26);
  const frameBot = plotBottom - 6;

  ctx.strokeStyle = isDark ? 'rgba(245, 196, 81, 0.24)' : 'rgba(155, 112, 32, 0.22)';
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 4]);
  ctx.beginPath();
  ctx.moveTo(startX, frameTop);
  ctx.lineTo(startX, frameBot);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.strokeStyle = isDark ? 'rgba(245, 196, 81, 0.22)' : 'rgba(155, 112, 32, 0.20)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(startX, frameTop);
  ctx.lineTo(endX, frameTop);
  ctx.stroke();

  if (isGlidingNew) {
    const beamPhase = Math.min(1, discoveryAgeSec / 0.9);
    const beamX = startX + spanX * beamPhase;
    const grad = ctx.createLinearGradient(beamX - 28, 0, beamX + 2, 0);
    grad.addColorStop(0, 'rgba(245, 196, 81, 0)');
    grad.addColorStop(1, isDark ? 'rgba(245, 196, 81, 0.14)' : 'rgba(155, 112, 32, 0.10)');
    ctx.fillStyle = grad;
    ctx.fillRect(Math.max(startX, beamX - 28), frameTop, Math.min(30, beamX - startX + 2), frameBot - frameTop);

    ctx.strokeStyle = isDark ? 'rgba(245, 196, 81, 0.45)' : 'rgba(155, 112, 32, 0.35)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(beamX, frameTop);
    ctx.lineTo(beamX, frameBot);
    ctx.stroke();
  }

  ctx.strokeStyle = goldColor;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(startX, frameTop + 6);
  ctx.lineTo(startX, frameTop);
  ctx.lineTo(startX + 7, frameTop);
  ctx.moveTo(endX - 7, frameTop);
  ctx.lineTo(endX, frameTop);
  ctx.lineTo(endX, frameTop + 6);
  ctx.stroke();

  const winLabel = isAr ? `قنص · ${sniper.windowBars}` : `SNP · ${sniper.windowBars}`;
  ctx.font = '600 7px "IBM Plex Mono", "IBM Plex Sans Arabic", sans-serif';
  const winW = ctx.measureText(winLabel).width + 8;
  const winH = 11.5;
  const winX = Math.max(6, Math.min(plotRight - winW - 4, endX - winW));
  const winY = frameTop - winH / 2;
  ctx.fillStyle = isDark ? 'rgba(15, 20, 30, 0.84)' : 'rgba(253, 250, 242, 0.90)';
  ctx.strokeStyle = isDark ? 'rgba(245, 196, 81, 0.34)' : 'rgba(155, 112, 32, 0.32)';
  ctx.lineWidth = 0.7;
  drawRoundRect(ctx, winX, winY, winW, winH, 3);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = goldColor;
  ctx.fillText(winLabel, winX + 4, winY + 8.2);

  const buildInfo = (t: SniperTarget): AnnotationInfo => ({
    code: `SNIPER ${sniper.windowBars}`,
    price: t.price,
    tone: t.direction === 'TOP_SHORT' ? 'bear' : 'bull',
    titleAr: `${t.labelAr} (${t.score}/100)`,
    titleEn: `${t.labelEn} (${t.score}/100)`,
    summaryAr: `رادار القنص يمسح آخر ${sniper.windowBars} شمعة (${snap.interval.toUpperCase()}). الحالة: ${
      t.status === 'LOCKED' ? 'إغلاق هدف' : t.status === 'ARMED' ? 'جاهز للارتداد' : 'مراقبة نشطة'
    } · نسبة الذيل: ${Math.round(t.wickRatio * 100)}% · البُعد عن السعر: ${t.distanceAtr} ATR · العمر: ${t.ageBars} شمعة${
      t.sweptPrior ? ' · تم سحب سيولة قريبة.' : '.'
    }`,
    summaryEn: `Causal Sniper radar scans the trailing ${sniper.windowBars} candles (${snap.interval.toUpperCase()}). Status: ${t.status} · Wick rejection: ${Math.round(
      t.wickRatio * 100,
    )}% · Distance: ${t.distanceAtr} ATR · Age: ${t.ageBars} bars${t.sweptPrior ? ' · Liquidity swept.' : '.'}`,
  });

  nextSniperHitboxes.push({
    x: winX - 4,
    y: winY - 4,
    w: winW + 8,
    h: winH + 8,
    info: buildInfo(active),
  });

  const anchors = [sniper.topTarget, sniper.bottomTarget].filter((x): x is SniperTarget => Boolean(x));
  for (const anc of anchors) {
    const ax = barToX(anc.barIndex, anc.time);
    const ay = series.priceToCoordinate(anc.price);
    if (ax === null || ay === null || ax < -16 || ax > plotRight + 16 || ay < plotTop - 16 || ay > plotBottom + 16) continue;
    const isTop = anc.direction === 'TOP_SHORT';
    const col = isTop ? bearColor : bullColor;
    ctx.save();
    ctx.globalAlpha = 0.52;
    ctx.strokeStyle = col;
    ctx.lineWidth = 0.8;
    ctx.setLineDash([1.5, 2]);
    ctx.beginPath();
    ctx.arc(ax, ay, 3.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(ax, ay, 1.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const fallbackPt = pts.find((p) => p.target.barIndex === active.barIndex && p.target.direction === active.direction) ?? pts[pts.length - 1];
  const targetX = lastCandleXRaw !== null ? Number(lastCandleXRaw) : fallbackPt.x;
  const targetY = lastCandleYRaw !== null ? Number(lastCandleYRaw) : fallbackPt.y;

  let rx = targetX;
  let ry = targetY;
  const focusTarget: SniperTarget = active;
  const effectiveDirection: 'TOP_SHORT' | 'BOTTOM_LONG' =
    latestSig && latestSig.time >= active.time ? latestSig.direction : active.direction;
  const lockIntensity = isGlidingNew ? Math.max(0.35, Math.min(1, discoveryAgeSec / 0.65)) : 1;

  if (isGlidingNew && animState.lastAnchorPos) {
    const fromPt = animState.lastAnchorPos;
    const glideFrac = Math.min(1, discoveryAgeSec / 0.72);
    const ease = glideFrac < 0.5
      ? 4 * glideFrac * glideFrac * glideFrac
      : 1 - Math.pow(-2 * glideFrac + 2, 3) / 2;
    rx = fromPt.x + (targetX - fromPt.x) * ease;
    ry = fromPt.y + (targetY - fromPt.y) * ease;

    if (Math.hypot(targetX - fromPt.x, targetY - fromPt.y) > 10) {
      ctx.save();
      ctx.strokeStyle = isDark ? 'rgba(245, 196, 81, 0.42)' : 'rgba(155, 112, 32, 0.34)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(fromPt.x, fromPt.y);
      ctx.lineTo(rx, ry);
      ctx.stroke();
      ctx.restore();
    }
  }

  const inPlot = rx >= -24 && rx <= plotRight + 24 && ry >= plotTop - 24 && ry <= plotBottom + 24;
  if (inPlot) {
    const clampedX = Math.max(18, Math.min(plotRight - 18, rx));
    const clampedY = Math.max(plotTop + 18, Math.min(plotBottom - 18, ry));
    if (!isGlidingNew) {
      animState.lastAnchorPos = { x: clampedX, y: clampedY };
    }

    const isShort = effectiveDirection === 'TOP_SHORT';
    const retCol = isShort ? bearColor : bullColor;
    const actionWord = isShort ? 'SELL' : 'BUY';
    const pulseSpeed = showNewPulse ? 5.2 : 2.2;
    const pulse = staticLock ? 0.35 : (0.5 + 0.5 * Math.sin(elapsedSec * pulseSpeed));
    const outerR = 5.6 + pulse * (showNewPulse ? 3.5 : 2.2);

    ctx.save();
    ctx.strokeStyle = retCol;
    ctx.globalAlpha = (1 - pulse * 0.45) * (showNewPulse ? 0.72 : 0.42) * lockIntensity;
    ctx.lineWidth = showNewPulse ? 1.15 : 0.85;
    ctx.beginPath();
    ctx.arc(clampedX, clampedY, outerR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = retCol;
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.arc(clampedX, clampedY, 4.1, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = isDark ? 'rgba(248, 250, 252, 0.88)' : 'rgba(30, 41, 59, 0.85)';
    ctx.lineWidth = 0.85;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(clampedX - 7.5, clampedY);
    ctx.lineTo(clampedX - 2.6, clampedY);
    ctx.moveTo(clampedX + 2.6, clampedY);
    ctx.lineTo(clampedX + 7.5, clampedY);
    ctx.moveTo(clampedX, clampedY - 7.5);
    ctx.lineTo(clampedX, clampedY - 2.6);
    ctx.moveTo(clampedX, clampedY + 2.6);
    ctx.lineTo(clampedX, clampedY + 7.5);
    ctx.stroke();

    ctx.fillStyle = goldColor;
    ctx.beginPath();
    ctx.arc(clampedX, clampedY, 1.35, 0, Math.PI * 2);
    ctx.fill();

    const newSuffix = showNewPulse ? (isAr ? ' · جديد' : ' · NEW') : '';
    const detailTxt = `${focusTarget.score}${newSuffix}`;

    ctx.font = '800 7px "IBM Plex Mono", sans-serif';
    const actionW = measureTextCached(ctx, actionWord) + 7;
    ctx.font = '700 7px "IBM Plex Mono", "IBM Plex Sans Arabic", sans-serif';
    const detailW = measureTextCached(ctx, detailTxt) + 7;
    const bw = actionW + detailW;
    const bh = 13;
    const preferAbove = isShort ? clampedY > frameTop + 28 : clampedY > plotBottom - 32;
    const bx = Math.max(6, Math.min(plotRight - bw - 6, clampedX - bw / 2));
    const by = preferAbove ? clampedY - 22 : clampedY + 10;

    ctx.fillStyle = isDark ? 'rgba(11, 15, 23, 0.92)' : 'rgba(255, 255, 255, 0.95)';
    ctx.strokeStyle = isShort
      ? (isDark ? 'rgba(239, 68, 68, 0.60)' : 'rgba(201, 50, 50, 0.50)')
      : (isDark ? 'rgba(16, 185, 129, 0.60)' : 'rgba(14, 143, 100, 0.50)');
    ctx.lineWidth = showNewPulse ? 1 : 0.75;
    drawRoundRect(ctx, bx, by, bw, bh, 3);
    ctx.fill();
    ctx.stroke();

    ctx.save();
    drawRoundRect(ctx, bx + 1, by + 1, bw - 2, bh - 2, 2.5);
    ctx.clip();
    ctx.fillStyle = isShort ? bearColor : bullColor;
    ctx.fillRect(bx + 1, by + 1, actionW - 1, bh - 2);
    ctx.restore();

    ctx.font = '800 7px "IBM Plex Mono", sans-serif';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(actionWord, bx + 3.5, by + 8.9);

    ctx.font = '700 7px "IBM Plex Mono", "IBM Plex Sans Arabic", sans-serif';
    ctx.fillStyle = retCol;
    ctx.fillText(detailTxt, bx + actionW + 3, by + 8.9);

    const info: AnnotationInfo = {
      ...buildInfo(focusTarget),
      tone: isShort ? 'bear' : 'bull',
      titleAr: `${actionWord} · ${focusTarget.labelAr} (${focusTarget.score}/100)`,
      titleEn: `${actionWord} · ${focusTarget.labelEn} (${focusTarget.score}/100)`,
    };
    nextSniperHitboxes.push({
      x: clampedX - 16,
      y: clampedY - 16,
      w: 32,
      h: 32,
      info,
    });
    nextSniperHitboxes.push({
      x: bx - 4,
      y: by - 4,
      w: bw + 8,
      h: bh + 8,
      info,
    });

    const isSnipedCapture = Boolean(latestSig || active.status === 'LOCKED');
    if (isSnipedCapture) {
      let srcX = clampedX;
      let srcY = clampedY;
      if (latestSig && latestSig.time >= active.time) {
        const sxRaw = barToX(latestSig.barIndex, latestSig.time);
        const syRaw = series.priceToCoordinate(latestSig.entry);
        if (sxRaw !== null && syRaw !== null) {
          srcX = Math.max(18, Math.min(plotRight - 18, Number(sxRaw)));
          srcY = Math.max(plotTop + 18, Math.min(plotBottom - 18, Number(syRaw)));
        }
      }
      const cageX = Math.max(plotRight - 44, 60);
      const cageY = Math.max(plotTop + 30, plotBottom - 44);
      if (Math.hypot(cageX - srcX, cageY - srcY) > 26) {
        const cpX = Math.min(plotRight - 10, (srcX + cageX) * 0.5 + 24);
        const cpY = Math.min(plotBottom - 14, Math.max(srcY, cageY) - 24);
        const evalQ = (t: number) => {
          const mt = 1 - t;
          return {
            x: mt * mt * srcX + 2 * mt * t * cpX + t * t * cageX,
            y: mt * mt * srcY + 2 * mt * t * cpY + t * t * cageY,
          };
        };

        ctx.save();
        ctx.strokeStyle = retCol;
        ctx.globalAlpha = showNewPulse ? 0.34 : 0.16;
        ctx.lineWidth = showNewPulse ? 1.1 : 0.85;
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.moveTo(srcX, srcY);
        ctx.quadraticCurveTo(cpX, cpY, cageX, cageY);
        ctx.stroke();
        ctx.setLineDash([]);

        if (!staticLock && discoveryAgeSec < 2.2) {
          const rawP = Math.min(1, discoveryAgeSec / 1.1);
          const p = 1 - Math.pow(1 - rawP, 3);
          const tailStart = Math.max(0, p - 0.18);
          const steps = 10;

          ctx.strokeStyle = goldColor;
          ctx.globalAlpha = 0.82 * (1 - Math.max(0, (discoveryAgeSec - 1.2) / 1.0));
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          const p0 = evalQ(tailStart);
          ctx.moveTo(p0.x, p0.y);
          for (let i = 1; i <= steps; i++) {
            const pt = evalQ(tailStart + ((p - tailStart) * i) / steps);
            ctx.lineTo(pt.x, pt.y);
          }
          ctx.stroke();

          if (p < 0.995) {
            const head = evalQ(p);
            ctx.globalAlpha = 0.95;
            ctx.fillStyle = retCol;
            ctx.beginPath();
            ctx.arc(head.x, head.y, 3.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#FFFFFF';
            ctx.beginPath();
            ctx.arc(head.x, head.y, 1.3, 0, Math.PI * 2);
            ctx.fill();

            const flyTxt = isShort ? 'SELL ▼' : 'BUY ▲';
            ctx.font = '800 7.5px "IBM Plex Mono", sans-serif';
            const fw = measureTextCached(ctx, flyTxt) + 8;
            const fh = 12;
            const fx = Math.max(6, Math.min(plotRight - fw - 4, head.x + 6));
            const fy = Math.max(plotTop + 4, Math.min(plotBottom - fh - 4, head.y - 14));
            ctx.fillStyle = isShort
              ? (isDark ? '#DC2626' : '#C93232')
              : (isDark ? '#059669' : '#0E8F64');
            ctx.strokeStyle = goldColor;
            ctx.lineWidth = 0.8;
            drawRoundRect(ctx, fx, fy, fw, fh, 3);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#FFFFFF';
            ctx.textBaseline = 'alphabetic';
            ctx.fillText(flyTxt, fx + 4, fy + 8.6);
          }

          if (discoveryAgeSec >= 0.85) {
            const impact = Math.min(1, (discoveryAgeSec - 0.85) / 1.05);
            ctx.globalAlpha = (1 - impact) * 0.78;
            ctx.strokeStyle = goldColor;
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.arc(cageX, cageY, 7 + impact * 18, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }
  }

  ctx.restore();
  drawMarketPathLayer(ctx);
  return nextSniperHitboxes;
}
