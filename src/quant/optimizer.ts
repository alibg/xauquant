import { runAnalysisAndBacktest } from './engine';
import type {
  Candle,
  EngineSettings,
  MarketSymbol,
  MTFContext,
  OptimizerCandidate,
  Timeframe,
} from './types';

/**
 * Strictly In-Sample Walk-Forward Parameter Optimizer.
 * Ranks combinations ONLY on the first 60% (In-Sample) using a risk-adjusted objective,
 * then reports the unseen Out-of-Sample (40%) metrics transparently to expose overfitting.
 */
export function runInSampleOptimizer(
  symbol: MarketSymbol,
  interval: Timeframe,
  candles: Candle[],
  baseSettings: EngineSettings,
  mtf: MTFContext | null,
  externalHtfCandles?: Partial<Record<Timeframe, Candle[]>>,
): OptimizerCandidate[] {
  if (candles.length < 120) return [];

  const posteriorGrid = [48, 54, 60, 66];
  const stopBufferGrid = [0.3, 0.5, 0.8];
  const targetGrid: Array<'TP1' | 'TP2' | 'TP3'> = ['TP1', 'TP2', 'TP3'];

  const candidates: OptimizerCandidate[] = [];

  for (const minPosterior of posteriorGrid) {
    for (const atrStopBuffer of stopBufferGrid) {
      for (const targetTp of targetGrid) {
        const testSettings: EngineSettings = {
          ...baseSettings,
          minPosterior,
          atrStopBuffer,
          targetTp,
        };
        const { backtest } = runAnalysisAndBacktest(
          symbol,
          interval,
          candles,
          testSettings,
          mtf,
          externalHtfCandles,
        );
        const is = backtest.inSample;
        if (is.totalTrades < 4) continue;

        // Risk-adjusted In-Sample score (never peeks at OOS!)
        const sampleFactor = Math.min(1.6, Math.sqrt(is.totalTrades / 8));
        const ddPenalty = is.maxDrawdownPct * 0.04;
        const score = Number((is.expectancyR * sampleFactor + is.profitFactor * 0.35 - ddPenalty).toFixed(3));

        candidates.push({
          id: `opt-${minPosterior}-${atrStopBuffer}-${targetTp}`,
          minPosterior,
          atrStopBuffer,
          targetTp,
          score,
          inSample: is,
          outOfSample: backtest.outOfSample,
        });
      }
    }
  }

  return candidates.sort((a, b) => b.score - a.score).slice(0, 6);
}
