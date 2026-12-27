import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { isPriceCompatible } from '../services/marketClient';
import type { ActiveTab, BtcOrderflowLive, Candle, MarketDataset, MarketSymbol, Timeframe } from '../quant/types';

interface OrderflowBuffer {
  topBidUsd: number;
  topAskUsd: number;
  bidAskImbalancePct: number;
  trades: Array<{ ts: number; usd: number; isBuy: boolean }>;
  dirty: boolean;
}

const EMPTY_ORDERFLOW: OrderflowBuffer = {
  topBidUsd: 0,
  topAskUsd: 0,
  bidAskImbalancePct: 0,
  trades: [],
  dirty: false,
};

interface UseLiveMarketFeedOptions {
  tab: ActiveTab;
  symbol: MarketSymbol;
  interval: Timeframe;
  dataset: MarketDataset | null;
  setDataset: Dispatch<SetStateAction<MarketDataset | null>>;
  clientMarketCacheRef: MutableRefObject<Map<string, { dataset: MarketDataset; cachedAt: number }>>;
}

interface UseLiveMarketFeedResult {
  wsConnected: boolean;
  liveTick: Candle | null;
  livePriceOverride: number | null;
  btcOrderflow: BtcOrderflowLive | null;
  resetLiveTick: () => void;
  setDatasetIsFallback: (value: boolean) => void;
}

