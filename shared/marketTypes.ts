import type { ConnectionStatusKey, IntervalKey, RawCandle, SymbolKey } from './marketCandleMath.ts';

export type { ConnectionStatusKey, IntervalKey, RawCandle, SymbolKey };

export interface CandlesPayload {
  symbol: SymbolKey;
  interval: IntervalKey;
  candles: RawCandle[];
  source: string;
  spotPrice: number | null;
  basisCalibrated: boolean;
  isLive: boolean;
  isFallback: boolean;
  change24hPct: number;
  fetchedAt: string;
  warning?: string;
  connectionStatus?: ConnectionStatusKey;
}

export interface QuotePayload {
  symbol: SymbolKey;
  price: number;
  source: string;
  isLive: boolean;
  fetchedAt: string;
  consensusCount?: number;
  spotSpreadUsd?: number;
}

export interface DepthLevel {
  price: number;
  qtyOz: number;
  usd: number;
  cumOz: number;
  depthPct: number;
  venuesCount: number;
}

export interface ExchangeDepthSummary {
  id: string;
  venue: string;
  pair: string;
  bestBid: number;
  bestAsk: number;
  mid: number;
  spreadUsd: number;
  spreadBps: number;
  basisToSpot: number;
  bidQtyOz: number;
  askQtyOz: number;
  imbalance: number;
}

export interface LiquidityWall {
  price: number;
  qtyOz: number;
  usd: number;
}

export interface MarketDepthPayload {
  symbol: SymbolKey;
  spotConsensus: number | null;
  spotSourcesCount: number;
  spotSpreadUsd: number;
  bestBid: number;
  bestAsk: number;
  midPrice: number;
  microprice: number;
  spreadUsd: number;
  spreadBps: number;
  totalBidOz: number;
  totalAskOz: number;
  totalBidUsd: number;
  totalAskUsd: number;
  imbalance: number;
  buyPressurePct: number;
  bidWall: LiquidityWall | null;
  askWall: LiquidityWall | null;
  bids: DepthLevel[];
  asks: DepthLevel[];
  venues: ExchangeDepthSummary[];
  venueCount: number;
  basisAligned: boolean;
  isLive: boolean;
  fetchedAt: string;
}

export interface LiveTradePrint {
  id: string;
  venue: string;
  pair: string;
  side: 'BUY' | 'SELL';
  price: number;
  qtyOz: number;
  usd: number;
  timeMs: number;
  isWhale: boolean;
}

export interface MarketTradesPayload {
  symbol: SymbolKey;
  spotConsensus: number | null;
  venueCount: number;
  venues: string[];
  basisAligned: boolean;
  tradeCount: number;
  buyOz: number;
  sellOz: number;
  buyUsd: number;
  sellUsd: number;
  deltaOz: number;
  deltaPct: number; // -100..+100
  buyAggressionPct: number; // 0..100
  vwap: number;
  tradeVelocityPerMin: number;
  largeTradesCount: number;
  whaleBias: 'BUY' | 'SELL' | 'NEUTRAL';
  trades: LiveTradePrint[];
  isLive: boolean;
  fetchedAt: string;
}

export interface MarketApiKeys {
  twelveDataApiKey?: string;
}
