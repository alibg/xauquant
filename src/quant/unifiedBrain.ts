import { evaluateActiveInferencePolicy } from './activeInferencePolicy';
import { summarizeLatestBocpd } from './bayesianChangepoint';
import { evaluateCausalGate } from './causalGate';
import { coordinateGlobalWorkspace, type GlobalWorkspaceState } from './globalWorkspace';
import { computeVolumeRatio } from './indicators';
import { evaluatePredictiveCoding } from './predictiveCoding';
import { detectReversalTrapAtBar } from './traps';
import type {
  AnalysisSnapshot,
  BacktestTrade,
  EngineSettings,
  JournalEntry,
  MarketDepthSnapshot,
  MarketSymbol,
  QuantSignal,
  RadarOpportunity,
  SessionEdgeRow,
} from './types';

export type ExitGuardStatus =
  | 'HOLD_STRUCTURAL'
  | 'PROTECT_PROFIT'
  | 'THESIS_THREATENED'
  | 'TARGET_REACHED'
  | 'STOPPED_OUT';

export interface LiveExitGuard {
  status: ExitGuardStatus;
  openR: number;
  barsSinceEntry: number;
  opposingTrapLabelAr: string | null;
  opposingTrapLabelEn: string | null;
  opposingChoch: boolean;
  messageAr: string;
  messageEn: string;
}

export interface UnifiedBrainSummary {
  unifiedSizeMultiplier: number;
  riskAdjustedPct: number;
  openPortfolioHeatPct: number;
  sameDirectionExposed: boolean;
  crossAssetSync: 'ALIGNED' | 'DIVERGENT' | 'NEUTRAL';
  crossAssetNoteAr: string;
  crossAssetNoteEn: string;
  sessionNoteAr: string;
  sessionNoteEn: string;
  depthBias: 'ALIGNED' | 'OPPOSING' | 'NEUTRAL';
  depthNoteAr: string;
  depthNoteEn: string;
  exitGuard: LiveExitGuard | null;
  workspace: GlobalWorkspaceState | null;
}

function getCurrentUtcSessionKey(unixSeconds: number): SessionEdgeRow['session'] {
  const d = new Date(unixSeconds * 1000);
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (mins >= 0 && mins < 7 * 60) return 'ASIA';
  if (mins >= 7 * 60 && mins < 12 * 60 + 30) return 'LONDON';
  if (mins >= 12 * 60 + 30 && mins < 20 * 60) return 'NEW_YORK';
  return 'OFF_HOURS';
}

/**
 * Evaluates live/recent signal trajectory from signal bar to latest bar
 * strictly causally, flagging opposing institutional traps or CHoCH shifts.
 */
