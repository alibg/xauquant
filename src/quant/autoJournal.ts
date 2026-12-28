import { resolveSignalOutcome } from './tradeMap';
import type {
  AnalysisSnapshot,
  BacktestTrade,
  EngineSettings,
  JournalEntry,
  Language,
  QuantSignal,
} from './types';
import { isTerminalJournalStatus } from '../services/journalStore';

const AUTO_PREFIX = 'auto-';
const MAX_AUTO_PER_TF = 15;
const MAX_TOTAL_AUTO_ENTRIES = 160;

export function isAutoJournalId(id: string): boolean {
  return id.startsWith(AUTO_PREFIX);
}

export function buildAutoJournalId(sig: Pick<QuantSignal, 'symbol' | 'interval' | 'time'>): string {
  return `${AUTO_PREFIX}${sig.symbol}-${sig.interval}-${sig.time}`;
}

function clampVal(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(lo, Math.min(hi, v));
}

function buildSignalFingerprint(sig: QuantSignal): [number, number, number, number, number, number] {
  const dirSign = sig.direction === 'TOP_SHORT' ? -1 : 1;
  if (sig.ifca) {
    return [
      dirSign,
      Number(clampVal((sig.rangePositionPct - 50) / 50, -2, 2).toFixed(4)),
      Number(clampVal((sig.ifca.tensionCompression - 1.0) / 1.0, -1.2, 1.5).toFixed(4)),
      Number(clampVal((sig.ifca.effortEfficiency - 0.5) / 0.5, -1.2, 1.5).toFixed(4)),
      Number(clampVal(sig.ifca.obligationNet, -2, 2).toFixed(4)),
      Number(clampVal((sig.closeStrength - 0.5) * 2, -1, 1).toFixed(4)),
    ];
  }
  return [
    dirSign,
    Number(clampVal((sig.rangePositionPct - 50) / 50, -2, 2).toFixed(4)),
    Number(clampVal(sig.zScore / 3, -1.5, 1.5).toFixed(4)),
    Number(clampVal((sig.volRatioAtSignal - 1) / 2, -1, 1.5).toFixed(4)),
    Number(clampVal(sig.mtfScore / 100, -1, 1).toFixed(4)),
    Number(clampVal((sig.closeStrength - 0.5) * 2, -1, 1).toFixed(4)),
  ];
}

export function buildAutoJournalCandidates(params: {
  snapshot: AnalysisSnapshot;
  approvedSignals: QuantSignal[];
  backtestTrades: BacktestTrade[];
  settings: EngineSettings;
  livePrice: number | null;
  lang: Language;
}): JournalEntry[] {
  const { snapshot, approvedSignals, backtestTrades, settings, livePrice, lang } = params;
  if (snapshot.candles.length < 30 || approvedSignals.length === 0) return [];

  const tradeById = new Map<string, BacktestTrade>();
  for (const tr of backtestTrades) tradeById.set(tr.signalId, tr);

  const selected = approvedSignals.slice(-MAX_AUTO_PER_TF);
  const lastIdx = snapshot.candles.length - 1;
  const entries: JournalEntry[] = [];

  for (const sig of selected) {
    if (sig.entry <= 0 || sig.stopLoss <= 0 || sig.tp2 <= 0 || sig.riskAmount <= 0) continue;

    const outcome = resolveSignalOutcome(
      sig,
      snapshot.candles,
      tradeById.get(sig.id),
      settings,
      livePrice,
    );

    const ifcaMult = sig.ifca && sig.ifca.sizeMultiplier > 0 ? sig.ifca.sizeMultiplier : 1;
    const rawRiskUsd = settings.accountBalance * (settings.riskPerTradePct / 100) * ifcaMult;
    const riskUsd = Number(Math.max(1, rawRiskUsd).toFixed(2));
    const positionSize = Number(Math.max(0.0001, riskUsd / sig.riskAmount).toFixed(4));

    let status: JournalEntry['status'];
    let realizedR: number | undefined;
    let realizedPnl: number | undefined;

    if (outcome.isClosed) {
      if (Math.abs(outcome.netR) < 0.08 || outcome.exitReason === 'BE') {
        status = 'BREAKEVEN';
      } else if (outcome.netR > 0) {
        status = 'WIN';
      } else {
        status = 'LOSS';
      }
      realizedR = Number(outcome.netR.toFixed(2));
      realizedPnl = Number((realizedR * riskUsd).toFixed(2));
    } else {
      const barsSinceSignal = lastIdx - sig.barIndex;
      status = barsSinceSignal <= 6 || outcome.inBacktest ? 'OPEN' : 'PLANNED';
    }

    const patternLabel = (lang === 'ar' ? sig.patternLabelAr : sig.patternLabelEn).slice(0, 80);
    const summaryText = lang === 'ar' ? sig.summaryAr : sig.summaryEn;
    const notePrefix = `[AUTO · ${outcome.statusTag}] ${sig.grade} (${sig.posterior.toFixed(0)}%)`;
    const notes = `${notePrefix} — ${summaryText}`.slice(0, 500);

    entries.push({
      id: buildAutoJournalId(sig),
      createdAt: new Date(sig.time * 1000).toISOString(),
      symbol: sig.symbol,
      interval: sig.interval,
      direction: sig.direction,
      patternLabel: patternLabel || 'Extracted Setup',
      status,
      entry: Number(sig.entry.toFixed(2)),
      stopLoss: Number(sig.stopLoss.toFixed(2)),
      takeProfit: Number(sig.tp2.toFixed(2)),
      positionSize,
      riskUsd,
      posterior: Number(sig.posterior.toFixed(1)),
      realizedR,
      realizedPnl,
      ifcaFingerprint: buildSignalFingerprint(sig),
      notes,
    });
  }

  return entries;
}