export function useLiveMarketFeed({
  tab,
  symbol,
  interval,
  dataset,
  setDataset,
  clientMarketCacheRef,
}: UseLiveMarketFeedOptions): UseLiveMarketFeedResult {
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [liveTick, setLiveTick] = useState<Candle | null>(null);
  const [livePriceOverride, setLivePriceOverride] = useState<number | null>(null);
  const [btcOrderflow, setBtcOrderflow] = useState<BtcOrderflowLive | null>(null);

  const pendingTickRef = useRef<Candle | null>(null);
  const orderflowRef = useRef<OrderflowBuffer>({ ...EMPTY_ORDERFLOW, trades: [] });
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

  // Real-time public WebSocket streaming for BTCUSD (kline + top-20 depth + aggTrade delta)
  useEffect(() => {
    setWsConnected((prev) => (prev ? false : prev));
    orderflowRef.current = { ...EMPTY_ORDERFLOW, trades: [] };
    setBtcOrderflow((prev) => (prev === null ? prev : null));
    if (tab !== 'terminal' || symbol !== 'BTCUSD') return;

    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let reconnectAttempt = 0;
    let lastHeaderPriceMs = 0;
    pendingTickRef.current = null;

    const tickFlushTimer = window.setInterval(() => {
      if (closed || !pendingTickRef.current) return;
      const tick = pendingTickRef.current;
      pendingTickRef.current = null;
      const ref = lastCandleRef.current;
      if (datasetIsFallbackRef.current) return;
      if (ref && ref.symbol === 'BTCUSD' && !isPriceCompatible(tick.close, ref.candle.close)) return;
      setLiveTick(tick);
      const nowMs = Date.now();
      if (nowMs - lastHeaderPriceMs >= 380) {
        lastHeaderPriceMs = nowMs;
        setLivePriceOverride(tick.close);
      }
    }, 100);

    const flushTimer = window.setInterval(() => {
      if (closed || !orderflowRef.current.dirty) return;
      orderflowRef.current.dirty = false;
      const nowMs = Date.now();
      const cutoff = nowMs - 60_000;
      const recent = orderflowRef.current.trades.filter((tr) => tr.ts >= cutoff);
      orderflowRef.current.trades = recent;

      let buyUsd = 0;
      let sellUsd = 0;
      for (const tr of recent) {
        if (tr.isBuy) buyUsd += tr.usd;
        else sellUsd += tr.usd;
      }
      const totalTradeUsd = buyUsd + sellUsd;
      const liveBuyDeltaPct = totalTradeUsd > 0 ? Math.round((buyUsd / totalTradeUsd) * 100) : 50;

      setBtcOrderflow({
        bidAskImbalancePct: Number(orderflowRef.current.bidAskImbalancePct.toFixed(1)),
        topBidUsd: Math.round(orderflowRef.current.topBidUsd),
        topAskUsd: Math.round(orderflowRef.current.topAskUsd),
        liveBuyDeltaPct,
        netDeltaUsd: Math.round(buyUsd - sellUsd),
        tradeCount: recent.length,
        updatedAt: nowMs,
      });
    }, 2200);

    const connectWs = () => {
      if (closed) return;
      try {
        const streams = `btcusdt@kline_${interval}/btcusdt@depth20@1000ms/btcusdt@aggTrade`;
        ws = new WebSocket(`wss://data-stream.binance.vision/stream?streams=${streams}`);
        ws.onopen = () => {
          reconnectAttempt = 0;
          if (!closed) setWsConnected(true);
        };
        ws.onmessage = (event) => {
          try {
            const envelope = JSON.parse(String(event.data)) as {
              stream?: string;
              data?: {
                k?: { t: number; o: string; h: string; l: string; c: string; v: string; x?: boolean };
                bids?: Array<[string, string]>;
                asks?: Array<[string, string]>;
                p?: string;
                q?: string;
                m?: boolean;
                T?: number;
              };
            };
            const stream = envelope.stream ?? '';
            const payload = envelope.data ?? (envelope as unknown as typeof envelope.data);
            if (!payload) return;

            if (stream.includes('@depth20') || (Array.isArray(payload.bids) && Array.isArray(payload.asks))) {
              let bidSum = 0;
              let askSum = 0;
              for (const [p, q] of payload.bids ?? []) {
                const val = Number(p) * Number(q);
                if (Number.isFinite(val) && val > 0) bidSum += val;
              }
              for (const [p, q] of payload.asks ?? []) {
                const val = Number(p) * Number(q);
                if (Number.isFinite(val) && val > 0) askSum += val;
              }
              const denom = Math.max(1, bidSum + askSum);
              orderflowRef.current.topBidUsd = bidSum;
              orderflowRef.current.topAskUsd = askSum;
              orderflowRef.current.bidAskImbalancePct = ((bidSum - askSum) / denom) * 100;
              orderflowRef.current.dirty = true;
              return;
            }

            if (stream.includes('@aggTrade') && payload.p && payload.q) {
              const usd = Number(payload.p) * Number(payload.q);
              if (Number.isFinite(usd) && usd > 0) {
                const arr = orderflowRef.current.trades;
                arr.push({
                  ts: typeof payload.T === 'number' ? payload.T : Date.now(),
                  usd,
                  isBuy: payload.m === false,
                });
                if (arr.length > 600) {
                  arr.splice(0, arr.length - 600);
                }
                orderflowRef.current.dirty = true;
              }
              return;
            }

            const k = payload.k;
            if (!k) return;
            const tSec = Math.floor(k.t / 1000);
            const open = Number(k.o);
            const high = Number(k.h);
            const low = Number(k.l);
            const close = Number(k.c);
            const volume = Number(k.v);
            if (!Number.isFinite(close) || close <= 0) return;

            pendingTickRef.current = { time: tSec, open, high, low, close, volume };

            if (k.x) {
              setDataset((prev) => {
                if (!prev || prev.isFallback || prev.symbol !== 'BTCUSD' || prev.interval !== interval) return prev;
                const last = prev.candles[prev.candles.length - 1];
                if (last && !isPriceCompatible(close, last.close)) return prev;
                const candles = [...prev.candles];
                const incoming = { time: tSec, open, high, low, close, volume };
                if (last && last.time === tSec) candles[candles.length - 1] = incoming;
                else if (!last || tSec > last.time) candles.push(incoming);
                const next = { ...prev, candles, spotPrice: close, isLive: true };
                clientMarketCacheRef.current.set(`${prev.symbol}:${prev.interval}:${candles.length}`, {
                  dataset: next,
                  cachedAt: Date.now(),
                });
                return next;
              });
            }
          } catch {
            // ignore malformed WS frames
          }
        };
        ws.onerror = () => {
          if (!closed) setWsConnected(false);
        };
        ws.onclose = () => {
          if (closed) return;
          setWsConnected(false);
          if (reconnectAttempt < 4) {
            const delay = 1400 * Math.pow(2, reconnectAttempt);
            reconnectAttempt += 1;
            reconnectTimer = window.setTimeout(connectWs, delay);
          }
        };
      } catch {
        setWsConnected(false);
      }
    };

    connectWs();

    return () => {
      closed = true;
      pendingTickRef.current = null;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      window.clearInterval(tickFlushTimer);
      window.clearInterval(flushTimer);
      setWsConnected((prev) => (prev ? false : prev));
      setBtcOrderflow((prev) => (prev === null ? prev : null));
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        ws.close();
      }
    };
  }, [symbol, interval, tab, setDataset, clientMarketCacheRef]);

  // Lightweight quote polling fallback whenever WebSocket is unavailable
  useEffect(() => {
    if (tab !== 'terminal' || wsConnected) return;
    let active = true;
    let inFlight = false;

    const pollQuote = async () => {
      if (!active || inFlight || datasetIsFallbackRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      inFlight = true;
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
        inFlight = false;
      }
    };

    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void pollQuote();
      }
    };

    const timer = window.setInterval(() => {
      void pollQuote();
    }, 1500);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [symbol, tab, wsConnected]);

  const resetLiveTick = useCallback(() => {
    setLiveTick((prev) => (prev === null ? prev : null));
    setLivePriceOverride((prev) => (prev === null ? prev : null));
  }, []);

  const setDatasetIsFallback = useCallback((value: boolean) => {
    datasetIsFallbackRef.current = value;
  }, []);

  return useMemo(
    () => ({
      wsConnected,
      liveTick,
      livePriceOverride,
      btcOrderflow,
      resetLiveTick,
      setDatasetIsFallback,
    }),
    [wsConnected, liveTick, livePriceOverride, btcOrderflow, resetLiveTick, setDatasetIsFallback],
  );
}