export function evaluateLiveExitGuard(
  snapshot: AnalysisSnapshot,
  signal: QuantSignal,
  livePrice: number | null,
): LiveExitGuard {
  const { candles, swings, breaks, atr, rsi, interval } = snapshot;
  const lastIdx = candles.length - 1;
  const startIdx = Math.max(0, signal.barIndex);
  const isShort = signal.direction === 'TOP_SHORT';
  const curPrice = livePrice ?? candles[lastIdx]?.close ?? signal.entry;
  const openR =
    signal.riskAmount > 0
      ? Number((((isShort ? signal.entry - curPrice : curPrice - signal.entry) / signal.riskAmount)).toFixed(2))
      : 0;
  const barsSinceEntry = Math.max(0, lastIdx - startIdx);

  let hitTp1 = false;
  let hitSl = false;
  let oppTrapAr: string | null = null;
  let oppTrapEn: string | null = null;
  let oppChoch = false;

  const volRatios = computeVolumeRatio(candles, 20);

  for (let i = startIdx + 1; i <= lastIdx; i++) {
    const c = candles[i];
    if (isShort ? c.high >= signal.stopLoss : c.low <= signal.stopLoss) {
      hitSl = true;
      break;
    }
    if (isShort ? c.low <= signal.tp1 : c.high >= signal.tp1) {
      hitTp1 = true;
    }
    const barAtr = atr[i] ?? signal.atrAtSignal;
    const barRsi = rsi[i] ?? 50;
    const barVolRatio = volRatios[i] ?? 1.0;
    const trap = detectReversalTrapAtBar(candles, i, interval, swings, barAtr, barRsi, barVolRatio);
    if (
      trap &&
      trap.direction !== signal.direction &&
      (isShort ? c.close > c.open : c.close < c.open)
    ) {
      oppTrapAr = trap.labelAr;
      oppTrapEn = trap.labelEn;
    }
    if (
      breaks.some(
        (b) =>
          b.index === i &&
          b.kind === 'CHoCH' &&
          b.direction === (isShort ? 'BULLISH' : 'BEARISH'),
      )
    ) {
      oppChoch = true;
    }
  }

  if (hitSl) {
    return {
      status: 'STOPPED_OUT',
      openR,
      barsSinceEntry,
      opposingTrapLabelAr: oppTrapAr,
      opposingTrapLabelEn: oppTrapEn,
      opposingChoch: oppChoch,
      messageAr: 'الصفقة لمست وقف الخسارة الهيكلي — لا ملاحقة.',
      messageEn: 'Structural stop was tagged — wait for fresh liquidity sweep.',
    };
  }

  if (hitTp1) {
    return {
      status: 'TARGET_REACHED',
      openR,
      barsSinceEntry,
      opposingTrapLabelAr: oppTrapAr,
      opposingTrapLabelEn: oppTrapEn,
      opposingChoch: oppChoch,
      messageAr: 'تم الوصول للهدف الأول (TP1) — تأمين الأرباح أو تحريك الوقف للتعادل.',
      messageEn: 'TP1 objective reached — secure gains or trail to breakeven.',
    };
  }

  if ((oppTrapAr || oppChoch) && openR >= 0.6) {
    return {
      status: 'PROTECT_PROFIT',
      openR,
      barsSinceEntry,
      opposingTrapLabelAr: oppTrapAr,
      opposingTrapLabelEn: oppTrapEn,
      opposingChoch: oppChoch,
      messageAr: `حماية الأرباح (+${openR.toFixed(2)}R): رُصد ${oppTrapAr ?? 'كسر هيكل معاكس'} ضد الاتجاه — يُنصح بتأمين الجزء أو التعادل.`,
      messageEn: `Protect profit (+${openR.toFixed(2)}R): opposing ${oppTrapEn ?? 'CHoCH'} detected — tighten stop to breakeven.`,
    };
  }

  if (oppTrapAr && oppChoch && openR < 0) {
    return {
      status: 'THESIS_THREATENED',
      openR,
      barsSinceEntry,
      opposingTrapLabelAr: oppTrapAr,
      opposingTrapLabelEn: oppTrapEn,
      opposingChoch: oppChoch,
      messageAr: `تحذير هيكلي (${openR.toFixed(2)}R): فخ معاكس (${oppTrapAr}) مع CHoCH مضاد.`,
      messageEn: `Thesis warning (${openR.toFixed(2)}R): opposing ${oppTrapEn} + CHoCH shift.`,
    };
  }

  return {
    status: 'HOLD_STRUCTURAL',
    openR,
    barsSinceEntry,
    opposingTrapLabelAr: null,
    opposingTrapLabelEn: null,
    opposingChoch: false,
    messageAr: 'الهيكل سليم — لا يوجد فخ مؤسساتي معاكس، استمر بالخطة.',
    messageEn: 'Structure intact — no opposing institutional trap detected.',
  };
}

/**
 * Unifies IFCA sizing, Open Journal Portfolio Heat, and Causal Session Edge
 * into one cohesive risk verdict for XAUUSD.
 */