export interface AutoJournalSyncPlan {
  toCreate: JournalEntry[];
  toUpdate: Array<{ existing: JournalEntry; patch: Partial<JournalEntry> }>;
}

export function planAutoJournalSync(params: {
  candidates: JournalEntry[];
  allSignals: QuantSignal[];
  snapshot: AnalysisSnapshot;
  backtestTrades: BacktestTrade[];
  settings: EngineSettings;
  livePrice: number | null;
  lang: Language;
  existingJournal: JournalEntry[];
  dismissedIds: Set<string>;
  attemptedCreateIds: Set<string>;
}): AutoJournalSyncPlan {
  const {
    candidates,
    allSignals,
    snapshot,
    backtestTrades,
    settings,
    livePrice,
    lang,
    existingJournal,
    dismissedIds,
    attemptedCreateIds,
  } = params;

  const existingById = new Map<string, JournalEntry>();
  let currentAutoCount = 0;
  for (const j of existingJournal) {
    existingById.set(j.id, j);
    if (isAutoJournalId(j.id)) currentAutoCount += 1;
  }

  const toCreate: JournalEntry[] = [];
  const remainingAutoBudget = Math.max(0, MAX_TOTAL_AUTO_ENTRIES - currentAutoCount);

  for (const cand of candidates) {
    if (toCreate.length >= remainingAutoBudget) break;
    if (dismissedIds.has(cand.id) || attemptedCreateIds.has(cand.id)) continue;
    if (!existingById.has(cand.id)) {
      toCreate.push(cand);
    }
  }

  // Also resolve lifecycle progression (PLANNED -> OPEN -> WIN/LOSS/BREAKEVEN) for existing non-terminal auto trades
  const toUpdate: Array<{ existing: JournalEntry; patch: Partial<JournalEntry> }> = [];
  const openAutoEntries = existingJournal.filter(
    (e) =>
      isAutoJournalId(e.id) &&
      !isTerminalJournalStatus(e.status) &&
      e.symbol === snapshot.symbol &&
      e.interval === snapshot.interval,
  );
  if (openAutoEntries.length > 0) {
    const openAutoIdSet = new Set(openAutoEntries.map((e) => e.id));
    const matchingOpenSignals = allSignals.filter((s) => openAutoIdSet.has(buildAutoJournalId(s)));
    const resolvedOpenCandidates = buildAutoJournalCandidates({
      snapshot,
      approvedSignals: matchingOpenSignals,
      backtestTrades,
      settings,
      livePrice,
      lang,
    });
    const candidateById = new Map<string, JournalEntry>();
    for (const c of resolvedOpenCandidates) candidateById.set(c.id, c);
    for (const c of candidates) candidateById.set(c.id, c);

    for (const existing of openAutoEntries) {
      const resolved = candidateById.get(existing.id);
      if (!resolved) continue;

      const becameTerminal = isTerminalJournalStatus(resolved.status);
      const becameOpen = existing.status === 'PLANNED' && resolved.status === 'OPEN';
      if (becameTerminal || becameOpen) {
        toUpdate.push({
          existing,
          patch: {
            status: resolved.status,
            realizedR: resolved.realizedR,
            realizedPnl: resolved.realizedPnl,
            notes: resolved.notes,
          },
        });
      }
    }
  }

  return { toCreate, toUpdate };
}
