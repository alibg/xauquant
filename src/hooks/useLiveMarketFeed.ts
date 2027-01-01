import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { intervalSeconds } from '../quant/mtf';
import { isPriceCompatible } from '../services/marketClient';
import { recordNonFatal } from '../lib/safeError';
import type {
  ActiveTab,
  Candle,
  LiveTradePrint,
  MarketDataset,
  MarketDepthSnapshot,
  MarketSymbol,
  MarketTapeSnapshot,
  Timeframe,
} from '../quant/types';

interface UseLiveMarketFeedOptions {
  tab: ActiveTab;
  symbol: MarketSymbol;
  dataset: MarketDataset | null;
}

export type LiveFeedVenue = 'deriv' | 'binance' | 'okx' | 'bybit';

interface UseLiveMarketFeedResult {
  wsConnected: boolean;
  primaryVenue: LiveFeedVenue | null;
  connectedVenues: LiveFeedVenue[];
  lastTickAt: number | null;
  liveTick: Candle | null;
  livePriceOverride: number | null;
  depth: MarketDepthSnapshot | null;
  tape: MarketTapeSnapshot | null;
  subscribeLiveTick: (listener: (tick: Candle) => void) => () => void;
  resetLiveTick: () => void;
  setDatasetIsFallback: (value: boolean) => void;
}

type VenueId = LiveFeedVenue;

const DERIV_APP_ID = (() => {
  const raw = String((import.meta as { env?: Record<string, string | undefined> }).env?.VITE_DERIV_APP_ID ?? '').trim();
  return /^\d{1,12}$/.test(raw) ? raw : '1089';
})();

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

async function fetchDirectBinanceTradesFallback(symbol: MarketSymbol): Promise<MarketTapeSnapshot | null> {
  try {
    const res = await fetchWithTimeout('https://data-api.binance.vision/api/v3/trades?symbol=PAXGUSDT&limit=40', 2200);
    if (!res.ok) return null;
    const json = (await res.json()) as Array<{
      id?: number | string;
      price?: string;
      qty?: string;
      time?: number;
      isBuyerMaker?: boolean;
    }>;
    if (!Array.isArray(json) || json.length === 0) return null;
    const trades = json
      .map((r) => {
        const price = Number(r?.price);
        const qtyOz = Number(r?.qty);
        const timeMs = Number(r?.time);
        if (!Number.isFinite(price) || price <= 500 || !Number.isFinite(qtyOz) || qtyOz <= 0 || !Number.isFinite(timeMs)) {
          return null;
        }
        const usd = Math.round(price * qtyOz);
        return {
          id: `bn-${String(r.id ?? `${timeMs}-${price}`)}`,
          venue: 'Binance',
          pair: 'PAXG/USDT',
          side: (r.isBuyerMaker === false ? 'BUY' : 'SELL') as 'BUY' | 'SELL',
          price: Number(price.toFixed(2)),
          qtyOz: Number(qtyOz.toFixed(3)),
          usd,
          timeMs,
          isWhale: usd >= 18_000 || qtyOz >= 5,
        };
      })
      .filter((t): t is NonNullable<typeof t> => t !== null)
      .sort((a, b) => b.timeMs - a.timeMs);

    if (trades.length === 0) return null;
    const metrics = computeTapeMetrics(trades);
    return {
      symbol,
      spotConsensus: null,
      venueCount: 1,
      venues: ['Binance'],
      basisAligned: false,
      ...metrics,
      trades,
      isLive: true,
      fetchedAt: new Date().toISOString(),
    };
  } catch (err) {
    recordNonFatal('liveFeed:binanceTradesFallback', err);
    return null;
  }
}

function computeTapeMetrics(trades: LiveTradePrint[]) {
  let buyOz = 0;
  let sellOz = 0;
  let buyUsd = 0;
  let sellUsd = 0;
  let pvSum = 0;
  let whaleBuyOz = 0;
  let whaleSellOz = 0;
  let largeTradesCount = 0;
  let maxTs = trades[0]?.timeMs ?? 0;
  let minTs = trades[0]?.timeMs ?? 0;
  for (const t of trades) {
    pvSum += t.price * t.qtyOz;
    if (t.timeMs > maxTs) maxTs = t.timeMs;
    if (t.timeMs < minTs) minTs = t.timeMs;
    if (t.side === 'BUY') {
      buyOz += t.qtyOz;
      buyUsd += t.usd;
      if (t.isWhale) whaleBuyOz += t.qtyOz;
    } else {
      sellOz += t.qtyOz;
      sellUsd += t.usd;
      if (t.isWhale) whaleSellOz += t.qtyOz;
    }
    if (t.isWhale) largeTradesCount += 1;
  }
  const totalOz = buyOz + sellOz;
  const spanMin = Math.max(0.25, (maxTs - minTs) / 60_000);
  return {
    tradeCount: trades.length,
    buyOz: Number(buyOz.toFixed(2)),
    sellOz: Number(sellOz.toFixed(2)),
    buyUsd: Math.round(buyUsd),
    sellUsd: Math.round(sellUsd),
    deltaOz: Number((buyOz - sellOz).toFixed(2)),
    deltaPct: totalOz > 0 ? Math.round(((buyOz - sellOz) / totalOz) * 100) : 0,
    buyAggressionPct: totalOz > 0 ? Math.round((buyOz / totalOz) * 100) : 50,
    vwap: totalOz > 0 ? Number((pvSum / totalOz).toFixed(2)) : trades[0]?.price ?? 0,
    tradeVelocityPerMin: Number(Math.min(999, trades.length / spanMin).toFixed(1)),
    largeTradesCount,
    whaleBias: (
      whaleBuyOz + whaleSellOz <= 0
        ? 'NEUTRAL'
        : whaleBuyOz > whaleSellOz * 1.35
          ? 'BUY'
          : whaleSellOz > whaleBuyOz * 1.35
            ? 'SELL'
            : 'NEUTRAL'
    ) as 'BUY' | 'SELL' | 'NEUTRAL',
  };
}

