import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isPriceCompatible } from '../services/marketClient';
import type {
  ActiveTab,
  Candle,
  MarketDataset,
  MarketDepthSnapshot,
  MarketSymbol,
  MarketTapeSnapshot,
} from '../quant/types';

interface UseLiveMarketFeedOptions {
  tab: ActiveTab;
  symbol: MarketSymbol;
  dataset: MarketDataset | null;
}

interface UseLiveMarketFeedResult {
  wsConnected: boolean;
  liveTick: Candle | null;
  livePriceOverride: number | null;
  depth: MarketDepthSnapshot | null;
  tape: MarketTapeSnapshot | null;
  resetLiveTick: () => void;
  setDatasetIsFallback: (value: boolean) => void;
}

async function fetchDirectBinanceTradesFallback(symbol: MarketSymbol): Promise<MarketTapeSnapshot | null> {
  try {
    const res = await fetch('https://data-api.binance.vision/api/v3/trades?symbol=PAXGUSDT&limit=40', {
      signal: AbortSignal.timeout(2500),
    });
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
    let buyOz = 0;
    let sellOz = 0;
    let buyUsd = 0;
    let sellUsd = 0;
    let pvSum = 0;
    let whaleBuyOz = 0;
    let whaleSellOz = 0;
    let largeTradesCount = 0;
    for (const t of trades) {
      pvSum += t.price * t.qtyOz;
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
    const spanMin = Math.max(0.25, (trades[0].timeMs - trades[trades.length - 1].timeMs) / 60_000);
    return {
      symbol,
      spotConsensus: null,
      venueCount: 1,
      venues: ['Binance'],
      basisAligned: false,
      tradeCount: trades.length,
      buyOz: Number(buyOz.toFixed(2)),
      sellOz: Number(sellOz.toFixed(2)),
      buyUsd: Math.round(buyUsd),
      sellUsd: Math.round(sellUsd),
      deltaOz: Number((buyOz - sellOz).toFixed(2)),
      deltaPct: totalOz > 0 ? Math.round(((buyOz - sellOz) / totalOz) * 100) : 0,
      buyAggressionPct: totalOz > 0 ? Math.round((buyOz / totalOz) * 100) : 50,
      vwap: totalOz > 0 ? Number((pvSum / totalOz).toFixed(2)) : trades[0].price,
      tradeVelocityPerMin: Number(Math.min(999, trades.length / spanMin).toFixed(1)),
      largeTradesCount,
      whaleBias:
        whaleBuyOz + whaleSellOz <= 0
          ? 'NEUTRAL'
          : whaleBuyOz > whaleSellOz * 1.35
            ? 'BUY'
            : whaleSellOz > whaleBuyOz * 1.35
              ? 'SELL'
              : 'NEUTRAL',
      trades,
      isLive: true,
      fetchedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

async function fetchDirectBinanceDepthFallback(symbol: MarketSymbol): Promise<MarketDepthSnapshot | null> {
  try {
    const res = await fetch('https://data-api.binance.vision/api/v3/depth?symbol=PAXGUSDT&limit=50', {
      signal: AbortSignal.timeout(2500),
    });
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
  } catch {
    return null;
  }
}

export function useLiveMarketFeed({
  tab,
  symbol,
  dataset,
}: UseLiveMarketFeedOptions): UseLiveMarketFeedResult {
  const [liveTick, setLiveTick] = useState<Candle | null>(null);
  const [livePriceOverride, setLivePriceOverride] = useState<number | null>(null);
  const [depth, setDepth] = useState<MarketDepthSnapshot | null>(null);
  const [tape, setTape] = useState<MarketTapeSnapshot | null>(null);

  const lastCandleRef = useRef<{ symbol: MarketSymbol; candle: Candle } | null>(null);
  const datasetIsFallbackRef = useRef<boolean>(false);

  useEffect(() => {
    datasetIsFallbackRef.current = Boolean(dataset?.isFallback);
    if (dataset && dataset.candles.length > 0) {
      lastCandleRef.current = {
        symbol: dataset.symbol,
        candle: dataset.candles[dataset.candles.length - 1],
      };
    } else {
      lastCandleRef.current = null;
    }
  }, [dataset]);

  // Lightweight live quote polling + Multi-Exchange L2 Depth polling for XAUUSD terminal
  useEffect(() => {
    if (tab !== 'terminal') return;
    let active = true;
    let quoteInFlight = false;
    let depthInFlight = false;
    let tapeInFlight = false;

    const pollQuote = async () => {
      if (!active || quoteInFlight || datasetIsFallbackRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      quoteInFlight = true;
      try {
        const res = await fetch(`/api/market/quote?symbol=${encodeURIComponent(symbol)}`);
        if (!res.ok || !active) return;
        const q = (await res.json()) as { symbol: MarketSymbol; price: number; isLive: boolean };
        if (!active || !q.isLive || !Number.isFinite(q.price) || q.symbol !== symbol) return;
        const ref = lastCandleRef.current;
        if (ref && ref.symbol === symbol && !isPriceCompatible(q.price, ref.candle.close)) return;
        setLivePriceOverride(q.price);
        if (ref && ref.symbol === symbol) {
          const last = ref.candle;
          setLiveTick({
            time: last.time,
            open: last.open,
            high: Math.max(last.high, q.price),
            low: Math.min(last.low, q.price),
            close: q.price,
            volume: last.volume,
          });
        }
      } catch {
        // Silent background tick error
      } finally {
        quoteInFlight = false;
      }
    };

    const pollDepth = async () => {
      if (!active || depthInFlight) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      depthInFlight = true;
      try {
        const res = await fetch(`/api/market/depth?symbol=${encodeURIComponent(symbol)}`);
        if (res.ok && active) {
          const d = (await res.json()) as MarketDepthSnapshot;
          if (active && d?.isLive && Array.isArray(d.venues) && d.venues.length > 0) {
            setDepth(d);
            return;
          }
        }
        const direct = await fetchDirectBinanceDepthFallback(symbol);
        if (active && direct) setDepth(direct);
      } catch {
        const direct = await fetchDirectBinanceDepthFallback(symbol);
        if (active && direct) setDepth(direct);
      } finally {
        depthInFlight = false;
      }
    };

    const pollTape = async () => {
      if (!active || tapeInFlight) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      tapeInFlight = true;
      try {
        const res = await fetch(`/api/market/trades?symbol=${encodeURIComponent(symbol)}`);
        if (res.ok && active) {
          const tp = (await res.json()) as MarketTapeSnapshot;
          if (active && tp?.isLive && Array.isArray(tp.trades) && tp.trades.length > 0) {
            setTape(tp);
            return;
          }
        }
        const direct = await fetchDirectBinanceTradesFallback(symbol);
        if (active && direct) setTape(direct);
      } catch {
        const direct = await fetchDirectBinanceTradesFallback(symbol);
        if (active && direct) setTape(direct);
      } finally {
        tapeInFlight = false;
      }
    };

    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void pollQuote();
        void pollDepth();
        void pollTape();
      }
    };

    void pollDepth();
    void pollTape();
    const quoteTimer = window.setInterval(() => {
      void pollQuote();
    }, 1500);
    const depthTimer = window.setInterval(() => {
      void pollDepth();
    }, 2500);
    const tapeTimer = window.setInterval(() => {
      void pollTape();
    }, 2500);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      window.clearInterval(quoteTimer);
      window.clearInterval(depthTimer);
      window.clearInterval(tapeTimer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [symbol, tab]);

  const resetLiveTick = useCallback(() => {
    setLiveTick((prev) => (prev === null ? prev : null));
    setLivePriceOverride((prev) => (prev === null ? prev : null));
  }, []);

  const setDatasetIsFallback = useCallback((value: boolean) => {
    datasetIsFallbackRef.current = value;
  }, []);

  return useMemo(
    () => ({
      wsConnected: Boolean(depth?.isLive || tape?.isLive),
      liveTick,
      livePriceOverride,
      depth,
      tape,
      resetLiveTick,
      setDatasetIsFallback,
    }),
    [depth, tape, liveTick, livePriceOverride, resetLiveTick, setDatasetIsFallback],
  );
}
