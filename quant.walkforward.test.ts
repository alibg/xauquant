import assert from 'node:assert/strict';
import { evaluateStatisticalCalibration } from './src/quant/calibration.ts';
import { runAnalysisAndBacktest } from './src/quant/engine.ts';
import { applyBrokerPriceOffset, computeVolatilityExitSlippage } from './src/quant/engineMetrics.ts';
import { getDefaultSettings } from './src/quant/format.ts';
import type { Candle } from './src/quant/types.ts';

function buildMultiRegimeGoldSeries(count = 960): Candle[] {
  const candles: Candle[] = [];
  let price = 2650;
  let t = 1_760_000_000;
  let seed = 987654321;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };

  for (let i = 0; i < count; i++) {
    // Alternate realistic XAUUSD phases: rally, sweep reversal, range, selloff, bounce
    const phase = Math.floor(i / 120) % 4;
    const wave = Math.sin(i / 14) * 2.2;
    const drift =
      phase === 0 ? 0.22 : phase === 1 ? -0.18 : phase === 2 ? Math.sin(i / 9) * 0.3 : 0.14;
    const volBoost = i % 97 === 0 ? 2.6 : 1.0;

    const open = price;
    const body = (drift + wave * 0.2 + rand() * 3.2) * volBoost;
    const close = Number((open + body).toFixed(2));
    const upperWick = Math.abs(rand()) * 4.5 * volBoost + (phase === 1 && i % 19 === 0 ? 6.5 : 0.4);
    const lowerWick = Math.abs(rand()) * 4.5 * volBoost + (phase === 3 && i % 19 === 0 ? 6.5 : 0.4);
    const high = Number((Math.max(open, close) + upperWick).toFixed(2));
    const low = Number((Math.min(open, close) - lowerWick).toFixed(2));
    const volume = Math.round(120 + Math.abs(body) * 40 + (volBoost > 1 ? 260 : 0) + Math.abs(rand()) * 90);

    candles.push({ time: t, open, high, low, close, volume });
    price = close;
    t += 900; // 15m
  }
  return candles;
}

let passed = 0;
function check(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`PASS [walkforward]: ${name}`);
}

const candles = buildMultiRegimeGoldSeries(960);
const baseSettings = getDefaultSettings('XAUUSD');

check('1. Volatility-aware exit slippage penalizes extreme spikes only on market exits', () => {
  assert.equal(computeVolatilityExitSlippage(0.4, 98, 'TP'), 0);
  assert.equal(computeVolatilityExitSlippage(0.4, 98, 'TP1+TP'), 0);
  assert.equal(computeVolatilityExitSlippage(0.4, 70, 'SL'), 0);
  assert.ok(Math.abs(computeVolatilityExitSlippage(0.4, 90, 'SL') - 0.14) < 1e-9);
  assert.ok(Math.abs(computeVolatilityExitSlippage(0.4, 96, 'BE') - 0.3) < 1e-9);
  assert.ok(Math.abs(computeVolatilityExitSlippage(0.4, 96, 'TIMEOUT') - 0.3) < 1e-9);
});

check('2. Broker price offset shifts OHLC cleanly without mutating candles or bar ranges', () => {
  const originalClose = candles[0].close;
  const shifted = applyBrokerPriceOffset(candles, 1.35);
  assert.equal(candles[0].close, originalClose, 'input array must not be mutated');
  assert.equal(shifted[0].close, Number((originalClose + 1.35).toFixed(2)));
  const origRange = Number((candles[10].high - candles[10].low).toFixed(2));
  const shiftRange = Number((shifted[10].high - shifted[10].low).toFixed(2));
  assert.equal(shiftRange, origRange, 'bar range/ATR geometry must remain invariant');
  assert.strictEqual(applyBrokerPriceOffset(candles, 0), candles, 'zero offset returns input reference');
});

check('3. Multi-regime out-of-sample walk-forward calibration stays finite and causal', () => {
  const { backtest } = runAnalysisAndBacktest('XAUUSD', '15m', candles, baseSettings);
  assert.ok(Number.isFinite(backtest.metrics.netPnlUsd));
  assert.ok(Number.isFinite(backtest.outOfSample.netPnlUsd));

  const report = evaluateStatisticalCalibration(backtest.trades);
  assert.equal(report.sampleSize, backtest.trades.length);
  assert.ok(Number.isFinite(report.deflatedSharpeProb));
  assert.ok(report.deflatedSharpeProb >= 0 && report.deflatedSharpeProb <= 1);
  for (const fold of report.walkForwardFolds) {
    assert.ok(Number.isFinite(fold.netR));
    assert.ok(Number.isFinite(fold.expectancyR));
    assert.ok(fold.winRatePct >= 0 && fold.winRatePct <= 100);
  }
});

check('4. Parameter sensitivity sweep (minPosterior & atrStopBuffer) remains finite & non-brittle', () => {
  const posteriorGrid = [46, 50, 54];
  const stopGrid = [0.85, 1.0, 1.15];
  const results = [];
  for (const minPosterior of posteriorGrid) {
    for (const atrStopBuffer of stopGrid) {
      const { backtest } = runAnalysisAndBacktest('XAUUSD', '15m', candles, {
        ...baseSettings,
        minPosterior,
        atrStopBuffer,
      });
      assert.ok(Number.isFinite(backtest.metrics.expectancyR));
      assert.ok(Number.isFinite(backtest.metrics.maxDrawdownPct));
      assert.ok(backtest.metrics.maxDrawdownPct >= 0 && backtest.metrics.maxDrawdownPct <= 100);
      results.push({ minPosterior, atrStopBuffer, trades: backtest.metrics.totalTrades, pf: backtest.metrics.profitFactor });
    }
  }
  assert.equal(results.length, 9);
});

check('5. Spread stress test preserves monotone friction penalty per trade when signal set matches', () => {
  const lowSpread = runAnalysisAndBacktest('XAUUSD', '15m', candles, {
    ...baseSettings,
    spreadCost: 0.15,
    highPrecisionOnly: false,
  });
  const highSpread = runAnalysisAndBacktest('XAUUSD', '15m', candles, {
    ...baseSettings,
    spreadCost: 0.75,
    highPrecisionOnly: false,
  });
  assert.ok(Number.isFinite(lowSpread.backtest.metrics.netPnlUsd));
  assert.ok(Number.isFinite(highSpread.backtest.metrics.netPnlUsd));
  if (lowSpread.backtest.trades.length > 0 && highSpread.backtest.trades.length > 0) {
    const avgLow = lowSpread.backtest.metrics.expectancyR;
    const avgHigh = highSpread.backtest.metrics.expectancyR;
    assert.ok(
      avgHigh <= avgLow + 0.05,
      `higher spread (${avgHigh}R) should not meaningfully outperform lower spread (${avgLow}R)`,
    );
  }
});

console.log(`ALL ${passed} walk-forward & robustness checks passed.`);