async function fetchDirectBinanceDepthFallback(symbol: MarketSymbol): Promise<MarketDepthSnapshot | null> {
  try {
    const res = await fetchWithTimeout('https://data-api.binance.vision/api/v3/depth?symbol=PAXGUSDT&limit=50', 2200);
    if (!res.ok) return null;
    const json = (await res.json()) as { bids?: Array<[string, string]>; asks?: Array<[string, string]> };
    const bidsRaw = (json?.bids ?? [])
      .map(([p, q]) => ({ price: Number(p), qtyOz: Number(q) }))
      .filter((x) => Number.isFinite(x.price) && x.price > 500 && Number.isFinite(x.qtyOz) && x.qtyOz > 0);
    const asksRaw = (json?.asks ?? [])
      .map(([p, q]) => ({ price: Number(p), qtyOz: Number(q) }))
      .filter((x) => Number.isFinite(x.price) && x.price > 500 && Number.isFinite(x.qtyOz) && x.qtyOz > 0);
    if (bidsRaw.length === 0 || asksRaw.length === 0) return null;
    bidsRaw.sort((a, b) => b.price - a.price);
    asksRaw.sort((a, b) => a.price - b.price);

    const bestBid = bidsRaw[0].price;
    const bestAsk = asksRaw[0].price;
    if (bestAsk <= bestBid) return null;
    const midPrice = Number(((bestBid + bestAsk) / 2).toFixed(2));
    const spreadUsd = Number((bestAsk - bestBid).toFixed(2));
    const topBidQty = bidsRaw[0].qtyOz;
    const topAskQty = asksRaw[0].qtyOz;
    const microprice =
      topBidQty + topAskQty > 0
        ? Number(((bestBid * topAskQty + bestAsk * topBidQty) / (topBidQty + topAskQty)).toFixed(2))
        : midPrice;

    const totalBidOz = bidsRaw.reduce((a, b) => a + b.qtyOz, 0);
    const totalAskOz = asksRaw.reduce((a, b) => a + b.qtyOz, 0);
    const totalBidUsd = Math.round(bidsRaw.reduce((a, b) => a + b.qtyOz * b.price, 0));
    const totalAskUsd = Math.round(asksRaw.reduce((a, b) => a + b.qtyOz * b.price, 0));
    const imbalance = totalBidOz + totalAskOz > 0 ? Number(((totalBidOz - totalAskOz) / (totalBidOz + totalAskOz)).toFixed(3)) : 0;
    const buyPressurePct = totalBidOz + totalAskOz > 0 ? Math.round((totalBidOz / (totalBidOz + totalAskOz)) * 100) : 50;

    let bidCum = 0;
    const bidMax = bidsRaw.slice(0, 10).reduce((a, b) => a + b.qtyOz, 0);
    const bids = bidsRaw.slice(0, 10).map((b) => {
      bidCum += b.qtyOz;
      return {
        price: Number(b.price.toFixed(2)),
        qtyOz: Number(b.qtyOz.toFixed(2)),
        usd: Math.round(b.qtyOz * b.price),
        cumOz: Number(bidCum.toFixed(2)),
        depthPct: bidMax > 0 ? Math.round((bidCum / bidMax) * 100) : 0,
        venuesCount: 1,
      };
    });

    let askCum = 0;
    const askMax = asksRaw.slice(0, 10).reduce((a, b) => a + b.qtyOz, 0);
    const asks = asksRaw.slice(0, 10).map((a) => {
      askCum += a.qtyOz;
      return {
        price: Number(a.price.toFixed(2)),
        qtyOz: Number(a.qtyOz.toFixed(2)),
        usd: Math.round(a.qtyOz * a.price),
        cumOz: Number(askCum.toFixed(2)),
        depthPct: askMax > 0 ? Math.round((askCum / askMax) * 100) : 0,
        venuesCount: 1,
      };
    });

    const bidWallSrc = bidsRaw.reduce((best, cur) => (cur.qtyOz > best.qtyOz ? cur : best), bidsRaw[0]);
    const askWallSrc = asksRaw.reduce((best, cur) => (cur.qtyOz > best.qtyOz ? cur : best), asksRaw[0]);

    return {
      symbol,
      spotConsensus: null,
      spotSourcesCount: 0,
      spotSpreadUsd: 0,
      bestBid: Number(bestBid.toFixed(2)),
      bestAsk: Number(bestAsk.toFixed(2)),
      midPrice,
      microprice,
      spreadUsd,
      spreadBps: midPrice > 0 ? Number(((spreadUsd / midPrice) * 10_000).toFixed(2)) : 0,
      totalBidOz: Number(totalBidOz.toFixed(2)),
      totalAskOz: Number(totalAskOz.toFixed(2)),
      totalBidUsd,
      totalAskUsd,
      imbalance,
      buyPressurePct,
      bidWall: { price: Number(bidWallSrc.price.toFixed(2)), qtyOz: Number(bidWallSrc.qtyOz.toFixed(2)), usd: Math.round(bidWallSrc.qtyOz * bidWallSrc.price) },
      askWall: { price: Number(askWallSrc.price.toFixed(2)), qtyOz: Number(askWallSrc.qtyOz.toFixed(2)), usd: Math.round(askWallSrc.qtyOz * askWallSrc.price) },
      bids,
      asks,
      venues: [
        {
          id: 'binance-paxg',
          venue: 'Binance',
          pair: 'PAXG/USDT',
          bestBid: Number(bestBid.toFixed(2)),
          bestAsk: Number(bestAsk.toFixed(2)),
          mid: midPrice,
          spreadUsd,
          spreadBps: midPrice > 0 ? Number(((spreadUsd / midPrice) * 10_000).toFixed(2)) : 0,
          basisToSpot: 0,
          bidQtyOz: Number(totalBidOz.toFixed(2)),
          askQtyOz: Number(totalAskOz.toFixed(2)),
          imbalance,
        },
      ],
      venueCount: 1,
      basisAligned: false,
      isLive: true,
      fetchedAt: new Date().toISOString(),
    };
  } catch (err) {
    recordNonFatal('liveFeed:binanceDepthFallback', err);
    return null;
  }
}

