import type {
  BacktestTrade,
  Candle,
  EngineSettings,
  QuantSignal,
  Timeframe,
} from './types';

export function getMaxHoldBars(interval: Timeframe): number {
  switch (interval) {
    case '1m':
      return 45;
    case '5m':
      return 48;
    case '15m':
    case '30m':
    case '1h':
      return 52;
    case '4h':
      return 48;
    case '1d':
      return 42;
    case '1w':
      return 36;
  }
}

export interface ResolvedTradeOutcome {
  signalId: string;
  isClosed: boolean;
  inBacktest: boolean;
  exitReason: BacktestTrade['exitReason'];
  statusTag: string;
  exitBarIdx: number;
  exitTime: number;
  exitPrice: number;
  stopLossUsed: number;
  targetPrice: number;
  tp1Hit: boolean;
  barsHeld: number;
  netR: number;
  isWin: boolean;
}

export function getTradeStatusTag(reason: BacktestTrade['exitReason']): string {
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

const DEFAULT_REPLAY_SETTINGS: Pick<
  EngineSettings,
  'targetTp' | 'usePartialTp' | 'useBreakeven' | 'spreadCost' | 'commissionPct'
> = {
  targetTp: 'TP2',
  usePartialTp: true,
  useBreakeven: true,
  spreadCost: 0,
  commissionPct: 0,
};

/**
 * Strictly causal single-source-of-truth outcome resolver for any QuantSignal.
 * - Uses the exact backtest trade if it was executed in `trades`.
 * - Otherwise deterministically replays forward from `barIndex + 1` to `candles.length - 1`
 *   using the exact same conservative SL-first rules as `engine.ts` so a stopped-out or
 *   expired signal can NEVER be mislabeled as "LIVE" on the chart or in popovers.
 */
export function resolveSignalOutcome(
  signal: QuantSignal,
  candles: Candle[],
  backtestTrade: BacktestTrade | null | undefined,
  settings?: Partial<
    Pick<
      EngineSettings,
      'targetTp' | 'usePartialTp' | 'useBreakeven' | 'spreadCost' | 'commissionPct'
    >
  >,
  livePrice?: number | null,
  timeToIdx?: Map<number, number>,
): ResolvedTradeOutcome {
  const n = candles.length;
  const lastIdx = Math.max(0, n - 1);
  const startIdx = Math.min(lastIdx, Math.max(0, signal.barIndex));
  const isShort = signal.direction === 'TOP_SHORT';

  const cfg = {
    targetTp: settings?.targetTp ?? DEFAULT_REPLAY_SETTINGS.targetTp,
    usePartialTp: settings?.usePartialTp ?? DEFAULT_REPLAY_SETTINGS.usePartialTp,
    useBreakeven: settings?.useBreakeven ?? DEFAULT_REPLAY_SETTINGS.useBreakeven,
    spreadCost: settings?.spreadCost ?? DEFAULT_REPLAY_SETTINGS.spreadCost,
    commissionPct: settings?.commissionPct ?? DEFAULT_REPLAY_SETTINGS.commissionPct,
  };

  const targetPrice =
    cfg.targetTp === 'TP1'
      ? signal.tp1
      : cfg.targetTp === 'TP3'
        ? signal.tp3
        : signal.tp2;

  if (backtestTrade && backtestTrade.exitReason !== 'OPEN') {
    const exactExit = timeToIdx?.get(backtestTrade.exitTime);
    const exitBarIdx =
      exactExit !== undefined
        ? exactExit
        : Math.max(
            startIdx,
            candles.findIndex((c) => c.time >= backtestTrade.exitTime),
          );
    const safeExitIdx = exitBarIdx >= 0 ? Math.min(lastIdx, exitBarIdx) : lastIdx;
    return {
      signalId: signal.id,
      isClosed: true,
      inBacktest: true,
      exitReason: backtestTrade.exitReason,
      statusTag: getTradeStatusTag(backtestTrade.exitReason),
      exitBarIdx: safeExitIdx,
      exitTime: backtestTrade.exitTime,
      exitPrice: backtestTrade.exitPrice,
      stopLossUsed: backtestTrade.stopLoss,
      targetPrice: backtestTrade.targetPrice,
      tp1Hit:
        backtestTrade.exitReason === 'TP' ||
        backtestTrade.exitReason === 'TP1+TP' ||
        backtestTrade.exitReason === 'TP1+BE' ||
        backtestTrade.exitReason === 'TP1+TO',
      barsHeld: backtestTrade.barsHeld,
      netR: Number(backtestTrade.netR.toFixed(2)),
      isWin: backtestTrade.netR > 0,
    };
  }

  let currentStop = signal.stopLoss;
  let breakevenActive = false;
  let partialTaken = false;
  let realizedPartialR = 0;
  let exitReason: BacktestTrade['exitReason'] = 'OPEN';
  let exitBarIdx = lastIdx;
  let exitPrice =
    livePrice !== null && livePrice !== undefined && Number.isFinite(livePrice)
      ? livePrice
      : (candles[lastIdx]?.close ?? signal.entry);

  for (let i = startIdx + 1; i < n; i++) {
    const c = candles[i];
    const slHit = isShort ? c.high >= currentStop : c.low <= currentStop;
    const tp1Hit = isShort ? c.low <= signal.tp1 : c.high >= signal.tp1;
    const tpHit = isShort ? c.low <= targetPrice : c.high >= targetPrice;

    if (slHit) {
      exitReason = partialTaken ? 'TP1+BE' : breakevenActive ? 'BE' : 'SL';
      exitPrice = currentStop;
      exitBarIdx = i;
      break;
    }

    if (cfg.usePartialTp && cfg.targetTp !== 'TP1' && !partialTaken && tp1Hit) {
      const beOffset = (cfg.spreadCost + signal.entry * (cfg.commissionPct / 100)) * 1.05;
      partialTaken = true;
      realizedPartialR = 0.5 * signal.rr1;
      currentStop = isShort ? signal.entry - beOffset : signal.entry + beOffset;
      breakevenActive = true;
    } else if (tpHit) {
      exitReason = partialTaken ? 'TP1+TP' : 'TP';
      exitPrice = targetPrice;
      exitBarIdx = i;
      break;
    } else if (i - startIdx >= getMaxHoldBars(signal.interval)) {
      exitReason = partialTaken ? 'TP1+TO' : 'TIMEOUT';
      exitPrice = c.close;
      exitBarIdx = i;
      break;
    } else if (
      cfg.useBreakeven &&
      cfg.targetTp !== 'TP1' &&
      !partialTaken &&
      !breakevenActive &&
      signal.riskAmount > 0
    ) {
      const favorable = isShort ? signal.entry - c.low : c.high - signal.entry;
      if (favorable >= signal.riskAmount * 0.95) {
        const beOffset = (cfg.spreadCost + signal.entry * (cfg.commissionPct / 100)) * 1.05;
        currentStop = isShort ? signal.entry - beOffset : signal.entry + beOffset;
        breakevenActive = true;
      }
    }
  }

  // Live candle real-time tick check for genuinely open setups
  if (
    exitReason === 'OPEN' &&
    livePrice !== null &&
    livePrice !== undefined &&
    Number.isFinite(livePrice) &&
    lastIdx >= startIdx
  ) {
    const liveSl = isShort ? livePrice >= currentStop : livePrice <= currentStop;
    const liveTp = isShort ? livePrice <= targetPrice : livePrice >= targetPrice;
    if (liveSl) {
      exitReason = partialTaken ? 'TP1+BE' : breakevenActive ? 'BE' : 'SL';
      exitPrice = currentStop;
      exitBarIdx = lastIdx;
    } else if (liveTp) {
      exitReason = partialTaken ? 'TP1+TP' : 'TP';
      exitPrice = targetPrice;
      exitBarIdx = lastIdx;
    } else if (
      cfg.usePartialTp &&
      cfg.targetTp !== 'TP1' &&
      !partialTaken &&
      (isShort ? livePrice <= signal.tp1 : livePrice >= signal.tp1)
    ) {
      const beOffset = cfg.spreadCost * 0.25;
      partialTaken = true;
      realizedPartialR = 0.5 * signal.rr1;
      currentStop = isShort ? signal.entry - beOffset : signal.entry + beOffset;
      breakevenActive = true;
    }
  }

  const directionMult = isShort ? -1 : 1;
  const grossMove = (exitPrice - signal.entry) * directionMult;
  const remainingGrossR = signal.riskAmount > 0 ? grossMove / signal.riskAmount : 0;
  const grossR = partialTaken ? realizedPartialR + 0.5 * remainingGrossR : remainingGrossR;

  const isClosed = exitReason !== 'OPEN';
  const frictionR =
    isClosed && signal.riskAmount > 0
      ? (cfg.spreadCost + signal.entry * (cfg.commissionPct / 100)) / signal.riskAmount
      : 0;
  const netR = Number((grossR - frictionR).toFixed(2));
  const exitTime = candles[exitBarIdx]?.time ?? signal.time;

  return {
    signalId: signal.id,
    isClosed,
    inBacktest: Boolean(backtestTrade),
    exitReason,
    statusTag: getTradeStatusTag(exitReason),
    exitBarIdx,
    exitTime,
    exitPrice,
    stopLossUsed: currentStop,
    targetPrice,
    tp1Hit: partialTaken || exitReason === 'TP' || exitReason === 'TP1+TP',
    barsHeld: Math.max(0, exitBarIdx - startIdx),
    netR,
    isWin: netR > 0,
  };
}

export function buildSignalOutcomeMap(
  signals: QuantSignal[],
  candles: Candle[],
  trades: BacktestTrade[],
  settings?: Partial<
    Pick<
      EngineSettings,
      'targetTp' | 'usePartialTp' | 'useBreakeven' | 'spreadCost' | 'commissionPct'
    >
  >,
  livePrice?: number | null,
  timeToIdx?: Map<number, number>,
): Map<string, ResolvedTradeOutcome> {
  const tradeById = new Map<string, BacktestTrade>();
  for (const tr of trades) tradeById.set(tr.signalId, tr);
  const out = new Map<string, ResolvedTradeOutcome>();
  for (const sig of signals) {
    out.set(
      sig.id,
      resolveSignalOutcome(
        sig,
        candles,
        tradeById.get(sig.id),
        settings,
        livePrice,
        timeToIdx,
      ),
    );
  }
  return out;
}
