import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, X } from 'lucide-react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { DataQualityReport } from '../quant/dataQuality';
import { formatPrice, formatTimestamp } from '../quant/format';
import {
  detectInstitutionalManipulation,
  type InstitutionalManipulationReport,
} from '../quant/manipulation';
import type { MarketPathProjection } from '../quant/marketPath';
import {
  buildSignalOutcomeMap,
  type ResolvedTradeOutcome,
} from '../quant/tradeMap';
import type {
  AnalysisSnapshot,
  BacktestTrade,
  Candle,
  EngineMode,
  EngineSettings,
  Language,
  QuantSignal,
  SniperTarget,
  TrapPattern,
} from '../quant/types';
import { SignalInsightCard } from './SignalInsightCard';

export interface ChartOverlays {
  zones: boolean;
  smcFull: boolean;
  ote: boolean;
  signals: boolean;
  ema: boolean;
  sessions: boolean;
  cvd: boolean;
  volumeProfile: boolean;
  radarArcs: boolean;
  sniper: boolean;
}

interface TradingChartProps {
  snapshot: AnalysisSnapshot | null;
  liveTick: Candle | null;
  subscribeLiveTick?: (listener: (tick: Candle) => void) => () => void;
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
  settings?: Partial<EngineSettings>;
  livePrice?: number | null;
  isLiveFeed?: boolean;
  engineMode?: EngineMode;
  onToggleEngineMode?: () => void;
  ifcaCounts?: { approved: number; total: number } | null;
  onToggleOverlay?: (key: keyof ChartOverlays) => void;
  onChartReadyToggle?: () => void;
  dataQuality?: DataQualityReport | null;
  marketPath?: MarketPathProjection | null;
}

const TEXT_WIDTH_CACHE = new Map<string, number>();

function measureTextCached(ctx: CanvasRenderingContext2D, text: string): number {
  const key = `${ctx.font}\x00${text}`;
  const cached = TEXT_WIDTH_CACHE.get(key);
  if (cached !== undefined) return cached;
  const width = ctx.measureText(text).width;
  if (TEXT_WIDTH_CACHE.size > 800) TEXT_WIDTH_CACHE.clear();
  TEXT_WIDTH_CACHE.set(key, width);
  return width;
}

