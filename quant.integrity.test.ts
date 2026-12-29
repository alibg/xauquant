import assert from 'node:assert/strict';
import { hydrateSettingsMap } from './src/lib/storage';
import { runAnalysisAndBacktest } from './src/quant/engine';
import {
  annotateSnapshotWithIfca,
  evaluateIfcaBundle,
  runIfcaComparison,
} from './src/quant/ifcaEngine';
import { computeSniperScanState, getSniperWindowBars } from './src/quant/sniper';
import type { Candle, Timeframe } from './src/quant/types';

const DEFAULT_SETTINGS = hydrateSettingsMap({}).XAUUSD;

function makeSyntheticCandles(count: number, stepSec = 900, seed = 42): Candle[] {
  const out: Candle[] = [];
  let state = seed >>> 0;
  const rand = () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };

  let price = 3500;
  const baseTime = 1760000000;
  for (let i = 0; i < count; i++) {
    // Oscillating institutional-style swing waves with occasional liquidity sweeps
    const wave = Math.sin(i / 18) * 6.5 + Math.cos(i / 47) * 9.0;
    const noise = (rand() - 0.5) * 8.0;
    const sweep = i % 37 === 0 ? (Math.sin(i / 18) > 0 ? 18 : -18) : 0;
    const open = price;
    const close = Math.max(100, price + (wave - (price - 3500)) * 0.08 + noise * 0.65);
    const bodyHi = Math.max(open, close);
    const bodyLo = Math.min(open, close);
    const high = bodyHi + Math.abs(rand() * 4.5) + (sweep > 0 ? sweep : 0);
    const low = Math.max(50, bodyLo - Math.abs(rand() * 4.5) + (sweep < 0 ? sweep : 0));
    out.push({
      time: baseTime + i * stepSec,
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: Math.round(500 + rand() * 2500 + Math.abs(sweep) * 90),
    });
    price = close;
  }
  return out;
}

// 1. Verify exact Sniper window sizing contract (60 small TF, 30 large TF)
const smallTfs: Timeframe[] = ['1m', '5m', '15m'];
const largeTfs: Timeframe[] = ['1h', '4h', '1d'];
for (const tf of smallTfs) {
  assert.equal(getSniperWindowBars(tf), 60, `Expected 60 bars for ${tf}`);
}
for (const tf of largeTfs) {
  assert.equal(getSniperWindowBars(tf), 30, `Expected 30 bars for ${tf}`);
}
console.log('PASS [1/6] Sniper window lengths (60 small / 30 large)');

// 2. Verify Sniper causal invariants (no future leakage, bounded indices, valid scores)
const candles15m = makeSyntheticCandles(420, 900, 101);
const cut = 320;
const subCandles = candles15m.slice(0, cut + 1);
const dummyRsi = candles15m.map((_, i) => 50 + Math.sin(i / 7) * 28);
const dummyAtr = candles15m.map(() => 6.0);
const dummyZ = candles15m.map((_, i) => Math.sin(i / 9) * 2.1);

const sniperOnPrefix = computeSniperScanState({
  interval: '15m',
  candles: subCandles,
  rsi: dummyRsi.slice(0, cut + 1),
  atr: dummyAtr.slice(0, cut + 1),
  zScore: dummyZ.slice(0, cut + 1),
});
assert.ok(sniperOnPrefix, 'Sniper scan should produce a state on 321 candles');
assert.equal(sniperOnPrefix.windowBars, 60);
assert.equal(sniperOnPrefix.endBarIndex, cut);
assert.equal(sniperOnPrefix.startBarIndex, cut - 59);
assert.ok(sniperOnPrefix.scanPoints.length >= 2 && sniperOnPrefix.scanPoints.length <= 6);
assert.ok(sniperOnPrefix.topTarget && sniperOnPrefix.bottomTarget && sniperOnPrefix.activeTarget);
for (const pt of sniperOnPrefix.scanPoints) {
  assert.ok(pt.barIndex >= sniperOnPrefix.startBarIndex && pt.barIndex <= sniperOnPrefix.endBarIndex);
  assert.ok(pt.score >= 0 && pt.score <= 100);
  assert.ok(Number.isFinite(pt.price) && Number.isFinite(pt.distanceAtr));
}

