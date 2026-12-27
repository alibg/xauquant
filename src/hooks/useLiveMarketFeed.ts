import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isPriceCompatible } from '../services/marketClient';
import type { ActiveTab, Candle, MarketDataset, MarketSymbol } from '../quant/types';

interface UseLiveMarketFeedOptions {
  tab: ActiveTab;
  symbol: MarketSymbol;
  dataset: MarketDataset | null;
}

interface UseLiveMarketFeedResult {
  wsConnected: boolean;
  liveTick: Candle | null;
  livePriceOverride: number | null;
  resetLiveTick: () => void;
  setDatasetIsFallback: (value: boolean) => void;
}

export function useLiveMarketFeed({
  tab,
  symbol,
  dataset,
}: UseLiveMarketFeedOptions): UseLiveMarketFeedResult {
  const [liveTick, setLiveTick] = useState<Candle | null>(null);
  const [livePriceOverride, setLivePriceOverride] = useState<number | null>(null);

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

  // Lightweight live quote polling for XAUUSD terminal
  useEffect(() => {
    if (tab !== 'terminal') return;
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
      wsConnected: false,
      liveTick,
      livePriceOverride,
      resetLiveTick,
      setDatasetIsFallback,
    }),
    [liveTick, livePriceOverride, resetLiveTick, setDatasetIsFallback],
  );
}
