import { useEffect, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { formatPrice, formatTimestamp } from '../quant/format';
import type { AnalysisSnapshot, BacktestTrade, Candle, EngineMode, Language, QuantSignal } from '../quant/types';

export interface ChartOverlays {
  zones: boolean;
  ote: boolean;
  signals: boolean;
  ema: boolean;
  sessions: boolean;
  cvd: boolean;
  volumeProfile: boolean;
  radarArcs: boolean;
}

interface TradingChartProps {
  snapshot: AnalysisSnapshot | null;
  liveTick: Candle | null;
  selectedSignal: QuantSignal | null;
  trades?: BacktestTrade[];
  isExplicitSelection?: boolean;
  onSelectSignal: (sig: QuantSignal) => void;
  onOpenDesk?: () => void;
  overlays: ChartOverlays;
  lang: Language;
  theme: 'light' | 'dark';
  focusSignalTime: number | null;
  autoFitKey: number;
  jumpLatestKey: number;
  riskUsd?: number;
  engineMode?: EngineMode;
  onToggleEngineMode?: () => void;
  ifcaCounts?: { approved: number; total: number } | null;
  onChartReadyToggle?: () => void;
}

function formatShortTradeDate(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${mm}/${dd}`;
}

function getExitStatusTag(reason: BacktestTrade['exitReason']): string {
  switch (reason) {
    case 'SL':
      return 'SL';
    case 'TP':
    case 'TP1+TP':
      return 'TP';
    case 'TP1+BE':
      return 'TP1+BE';
    case 'TP1+TO':
      return 'TP1';
    case 'BE':
      return 'BE';
    case 'TIMEOUT':
      return 'TO';
    case 'OPEN':
      return 'LIVE';
  }
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// 5-Tier Zero-Overlap Collision Grid for high-density label placement
class CollisionGrid {
  private placed: Rect[] = [];

  tryPlace(rect: Rect, maxTiers = 5, stepY = 18): Rect | null {
    for (let tier = 0; tier < maxTiers; tier++) {
      const candidate: Rect = {
        x: rect.x,
        y: rect.y - tier * stepY,
        w: rect.w,
        h: rect.h,
      };
      if (!this.collides(candidate)) {
        this.placed.push(candidate);
        return candidate;
      }
    }
    return null;
  }

  tryPlaceExact(rect: Rect): Rect | null {
    if (this.collides(rect)) return null;
    this.placed.push(rect);
    return rect;
  }

  private collides(a: Rect): boolean {
    const pad = 2;
    for (const b of this.placed) {
      if (
        a.x < b.x + b.w + pad &&
        a.x + a.w + pad > b.x &&
        a.y < b.y + b.h + pad &&
        a.y + a.h + pad > b.y
      ) {
        return true;
      }
    }
    return false;
  }
}

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function TradingChart({
  snapshot,
  liveTick,
  selectedSignal,
  trades = [],
  isExplicitSelection = false,
  onSelectSignal,
  onOpenDesk,
  overlays,
  lang,
  theme,
  focusSignalTime,
  autoFitKey,
  jumpLatestKey,
  riskUsd = 100,
  engineMode = 'IFCA',
  onToggleEngineMode,
  ifcaCounts = null,
}: TradingChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const ema21Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const ema50Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const ema200Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const deltaSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const rafRef = useRef<number | null>(null);

  // Store latest props in refs so canvas draw callback avoids tearing down the chart
  const snapshotRef = useRef<AnalysisSnapshot | null>(snapshot);
  const selectedRef = useRef<QuantSignal | null>(selectedSignal);
  const tradesRef = useRef<BacktestTrade[]>(trades);
  const isExplicitSelectionRef = useRef<boolean>(isExplicitSelection);
  const overlaysRef = useRef<ChartOverlays>(overlays);
  const langRef = useRef<Language>(lang);
  const themeRef = useRef<'light' | 'dark'>(theme);
  const riskUsdRef = useRef<number>(riskUsd);
  const engineModeRef = useRef<EngineMode>(engineMode);
  const lastSymbolIntervalRef = useRef<string>('');

  snapshotRef.current = snapshot;
  selectedRef.current = selectedSignal;
  tradesRef.current = trades;
  isExplicitSelectionRef.current = isExplicitSelection;
  overlaysRef.current = overlays;
  langRef.current = lang;
  themeRef.current = theme;
  riskUsdRef.current = riskUsd;
  engineModeRef.current = engineMode;

  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const scheduleOverlayDraw = () => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      drawOverlay();
    });
  };

  const drawOverlay = () => {
    const canvas = canvasRef.current;
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const snap = snapshotRef.current;
    const container = containerRef.current;
    if (!canvas || !chart || !series || !snap || !container || snap.candles.length === 0) {
      if (canvas) {
        const ctx = canvas.getContext('2d');
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
      }
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssWidth = container.clientWidth;
    const cssHeight = container.clientHeight;
    if (cssWidth <= 0 || cssHeight <= 0) return;

    const targetW = Math.floor(cssWidth * dpr);
    const targetH = Math.floor(cssHeight * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    const isDark = themeRef.current === 'dark';
    const goldColor = isDark ? '#D4A13E' : '#947034';
    const bullColor = isDark ? '#10B981' : '#0E8F64';
    const bearColor = isDark ? '#EF4444' : '#C93232';
    const badgeGoldBg = isDark ? 'rgba(212, 161, 62, 0.16)' : '#FBF3DF';
    const badgeGoldBorder = isDark ? 'rgba(212, 161, 62, 0.5)' : '#E5D2A2';
    const badgeSurfaceBg = isDark ? 'rgba(17, 24, 39, 0.94)' : 'rgba(255, 255, 255, 0.94)';

    const timeScale = chart.timeScale();
    const visibleRange = timeScale.getVisibleLogicalRange();
    if (!visibleRange) return;

    const plotRight = cssWidth - 76;
    const plotTop = 8;
    const plotBottom = cssHeight - 28;
    const minIdx = Math.max(0, Math.floor(visibleRange.from) - 3);
    const maxIdx = Math.min(snap.candles.length - 1, Math.ceil(visibleRange.to) + 3);
    const ov = overlaysRef.current;
    const grid = new CollisionGrid();
    const lastTime = snap.candles[snap.candles.length - 1].time;
    const activeSig = selectedRef.current;
    const tradeBySignalId = new Map<string, BacktestTrade>();
    for (const tr of tradesRef.current) tradeBySignalId.set(tr.signalId, tr);
    const activeTrade = activeSig ? (tradeBySignalId.get(activeSig.id) ?? null) : null;
    const activeIsClosed = Boolean(activeTrade && activeTrade.exitReason !== 'OPEN');
    let activeExitBarIdx = -1;
    if (activeTrade && activeIsClosed) {
      activeExitBarIdx = snap.candles.findIndex((c) => c.time >= activeTrade.exitTime);
      if (activeExitBarIdx < 0) activeExitBarIdx = snap.candles.length - 1;
    }
    const activeBarsSinceExit =
      activeExitBarIdx >= 0 ? Math.max(0, snap.candles.length - 1 - activeExitBarIdx) : 0;
    const hideStaleActive =
      activeIsClosed && activeBarsSinceExit > 24 && !isExplicitSelectionRef.current;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, plotTop, plotRight, plotBottom - plotTop);
    ctx.clip();

    // 0. Subtle Concentric Radar Arcs behind the active signal (hidden for stale closed trades)
    if (ov.radarArcs && activeSig && !hideStaleActive) {
      const rx = timeScale.timeToCoordinate(activeSig.time as UTCTimestamp);
      const ry = series.priceToCoordinate(activeSig.entry);
      const cx = rx !== null ? Math.max(plotRight * 0.25, Math.min(plotRight * 0.85, rx)) : plotRight * 0.55;
      const cy = ry !== null ? Math.max(plotTop + 40, Math.min(plotBottom - 40, ry)) : (plotTop + plotBottom) / 2;
      const maxR = Math.min(plotRight, plotBottom - plotTop) * 0.58;
      ctx.save();
      for (let k = 1; k <= 5; k++) {
        const radius = (maxR * k) / 5;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.strokeStyle = isDark ? 'rgba(212, 161, 62, 0.08)' : 'rgba(148, 112, 52, 0.11)';
        ctx.lineWidth = k === 3 ? 1.1 : 0.8;
        ctx.stroke();
      }
      // Subtle vertical dashed anchor line at active signal
      if (rx !== null && rx > 0 && rx < plotRight) {
        ctx.beginPath();
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = isDark ? 'rgba(212, 161, 62, 0.25)' : 'rgba(148, 112, 52, 0.3)';
        ctx.moveTo(rx, plotTop);
        ctx.lineTo(rx, plotBottom);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }

    // 0b. Right-Edge Horizontal Volume Profile across visible bars
    if (ov.volumeProfile && maxIdx > minIdx) {
      let minP = Infinity;
      let maxP = -Infinity;
      for (let i = minIdx; i <= maxIdx; i++) {
        const b = snap.candles[i];
        if (b.low < minP) minP = b.low;
        if (b.high > maxP) maxP = b.high;
      }
      if (Number.isFinite(minP) && Number.isFinite(maxP) && maxP > minP) {
        const bins = 26;
        const step = (maxP - minP) / bins;
        const bullVol = new Array<number>(bins).fill(0);
        const bearVol = new Array<number>(bins).fill(0);
        for (let i = minIdx; i <= maxIdx; i++) {
          const b = snap.candles[i];
          const mid = (b.high + b.low + b.close) / 3;
          const idx = Math.min(bins - 1, Math.max(0, Math.floor((mid - minP) / step)));
          if (b.close >= b.open) bullVol[idx] += b.volume;
          else bearVol[idx] += b.volume;
        }
        const maxVol = Math.max(
          1,
          ...bullVol.map((v, k) => v + bearVol[k]),
        );
        const maxBarW = Math.min(68, plotRight * 0.16);
        for (let k = 0; k < bins; k++) {
          const total = bullVol[k] + bearVol[k];
          if (total <= 0) continue;
          const pTop = minP + (k + 1) * step;
          const pBot = minP + k * step;
          const y1 = series.priceToCoordinate(pTop);
          const y2 = series.priceToCoordinate(pBot);
          if (y1 === null || y2 === null) continue;
          const barH = Math.max(2, Math.abs(y2 - y1) - 1);
          const wBull = (bullVol[k] / maxVol) * maxBarW;
          const wBear = (bearVol[k] / maxVol) * maxBarW;
          const y = Math.min(y1, y2);
          ctx.fillStyle = isDark ? 'rgba(16, 185, 129, 0.16)' : 'rgba(14, 143, 100, 0.16)';
          ctx.fillRect(plotRight - wBull - wBear, y, wBull, barH);
          ctx.fillStyle = isDark ? 'rgba(239, 68, 68, 0.16)' : 'rgba(201, 50, 50, 0.16)';
          ctx.fillRect(plotRight - wBear, y, wBear, barH);
        }
      }
    }

    // 1. Intraday Session Killzones (Asia / London / NY) + Latest Asian High/Low
    if (ov.sessions && (snap.interval === '1m' || snap.interval === '5m' || snap.interval === '15m' || snap.interval === '1h')) {
      const approxBarW = Math.max(2, plotRight / Math.max(10, visibleRange.to - visibleRange.from));
      let asiaHi = -Infinity;
      let asiaLo = Infinity;
      let lastAsiaDay = -1;

      for (let i = minIdx; i <= maxIdx; i++) {
        const bar = snap.candles[i];
        const x = timeScale.timeToCoordinate(bar.time as UTCTimestamp);
        if (x === null) continue;
        const d = new Date(bar.time * 1000);
        const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
        const dayKey = Math.floor(bar.time / 86400);

        let fill: string | null = null;
        if (mins >= 0 && mins < 7 * 60) {
          fill = isDark ? 'rgba(148, 163, 184, 0.04)' : 'rgba(154, 146, 131, 0.05)';
          if (dayKey !== lastAsiaDay) {
            lastAsiaDay = dayKey;
            asiaHi = bar.high;
            asiaLo = bar.low;
          } else {
            if (bar.high > asiaHi) asiaHi = bar.high;
            if (bar.low < asiaLo) asiaLo = bar.low;
          }
        } else if (mins >= 7 * 60 && mins < 10 * 60) {
          fill = isDark ? 'rgba(56, 189, 248, 0.06)' : 'rgba(30, 136, 181, 0.05)';
        } else if (mins >= 12 * 60 + 30 && mins < 15 * 60 + 30) {
          fill = isDark ? 'rgba(212, 161, 62, 0.06)' : 'rgba(148, 112, 52, 0.055)';
        }

        if (fill) {
          ctx.fillStyle = fill;
          ctx.fillRect(x - approxBarW / 2, plotTop, approxBarW + 0.5, plotBottom - plotTop);
        }
      }

      if (Number.isFinite(asiaHi) && Number.isFinite(asiaLo) && asiaHi > asiaLo) {
        const yHi = series.priceToCoordinate(asiaHi);
        const yLo = series.priceToCoordinate(asiaLo);
        ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.35)' : 'rgba(108, 102, 90, 0.28)';
        ctx.setLineDash([2, 4]);
        ctx.lineWidth = 1;
        ctx.font = '500 9.5px "IBM Plex Mono", monospace';
        if (yHi !== null && yHi > plotTop && yHi < plotBottom) {
          ctx.beginPath();
          ctx.moveTo(0, yHi);
          ctx.lineTo(plotRight, yHi);
          ctx.stroke();
          ctx.fillStyle = isDark ? 'rgba(148, 163, 184, 0.72)' : 'rgba(108, 102, 90, 0.78)';
          ctx.fillText(`ASH ${formatPrice(asiaHi, snap.symbol)}`, 8, yHi - 3);
        }
        if (yLo !== null && yLo > plotTop && yLo < plotBottom) {
          ctx.beginPath();
          ctx.moveTo(0, yLo);
          ctx.lineTo(plotRight, yLo);
          ctx.stroke();
          ctx.fillStyle = isDark ? 'rgba(148, 163, 184, 0.72)' : 'rgba(108, 102, 90, 0.78)';
          ctx.fillText(`ASL ${formatPrice(asiaLo, snap.symbol)}`, 8, yLo + 10);
        }
        ctx.setLineDash([]);
      }
    }

    // 2. Dealing Range Equilibrium & OTE pockets (whisper-soft bands, no crowded boxes)
    if (ov.ote && snap.dealingRange.anchorHigh > snap.dealingRange.anchorLow) {
      const dr = snap.dealingRange;
      const yEq = series.priceToCoordinate(dr.equilibrium);
      const yOteShortTop = series.priceToCoordinate(dr.oteShortHigh);
      const yOteShortBot = series.priceToCoordinate(dr.oteShortLow);
      const yOteLongTop = series.priceToCoordinate(dr.oteLongHigh);
      const yOteLongBot = series.priceToCoordinate(dr.oteLongLow);
      const bandStart = Math.max(0, plotRight * 0.45);

      if (yOteShortTop !== null && yOteShortBot !== null) {
        const top = Math.min(yOteShortTop, yOteShortBot);
        const h = Math.max(2, Math.abs(yOteShortBot - yOteShortTop));
        ctx.fillStyle = isDark ? 'rgba(239, 68, 68, 0.032)' : 'rgba(201, 50, 50, 0.024)';
        ctx.fillRect(bandStart, top, plotRight - bandStart, h);
        ctx.strokeStyle = isDark ? 'rgba(239, 68, 68, 0.16)' : 'rgba(201, 50, 50, 0.14)';
        ctx.setLineDash([4, 5]);
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(bandStart, top);
        ctx.lineTo(plotRight, top);
        ctx.stroke();
        ctx.setLineDash([]);
        const lbl = langRef.current === 'ar' ? 'SUP · بيع' : 'SUP';
        ctx.font = '600 8.5px "IBM Plex Mono", monospace';
        const w = ctx.measureText(lbl).width + 6;
        const r = grid.tryPlaceExact({ x: bandStart + 6, y: top + 2, w, h: 12 });
        if (r) {
          ctx.fillStyle = isDark ? 'rgba(239, 68, 68, 0.65)' : 'rgba(201, 50, 50, 0.65)';
          ctx.fillText(lbl, r.x, r.y + 9);
        }
      }

      if (yOteLongTop !== null && yOteLongBot !== null) {
        const top = Math.min(yOteLongTop, yOteLongBot);
        const h = Math.max(2, Math.abs(yOteLongBot - yOteLongTop));
        ctx.fillStyle = isDark ? 'rgba(16, 185, 129, 0.032)' : 'rgba(14, 143, 100, 0.024)';
        ctx.fillRect(bandStart, top, plotRight - bandStart, h);
        ctx.strokeStyle = isDark ? 'rgba(16, 185, 129, 0.16)' : 'rgba(14, 143, 100, 0.14)';
        ctx.setLineDash([4, 5]);
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(bandStart, top + h);
        ctx.lineTo(plotRight, top + h);
        ctx.stroke();
        ctx.setLineDash([]);
        const lbl = langRef.current === 'ar' ? 'DEM · شراء' : 'DEM';
        ctx.font = '600 8.5px "IBM Plex Mono", monospace';
        const w = ctx.measureText(lbl).width + 6;
        const r = grid.tryPlaceExact({ x: bandStart + 6, y: top + h - 13, w, h: 12 });
        if (r) {
          ctx.fillStyle = isDark ? 'rgba(16, 185, 129, 0.65)' : 'rgba(14, 143, 100, 0.65)';
          ctx.fillText(lbl, r.x, r.y + 9);
        }
      }

      if (yEq !== null) {
        ctx.strokeStyle = isDark ? 'rgba(212, 161, 62, 0.3)' : 'rgba(148, 112, 52, 0.25)';
        ctx.setLineDash([6, 6]);
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(bandStart, yEq);
        ctx.lineTo(plotRight, yEq);
        ctx.stroke();
        ctx.setLineDash([]);
        const lbl = `EQ ${formatPrice(dr.equilibrium, snap.symbol)}`;
        ctx.font = '500 8.5px "IBM Plex Mono", monospace';
        const w = ctx.measureText(lbl).width + 6;
        const r = grid.tryPlaceExact({ x: bandStart + 6, y: yEq - 12, w, h: 12 });
        if (r) {
          ctx.fillStyle = isDark ? 'rgba(212, 161, 62, 0.75)' : 'rgba(148, 112, 52, 0.75)';
          ctx.fillText(lbl, r.x, r.y + 9);
        }
      }
    }

    // 3. Minimal Nearest Order Blocks (max 1 bullish + 1 bearish) & Fair Value Gaps (max 1+1)
    if (ov.zones) {
      const currentPrice = snap.candles[snap.candles.length - 1].close;
      const plotH = Math.max(120, plotBottom - plotTop);

      const candidateObs = snap.orderBlocks.filter(
        (ob) => !ob.mitigated && ob.index <= maxIdx && maxIdx - ob.index <= 220,
      );
      const nearestBullOb = candidateObs
        .filter((ob) => ob.direction === 'BULLISH' && ob.bottom <= currentPrice)
        .sort((a, b) => Math.abs(currentPrice - a.top) - Math.abs(currentPrice - b.top))[0];
      const nearestBearOb = candidateObs
        .filter((ob) => ob.direction === 'BEARISH' && ob.top >= currentPrice)
        .sort((a, b) => Math.abs(a.bottom - currentPrice) - Math.abs(b.bottom - currentPrice))[0];

      const visibleObs = [nearestBullOb, nearestBearOb].filter((ob): ob is NonNullable<typeof ob> => Boolean(ob));

      for (const ob of visibleObs) {
        const x1Raw = timeScale.timeToCoordinate(ob.time as UTCTimestamp);
        const x2Raw = timeScale.timeToCoordinate(lastTime as UTCTimestamp);
        const yTop = series.priceToCoordinate(ob.top);
        const yBot = series.priceToCoordinate(ob.bottom);
        if (yTop === null || yBot === null) continue;
        const top = Math.min(yTop, yBot);
        const h = Math.max(3, Math.abs(yBot - yTop));
        if (h > plotH * 0.18) continue;

        const x2 = x2Raw !== null ? Math.min(plotRight - 4, x2Raw + 30) : plotRight - 4;
        const x1 = x1Raw !== null ? Math.max(plotRight * 0.25, Math.max(0, x1Raw)) : plotRight * 0.45;
        if (x2 <= x1 + 10) continue;

        const isBull = ob.direction === 'BULLISH';
        // Very light tint with crisp thin left accent rail instead of heavy full rectangle
        ctx.fillStyle = isBull
          ? (isDark ? 'rgba(16, 185, 129, 0.065)' : 'rgba(14, 143, 100, 0.045)')
          : (isDark ? 'rgba(239, 68, 68, 0.06)' : 'rgba(201, 50, 50, 0.042)');
        ctx.fillRect(x1, top, x2 - x1, h);

        ctx.fillStyle = isBull
          ? (isDark ? 'rgba(16, 185, 129, 0.45)' : 'rgba(14, 143, 100, 0.42)')
          : (isDark ? 'rgba(239, 68, 68, 0.45)' : 'rgba(201, 50, 50, 0.40)');
        ctx.fillRect(x1, top, 2.5, h);

        ctx.strokeStyle = isBull
          ? (isDark ? 'rgba(16, 185, 129, 0.20)' : 'rgba(14, 143, 100, 0.18)')
          : (isDark ? 'rgba(239, 68, 68, 0.20)' : 'rgba(201, 50, 50, 0.17)');
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(x1, top);
        ctx.lineTo(x2, top);
        ctx.moveTo(x1, top + h);
        ctx.lineTo(x2, top + h);
        ctx.stroke();

        ctx.font = '600 8.5px "IBM Plex Mono", monospace';
        const tag = isBull ? 'OB↑' : 'OB↓';
        const tw = ctx.measureText(tag).width + 6;
        const placed = grid.tryPlaceExact({ x: x2 - tw - 4, y: top + Math.max(1, (h - 11) / 2), w: tw, h: 11 });
        if (placed) {
          ctx.fillStyle = isBull
            ? (isDark ? 'rgba(16, 185, 129, 0.85)' : 'rgba(14, 143, 100, 0.85)')
            : (isDark ? 'rgba(239, 68, 68, 0.85)' : 'rgba(201, 50, 50, 0.85)');
          ctx.fillText(tag, placed.x + 2, placed.y + 8.5);
        }
      }

      const candidateFvgs = snap.fvgs.filter(
        (f) => !f.mitigated && f.startIndex <= maxIdx && maxIdx - f.startIndex <= 75,
      );
      const nearestBullFvg = candidateFvgs
        .filter((f) => f.direction === 'BULLISH' && f.bottom <= currentPrice)
        .sort((a, b) => Math.abs(currentPrice - a.top) - Math.abs(currentPrice - b.top))[0];
      const nearestBearFvg = candidateFvgs
        .filter((f) => f.direction === 'BEARISH' && f.top >= currentPrice)
        .sort((a, b) => Math.abs(a.bottom - currentPrice) - Math.abs(b.bottom - currentPrice))[0];

      const visibleFvgs = [nearestBullFvg, nearestBearFvg].filter((f): f is NonNullable<typeof f> => Boolean(f));

      for (const f of visibleFvgs) {
        const x1Raw = timeScale.timeToCoordinate(f.startTime as UTCTimestamp);
        const x2Raw = timeScale.timeToCoordinate(lastTime as UTCTimestamp);
        const yTop = series.priceToCoordinate(f.top);
        const yBot = series.priceToCoordinate(f.bottom);
        if (yTop === null || yBot === null) continue;
        const top = Math.min(yTop, yBot);
        const h = Math.max(3, Math.abs(yBot - yTop));
        if (h > plotH * 0.12) continue;

        const x2 = x2Raw !== null ? Math.min(plotRight - 4, x2Raw + 16) : plotRight - 4;
        const x1 = x1Raw !== null ? Math.max(plotRight * 0.45, Math.max(0, x1Raw)) : plotRight * 0.55;
        if (x2 <= x1 + 8) continue;

        const isBull = f.direction === 'BULLISH';
        ctx.fillStyle = isBull
          ? (isDark ? 'rgba(56, 189, 248, 0.05)' : 'rgba(30, 136, 181, 0.038)')
          : (isDark ? 'rgba(212, 161, 62, 0.05)' : 'rgba(148, 112, 52, 0.038)');
        ctx.strokeStyle = isBull
          ? (isDark ? 'rgba(56, 189, 248, 0.18)' : 'rgba(30, 136, 181, 0.16)')
          : (isDark ? 'rgba(212, 161, 62, 0.20)' : 'rgba(148, 112, 52, 0.18)');
        ctx.setLineDash([2, 3]);
        ctx.lineWidth = 0.7;
        ctx.fillRect(x1, top, x2 - x1, h);
        ctx.beginPath();
        ctx.moveTo(x1, top);
        ctx.lineTo(x2, top);
        ctx.moveTo(x1, top + h);
        ctx.lineTo(x2, top + h);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // 4. Recent Structure Break Labels (latest 4 only, clean borderless pills)
    if (ov.zones) {
      const visibleBreaks = snap.breaks
        .filter((b) => b.index >= minIdx && b.index <= maxIdx)
        .slice(-4);
      ctx.font = '600 8.5px "IBM Plex Mono", monospace';
      for (const br of visibleBreaks) {
        const x = timeScale.timeToCoordinate(br.time as UTCTimestamp);
        const y = series.priceToCoordinate(br.price);
        if (x === null || y === null || y < plotTop + 12 || y > plotBottom - 12) continue;
        const isBull = br.direction === 'BULLISH';
        const lbl = br.kind === 'CHoCH' ? (isBull ? '↗ CHoCH' : '↘ CHoCH') : (isBull ? '↑ BOS' : '↓ BOS');
        const tw = ctx.measureText(lbl).width + 8;
        const placed = grid.tryPlaceExact({ x: x - tw / 2, y: y - 7, w: tw, h: 13 });
        if (!placed) continue;
        ctx.fillStyle = isDark ? 'rgba(17, 24, 39, 0.78)' : 'rgba(253, 252, 250, 0.82)';
        drawRoundRect(ctx, placed.x, placed.y, placed.w, placed.h, 3);
        ctx.fill();
        ctx.fillStyle = isBull
          ? (isDark ? 'rgba(16, 185, 129, 0.85)' : 'rgba(14, 143, 100, 0.88)')
          : (isDark ? 'rgba(239, 68, 68, 0.85)' : 'rgba(201, 50, 50, 0.88)');
        ctx.fillText(lbl, placed.x + 4, placed.y + 9.5);
      }

      // 4b. Institutional Reference Levels (PDH/PDL & PWH/PWL) — whisper-thin collision-checked lines
      const kl = snap.keyLevels;
      if (kl) {
        const keyRows: Array<{ label: string; price: number | null; stroke: string; text: string; dash: number[] }> = [
          {
            label: 'PWH',
            price: kl.pwh,
            stroke: isDark ? 'rgba(212, 161, 62, 0.36)' : 'rgba(148, 112, 52, 0.34)',
            text: isDark ? 'rgba(212, 161, 62, 0.85)' : 'rgba(148, 112, 52, 0.90)',
            dash: [5, 4],
          },
          {
            label: 'PWL',
            price: kl.pwl,
            stroke: isDark ? 'rgba(212, 161, 62, 0.36)' : 'rgba(148, 112, 52, 0.34)',
            text: isDark ? 'rgba(212, 161, 62, 0.85)' : 'rgba(148, 112, 52, 0.90)',
            dash: [5, 4],
          },
          {
            label: 'PDH',
            price: kl.pdh,
            stroke: isDark ? 'rgba(239, 68, 68, 0.28)' : 'rgba(201, 50, 50, 0.26)',
            text: isDark ? 'rgba(239, 68, 68, 0.82)' : 'rgba(201, 50, 50, 0.82)',
            dash: [3, 4],
          },
          {
            label: 'PDL',
            price: kl.pdl,
            stroke: isDark ? 'rgba(16, 185, 129, 0.28)' : 'rgba(14, 143, 100, 0.26)',
            text: isDark ? 'rgba(16, 185, 129, 0.82)' : 'rgba(14, 143, 100, 0.82)',
            dash: [3, 4],
          },
        ];
        const lineStart = Math.max(0, plotRight * 0.56);
        ctx.font = '600 8.5px "IBM Plex Mono", monospace';
        for (const row of keyRows) {
          if (row.price === null || !Number.isFinite(row.price)) continue;
          const y = series.priceToCoordinate(row.price);
          if (y === null || y < plotTop + 8 || y > plotBottom - 8) continue;

          ctx.strokeStyle = row.stroke;
          ctx.setLineDash(row.dash);
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.moveTo(lineStart, y);
          ctx.lineTo(plotRight, y);
          ctx.stroke();
          ctx.setLineDash([]);

          const lbl = `${row.label} ${formatPrice(row.price, snap.symbol)}`;
          const tw = ctx.measureText(lbl).width + 6;
          const placed = grid.tryPlaceExact({ x: lineStart + 6, y: y - 12, w: tw, h: 11 });
          if (placed) {
            ctx.fillStyle = row.text;
            ctx.fillText(lbl, placed.x, placed.y + 8.5);
          }
        }
      }
    }

    // 5. Selected Signal Execution Levels (stopped at exit bar when closed; stale closed auto-hidden)
    if (ov.signals && activeSig && !hideStaleActive) {
      const isShort = activeSig.direction === 'TOP_SHORT';
      const startXRaw = timeScale.timeToCoordinate(activeSig.time as UTCTimestamp);
      const startX = startXRaw !== null ? Math.max(0, Math.min(plotRight - 40, startXRaw)) : plotRight * 0.45;
      let endX = plotRight;
      let exitVisible = false;
      if (activeIsClosed && activeTrade) {
        const exitXRaw = timeScale.timeToCoordinate(activeTrade.exitTime as UTCTimestamp);
        if (exitXRaw !== null) {
          if (exitXRaw >= 0 && exitXRaw <= plotRight) exitVisible = true;
          endX = Math.max(startX + 18, Math.min(plotRight, exitXRaw));
        } else if (activeExitBarIdx >= 0 && activeExitBarIdx < minIdx) {
          endX = startX;
        }
      }
      const lineSpanVisible = endX > startX + 2 && (!activeIsClosed || (startXRaw ?? 0) < plotRight);
      const ifcaMult =
        engineModeRef.current === 'IFCA' && activeSig.ifca && activeSig.ifca.sizeMultiplier > 0
          ? activeSig.ifca.sizeMultiplier
          : 1;
      const actualRiskUsd = Math.max(1, riskUsdRef.current * ifcaMult);
      const statusTag = activeIsClosed && activeTrade
        ? `${getExitStatusTag(activeTrade.exitReason)} · ${formatShortTradeDate(activeSig.time)}`
        : 'LIVE';
      const levels = [
        {
          price: activeSig.tp2,
          color: bullColor,
          bg: isDark ? 'rgba(16, 185, 129, 0.14)' : 'rgba(232, 246, 240, 0.92)',
          border: isDark ? 'rgba(16, 185, 129, 0.35)' : 'rgba(167, 222, 201, 0.85)',
          label: `TP2 +$${Math.round(actualRiskUsd * activeSig.rr2)}`,
          dash: [3, 4],
          isEntry: false,
        },
        {
          price: activeSig.tp1,
          color: bullColor,
          bg: badgeSurfaceBg,
          border: isDark ? 'rgba(16, 185, 129, 0.28)' : 'rgba(167, 222, 201, 0.75)',
          label: `TP1 +$${Math.round(actualRiskUsd * activeSig.rr1)}`,
          dash: [2, 4],
          isEntry: false,
        },
        {
          price: activeSig.stopLoss,
          color: bearColor,
          bg: isDark ? 'rgba(239, 68, 68, 0.14)' : 'rgba(253, 236, 236, 0.92)',
          border: isDark ? 'rgba(239, 68, 68, 0.35)' : 'rgba(242, 184, 184, 0.85)',
          label: `SL −$${Math.round(actualRiskUsd)}`,
          dash: [3, 4],
          isEntry: false,
        },
        {
          price: activeSig.entry,
          color: '#FFFFFF',
          bg: activeIsClosed
            ? isDark ? 'rgba(100, 116, 139, 0.88)' : 'rgba(71, 85, 105, 0.9)'
            : isShort ? bearColor : bullColor,
          border: activeIsClosed
            ? isDark ? 'rgba(148, 163, 184, 0.55)' : 'rgba(71, 85, 105, 0.7)'
            : isShort ? bearColor : bullColor,
          label: `${isShort ? '▼ S1' : '▲ B1'}${ifcaMult !== 1 ? ` ${ifcaMult.toFixed(2)}×` : ''} · ${formatPrice(activeSig.entry, snap.symbol)} · ${statusTag}`,
          dash: activeIsClosed ? [4, 3] : ([] as number[]),
          isEntry: true,
        },
      ];

      if (lineSpanVisible) {
        ctx.font = '600 9.5px "IBM Plex Mono", monospace';
        for (const lv of levels) {
          const y = series.priceToCoordinate(lv.price);
          if (y === null || y < plotTop || y > plotBottom) continue;
          ctx.strokeStyle = lv.isEntry ? lv.bg : lv.color;
          ctx.globalAlpha = activeIsClosed ? (lv.isEntry ? 0.55 : 0.28) : (lv.isEntry ? 0.85 : 0.45);
          ctx.lineWidth = lv.isEntry ? 1.25 : 0.85;
          ctx.setLineDash(lv.dash);
          ctx.beginPath();
          ctx.moveTo(startX, y);
          ctx.lineTo(endX, y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = activeIsClosed ? 0.82 : 1;

          const tw = ctx.measureText(lv.label).width + (lv.isEntry ? 14 : 10);
          const h = lv.isEntry ? 19 : 15;
          const pillAnchorX = activeIsClosed ? endX - tw - 4 : plotRight - tw - 6;
          const pillX = Math.max(6, Math.min(plotRight - tw - 6, pillAnchorX));
          const rect = grid.tryPlaceExact({ x: pillX, y: y - h / 2, w: tw, h });
          if (rect) {
            ctx.fillStyle = lv.bg;
            ctx.strokeStyle = lv.border;
            ctx.lineWidth = 0.85;
            drawRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, lv.isEntry ? 9 : 4);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = lv.color;
            ctx.fillText(lv.label, rect.x + (lv.isEntry ? 7 : 5), rect.y + (lv.isEntry ? 12.5 : 10.5));
          }
          ctx.globalAlpha = 1;
        }

        // Crisp exit marker dot when closed trade's exit bar is on screen
        if (activeIsClosed && activeTrade && exitVisible) {
          const exitY = series.priceToCoordinate(activeTrade.exitPrice);
          if (exitY !== null && exitY >= plotTop && exitY <= plotBottom) {
            ctx.fillStyle = activeTrade.netR > 0 ? bullColor : bearColor;
            ctx.strokeStyle = badgeSurfaceBg;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(endX, exitY, 4, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
      }
    }

    // 6. Signal Pills (prominent BUY/SELL; SWP/ABS/DIV gold tag shown only for active signal)
    if (ov.signals) {
      const visibleSignals = snap.signals
        .filter((s) => s.barIndex >= minIdx && s.barIndex <= maxIdx)
        .sort((a, b) => b.posterior - a.posterior);

      for (const sig of visibleSignals) {
        const x = timeScale.timeToCoordinate(sig.time as UTCTimestamp);
        const candle = snap.candles[sig.barIndex];
        if (x === null || !candle) continue;

        const isShort = sig.direction === 'TOP_SHORT';
        const isActive = activeSig?.id === sig.id;
        const sigTrade = tradeBySignalId.get(sig.id);
        const sigIsClosed = Boolean(sigTrade && sigTrade.exitReason !== 'OPEN');
        const anchorY = series.priceToCoordinate(isShort ? candle.high : candle.low);
        if (anchorY === null) continue;

        // Primary colored ▼ S / ▲ B pill
        ctx.font = '700 9px "IBM Plex Mono", monospace';
        const txt = isShort ? `▼ S · ${sig.grade}` : `▲ B · ${sig.grade}`;
        const w = ctx.measureText(txt).width + 12;
        const h = 16;
        const baseY = isShort ? anchorY - 28 : anchorY + 13;
        const placed = grid.tryPlace({ x: x - w / 2, y: baseY, w, h }, 5, isShort ? 18 : -18);
        if (!placed) continue;
        if (placed.y < plotTop || placed.y + placed.h > plotBottom) continue;

        ctx.globalAlpha = sigIsClosed && !isActive ? 0.72 : 1;
        ctx.fillStyle = isShort ? bearColor : bullColor;
        drawRoundRect(ctx, placed.x, placed.y, placed.w, placed.h, 4);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(txt, placed.x + 6, placed.y + 11);
        ctx.globalAlpha = 1;

        // Secondary cream-gold semantic tag (only on the currently selected signal to avoid clutter)
        if (isActive) {
          const hasDiv = sig.factors.some((f) => f.key === 'rsiDivergence' && f.active);
          const hasCvd = sig.factors.some((f) => f.key === 'cvdDivergence' && f.active);
          const baseTag = hasDiv ? (isShort ? 'DIV−' : 'DIV+') : hasCvd ? 'ABS' : 'SWP';
          const subTag = sig.ifca
            ? sig.ifca.verdict === 'SCAR_VETO'
              ? `${baseTag} · SCAR✕`
              : sig.ifca.verdict === 'DEFENDER_SURVIVES'
                ? `${baseTag} · HOLD`
                : `${baseTag} · IFCA ${sig.ifca.margin >= 0 ? '+' : ''}${Math.round(sig.ifca.margin)}`
            : baseTag;
          ctx.font = '600 8px "IBM Plex Mono", monospace';
          const sw = ctx.measureText(`◆ ${subTag}`).width + 10;
          const subRect = grid.tryPlace(
            { x: x - sw / 2, y: isShort ? placed.y - 16 : placed.y + h + 3, w: sw, h: 13 },
            3,
            isShort ? 14 : -14,
          );
          if (subRect && subRect.y >= plotTop && subRect.y + subRect.h <= plotBottom) {
            ctx.fillStyle = badgeGoldBg;
            ctx.strokeStyle = badgeGoldBorder;
            ctx.lineWidth = 0.8;
            drawRoundRect(ctx, subRect.x, subRect.y, subRect.w, subRect.h, 3);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = goldColor;
            ctx.fillText(`◆ ${subTag}`, subRect.x + 5, subRect.y + 9.5);
          }
        }
      }
    }

    ctx.restore();
  };

  // Mount main candlestick chart once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: '#FDFCFA' },
        textColor: '#6C665A',
        fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
        fontSize: 10.5,
      },
      grid: {
        vertLines: { color: '#EFEBE2' },
        horzLines: { color: '#EFEBE2' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: 'rgba(148, 112, 52, 0.45)', labelBackgroundColor: '#1F1D19' },
        horzLine: { color: 'rgba(148, 112, 52, 0.45)', labelBackgroundColor: '#1F1D19' },
      },
      rightPriceScale: {
        borderColor: '#E4DED2',
        scaleMargins: { top: 0.1, bottom: 0.1 },
      },
      timeScale: {
        borderColor: '#E4DED2',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 10,
        barSpacing: 7,
      },
      localization: {
        locale: 'en-US',
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#0E8F64',
      downColor: '#C93232',
      borderVisible: false,
      wickUpColor: '#0E8F64',
      wickDownColor: '#C93232',
    });

    const ema21Series = chart.addSeries(LineSeries, {
      color: '#947034',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const ema50Series = chart.addSeries(LineSeries, {
      color: '#2E6F9E',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const ema200Series = chart.addSeries(LineSeries, {
      color: '#9A9283',
      lineWidth: 1,
      lineStyle: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const deltaSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'delta',
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale('delta').applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
      visible: false,
    });

    const markersApi = createSeriesMarkers(candleSeries, []);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    ema21Ref.current = ema21Series;
    ema50Ref.current = ema50Series;
    ema200Ref.current = ema200Series;
    deltaSeriesRef.current = deltaSeries;
    markersRef.current = markersApi;

    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
      scheduleOverlayDraw();
    });

    chart.subscribeCrosshairMove((param) => {
      const snap = snapshotRef.current;
      if (!param.time || !snap) {
        setHoveredIdx(null);
        return;
      }
      const t = Number(param.time);
      const idx = snap.candles.findIndex((c) => c.time === t);
      setHoveredIdx(idx >= 0 ? idx : null);
    });

    chart.subscribeClick((param) => {
      const snap = snapshotRef.current;
      if (!param.time || !snap) return;
      const t = Number(param.time);
      const sig = snap.signals.find((s) => s.time === t);
      if (sig) onSelectSignal(sig);
    });

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      chart.applyOptions({
        width: Math.max(200, Math.floor(entry.contentRect.width)),
        height: Math.max(200, Math.floor(entry.contentRect.height)),
      });
      scheduleOverlayDraw();
    });
    ro.observe(container);

    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
    };
  }, []);

  // Apply Light/Dark theme live to main chart
  useEffect(() => {
    const chart = chartRef.current;
    const candleS = candleSeriesRef.current;
    const ema21S = ema21Ref.current;
    const ema50S = ema50Ref.current;
    const isDark = theme === 'dark';
    chart?.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#0B0F17' : '#FDFCFA' },
        textColor: isDark ? '#8B9BB4' : '#6C665A',
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(148,163,184,0.06)' : '#EFEBE2' },
        horzLines: { color: isDark ? 'rgba(148,163,184,0.06)' : '#EFEBE2' },
      },
      rightPriceScale: { borderColor: isDark ? 'rgba(148,163,184,0.16)' : '#E4DED2' },
      timeScale: {
        borderColor: isDark ? 'rgba(148,163,184,0.16)' : '#E4DED2',
        visible: true,
      },
    });
    candleS?.applyOptions({
      upColor: isDark ? '#10B981' : '#0E8F64',
      downColor: isDark ? '#EF4444' : '#C93232',
      wickUpColor: isDark ? '#10B981' : '#0E8F64',
      wickDownColor: isDark ? '#EF4444' : '#C93232',
    });
    ema21S?.applyOptions({ color: isDark ? '#D4A13E' : '#947034' });
    ema50S?.applyOptions({ color: isDark ? '#38BDF8' : '#2E6F9E' });
    scheduleOverlayDraw();
  }, [theme]);

  // Update series data when snapshot or overlays change
  useEffect(() => {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const ema21S = ema21Ref.current;
    const ema50S = ema50Ref.current;
    const ema200S = ema200Ref.current;
    const deltaS = deltaSeriesRef.current;
    const markersApi = markersRef.current;
    if (!chart || !series || !ema21S || !ema50S || !ema200S || !deltaS || !markersApi || !snapshot) return;

    chart.priceScale('right').applyOptions({
      scaleMargins: {
        top: 0.08,
        bottom: overlays.cvd ? 0.2 : 0.08,
      },
    });

    const precision = snapshot.symbol === 'XAUUSD' ? 2 : 1;
    series.applyOptions({
      priceFormat: {
        type: 'price',
        precision,
        minMove: snapshot.symbol === 'XAUUSD' ? 0.01 : 0.1,
      },
    });

    const data = snapshot.candles.map((c) => ({
      time: c.time as UTCTimestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
    series.setData(data);

    if (overlays.cvd) {
      const upC = theme === 'dark' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(14, 143, 100, 0.24)';
      const dnC = theme === 'dark' ? 'rgba(239, 68, 68, 0.35)' : 'rgba(201, 50, 50, 0.22)';
      deltaS.setData(
        snapshot.candles.map((c, i) => {
          const val = snapshot.barDelta[i] ?? 0;
          return {
            time: c.time as UTCTimestamp,
            value: Math.abs(val),
            color: val >= 0 ? upC : dnC,
          };
        }),
      );
    } else {
      deltaS.setData([]);
    }

    if (overlays.ema) {
      ema21S.setData(
        snapshot.candles
          .map((c, i) => (snapshot.ema21[i] !== null ? { time: c.time as UTCTimestamp, value: snapshot.ema21[i]! } : null))
          .filter((d): d is { time: UTCTimestamp; value: number } => d !== null),
      );
      ema50S.setData(
        snapshot.candles
          .map((c, i) => (snapshot.ema50[i] !== null ? { time: c.time as UTCTimestamp, value: snapshot.ema50[i]! } : null))
          .filter((d): d is { time: UTCTimestamp; value: number } => d !== null),
      );
      ema200S.setData(
        snapshot.candles
          .map((c, i) => (snapshot.ema200[i] !== null ? { time: c.time as UTCTimestamp, value: snapshot.ema200[i]! } : null))
          .filter((d): d is { time: UTCTimestamp; value: number } => d !== null),
      );
    } else {
      ema21S.setData([]);
      ema50S.setData([]);
      ema200S.setData([]);
    }

    if (overlays.signals) {
      const sortedMarkers: SeriesMarker<Time>[] = [...snapshot.signals]
        .sort((a, b) => a.time - b.time)
        .map((s) => ({
          time: s.time as UTCTimestamp,
          position: s.direction === 'TOP_SHORT' ? 'aboveBar' : 'belowBar',
          color: s.direction === 'TOP_SHORT' ? (theme === 'dark' ? '#EF4444' : '#C93232') : (theme === 'dark' ? '#10B981' : '#0E8F64'),
          shape: s.direction === 'TOP_SHORT' ? 'arrowDown' : 'arrowUp',
          text: '',
          size: selectedSignal?.id === s.id ? 1.3 : 0.9,
        }));
      markersApi.setMarkers(sortedMarkers);
    } else {
      markersApi.setMarkers([]);
    }

    const key = `${snapshot.symbol}:${snapshot.interval}`;
    if (lastSymbolIntervalRef.current !== key) {
      lastSymbolIntervalRef.current = key;
      const len = snapshot.candles.length;
      if (len > 110) {
        chart.timeScale().setVisibleLogicalRange({ from: len - 115, to: len + 8 });
      } else {
        chart.timeScale().fitContent();
      }
    }

    scheduleOverlayDraw();
  }, [snapshot, overlays, selectedSignal, trades, isExplicitSelection, lang, theme, riskUsd, engineMode]);

  // Auto-fit & Jump-to-Latest imperative actions from Intelligence Desk
  useEffect(() => {
    if (autoFitKey === 0 || !chartRef.current || !snapshot) return;
    const len = snapshot.candles.length;
    if (len > 100) {
      chartRef.current.timeScale().setVisibleLogicalRange({ from: len - 105, to: len + 8 });
    } else {
      chartRef.current.timeScale().fitContent();
    }
    scheduleOverlayDraw();
  }, [autoFitKey]);

  useEffect(() => {
    if (jumpLatestKey === 0 || !chartRef.current || !snapshot) return;
    const len = snapshot.candles.length;
    chartRef.current.timeScale().setVisibleLogicalRange({ from: Math.max(0, len - 65), to: len + 8 });
    scheduleOverlayDraw();
  }, [jumpLatestKey]);

  // Focus chart on clicked signal
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !snapshot || !focusSignalTime) return;
    const idx = snapshot.candles.findIndex((c) => c.time === focusSignalTime);
    if (idx >= 0) {
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, idx - 48),
        to: Math.min(snapshot.candles.length + 12, idx + 42),
      });
      scheduleOverlayDraw();
    }
  }, [focusSignalTime, snapshot]);

  // Direct sub-second candle update via series.update()
  useEffect(() => {
    const series = candleSeriesRef.current;
    const deltaS = deltaSeriesRef.current;
    if (!series || !liveTick || !snapshot || snapshot.candles.length === 0) return;
    const lastHistTime = snapshot.candles[snapshot.candles.length - 1].time;
    if (liveTick.time < lastHistTime) return;

    try {
      series.update({
        time: liveTick.time as UTCTimestamp,
        open: liveTick.open,
        high: liveTick.high,
        low: liveTick.low,
        close: liveTick.close,
      });
      if (overlays.cvd && deltaS) {
        const span = liveTick.high - liveTick.low;
        const clv = span > 0 ? ((liveTick.close - liveTick.low) - (liveTick.high - liveTick.close)) / span : 0;
        const val = liveTick.volume * clv;
        deltaS.update({
          time: liveTick.time as UTCTimestamp,
          value: Math.abs(val),
          color: val >= 0
            ? (theme === 'dark' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(14, 143, 100, 0.24)')
            : (theme === 'dark' ? 'rgba(239, 68, 68, 0.35)' : 'rgba(201, 50, 50, 0.22)'),
        });
      }
    } catch {
      // Ignore out-of-order tick
    }
  }, [liveTick, snapshot, overlays.cvd, theme]);

  const activeIdx =
    hoveredIdx !== null && snapshot && hoveredIdx < snapshot.candles.length
      ? hoveredIdx
      : snapshot && snapshot.candles.length > 0
        ? snapshot.candles.length - 1
        : null;
  const readoutCandle: Candle | null = activeIdx !== null && snapshot ? snapshot.candles[activeIdx] : null;
  const symbol = snapshot?.symbol ?? 'XAUUSD';
  const isUp = readoutCandle ? readoutCandle.close >= readoutCandle.open : true;
  const barPct =
    readoutCandle && readoutCandle.open > 0
      ? ((readoutCandle.close - readoutCandle.open) / readoutCandle.open) * 100
      : 0;

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden select-none bg-[var(--agq-chart)]"
      dir="ltr"
    >
      {/* Main Candlestick + Canvas Layer (100% full height) */}
      <div className="relative flex-1 min-h-0 w-full">
        <div ref={containerRef} className="absolute inset-0" />
        <canvas
          ref={canvasRef}
          className="pointer-events-none absolute inset-0 z-10 h-full w-full"
        />

        {/* Inline OHLC Header Strip matching Screenshot 2 */}
        {readoutCandle && snapshot && (
          <div className="pointer-events-none absolute top-2 left-3 right-20 z-20 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-mono tabular-nums text-[var(--agq-muted)]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--agq-ink)]">
              <span className="h-2 w-2 rounded-full bg-[var(--agq-bull)]" />
              <span className="text-[var(--agq-gold)]">{snapshot.symbol}</span>
              <span>· {snapshot.interval.toUpperCase()}</span>
            </span>
            <span className="hidden sm:inline text-[var(--agq-subtle)]">
              {formatTimestamp(readoutCandle.time, snapshot.interval, lang)}
            </span>
            <span>
              L <strong className="font-semibold text-[var(--agq-bear)]">{formatPrice(readoutCandle.low, symbol)}</strong>
            </span>
            <span>
              C{' '}
              <strong className={`font-semibold ${isUp ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                {formatPrice(readoutCandle.close, symbol)}
              </strong>
            </span>
            <span className={`font-semibold ${barPct >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
              {barPct >= 0 ? '+' : ''}
              {barPct.toFixed(2)}%
            </span>
            {onToggleEngineMode && (
              <button
                type="button"
                onClick={onToggleEngineMode}
                title={
                  lang === 'ar'
                    ? 'تبديل العرض على الشارت بين صفقات IFCA المفلترة والمحرك الأساسي'
                    : 'Toggle chart signals between IFCA Court filter and Baseline engine'
                }
                className={`pointer-events-auto inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold transition-colors cursor-pointer ${
                  engineMode === 'IFCA'
                    ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                    : 'border-[var(--agq-border-strong)] bg-[var(--agq-card)]/90 text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                }`}
              >
                <span>{engineMode === 'IFCA' ? 'IFCA' : (lang === 'ar' ? 'الأساسي' : 'BASE')}</span>
                {ifcaCounts && (
                  <span className="opacity-80">
                    {engineMode === 'IFCA' ? `${ifcaCounts.approved}/${ifcaCounts.total}` : `${ifcaCounts.total}`}
                  </span>
                )}
              </button>
            )}
            {selectedSignal && (() => {
              const headerTrade = trades.find((tr) => tr.signalId === selectedSignal.id) ?? null;
              const headerClosed = Boolean(headerTrade && headerTrade.exitReason !== 'OPEN');
              const isLong = selectedSignal.direction === 'BOTTOM_LONG';
              const tag = headerClosed && headerTrade
                ? `${getExitStatusTag(headerTrade.exitReason)} ${formatShortTradeDate(selectedSignal.time)}`
                : `1:${selectedSignal.rr2.toFixed(1)}`;
              return (
                <button
                  type="button"
                  onClick={onOpenDesk}
                  className={`pointer-events-auto sm:hidden inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums backdrop-blur-sm cursor-pointer ${
                    headerClosed
                      ? 'border-[var(--agq-border-strong)] bg-[var(--agq-card)]/85 text-[var(--agq-muted)]'
                      : isLong
                        ? 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)]/95 text-[var(--agq-bull)]'
                        : 'border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)]/95 text-[var(--agq-bear)]'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      headerClosed
                        ? 'bg-[var(--agq-muted)]'
                        : isLong ? 'bg-[var(--agq-bull)]' : 'bg-[var(--agq-bear)]'
                    }`}
                  />
                  <span>{isLong ? 'B1 ↑' : 'S1 ↓'}</span>
                  <span>{tag}</span>
                </button>
              );
            })()}
          </div>
        )}
      </div>
    </div>
  );
}