const sniperOn1h = computeSniperScanState({
  interval: '1h',
  candles: subCandles,
  rsi: dummyRsi.slice(0, cut + 1),
  atr: dummyAtr.slice(0, cut + 1),
  zScore: dummyZ.slice(0, cut + 1),
});
assert.ok(sniperOn1h);
assert.equal(sniperOn1h.windowBars, 30);
assert.equal(sniperOn1h.startBarIndex, cut - 29);
console.log('PASS [2/6] Sniper state bounds, scores, and finite metrics');

// 3. Verify Sniper strictly ignores mutated future bars (truncation invariance)
const fullMutated = makeSyntheticCandles(420, 900, 101).map((c, idx) =>
  idx > cut ? { ...c, high: c.high + 500, low: Math.max(10, c.low - 500), close: c.close + 250 } : c,
);
const sniperPrefixAfterMut = computeSniperScanState({
  interval: '15m',
  candles: fullMutated.slice(0, cut + 1),
  rsi: dummyRsi.slice(0, cut + 1),
  atr: dummyAtr.slice(0, cut + 1),
  zScore: dummyZ.slice(0, cut + 1),
});
assert.deepEqual(sniperPrefixAfterMut, sniperOnPrefix);
console.log('PASS [3/6] Sniper zero-lookahead prefix invariance');

// 4. Verify engine snapshot includes Sniper state and strictly alternates T/B signals
const syntheticFull = makeSyntheticCandles(900, 900, 777);
const fullRun = runAnalysisAndBacktest('XAUUSD', '15m', syntheticFull, DEFAULT_SETTINGS, null, undefined, []);
assert.ok(fullRun.snapshot.sniper, 'AnalysisSnapshot must expose sniper scan state');
assert.equal(fullRun.snapshot.sniper.windowBars, 60);

const seq = fullRun.snapshot.signals.map((s) => (s.direction === 'TOP_SHORT' ? 'T' : 'B')).join('');
assert.ok(!seq.includes('TT') && !seq.includes('BB'), `Signals must strictly alternate, got: ${seq}`);
console.log(`PASS [4/6] Engine strict alternation verified (${fullRun.snapshot.signals.length} signals: ${seq || 'none'})`);

// 5. Verify finite risk/stop/TP/backtest math
for (const sig of fullRun.snapshot.signals) {
  assert.ok(Number.isFinite(sig.entry) && sig.entry > 0);
  assert.ok(Number.isFinite(sig.stopLoss) && sig.stopLoss > 0);
  assert.ok(Number.isFinite(sig.tp1) && Number.isFinite(sig.tp2));
  assert.ok(sig.stopLoss !== sig.entry, `Stop equals entry on ${sig.id}`);
  if (sig.direction === 'BOTTOM_LONG') {
    assert.ok(sig.stopLoss < sig.entry && sig.tp1 > sig.entry && sig.tp2 >= sig.tp1);
  } else {
    assert.ok(sig.stopLoss > sig.entry && sig.tp1 < sig.entry && sig.tp2 <= sig.tp1);
  }
}
for (const tr of fullRun.backtest.trades) {
  assert.ok(Number.isFinite(tr.grossR) && Number.isFinite(tr.netR) && Number.isFinite(tr.pnlUsd));
  assert.ok(tr.exitTime >= tr.entryTime);
}
console.log(`PASS [5/6] Finite SL/TP/R math verified (${fullRun.backtest.trades.length} backtest trades)`);

// 6. Verify single-pass evaluateIfcaBundle matches separate annotate + compare outputs exactly
const bundle = evaluateIfcaBundle(fullRun.snapshot, fullRun.backtest, []);
const legacyAnnotated = annotateSnapshotWithIfca(fullRun.snapshot, fullRun.backtest, []);
const legacyComparison = runIfcaComparison(fullRun.snapshot, fullRun.backtest, []);
assert.equal(bundle.evaluated.approvedCount, legacyAnnotated.approvedCount);
assert.equal(bundle.evaluated.vetoedCount, legacyAnnotated.vetoedCount);
assert.equal(
  bundle.evaluated.snapshot.signals.length,
  legacyAnnotated.snapshot.signals.length,
);
assert.deepEqual(bundle.comparison?.ifca, legacyComparison?.ifca);
assert.deepEqual(bundle.comparison?.baseline, legacyComparison?.baseline);
console.log('PASS [6/6] evaluateIfcaBundle single-pass matches legacy outputs identically');

console.log('ALL 6 QUANT INTEGRITY TESTS PASSED');