export function evaluateUnifiedBrain(params: {
  symbol: MarketSymbol;
  snapshot: AnalysisSnapshot | null;
  signal: QuantSignal | null;
  livePrice: number | null;
  settings: EngineSettings;
  journal: JournalEntry[];
  radarItems: RadarOpportunity[];
  sessionRows?: SessionEdgeRow[];
  depth?: MarketDepthSnapshot | null;
  backtestTrades?: BacktestTrade[];
}): UnifiedBrainSummary {
  const { snapshot, signal, livePrice, settings, journal, sessionRows, depth, backtestTrades = [] } = params;

  // 1. Portfolio Heat from OPEN or active PLANNED journal positions
  const activeEntries = journal.filter((j) => j.status === 'OPEN' || j.status === 'PLANNED');
  const openRiskUsd = activeEntries.reduce((acc, j) => acc + (Number.isFinite(j.riskUsd) ? j.riskUsd : 0), 0);
  const openPortfolioHeatPct =
    settings.accountBalance > 0
      ? Number(((openRiskUsd / settings.accountBalance) * 100).toFixed(2))
      : 0;

  const sameDirectionExposed = false;
  const crossAssetSync: UnifiedBrainSummary['crossAssetSync'] = 'NEUTRAL';
  const crossAssetNoteAr = 'تركيز أحادي على الذهب (XAUUSD) دون تداخل أصول أخرى.';
  const crossAssetNoteEn = 'Focused single-asset execution on Gold (XAUUSD).';

  // 3. Causal Session Edge check for active signal timestamp (or current clock)
  const refTime = signal?.time ?? Math.floor(Date.now() / 1000);
  const curSess = getCurrentUtcSessionKey(refTime);
  const sessRow = sessionRows?.find((r) => r.session === curSess);
  let sessionNoteAr = `جلسة ${curSess === 'LONDON' ? 'لندن' : curSess === 'NEW_YORK' ? 'نيويورك' : curSess === 'ASIA' ? 'آسيا' : 'خارج الذروة'}: سجل متوازن.`;
  let sessionNoteEn = `Session ${curSess}: neutral historical balance.`;
  let sessionScale = 1.0;

  if (sessRow && sessRow.ifcaTrades >= 3) {
    if (sessRow.ifcaExpectancyR >= 0.25) {
      sessionScale = 1.08;
      sessionNoteAr = `${sessRow.labelAr}: أفضلية موجبة (+${sessRow.ifcaExpectancyR.toFixed(2)}R / WR ${sessRow.ifcaWinRatePct.toFixed(0)}%).`;
      sessionNoteEn = `${sessRow.labelEn}: positive edge (+${sessRow.ifcaExpectancyR.toFixed(2)}R).`;
    } else if (sessRow.ifcaExpectancyR <= -0.2) {
      sessionScale = 0.72;
      sessionNoteAr = `${sessRow.labelAr}: جلسة ضعيفة تاريخياً (${sessRow.ifcaExpectancyR.toFixed(2)}R) — تقليص الحجم تلقائياً.`;
      sessionNoteEn = `${sessRow.labelEn}: negative expectancy (${sessRow.ifcaExpectancyR.toFixed(2)}R) — size damped.`;
    }
  }

  // 3b. Live Multi-Exchange L2 Order Book Alignment (strictly live execution layer)
  let depthBias: UnifiedBrainSummary['depthBias'] = 'NEUTRAL';
  let depthScale = 1.0;
  let depthNoteAr = 'دفتر العمق الحي: جارٍ مزامنة سيولة البورصات.';
  let depthNoteEn = 'Live Order Book: syncing multi-exchange depth.';

  if (depth && depth.isLive && depth.venueCount > 0) {
    const imbPct = Math.round(depth.imbalance * 100);
    if (!signal) {
      depthNoteAr = `عمق ${depth.venueCount} بورصات متاح (شراء ${depth.buyPressurePct}% · اختلال ${imbPct >= 0 ? '+' : ''}${imbPct}% · سبريد $${depth.spreadUsd.toFixed(2)}).`;
      depthNoteEn = `${depth.venueCount}-venue L2 live (Bid ${depth.buyPressurePct}% · OBI ${imbPct >= 0 ? '+' : ''}${imbPct}% · Spread $${depth.spreadUsd.toFixed(2)}).`;
    } else {
      const isLong = signal.direction === 'BOTTOM_LONG';
      const nearBidWall =
        depth.bidWall && depth.midPrice > 0 && Math.abs(depth.midPrice - depth.bidWall.price) / depth.midPrice <= 0.0025;
      const nearAskWall =
        depth.askWall && depth.midPrice > 0 && Math.abs(depth.midPrice - depth.askWall.price) / depth.midPrice <= 0.0025;

      if ((isLong && depth.imbalance >= 0.14) || (!isLong && depth.imbalance <= -0.14)) {
        depthBias = 'ALIGNED';
        depthScale = 1.05;
        depthNoteAr = `عمق ${depth.venueCount} بورصات داعم للاتجاه (شراء ${depth.buyPressurePct}% · اختلال ${imbPct >= 0 ? '+' : ''}${imbPct}%${nearBidWall && isLong ? ' · قرب جدار شراء' : nearAskWall && !isLong ? ' · قرب جدار بيع' : ''}).`;
        depthNoteEn = `${depth.venueCount}-venue L2 depth aligned (Bid ${depth.buyPressurePct}% · OBI ${imbPct >= 0 ? '+' : ''}${imbPct}%).`;
      } else if ((isLong && depth.imbalance <= -0.22) || (!isLong && depth.imbalance >= 0.22)) {
        depthBias = 'OPPOSING';
        depthScale = 0.92;
        depthNoteAr = `تنبيه عمق السوق (${depth.venueCount} بورصات): ضغط سيولة معاكس (${imbPct >= 0 ? '+' : ''}${imbPct}%) — تخفيف الحجم.`;
        depthNoteEn = `L2 depth warning (${depth.venueCount} venues): opposing liquidity pressure (${imbPct >= 0 ? '+' : ''}${imbPct}%).`;
      } else {
        depthNoteAr = `عمق ${depth.venueCount} بورصات متوازن (شراء ${depth.buyPressurePct}% · سبريد $${depth.spreadUsd.toFixed(2)}).`;
        depthNoteEn = `${depth.venueCount}-venue L2 balanced (Bid ${depth.buyPressurePct}% · Spread $${depth.spreadUsd.toFixed(2)}).`;
      }
    }
  }

  // 4. Cognitive Architecture (BOCPD + Predictive Coding + Causal Gate + Active Inference + Global Workspace)
  let workspace: GlobalWorkspaceState | null = null;
  if (snapshot && snapshot.candles.length > 0) {
    const closesForSignal =
      signal && signal.barIndex >= 0 && signal.barIndex < snapshot.candles.length
        ? snapshot.candles.slice(0, signal.barIndex + 1).map((c) => c.close)
        : snapshot.candles.map((c) => c.close);

    const bocpd = summarizeLatestBocpd(closesForSignal);
    const predictive = evaluatePredictiveCoding(snapshot, signal);
    const causal = evaluateCausalGate({
      signals: snapshot.signals,
      trades: backtestTrades,
      activeSignal: signal,
      journal,
    });
    const policy = evaluateActiveInferencePolicy({
      signal,
      predictive,
      bocpd,
      causalInvariantScore: causal.invariantScore,
    });
    workspace = coordinateGlobalWorkspace({
      signal,
      predictive,
      bocpd,
      policy,
      causal,
      depthBias,
    });
  }

  // 5. Unified Position Sizing Multiplier
  let mult = signal?.ifca?.sizeMultiplier ?? 1.0;
  mult *= sessionScale * depthScale;
  if (workspace) {
    mult *= workspace.cognitiveSizeScale === 0 ? 0 : workspace.cognitiveSizeScale;
  }

  // Cap single trade if total portfolio heat already >= 2.5%
  if (openPortfolioHeatPct >= 2.5) {
    mult *= 0.55;
  }

  const hardVeto =
    (signal && (signal.ifca?.sizeMultiplier ?? 1) === 0) ||
    workspace?.cognitiveSizeScale === 0;
  const unifiedSizeMultiplier = hardVeto
    ? 0
    : Number(Math.max(0.30, Math.min(1.45, mult)).toFixed(2));
  const riskAdjustedPct = Number((settings.riskPerTradePct * unifiedSizeMultiplier).toFixed(2));

  const exitGuard =
    snapshot && signal ? evaluateLiveExitGuard(snapshot, signal, livePrice) : null;

  return {
    unifiedSizeMultiplier,
    riskAdjustedPct,
    openPortfolioHeatPct,
    sameDirectionExposed,
    crossAssetSync,
    crossAssetNoteAr,
    crossAssetNoteEn,
    sessionNoteAr,
    sessionNoteEn,
    depthBias,
    depthNoteAr,
    depthNoteEn,
    exitGuard,
    workspace,
  };
}