export function useLiveMarketFeed({
  tab,
  symbol,
  dataset,
}: UseLiveMarketFeedOptions): UseLiveMarketFeedResult {
  const [wsLive, setWsLive] = useState(false);
  const [connectedVenues, setConnectedVenues] = useState<LiveFeedVenue[]>([]);
  const [primaryVenue, setPrimaryVenue] = useState<LiveFeedVenue | null>(null);
  const [lastTickAt, setLastTickAt] = useState<number | null>(null);
  const [liveTick, setLiveTick] = useState<Candle | null>(null);
  const [livePriceOverride, setLivePriceOverride] = useState<number | null>(null);
  const [depth, setDepth] = useState<MarketDepthSnapshot | null>(null);
  const [tape, setTape] = useState<MarketTapeSnapshot | null>(null);
  const primaryVenueRef = useRef<LiveFeedVenue | null>(null);
  const lastTickAtRef = useRef<number | null>(null);
  const lastTickUiSyncRef = useRef<number>(0);

  const lastCandleRef = useRef<{ symbol: MarketSymbol; interval: Timeframe; candle: Candle } | null>(null);
  const liveBarRef = useRef<Candle | null>(null);
  const datasetIsFallbackRef = useRef<boolean>(false);

  // Real-time Spot Basis Calibration (spotAnchor - rawVenuePrice) so sub-100ms WS ticks track true XAU/USD
  const spotAnchorRef = useRef<{ price: number; updatedAt: number } | null>(null);
  const venueRawMidRef = useRef<Record<VenueId, number>>({ deriv: 0, binance: 0, okx: 0, bybit: 0 });
  const venueBasisRef = useRef<Record<VenueId, number>>({ deriv: 0, binance: 0, okx: 0, bybit: 0 });
  const pendingPriceRef = useRef<{ price: number; addVol: number } | null>(null);
  const flushTimerRef = useRef<number | null>(null);
  const uiFlushTimerRef = useRef<number | null>(null);
  const pendingUiPriceRef = useRef<number | null>(null);
  const tickListenersRef = useRef<Set<(tick: Candle) => void>>(new Set());
  const liveTradeQueueRef = useRef<LiveTradePrint[]>([]);
  const lastTradeUiFlushMsRef = useRef<number>(0);

  const subscribeLiveTick = useCallback((listener: (tick: Candle) => void) => {
    tickListenersRef.current.add(listener);
    return () => {
      tickListenersRef.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    datasetIsFallbackRef.current = Boolean(dataset?.isFallback);
    if (dataset && dataset.candles.length > 0) {
      const last = dataset.candles[dataset.candles.length - 1];
      const changedPair =
        !lastCandleRef.current ||
        lastCandleRef.current.symbol !== dataset.symbol ||
        lastCandleRef.current.interval !== dataset.interval;
      lastCandleRef.current = {
        symbol: dataset.symbol,
        interval: dataset.interval,
        candle: last,
      };
      if (changedPair) {
        liveBarRef.current = { ...last };
      } else if (liveBarRef.current && liveBarRef.current.time < last.time) {
        liveBarRef.current = { ...last };
      }
      if (!dataset.isFallback && dataset.spotPrice && Number.isFinite(dataset.spotPrice)) {
        spotAnchorRef.current = { price: dataset.spotPrice, updatedAt: Date.now() };
      }
    } else {
      lastCandleRef.current = null;
      liveBarRef.current = null;
    }
  }, [dataset]);

  const recalibrateVenueBases = useCallback((spotPrice: number) => {
    spotAnchorRef.current = { price: spotPrice, updatedAt: Date.now() };
    (['binance', 'okx', 'bybit'] as VenueId[]).forEach((v) => {
      const raw = venueRawMidRef.current[v];
      if (raw > 500 && Math.abs(spotPrice - raw) / raw <= 0.035) {
        const nextOffset = spotPrice - raw;
        const prev = venueBasisRef.current[v];
        venueBasisRef.current[v] = prev === 0 ? nextOffset : prev * 0.35 + nextOffset * 0.65;
      }
    });
  }, []);

  // Two-tier tick pipeline:
  // 1) Imperative 60 FPS chart bar update (16ms coalesced, zero React re-renders)
  // 2) Gentle 260ms React UI flush for price badge & desk telemetry
  const commitPriceTick = useCallback((price: number, addVol = 0) => {
    if (!Number.isFinite(price) || price <= 0 || datasetIsFallbackRef.current) return;
    const ref = lastCandleRef.current;
    if (ref && ref.symbol === symbol && !isPriceCompatible(price, ref.candle.close)) return;

    const prev = pendingPriceRef.current;
    pendingPriceRef.current = {
      price,
      addVol: (prev?.addVol ?? 0) + addVol,
    };

    if (flushTimerRef.current !== null) return;
    flushTimerRef.current = window.setTimeout(() => {
      flushTimerRef.current = null;
      const batch = pendingPriceRef.current;
      pendingPriceRef.current = null;
      if (!batch) return;

      const roundedPrice = Number(batch.price.toFixed(2));
      pendingUiPriceRef.current = roundedPrice;

      const baseRef = lastCandleRef.current;
      if (baseRef && baseRef.symbol === symbol) {
        const stepSec = intervalSeconds(baseRef.interval);
        const nowBucket = Math.floor(Date.now() / 1000 / stepSec) * stepSec;
        const currentLive = liveBarRef.current ?? baseRef.candle;

        let nextBar: Candle;
        if (nowBucket > currentLive.time && nowBucket > baseRef.candle.time) {
          const openPrice = currentLive.close;
          nextBar = {
            time: nowBucket,
            open: openPrice,
            high: Math.max(openPrice, roundedPrice),
            low: Math.min(openPrice, roundedPrice),
            close: roundedPrice,
            volume: Math.max(0, Number(batch.addVol.toFixed(3))),
          };
        } else {
          nextBar = {
            time: currentLive.time,
            open: currentLive.open,
            high: Math.max(currentLive.high, roundedPrice),
            low: Math.min(currentLive.low, roundedPrice),
            close: roundedPrice,
            volume: Number((currentLive.volume + batch.addVol).toFixed(3)),
          };
        }
        liveBarRef.current = nextBar;
        for (const cb of tickListenersRef.current) cb(nextBar);
      }

      if (uiFlushTimerRef.current === null) {
        uiFlushTimerRef.current = window.setTimeout(() => {
          uiFlushTimerRef.current = null;
          const uiPrice = pendingUiPriceRef.current;
          if (uiPrice !== null) {
            setLivePriceOverride((p) => (p === uiPrice ? p : uiPrice));
          }
          const bar = liveBarRef.current;
          if (bar) {
            setLiveTick(bar);
          }
          const nowSync = Date.now();
          if (lastTickAtRef.current !== null && nowSync - lastTickUiSyncRef.current >= 1_000) {
            lastTickUiSyncRef.current = nowSync;
            setLastTickAt(lastTickAtRef.current);
          }
        }, 260);
      }
    }, 16);
  }, [symbol]);

  // Multi-Exchange Real-Time WebSockets (Binance + OKX + Bybit) + Fast HTTP Spot Basis Sync
  useEffect(() => {
    if (tab !== 'terminal') return;
    let active = true;
    let quoteInFlight = false;
    let depthInFlight = false;
    let tapeInFlight = false;

    const activeSockets = new Set<VenueId>();
    const venueSockets: Record<VenueId, WebSocket | null> = {
      deriv: null,
      binance: null,
      okx: null,
      bybit: null,
    };
    const pingIds: Record<VenueId, number | null> = {
      deriv: null,
      binance: null,
      okx: null,
      bybit: null,
    };
    const reconnectTimers = new Set<number>();
    let wsTradeSeq = 0;

    const hasLiveOrConnectingSocket = (venue: VenueId): boolean => {
      const ws = venueSockets[venue];
      return ws !== null && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING);
    };

    const clearVenuePing = (venue: VenueId) => {
      const id = pingIds[venue];
      if (id !== null) {
        window.clearInterval(id);
        pingIds[venue] = null;
      }
    };

    const syncWsStatus = () => {
      if (!active) return;
      setWsLive(activeSockets.size > 0);
      setConnectedVenues(Array.from(activeSockets));
      if (activeSockets.size === 0) {
        primaryVenueRef.current = null;
        setPrimaryVenue(null);
      }
    };

    const venueLastTickAt: Record<VenueId, number> = {
      deriv: 0,
      binance: 0,
      okx: 0,
      bybit: 0,
    };

    const pushCalibratedVenueTick = (venue: VenueId, rawPrice: number, addVol = 0) => {
      if (!active || !Number.isFinite(rawPrice) || rawPrice <= 500) return;
      const nowMs = Date.now();
      venueRawMidRef.current[venue] = rawPrice;
      venueLastTickAt[venue] = nowMs;
      const anchor = spotAnchorRef.current;
      if (
        venue !== 'deriv' &&
        anchor &&
        venueBasisRef.current[venue] === 0 &&
        Math.abs(anchor.price - rawPrice) / rawPrice <= 0.035
      ) {
        venueBasisRef.current[venue] = anchor.price - rawPrice;
      }
      // Prefer real OTC spot stream (Deriv frxXAUUSD) when fresh; auto-failover to calibrated venues.
      const derivFresh = nowMs - venueLastTickAt.deriv < 8_000;
      const binanceFresh = nowMs - venueLastTickAt.binance < 8_000;
      const okxFresh = nowMs - venueLastTickAt.okx < 8_000;
      const primaryVenue: VenueId = derivFresh
        ? 'deriv'
        : binanceFresh
          ? 'binance'
          : okxFresh
            ? 'okx'
            : 'bybit';
      const calibrated = venue === 'deriv' ? rawPrice : rawPrice + venueBasisRef.current[venue];
      if (venue === primaryVenue) {
        lastTickAtRef.current = nowMs;
        if (primaryVenueRef.current !== primaryVenue) {
          primaryVenueRef.current = primaryVenue;
          setPrimaryVenue(primaryVenue);
        }
        commitPriceTick(calibrated, addVol);
      } else if (addVol > 0) {
        // Still accumulate real trade volume from secondary venues without jumping the spot readout
        const refPrice =
          venueRawMidRef.current[primaryVenue] > 500
            ? venueRawMidRef.current[primaryVenue] + venueBasisRef.current[primaryVenue]
            : calibrated;
        commitPriceTick(refPrice, addVol);
      }
    };

    const pushLiveTradePrint = (print: LiveTradePrint) => {
      const q = liveTradeQueueRef.current;
      q.unshift(print);
      if (q.length > 40) q.length = 40;
      const nowMs = performance.now();
      if (nowMs - lastTradeUiFlushMsRef.current < 180) return;
      lastTradeUiFlushMsRef.current = nowMs;

      setTape((prev) => {
        if (!prev) return prev;
        const seenIds = new Set(q.map((n) => n.id));
        const merged = [...q, ...prev.trades.filter((t) => !seenIds.has(t.id))]
          .sort((a, b) => b.timeMs - a.timeMs)
          .slice(0, 40);
        const metrics = computeTapeMetrics(merged);
        return {
          ...prev,
          ...metrics,
          trades: merged,
          fetchedAt: new Date().toISOString(),
        };
      });
    };

    const scheduleReconnect = (fn: () => void, delayMs: number) => {
      if (!active) return;
      const id = window.setTimeout(() => {
        reconnectTimers.delete(id);
        fn();
      }, delayMs);
      reconnectTimers.add(id);
    };

    // 0. Deriv Read-Only Spot Gold Live Stream (frxXAUUSD — zero login, zero trading credentials)
    const connectDeriv = (attempt = 0) => {
      if (!active || hasLiveOrConnectingSocket('deriv')) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const ws = new WebSocket(`wss://ws.derivws.com/websockets/v3?app_id=${DERIV_APP_ID}`);
        venueSockets.deriv = ws;
        ws.onopen = () => {
          activeSockets.add('deriv');
          syncWsStatus();
          ws.send(JSON.stringify({ ticks: 'frxXAUUSD', subscribe: 1 }));
          clearVenuePing('deriv');
          pingIds.deriv = window.setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ ping: 1 }));
            }
          }, 25_000);
        };
        ws.onmessage = (ev) => {
          if (!active) return;
          try {
            const msg = JSON.parse(String(ev.data)) as {
              error?: { message?: string };
              tick?: { quote?: number; bid?: number; ask?: number };
            };
            if (msg.error || !msg.tick) return;
            const bid = Number(msg.tick.bid);
            const ask = Number(msg.tick.ask);
            const quote = Number(msg.tick.quote);
            const spot =
              Number.isFinite(bid) && Number.isFinite(ask) && bid > 500 && ask >= bid
                ? (bid + ask) / 2
                : quote;
            if (!Number.isFinite(spot) || spot <= 500) return;
            const anchorPrice = spotAnchorRef.current?.price;
            if (anchorPrice && !isPriceCompatible(spot, anchorPrice)) return;
            recalibrateVenueBases(spot);
            pushCalibratedVenueTick('deriv', spot, 0);
          } catch (err) {
            recordNonFatal('liveFeed:ws:deriv:frame', err);
          }
        };
        ws.onclose = () => {
          clearVenuePing('deriv');
          if (venueSockets.deriv === ws) venueSockets.deriv = null;
          activeSockets.delete('deriv');
          syncWsStatus();
          scheduleReconnect(() => connectDeriv(attempt + 1), Math.min(12_000, 1_500 * Math.pow(1.5, attempt)));
        };
        ws.onerror = () => ws.close();
      } catch (err) {
        recordNonFatal('liveFeed:ws:deriv:connect', err);
        venueSockets.deriv = null;
      }
    };

    // 1. Binance Combined Live Stream (bookTicker + aggTrade)
    const connectBinance = (attempt = 0) => {
      if (!active || hasLiveOrConnectingSocket('binance')) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const ws = new WebSocket(
          'wss://stream.binance.com:9443/stream?streams=paxgusdt@bookTicker/paxgusdt@aggTrade',
        );
        venueSockets.binance = ws;
        ws.onopen = () => {
          activeSockets.add('binance');
          syncWsStatus();
        };
        ws.onmessage = (ev) => {
          if (!active) return;
          try {
            const msg = JSON.parse(String(ev.data)) as {
              stream?: string;
              data?: {
                b?: string;
                a?: string | number;
                p?: string;
                q?: string;
                m?: boolean;
                T?: number;
                l?: number;
              };
            };
            const d = msg?.data;
            if (!d) return;
            if (msg.stream?.includes('bookTicker')) {
              const bid = Number(d.b);
              const ask = Number(d.a);
              if (bid > 500 && ask > bid) {
                pushCalibratedVenueTick('binance', (bid + ask) / 2, 0);
              }
            } else if (msg.stream?.includes('aggTrade')) {
              const p = Number(d.p);
              const q = Number(d.q);
              const timeMs = Number(d.T) || Date.now();
              if (p > 500 && q > 0) {
                pushCalibratedVenueTick('binance', p, q);
                const aligned = Number((p + venueBasisRef.current.binance).toFixed(2));
                const usd = Math.round(aligned * q);
                wsTradeSeq += 1;
                const aggId = d.a ?? d.l;
                pushLiveTradePrint({
                  id: `ws-bn-${aggId !== undefined ? String(aggId) : `${timeMs}-${wsTradeSeq}`}`,
                  venue: 'Binance',
                  pair: 'PAXG/USDT',
                  side: d.m === false ? 'BUY' : 'SELL',
                  price: aligned,
                  qtyOz: Number(q.toFixed(3)),
                  usd,
                  timeMs,
                  isWhale: usd >= 18_000 || q >= 5,
                });
              }
            }
          } catch (err) {
            recordNonFatal('liveFeed:ws:binance:frame', err);
          }
        };
        ws.onclose = () => {
          if (venueSockets.binance === ws) venueSockets.binance = null;
          activeSockets.delete('binance');
          syncWsStatus();
          scheduleReconnect(() => connectBinance(attempt + 1), Math.min(6000, 900 * Math.pow(1.4, attempt)));
        };
        ws.onerror = () => ws.close();
      } catch (err) {
        recordNonFatal('liveFeed:ws:binance:connect', err);
        venueSockets.binance = null;
      }
    };

    // 2. OKX Public Live Stream (XAUT-USDT tickers + trades)
    const connectOkx = (attempt = 0) => {
      if (!active || hasLiveOrConnectingSocket('okx')) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const ws = new WebSocket('wss://ws.okx.com:8443/ws/v5/public');
        venueSockets.okx = ws;
        ws.onopen = () => {
          activeSockets.add('okx');
          syncWsStatus();
          ws.send(
            JSON.stringify({
              op: 'subscribe',
              args: [
                { channel: 'tickers', instId: 'XAUT-USDT' },
                { channel: 'trades', instId: 'XAUT-USDT' },
              ],
            }),
          );
          clearVenuePing('okx');
          pingIds.okx = window.setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) ws.send('ping');
          }, 20_000);
        };
        ws.onmessage = (ev) => {
          if (!active || ev.data === 'pong') return;
          try {
            const msg = JSON.parse(String(ev.data)) as {
              arg?: { channel?: string };
              data?: Array<{
                bidPx?: string;
                askPx?: string;
                last?: string;
                px?: string;
                sz?: string;
                side?: string;
                ts?: string;
                tradeId?: string;
              }>;
            };
            const row = msg?.data?.[0];
            if (!row) return;
            if (msg.arg?.channel === 'tickers') {
              const bid = Number(row.bidPx);
              const ask = Number(row.askPx);
              const last = Number(row.last);
              const mid = bid > 500 && ask > bid ? (bid + ask) / 2 : last;
              if (mid > 500) pushCalibratedVenueTick('okx', mid, 0);
            } else if (msg.arg?.channel === 'trades') {
              const p = Number(row.px);
              const q = Number(row.sz);
              const timeMs = Number(row.ts) || Date.now();
              if (p > 500 && q > 0) {
                pushCalibratedVenueTick('okx', p, q);
                const aligned = Number((p + venueBasisRef.current.okx).toFixed(2));
                const usd = Math.round(aligned * q);
                wsTradeSeq += 1;
                pushLiveTradePrint({
                  id: `ws-okx-${row.tradeId ?? `${timeMs}-${wsTradeSeq}`}`,
                  venue: 'OKX',
                  pair: 'XAUT/USDT',
                  side: String(row.side ?? '').toLowerCase() === 'buy' ? 'BUY' : 'SELL',
                  price: aligned,
                  qtyOz: Number(q.toFixed(3)),
                  usd,
                  timeMs,
                  isWhale: usd >= 18_000 || q >= 5,
                });
              }
            }
          } catch (err) {
            recordNonFatal('liveFeed:ws:okx:frame', err);
          }
        };
        ws.onclose = () => {
          clearVenuePing('okx');
          if (venueSockets.okx === ws) venueSockets.okx = null;
          activeSockets.delete('okx');
          syncWsStatus();
          scheduleReconnect(() => connectOkx(attempt + 1), Math.min(6000, 1100 * Math.pow(1.4, attempt)));
        };
        ws.onerror = () => ws.close();
      } catch (err) {
        recordNonFatal('liveFeed:ws:okx:connect', err);
        venueSockets.okx = null;
      }
    };

    // 3. Bybit Public Live Stream (tickers.XAUTUSDT)
    const connectBybit = (attempt = 0) => {
      if (!active || hasLiveOrConnectingSocket('bybit')) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const ws = new WebSocket('wss://stream.bybit.com/v5/public/spot');
        venueSockets.bybit = ws;
        ws.onopen = () => {
          activeSockets.add('bybit');
          syncWsStatus();
          ws.send(JSON.stringify({ op: 'subscribe', args: ['tickers.XAUTUSDT'] }));
          clearVenuePing('bybit');
          pingIds.bybit = window.setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: 'ping' }));
          }, 20_000);
        };
        ws.onmessage = (ev) => {
          if (!active) return;
          try {
            const msg = JSON.parse(String(ev.data)) as {
              topic?: string;
              data?: { lastPrice?: string; bid1Price?: string; ask1Price?: string };
            };
            const d = msg?.data;
            if (!d || !msg.topic?.startsWith('tickers.')) return;
            const bid = Number(d.bid1Price);
            const ask = Number(d.ask1Price);
            const last = Number(d.lastPrice);
            const mid = bid > 500 && ask > bid ? (bid + ask) / 2 : last;
            if (mid > 500) pushCalibratedVenueTick('bybit', mid, 0);
          } catch (err) {
            recordNonFatal('liveFeed:ws:bybit:frame', err);
          }
        };
        ws.onclose = () => {
          clearVenuePing('bybit');
          if (venueSockets.bybit === ws) venueSockets.bybit = null;
          activeSockets.delete('bybit');
          syncWsStatus();
          scheduleReconnect(() => connectBybit(attempt + 1), Math.min(6000, 1200 * Math.pow(1.4, attempt)));
        };
        ws.onerror = () => ws.close();
      } catch (err) {
        recordNonFatal('liveFeed:ws:bybit:connect', err);
        venueSockets.bybit = null;
      }
    };

    let proxyBackoffUntil = 0;
    let proxyBackoffLevel = 0;
    let lastQuoteOkAt = 0;
    let lastDepthOkAt = 0;
    let lastTapeOkAt = 0;
    let lastVisPollAt = 0;

    const noteProxyRateLimit = () => {
      proxyBackoffLevel = Math.min(3, proxyBackoffLevel + 1);
      const waitMs = Math.min(180_000, 45_000 * Math.pow(2, proxyBackoffLevel - 1));
      proxyBackoffUntil = Date.now() + waitMs;
    };

    const noteProxySuccess = () => {
      proxyBackoffLevel = 0;
    };

    const pollQuote = async (force = false) => {
      if (!active || quoteInFlight || datasetIsFallbackRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now < proxyBackoffUntil) return;
      const minIntervalMs = activeSockets.size > 0 ? 60_000 : 20_000;
      if (!force && now - lastQuoteOkAt < minIntervalMs) return;
      quoteInFlight = true;
      try {
        const res = await fetch(`/api/market/quote?symbol=${encodeURIComponent(symbol)}`);
        if (res.status === 429) {
          noteProxyRateLimit();
          return;
        }
        if (!res.ok || !active) return;
        const ct = res.headers.get('content-type') ?? '';
        if (!ct.includes('application/json')) {
          noteProxyRateLimit();
          return;
        }
        const q = (await res.json()) as { symbol: MarketSymbol; price: number; isLive: boolean; source?: string };
        if (!active || !q.isLive || !Number.isFinite(q.price) || q.symbol !== symbol) return;
        lastQuoteOkAt = Date.now();
        noteProxySuccess();
        recalibrateVenueBases(q.price);
        // Always update directly if no active WS stream OR if spot feed is a true XAU consensus feed
        if (activeSockets.size === 0 || !q.source?.includes('Binance')) {
          commitPriceTick(q.price, 0);
        }
      } catch (err) {
        recordNonFatal('liveFeed:pollQuote', err);
      } finally {
        quoteInFlight = false;
      }
    };

    const pollDepth = async (force = false) => {
      if (!active || depthInFlight) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (!force && now - lastDepthOkAt < 45_000) return;
      depthInFlight = true;
      try {
        if (now >= proxyBackoffUntil) {
          const res = await fetch(`/api/market/depth?symbol=${encodeURIComponent(symbol)}`);
          if (res.status === 429) {
            noteProxyRateLimit();
          } else if (res.ok && active) {
            const ct = res.headers.get('content-type') ?? '';
            if (!ct.includes('application/json')) {
              noteProxyRateLimit();
            } else {
              const d = (await res.json()) as MarketDepthSnapshot;
              if (active && d?.isLive && Array.isArray(d.venues) && d.venues.length > 0) {
                lastDepthOkAt = Date.now();
                noteProxySuccess();
                setDepth(d);
                if (d.spotConsensus && Number.isFinite(d.spotConsensus)) {
                  recalibrateVenueBases(d.spotConsensus);
                }
                return;
              }
            }
          }
        }
        const direct = await fetchDirectBinanceDepthFallback(symbol);
        if (active && direct) {
          lastDepthOkAt = Date.now();
          setDepth(direct);
        }
      } catch (err) {
        recordNonFatal('liveFeed:pollDepth', err);
        const direct = await fetchDirectBinanceDepthFallback(symbol);
        if (active && direct) {
          lastDepthOkAt = Date.now();
          setDepth(direct);
        }
      } finally {
        depthInFlight = false;
      }
    };

    const pollTape = async (force = false) => {
      if (!active || tapeInFlight) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (!force && now - lastTapeOkAt < 45_000) return;
      tapeInFlight = true;
      try {
        if (now >= proxyBackoffUntil) {
          const res = await fetch(`/api/market/trades?symbol=${encodeURIComponent(symbol)}`);
          if (res.status === 429) {
            noteProxyRateLimit();
          } else if (res.ok && active) {
            const ct = res.headers.get('content-type') ?? '';
            if (!ct.includes('application/json')) {
              noteProxyRateLimit();
            } else {
              const tp = (await res.json()) as MarketTapeSnapshot;
              if (active && tp?.isLive && Array.isArray(tp.trades) && tp.trades.length > 0) {
                lastTapeOkAt = Date.now();
                noteProxySuccess();
                setTape(tp);
                return;
              }
            }
          }
        }
        const direct = await fetchDirectBinanceTradesFallback(symbol);
        if (active && direct) {
          lastTapeOkAt = Date.now();
          setTape(direct);
        }
      } catch (err) {
        recordNonFatal('liveFeed:pollTape', err);
        const direct = await fetchDirectBinanceTradesFallback(symbol);
        if (active && direct) {
          lastTapeOkAt = Date.now();
          setTape(direct);
        }
      } finally {
        tapeInFlight = false;
      }
    };

    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        const now = Date.now();
        if (now - lastVisPollAt >= 5_000) {
          lastVisPollAt = now;
          void pollQuote(false);
          void pollDepth(false);
          void pollTape(false);
        }
        if (!hasLiveOrConnectingSocket('deriv')) connectDeriv(0);
        if (!hasLiveOrConnectingSocket('binance')) connectBinance(0);
        if (!hasLiveOrConnectingSocket('okx')) connectOkx(0);
        if (!hasLiveOrConnectingSocket('bybit')) connectBybit(0);
      }
    };

    connectDeriv(0);
    connectBinance(0);
    connectOkx(0);
    connectBybit(0);
    // Stagger initial proxy polls well after page load so preview proxy never bursts
    const initQuoteTimer = window.setTimeout(() => void pollQuote(true), 3_500);
    const initDepthTimer = window.setTimeout(() => void pollDepth(true), 6_000);
    const initTapeTimer = window.setTimeout(() => void pollTape(true), 8_500);

    const quoteTimer = window.setInterval(() => {
      void pollQuote(false);
    }, 20_000);
    const depthTimer = window.setInterval(() => {
      void pollDepth(false);
    }, 45_000);
    const tapeTimer = window.setInterval(() => {
      void pollTape(false);
    }, 45_000);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      active = false;
      liveTradeQueueRef.current = [];
      window.clearTimeout(initQuoteTimer);
      window.clearTimeout(initDepthTimer);
      window.clearTimeout(initTapeTimer);
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      if (uiFlushTimerRef.current !== null) {
        window.clearTimeout(uiFlushTimerRef.current);
        uiFlushTimerRef.current = null;
      }
      reconnectTimers.forEach((id) => window.clearTimeout(id));
      reconnectTimers.clear();
      (['deriv', 'binance', 'okx', 'bybit'] as VenueId[]).forEach((venue) => {
        clearVenuePing(venue);
        const ws = venueSockets[venue];
        venueSockets[venue] = null;
        if (ws) {
          try {
            ws.onclose = null;
            ws.onerror = null;
            ws.close();
          } catch (err) {
            recordNonFatal(`liveFeed:ws:${venue}:close`, err);
          }
        }
      });
      activeSockets.clear();
      window.clearInterval(quoteTimer);
      window.clearInterval(depthTimer);
      window.clearInterval(tapeTimer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [symbol, tab, commitPriceTick, recalibrateVenueBases]);

  const resetLiveTick = useCallback(() => {
    pendingPriceRef.current = null;
    pendingUiPriceRef.current = null;
    if (uiFlushTimerRef.current !== null) {
      window.clearTimeout(uiFlushTimerRef.current);
      uiFlushTimerRef.current = null;
    }
    setLiveTick((prev) => (prev === null ? prev : null));
    setLivePriceOverride((prev) => (prev === null ? prev : null));
  }, []);

  const setDatasetIsFallback = useCallback((value: boolean) => {
    datasetIsFallbackRef.current = value;
  }, []);

  return useMemo(
    () => ({
      wsConnected: Boolean(wsLive || depth?.isLive || tape?.isLive),
      primaryVenue,
      connectedVenues,
      lastTickAt,
      liveTick,
      livePriceOverride,
      depth,
      tape,
      subscribeLiveTick,
      resetLiveTick,
      setDatasetIsFallback,
    }),
    [
      wsLive,
      primaryVenue,
      connectedVenues,
      lastTickAt,
      depth,
      tape,
      liveTick,
      livePriceOverride,
      subscribeLiveTick,
      resetLiveTick,
      setDatasetIsFallback,
    ],
  );
}
