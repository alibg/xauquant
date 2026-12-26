import fs from 'fs';
import { getDefaultSettings } from '/app/applet/src/quant/format';
import {
  computeADX,
  computeApproxDeltaAndCVD,
  computeATR,
  computeAtrPercentile,
  computeDealingRange,
  computeEMA,
  computeRSI,
  computeVolumeRatio,
  computeZScore,
} from '/app/applet/src/quant/indicators';
import { buildCausalMTFResolver } from '/app/applet/src/quant/mtf';
import { detectCausalSwings, detectFVGs, detectOrderBlocks, detectStructureBreaks } from '/app/applet/src/quant/structure';
import { detectReversalTrapAtBar } from '/app/applet/src/quant/traps';
import { computeMarkovState, createInitialBayesianState, scoreBayesianPosterior, updateBayesianState } from '/app/applet/src/quant/bayesianMarkov';
import { annotateSnapshotWithIfca, runIfcaComparison } from '/app/applet/src/quant/ifcaEngine';
import type { Candle, FactorKey, MarketSymbol, QuantSignal, Timeframe } from '/app/applet/src/quant/types';

const data: Record<string, Candle[]> = JSON.parse(fs.readFileSync('/tmp/candles_800.json', 'utf8'));
const syms: MarketSymbol[] = ['XAUUSD', 'BTCUSD'];
const tfs: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

function roundPrice(v: number, sym: MarketSymbol) {
  return Number(v.toFixed(sym === 'XAUUSD' ? 2 : 1));
}

function getExt(candles: Candle[]) {
  return { '15m': candles, '1h': candles, '4h': candles, '1d': candles };
}