function formatShortTradeDate(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${mm}/${dd}`;
}

const VP_BULL_BINS = new Float64Array(26);
const VP_BEAR_BINS = new Float64Array(26);
const VP_Y_TOPS = new Float64Array(26);
const VP_Y_HEIGHTS = new Float64Array(26);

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

  // Force-reserve high-priority UI (Active Trade Map pills) so secondary SMC labels never overlap them
  reserve(rect: Rect): void {
    this.placed.push(rect);
  }

  private collides(a: Rect): boolean {
    const pad = 6;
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

type SmcMiniIconKind = 'ob' | 'fvg' | 'brk' | 'liq' | 'fib';

function drawSmcMiniIcon(
  ctx: CanvasRenderingContext2D,
  kind: SmcMiniIconKind,
  x: number,
  y: number,
  color: string,
) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.1;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (kind === 'ob') {
    // Stacked institutional order block glyph
    ctx.fillRect(x, y - 3.2, 6.2, 2.2);
    ctx.globalAlpha = 0.65;
    ctx.fillRect(x, y + 0.4, 6.2, 2.2);
  } else if (kind === 'fvg') {
    // Hollow gap rectangle with central equilibrium dash
    ctx.strokeRect(x + 0.2, y - 3.2, 5.8, 6.4);
    ctx.beginPath();
    ctx.moveTo(x + 1.2, y);
    ctx.lineTo(x + 5, y);
    ctx.stroke();
  } else if (kind === 'brk') {
    // Polarity-flip chevron bolt (Breaker Block)
    ctx.beginPath();
    ctx.moveTo(x + 3.8, y - 3.4);
    ctx.lineTo(x + 0.8, y + 0.2);
    ctx.lineTo(x + 3.1, y + 0.2);
    ctx.lineTo(x + 2.1, y + 3.4);
    ctx.lineTo(x + 5.6, y - 0.3);
    ctx.lineTo(x + 3.3, y - 0.3);
    ctx.closePath();
    ctx.fill();
  } else if (kind === 'liq') {
    // Liquidity diamond ($) glyph
    ctx.beginPath();
    ctx.moveTo(x + 3.1, y - 3.4);
    ctx.lineTo(x + 6.1, y);
    ctx.lineTo(x + 3.1, y + 3.4);
    ctx.lineTo(x + 0.1, y);
    ctx.closePath();
    ctx.fill();
  } else {
    // Fibonacci horizontal ratio bars
    ctx.beginPath();
    ctx.moveTo(x, y - 2.6);
    ctx.lineTo(x + 6, y - 2.6);
    ctx.moveTo(x, y);
    ctx.lineTo(x + 4.4, y);
    ctx.moveTo(x, y + 2.6);
    ctx.lineTo(x + 6, y + 2.6);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPatternGlyph(
  ctx: CanvasRenderingContext2D,
  pattern: TrapPattern,
  cx: number,
  cy: number,
  r: number,
  color: string,
) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.1;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (pattern.startsWith('JUDAS_SWING')) {
    // Crisp lightning bolt (session sweep & fakeout)
    ctx.beginPath();
    ctx.moveTo(cx + r * 0.12, cy - r * 0.62);
    ctx.lineTo(cx - r * 0.34, cy + r * 0.04);
    ctx.lineTo(cx + r * 0.04, cy + r * 0.04);
    ctx.lineTo(cx - r * 0.14, cy + r * 0.62);
    ctx.lineTo(cx + r * 0.36, cy - r * 0.06);
    ctx.lineTo(cx - r * 0.02, cy - r * 0.06);
    ctx.closePath();
    ctx.fill();
  } else if (pattern.startsWith('TURTLE_SOUP') || pattern.startsWith('STOP_HUNT')) {
    // Crisp crosshair target (stop-hunt / liquidity sweep)
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.38, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.64);
    ctx.lineTo(cx, cy - r * 0.25);
    ctx.moveTo(cx, cy + r * 0.25);
    ctx.lineTo(cx, cy + r * 0.64);
    ctx.moveTo(cx - r * 0.64, cy);
    ctx.lineTo(cx - r * 0.25, cy);
    ctx.moveTo(cx + r * 0.25, cy);
    ctx.lineTo(cx + r * 0.64, cy);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 1.35, 0, Math.PI * 2);
    ctx.fill();
  } else if (pattern.startsWith('RSI_DIVERGENCE')) {
    // Crisp diverging pulse wave
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.56, cy + r * 0.28);
    ctx.lineTo(cx - r * 0.2, cy - r * 0.24);
    ctx.lineTo(cx + r * 0.14, cy + r * 0.14);
    ctx.lineTo(cx + r * 0.54, cy - r * 0.4);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.54, cy + r * 0.52);
    ctx.lineTo(cx + r * 0.5, cy + r * 0.22);
    ctx.stroke();
  } else {
    // Wyckoff Spring / UTAD curved rebound arrow
    const isTop = pattern.includes('UTAD');
    ctx.beginPath();
    if (isTop) {
      ctx.moveTo(cx - r * 0.48, cy + r * 0.34);
      ctx.quadraticCurveTo(cx, cy - r * 0.72, cx + r * 0.44, cy + r * 0.22);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx + r * 0.12, cy + r * 0.18);
      ctx.lineTo(cx + r * 0.46, cy + r * 0.28);
      ctx.lineTo(cx + r * 0.48, cy - r * 0.06);
      ctx.stroke();
    } else {
      ctx.moveTo(cx - r * 0.48, cy - r * 0.34);
      ctx.quadraticCurveTo(cx, cy + r * 0.72, cx + r * 0.44, cy - r * 0.22);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx + r * 0.12, cy - r * 0.18);
      ctx.lineTo(cx + r * 0.46, cy - r * 0.28);
      ctx.lineTo(cx + r * 0.48, cy + r * 0.06);
      ctx.stroke();
    }
  }
  ctx.restore();
}

interface SignalHitbox {
  x: number;
  y: number;
  w: number;
  h: number;
  signal: QuantSignal;
}

interface AnnotationInfo {
  code: string;
  price?: number;
  titleAr: string;
  titleEn: string;
  summaryAr: string;
  summaryEn: string;
  tone: 'bull' | 'bear' | 'gold' | 'neutral';
}

interface AnnotationHitbox {
  x: number;
  y: number;
  w: number;
  h: number;
  info: AnnotationInfo;
}

export const TradingChart = memo(function TradingChart({
  snapshot,
  liveTick,
  subscribeLiveTick,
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
  settings,
  livePrice = null,
  isLiveFeed = true,
  engineMode = 'IFCA',
  onToggleEngineMode,
  ifcaCounts = null,
  onToggleOverlay,
  dataQuality = null,
  marketPath = null,
}: TradingChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sniperCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const ema21Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const ema50Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const ema200Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const deltaSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const rafRef = useRef<number | null>(null);
  const sniperRafRef = useRef<number | null>(null);
  const sniperLastFrameRef = useRef<number>(0);
  const sniperStartMsRef = useRef<number>(0);
  const sniperHitboxesRef = useRef<AnnotationHitbox[]>([]);
  const sniperSeenTradeKeyRef = useRef<string>('');
  const sniperDiscoveryMsRef = useRef<number>(0);
  const sniperLastAnchorPosRef = useRef<{ x: number; y: number } | null>(null);
  const drawSniperLayerRef = useRef<(nowMs: number, staticLock?: boolean) => void>(() => {});

  // Store latest props in refs so canvas draw callback avoids tearing down the chart
  const snapshotRef = useRef<AnalysisSnapshot | null>(snapshot);
  const liveTickRef = useRef<Candle | null>(liveTick);
  const selectedRef = useRef<QuantSignal | null>(selectedSignal);
  const tradesRef = useRef<BacktestTrade[]>(trades);
  const isExplicitSelectionRef = useRef<boolean>(isExplicitSelection);
  const overlaysRef = useRef<ChartOverlays>(overlays);
  const langRef = useRef<Language>(lang);
  const themeRef = useRef<'light' | 'dark'>(theme);
  const riskUsdRef = useRef<number>(riskUsd);
  const settingsRef = useRef<Partial<EngineSettings> | undefined>(settings);
  const livePriceRef = useRef<number | null>(livePrice);
  const engineModeRef = useRef<EngineMode>(engineMode);
  const dataQualityRef = useRef<DataQualityReport | null>(dataQuality);
  const marketPathRef = useRef<MarketPathProjection | null>(marketPath);
  const manipulationReport = useMemo(
    () => detectInstitutionalManipulation(snapshot, 10),
    [snapshot],
  );
  const manipulationRef = useRef<InstitutionalManipulationReport>(manipulationReport);
  manipulationRef.current = manipulationReport;
  const showMarketPathRef = useRef<boolean>(true);
  const lastSymbolIntervalRef = useRef<string>('');
  const signalHitboxesRef = useRef<SignalHitbox[]>([]);
  const annotationHitboxesRef = useRef<AnnotationHitbox[]>([]);
  const hoveredSignalIdRef = useRef<string | null>(null);
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const lastTapHandledMsRef = useRef<number>(0);
  const skipNextFocusRef = useRef<boolean>(false);
  const onSelectSignalRef = useRef(onSelectSignal);
  const candleTimeToIdxRef = useRef<Map<number, number>>(new Map());
  const outcomeBySignalIdRef = useRef<Map<string, ResolvedTradeOutcome>>(new Map());
  const sortedSignalsRef = useRef<QuantSignal[]>([]);
  const lastHoveredIdxRef = useRef<number | null>(null);
  const hoverRafRef = useRef<number | null>(null);
  const pendingHoverIdxRef = useRef<number | null>(null);
  const lastDataCandlesRef = useRef<Candle[] | null>(null);
  const lastDataCvdRef = useRef<boolean>(overlays.cvd);
  const lastDataEmaRef = useRef<boolean>(overlays.ema);
  const lastDataThemeRef = useRef<'light' | 'dark'>(theme);
  const sniperCanvasClearedRef = useRef<boolean>(true);
  const lastPointerMoveRef = useRef<{ x: number; y: number }>({ x: -1, y: -1 });

  const [showMarketPath, setShowMarketPath] = useState<boolean>(true);

  snapshotRef.current = snapshot;
  liveTickRef.current = liveTick;
  selectedRef.current = selectedSignal;
  tradesRef.current = trades;
  isExplicitSelectionRef.current = isExplicitSelection;
  overlaysRef.current = overlays;
  langRef.current = lang;
  themeRef.current = theme;
  riskUsdRef.current = riskUsd;
  settingsRef.current = settings;
  livePriceRef.current = livePrice;
  engineModeRef.current = engineMode;
  dataQualityRef.current = dataQuality;
  marketPathRef.current = marketPath;
  showMarketPathRef.current = showMarketPath;
  onSelectSignalRef.current = onSelectSignal;

  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [hoveredSignal, setHoveredSignal] = useState<boolean>(false);
  const [inspectedSignalId, setInspectedSignalId] = useState<string | null>(null);
  const [inspectedAnnotation, setInspectedAnnotation] = useState<AnnotationInfo | null>(null);
  const inspectedSignalIdRef = useRef<string | null>(null);
  const inspectedAnnotationRef = useRef<AnnotationInfo | null>(null);
  inspectedSignalIdRef.current = inspectedSignalId;
  inspectedAnnotationRef.current = inspectedAnnotation;

  const baseClosedOutcomes = useMemo(() => {
    if (!snapshot) return new Map<string, ResolvedTradeOutcome>();
    return buildSignalOutcomeMap(
      snapshot.signals,
      snapshot.candles,
      trades,
      settings,
      null,
      candleTimeToIdxRef.current,
    );
  }, [snapshot?.signals, snapshot?.candles, trades, settings]);

  const hasOpenSignal = useMemo(() => {
    for (const oc of baseClosedOutcomes.values()) {
      if (!oc.isClosed) return true;
    }
    return false;
  }, [baseClosedOutcomes]);
  const hasOpenSignalRef = useRef<boolean>(false);
  hasOpenSignalRef.current = hasOpenSignal;

  const outcomeBySignalId = useMemo(() => {
    if (!snapshot || !hasOpenSignal || livePrice === null || livePrice === undefined) {
      return baseClosedOutcomes;
    }
    return buildSignalOutcomeMap(
      snapshot.signals,
      snapshot.candles,
      trades,
      settings,
      livePrice,
      candleTimeToIdxRef.current,
    );
  }, [baseClosedOutcomes, hasOpenSignal, snapshot?.signals, snapshot?.candles, trades, settings, livePrice]);
  outcomeBySignalIdRef.current = outcomeBySignalId;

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

    const timeScale = chart.timeScale();
    const visibleRange = timeScale.getVisibleLogicalRange();
    if (!visibleRange) return;

    const plotRight = cssWidth - 76;
    const plotTop = 12;
    const plotBottom = cssHeight - 28;
    const minIdx = Math.max(0, Math.floor(visibleRange.from) - 3);
    const maxIdx = Math.min(snap.candles.length - 1, Math.ceil(visibleRange.to) + 3);
    const ov = overlaysRef.current;
    const grid = new CollisionGrid();
    const lastTime = snap.candles[snap.candles.length - 1].time;
    const activeSig = selectedRef.current;
    const outcomeBySignalId = outcomeBySignalIdRef.current;
    const activeOutcome = activeSig ? (outcomeBySignalId.get(activeSig.id) ?? null) : null;
    const activeIsClosed = Boolean(activeOutcome?.isClosed);
    const activeExitBarIdx = activeOutcome ? activeOutcome.exitBarIdx : -1;
    const activeBarsSinceExit =
      activeIsClosed && activeExitBarIdx >= 0
        ? Math.max(0, snap.candles.length - 1 - activeExitBarIdx)
        : 0;
    const hideStaleActive =
      activeIsClosed && activeBarsSinceExit > 36 && !isExplicitSelectionRef.current;
    const nextHitboxes: SignalHitbox[] = [];
    const nextAnnotationHitboxes: AnnotationHitbox[] = [];

    const isNarrow = plotRight < 420;
    const barToX = (idx: number, fallbackTime?: number): number | null => {
      const clampedIdx = Math.max(0, Math.min(snap.candles.length - 1, idx));
      const t = fallbackTime ?? snap.candles[clampedIdx]?.time;
      if (t !== undefined) {
        const tx = timeScale.timeToCoordinate(t as UTCTimestamp);
        if (tx !== null) return tx;
      }
      const lx = timeScale.logicalToCoordinate(idx as unknown as Parameters<typeof timeScale.logicalToCoordinate>[0]);
      return lx;
    };

    // Pre-compute & force-reserve Active Trade Map pills FIRST so SUP/DEM/OB/FVG/BOS/CHoCH NEVER collide with them
    interface ActiveTradePill {
      rawY: number;
      drawY: number;
      x: number;
      y: number;
      h: number;
      w: number;
      label: string;
      color: string;
      bg: string;
      border: string;
      isEntry: boolean;
      boxRight: number;
    }
    const activeTradePills: ActiveTradePill[] = [];
    let activeMapGeometry: {
      isShort: boolean;
      entryIdx: number;
      exitIdx: number;
      entryXRaw: number | null;
      rawEndX: number | null;
      boxLeft: number;
      boxRight: number;
      yEntry: number | null;
      ySl: number | null;
      yTp1: number | null;
      yTp2: number | null;
      yExit: number | null;
    } | null = null;

    if (ov.signals && activeSig && activeOutcome && !hideStaleActive) {
      const isShort = activeSig.direction === 'TOP_SHORT';
      const entryIdx = Math.max(0, Math.min(snap.candles.length - 1, activeSig.barIndex));
      const exitIdx = activeIsClosed
        ? Math.max(entryIdx, Math.min(snap.candles.length - 1, activeOutcome.exitBarIdx))
        : snap.candles.length - 1;
      const spanIntersectsView = !activeIsClosed
        ? entryIdx <= maxIdx + 4
        : entryIdx <= maxIdx && exitIdx >= minIdx;

      if (spanIntersectsView) {
        const entryXRaw = barToX(entryIdx, activeSig.time);
        const rawEndX = activeIsClosed
          ? barToX(exitIdx, activeOutcome.exitTime)
          : (() => {
              const lastX = barToX(snap.candles.length - 1, lastTime);
              return lastX !== null ? Math.min(plotRight - 4, lastX + 26) : plotRight - 4;
            })();
        if (entryXRaw !== null || rawEndX !== null) {
          const boxLeft = Math.max(0, Math.min(plotRight - 14, entryXRaw ?? 0));
          const boxRight = activeIsClosed
            ? Math.max(boxLeft + 14, Math.min(plotRight - 4, rawEndX ?? plotRight - 4))
            : Math.max(boxLeft + 24, Math.min(plotRight - 4, rawEndX ?? plotRight - 4));
          const yEntry = series.priceToCoordinate(activeSig.entry);
          const ySl = series.priceToCoordinate(activeSig.stopLoss);
          const yTp1 = series.priceToCoordinate(activeSig.tp1);
          const yTp2 = series.priceToCoordinate(activeSig.tp2);
          const yExit = series.priceToCoordinate(activeOutcome.exitPrice);

          activeMapGeometry = {
            isShort, entryIdx, exitIdx, entryXRaw, rawEndX,
            boxLeft, boxRight, yEntry, ySl, yTp1, yTp2, yExit,
          };

          const ifcaMult =
            engineModeRef.current === 'IFCA' && activeSig.ifca && activeSig.ifca.sizeMultiplier > 0
              ? activeSig.ifca.sizeMultiplier
              : 1;
          const actualRiskUsd = Math.max(1, riskUsdRef.current * ifcaMult);
          const rSign = activeOutcome.netR >= 0 ? '+' : '';
          const statusTag = activeIsClosed
            ? isNarrow
              ? `${activeOutcome.statusTag} ${rSign}${activeOutcome.netR.toFixed(1)}R`
              : `${activeOutcome.statusTag} ${rSign}${activeOutcome.netR.toFixed(1)}R · ${formatShortTradeDate(activeSig.time)}`
            : `LIVE ${rSign}${activeOutcome.netR.toFixed(1)}R`;
          const multTxt = !isNarrow && ifcaMult !== 1 ? ` ${ifcaMult.toFixed(2)}×` : '';

          const rawLevels: Array<{
            price: number; color: string; bg: string; border: string; label: string; isEntry: boolean;
          }> = [
            {
              price: activeSig.entry,
              color: '#FFFFFF',
              bg: activeIsClosed
                ? activeOutcome.isWin
                  ? isDark ? 'rgba(5, 150, 105, 0.92)' : 'rgba(14, 143, 100, 0.92)'
                  : activeOutcome.exitReason === 'BE'
                    ? isDark ? 'rgba(71, 85, 105, 0.92)' : 'rgba(100, 116, 139, 0.92)'
                    : isDark ? 'rgba(185, 28, 28, 0.92)' : 'rgba(201, 50, 50, 0.92)'
                : isShort ? bearColor : bullColor,
              border: activeIsClosed ? 'rgba(255, 255, 255, 0.35)' : isShort ? bearColor : bullColor,
              label: `${isShort ? '▼ SELL' : '▲ BUY'}${multTxt} · ${formatPrice(activeSig.entry, snap.symbol)} · ${statusTag}`,
              isEntry: true,
            },
            {
              price: activeSig.stopLoss,
              color: bearColor,
              bg: isDark ? 'rgba(24, 16, 18, 0.94)' : 'rgba(255, 241, 242, 0.96)',
              border: isDark ? 'rgba(239, 68, 68, 0.48)' : 'rgba(201, 50, 50, 0.42)',
              label: isNarrow
                ? `SL ${formatPrice(activeSig.stopLoss, snap.symbol)}`
                : `SL ${formatPrice(activeSig.stopLoss, snap.symbol)} (−$${Math.round(actualRiskUsd)})`,
              isEntry: false,
            },
            {
              price: activeSig.tp1,
              color: bullColor,
              bg: isDark ? 'rgba(14, 24, 22, 0.94)' : 'rgba(236, 253, 245, 0.96)',
              border: isDark ? 'rgba(16, 185, 129, 0.38)' : 'rgba(14, 143, 100, 0.34)',
              label: isNarrow
                ? `TP1 ${formatPrice(activeSig.tp1, snap.symbol)}`
                : `TP1 ${formatPrice(activeSig.tp1, snap.symbol)} (+$${Math.round(actualRiskUsd * activeSig.rr1)})`,
              isEntry: false,
            },
            {
              price: activeSig.tp2,
              color: bullColor,
              bg: isDark ? 'rgba(12, 28, 24, 0.95)' : 'rgba(220, 252, 231, 0.96)',
              border: isDark ? 'rgba(16, 185, 129, 0.52)' : 'rgba(14, 143, 100, 0.46)',
              label: isNarrow
                ? `TP2 ${formatPrice(activeSig.tp2, snap.symbol)}`
                : `TP2 ${formatPrice(activeSig.tp2, snap.symbol)} (+$${Math.round(actualRiskUsd * activeSig.rr2)})`,
              isEntry: false,
            },
          ];

          const maxPillW = Math.max(110, plotRight - 10);
          for (const lv of rawLevels) {
            const y = series.priceToCoordinate(lv.price);
            if (y === null || y < plotTop - 24 || y > plotBottom + 24) continue;
            const entryFont = isNarrow ? '700 8.5px "IBM Plex Mono", monospace' : '700 9.5px "IBM Plex Mono", monospace';
            const lvlFont = isNarrow ? '700 8px "IBM Plex Mono", monospace' : '700 8.5px "IBM Plex Mono", monospace';
            ctx.font = lv.isEntry ? entryFont : lvlFont;
            const w = Math.min(maxPillW, ctx.measureText(lv.label).width + (lv.isEntry ? 14 : 11));
            const h = lv.isEntry ? (isNarrow ? 19 : 21) : (isNarrow ? 15 : 16);
            const clampedY = Math.max(plotTop + h / 2 + 2, Math.min(plotBottom - h / 2 - 2, y));
            activeTradePills.push({
              rawY: y,
              drawY: clampedY,
              x: 0,
              y: 0,
              h,
              w,
              label: lv.label,
              color: lv.color,
              bg: lv.bg,
              border: lv.border,
              isEntry: lv.isEntry,
              boxRight,
            });
          }

          activeTradePills.sort((a, b) => a.drawY - b.drawY);
          const minGap = 4;
          for (let k = 1; k < activeTradePills.length; k++) {
            const prev = activeTradePills[k - 1];
            const cur = activeTradePills[k];
            const minAllowed = prev.drawY + prev.h / 2 + minGap + cur.h / 2;
            if (cur.drawY < minAllowed) cur.drawY = minAllowed;
          }
          for (let k = activeTradePills.length - 1; k >= 0; k--) {
            const cur = activeTradePills[k];
            const maxAllowed =
              k === activeTradePills.length - 1
                ? plotBottom - cur.h / 2 - 2
                : activeTradePills[k + 1].drawY - activeTradePills[k + 1].h / 2 - minGap - cur.h / 2;
            if (cur.drawY > maxAllowed) {
              cur.drawY = Math.max(plotTop + cur.h / 2 + 2, maxAllowed);
            }
          }
          const rightEdge = activeIsClosed ? Math.min(plotRight - 4, boxRight + 2) : plotRight - 6;
          for (const p of activeTradePills) {
            p.x = Math.max(4, Math.min(Math.max(4, plotRight - p.w - 4), rightEdge - p.w));
            p.y = p.drawY - p.h / 2;
            grid.reserve({ x: p.x - 2, y: p.y - 2, w: p.w + 4, h: p.h + 4 });
          }
        }
      }
    }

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

    // 0b. Right-Edge Horizontal Volume Profile across visible bars (zero-allocation typed buffers + batched fills)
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
        const bullVol = VP_BULL_BINS;
        const bearVol = VP_BEAR_BINS;
        bullVol.fill(0);
        bearVol.fill(0);
        for (let i = minIdx; i <= maxIdx; i++) {
          const b = snap.candles[i];
          const mid = (b.high + b.low + b.close) / 3;
          const idx = Math.min(bins - 1, Math.max(0, Math.floor((mid - minP) / step)));
          if (b.close >= b.open) bullVol[idx] += b.volume;
          else bearVol[idx] += b.volume;
        }
        let maxVol = 1;
        for (let k = 0; k < bins; k++) {
          const total = bullVol[k] + bearVol[k];
          if (total > maxVol) maxVol = total;
        }
        const maxBarW = Math.min(68, plotRight * 0.16);
        const yTops = VP_Y_TOPS;
        const yHeights = VP_Y_HEIGHTS;
        for (let k = 0; k < bins; k++) {
          if (bullVol[k] + bearVol[k] <= 0) {
            yHeights[k] = 0;
            continue;
          }
          const y1 = series.priceToCoordinate(minP + (k + 1) * step);
          const y2 = series.priceToCoordinate(minP + k * step);
          if (y1 === null || y2 === null) {
            yHeights[k] = 0;
            continue;
          }
          yTops[k] = Math.min(y1, y2);
          yHeights[k] = Math.max(2, Math.abs(y2 - y1) - 1);
        }
        ctx.fillStyle = isDark ? 'rgba(16, 185, 129, 0.16)' : 'rgba(14, 143, 100, 0.16)';
        ctx.beginPath();
        for (let k = 0; k < bins; k++) {
          const h = yHeights[k];
          if (h <= 0 || bullVol[k] <= 0) continue;
          const wBull = (bullVol[k] / maxVol) * maxBarW;
          const wBear = (bearVol[k] / maxVol) * maxBarW;
          ctx.rect(plotRight - wBull - wBear, yTops[k], wBull, h);
        }
        ctx.fill();

        ctx.fillStyle = isDark ? 'rgba(239, 68, 68, 0.16)' : 'rgba(201, 50, 50, 0.16)';
        ctx.beginPath();
        for (let k = 0; k < bins; k++) {
          const h = yHeights[k];
          if (h <= 0 || bearVol[k] <= 0) continue;
          const wBear = (bearVol[k] / maxVol) * maxBarW;
          ctx.rect(plotRight - wBear, yTops[k], wBear, h);
        }
        ctx.fill();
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
        const secInDay = ((bar.time % 86400) + 86400) % 86400;
        const mins = Math.floor(secInDay / 60);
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
        const pillBg = isDark ? 'rgba(11, 15, 23, 0.86)' : 'rgba(253, 252, 250, 0.9)';
        const pillBorder = isDark ? 'rgba(148, 163, 184, 0.28)' : 'rgba(108, 102, 90, 0.24)';
        const txtCol = isDark ? 'rgba(203, 213, 225, 0.86)' : 'rgba(71, 66, 58, 0.9)';
        ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.30)' : 'rgba(108, 102, 90, 0.25)';
        ctx.setLineDash([2, 4]);
        ctx.lineWidth = 0.9;
        ctx.font = '600 8.5px "IBM Plex Mono", monospace';
        if (yHi !== null && yHi > plotTop && yHi < plotBottom) {
          ctx.beginPath();
          ctx.moveTo(0, yHi);
          ctx.lineTo(plotRight, yHi);
          ctx.stroke();
          ctx.setLineDash([]);
          const txt = `ASH ${formatPrice(asiaHi, snap.symbol)}`;
          const tw = ctx.measureText(txt).width + 10;
          const placed = grid.tryPlaceExact({ x: 8, y: yHi - 15, w: tw, h: 14 });
          if (placed) {
            ctx.fillStyle = pillBg;
            ctx.strokeStyle = pillBorder;
            ctx.lineWidth = 0.75;
            drawRoundRect(ctx, placed.x, placed.y, placed.w, placed.h, 4);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = txtCol;
            ctx.fillText(txt, placed.x + 5, placed.y + 10);
            nextAnnotationHitboxes.push({
              x: placed.x - 6, y: placed.y - 6, w: placed.w + 12, h: placed.h + 12,
              info: {
                code: 'ASH', price: asiaHi, tone: 'bear',
                titleAr: 'قمة الجلسة الآسيوية (ASH)', titleEn: 'Asian Session High (ASH)',
                summaryAr: 'أعلى سعر سُجّل خلال جلسة آسيا. تتكدس فوقه أوامر وقف البيع؛ كسره ثم العودة تحته يُشير غالباً لصيد سيولة وفرصة بيع انعكاسية.',
                summaryEn: 'Highest price of the Asian session. Buy-stops rest above it; a sweep and reclaim back below often signals a bearish liquidity grab.',
              },
            });
          }
          ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.30)' : 'rgba(108, 102, 90, 0.25)';
          ctx.setLineDash([2, 4]);
        }
        if (yLo !== null && yLo > plotTop && yLo < plotBottom) {
          ctx.beginPath();
          ctx.moveTo(0, yLo);
          ctx.lineTo(plotRight, yLo);
          ctx.stroke();
          ctx.setLineDash([]);
          const txt = `ASL ${formatPrice(asiaLo, snap.symbol)}`;
          const tw = ctx.measureText(txt).width + 10;
          const placed = grid.tryPlaceExact({ x: 8, y: yLo + 2, w: tw, h: 14 });
          if (placed) {
            ctx.fillStyle = pillBg;
            ctx.strokeStyle = pillBorder;
            ctx.lineWidth = 0.75;
            drawRoundRect(ctx, placed.x, placed.y, placed.w, placed.h, 4);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = txtCol;
            ctx.fillText(txt, placed.x + 5, placed.y + 10);
            nextAnnotationHitboxes.push({
              x: placed.x - 6, y: placed.y - 6, w: placed.w + 12, h: placed.h + 12,
              info: {
                code: 'ASL', price: asiaLo, tone: 'bull',
                titleAr: 'قاع الجلسة الآسيوية (ASL)', titleEn: 'Asian Session Low (ASL)',
                summaryAr: 'أدنى سعر خلال جلسة آسيا. تتجمع تحته أوامر وقف الشراء؛ سحبه والارتداد فوقه يُعد وقوداً شرائياً محتملاً في لندن أو نيويورك.',
                summaryEn: 'Lowest price of the Asian session. Sell-stops rest below it; a sweep and reclaim above often fuels a bullish London/NY reversal.',
              },
            });
          }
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
        const lbl = !isNarrow && langRef.current === 'ar' ? 'SUP · بيع' : 'SUP';
        ctx.font = '600 8.5px "IBM Plex Mono", monospace';
        const w = ctx.measureText(lbl).width + 10;
        const r = grid.tryPlaceExact({ x: bandStart + 6, y: top + 3, w, h: 14 });
        if (r) {
          ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.88)';
          ctx.strokeStyle = isDark ? 'rgba(239, 68, 68, 0.34)' : 'rgba(201, 50, 50, 0.28)';
          ctx.lineWidth = 0.75;
          drawRoundRect(ctx, r.x, r.y, r.w, r.h, 4);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = isDark ? 'rgba(248, 113, 113, 0.92)' : 'rgba(201, 50, 50, 0.9)';
          ctx.fillText(lbl, r.x + 5, r.y + 10);
          nextAnnotationHitboxes.push({
            x: r.x - 6, y: r.y - 6, w: r.w + 12, h: r.h + 12,
            info: {
              code: 'SUP', price: dr.oteShortLow, tone: 'bear',
              titleAr: 'منطقة العرض / جيب البيع الذهبي (SUP)', titleEn: 'Supply / Short OTE Pocket (SUP)',
              summaryAr: 'منطقة العلاوة السعرية (61.8%–78.6% من النطاق). أفضل مكان للبحث عن إشارات بيع انعكاسية بعد سحب السيولة.',
              summaryEn: 'Premium OTE zone (61.8%–78.6% of the dealing range). Prime institutional area to look for bearish reversal setups after a sweep.',
            },
          });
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
        const lbl = !isNarrow && langRef.current === 'ar' ? 'DEM · شراء' : 'DEM';
        ctx.font = '600 8.5px "IBM Plex Mono", monospace';
        const w = ctx.measureText(lbl).width + 10;
        const r = grid.tryPlaceExact({ x: bandStart + 6, y: top + h - 17, w, h: 14 });
        if (r) {
          ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.88)';
          ctx.strokeStyle = isDark ? 'rgba(16, 185, 129, 0.34)' : 'rgba(14, 143, 100, 0.28)';
          ctx.lineWidth = 0.75;
          drawRoundRect(ctx, r.x, r.y, r.w, r.h, 4);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = isDark ? 'rgba(52, 211, 153, 0.92)' : 'rgba(14, 143, 100, 0.9)';
          ctx.fillText(lbl, r.x + 5, r.y + 10);
          nextAnnotationHitboxes.push({
            x: r.x - 6, y: r.y - 6, w: r.w + 12, h: r.h + 12,
            info: {
              code: 'DEM', price: dr.oteLongHigh, tone: 'bull',
              titleAr: 'منطقة الطلب / جيب الشراء الذهبي (DEM)', titleEn: 'Demand / Long OTE Pocket (DEM)',
              summaryAr: 'منطقة الخصم السعري (21.4%–38.2% من النطاق). أفضل مكان للبحث عن إشارات شراء انعكاسية بعد كسر القيعان والارتداد.',
              summaryEn: 'Discount OTE zone (21.4%–38.2% of the dealing range). Prime institutional area to look for bullish reversal setups after a sweep.',
            },
          });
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
        ctx.font = '600 8.5px "IBM Plex Mono", monospace';
        const w = ctx.measureText(lbl).width + 10;
        const r = grid.tryPlaceExact({ x: bandStart + 6, y: yEq - 16, w, h: 14 });
        if (r) {
          ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.88)' : 'rgba(253, 252, 250, 0.92)';
          ctx.strokeStyle = isDark ? 'rgba(212, 161, 62, 0.4)' : 'rgba(148, 112, 52, 0.32)';
          ctx.lineWidth = 0.75;
          drawRoundRect(ctx, r.x, r.y, r.w, r.h, 4);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = isDark ? 'rgba(234, 189, 98, 0.95)' : 'rgba(148, 112, 52, 0.95)';
          ctx.fillText(lbl, r.x + 5, r.y + 10);
          nextAnnotationHitboxes.push({
            x: r.x - 6, y: r.y - 6, w: r.w + 12, h: r.h + 12,
            info: {
              code: 'EQ', price: dr.equilibrium, tone: 'gold',
              titleAr: 'مستوى التوازن (EQ 50%)', titleEn: 'Equilibrium Level (EQ 50%)',
              summaryAr: 'منتصف النطاق السعري العادل. فوقه منطقة علاوة (تُفضّل فيها إشارات البيع)، وتحته منطقة خصم (تُفضّل فيها إشارات الشراء)، وحوله تزداد احتمالية التذبذب.',
              summaryEn: 'Midpoint (50%) of the current dealing range. Above is Premium (favor shorts), below is Discount (favor longs). Avoid low-edge entries right on EQ.',
            },
          });
        }
      }

      // OTE 70.5% Sweet-Spot Fib lines + clickable ratio pills when smcFull is active
      if (ov.smcFull) {
        const span = dr.anchorHigh - dr.anchorLow;
        const oteShort705 = dr.anchorLow + span * 0.705;
        const oteLong705 = dr.anchorLow + span * 0.295;
        const fibRows: Array<{
          label: string;
          price: number;
          color: string;
          border: string;
          tone: 'bull' | 'bear' | 'gold';
          titleAr: string;
          titleEn: string;
          summaryAr: string;
          summaryEn: string;
        }> = [
          {
            label: '0.705 OTE',
            price: oteShort705,
            color: isDark ? 'rgba(248, 113, 113, 0.92)' : 'rgba(201, 50, 50, 0.9)',
            border: isDark ? 'rgba(239, 68, 68, 0.34)' : 'rgba(201, 50, 50, 0.28)',
            tone: 'bear',
            titleAr: 'نقطة الدخول المثلى للبيع (0.705 OTE)',
            titleEn: 'Short Optimal Trade Entry (0.705 OTE)',
            summaryAr: 'قلب جيب العلاوة السعرية في منهجية ICT (منتصف المسافة بين 0.618 و0.786). كثيراً ما يرتد منها السعر هبوطاً بعد سحب سيولة قريبة.',
            summaryEn: 'ICT sweet-spot midpoint between 0.618 and 0.786 in Premium. Institutional shorts frequently trigger right near this pocket.',
          },
          {
            label: '0.705 OTE',
            price: oteLong705,
            color: isDark ? 'rgba(52, 211, 153, 0.92)' : 'rgba(14, 143, 100, 0.9)',
            border: isDark ? 'rgba(16, 185, 129, 0.34)' : 'rgba(14, 143, 100, 0.28)',
            tone: 'bull',
            titleAr: 'نقطة الدخول المثلى للشراء (0.705 OTE)',
            titleEn: 'Long Optimal Trade Entry (0.705 OTE)',
            summaryAr: 'قلب جيب الخصم السعري في منهجية ICT (منتصف المسافة بين 0.618 و0.786 من القمة). منطقه ذهبية لارتداد المشترين بعد سحب سيولة.',
            summaryEn: 'ICT sweet-spot midpoint inside Discount. Institutional longs frequently trigger right near this pocket after a sweep.',
          },
        ];
        ctx.font = '600 8px "IBM Plex Mono", monospace';
        for (const fRow of fibRows) {
          const fy = series.priceToCoordinate(fRow.price);
          if (fy === null || fy < plotTop + 12 || fy > plotBottom - 12) continue;
          ctx.strokeStyle = fRow.border;
          ctx.setLineDash([2, 5]);
          ctx.lineWidth = 0.75;
          ctx.beginPath();
          ctx.moveTo(bandStart, fy);
          ctx.lineTo(plotRight, fy);
          ctx.stroke();
          ctx.setLineDash([]);
          const fw = ctx.measureText(fRow.label).width + 18;
          const placed = grid.tryPlaceExact({ x: bandStart + 6, y: fy - 7, w: fw, h: 13.5 });
          if (placed) {
            ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.86)' : 'rgba(255, 255, 255, 0.9)';
            ctx.strokeStyle = fRow.border;
            ctx.lineWidth = 0.7;
            drawRoundRect(ctx, placed.x, placed.y, placed.w, placed.h, 4);
            ctx.fill();
            ctx.stroke();
            drawSmcMiniIcon(ctx, 'fib', placed.x + 4, placed.y + placed.h / 2, fRow.color);
            ctx.fillStyle = fRow.color;
            ctx.fillText(fRow.label, placed.x + 13, placed.y + 9.5);
            nextAnnotationHitboxes.push({
              x: placed.x - 6, y: placed.y - 6, w: placed.w + 12, h: placed.h + 12,
              info: {
                code: fRow.label, price: fRow.price, tone: fRow.tone,
                titleAr: fRow.titleAr, titleEn: fRow.titleEn,
                summaryAr: fRow.summaryAr, summaryEn: fRow.summaryEn,
              },
            });
          }
        }
      }
    }

    // 3. Institutional SMC/ICT Zones: Order Blocks (2+2 in full mode), Breaker Blocks (1+1), Labeled FVGs (2+2)
    if (ov.zones) {
      const currentPrice = snap.candles[snap.candles.length - 1].close;
      const plotH = Math.max(120, plotBottom - plotTop);

      const maxZonesPerSide = ov.smcFull ? 2 : 1;
      const bullObs: Array<{ ob: (typeof snap.orderBlocks)[number]; dist: number }> = [];
      const bearObs: Array<{ ob: (typeof snap.orderBlocks)[number]; dist: number }> = [];
      const bullBreakers: Array<{ ob: (typeof snap.orderBlocks)[number]; dist: number }> = [];
      const bearBreakers: Array<{ ob: (typeof snap.orderBlocks)[number]; dist: number }> = [];

      const insertNearest = (
        arr: Array<{ ob: (typeof snap.orderBlocks)[number]; dist: number }>,
        item: { ob: (typeof snap.orderBlocks)[number]; dist: number },
        cap: number,
      ) => {
        arr.push(item);
        arr.sort((a, b) => a.dist - b.dist);
        if (arr.length > cap) arr.pop();
      };

      for (let i = 0; i < snap.orderBlocks.length; i++) {
        const ob = snap.orderBlocks[i];
        if (ob.index > maxIdx) continue;
        if (!ob.mitigated) {
          if (maxIdx - ob.index > (ov.smcFull ? 280 : 220)) continue;
          if (ob.direction === 'BULLISH' && ob.bottom <= currentPrice) {
            insertNearest(bullObs, { ob, dist: Math.abs(currentPrice - ob.top) }, maxZonesPerSide);
          } else if (ob.direction === 'BEARISH' && ob.top >= currentPrice) {
            insertNearest(bearObs, { ob, dist: Math.abs(ob.bottom - currentPrice) }, maxZonesPerSide);
          }
        } else if (
          ov.smcFull &&
          ob.mitigatedIndex !== null &&
          ob.mitigatedIndex <= maxIdx &&
          maxIdx - ob.mitigatedIndex <= 140
        ) {
          // Causal Polarity-Flip Breaker Block: broken Bear OB -> Bullish Breaker (BRK↑), broken Bull OB -> Bearish Breaker (BRK↓)
          if (ob.direction === 'BEARISH' && ob.bottom <= currentPrice) {
            insertNearest(bullBreakers, { ob, dist: Math.abs(currentPrice - ob.top) }, 1);
          } else if (ob.direction === 'BULLISH' && ob.top >= currentPrice) {
            insertNearest(bearBreakers, { ob, dist: Math.abs(ob.bottom - currentPrice) }, 1);
          }
        }
      }

      const drawOb = (ob: (typeof snap.orderBlocks)[number], rank: number) => {
        const x1Raw = timeScale.timeToCoordinate(ob.time as UTCTimestamp);
        const x2Raw = timeScale.timeToCoordinate(lastTime as UTCTimestamp);
        const yTop = series.priceToCoordinate(ob.top);
        const yBot = series.priceToCoordinate(ob.bottom);
        if (yTop === null || yBot === null) return;
        const top = Math.min(yTop, yBot);
        const h = Math.max(5, Math.abs(yBot - yTop));
        if (h > plotH * 0.18) return;

        const x2 = x2Raw !== null ? Math.min(plotRight - 4, x2Raw + 28) : plotRight - 4;
        const x1 = x1Raw !== null ? Math.max(plotRight * 0.18, Math.max(0, x1Raw)) : plotRight * 0.45;
        if (x2 <= x1 + 16) return;

        const isBull = ob.direction === 'BULLISH';
        const alphaScale = rank === 0 ? 1 : 0.72;
        ctx.save();
        ctx.globalAlpha = alphaScale;
        ctx.fillStyle = isBull
          ? (isDark ? 'rgba(16, 185, 129, 0.07)' : 'rgba(14, 143, 100, 0.052)')
          : (isDark ? 'rgba(239, 68, 68, 0.07)' : 'rgba(201, 50, 50, 0.048)');
        ctx.strokeStyle = isBull
          ? (isDark ? 'rgba(16, 185, 129, 0.28)' : 'rgba(14, 143, 100, 0.24)')
          : (isDark ? 'rgba(239, 68, 68, 0.28)' : 'rgba(201, 50, 50, 0.22)');
        ctx.lineWidth = 0.85;
        drawRoundRect(ctx, x1, top, x2 - x1, h, 4.5);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = isBull
          ? (isDark ? 'rgba(16, 185, 129, 0.72)' : 'rgba(14, 143, 100, 0.65)')
          : (isDark ? 'rgba(239, 68, 68, 0.72)' : 'rgba(201, 50, 50, 0.62)');
        drawRoundRect(ctx, x1, top, 3.2, h, 2);
        ctx.fill();
        ctx.restore();

        ctx.font = '700 8.5px "IBM Plex Mono", monospace';
        const tag = isBull ? 'OB↑' : 'OB↓';
        const tw = measureTextCached(ctx, tag) + 19;
        const placed = grid.tryPlaceExact({ x: x2 - tw - 4, y: top + Math.max(1, (h - 15) / 2), w: tw, h: 15 });
        if (placed) {
          const textCol = isBull
            ? (isDark ? 'rgba(52, 211, 153, 0.96)' : 'rgba(14, 143, 100, 0.96)')
            : (isDark ? 'rgba(248, 113, 113, 0.96)' : 'rgba(201, 50, 50, 0.96)');
          ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.94)';
          ctx.strokeStyle = isBull
            ? (isDark ? 'rgba(16, 185, 129, 0.46)' : 'rgba(14, 143, 100, 0.38)')
            : (isDark ? 'rgba(239, 68, 68, 0.46)' : 'rgba(201, 50, 50, 0.38)');
          ctx.lineWidth = 0.85;
          drawRoundRect(ctx, placed.x, placed.y, placed.w, placed.h, 4.5);
          ctx.fill();
          ctx.stroke();
          drawSmcMiniIcon(ctx, 'ob', placed.x + 4.5, placed.y + placed.h / 2, textCol);
          ctx.fillStyle = textCol;
          ctx.fillText(tag, placed.x + 13.5, placed.y + 10.5);
          nextAnnotationHitboxes.push({
            x: placed.x - 8, y: placed.y - 8, w: placed.w + 16, h: placed.h + 16,
            info: {
              code: tag, price: isBull ? ob.top : ob.bottom, tone: isBull ? 'bull' : 'bear',
              titleAr: isBull ? 'أوردر بلوك شرائي (OB↑)' : 'أوردر بلوك بيعي (OB↓)',
              titleEn: isBull ? 'Bullish Order Block (OB↑)' : 'Bearish Order Block (OB↓)',
              summaryAr: isBull
                ? 'آخر شمعة بيع قوية قبل اندفاع صاعد مؤسساتي. غالباً يعود السعر لإعادة اختبارها كمنطقة دعم قوية عند توفر تأكيد.'
                : 'آخر شمعة شراء قوية قبل هبوط مؤسساتي حاد. تعمل كمقاومة ذكية محتملة عند عودة السعر إليها.',
              summaryEn: isBull
                ? 'Last bearish candle before a strong institutional rally. Often acts as a high-interest demand retest zone.'
                : 'Last bullish candle before a strong institutional drop. Often acts as a supply/resistance retest zone.',
            },
          });
        }
      };

      for (let i = 0; i < bullObs.length; i++) drawOb(bullObs[i].ob, i);
      for (let i = 0; i < bearObs.length; i++) drawOb(bearObs[i].ob, i);

      const drawBreaker = (ob: (typeof snap.orderBlocks)[number], isBullFlip: boolean) => {
        const startCandle = ob.mitigatedIndex !== null ? snap.candles[ob.mitigatedIndex] : null;
        const x1Raw = timeScale.timeToCoordinate((startCandle ? startCandle.time : ob.time) as UTCTimestamp);
        const x2Raw = timeScale.timeToCoordinate(lastTime as UTCTimestamp);
        const yTop = series.priceToCoordinate(ob.top);
        const yBot = series.priceToCoordinate(ob.bottom);
        if (yTop === null || yBot === null) return;
        const top = Math.min(yTop, yBot);
        const h = Math.max(5, Math.abs(yBot - yTop));
        if (h > plotH * 0.16) return;

        const x2 = x2Raw !== null ? Math.min(plotRight - 4, x2Raw + 20) : plotRight - 4;
        const x1 = x1Raw !== null ? Math.max(plotRight * 0.25, Math.max(0, x1Raw)) : plotRight * 0.45;
        if (x2 <= x1 + 18) return;

        const accent = isDark ? 'rgba(167, 139, 250, 0.92)' : 'rgba(109, 40, 217, 0.9)';
        const border = isDark ? 'rgba(167, 139, 250, 0.36)' : 'rgba(109, 40, 217, 0.28)';
        const fill = isDark ? 'rgba(139, 92, 246, 0.065)' : 'rgba(109, 40, 217, 0.042)';

        ctx.fillStyle = fill;
        ctx.strokeStyle = border;
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = 0.85;
        drawRoundRect(ctx, x1, top, x2 - x1, h, 4.5);
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.font = '700 8px "IBM Plex Mono", monospace';
        const tag = isBullFlip ? 'BRK↑' : 'BRK↓';
        const tw = measureTextCached(ctx, tag) + 18;
        const placed = grid.tryPlaceExact({ x: x2 - tw - 4, y: top + Math.max(1, (h - 14.5) / 2), w: tw, h: 14.5 });
        if (placed) {
          ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.94)';
          ctx.strokeStyle = border;
          ctx.lineWidth = 0.85;
          drawRoundRect(ctx, placed.x, placed.y, placed.w, placed.h, 4.5);
          ctx.fill();
          ctx.stroke();
          drawSmcMiniIcon(ctx, 'brk', placed.x + 4, placed.y + placed.h / 2, accent);
          ctx.fillStyle = accent;
          ctx.fillText(tag, placed.x + 12.5, placed.y + 10);
          nextAnnotationHitboxes.push({
            x: placed.x - 8, y: placed.y - 8, w: placed.w + 16, h: placed.h + 16,
            info: {
              code: tag, price: isBullFlip ? ob.top : ob.bottom, tone: isBullFlip ? 'bull' : 'bear',
              titleAr: isBullFlip ? 'بريكر بلوك شرائي (BRK↑)' : 'بريكر بلوك بيعي (BRK↓)',
              titleEn: isBullFlip ? 'Bullish Breaker Block (BRK↑)' : 'Bearish Breaker Block (BRK↓)',
              summaryAr: isBullFlip
                ? 'أوردر بلوك بيعي تم كسره صعوداً فانقلبت وظيفته إلى دعم قوي (تبادل أدوار مؤسساتي). إعادة اختباره تُعد نقطة ارتداد كلاسيكية في ICT.'
                : 'أوردر بلوك شرائي تم كسره هبوطاً فانقلبت وظيفته إلى مقاومة قوية (تبادل أدوار مؤسساتي). إعادة اختباره تدعم الهبوط.',
              summaryEn: isBullFlip
                ? 'Failed bearish Order Block broken upward, flipping polarity into institutional support on retest.'
                : 'Failed bullish Order Block broken downward, flipping polarity into institutional resistance on retest.',
            },
          });
        }
      };

      if (bullBreakers[0]) drawBreaker(bullBreakers[0].ob, true);
      if (bearBreakers[0]) drawBreaker(bearBreakers[0].ob, false);

      const bullFvgs: Array<{ f: (typeof snap.fvgs)[number]; dist: number }> = [];
      const bearFvgs: Array<{ f: (typeof snap.fvgs)[number]; dist: number }> = [];
      const insertNearestFvg = (
        arr: Array<{ f: (typeof snap.fvgs)[number]; dist: number }>,
        item: { f: (typeof snap.fvgs)[number]; dist: number },
        cap: number,
      ) => {
        arr.push(item);
        arr.sort((a, b) => a.dist - b.dist);
        if (arr.length > cap) arr.pop();
      };

      for (let i = 0; i < snap.fvgs.length; i++) {
        const f = snap.fvgs[i];
        if (f.mitigated || f.startIndex > maxIdx || maxIdx - f.startIndex > (ov.smcFull ? 140 : 75)) continue;
        if (f.direction === 'BULLISH' && f.bottom <= currentPrice) {
          insertNearestFvg(bullFvgs, { f, dist: Math.abs(currentPrice - f.top) }, maxZonesPerSide);
        } else if (f.direction === 'BEARISH' && f.top >= currentPrice) {
          insertNearestFvg(bearFvgs, { f, dist: Math.abs(f.bottom - currentPrice) }, maxZonesPerSide);
        }
      }

      const drawFvg = (f: (typeof snap.fvgs)[number], rank: number) => {
        const x1Raw = timeScale.timeToCoordinate(f.startTime as UTCTimestamp);
        const x2Raw = timeScale.timeToCoordinate(lastTime as UTCTimestamp);
        const yTop = series.priceToCoordinate(f.top);
        const yBot = series.priceToCoordinate(f.bottom);
        if (yTop === null || yBot === null) return;
        const top = Math.min(yTop, yBot);
        const h = Math.abs(yBot - yTop);
        if (h < 4 || h > plotH * 0.13) return;

        const x2 = x2Raw !== null ? Math.min(plotRight - 4, x2Raw + 16) : plotRight - 4;
        const x1 = x1Raw !== null ? Math.max(plotRight * 0.34, Math.max(0, x1Raw)) : plotRight * 0.52;
        if (x2 <= x1 + 14) return;

        const isBull = f.direction === 'BULLISH';
        const alphaScale = rank === 0 ? 1 : 0.72;
        ctx.save();
        ctx.globalAlpha = alphaScale;
        ctx.fillStyle = isBull
          ? (isDark ? 'rgba(56, 189, 248, 0.055)' : 'rgba(30, 136, 181, 0.04)')
          : (isDark ? 'rgba(212, 161, 62, 0.055)' : 'rgba(148, 112, 52, 0.04)');
        ctx.strokeStyle = isBull
          ? (isDark ? 'rgba(56, 189, 248, 0.28)' : 'rgba(30, 136, 181, 0.22)')
          : (isDark ? 'rgba(212, 161, 62, 0.30)' : 'rgba(148, 112, 52, 0.24)');
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 0.8;
        drawRoundRect(ctx, x1, top, x2 - x1, h, 4);
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        if (ov.smcFull) {
          ctx.font = '700 8px "IBM Plex Mono", monospace';
          const tag = isBull ? 'FVG↑' : 'FVG↓';
          const tw = measureTextCached(ctx, tag) + 19;
          const placed = grid.tryPlaceExact({ x: x1 + 4, y: top + Math.max(1, (h - 14) / 2), w: tw, h: 14 });
          if (placed) {
            const textCol = isBull
              ? (isDark ? 'rgba(56, 189, 248, 0.95)' : 'rgba(30, 136, 181, 0.95)')
              : (isDark ? 'rgba(234, 189, 98, 0.95)' : 'rgba(148, 112, 52, 0.95)');
            ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.9)' : 'rgba(255, 255, 255, 0.92)';
            ctx.strokeStyle = isBull
              ? (isDark ? 'rgba(56, 189, 248, 0.38)' : 'rgba(30, 136, 181, 0.32)')
              : (isDark ? 'rgba(212, 161, 62, 0.42)' : 'rgba(148, 112, 52, 0.34)');
            ctx.lineWidth = 0.75;
            drawRoundRect(ctx, placed.x, placed.y, placed.w, placed.h, 4);
            ctx.fill();
            ctx.stroke();
            drawSmcMiniIcon(ctx, 'fvg', placed.x + 4, placed.y + placed.h / 2, textCol);
            ctx.fillStyle = textCol;
            ctx.fillText(tag, placed.x + 13, placed.y + 10);
            nextAnnotationHitboxes.push({
              x: placed.x - 8, y: placed.y - 8, w: placed.w + 16, h: placed.h + 16,
              info: {
                code: tag, price: (f.top + f.bottom) / 2, tone: isBull ? 'bull' : 'gold',
                titleAr: isBull ? 'فجوة قيمة عادلة صاعدة (FVG↑)' : 'فجوة قيمة عادلة هابطة (FVG↓)',
                titleEn: isBull ? 'Bullish Fair Value Gap (FVG↑)' : 'Bearish Fair Value Gap (FVG↓)',
                summaryAr: isBull
                  ? 'عدم توازن سعري صاعد ناتج عن اندفاع سريع لثلاث شموع. غالباً يميل السعر للعودة لملء الفجوة قبل استكمال الصعود.'
                  : 'عدم توازن سعري هابط ناتج عن هبوط حاد سريع. تعمل كمغناطيس سعري ومنطقة ارتداد بيعية عند إعادة الاختبار.',
                summaryEn: isBull
                  ? 'Three-candle bullish imbalance left by rapid displacement. Price often rebalances into the gap before continuing higher.'
                  : 'Three-candle bearish imbalance left by sharp displacement. Often acts as a magnet and supply reaction zone.',
              },
            });
          }
        }
      };

      for (let i = 0; i < bullFvgs.length; i++) drawFvg(bullFvgs[i].f, i);
      for (let i = 0; i < bearFvgs.length; i++) drawFvg(bearFvgs[i].f, i);

      // 3b. Causal Liquidity Pools: EQH / BSL (Buy-Side Liquidity) & EQL / SSL (Sell-Side Liquidity)
      if (ov.smcFull && snap.swings.length >= 2) {
        const recentHighs: Array<(typeof snap.swings)[number]> = [];
        const recentLows: Array<(typeof snap.swings)[number]> = [];
        for (let i = snap.swings.length - 1; i >= 0; i--) {
          const sw = snap.swings[i];
          if (sw.confirmIndex > maxIdx || maxIdx - sw.index > 180) continue;
          if (sw.type === 'HIGH' && recentHighs.length < 10) recentHighs.push(sw);
          else if (sw.type === 'LOW' && recentLows.length < 10) recentLows.push(sw);
          if (recentHighs.length >= 10 && recentLows.length >= 10) break;
        }

        const lastAtr = snap.atr[Math.min(maxIdx, snap.atr.length - 1)] ?? currentPrice * 0.005;
        const eqTol = Math.max(currentPrice * 0.0028, lastAtr * 0.45);

        const findPool = (list: Array<(typeof snap.swings)[number]>, isHigh: boolean) => {
          // Prefer genuine Equal Highs / Equal Lows cluster above/below current price
          for (let a = 0; a < list.length; a++) {
            const p1 = list[a];
            if (isHigh ? p1.price < currentPrice : p1.price > currentPrice) continue;
            for (let b = a + 1; b < list.length; b++) {
              const p2 = list[b];
              if (Math.abs(p1.price - p2.price) <= eqTol && Math.abs(p1.index - p2.index) >= 5) {
                return {
                  price: isHigh ? Math.max(p1.price, p2.price) : Math.min(p1.price, p2.price),
                  first: p1.index < p2.index ? p1 : p2,
                  second: p1.index < p2.index ? p2 : p1,
                  isEqual: true,
                };
              }
            }
          }
          // Otherwise show nearest resting external BSL/SSL swing pool
          let best: (typeof snap.swings)[number] | null = null;
          let bestDist = Infinity;
          for (const p of list) {
            if (isHigh ? p.price <= currentPrice : p.price >= currentPrice) continue;
            const d = Math.abs(p.price - currentPrice);
            if (d < bestDist) {
              bestDist = d;
              best = p;
            }
          }
          return best ? { price: best.price, first: best, second: null, isEqual: false } : null;
        };

        const drawPool = (
          pool: { price: number; first: (typeof snap.swings)[number]; second: (typeof snap.swings)[number] | null; isEqual: boolean },
          isHigh: boolean,
        ) => {
          const y = series.priceToCoordinate(pool.price);
          if (y === null || y < plotTop + 14 || y > plotBottom - 14) return;
          const x1Raw = timeScale.timeToCoordinate(pool.first.time as UTCTimestamp);
          const x1 = x1Raw !== null ? Math.max(8, Math.min(plotRight - 60, x1Raw)) : plotRight * 0.45;
          const strokeCol = isHigh
            ? (isDark ? 'rgba(251, 191, 36, 0.52)' : 'rgba(180, 118, 22, 0.48)')
            : (isDark ? 'rgba(45, 212, 191, 0.52)' : 'rgba(13, 148, 136, 0.46)');
          const textCol = isHigh
            ? (isDark ? 'rgba(252, 211, 77, 0.96)' : 'rgba(161, 98, 7, 0.96)')
            : (isDark ? 'rgba(94, 234, 212, 0.96)' : 'rgba(15, 118, 110, 0.96)');

          ctx.strokeStyle = strokeCol;
          ctx.setLineDash([2, 3]);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x1, y);
          ctx.lineTo(plotRight, y);
          ctx.stroke();
          ctx.setLineDash([]);

          // Tiny crisp liquidity anchor dots on the equal pivots
          const pts = pool.second ? [pool.first, pool.second] : [pool.first];
          for (const pt of pts) {
            const px = timeScale.timeToCoordinate(pt.time as UTCTimestamp);
            if (px === null || px < 4 || px > plotRight - 4) continue;
            ctx.beginPath();
            ctx.arc(px, y, 2.8, 0, Math.PI * 2);
            ctx.fillStyle = isDark ? '#0B0F17' : '#FDFCFA';
            ctx.fill();
            ctx.strokeStyle = textCol;
            ctx.lineWidth = 1.3;
            ctx.stroke();
          }

          const code = pool.isEqual ? (isHigh ? 'EQH · BSL' : 'EQL · SSL') : (isHigh ? 'BSL' : 'SSL');
          ctx.font = '700 8px "IBM Plex Mono", monospace';
          const tw = measureTextCached(ctx, code) + 19;
          const placed = grid.tryPlaceExact({ x: Math.max(8, Math.min(plotRight - tw - 6, x1 + 6)), y: isHigh ? y - 16 : y + 3, w: tw, h: 14 });
          if (placed) {
            ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.94)';
            ctx.strokeStyle = strokeCol;
            ctx.lineWidth = 0.85;
            drawRoundRect(ctx, placed.x, placed.y, placed.w, placed.h, 4.5);
            ctx.fill();
            ctx.stroke();
            drawSmcMiniIcon(ctx, 'liq', placed.x + 4, placed.y + placed.h / 2, textCol);
            ctx.fillStyle = textCol;
            ctx.fillText(code, placed.x + 13, placed.y + 10);
            nextAnnotationHitboxes.push({
              x: placed.x - 8, y: placed.y - 8, w: placed.w + 16, h: placed.h + 16,
              info: {
                code, price: pool.price, tone: isHigh ? 'gold' : 'bull',
                titleAr: pool.isEqual
                  ? (isHigh ? 'قمم متساوية / سيولة بيعية (EQH · BSL)' : 'قيعان متساوية / سيولة شرائية (EQL · SSL)')
                  : (isHigh ? 'سيولة فوق القمم (BSL)' : 'سيولة تحت القيعان (SSL)'),
                titleEn: pool.isEqual
                  ? (isHigh ? 'Equal Highs / Buy-Side Liquidity' : 'Equal Lows / Sell-Side Liquidity')
                  : (isHigh ? 'Buy-Side Liquidity Pool (BSL)' : 'Sell-Side Liquidity Pool (SSL)'),
                summaryAr: isHigh
                  ? 'تجمّع واضح لأوامر وقف الخسارة فوق القمم. يتجه السعر إليها غالباً لسحب السيولة قبل الانعكاس أو الاختراق الحقيقي.'
                  : 'تجمّع واضح لأوامر وقف الخسارة أسفل القيعان. يُعد هدفاً مغناطيسياً لصناع السوق لسحب السيولة قبل الارتداد.',
                summaryEn: isHigh
                  ? 'Stacked buy-stops resting above equal or major swing highs — a prime sweep target before potential reversals.'
                  : 'Stacked sell-stops resting below equal or major swing lows — a prime sweep target before potential bounces.',
              },
            });
          }
        };

        const bslPool = findPool(recentHighs, true);
        const sslPool = findPool(recentLows, false);
        if (bslPool) drawPool(bslPool, true);
        if (sslPool) drawPool(sslPool, false);
      }
    }

    // 4. Active Signal Institutional Trade Map (Risk/Reward Box + Trajectory + Pre-Reserved Non-Colliding Pills)
    if (ov.signals && activeSig && activeOutcome && !hideStaleActive && activeMapGeometry) {
      const {
        isShort, entryXRaw, rawEndX, boxLeft, boxRight,
        yEntry, ySl, yTp1, yTp2, yExit,
      } = activeMapGeometry;

      // 4a. Shaded Risk & Reward Map Boxes (TradingView-grade Position Tool)
      if (yEntry !== null && yTp2 !== null && boxRight > boxLeft + 4) {
        const top = Math.max(plotTop, Math.min(yEntry, yTp2));
        const bot = Math.min(plotBottom, Math.max(yEntry, yTp2));
        if (bot > top + 2) {
          ctx.save();
          ctx.fillStyle = isDark
            ? activeIsClosed ? 'rgba(16, 185, 129, 0.06)' : 'rgba(16, 185, 129, 0.11)'
            : activeIsClosed ? 'rgba(14, 143, 100, 0.05)' : 'rgba(14, 143, 100, 0.095)';
          ctx.strokeStyle = isDark
            ? activeIsClosed ? 'rgba(16, 185, 129, 0.22)' : 'rgba(16, 185, 129, 0.42)'
            : activeIsClosed ? 'rgba(14, 143, 100, 0.20)' : 'rgba(14, 143, 100, 0.36)';
          ctx.lineWidth = 0.85;
          drawRoundRect(ctx, boxLeft, top, boxRight - boxLeft, bot - top, 5);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      }

      if (yEntry !== null && ySl !== null && boxRight > boxLeft + 4) {
        const top = Math.max(plotTop, Math.min(yEntry, ySl));
        const bot = Math.min(plotBottom, Math.max(yEntry, ySl));
        if (bot > top + 2) {
          ctx.save();
          ctx.fillStyle = isDark
            ? activeIsClosed ? 'rgba(239, 68, 68, 0.06)' : 'rgba(239, 68, 68, 0.11)'
            : activeIsClosed ? 'rgba(201, 50, 50, 0.05)' : 'rgba(201, 50, 50, 0.095)';
          ctx.strokeStyle = isDark
            ? activeIsClosed ? 'rgba(239, 68, 68, 0.22)' : 'rgba(239, 68, 68, 0.42)'
            : activeIsClosed ? 'rgba(201, 50, 50, 0.20)' : 'rgba(201, 50, 50, 0.36)';
          ctx.lineWidth = 0.85;
          drawRoundRect(ctx, boxLeft, top, boxRight - boxLeft, bot - top, 5);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      }

      // Crisp vertical left spine linking SL ↔ Entry ↔ TP2
      if (entryXRaw !== null && entryXRaw >= 0 && entryXRaw <= plotRight && ySl !== null && yTp2 !== null) {
        const sTop = Math.max(plotTop, Math.min(ySl, yTp2));
        const sBot = Math.min(plotBottom, Math.max(ySl, yTp2));
        ctx.strokeStyle = activeIsClosed
          ? activeOutcome.isWin ? bullColor : bearColor
          : goldColor;
        ctx.lineWidth = 1.6;
        ctx.globalAlpha = 0.68;
        ctx.beginPath();
        ctx.moveTo(entryXRaw, sTop);
        ctx.lineTo(entryXRaw, sBot);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // Horizontal reference lines inside the map box
      const drawHorzLine = (y: number | null, color: string, width: number, alpha: number, dash: number[]) => {
        if (y === null || y < plotTop || y > plotBottom) return;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = width;
        ctx.setLineDash(dash);
        ctx.beginPath();
        ctx.moveTo(boxLeft, y);
        ctx.lineTo(boxRight, y);
        ctx.stroke();
        ctx.restore();
      };
      drawHorzLine(
        yEntry,
        activeIsClosed
          ? activeOutcome.isWin ? bullColor : bearColor
          : isShort ? bearColor : bullColor,
        1.5,
        activeIsClosed ? 0.72 : 0.94,
        activeIsClosed ? [4, 3] : [],
      );
      drawHorzLine(ySl, bearColor, 1, activeIsClosed ? 0.45 : 0.72, [3, 3]);
      drawHorzLine(yTp1, bullColor, 0.9, activeIsClosed ? 0.35 : 0.62, [2, 3]);
      drawHorzLine(yTp2, bullColor, 1, activeIsClosed ? 0.45 : 0.72, [3, 3]);

      // Actual Entry → Exit / Live Trajectory Path Line
      if (yEntry !== null && yExit !== null && entryXRaw !== null && rawEndX !== null) {
        const pathX1 = Math.max(0, Math.min(plotRight, entryXRaw));
        const pathX2 = activeIsClosed
          ? Math.max(0, Math.min(plotRight, rawEndX))
          : Math.max(0, Math.min(plotRight, barToX(snap.candles.length - 1, lastTime) ?? boxRight));
        const pathColor = activeIsClosed
          ? activeOutcome.netR > 0
            ? bullColor
            : activeOutcome.exitReason === 'BE'
              ? (isDark ? '#94A3B8' : '#64748B')
              : bearColor
          : activeOutcome.netR >= 0 ? bullColor : bearColor;
        ctx.save();
        ctx.strokeStyle = pathColor;
        ctx.lineWidth = 1.6;
        ctx.setLineDash(activeIsClosed ? [] : [3, 3]);
        ctx.globalAlpha = 0.85;
        ctx.beginPath();
        ctx.moveTo(pathX1, Math.max(plotTop, Math.min(plotBottom, yEntry)));
        ctx.lineTo(pathX2, Math.max(plotTop, Math.min(plotBottom, yExit)));
        ctx.stroke();
        ctx.restore();

        // Entry anchor ring
        if (entryXRaw >= 0 && entryXRaw <= plotRight && yEntry >= plotTop && yEntry <= plotBottom) {
          ctx.beginPath();
          ctx.arc(entryXRaw, yEntry, 4.2, 0, Math.PI * 2);
          ctx.fillStyle = isDark ? '#0B0F17' : '#FFFFFF';
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = isShort ? bearColor : bullColor;
          ctx.stroke();
        }

        // Crisp Exit badge directly on the exit candle for closed trades
        if (activeIsClosed && rawEndX >= 0 && rawEndX <= plotRight && yExit >= plotTop && yExit <= plotBottom) {
          ctx.beginPath();
          ctx.arc(rawEndX, yExit, 4.6, 0, Math.PI * 2);
          ctx.fillStyle = pathColor;
          ctx.fill();
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = isDark ? '#0B0F17' : '#FFFFFF';
          ctx.stroke();
        }
      }

      // 4b. Paint pre-reserved guaranteed non-overlapping pills cleanly on top
      for (const p of activeTradePills) {
        const entryFont = isNarrow ? '700 8.5px "IBM Plex Mono", monospace' : '700 9.5px "IBM Plex Mono", monospace';
        const lvlFont = isNarrow ? '700 8px "IBM Plex Mono", monospace' : '700 8.5px "IBM Plex Mono", monospace';
        ctx.font = p.isEntry ? entryFont : lvlFont;

        if (Math.abs(p.drawY - p.rawY) > 4 && p.rawY >= plotTop && p.rawY <= plotBottom) {
          ctx.save();
          ctx.strokeStyle = p.isEntry ? p.bg : p.border;
          ctx.lineWidth = 0.8;
          ctx.setLineDash([2, 2]);
          ctx.beginPath();
          ctx.moveTo(p.x + p.w - 2, p.drawY);
          ctx.lineTo(Math.min(plotRight - 2, p.boxRight), p.rawY);
          ctx.stroke();
          ctx.restore();
        }

        if (p.isEntry) {
          ctx.fillStyle = isDark ? 'rgba(0,0,0,0.34)' : 'rgba(15,23,42,0.16)';
          drawRoundRect(ctx, p.x, p.y + 1.5, p.w, p.h, 9.5);
          ctx.fill();
        }
        ctx.fillStyle = p.bg;
        ctx.strokeStyle = p.border;
        ctx.lineWidth = 1;
        drawRoundRect(ctx, p.x, p.y, p.w, p.h, p.isEntry ? 9.5 : 4.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = p.color;
        ctx.fillText(
          p.label,
          p.x + (p.isEntry ? 7 : 5.5),
          p.y + (p.isEntry ? (isNarrow ? 12.6 : 13.8) : (isNarrow ? 10.6 : 11.2)),
        );

        if (p.isEntry) {
          nextHitboxes.push({
            x: p.x - 6, y: p.y - 6, w: p.w + 12, h: p.h + 12,
            signal: activeSig,
          });
        }
      }
    }

    // 4c. Subtle Historical Trade Map Trails for all OTHER visible signals
    if (ov.signals) {
      const allSorted = sortedSignalsRef.current.length > 0 ? sortedSignalsRef.current : snap.signals;
      for (let i = 0; i < allSorted.length; i++) {
        const sig = allSorted[i];
        if (activeSig && sig.id === activeSig.id && !hideStaleActive) continue;
        const outcome = outcomeBySignalId.get(sig.id);
        if (!outcome) continue;
        const entryIdx = Math.max(0, Math.min(snap.candles.length - 1, sig.barIndex));
        const exitIdx = Math.max(entryIdx, Math.min(snap.candles.length - 1, outcome.exitBarIdx));
        if (entryIdx > maxIdx || exitIdx < minIdx) continue;

        const x1Raw = barToX(entryIdx, sig.time);
        const x2Raw = barToX(exitIdx, outcome.exitTime);
        const y1 = series.priceToCoordinate(sig.entry);
        const y2 = series.priceToCoordinate(outcome.exitPrice);
        if (x1Raw === null || x2Raw === null || y1 === null || y2 === null) continue;

        const trailColor = outcome.isClosed
          ? outcome.netR > 0
            ? bullColor
            : outcome.exitReason === 'BE'
              ? (isDark ? '#94A3B8' : '#64748B')
              : bearColor
          : goldColor;

        ctx.save();
        ctx.strokeStyle = trailColor;
        ctx.globalAlpha = 0.34;
        ctx.lineWidth = 1.15;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(Math.max(0, Math.min(plotRight, x1Raw)), Math.max(plotTop, Math.min(plotBottom, y1)));
        ctx.lineTo(Math.max(0, Math.min(plotRight, x2Raw)), Math.max(plotTop, Math.min(plotBottom, y2)));
        ctx.stroke();
        ctx.setLineDash([]);
        if (outcome.isClosed && x2Raw >= 2 && x2Raw <= plotRight - 2 && y2 >= plotTop + 2 && y2 <= plotBottom - 2) {
          ctx.globalAlpha = 0.82;
          ctx.fillStyle = trailColor;
          ctx.beginPath();
          ctx.arc(x2Raw, y2, 3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // 5. Recent Structure Break Labels (up to 5 in SMC full mode, 3 in clean mode)
    if (ov.zones) {
      let drawnBreaks = 0;
      const breakCap = isNarrow ? (ov.smcFull ? 3 : 2) : (ov.smcFull ? 5 : 3);
      ctx.font = '700 8.5px "IBM Plex Mono", monospace';
      for (let i = snap.breaks.length - 1; i >= 0 && drawnBreaks < breakCap; i--) {
        const br = snap.breaks[i];
        if (br.index < minIdx || br.index > maxIdx) continue;
        const x = timeScale.timeToCoordinate(br.time as UTCTimestamp);
        const y = series.priceToCoordinate(br.price);
        if (x === null || y === null || y < plotTop + 14 || y > plotBottom - 14) continue;
        const isBull = br.direction === 'BULLISH';
        const lbl = br.kind === 'CHoCH' ? (isBull ? '↗ CHoCH' : '↘ CHoCH') : (isBull ? '↑ BOS' : '↓ BOS');
        const tw = ctx.measureText(lbl).width + 10;
        const bx = Math.max(4, Math.min(Math.max(4, plotRight - tw - 4), x - tw / 2));
        const placed = grid.tryPlaceExact({ x: bx, y: y - 7.5, w: tw, h: 15 });
        if (!placed) continue;
        drawnBreaks++;
        ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.9)' : 'rgba(253, 252, 250, 0.92)';
        ctx.strokeStyle = isBull
          ? (isDark ? 'rgba(16, 185, 129, 0.38)' : 'rgba(14, 143, 100, 0.32)')
          : (isDark ? 'rgba(239, 68, 68, 0.38)' : 'rgba(201, 50, 50, 0.32)');
        ctx.lineWidth = 0.85;
        drawRoundRect(ctx, placed.x, placed.y, placed.w, placed.h, 4.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isBull
          ? (isDark ? 'rgba(52, 211, 153, 0.95)' : 'rgba(14, 143, 100, 0.95)')
          : (isDark ? 'rgba(248, 113, 113, 0.95)' : 'rgba(201, 50, 50, 0.95)');
        ctx.fillText(lbl, placed.x + 5, placed.y + 10.5);
        nextAnnotationHitboxes.push({
          x: placed.x - 8, y: placed.y - 8, w: placed.w + 16, h: placed.h + 16,
          info: {
            code: br.kind, price: br.price, tone: isBull ? 'bull' : 'bear',
            titleAr:
              br.kind === 'CHoCH'
                ? isBull ? 'تغيّر طابع صاعد (↗ CHoCH)' : 'تغيّر طابع هابط (↘ CHoCH)'
                : isBull ? 'كسر هيكل صاعد (↑ BOS)' : 'كسر هيكل هابط (↓ BOS)',
            titleEn:
              br.kind === 'CHoCH'
                ? isBull ? 'Bullish Change of Character (CHoCH)' : 'Bearish Change of Character (CHoCH)'
                : isBull ? 'Bullish Break of Structure (BOS)' : 'Bearish Break of Structure (BOS)',
            summaryAr:
              br.kind === 'CHoCH'
                ? isBull
                  ? 'أول كسر فعلي لقمة داخل اتجاه هابط؛ إشارة مبكرة على احتمال تحوّل الهيكل لصاعد ودخول سيولة شرائية.'
                  : 'أول كسر فعلي لقاع داخل اتجاه صاعد؛ إشارة مبكرة على ضعف المشترين واحتمال انعكاس هابط.'
                : isBull
                  ? 'إغلاق فوق قمة هيكلية مؤكدة يؤكد استمرار الزخم الصاعد الحالي.'
                  : 'إغلاق أسفل قاع هيكلي مؤكد يؤكد استمرار الضغط البيعي والاتجاه الهابط.',
            summaryEn:
              br.kind === 'CHoCH'
                ? isBull
                  ? 'First break of a swing high inside a downtrend — an early structural warning of bullish reversal.'
                  : 'First break of a swing low inside an uptrend — an early warning of weakening buyers and possible drop.'
                : isBull
                  ? 'Break and close above a confirmed swing high confirming bullish trend continuation.'
                  : 'Break and close below a confirmed swing low confirming bearish trend continuation.',
          },
        });
      }

      // 5b. Institutional Reference Levels (PDH/PDL & PWH/PWL) — whisper-thin collision-checked lines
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
          const tw = ctx.measureText(lbl).width + 10;
          const placed = grid.tryPlaceExact({ x: lineStart + 6, y: y - 16, w: tw, h: 14 });
          if (placed) {
            ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.88)' : 'rgba(253, 252, 250, 0.92)';
            ctx.strokeStyle = row.stroke;
            ctx.lineWidth = 0.8;
            drawRoundRect(ctx, placed.x, placed.y, placed.w, placed.h, 4);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = row.text;
            ctx.fillText(lbl, placed.x + 5, placed.y + 10);
            const isHigh = row.label === 'PWH' || row.label === 'PDH';
            const isWeekly = row.label === 'PWH' || row.label === 'PWL';
            nextAnnotationHitboxes.push({
              x: placed.x - 6, y: placed.y - 6, w: placed.w + 12, h: placed.h + 14,
              info: {
                code: row.label, price: row.price,
                tone: isWeekly ? 'gold' : isHigh ? 'bear' : 'bull',
                titleAr:
                  row.label === 'PWH' ? 'قمة الأسبوع السابق (PWH)'
                  : row.label === 'PWL' ? 'قاع الأسبوع السابق (PWL)'
                  : row.label === 'PDH' ? 'قمة اليوم السابق (PDH)'
                  : 'قاع اليوم السابق (PDL)',
                titleEn:
                  row.label === 'PWH' ? 'Previous Week High (PWH)'
                  : row.label === 'PWL' ? 'Previous Week Low (PWL)'
                  : row.label === 'PDH' ? 'Previous Day High (PDH)'
                  : 'Previous Day Low (PDL)',
                summaryAr: isHigh
                  ? 'مستوى سيولة مؤسساتي تتكدس فوقه أوامر وقف البيع. كسره والإغلاق دونه يُعد سحب سيولة قوي ومهيّئ للانعكاس الهابط.'
                  : 'مستوى سيولة مؤسساتي تتجمع تحته أوامر وقف الشراء. كسره والارتداد فوقه يُعد سحب سيولة داعم للانعكاس الصاعد.',
                summaryEn: isHigh
                  ? 'Institutional buy-side liquidity pool. A wick sweep and reclaim back below frequently triggers bearish reversals.'
                  : 'Institutional sell-side liquidity pool. A sweep and reclaim back above frequently triggers bullish reversals.',
              },
            });
          }
        }
      }
    }

    // 6. Signal Icons & Alternating Peak-Trough Swing Spine (قاع → قمة → قاع)
    if (ov.signals) {
      const chronoSignals =
        snap.signals.length > 1 && snap.signals[0].barIndex > snap.signals[1].barIndex
          ? [...snap.signals].sort((a, b) => a.barIndex - b.barIndex)
          : snap.signals;

      // 6a. Draw alternating swing trajectory legs (قاع → قمة → قاع) behind badges
      if (chronoSignals.length > 1) {
        ctx.save();
        for (let i = 1; i < chronoSignals.length; i++) {
          const prevSig = chronoSignals[i - 1];
          const curSig = chronoSignals[i];
          if (curSig.barIndex < minIdx - 40 || prevSig.barIndex > maxIdx + 40) continue;
          const prevCandle = snap.candles[prevSig.barIndex];
          const curCandle = snap.candles[curSig.barIndex];
          if (!prevCandle || !curCandle) continue;

          const x1 = barToX(prevSig.barIndex, prevSig.time);
          const x2 = barToX(curSig.barIndex, curSig.time);
          const p1 = prevSig.direction === 'TOP_SHORT' ? prevCandle.high : prevCandle.low;
          const p2 = curSig.direction === 'TOP_SHORT' ? curCandle.high : curCandle.low;
          const y1 = series.priceToCoordinate(p1);
          const y2 = series.priceToCoordinate(p2);
          if (x1 === null || x2 === null || y1 === null || y2 === null) continue;

          const isUpLeg = prevSig.direction === 'BOTTOM_LONG' && curSig.direction === 'TOP_SHORT';
          const isDownLeg = prevSig.direction === 'TOP_SHORT' && curSig.direction === 'BOTTOM_LONG';
          const legColor = isUpLeg ? bullColor : isDownLeg ? bearColor : goldColor;

          // Soft ambient outer swing path
          ctx.beginPath();
          ctx.setLineDash([]);
          ctx.strokeStyle = legColor;
          ctx.globalAlpha = isUpLeg || isDownLeg ? 0.14 : 0.08;
          ctx.lineWidth = 3.4;
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();

          // Crisp structural wave spine connecting قاع ↔ قمة
          ctx.beginPath();
          ctx.setLineDash(isUpLeg || isDownLeg ? [6, 4] : [2, 4]);
          ctx.strokeStyle = legColor;
          ctx.globalAlpha = isUpLeg || isDownLeg ? 0.62 : 0.34;
          ctx.lineWidth = 1.65;
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }

        // Wick vertex anchor dots directly on each turning candle extreme
        ctx.setLineDash([]);
        for (let i = 0; i < chronoSignals.length; i++) {
          const sig = chronoSignals[i];
          if (sig.barIndex < minIdx - 5 || sig.barIndex > maxIdx + 5) continue;
          const c = snap.candles[sig.barIndex];
          if (!c) continue;
          const vx = barToX(sig.barIndex, sig.time);
          const isShort = sig.direction === 'TOP_SHORT';
          const vy = series.priceToCoordinate(isShort ? c.high : c.low);
          if (vx === null || vy === null || vy < plotTop - 4 || vy > plotBottom + 4) continue;
          ctx.globalAlpha = 0.92;
          ctx.beginPath();
          ctx.arc(vx, vy, 3.4, 0, Math.PI * 2);
          ctx.fillStyle = isDark ? '#0B0F19' : '#FFFFFF';
          ctx.fill();
          ctx.lineWidth = 1.8;
          ctx.strokeStyle = isShort ? bearColor : bullColor;
          ctx.stroke();
        }
        ctx.restore();
      }

      const allSorted = sortedSignalsRef.current.length > 0 ? sortedSignalsRef.current : snap.signals;
      const isAr = langRef.current === 'ar';

      for (let i = 0; i < allSorted.length; i++) {
        const sig = allSorted[i];
        if (sig.barIndex < minIdx || sig.barIndex > maxIdx) continue;
        const x = timeScale.timeToCoordinate(sig.time as UTCTimestamp);
        const candle = snap.candles[sig.barIndex];
        if (x === null || !candle) continue;

        const isShort = sig.direction === 'TOP_SHORT';
        const roleLabel = isAr ? (isShort ? 'قمة' : 'قاع') : (isShort ? 'TOP' : 'BOT');
        const isActive = activeSig?.id === sig.id;
        const isHovered = hoveredSignalIdRef.current === sig.id;
        const sigOutcome = outcomeBySignalId.get(sig.id) ?? null;
        const sigIsClosed = Boolean(sigOutcome?.isClosed);
        const anchorY = series.priceToCoordinate(isShort ? candle.high : candle.low);
        if (anchorY === null) continue;

        const radius = isActive || isHovered ? 17 : 15;
        const badgeSize = radius * 2;
        const baseY = isShort ? anchorY - badgeSize - 16 : anchorY + 16;
        const placed = grid.tryPlace(
          { x: x - radius, y: baseY, w: badgeSize, h: badgeSize },
          5,
          isShort ? 34 : -34,
        );
        if (!placed) continue;
        if (placed.y < plotTop + 2 || placed.y + placed.h > plotBottom - 2) continue;

        const cx = placed.x + placed.w / 2;
        const cy = placed.y + placed.h / 2;
        nextHitboxes.push({
          x: placed.x - 10,
          y: placed.y - 10,
          w: placed.w + 20,
          h: placed.h + 20,
          signal: sig,
        });

        ctx.save();
        ctx.globalAlpha = sigIsClosed && !isActive && !isHovered ? 0.84 : 1;

        // Crisp dotted anchor connector when collision avoidance nudged the icon away from its candle wick
        if (Math.abs(cy - anchorY) > radius + 18) {
          ctx.beginPath();
          ctx.setLineDash([2, 3]);
          ctx.strokeStyle = isShort
            ? (isDark ? 'rgba(239, 68, 68, 0.45)' : 'rgba(201, 50, 50, 0.40)')
            : (isDark ? 'rgba(16, 185, 129, 0.45)' : 'rgba(14, 143, 100, 0.40)');
          ctx.lineWidth = 1;
          ctx.moveTo(cx, isShort ? placed.y + placed.h + 6 : placed.y - 6);
          ctx.lineTo(cx, isShort ? anchorY - 4 : anchorY + 4);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Zero-cost soft double outer halo rings (instant visual pop, no CPU-heavy shadowBlur)
        const haloColor = isShort
          ? (isDark ? 'rgba(239, 68, 68, 0.16)' : 'rgba(201, 50, 50, 0.13)')
          : (isDark ? 'rgba(16, 185, 129, 0.16)' : 'rgba(14, 143, 100, 0.13)');
        ctx.beginPath();
        ctx.arc(cx, cy, radius + 4.5, 0, Math.PI * 2);
        ctx.fillStyle = haloColor;
        ctx.fill();

        if (isActive || isHovered) {
          ctx.beginPath();
          ctx.arc(cx, cy, radius + 9, 0, Math.PI * 2);
          ctx.fillStyle = isShort
            ? (isDark ? 'rgba(239, 68, 68, 0.11)' : 'rgba(201, 50, 50, 0.08)')
            : (isDark ? 'rgba(16, 185, 129, 0.11)' : 'rgba(14, 143, 100, 0.08)');
          ctx.fill();
        }

        // Crisp pointer arrow toward exact candle wick
        ctx.beginPath();
        if (isShort) {
          ctx.moveTo(cx - 5.5, placed.y + placed.h - 2.5);
          ctx.lineTo(cx + 5.5, placed.y + placed.h - 2.5);
          ctx.lineTo(cx, placed.y + placed.h + 7.5);
        } else {
          ctx.moveTo(cx - 5.5, placed.y + 2.5);
          ctx.lineTo(cx + 5.5, placed.y + 2.5);
          ctx.lineTo(cx, placed.y - 7.5);
        }
        ctx.closePath();
        ctx.fillStyle = isShort ? (isDark ? '#DC2626' : '#C93232') : (isDark ? '#059669' : '#0E8F64');
        ctx.fill();

        // Zero-cost crisp elevation disc
        ctx.beginPath();
        ctx.arc(cx, cy + 2, radius + 0.6, 0, Math.PI * 2);
        ctx.fillStyle = isDark ? 'rgba(0, 0, 0, 0.38)' : 'rgba(15, 23, 42, 0.20)';
        ctx.fill();

        // Outer gleaming rim (gold when active/hovered, crisp surface halo otherwise)
        if (isActive || isHovered) {
          ctx.beginPath();
          ctx.arc(cx, cy, radius + 1.8, 0, Math.PI * 2);
          ctx.lineWidth = 2.1;
          ctx.strokeStyle = goldColor;
          ctx.stroke();
        }

        // Main circular jewel body (muted slate tint for closed losing trades so it never looks like an active buy/sell)
        const isClosedLoss = Boolean(sigIsClosed && sigOutcome && sigOutcome.exitReason !== 'BE' && sigOutcome.netR <= 0);
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fillStyle = isClosedLoss
          ? (isDark ? '#475569' : '#64748B')
          : isShort
            ? (isDark ? '#DC2626' : '#C93232')
            : (isDark ? '#059669' : '#0B8F63');
        ctx.fill();

        // Subtle lower depth crescent for glass-jewel dimension (zero allocation)
        ctx.beginPath();
        ctx.arc(cx, cy + radius * 0.16, radius * 0.84, Math.PI * 0.14, Math.PI * 0.86);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
        ctx.fill();

        // Crisp upper specular highlight arc for glass-jewel sheen
        ctx.beginPath();
        ctx.arc(cx, cy - radius * 0.2, radius * 0.72, Math.PI * 1.1, Math.PI * 1.9);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.fill();

        // Crisp white inner rim ring
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.78)' : 'rgba(255, 255, 255, 0.94)';
        ctx.stroke();

        // Bold vector pattern icon glyph
        drawPatternGlyph(ctx, sig.pattern, cx, cy, radius * 0.78, '#FFFFFF');

        // Crisp corner grade chip (A+, A, B, C)
        ctx.font = '800 8px "IBM Plex Mono", monospace';
        const gw = Math.max(14, ctx.measureText(sig.grade).width + 6.5);
        const gh = 12.5;
        const gx = placed.x + placed.w - gw + 6;
        const gy = placed.y - 4.5;
        ctx.fillStyle = isDark ? '#0B0F19' : '#1B1915';
        ctx.strokeStyle = isActive || isHovered ? goldColor : 'rgba(255, 255, 255, 0.82)';
        ctx.lineWidth = 1;
        drawRoundRect(ctx, gx, gy, gw, gh, 4.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = sig.grade.startsWith('A') ? '#FDE68A' : '#F8FAFC';
        ctx.fillText(sig.grade, gx + (gw - ctx.measureText(sig.grade).width) / 2, gy + 9);

        // High-contrast outcome status dot (bottom-left)
        const dotX = placed.x + 2.5;
        const dotY = placed.y + placed.h - 2.5;
        ctx.beginPath();
        ctx.arc(dotX, dotY, 4.2, 0, Math.PI * 2);
        ctx.fillStyle = sigIsClosed && sigOutcome
          ? (sigOutcome.netR > 0 ? '#10B981' : sigOutcome.exitReason === 'BE' ? '#94A3B8' : '#EF4444')
          : '#F59E0B';
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = isDark ? '#0B0F19' : '#FFFFFF';
        ctx.stroke();

        ctx.restore();

        // High-contrast BUY / SELL confirmation pill attached cleanly to every signal icon
        const actionTag = isShort ? '▼ SELL' : '▲ BUY';
        if (!isActive) {
          const outcomeTxt = sigOutcome
            ? (() => {
                const rSign = sigOutcome.netR >= 0 ? '+' : '';
                return sigOutcome.isClosed
                  ? `${sigOutcome.statusTag} ${rSign}${sigOutcome.netR.toFixed(1)}R`
                  : `LIVE ${rSign}${sigOutcome.netR.toFixed(1)}R`;
              })()
            : '';
          const chipTxt = outcomeTxt ? `${actionTag} · ${outcomeTxt}` : `${actionTag} · ${roleLabel}`;
          ctx.font = '800 8.5px "IBM Plex Mono", "IBM Plex Sans Arabic", sans-serif';
          const cw = ctx.measureText(chipTxt).width + 11;
          const ch = 15;
          const cRect = grid.tryPlaceExact({
            x: cx - cw / 2,
            y: isShort ? placed.y - ch - 6 : placed.y + placed.h + 8,
            w: cw,
            h: ch,
          });
          if (cRect && cRect.y >= plotTop + 2 && cRect.y + cRect.h <= plotBottom - 2) {
            ctx.fillStyle = isShort
              ? (isDark ? 'rgba(185, 28, 28, 0.94)' : '#C93232')
              : (isDark ? 'rgba(5, 150, 105, 0.94)' : '#0E8F64');
            ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.28)' : 'rgba(255, 255, 255, 0.85)';
            ctx.lineWidth = 0.95;
            drawRoundRect(ctx, cRect.x, cRect.y, cRect.w, cRect.h, 4.5);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#FFFFFF';
            ctx.fillText(chipTxt, cRect.x + 5.5, cRect.y + 10.5);
            nextHitboxes.push({
              x: cRect.x - 5, y: cRect.y - 5, w: cRect.w + 10, h: cRect.h + 10,
              signal: sig,
            });
          }
        }

        // Bold confirmed BUY / SELL badge + compact semantic confirmation tag on active signal
        if (isActive && !inspectedSignalIdRef.current) {
          const hasDiv = sig.factors.some((f) => f.key === 'rsiDivergence' && f.active);
          const hasCvd = sig.factors.some((f) => f.key === 'cvdDivergence' && f.active);
          const baseTag = hasDiv ? (isShort ? 'DIV−' : 'DIV+') : hasCvd ? 'ABS' : 'SWP';
          const rawSubTag = sig.ifca
            ? sig.ifca.verdict === 'SCAR_VETO'
              ? `${baseTag} · SCAR✕`
              : sig.ifca.verdict === 'DEFENDER_SURVIVES'
                ? `${baseTag} · HOLD`
                : `${baseTag} · IFCA ${sig.ifca.margin >= 0 ? '+' : ''}${Math.round(sig.ifca.margin)}`
            : baseTag;

          // Primary solid BUY / SELL confirmation badge (fast layered glow halo instead of heavy GPU shadowBlur)
          const primaryTxt = `${actionTag} · ${Math.round(sig.posterior)}%`;
          ctx.font = '800 9.5px "IBM Plex Mono", sans-serif';
          const pw = measureTextCached(ctx, primaryTxt) + 14;
          const ph = 18;
          const pRect = grid.tryPlace(
            { x: cx - pw / 2, y: isShort ? placed.y - ph - 6 : placed.y + placed.h + 8, w: pw, h: ph },
            3,
            isShort ? 19 : -19,
          );
          if (pRect && pRect.y >= plotTop + 2 && pRect.y + pRect.h <= plotBottom - 2) {
            ctx.fillStyle = isShort ? 'rgba(239, 68, 68, 0.22)' : 'rgba(16, 185, 129, 0.22)';
            drawRoundRect(ctx, pRect.x - 2.5, pRect.y - 2.5, pRect.w + 5, pRect.h + 5, 7);
            ctx.fill();
            ctx.fillStyle = isShort
              ? (isDark ? '#DC2626' : '#C93232')
              : (isDark ? '#059669' : '#0E8F64');
            ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.42)' : '#FFFFFF';
            ctx.lineWidth = 1.1;
            drawRoundRect(ctx, pRect.x, pRect.y, pRect.w, pRect.h, 5);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#FFFFFF';
            ctx.fillText(primaryTxt, pRect.x + 7, pRect.y + 12.2);
            nextHitboxes.push({
              x: pRect.x - 6, y: pRect.y - 6, w: pRect.w + 12, h: pRect.h + 12,
              signal: sig,
            });
          }

          // Secondary cream-gold semantic confirmation pill
          const subTag = `${roleLabel} · ${rawSubTag}`;
          ctx.font = '700 8px "IBM Plex Mono", "IBM Plex Sans Arabic", sans-serif';
          const sw = measureTextCached(ctx, `◆ ${subTag}`) + 11;
          const subRect = grid.tryPlace(
            {
              x: cx - sw / 2,
              y: isShort
                ? (pRect ? pRect.y - 18 : placed.y - 22)
                : (pRect ? pRect.y + pRect.h + 5 : placed.y + placed.h + 10),
              w: sw,
              h: 14,
            },
            3,
            isShort ? 16 : -16,
          );
          if (subRect && subRect.y >= plotTop && subRect.y + subRect.h <= plotBottom) {
            ctx.fillStyle = badgeGoldBg;
            ctx.strokeStyle = badgeGoldBorder;
            ctx.lineWidth = 0.9;
            drawRoundRect(ctx, subRect.x, subRect.y, subRect.w, subRect.h, 4.5);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = goldColor;
            ctx.fillText(`◆ ${subTag}`, subRect.x + 5.5, subRect.y + 10);
            nextHitboxes.push({
              x: subRect.x - 6, y: subRect.y - 6, w: subRect.w + 12, h: subRect.h + 12,
              signal: sig,
            });
          }
        }
      }
    }
    signalHitboxesRef.current = nextHitboxes;
    annotationHitboxesRef.current = nextAnnotationHitboxes;

    ctx.restore();
  };

  // Dedicated lightweight Sniper Expert reticle renderer (runs independently from heavy SMC canvas)
  const drawSniperOverlay = (nowMs: number, staticLock = false) => {
    const canvas = sniperCanvasRef.current;
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const snap = snapshotRef.current;
    const container = containerRef.current;
    const sniper = snap?.sniper ?? null;
    const mp = showMarketPathRef.current ? marketPathRef.current : null;
    const hasSniperToDraw = Boolean(overlaysRef.current.sniper && sniper && snap && snap.candles.length > 0);
    const hasPathToDraw = Boolean(mp && snap && snap.candles.length >= 30);
    const hasManipToDraw = Boolean(overlaysRef.current.zones && manipulationRef.current.latestActive);

    if (!canvas || !chart || !series || !snap || !container || (!hasSniperToDraw && !hasPathToDraw && !hasManipToDraw)) {
      sniperHitboxesRef.current = [];
      if (canvas && !sniperCanvasClearedRef.current) {
        const c = canvas.getContext('2d');
        c?.clearRect(0, 0, canvas.width, canvas.height);
        sniperCanvasClearedRef.current = true;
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

    sniperCanvasClearedRef.current = false;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    const timeScale = chart.timeScale();
    const plotRight = cssWidth - 76;
    const plotTop = 12;
    const plotBottom = cssHeight - 28;
    const isDark = themeRef.current === 'dark';
    const isAr = langRef.current === 'ar';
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

    const drawManipulationZoneLayer = (ctx2: CanvasRenderingContext2D) => {
      const activeManip = manipulationRef.current.latestActive;
      if (!activeManip || !overlaysRef.current.zones) return;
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
      ctx2.save();
      ctx2.globalAlpha = isDark ? 0.12 : 0.09;
      ctx2.fillStyle = mColor;
      ctx2.fillRect(mx, yTop, zoneW, zoneH);
      ctx2.globalAlpha = 0.58;
      ctx2.strokeStyle = mColor;
      ctx2.setLineDash([3, 2.5]);
      ctx2.lineWidth = 0.9;
      ctx2.strokeRect(mx, yTop, zoneW, zoneH);
      ctx2.setLineDash([]);

      const labelText = isAr ? activeManip.labelAr : activeManip.labelEn;
      const shortTag = `${labelText} · ${activeManip.evidenceScore}`;
      ctx2.font = isAr
        ? '600 9px "IBM Plex Sans Arabic", "IBM Plex Mono", sans-serif'
        : '600 8.5px "IBM Plex Mono", sans-serif';
      const tw = ctx2.measureText(shortTag).width + 10;
      const lx = Math.max(4, Math.min(plotRight - tw - 4, mx));
      const ly =
        activeManip.direction === 'BEARISH'
          ? Math.max(plotTop + 2, yTop - 16)
          : Math.min(plotBottom - 16, yBot + 4);
      ctx2.globalAlpha = 0.92;
      ctx2.fillStyle = isDark ? 'rgba(18, 16, 13, 0.88)' : 'rgba(252, 250, 246, 0.94)';
      drawRoundRect(ctx2, lx, ly, tw, 13, 3);
      ctx2.fill();
      ctx2.stroke();
      ctx2.fillStyle = mColor;
      ctx2.fillText(shortTag, lx + 5, ly + 9.5);
      ctx2.restore();
    };

    const drawMarketPathLayer = (ctx2: CanvasRenderingContext2D) => {
      drawManipulationZoneLayer(ctx2);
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
          pts: mapPts(mp.bullishPath),
          color: bullColor,
          fillSoft: isDark ? 'rgba(16, 185, 129, 0.14)' : 'rgba(14, 143, 100, 0.12)',
          tag: isAr ? 'صعود' : 'BULL',
        },
        {
          pts: mapPts(mp.neutralPath),
          color: goldColor,
          fillSoft: isDark ? 'rgba(245, 196, 81, 0.13)' : 'rgba(155, 112, 32, 0.11)',
          tag: isAr ? 'عرضي' : 'RANGE',
        },
        {
          pts: mapPts(mp.bearishPath),
          color: bearColor,
          fillSoft: isDark ? 'rgba(239, 68, 68, 0.14)' : 'rgba(201, 50, 50, 0.12)',
          tag: isAr ? 'هبوط' : 'BEAR',
        },
      ].filter((s) => s.pts.length >= 2);

      // Compute non-overlapping vertical badge positions for the 3 scenario endpoints
      const badgeItems = scenarios
        .map((s) => {
          const end = s.pts[s.pts.length - 1];
          const preferredY = end.y < anchorY ? end.y - 15 : end.y + 4;
          return { s, end, by: Math.max(plotTop + 2, Math.min(plotBottom - 15, preferredY)) };
        })
        .sort((a, b) => a.by - b.by);

      const minGap = 16;
      for (let i = 1; i < badgeItems.length; i++) {
        if (badgeItems[i].by - badgeItems[i - 1].by < minGap) {
          badgeItems[i].by = badgeItems[i - 1].by + minGap;
        }
      }
      if (badgeItems.length > 0 && badgeItems[badgeItems.length - 1].by > plotBottom - 14) {
        const overflow = badgeItems[badgeItems.length - 1].by - (plotBottom - 14);
        for (const item of badgeItems) {
          item.by = Math.max(plotTop + 2, item.by - overflow);
        }
      }

      for (const { s, end, by } of badgeItems) {
        ctx2.save();
        ctx2.setLineDash([4, 3.5]);
        ctx2.lineWidth = 1.4;
        ctx2.strokeStyle = s.color;
        ctx2.globalAlpha = 0.72;
        ctx2.beginPath();
        ctx2.moveTo(s.pts[0].x, s.pts[0].y);
        for (let i = 1; i < s.pts.length; i++) {
          ctx2.lineTo(s.pts[i].x, s.pts[i].y);
        }
        ctx2.stroke();
        ctx2.setLineDash([]);

        // Waypoint nodes
        ctx2.fillStyle = s.color;
        for (let i = 1; i < s.pts.length; i++) {
          ctx2.beginPath();
          ctx2.arc(s.pts[i].x, s.pts[i].y, i === s.pts.length - 1 ? 2.8 : 1.8, 0, Math.PI * 2);
          ctx2.fill();
        }

        // Terminal analytical scenario badge (non-guaranteed)
        const lbl = `${s.tag}?`;
        ctx2.font = isAr
          ? '700 8.5px "IBM Plex Sans Arabic", "IBM Plex Mono", sans-serif'
          : '700 8px "IBM Plex Mono", sans-serif';
        const lw = ctx2.measureText(lbl).width + 8;
        const bx = Math.max(4, Math.min(plotRight - lw - 2, end.x - lw / 2));
        ctx2.globalAlpha = 0.92;
        ctx2.fillStyle = s.fillSoft;
        ctx2.strokeStyle = s.color;
        ctx2.lineWidth = 0.8;
        drawRoundRect(ctx2, bx, by, lw, 12.5, 3);
        ctx2.fill();
        ctx2.stroke();
        ctx2.fillStyle = s.color;
        ctx2.fillText(lbl, bx + 4, by + 9);
        ctx2.restore();
      }

      // Anchor dot + invalidation ticks
      ctx2.save();
      ctx2.fillStyle = goldColor;
      ctx2.beginPath();
      ctx2.arc(anchorX, anchorY, 2.5, 0, Math.PI * 2);
      ctx2.fill();

      const drawInvTick = (price: number, color: string) => {
        const iy = series.priceToCoordinate(price);
        if (iy === null) return;
        const yNum = Number(iy);
        if (yNum < plotTop || yNum > plotBottom) return;
        ctx2.strokeStyle = color;
        ctx2.setLineDash([2, 2]);
        ctx2.lineWidth = 0.9;
        ctx2.globalAlpha = 0.5;
        ctx2.beginPath();
        ctx2.moveTo(anchorX, yNum);
        ctx2.lineTo(Math.min(plotRight - 4, anchorX + 34), yNum);
        ctx2.stroke();
        ctx2.setLineDash([]);
      };
      drawInvTick(mp.bullishInvalidation, bullColor);
      drawInvTick(mp.bearishInvalidation, bearColor);
      ctx2.restore();
    };

    if (!hasSniperToDraw || !sniper) {
      sniperHitboxesRef.current = [];
      drawMarketPathLayer(ctx);
      return;
    }

    const startXRaw = barToX(sniper.startBarIndex);
    const endXRaw = barToX(sniper.endBarIndex);
    if (startXRaw === null && endXRaw === null) {
      sniperHitboxesRef.current = [];
      return;
    }

    const startX = Math.max(4, Math.min(plotRight - 10, startXRaw ?? 4));
    const endX = Math.max(startX + 12, Math.min(plotRight - 2, endXRaw ?? plotRight - 2));
    const spanX = Math.max(12, endX - startX);

    if (sniperStartMsRef.current === 0) sniperStartMsRef.current = nowMs;
    const elapsedSec = Math.max(0, (nowMs - sniperStartMsRef.current) / 1000);

    // Build target sequence (prefer scanPoints; include activeTarget so reticle locks on best peak/trough)
    const rawSequence: SniperTarget[] = sniper.scanPoints.length > 0
      ? sniper.scanPoints
      : [sniper.topTarget, sniper.bottomTarget].filter((x): x is SniperTarget => Boolean(x));
    const active = sniper.activeTarget ?? rawSequence[rawSequence.length - 1] ?? null;
    if (rawSequence.length === 0 || !active) {
      sniperHitboxesRef.current = [];
      return;
    }

    const pts = rawSequence
      .map((target) => {
        const x = barToX(target.barIndex, target.time);
        const y = series.priceToCoordinate(target.price);
        if (x === null || y === null) return null;
        return { target, x: Number(x), y: Number(y) };
      })
      .filter((p): p is { target: SniperTarget; x: number; y: number } => p !== null);

    if (pts.length === 0) {
      sniperHitboxesRef.current = [];
      return;
    }

    const lastIdx = snap.candles.length - 1;
    const lastCandle = snap.candles[lastIdx];
    const latestSig =
      snap.signals.length > 0
        ? snap.signals.reduce((best, cur) => (cur.time >= best.time ? cur : best), snap.signals[0])
        : null;

    // Track new trade discovery per symbol:interval without triggering on initial mount / TF switch
    const pairKey = `${snap.symbol}:${snap.interval}`;
    const sigPart = latestSig ? latestSig.id : '';
    const lockedPart = active.status === 'LOCKED' ? `${active.time}:${active.direction}` : '';
    const tradeKey = `${pairKey}|${sigPart}|${lockedPart}`;
    const prevKey = sniperSeenTradeKeyRef.current;
    if (!prevKey.startsWith(`${pairKey}|`)) {
      sniperSeenTradeKeyRef.current = tradeKey;
      sniperDiscoveryMsRef.current = 0;
      sniperLastAnchorPosRef.current = null;
    } else if (prevKey !== tradeKey) {
      sniperSeenTradeKeyRef.current = tradeKey;
      sniperDiscoveryMsRef.current = nowMs;
    }

    const discoveryAgeSec = sniperDiscoveryMsRef.current > 0 ? Math.max(0, (nowMs - sniperDiscoveryMsRef.current) / 1000) : Infinity;
    const isGlidingNew = !staticLock && discoveryAgeSec < 0.9;
    const showNewPulse = !staticLock && discoveryAgeSec < 6;

    // Resolve live anchor on the latest candle (stays pinned here unless a brand-new trade triggers a brief lock-in glide)
    const liveAnchorPrice =
      livePriceRef.current ??
      liveTickRef.current?.close ??
      lastCandle.close;
    const lastCandleXRaw = barToX(lastIdx, lastCandle.time);
    const lastCandleYRaw = series.priceToCoordinate(liveAnchorPrice);

    const nextSniperHitboxes: AnnotationHitbox[] = [];
    ctx.save();

    // 1. Subtle scan window frame marking trailing 60 (small TF) or 30 (large TF) candles
    const frameTop = plotTop + (isNarrow ? 44 : 26);
    const frameBot = plotBottom - 6;

    // Left boundary of the Sniper 60/30-bar radar window
    ctx.strokeStyle = isDark ? 'rgba(245, 196, 81, 0.24)' : 'rgba(155, 112, 32, 0.22)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(startX, frameTop);
    ctx.lineTo(startX, frameBot);
    ctx.stroke();
    ctx.setLineDash([]);

    // Top horizontal scan rail linking window start to latest candle
    ctx.strokeStyle = isDark ? 'rgba(245, 196, 81, 0.22)' : 'rgba(155, 112, 32, 0.20)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(startX, frameTop);
    ctx.lineTo(endX, frameTop);
    ctx.stroke();

    // One-shot soft scan beam ONLY while locking onto a newly discovered trade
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

    // Small window bracket corners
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

    // Compact scan window header badge
    const winLabel = isAr ? `قنص · ${sniper.windowBars} شمعة` : `SNIPER · ${sniper.windowBars}B`;
    ctx.font = '700 8.5px "IBM Plex Mono", "IBM Plex Sans Arabic", sans-serif';
    const winW = ctx.measureText(winLabel).width + 12;
    const winH = 15;
    const winX = Math.max(6, Math.min(plotRight - winW - 4, endX - winW));
    const winY = frameTop - winH / 2;
    ctx.fillStyle = isDark ? 'rgba(15, 20, 30, 0.90)' : 'rgba(253, 250, 242, 0.94)';
    ctx.strokeStyle = isDark ? 'rgba(245, 196, 81, 0.48)' : 'rgba(155, 112, 32, 0.42)';
    ctx.lineWidth = 0.85;
    drawRoundRect(ctx, winX, winY, winW, winH, 4.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = goldColor;
    ctx.fillText(winLabel, winX + 6, winY + 10.5);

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

    // 2. Subtle anchor rings + micro BUY/SELL tags on best peak (TOP_SHORT) and best trough (BOTTOM_LONG)
    const signalTimes = new Set<number>(snap.signals.map((s) => s.time));
    const lastScreenX = lastCandleXRaw !== null ? Number(lastCandleXRaw) : null;
    const anchors = [sniper.topTarget, sniper.bottomTarget].filter((x): x is SniperTarget => Boolean(x));
    for (const anc of anchors) {
      const ax = barToX(anc.barIndex, anc.time);
      const ay = series.priceToCoordinate(anc.price);
      if (ax === null || ay === null || ax < -16 || ax > plotRight + 16 || ay < plotTop - 16 || ay > plotBottom + 16) continue;
      const isTop = anc.direction === 'TOP_SHORT';
      const col = isTop ? bearColor : bullColor;
      ctx.save();
      ctx.globalAlpha = 0.68;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.arc(ax, ay, 7.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(ax, ay, 2.2, 0, Math.PI * 2);
      ctx.fill();

      // Add a crisp compact BUY/SELL micro-tag on distinct historical sniper anchor candles
      // (skip if overlapping the last candle reticle or already labeled by a confirmed signal arrow)
      const overlapsLast = lastScreenX !== null && Math.abs(ax - lastScreenX) < 34;
      const hasMarkerHere = overlaysRef.current.signals && signalTimes.has(anc.time);
      if (!overlapsLast && !hasMarkerHere && anc.barIndex < lastIdx) {
        const tag = isTop ? 'SELL' : 'BUY';
        ctx.font = '700 8px "IBM Plex Mono", sans-serif';
        const tw = measureTextCached(ctx, tag) + 8;
        const th = 12.5;
        const tx = Math.max(4, Math.min(plotRight - tw - 4, ax - tw / 2));
        const ty = isTop ? Math.max(frameTop + 2, ay - 22) : Math.min(plotBottom - th - 2, ay + 10);
        ctx.globalAlpha = 0.92;
        ctx.fillStyle = isTop
          ? (isDark ? 'rgba(127, 29, 29, 0.88)' : 'rgba(201, 50, 50, 0.92)')
          : (isDark ? 'rgba(6, 78, 59, 0.88)' : 'rgba(14, 143, 100, 0.92)');
        drawRoundRect(ctx, tx, ty, tw, th, 3);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(tag, tx + 4, ty + 9);
      }
      ctx.restore();
    }

    // 3. Steady reticle locked on the latest candle (only glides briefly when a new trade is discovered)
    const fallbackPt = pts.find((p) => p.target.barIndex === active.barIndex && p.target.direction === active.direction) ?? pts[pts.length - 1];
    const targetX = lastCandleXRaw !== null ? Number(lastCandleXRaw) : fallbackPt.x;
    const targetY = lastCandleYRaw !== null ? Number(lastCandleYRaw) : fallbackPt.y;

    let rx = targetX;
    let ry = targetY;
    const focusTarget: SniperTarget = active;
    // Prefer the most recent signal direction when it is at least as fresh as the sniper candidate
    const effectiveDirection: 'TOP_SHORT' | 'BOTTOM_LONG' =
      latestSig && latestSig.time >= active.time ? latestSig.direction : active.direction;
    const lockIntensity = isGlidingNew ? Math.max(0.35, Math.min(1, discoveryAgeSec / 0.65)) : 1;

    if (isGlidingNew && sniperLastAnchorPosRef.current) {
      const fromPt = sniperLastAnchorPosRef.current;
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

    // Clamp display inside visible plot bounds (avoid clipping behind price scale)
    const inPlot = rx >= -24 && rx <= plotRight + 24 && ry >= plotTop - 24 && ry <= plotBottom + 24;
    if (inPlot) {
      const clampedX = Math.max(18, Math.min(plotRight - 18, rx));
      const clampedY = Math.max(plotTop + 18, Math.min(plotBottom - 18, ry));
      if (!isGlidingNew) {
        sniperLastAnchorPosRef.current = { x: clampedX, y: clampedY };
      }

      const isShort = effectiveDirection === 'TOP_SHORT';
      const retCol = isShort ? bearColor : bullColor;
      const actionWord = isShort ? 'SELL' : 'BUY';
      const pulseSpeed = showNewPulse ? 5.2 : 2.2;
      const pulse = staticLock ? 0.35 : (0.5 + 0.5 * Math.sin(elapsedSec * pulseSpeed));
      const outerR = 13 + pulse * (showNewPulse ? 9.5 : 4.5);
      const boxHalf = 11.5;
      const cornerLen = 4.5;

      // Soft layered glow halo behind crosshair reticle
      ctx.fillStyle = isShort ? 'rgba(239, 68, 68, 0.08)' : 'rgba(16, 185, 129, 0.08)';
      ctx.beginPath();
      ctx.arc(clampedX, clampedY, showNewPulse ? 26 : 21, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isShort ? 'rgba(239, 68, 68, 0.16)' : 'rgba(16, 185, 129, 0.16)';
      ctx.beginPath();
      ctx.arc(clampedX, clampedY, 11.5, 0, Math.PI * 2);
      ctx.fill();

      // Gentle breathing outer lock ring (stronger when a new trade is discovered)
      ctx.save();
      ctx.strokeStyle = retCol;
      ctx.globalAlpha = (1 - pulse * 0.55) * (showNewPulse ? 0.85 : 0.48) * lockIntensity;
      ctx.lineWidth = showNewPulse ? 1.6 : 1.15;
      ctx.beginPath();
      ctx.arc(clampedX, clampedY, outerR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Inner precision ring
      ctx.strokeStyle = isDark ? 'rgba(245, 196, 81, 0.88)' : goldColor;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(clampedX, clampedY, 7.2, 0, Math.PI * 2);
      ctx.stroke();

      // 4 crisp corner sniper brackets [ ]
      ctx.strokeStyle = retCol;
      ctx.lineWidth = 1.7;
      ctx.lineCap = 'square';
      const drawBracket = (sx: number, sy: number) => {
        ctx.beginPath();
        ctx.moveTo(clampedX + sx * (boxHalf - cornerLen), clampedY + sy * boxHalf);
        ctx.lineTo(clampedX + sx * boxHalf, clampedY + sy * boxHalf);
        ctx.lineTo(clampedX + sx * boxHalf, clampedY + sy * (boxHalf - cornerLen));
        ctx.stroke();
      };
      drawBracket(-1, -1);
      drawBracket(1, -1);
      drawBracket(-1, 1);
      drawBracket(1, 1);

      // 4 hairline crosshair ticks
      ctx.strokeStyle = isDark ? '#F8FAFC' : '#1E293B';
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(clampedX - 16, clampedY);
      ctx.lineTo(clampedX - 4.5, clampedY);
      ctx.moveTo(clampedX + 4.5, clampedY);
      ctx.lineTo(clampedX + 16, clampedY);
      ctx.moveTo(clampedX, clampedY - 16);
      ctx.lineTo(clampedX, clampedY - 4.5);
      ctx.moveTo(clampedX, clampedY + 4.5);
      ctx.lineTo(clampedX, clampedY + 16);
      ctx.stroke();

      // Center precision dot
      ctx.fillStyle = retCol;
      ctx.beginPath();
      ctx.arc(clampedX, clampedY, 2.4, 0, Math.PI * 2);
      ctx.fill();

      // High-contrast split BUY/SELL pill anchored neatly on the latest candle reticle
      const arrow = isShort ? '↓' : '↑';
      const newSuffix = showNewPulse ? (isAr ? ' · جديد' : ' · NEW') : '';
      const detailTxt = isNarrow
        ? `${arrow} ${focusTarget.score}${newSuffix}`
        : `${arrow} ${isAr ? (isShort ? 'قمة' : 'قاع') : (isShort ? 'TOP' : 'BOT')} ${focusTarget.score}${
            focusTarget.sweptPrior ? (isAr ? ' · سحب' : ' · SWP') : ''
          }${newSuffix}`;

      ctx.font = '800 8.5px "IBM Plex Mono", sans-serif';
      const actionW = measureTextCached(ctx, actionWord) + 10;
      ctx.font = '700 8.5px "IBM Plex Mono", "IBM Plex Sans Arabic", sans-serif';
      const detailW = measureTextCached(ctx, detailTxt) + 10;
      const bw = actionW + detailW;
      const bh = 18;
      const preferAbove = isShort ? clampedY > frameTop + 36 : clampedY > plotBottom - 44;
      const bx = Math.max(6, Math.min(plotRight - bw - 6, clampedX - bw / 2));
      const by = preferAbove ? clampedY - 32 : clampedY + 17;

      // Outer badge frame
      ctx.fillStyle = isDark ? 'rgba(11, 15, 23, 0.95)' : 'rgba(255, 255, 255, 0.97)';
      ctx.strokeStyle = isShort
        ? (isDark ? 'rgba(239, 68, 68, 0.78)' : 'rgba(201, 50, 50, 0.65)')
        : (isDark ? 'rgba(16, 185, 129, 0.78)' : 'rgba(14, 143, 100, 0.65)');
      ctx.lineWidth = showNewPulse ? 1.3 : 1;
      drawRoundRect(ctx, bx, by, bw, bh, 5);
      ctx.fill();
      ctx.stroke();

      // Solid BUY/SELL chip (drawn cleanly on left side for instant recognition, compatible with older mobile browsers)
      ctx.save();
      drawRoundRect(ctx, bx + 1, by + 1, bw - 2, bh - 2, 4);
      ctx.clip();
      ctx.fillStyle = isShort ? bearColor : bullColor;
      ctx.fillRect(bx + 1, by + 1, actionW - 1, bh - 2);
      ctx.restore();

      ctx.font = '800 8.5px "IBM Plex Mono", sans-serif';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(actionWord, bx + 5.5, by + 12.2);

      ctx.font = '700 8.5px "IBM Plex Mono", "IBM Plex Sans Arabic", sans-serif';
      ctx.fillStyle = retCol;
      ctx.fillText(detailTxt, bx + actionW + 4.5, by + 12.2);

      const info: AnnotationInfo = {
        ...buildInfo(focusTarget),
        tone: isShort ? 'bear' : 'bull',
        titleAr: `${actionWord} · ${focusTarget.labelAr} (${focusTarget.score}/100)`,
        titleEn: `${actionWord} · ${focusTarget.labelEn} (${focusTarget.score}/100)`,
      };
      nextSniperHitboxes.push({
        x: clampedX - 20,
        y: clampedY - 20,
        w: 40,
        h: 40,
        info,
      });
      nextSniperHitboxes.push({
        x: bx - 4,
        y: by - 4,
        w: bw + 8,
        h: bh + 8,
        info,
      });
    }

    sniperHitboxesRef.current = nextSniperHitboxes;
    ctx.restore();
    drawMarketPathLayer(ctx);
  };
  drawSniperLayerRef.current = drawSniperOverlay;

  // Mount main candlestick chart once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: '#FCFAF6' },
        textColor: '#665F54',
        fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
        fontSize: 10.5,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: 'rgba(31, 29, 25, 0.045)', style: LineStyle.Dotted },
        horzLines: { color: 'rgba(31, 29, 25, 0.05)', style: LineStyle.Dotted },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(143, 107, 46, 0.38)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1B1916',
        },
        horzLine: {
          color: 'rgba(143, 107, 46, 0.38)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1B1916',
        },
      },
      rightPriceScale: {
        borderColor: 'rgba(31, 29, 25, 0.1)',
        minimumWidth: 72,
        scaleMargins: { top: 0.12, bottom: 0.12 },
      },
      timeScale: {
        borderColor: 'rgba(31, 29, 25, 0.1)',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 16,
        barSpacing: 7.5,
      },
      localization: {
        locale: 'en-US',
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#0D8A60',
      downColor: '#C52E2E',
      borderVisible: false,
      wickUpColor: '#0D8A60',
      wickDownColor: '#C52E2E',
    });

    const ema21Series = chart.addSeries(LineSeries, {
      color: '#8F6B2E',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const ema50Series = chart.addSeries(LineSeries, {
      color: '#1D7EA8',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const ema200Series = chart.addSeries(LineSeries, {
      color: '#91897B',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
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
      drawSniperLayerRef.current(performance.now());
    });

    chart.subscribeCrosshairMove((param) => {
      const nextIdx = param.time ? (candleTimeToIdxRef.current.get(Number(param.time)) ?? null) : null;
      if (nextIdx === lastHoveredIdxRef.current) return;
      pendingHoverIdxRef.current = nextIdx;
      if (hoverRafRef.current !== null) return;
      hoverRafRef.current = window.requestAnimationFrame(() => {
        hoverRafRef.current = null;
        const val = pendingHoverIdxRef.current;
        if (val !== lastHoveredIdxRef.current) {
          lastHoveredIdxRef.current = val;
          setHoveredIdx(val);
        }
      });
    });

    chart.subscribeClick((param) => {
      const snap = snapshotRef.current;
      if (!snap) return;

      // 1) Check exact pixel hit on signal icons / S1/B1 entry pill first (works on mobile & desktop!)
      if (param.point) {
        const sBoxes = signalHitboxesRef.current;
        for (let i = sBoxes.length - 1; i >= 0; i--) {
          const b = sBoxes[i];
          if (param.point.x >= b.x && param.point.x <= b.x + b.w && param.point.y >= b.y && param.point.y <= b.y + b.h) {
            lastTapHandledMsRef.current = performance.now();
            skipNextFocusRef.current = true;
            setInspectedAnnotation(null);
            setInspectedSignalId(b.signal.id);
            onSelectSignalRef.current(b.signal);
            return;
          }
        }
      }

      // 2) Check clicking directly on a signal candle column
      if (param.time) {
        const t = Number(param.time);
        const sig = snap.signals.find((s) => s.time === t);
        if (sig) {
          lastTapHandledMsRef.current = performance.now();
          skipNextFocusRef.current = true;
          setInspectedAnnotation(null);
          setInspectedSignalId(sig.id);
          onSelectSignalRef.current(sig);
          return;
        }
      }

      // 3) Check structural label hit (CHoCH / BOS / OB / PDH / PDL / PWH / PWL / ASH / ASL / EQ / SUP / DEM)
      if (param.point) {
        const aBoxes = annotationHitboxesRef.current;
        for (let i = aBoxes.length - 1; i >= 0; i--) {
          const b = aBoxes[i];
          if (param.point.x >= b.x && param.point.x <= b.x + b.w && param.point.y >= b.y && param.point.y <= b.y + b.h) {
            lastTapHandledMsRef.current = performance.now();
            setInspectedSignalId(null);
            setInspectedAnnotation(b.info);
            return;
          }
        }
      }

      // 4) Otherwise dismiss open card on background click
      if (performance.now() - lastTapHandledMsRef.current > 260) {
        if (inspectedSignalIdRef.current) setInspectedSignalId(null);
        if (inspectedAnnotationRef.current) setInspectedAnnotation(null);
      }
    });

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      chart.applyOptions({
        width: Math.max(200, Math.floor(entry.contentRect.width)),
        height: Math.max(200, Math.floor(entry.contentRect.height)),
      });
      scheduleOverlayDraw();
      drawSniperLayerRef.current(performance.now());
    });
    ro.observe(container);

    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      if (sniperRafRef.current !== null) window.cancelAnimationFrame(sniperRafRef.current);
      if (hoverRafRef.current !== null) window.cancelAnimationFrame(hoverRafRef.current);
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
        background: { type: ColorType.Solid, color: isDark ? '#090D14' : '#FCFAF6' },
        textColor: isDark ? '#8A99B2' : '#665F54',
      },
      grid: {
        vertLines: {
          color: isDark ? 'rgba(148, 163, 184, 0.045)' : 'rgba(31, 29, 25, 0.045)',
          style: LineStyle.Dotted,
        },
        horzLines: {
          color: isDark ? 'rgba(148, 163, 184, 0.05)' : 'rgba(31, 29, 25, 0.05)',
          style: LineStyle.Dotted,
        },
      },
      crosshair: {
        vertLine: {
          color: isDark ? 'rgba(214, 165, 72, 0.36)' : 'rgba(143, 107, 46, 0.38)',
          labelBackgroundColor: isDark ? '#1A2333' : '#1B1916',
        },
        horzLine: {
          color: isDark ? 'rgba(214, 165, 72, 0.36)' : 'rgba(143, 107, 46, 0.38)',
          labelBackgroundColor: isDark ? '#1A2333' : '#1B1916',
        },
      },
      rightPriceScale: {
        borderColor: isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(31, 29, 25, 0.1)',
      },
      timeScale: {
        borderColor: isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(31, 29, 25, 0.1)',
        visible: true,
      },
    });
    candleS?.applyOptions({
      upColor: isDark ? '#10B981' : '#0D8A60',
      downColor: isDark ? '#F04E4E' : '#C52E2E',
      wickUpColor: isDark ? '#10B981' : '#0D8A60',
      wickDownColor: isDark ? '#F04E4E' : '#C52E2E',
    });
    ema21S?.applyOptions({ color: isDark ? '#D6A548' : '#8F6B2E' });
    ema50S?.applyOptions({ color: isDark ? '#38BDF8' : '#1D7EA8' });
    scheduleOverlayDraw();
  }, [theme]);

  // 1) Upload candle/EMA/CVD series data ONLY when candles or indicator toggles actually change
  useEffect(() => {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const ema21S = ema21Ref.current;
    const ema50S = ema50Ref.current;
    const ema200S = ema200Ref.current;
    const deltaS = deltaSeriesRef.current;
    if (!chart || !series || !ema21S || !ema50S || !ema200S || !deltaS || !snapshot) return;

    const candlesChanged = lastDataCandlesRef.current !== snapshot.candles;
    const cvdChanged = lastDataCvdRef.current !== overlays.cvd || lastDataThemeRef.current !== theme;
    const emaChanged = lastDataEmaRef.current !== overlays.ema;

    if (candlesChanged || cvdChanged) {
      chart.priceScale('right').applyOptions({
        scaleMargins: {
          top: 0.08,
          bottom: overlays.cvd ? 0.2 : 0.08,
        },
      });
    }

    if (candlesChanged) {
      const timeMap = new Map<number, number>();
      const data = new Array<{ time: UTCTimestamp; open: number; high: number; low: number; close: number }>(
        snapshot.candles.length,
      );
      for (let i = 0; i < snapshot.candles.length; i++) {
        const c = snapshot.candles[i];
        timeMap.set(c.time, i);
        data[i] = {
          time: c.time as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        };
      }
      candleTimeToIdxRef.current = timeMap;

      const precision = 2;
      series.applyOptions({
        priceFormat: {
          type: 'price',
          precision,
          minMove: 0.01,
        },
      });
      series.setData(data);

      const pendingLive = liveTickRef.current;
      const lastHist = snapshot.candles[snapshot.candles.length - 1];
      if (
        pendingLive &&
        lastHist &&
        pendingLive.time >= lastHist.time &&
        lastHist.close > 0 &&
        Math.abs(pendingLive.close - lastHist.close) / lastHist.close < 0.05
      ) {
        try {
          series.update({
            time: pendingLive.time as UTCTimestamp,
            open: pendingLive.open,
            high: pendingLive.high,
            low: pendingLive.low,
            close: pendingLive.close,
          });
        } catch {
          // Ignore out-of-order tick
        }
      }
    }

    if (candlesChanged || cvdChanged) {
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
    }

    if (candlesChanged || emaChanged) {
      if (overlays.ema) {
        const e21: Array<{ time: UTCTimestamp; value: number }> = [];
        const e50: Array<{ time: UTCTimestamp; value: number }> = [];
        const e200: Array<{ time: UTCTimestamp; value: number }> = [];
        for (let i = 0; i < snapshot.candles.length; i++) {
          const t = snapshot.candles[i].time as UTCTimestamp;
          const v21 = snapshot.ema21[i];
          const v50 = snapshot.ema50[i];
          const v200 = snapshot.ema200[i];
          if (v21 !== null) e21.push({ time: t, value: v21 });
          if (v50 !== null) e50.push({ time: t, value: v50 });
          if (v200 !== null) e200.push({ time: t, value: v200 });
        }
        ema21S.setData(e21);
        ema50S.setData(e50);
        ema200S.setData(e200);
      } else {
        ema21S.setData([]);
        ema50S.setData([]);
        ema200S.setData([]);
      }
    }

    lastDataCandlesRef.current = snapshot.candles;
    lastDataCvdRef.current = overlays.cvd;
    lastDataEmaRef.current = overlays.ema;
    lastDataThemeRef.current = theme;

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
  }, [snapshot?.candles, snapshot?.symbol, snapshot?.interval, overlays.cvd, overlays.ema, theme]);

  // 2) Update markers & cache posterior-sorted signals only when signals, toggle, selectedSignal, or theme change
  useEffect(() => {
    const markersApi = markersRef.current;
    if (!markersApi || !snapshot) return;
    sortedSignalsRef.current = [...snapshot.signals].sort((a, b) => b.posterior - a.posterior);
    if (overlays.signals) {
      const sortedMarkers: SeriesMarker<Time>[] = [...snapshot.signals]
        .sort((a, b) => a.time - b.time)
        .map((s) => ({
          time: s.time as UTCTimestamp,
          position: s.direction === 'TOP_SHORT' ? 'aboveBar' : 'belowBar',
          color: s.direction === 'TOP_SHORT' ? (theme === 'dark' ? '#EF4444' : '#C93232') : (theme === 'dark' ? '#10B981' : '#0E8F64'),
          shape: s.direction === 'TOP_SHORT' ? 'arrowDown' : 'arrowUp',
          text: s.direction === 'TOP_SHORT' ? 'SELL' : 'BUY',
          size: selectedSignal?.id === s.id ? 1.3 : 1.0,
        }));
      markersApi.setMarkers(sortedMarkers);
    } else {
      markersApi.setMarkers([]);
    }
  }, [snapshot?.signals, overlays.signals, selectedSignal?.id, theme]);

  // 3) Cheap canvas overlay redraw for structural/selection state updates
  useEffect(() => {
    scheduleOverlayDraw();
    drawSniperLayerRef.current(performance.now());
  }, [overlays, selectedSignal, trades, isExplicitSelection, lang, theme, riskUsd, engineMode]);

  // 3b) Lightweight ~24fps animation loop exclusively for the Sniper Expert reticle overlay
  useEffect(() => {
    if (sniperRafRef.current !== null) {
      window.cancelAnimationFrame(sniperRafRef.current);
      sniperRafRef.current = null;
    }

    const active = Boolean(overlays.sniper && snapshot?.sniper);
    if (!active) {
      drawSniperLayerRef.current(performance.now(), true);
      return;
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      drawSniperLayerRef.current(performance.now(), true);
      return;
    }

    let cancelled = false;
    sniperLastFrameRef.current = 0;
    sniperStartMsRef.current = 0;

    const tick = (now: number) => {
      if (cancelled) return;
      if (document.visibilityState === 'visible' && now - sniperLastFrameRef.current >= 55) {
        sniperLastFrameRef.current = now;
        drawSniperLayerRef.current(now, false);
      }
      sniperRafRef.current = window.requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        sniperLastFrameRef.current = 0;
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    sniperRafRef.current = window.requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (sniperRafRef.current !== null) {
        window.cancelAnimationFrame(sniperRafRef.current);
        sniperRafRef.current = null;
      }
    };
  }, [overlays.sniper, snapshot?.sniper, snapshot?.symbol, snapshot?.interval, theme, lang]);

  // Only redraw overlay on livePrice ticks if an OPEN trade trajectory / live R mark needs updating
  useEffect(() => {
    if (hasOpenSignalRef.current) {
      scheduleOverlayDraw();
    }
  }, [livePrice]);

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

  // Focus chart on clicked signal (skip jumping when user tapped an icon already visible on chart)
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !snapshot || !focusSignalTime) return;
    if (skipNextFocusRef.current) {
      skipNextFocusRef.current = false;
      return;
    }
    const idx = candleTimeToIdxRef.current.get(focusSignalTime) ?? snapshot.candles.findIndex((c) => c.time === focusSignalTime);
    if (idx >= 0) {
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, idx - 48),
        to: Math.min(snapshot.candles.length + 12, idx + 42),
      });
      scheduleOverlayDraw();
    }
  }, [focusSignalTime, snapshot]);

  // Zero-render 60 FPS imperative candlestick & delta stream directly from WebSocket feed
  useEffect(() => {
    const pushTickToSeries = (tick: Candle) => {
      liveTickRef.current = tick;
      const series = candleSeriesRef.current;
      const deltaS = deltaSeriesRef.current;
      const snap = snapshotRef.current;
      if (!series || !snap || snap.candles.length === 0) return;
      const lastHistTime = snap.candles[snap.candles.length - 1].time;
      if (tick.time < lastHistTime) return;
      try {
        series.update({
          time: tick.time as UTCTimestamp,
          open: tick.open,
          high: tick.high,
          low: tick.low,
          close: tick.close,
        });
        if (overlaysRef.current.cvd && deltaS) {
          const span = tick.high - tick.low;
          const clv = span > 0 ? ((tick.close - tick.low) - (tick.high - tick.close)) / span : 0;
          const val = tick.volume * clv;
          deltaS.update({
            time: tick.time as UTCTimestamp,
            value: Math.abs(val),
            color: val >= 0
              ? (themeRef.current === 'dark' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(14, 143, 100, 0.24)')
              : (themeRef.current === 'dark' ? 'rgba(239, 68, 68, 0.35)' : 'rgba(201, 50, 50, 0.22)'),
          });
        }
        if (hasOpenSignalRef.current) {
          scheduleOverlayDraw();
        }
      } catch {
        // Ignore out-of-order tick
      }
    };

    if (subscribeLiveTick) {
      return subscribeLiveTick(pushTickToSeries);
    }
    return undefined;
  }, [subscribeLiveTick]);

  // Fallback reactive tick sync if subscribeLiveTick isn't provided
  useEffect(() => {
    if (subscribeLiveTick || !liveTick) return;
    const series = candleSeriesRef.current;
    const deltaS = deltaSeriesRef.current;
    const snap = snapshotRef.current;
    if (!series || !snap || snap.candles.length === 0) return;
    const lastHistTime = snap.candles[snap.candles.length - 1].time;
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
  }, [subscribeLiveTick, liveTick, overlays.cvd, theme]);

  const lastIdx = snapshot && snapshot.candles.length > 0 ? snapshot.candles.length - 1 : null;
  const activeIdx =
    hoveredIdx !== null && snapshot && hoveredIdx < snapshot.candles.length
      ? hoveredIdx
      : lastIdx;
  const baseReadoutCandle: Candle | null =
    activeIdx !== null && snapshot ? snapshot.candles[activeIdx] : null;
  const readoutCandle: Candle | null =
    baseReadoutCandle &&
    lastIdx !== null &&
    activeIdx === lastIdx &&
    liveTick &&
    liveTick.time >= baseReadoutCandle.time
      ? liveTick
      : baseReadoutCandle;
  const symbol = snapshot?.symbol ?? 'XAUUSD';
  const isUp = readoutCandle ? readoutCandle.close >= readoutCandle.open : true;
  const barPct =
    readoutCandle && readoutCandle.open > 0
      ? ((readoutCandle.close - readoutCandle.open) / readoutCandle.open) * 100
      : 0;

  useEffect(() => {
    setInspectedSignalId(null);
    setInspectedAnnotation(null);
  }, [snapshot?.symbol, snapshot?.interval]);

  useEffect(() => {
    if (!inspectedSignalId && !inspectedAnnotation) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setInspectedSignalId(null);
        setInspectedAnnotation(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedSignalId, inspectedAnnotation]);

  useEffect(() => {
    scheduleOverlayDraw();
  }, [inspectedSignalId]);

  useEffect(() => {
    drawSniperLayerRef.current(performance.now(), true);
  }, [marketPath, showMarketPath]);

  const hitTestLocal = (mx: number, my: number) => {
    const snBoxes = sniperHitboxesRef.current;
    for (let i = snBoxes.length - 1; i >= 0; i--) {
      const b = snBoxes[i];
      if (mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h) {
        return { kind: 'annotation' as const, info: b.info };
      }
    }
    const sBoxes = signalHitboxesRef.current;
    for (let i = sBoxes.length - 1; i >= 0; i--) {
      const b = sBoxes[i];
      if (mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h) {
        return { kind: 'signal' as const, signal: b.signal };
      }
    }
    const aBoxes = annotationHitboxesRef.current;
    for (let i = aBoxes.length - 1; i >= 0; i--) {
      const b = aBoxes[i];
      if (mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h) {
        return { kind: 'annotation' as const, info: b.info };
      }
    }
    return null;
  };

  const handleTapPoint = (clientX: number, clientY: number, allowDismiss: boolean) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const hit = hitTestLocal(clientX - rect.left, clientY - rect.top);
    if (hit?.kind === 'signal') {
      lastTapHandledMsRef.current = performance.now();
      skipNextFocusRef.current = true;
      setInspectedAnnotation(null);
      setInspectedSignalId(hit.signal.id);
      onSelectSignalRef.current(hit.signal);
    } else if (hit?.kind === 'annotation') {
      lastTapHandledMsRef.current = performance.now();
      setInspectedSignalId(null);
      setInspectedAnnotation(hit.info);
    } else if (allowDismiss && performance.now() - lastTapHandledMsRef.current > 260) {
      if (inspectedSignalIdRef.current) setInspectedSignalId(null);
      if (inspectedAnnotationRef.current) setInspectedAnnotation(null);
    }
  };

  const inspectedSignal =
    inspectedSignalId && snapshot
      ? snapshot.signals.find((s) => s.id === inspectedSignalId) ?? null
      : null;
  const inspectedTrade =
    inspectedSignal
      ? trades.find((tr) => tr.signalId === inspectedSignal.id) ?? null
      : null;
  const inspectedOutcome =
    inspectedSignal
      ? outcomeBySignalId.get(inspectedSignal.id) ?? null
      : null;

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden select-none bg-[var(--agq-chart)]"
      dir="ltr"
    >
      {/* Clean Single-Row Institutional Chart HUD Bar (Zero Overlap with Candles) */}
      {readoutCandle && snapshot && (
        <div className="z-20 flex shrink-0 items-center justify-between gap-2 border-b border-[var(--agq-border)] bg-[var(--agq-chart)] px-2.5 py-1.5 sm:px-3.5">
          {/* Left Zone: Quiet Unboxed OHLC + Data Feed Metadata */}
          <div className="flex min-w-0 items-center gap-x-2 sm:gap-x-3 font-mono text-[10.5px] sm:text-[11px] tabular-nums text-[var(--agq-muted)]">
            <span className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-[var(--agq-ink)]">
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  isLiveFeed ? 'bg-[var(--agq-bull)]' : 'bg-[var(--agq-gold)]'
                }`}
              />
              <span className="tracking-wide">{snapshot.symbol}</span>
              <span className="text-[var(--agq-subtle)]">·</span>
              <span className="text-[var(--agq-gold)]">{snapshot.interval.toUpperCase()}</span>
            </span>

            <span className="hidden xl:inline shrink-0 text-[var(--agq-subtle)]">
              {formatTimestamp(readoutCandle.time, snapshot.interval, lang)}
            </span>

            <div className="hidden sm:flex shrink-0 items-center gap-x-2.5">
              <span>
                O <strong className="font-medium text-[var(--agq-ink)]">{formatPrice(readoutCandle.open, symbol)}</strong>
              </span>
              <span>
                H <strong className="font-medium text-[var(--agq-bull)]">{formatPrice(readoutCandle.high, symbol)}</strong>
              </span>
              <span>
                L <strong className="font-medium text-[var(--agq-bear)]">{formatPrice(readoutCandle.low, symbol)}</strong>
              </span>
            </div>

            <span className="shrink-0">
              <span className="hidden sm:inline">C </span>
              <strong className={`font-semibold ${isUp ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                {formatPrice(readoutCandle.close, symbol)}
              </strong>
            </span>

            <span className={`shrink-0 font-semibold ${barPct >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
              {barPct >= 0 ? '+' : ''}
              {barPct.toFixed(2)}%
            </span>

            {dataQuality && (() => {
              const st = dataQuality.status;
              const toneCls =
                st === 'CONNECTED'
                  ? 'text-[var(--agq-bull)]'
                  : st === 'DELAYED'
                    ? 'text-[var(--agq-gold)]'
                    : 'text-[var(--agq-bear)]';
              const label =
                st === 'CONNECTED'
                  ? 'LIVE'
                  : st === 'DELAYED'
                    ? 'DELAYED'
                    : st === 'HISTORICAL_ONLY'
                      ? 'HIST'
                      : 'NO DATA';
              const lastUpd = dataQuality.fetchedAt ? dataQuality.fetchedAt.slice(11, 16) : '';
              return (
                <span
                  title={
                    lang === 'ar'
                      ? `مصدر: ${dataQuality.source} · جودة: ${dataQuality.qualityScore}%`
                      : `Source: ${dataQuality.source} · Quality: ${dataQuality.qualityScore}%`
                  }
                  className="hidden md:inline-flex shrink-0 items-center gap-1.5 text-[10px] text-[var(--agq-subtle)]"
                >
                  <span aria-hidden="true">·</span>
                  <span className={`font-semibold ${toneCls}`}>{label}</span>
                  <span>{dataQuality.qualityScore}%</span>
                  {lastUpd && <span className="hidden lg:inline">{lastUpd}Z</span>}
                </span>
              );
            })()}
          </div>

          {/* Right Zone: Unified Compact Chart Control Dock */}
          <div className="flex shrink-0 items-center divide-x divide-[var(--agq-border)] overflow-hidden rounded-lg border border-[var(--agq-border)] bg-[var(--agq-surface)]/45">
            {onToggleEngineMode && (
              <button
                type="button"
                onClick={onToggleEngineMode}
                title={
                  lang === 'ar'
                    ? 'تبديل العرض على الشارت بين صفقات IFCA المفلترة والمحرك الأساسي'
                    : 'Toggle chart signals between IFCA Court filter and Baseline engine'
                }
                className={`inline-flex h-7 items-center gap-1 px-2.5 font-mono text-[10px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  engineMode === 'IFCA'
                    ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                    : 'text-[var(--agq-muted)] hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)]'
                }`}
              >
                <span>{engineMode === 'IFCA' ? 'IFCA' : (lang === 'ar' ? 'الأساسي' : 'BASE')}</span>
                {ifcaCounts && (
                  <span className="opacity-75">
                    {engineMode === 'IFCA' ? `${ifcaCounts.approved}/${ifcaCounts.total}` : `${ifcaCounts.total}`}
                  </span>
                )}
              </button>
            )}
            {marketPath && (
              <button
                type="button"
                onClick={() => {
                  setShowMarketPath((v) => {
                    const next = !v;
                    showMarketPathRef.current = next;
                    requestAnimationFrame(() => drawSniperLayerRef.current(performance.now(), true));
                    return next;
                  });
                }}
                title={lang === 'ar' ? marketPath.assumptionsAr : marketPath.assumptionsEn}
                className={`inline-flex h-7 items-center px-2.5 text-[10px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  showMarketPath
                    ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                    : 'text-[var(--agq-muted)] hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)]'
                }`}
              >
                {lang === 'ar' ? 'مسار؟' : 'PATH?'}
              </button>
            )}
            {onToggleOverlay && (
              <button
                type="button"
                onClick={() => onToggleOverlay('sniper')}
                title={
                  lang === 'ar'
                    ? `إظهار/إخفاء أيقونة القنص المثبّتة على آخر شمعة مع شارة BUY/SELL (آخر ${snapshot.sniper?.windowBars ?? (snapshot.interval === '1m' || snapshot.interval === '5m' || snapshot.interval === '15m' || snapshot.interval === '30m' ? 60 : 30)} شمعة)`
                    : `Toggle Sniper reticle pinned to the latest candle with BUY/SELL badge (${snapshot.sniper?.windowBars ?? (snapshot.interval === '1m' || snapshot.interval === '5m' || snapshot.interval === '15m' || snapshot.interval === '30m' ? 60 : 30)}-bar window)`
                }
                className={`inline-flex h-7 items-center gap-1 px-2.5 text-[10px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  overlays.sniper
                    ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                    : 'text-[var(--agq-muted)] hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)]'
                }`}
              >
                <Crosshair className="h-3 w-3 shrink-0" />
                <span>
                  {lang === 'ar' ? 'قنص' : 'SNP'}{' '}
                  {snapshot.sniper?.windowBars ?? (snapshot.interval === '1m' || snapshot.interval === '5m' || snapshot.interval === '15m' || snapshot.interval === '30m' ? 60 : 30)}
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Candlestick + Canvas Layer (Clean Full-Area Viewport) */}
      <div
        className={`relative flex-1 min-h-0 w-full overscroll-contain ${hoveredSignal ? 'cursor-pointer' : ''}`}
        onPointerDown={(e) => {
          pointerDownRef.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerUpCapture={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('button,[role="dialog"]')) return;
          const down = pointerDownRef.current;
          if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 14) return;
          handleTapPoint(e.clientX, e.clientY, false);
        }}
        onPointerMove={(e) => {
          if (e.pointerType === 'touch') return;
          if (
            sniperHitboxesRef.current.length === 0 &&
            signalHitboxesRef.current.length === 0 &&
            annotationHitboxesRef.current.length === 0
          ) {
            return;
          }
          const lastPt = lastPointerMoveRef.current;
          if (Math.abs(e.clientX - lastPt.x) < 3 && Math.abs(e.clientY - lastPt.y) < 3) return;
          lastPointerMoveRef.current = { x: e.clientX, y: e.clientY };

          const el = containerRef.current;
          if (!el) return;
          const rect = el.getBoundingClientRect();
          const hit = hitTestLocal(e.clientX - rect.left, e.clientY - rect.top);
          const nextSigId = hit?.kind === 'signal' ? hit.signal.id : null;
          const isInteractive = Boolean(hit);
          if (nextSigId !== hoveredSignalIdRef.current) {
            hoveredSignalIdRef.current = nextSigId;
            scheduleOverlayDraw();
          }
          if (isInteractive !== hoveredSignal) setHoveredSignal(isInteractive);
        }}
        onPointerLeave={() => {
          if (hoveredSignalIdRef.current !== null || hoveredSignal) {
            hoveredSignalIdRef.current = null;
            setHoveredSignal(false);
            scheduleOverlayDraw();
          }
        }}
        onClick={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('button,[role="dialog"]')) return;
          const down = pointerDownRef.current;
          if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 14) return;
          handleTapPoint(e.clientX, e.clientY, true);
        }}
      >
        <div ref={containerRef} className="absolute inset-0" />
        <canvas
          ref={canvasRef}
          className="pointer-events-none absolute inset-0 z-10 h-full w-full will-change-transform transform-gpu"
        />
        <canvas
          ref={sniperCanvasRef}
          className="pointer-events-none absolute inset-0 z-[11] h-full w-full will-change-transform transform-gpu"
        />

        {(!snapshot || snapshot.candles.length === 0) && (
          <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-[var(--agq-chart)]/92 px-6 text-center backdrop-blur-sm">
            <span className="rounded-md border border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)] px-2.5 py-1 font-mono text-[11px] font-bold tracking-wider text-[var(--agq-bear)]">
              DATA UNAVAILABLE
            </span>
            <p className="max-w-xs text-[11.5px] leading-relaxed text-[var(--agq-muted)]">
              {lang === 'ar'
                ? 'تعذّر الوصول إلى بث البيانات الحقيقية لهذه الأداة حالياً. لا يتم عرض أو تصنيع أي أسعار وهمية.'
                : 'Live market feeds are currently unreachable for this instrument. No simulated prices are displayed.'}
            </p>
          </div>
        )}

        {inspectedSignal && snapshot && (
          <SignalInsightCard
            signal={inspectedSignal}
            trade={inspectedTrade}
            outcome={inspectedOutcome}
            interval={snapshot.interval}
            lang={lang}
            riskUsd={riskUsd}
            engineMode={engineMode}
            onClose={() => setInspectedSignalId(null)}
            onOpenDesk={onOpenDesk}
          />
        )}

        {!inspectedSignal && inspectedAnnotation && snapshot && (
          <div
            dir={lang === 'ar' ? 'rtl' : 'ltr'}
            role="dialog"
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="agq-panel-in agq-popover-shadow pointer-events-auto absolute inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-50 sm:inset-x-auto sm:bottom-auto sm:top-3 sm:end-3 sm:w-[324px] rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)]/96 p-3.5 text-[var(--agq-ink)] backdrop-blur-md"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                      inspectedAnnotation.tone === 'bull'
                        ? 'bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                        : inspectedAnnotation.tone === 'bear'
                          ? 'bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]'
                          : 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                    }`}
                  >
                    {inspectedAnnotation.code}
                  </span>
                  {inspectedAnnotation.price !== undefined && (
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--agq-muted)]" dir="ltr">
                      {formatPrice(inspectedAnnotation.price, snapshot.symbol)}
                    </span>
                  )}
                </div>
                <div className="mt-1.5 text-[12.5px] font-bold leading-snug">
                  {lang === 'ar' ? inspectedAnnotation.titleAr : inspectedAnnotation.titleEn}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectedAnnotation(null)}
                aria-label={lang === 'ar' ? 'إغلاق' : 'Close'}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--agq-muted)] transition-colors hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 border-t border-[var(--agq-border)] pt-2.5 text-[11.5px] leading-relaxed text-[var(--agq-muted)]">
              {lang === 'ar' ? inspectedAnnotation.summaryAr : inspectedAnnotation.summaryEn}
            </p>
          </div>
        )}

        {/* Mobile Compact Active Signal Chip (only when a signal is selected on small screens) */}
        {selectedSignal && snapshot && (() => {
          const headerOutcome = outcomeBySignalId.get(selectedSignal.id) ?? null;
          const headerClosed = Boolean(headerOutcome?.isClosed);
          const isLong = selectedSignal.direction === 'BOTTOM_LONG';
          const rSign = (headerOutcome?.netR ?? 0) >= 0 ? '+' : '';
          const tag = headerClosed && headerOutcome
            ? `${headerOutcome.statusTag} ${rSign}${headerOutcome.netR.toFixed(1)}R`
            : `LIVE ${rSign}${(headerOutcome?.netR ?? 0).toFixed(1)}R`;
          return (
            <button
              type="button"
              onClick={onOpenDesk}
              className={`pointer-events-auto sm:hidden absolute top-2 start-2.5 z-20 inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[10px] font-bold tabular-nums shadow-sm backdrop-blur-sm cursor-pointer ${
                headerClosed
                  ? headerOutcome?.isWin
                    ? 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                    : headerOutcome?.exitReason === 'BE'
                      ? 'border-[var(--agq-border)] bg-[var(--agq-card)]/90 text-[var(--agq-muted)]'
                      : 'border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]'
                  : isLong
                    ? 'border-emerald-400/50 bg-[var(--agq-bull)] text-white'
                    : 'border-rose-400/50 bg-[var(--agq-bear)] text-white'
              }`}
            >
              <span className="font-extrabold tracking-wide">{isLong ? '▲ BUY' : '▼ SELL'}</span>
              <span className="opacity-90">{tag}</span>
            </button>
          );
        })()}
      </div>
    </div>
  );
});
