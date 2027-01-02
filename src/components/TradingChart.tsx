import { Suspense, memo, useEffect, useMemo, useRef, useState } from 'react';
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
import { lazyWithRetry } from '../lib/lazyRetry';
import { recordNonFatal } from '../lib/safeError';
import type { DataQualityReport } from '../quant/dataQuality';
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
} from '../quant/types';
import { ChartHudBar } from './chart/ChartHudBar';
import type {
  AnnotationHitbox,
  AnnotationInfo,
  ChartOverlays,
  SignalHitbox,
  TradingChartProps,
} from './chart/chartTypes';
import { computeCandleCountdownState } from './chart/countdownBadge';
import { drawMainChartOverlay } from './chart/overlayRenderer';
import { drawSniperCanvasLayer, type SniperAnimationState } from './chart/sniperOverlayRenderer';

const SignalInsightCard = lazyWithRetry(() =>
  import('./SignalInsightCard').then((m) => ({ default: m.SignalInsightCard })),
);
const AnnotationPopover = lazyWithRetry(() =>
  import('./chart/AnnotationPopover').then((m) => ({ default: m.AnnotationPopover })),
);

export type { ChartOverlays };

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
  engineMode = 'IFCA',
  onToggleEngineMode,
  ifcaCounts = null,
  onToggleOverlay,
  onToggleLang,
  onToggleTheme,
  dataQuality = null,
  marketPath = null,
}: TradingChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sniperCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const countdownBadgeRef = useRef<HTMLDivElement | null>(null);
  const syncCountdownRef = useRef<() => void>(() => {});
  const ema21Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const ema50Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const ema200Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const deltaSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const rafRef = useRef<number | null>(null);
  const sniperRafRef = useRef<number | null>(null);
  const sniperLastFrameRef = useRef<number>(0);
  const sniperHitboxesRef = useRef<AnnotationHitbox[]>([]);
  const sniperAnimStateRef = useRef<SniperAnimationState>({
    startMs: 0,
    seenTradeKey: '',
    discoveryMs: 0,
    lastAnchorPos: null,
    canvasCleared: true,
  });
  const drawSniperLayerRef = useRef<(nowMs: number, staticLock?: boolean) => void>(() => {});

  // Store latest props in refs so canvas draw callbacks avoid tearing down the chart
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
    [snapshot?.candles, snapshot?.swings, snapshot?.breaks, snapshot?.atr, snapshot?.rsi],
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
  const lastDataCandlesRef = useRef<Candle[] | null>(null);
  const lastDataCvdRef = useRef<boolean>(overlays.cvd);
  const lastDataEmaRef = useRef<boolean>(overlays.ema);
  const lastDataThemeRef = useRef<'light' | 'dark'>(theme);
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

  const syncCountdownBadge = () => {
    const el = countdownBadgeRef.current;
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const snap = snapshotRef.current;
    const container = containerRef.current;
    if (!el || !chart || !series || !snap || !container || snap.candles.length === 0) {
      if (el) el.style.opacity = '0';
      return;
    }

    const lastBar = snap.candles[snap.candles.length - 1];
    const activeOpen = liveTickRef.current?.open ?? lastBar.open;
    const anchorPrice = livePriceRef.current ?? liveTickRef.current?.close ?? lastBar.close;
    const priceYRaw = series.priceToCoordinate(anchorPrice);
    if (priceYRaw === null || !Number.isFinite(Number(priceYRaw))) {
      el.style.opacity = '0';
      return;
    }

    const cssHeight = container.clientHeight;
    const timeScaleH = chart.timeScale().height() || 26;
    const plotBottom = cssHeight - timeScaleH;
    const priceY = Number(priceYRaw);
    if (priceY < -8 || priceY > plotBottom + 8) {
      el.style.opacity = '0';
      return;
    }

    const state = computeCandleCountdownState(snap.interval, lastBar.time, Math.floor(Date.now() / 1000));
    const scaleWidth = Math.max(68, Math.round(chart.priceScale('right').width() || 72));
    const badgeH = 16;
    const y = Math.max(2, Math.min(Math.max(2, plotBottom - badgeH), Math.round(priceY + 9)));

    const isBull = anchorPrice >= activeOpen;
    const bg = state.isClosed
      ? themeRef.current === 'dark'
        ? '#3A4150'
        : '#5C564C'
      : isBull
        ? '#0D8A60'
        : '#C52E2E';

    if (el.textContent !== state.text) el.textContent = state.text;
    el.style.width = `${scaleWidth}px`;
    el.style.transform = `translate3d(0, ${y}px, 0)`;
    el.style.backgroundColor = bg;
    el.style.opacity = '1';
  };
  syncCountdownRef.current = syncCountdownBadge;

  const drawOverlay = () => {
    syncCountdownBadge();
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
      signalHitboxesRef.current = [];
      annotationHitboxesRef.current = [];
      return;
    }

    const res = drawMainChartOverlay({
      canvas,
      chart,
      series,
      snap,
      container,
      overlays: overlaysRef.current,
      theme: themeRef.current,
      lang: langRef.current,
      engineMode: engineModeRef.current,
      riskUsd: riskUsdRef.current,
      selectedSignal: selectedRef.current,
      isExplicitSelection: isExplicitSelectionRef.current,
      hoveredSignalId: hoveredSignalIdRef.current,
      inspectedSignalId: inspectedSignalIdRef.current,
      sortedSignals: sortedSignalsRef.current,
      outcomeBySignalId: outcomeBySignalIdRef.current,
    });
    signalHitboxesRef.current = res.signalHitboxes;
    annotationHitboxesRef.current = res.annotationHitboxes;
  };

  const scheduleOverlayDraw = () => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      drawOverlay();
    });
  };

  const drawSniperOverlay = (nowMs: number, staticLock = false) => {
    const canvas = sniperCanvasRef.current;
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const snap = snapshotRef.current;
    const container = containerRef.current;
    if (!canvas || !chart || !series || !snap || !container) {
      sniperHitboxesRef.current = [];
      if (canvas && !sniperAnimStateRef.current.canvasCleared) {
        const c = canvas.getContext('2d');
        c?.clearRect(0, 0, canvas.width, canvas.height);
        sniperAnimStateRef.current.canvasCleared = true;
      }
      return;
    }

    sniperHitboxesRef.current = drawSniperCanvasLayer({
      nowMs,
      staticLock,
      canvas,
      chart,
      series,
      snap,
      container,
      overlays: overlaysRef.current,
      showMarketPath: showMarketPathRef.current,
      marketPath: marketPathRef.current,
      manipulation: manipulationRef.current,
      theme: themeRef.current,
      lang: langRef.current,
      livePrice: livePriceRef.current,
      liveTick: liveTickRef.current,
      animState: sniperAnimStateRef.current,
    });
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
        scaleMargins: { top: 0.14, bottom: 0.14 },
      },
      timeScale: {
        borderColor: 'rgba(31, 29, 25, 0.1)',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 20,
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

    chart.subscribeClick((param) => {
      const snap = snapshotRef.current;
      if (!snap) return;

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
    const countdownTimer = window.setInterval(() => {
      syncCountdownRef.current();
    }, 1000);

    return () => {
      window.clearInterval(countdownTimer);
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      if (sniperRafRef.current !== null) window.cancelAnimationFrame(sniperRafRef.current);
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

  // Upload candle/EMA/CVD series data only when candles or indicator toggles change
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

      series.applyOptions({
        priceFormat: {
          type: 'price',
          precision: 2,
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
        } catch (err) {
          recordNonFatal('TradingChart:pendingLiveUpdate', err);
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

    const prevLen = lastDataCandlesRef.current?.length ?? 0;
    const prevFirstTime = lastDataCandlesRef.current?.[0]?.time ?? null;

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
    } else if (
      prevLen > 0 &&
      snapshot.candles.length - prevLen > 15 &&
      prevFirstTime !== null &&
      snapshot.candles[0].time < prevFirstTime
    ) {
      const delta = snapshot.candles.length - prevLen;
      const currentRange = chart.timeScale().getVisibleLogicalRange();
      if (currentRange) {
        chart.timeScale().setVisibleLogicalRange({
          from: currentRange.from + delta,
          to: currentRange.to + delta,
        });
      }
    }

    scheduleOverlayDraw();
  }, [snapshot?.candles, snapshot?.symbol, snapshot?.interval, overlays.cvd, overlays.ema, theme]);

  // Cache posterior-sorted signals; native markers disabled to avoid duplicate stacked arrows
  useEffect(() => {
    const markersApi = markersRef.current;
    if (!markersApi || !snapshot) return;
    sortedSignalsRef.current = [...snapshot.signals].sort((a, b) => b.posterior - a.posterior);
    markersApi.setMarkers([] as SeriesMarker<Time>[]);
  }, [snapshot?.signals, overlays.signals, selectedSignal?.id, theme]);

  // Canvas overlay redraw on structural/selection changes
  useEffect(() => {
    scheduleOverlayDraw();
    drawSniperLayerRef.current(performance.now());
  }, [overlays, selectedSignal, trades, isExplicitSelection, lang, theme, riskUsd, marketPath, showMarketPath]);

  // Lightweight ~24fps animation loop exclusively for Sniper Expert reticle overlay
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
    sniperAnimStateRef.current.startMs = 0;

    const loopStartedAt = performance.now();
    const tick = (now: number) => {
      if (cancelled) return;
      const dMs = sniperAnimStateRef.current.discoveryMs;
      const inDispatchWindow = dMs > 0 && now - dMs < 2400;
      const frameInterval = inDispatchWindow ? 28 : now - loopStartedAt < 7000 ? 55 : 140;
      if (document.visibilityState === 'visible' && now - sniperLastFrameRef.current >= frameInterval) {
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

  // Redraw overlay on livePrice ticks if an OPEN trade trajectory needs updating
  useEffect(() => {
    if (hasOpenSignalRef.current) {
      scheduleOverlayDraw();
    }
  }, [livePrice]);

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

  // Imperative 60 FPS candlestick & delta stream directly from WebSocket feed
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
      } catch (err) {
        recordNonFatal('TradingChart:wsTickUpdate', err);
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
    } catch (err) {
      recordNonFatal('TradingChart:reactiveTickUpdate', err);
    }
  }, [subscribeLiveTick, liveTick, overlays.cvd, theme]);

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
      {snapshot && (
        <ChartHudBar
          snapshot={snapshot}
          lang={lang}
          theme={theme}
          engineMode={engineMode}
          onToggleEngineMode={onToggleEngineMode}
          ifcaCounts={ifcaCounts}
          marketPath={marketPath}
          showMarketPath={showMarketPath}
          onToggleMarketPath={() => {
            setShowMarketPath((v) => {
              const next = !v;
              showMarketPathRef.current = next;
              requestAnimationFrame(() => drawSniperLayerRef.current(performance.now(), true));
              return next;
            });
          }}
          overlays={overlays}
          onToggleOverlay={onToggleOverlay}
          onToggleLang={onToggleLang}
          onToggleTheme={onToggleTheme}
        />
      )}

      {/* Main Candlestick + Canvas Layer */}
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
        <div
          ref={countdownBadgeRef}
          dir="ltr"
          aria-label={lang === 'ar' ? 'الوقت المتبقي لإغلاق الشمعة' : 'Time remaining until candle close'}
          className="pointer-events-none absolute top-0 right-0 z-[12] flex h-[16px] items-center justify-center rounded-b-[2px] border-t border-white/25 px-1 font-mono text-[9.5px] font-semibold leading-none tracking-[0.02em] text-white tabular-nums opacity-0 transition-opacity duration-150 will-change-transform"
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
          <Suspense fallback={null}>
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
          </Suspense>
        )}

        {!inspectedSignal && inspectedAnnotation && snapshot && (
          <Suspense fallback={null}>
            <AnnotationPopover
              annotation={inspectedAnnotation}
              symbol={snapshot.symbol}
              lang={lang}
              onClose={() => setInspectedAnnotation(null)}
            />
          </Suspense>
        )}

        {/* Mobile Compact Active Signal Chip */}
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