// 1. Inspect XAU 5m, XAU 1d, XAU 15m, BTC 15m, XAU 1m candidates and drops
function inspectChart(sym: MarketSymbol, tf: Timeframe) {
  const candles = data[`${sym}_${tf}`];
  const ext: Partial<Record<Timeframe, Candle[]>> = {};
  for (const htf of ['15m', '1h', '4h', '1d'] as Timeframe[]) {
    if (data[`${sym}_${htf}`]) ext[htf] = data[`${sym}_${htf}`];
  }
  const settings = getDefaultSettings(sym);
  const mtfResolver = buildCausalMTFResolver(tf, candles, ext);
  const ema21 = computeEMA(candles, 21);
  const ema50 = computeEMA(candles, 50);
  const ema200 = computeEMA(candles, 200);
  const rsi = computeRSI(candles, 14);
  const atr = computeATR(candles, 14);
  const { adx } = computeADX(candles, 14);
  const volRatio = computeVolumeRatio(candles, 20);
  const zScore = computeZScore(candles, 20);
  const atrPct = computeAtrPercentile(atr, 80);
  const { barDelta, cvd } = computeApproxDeltaAndCVD(candles);
  const swings = detectCausalSwings(candles, rsi, settings.pivotLeft, settings.pivotRight);
  const breaks = detectStructureBreaks(candles, swings);
  const fvgs = detectFVGs(candles, atr);
  const orderBlocks = detectOrderBlocks(candles, atr);

  const haDir: number[] = new Array(candles.length).fill(0);
  let pHaO = (candles[0].open + candles[0].close) / 2, pHaC = pHaO;
  for (let k = 0; k < candles.length; k++) {
    const ck = candles[k];
    const haC = (ck.open + ck.high + ck.low + ck.close) / 4;
    const haO = k === 0 ? (ck.open + ck.close) / 2 : (pHaO + pHaC) / 2;
    haDir[k] = haC >= haO ? 1 : -1;
    pHaO = haO; pHaC = haC;
  }

  console.log(`\n=== INSPECT CANDIDATES: ${sym} ${tf} ===`);
  for (let i = 55; i < candles.length - 10; i++) {
    const c = candles[i];
    const la = atr[i], lr = rsi[i];
    if (!la || !lr || la <= 0) continue;
    let trap = detectReversalTrapAtBar(candles, i, tf, swings, la, lr, volRatio[i]);
    const dr = computeDealingRange(candles, swings, i, 90);
    let hi24 = -Infinity, lo24 = Infinity;
    for (let k = Math.max(0, i - 24); k <= i; k++) {
      if (candles[k].high > hi24) hi24 = candles[k].high;
      if (candles[k].low < lo24) lo24 = candles[k].low;
    }
    const localPos = hi24 > lo24 ? ((c.close - lo24) / (hi24 - lo24)) * 100 : 50;
    const haBear = haDir[i] === -1 && haDir[i - 1] === 1 && c.close < c.open && c.close < candles[i - 1].low;
    const haBull = haDir[i] === 1 && haDir[i - 1] === -1 && c.close > c.open && c.close > candles[i - 1].high;
    if (!trap) {
      if (haBear && (dr.positionPct >= 66 || localPos >= 70)) {
        let pN = -Infinity, pR = -Infinity;
        for (let k = Math.max(0, i - 14); k <= i; k++) { if (candles[k].high > pN) pN = candles[k].high; if (k >= i - 5 && candles[k].high > pR) pR = candles[k].high; }
        if (pR >= pN - la * 0.25) trap = { direction: 'TOP_SHORT', pattern: 'WYCKOFF_UTAD', labelAr: '', labelEn: 'HA_TOP', strength: 0.87, summaryAr: '', summaryEn: '', hasDivergence: lr >= 58 };
      } else if (haBull && (dr.positionPct <= 34 || localPos <= 30)) {
        let tN = Infinity, tR = Infinity;
        for (let k = Math.max(0, i - 14); k <= i; k++) { if (candles[k].low < tN) tN = candles[k].low; if (k >= i - 5 && candles[k].low < tR) tR = candles[k].low; }
        if (tR <= tN + la * 0.25) trap = { direction: 'BOTTOM_LONG', pattern: 'WYCKOFF_SPRING', labelAr: '', labelEn: 'HA_BOT', strength: 0.87, summaryAr: '', summaryEn: '', hasDivergence: lr <= 42 };
      }
    }
    if (!trap) continue;

    const isShort = trap.direction === 'TOP_SHORT';
    const e21 = ema21[i], e50 = ema50[i], e200 = ema200[i];
    const barMtf = mtfResolver.atTime(c.time);
    const hasMtf = barMtf.timeframes.some(t => t.available);
    const mtfScore = hasMtf ? (isShort ? barMtf.alignmentShort : barMtf.alignmentLong) : 0;
    const span = Math.max(1e-4, c.high - c.low);
    const cs = isShort ? (c.high - c.close) / span : (c.close - c.low) / span;
    const dirCandle = isShort ? c.close < c.open : c.close > c.open;
    const swBars = tf === '1m' ? 12 : tf === '5m' ? 6 : 3;
    let swExt = isShort ? c.high : c.low;
    for (let k = Math.max(0, i - (swBars - 1)); k <= i; k++) {
      if (isShort && candles[k].high > swExt) swExt = candles[k].high;
      if (!isShort && candles[k].low < swExt) swExt = candles[k].low;
    }
    const entry = roundPrice(c.close, sym);
    const rawStop = isShort ? swExt + la : swExt - la;
    const riskAmount = Math.min(la * (tf === '1m' ? 6.0 : 4.2), Math.max(la * 0.85, Math.abs(rawStop - entry)));
    const stopLoss = roundPrice(isShort ? entry + riskAmount : entry - riskAmount, sym);
    const eqMove = isShort ? entry - dr.equilibrium : dr.equilibrium - entry;
    const eqR = riskAmount > 0 ? eqMove / riskAmount : 1.5;
    const tp1R = Number(Math.max(1.15, Math.min(1.85, eqR > 0.8 ? eqR : 1.5)).toFixed(2));
    const tp1 = roundPrice(isShort ? entry - riskAmount * tp1R : entry + riskAmount * tp1R, sym);
    const tp2 = roundPrice(isShort ? entry - riskAmount * 2.5 : entry + riskAmount * 2.5, sym);

    // Quick forward sim
    let simStop = stopLoss, partial = false, partR = 0, netR = 0, reason = 'OPEN';
    const maxHold = (tf === '1m' || tf === '5m' || tf === '15m') ? 60 : 48;
    for (let j = i + 1; j < candles.length; j++) {
      const cj = candles[j];
      const slH = isShort ? cj.high >= simStop : cj.low <= simStop;
      const tp1H = isShort ? cj.low <= tp1 : cj.high >= tp1;
      const tpH = isShort ? cj.low <= tp2 : cj.high >= tp2;
      let rawEx = cj.close, done = false;
      if (slH) { rawEx = simStop; done = true; reason = partial ? 'TP1+BE' : 'SL'; }
      else if (!partial && tp1H) { partial = true; partR = 0.5 * tp1R; simStop = isShort ? entry - settings.spreadCost * 0.25 : entry + settings.spreadCost * 0.25; }
      else if (tpH) { rawEx = tp2; done = true; reason = 'TP'; }
      else if (j - i >= maxHold) { rawEx = cj.close; done = true; reason = partial ? 'TP1+TO' : 'TO'; }
      if (done) {
        const dm = isShort ? -1 : 1;
        const rem = ((rawEx - entry) * dm) / riskAmount;
        const gr = partial ? partR + 0.5 * rem : rem;
        const fr = (settings.spreadCost + entry * (settings.commissionPct / 100)) / riskAmount;
        netR = gr - fr;
        break;
      }
    }

    const fullEma = e21 && e50 && e200 ? (isShort ? e21 < e50 && e50 < e200 && c.close < e50 : e21 > e50 && e50 > e200 && c.close > e50) : false;
    const macroBear = e50 && e200 ? (e50 < e200 && c.close < e50) : false;
    const macroBull = e50 && e200 ? (e50 > e200 && c.close > e50) : false;
    const fight = (isShort && macroBull) || (!isShort && macroBear);
    const recentChoch = breaks.some(b => b.index <= i && i - b.index <= 14 && b.kind === 'CHoCH' && (isShort ? b.direction === 'BEARISH' : b.direction === 'BULLISH'));
    const nearOb = orderBlocks.some(ob => ob.index < i - 1 && i - ob.index <= 90 && !(ob.mitigated && ob.mitigatedIndex !== null && ob.mitigatedIndex < i - 1) && (isShort ? ob.direction === 'BEARISH' : ob.direction === 'BULLISH') && c.high >= ob.bottom - la * 0.4 && c.low <= ob.top + la * 0.4);
    const nearFvg = fvgs.some(z => z.startIndex < i - 1 && i - z.startIndex <= 80 && !(z.mitigated && z.mitigatedIndex !== null && z.mitigatedIndex < i - 1) && (isShort ? z.direction === 'BEARISH' : z.direction === 'BULLISH') && c.high >= z.bottom - la * 0.45 && c.low <= z.top + la * 0.45);
    const haAl = haDir[i] === (isShort ? -1 : 1);
    const fric = (settings.spreadCost + entry * (settings.commissionPct / 100)) / riskAmount;
    if (netR >= 0.6 || (sym === 'XAUUSD' && tf === '5m' && dirCandle && cs >= 0.45) || (i >= 540 && dirCandle && cs >= 0.5 && !fight)) {
      console.log(`  i=${i} ${isShort ? 'S' : 'L'} ${trap.pattern.slice(0, 8)} netR=${netR.toFixed(2)}(${reason}) cs=${cs.toFixed(2)} dir=${dirCandle} dr=${dr.positionPct.toFixed(0)} lp=${localPos.toFixed(0)} z=${(zScore[i] ?? 0).toFixed(2)} mtf=${mtfScore} adx=${(adx[i] ?? 0).toFixed(0)} ap=${(atrPct[i] ?? 0).toFixed(0)} fric=${fric.toFixed(2)} fullEma=${fullEma} fight=${fight} ha=${haAl} choch=${recentChoch} ob=${nearOb} fvg=${nearFvg} div=${trap.hasDivergence} vr=${volRatio[i].toFixed(2)}`);
    }
  }
}

inspectChart('XAUUSD', '5m');
inspectChart('XAUUSD', '1d');
inspectChart('XAUUSD', '15m');
inspectChart('BTCUSD', '15m');
