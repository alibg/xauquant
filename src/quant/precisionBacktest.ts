import type { BacktestResult, BacktestTrade, Candle, EngineSettings, Timeframe } from './types';

export interface TickPoint {
  timeSec: number;
  ask: number;
  bid: number;
  askVol: number;
  bidVol: number;
}

export type VerificationOutcome = 'CONFIRMED' | 'FLIPPED_TO_SL' | 'FLIPPED_TO_TP' | 'CHANGED_R' | 'UNCOVERED';

export interface TradeVerificationRow {
  tradeId: string;
  signalId: string;
  direction: BacktestTrade['direction'];
  originalReason: BacktestTrade['exitReason'];
  verifiedReason: BacktestTrade['exitReason'] | 'OPEN';
  originalNetR: number;
  verifiedNetR: number;
  deltaR: number;
  outcome: VerificationOutcome;
  spreadAtEntry?: number;
}

export interface IntrabarVerificationReport {
  mode: 'SUBBAR_1M' | 'TICK_BID_ASK';
  totalTrades: number;
  coveredTrades: number;
  confirmedCount: number;
  flippedToSlCount: number;
  flippedToTpCount: number;
  changedRCount: number;
  originalNetR: number;
  verifiedNetR: number;
  deltaR: number;
  coveragePct: number;
  sampleCount: number;
  meanSpread: number | null;
  maxSpread: number | null;
  rows: TradeVerificationRow[];
}

export interface StressScenario {
  id: 'BASE' | 'SPREAD_2X' | 'STRESS_3X';
  labelAr: string;
  labelEn: string;
  spreadPrice: number;
  netR: number;
  expectancyR: number;
  winRatePct: number;
  maxDrawdownR: number;
}

export type RobustnessVerdict = 'ROBUST' | 'SENSITIVE' | 'FRAGILE' | 'LOW_SAMPLE';

export interface AutoBacktestSuiteReport {
  verdict: RobustnessVerdict;
  labelAr: string;
  labelEn: string;
  noteAr: string;
  noteEn: string;
  scenarios: StressScenario[];
  isExpectancyR: number;
  oosExpectancyR: number;
  decayPct: number | null;
}

const MAX_IMPORT_TICKS = 500_000;

const TF_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
  '1w': 604800,
};

function round2(n: number): number {
  return Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
}

function round3(n: number): number {
  return Number.isFinite(n) ? Number(n.toFixed(3)) : 0;
}

function computeMaxDrawdownR(rList: number[]): number {
  let eq = 0;
  let peak = 0;
  let maxDd = 0;
  for (const r of rList) {
    eq += r;
    if (eq > peak) peak = eq;
    const dd = peak - eq;
    if (dd > maxDd) maxDd = dd;
  }
  return round2(maxDd);
}

function parseTimestampSec(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e11 ? raw / 1000 : raw;
  }
  const s = String(raw ?? '').trim();
  if (!s) return NaN;
  if (/^\d{10,13}$/.test(s)) {
    const n = Number(s);
    return n > 1e11 ? n / 1000 : n;
  }
  // Support Dukascopy CSV format: "02.01.2026 14:30:05.123" or ISO timestamps
  const dmyMatch = s.match(/^(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?/);
  if (dmyMatch) {
    const [, dd, mm, yyyy, hh, min, sec, ms = '0'] = dmyMatch;
    const iso = `${yyyy}-${mm}-${dd}T${hh}:${min}:${sec}.${ms.padEnd(3, '0')}Z`;
    const parsed = Date.parse(iso);
    return Number.isFinite(parsed) ? parsed / 1000 : NaN;
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed / 1000 : NaN;
}

/**
 * Safely parses Dukascopy CSV ("Time,Ask,Bid,AskVolume,BidVolume") or JSON tick exports
 * (such as dukascopy-node output) with strict numeric validation and a 250k tick cap.
 */
export function parseDukascopyTickFile(text: string): TickPoint[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const out: TickPoint[] = [];

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return [];
    }
    const rows = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).ticks)
        ? ((parsed as Record<string, unknown>).ticks as unknown[])
        : [];
    for (const row of rows) {
      if (out.length >= MAX_IMPORT_TICKS) break;
      if (!row || typeof row !== 'object') continue;
      const r = row as Record<string, unknown>;
      const timeSec = parseTimestampSec(r.timestamp ?? r.time ?? r.timeSec ?? r.openTime ?? r.t);
      const ask = Number(r.askPrice ?? r.ask ?? r.a);
      const bid = Number(r.bidPrice ?? r.bid ?? r.b);
      const askVol = Math.max(0, Number(r.askVolume ?? r.askVol ?? r.av ?? 0) || 0);
      const bidVol = Math.max(0, Number(r.bidVolume ?? r.bidVol ?? r.bv ?? 0) || 0);
      if (
        !Number.isFinite(timeSec) ||
        timeSec <= 0 ||
        !Number.isFinite(ask) ||
        !Number.isFinite(bid) ||
        ask <= 0 ||
        bid <= 0 ||
        ask < bid * 0.99 ||
        ask - bid > 50
      ) {
        continue;
      }
      out.push({ timeSec, ask: Math.max(ask, bid), bid: Math.min(ask, bid), askVol, bidVol });
    }
  } else {
    const lines = trimmed.split(/\r?\n/);
    for (const line of lines) {
      if (out.length >= MAX_IMPORT_TICKS) break;
      const clean = line.trim();
      if (!clean) continue;
      const cols = clean.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      if (cols.length < 3) continue;
      const timeSec = parseTimestampSec(cols[0]);
      if (!Number.isFinite(timeSec) || timeSec <= 0) continue; // skips header row safely
      const c1 = Number(cols[1]);
      const c2 = Number(cols[2]);
      if (!Number.isFinite(c1) || !Number.isFinite(c2) || c1 <= 0 || c2 <= 0) continue;
      const ask = Math.max(c1, c2);
      const bid = Math.min(c1, c2);
      if (ask - bid > 50) continue;
      const askVol = cols.length >= 4 ? Math.max(0, Number(cols[3]) || 0) : 0;
      const bidVol = cols.length >= 5 ? Math.max(0, Number(cols[4]) || 0) : 0;
      out.push({ timeSec, ask, bid, askVol, bidVol });
    }
  }

  out.sort((a, b) => a.timeSec - b.timeSec);
  return out;
}

export const DEFAULT_LOCAL_DUKASCOPY_FEED = '/data/xauusd-dukascopy-ticks.json';
const DUKASCOPY_REPO_TICK_PATH = 'public/data/xauusd-dukascopy-ticks.json';

/**
 * Safely converts a GitHub repo shorthand ("owner/repo" or "owner/repo@branch"),
 * GitHub repo URL, or trusted GitHub Raw/same-origin feed URL into a safe fetchable URL.
 */
export function resolveDukascopyFeedUrl(rawInput: string | null | undefined): string | null {
  const trimmed = String(rawInput ?? '').trim();
  if (!trimmed) return null;

  // Same-origin /data/*.json or /data/*.csv path
  if (trimmed.startsWith('/data/') && /^\/data\/[A-Za-z0-9._/-]+\.(?:json|csv)$/i.test(trimmed)) {
    return trimmed;
  }

  // GitHub shorthand: "owner/repo" or "owner/repo@branch"
  const shortMatch = trimmed.match(
    /^([A-Za-z0-9_.-]{1,64})\/([A-Za-z0-9_.-]{1,100})(?:@([A-Za-z0-9._/-]{1,80}))?$/,
  );
  if (shortMatch) {
    const [, owner, repoRaw, branch = 'main'] = shortMatch;
    const repo = repoRaw.replace(/\.git$/i, '');
    return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${DUKASCOPY_REPO_TICK_PATH}`;
  }

  // Validate full HTTPS URLs strictly (never allow untrusted hosts or private IPs)
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();

    if (host === 'github.com' || host === 'www.github.com') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length >= 2) {
        const owner = parts[0];
        const repo = parts[1].replace(/\.git$/i, '');
        if (parts[2] === 'blob' && parts.length >= 5) {
          const branch = parts[3];
          const filePath = parts.slice(4).join('/');
          return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`;
        }
        return `https://raw.githubusercontent.com/${owner}/${repo}/main/${DUKASCOPY_REPO_TICK_PATH}`;
      }
      return null;
    }

    if (
      host === 'raw.githubusercontent.com' ||
      host === 'gist.githubusercontent.com' ||
      host.endsWith('.github.io')
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function classifyOutcome(
  orig: BacktestTrade,
  verifiedReason: BacktestTrade['exitReason'] | 'OPEN',
  verifiedNetR: number,
): VerificationOutcome {
  const origWin = orig.netR > 0.05;
  const origLoss = orig.netR < -0.05;
  const verWin = verifiedNetR > 0.05;
  const verLoss = verifiedNetR < -0.05;

  if ((origWin || orig.exitReason === 'BE' || orig.exitReason === 'TIMEOUT') && verLoss && (verifiedReason === 'SL' || verifiedReason === 'BE')) {
    return 'FLIPPED_TO_SL';
  }
  if ((origLoss || orig.exitReason === 'TIMEOUT') && verWin && (verifiedReason === 'TP' || verifiedReason === 'TP1+TP')) {
    return 'FLIPPED_TO_TP';
  }
  if (Math.abs(verifiedNetR - orig.netR) >= 0.25) {
    return 'CHANGED_R';
  }
  return 'CONFIRMED';
}

function findStartIndex<T>(arr: T[], getTime: (item: T) => number, target: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (getTime(arr[mid]) < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Automatically verifies bar-backtest trades against real higher-resolution 1m sub-bars
 * (conservative SL-wins-ties per minute + full entry/exit spread and commission).
 */
export function verifyTradesWithSubBars(params: {
  trades: BacktestTrade[];
  subBars: Candle[];
  interval: Timeframe;
  settings: EngineSettings;
}): IntrabarVerificationReport {
  const { trades, subBars, interval, settings } = params;
  const sorted = [...subBars].sort((a, b) => a.time - b.time);
  const tfSpan = TF_SECONDS[interval] ?? 900;
  const rows: TradeVerificationRow[] = [];

  let coveredTrades = 0;
  let confirmedCount = 0;
  let flippedToSlCount = 0;
  let flippedToTpCount = 0;
  let changedRCount = 0;
  let originalNetR = 0;
  let verifiedNetR = 0;

  const firstSubTime = sorted[0]?.time ?? Infinity;
  const lastSubTime = sorted[sorted.length - 1]?.time ?? -Infinity;

  for (const tr of trades) {
    if (tr.exitReason === 'OPEN') continue;
    const risk = Math.abs(tr.entryPrice - tr.stopLoss);
    if (!Number.isFinite(risk) || risk <= 0) continue;

    // Require the 1m feed to overlap the trade window meaningfully
    const windowEnd = tr.exitTime + tfSpan;
    if (sorted.length === 0 || tr.entryTime < firstSubTime - 60 || tr.entryTime > lastSubTime) {
      rows.push({
        tradeId: tr.id,
        signalId: tr.signalId,
        direction: tr.direction,
        originalReason: tr.exitReason,
        verifiedReason: tr.exitReason,
        originalNetR: tr.netR,
        verifiedNetR: tr.netR,
        deltaR: 0,
        outcome: 'UNCOVERED',
      });
      continue;
    }

    const startIdx = findStartIndex(sorted, (b) => b.time, tr.entryTime);
    const isShort = tr.direction === 'TOP_SHORT';
    const tp1Price = isShort ? tr.entryPrice - risk * 1.1 : tr.entryPrice + risk * 1.1;
    const commissionPrice = tr.entryPrice * (settings.commissionPct / 100);
    const spread = Math.max(0, settings.spreadCost);
    const beOffset = (spread + commissionPrice) * 1.05;

    let currentStop = tr.stopLoss;
    let beActive = false;
    let partialTaken = false;
    let realizedPartialR = 0;
    let verReason: BacktestTrade['exitReason'] | null = null;
    let rawExit = tr.exitPrice;
    let barsChecked = 0;

    for (let i = startIdx; i < sorted.length; i++) {
      const b = sorted[i];
      if (b.time > windowEnd + 60) break;
      barsChecked += 1;

      const slHit = isShort ? b.high >= currentStop : b.low <= currentStop;
      const tp1Hit = isShort ? b.low <= tp1Price : b.high >= tp1Price;
      const tpHit = isShort ? b.low <= tr.targetPrice : b.high >= tr.targetPrice;

      if (slHit) {
        verReason = partialTaken ? 'TP1+BE' : beActive ? 'BE' : 'SL';
        rawExit = currentStop;
        break;
      }
      if (settings.usePartialTp && settings.targetTp !== 'TP1' && !partialTaken && tp1Hit) {
        partialTaken = true;
        realizedPartialR = 0.5 * 1.1;
        currentStop = isShort ? tr.entryPrice - beOffset : tr.entryPrice + beOffset;
        beActive = true;
        continue;
      }
      if (tpHit) {
        verReason = partialTaken ? 'TP1+TP' : 'TP';
        rawExit = tr.targetPrice;
        break;
      }
      if (settings.useBreakeven && settings.targetTp !== 'TP1' && !partialTaken && !beActive) {
        const fav = isShort ? tr.entryPrice - b.low : b.high - tr.entryPrice;
        if (fav >= risk * 0.95) {
          currentStop = isShort ? tr.entryPrice - beOffset : tr.entryPrice + beOffset;
          beActive = true;
        }
      }
    }

    if (barsChecked === 0) {
      rows.push({
        tradeId: tr.id,
        signalId: tr.signalId,
        direction: tr.direction,
        originalReason: tr.exitReason,
        verifiedReason: tr.exitReason,
        originalNetR: tr.netR,
        verifiedNetR: tr.netR,
        deltaR: 0,
        outcome: 'UNCOVERED',
      });
      continue;
    }

    const finalReason = verReason ?? (partialTaken ? 'TP1+TO' : 'TIMEOUT');
    const finalExit = verReason ? rawExit : tr.exitPrice;
    const grossMove = isShort ? tr.entryPrice - finalExit : finalExit - tr.entryPrice;
    const grossR = grossMove / risk;
    // Apply full round-trip friction (spread + commission)
    const frictionR = (spread + commissionPrice) / risk;
    const totalR = partialTaken ? realizedPartialR + 0.5 * grossR - frictionR : grossR - frictionR;
    const verNetR = round3(totalR);
    const outcome = classifyOutcome(tr, finalReason, verNetR);

    coveredTrades += 1;
    originalNetR += tr.netR;
    verifiedNetR += verNetR;
    if (outcome === 'CONFIRMED') confirmedCount += 1;
    else if (outcome === 'FLIPPED_TO_SL') flippedToSlCount += 1;
    else if (outcome === 'FLIPPED_TO_TP') flippedToTpCount += 1;
    else if (outcome === 'CHANGED_R') changedRCount += 1;

    rows.push({
      tradeId: tr.id,
      signalId: tr.signalId,
      direction: tr.direction,
      originalReason: tr.exitReason,
      verifiedReason: finalReason,
      originalNetR: tr.netR,
      verifiedNetR: verNetR,
      deltaR: round3(verNetR - tr.netR),
      outcome,
    });
  }

  const closedTotal = trades.filter((t) => t.exitReason !== 'OPEN').length;
  return {
    mode: 'SUBBAR_1M',
    totalTrades: closedTotal,
    coveredTrades,
    confirmedCount,
    flippedToSlCount,
    flippedToTpCount,
    changedRCount,
    originalNetR: round2(originalNetR),
    verifiedNetR: round2(verifiedNetR),
    deltaR: round2(verifiedNetR - originalNetR),
    coveragePct: closedTotal > 0 ? Math.round((coveredTrades / closedTotal) * 100) : 0,
    sampleCount: sorted.length,
    meanSpread: null,
    maxSpread: null,
    rows,
  };
}

/**
 * Institutional Bid/Ask tick-by-tick replay for imported Dukascopy CSV/JSON tick datasets.
 * LONG enters at Ask and exits at Bid; SHORT enters at Bid and exits at Ask.
 */
export function verifyTradesWithTicks(params: {
  trades: BacktestTrade[];
  ticks: TickPoint[];
  settings: EngineSettings;
}): IntrabarVerificationReport {
  const { trades, ticks, settings } = params;
  const rows: TradeVerificationRow[] = [];

  let spreadSum = 0;
  let maxSpread = 0;
  for (const tk of ticks) {
    const sp = Math.max(0, tk.ask - tk.bid);
    spreadSum += sp;
    if (sp > maxSpread) maxSpread = sp;
  }
  const meanSpread = ticks.length > 0 ? round3(spreadSum / ticks.length) : null;

  let coveredTrades = 0;
  let confirmedCount = 0;
  let flippedToSlCount = 0;
  let flippedToTpCount = 0;
  let changedRCount = 0;
  let originalNetR = 0;
  let verifiedNetR = 0;

  const firstTick = ticks[0]?.timeSec ?? Infinity;
  const lastTick = ticks[ticks.length - 1]?.timeSec ?? -Infinity;

  for (const tr of trades) {
    if (tr.exitReason === 'OPEN') continue;
    const risk = Math.abs(tr.entryPrice - tr.stopLoss);
    if (!Number.isFinite(risk) || risk <= 0) continue;

    if (ticks.length === 0 || tr.entryTime < firstTick - 120 || tr.entryTime > lastTick) {
      rows.push({
        tradeId: tr.id,
        signalId: tr.signalId,
        direction: tr.direction,
        originalReason: tr.exitReason,
        verifiedReason: tr.exitReason,
        originalNetR: tr.netR,
        verifiedNetR: tr.netR,
        deltaR: 0,
        outcome: 'UNCOVERED',
      });
      continue;
    }

    const startIdx = findStartIndex(ticks, (t) => t.timeSec, tr.entryTime);
    if (startIdx >= ticks.length) continue;

    const isShort = tr.direction === 'TOP_SHORT';
    const entryTick = ticks[startIdx];
    const fillEntry = isShort ? entryTick.bid : entryTick.ask;
    const entrySpread = round3(Math.max(0, entryTick.ask - entryTick.bid));
    const commissionPrice = fillEntry * (settings.commissionPct / 100);
    const tp1Price = isShort ? fillEntry - risk * 1.1 : fillEntry + risk * 1.1;

    let currentStop = tr.stopLoss;
    let beActive = false;
    let partialTaken = false;
    let realizedPartialR = 0;
    let verReason: BacktestTrade['exitReason'] | null = null;
    let fillExit = isShort ? entryTick.ask : entryTick.bid;

    for (let i = startIdx + 1; i < ticks.length; i++) {
      const tk = ticks[i];
      if (tk.timeSec > tr.exitTime + 3600) break;
      const markExit = isShort ? tk.ask : tk.bid;

      const slHit = isShort ? markExit >= currentStop : markExit <= currentStop;
      const tp1Hit = isShort ? markExit <= tp1Price : markExit >= tp1Price;
      const tpHit = isShort ? markExit <= tr.targetPrice : markExit >= tr.targetPrice;

      if (slHit) {
        verReason = partialTaken ? 'TP1+BE' : beActive ? 'BE' : 'SL';
        fillExit = markExit;
        break;
      }
      if (settings.usePartialTp && settings.targetTp !== 'TP1' && !partialTaken && tp1Hit) {
        partialTaken = true;
        realizedPartialR = 0.5 * ((isShort ? fillEntry - markExit : markExit - fillEntry) / risk);
        const beShift = commissionPrice * 1.05;
        currentStop = isShort ? fillEntry - beShift : fillEntry + beShift;
        beActive = true;
        continue;
      }
      if (tpHit) {
        verReason = partialTaken ? 'TP1+TP' : 'TP';
        fillExit = markExit;
        break;
      }
      if (settings.useBreakeven && settings.targetTp !== 'TP1' && !partialTaken && !beActive) {
        const fav = isShort ? fillEntry - markExit : markExit - fillEntry;
        if (fav >= risk * 0.95) {
          const beShift = commissionPrice * 1.05;
          currentStop = isShort ? fillEntry - beShift : fillEntry + beShift;
          beActive = true;
        }
      }
      fillExit = markExit;
    }

    const finalReason = verReason ?? (partialTaken ? 'TP1+TO' : 'TIMEOUT');
    const grossMove = isShort ? fillEntry - fillExit : fillExit - fillEntry;
    const grossR = grossMove / risk;
    const commR = commissionPrice / risk;
    // Spread is already embedded inside real Ask/Bid execution prices — only subtract commission!
    const verNetR = round3(partialTaken ? realizedPartialR + 0.5 * grossR - commR : grossR - commR);
    const outcome = classifyOutcome(tr, finalReason, verNetR);

    coveredTrades += 1;
    originalNetR += tr.netR;
    verifiedNetR += verNetR;
    if (outcome === 'CONFIRMED') confirmedCount += 1;
    else if (outcome === 'FLIPPED_TO_SL') flippedToSlCount += 1;
    else if (outcome === 'FLIPPED_TO_TP') flippedToTpCount += 1;
    else if (outcome === 'CHANGED_R') changedRCount += 1;

    rows.push({
      tradeId: tr.id,
      signalId: tr.signalId,
      direction: tr.direction,
      originalReason: tr.exitReason,
      verifiedReason: finalReason,
      originalNetR: tr.netR,
      verifiedNetR: verNetR,
      deltaR: round3(verNetR - tr.netR),
      outcome,
      spreadAtEntry: entrySpread,
    });
  }

  const closedTotal = trades.filter((t) => t.exitReason !== 'OPEN').length;
  return {
    mode: 'TICK_BID_ASK',
    totalTrades: closedTotal,
    coveredTrades,
    confirmedCount,
    flippedToSlCount,
    flippedToTpCount,
    changedRCount,
    originalNetR: round2(originalNetR),
    verifiedNetR: round2(verifiedNetR),
    deltaR: round2(verifiedNetR - originalNetR),
    coveragePct: closedTotal > 0 ? Math.round((coveredTrades / closedTotal) * 100) : 0,
    sampleCount: ticks.length,
    meanSpread,
    maxSpread: ticks.length > 0 ? round3(maxSpread) : null,
    rows,
  };
}

/**
 * Automatic 3-scenario spread & slippage stress matrix + In-Sample vs Out-Of-Sample decay check.
 */
export function computeAutoBacktestSuite(
  backtest: BacktestResult | null,
  settings: EngineSettings,
): AutoBacktestSuiteReport {
  const closed = backtest?.trades.filter((t) => t.exitReason !== 'OPEN') ?? [];
  const baseSpread = Math.max(0.05, settings.spreadCost);

  const buildScenario = (
    id: StressScenario['id'],
    labelAr: string,
    labelEn: string,
    multiplier: number,
    extraSlippageR: number,
  ): StressScenario => {
    const spreadPrice = round2(baseSpread * multiplier);
    const rList = closed.map((t) => {
      const risk = Math.abs(t.entryPrice - t.stopLoss);
      const extraSpreadPrice = baseSpread * (multiplier - 1);
      const penaltyR = risk > 0 ? extraSpreadPrice / risk + extraSlippageR : extraSlippageR;
      return t.netR - penaltyR;
    });
    const wins = rList.filter((r) => r > 0).length;
    const netR = round2(rList.reduce((acc, r) => acc + r, 0));
    const expectancyR = rList.length > 0 ? round2(netR / rList.length) : 0;
    return {
      id,
      labelAr,
      labelEn,
      spreadPrice,
      netR,
      expectancyR,
      winRatePct: rList.length > 0 ? Math.round((wins / rList.length) * 100) : 0,
      maxDrawdownR: computeMaxDrawdownR(rList),
    };
  };

  const scenarios: StressScenario[] = [
    buildScenario('BASE', 'السبريد الأساسي', 'Base Spread', 1, 0),
    buildScenario('SPREAD_2X', 'سبريد ×2', '2x Spread', 2, 0.02),
    buildScenario('STRESS_3X', 'ضغط ×3 + انزلاق', '3x Stress', 3, 0.05),
  ];

  const isExp = round2(backtest?.inSample.expectancyR ?? 0);
  const oosExp = round2(backtest?.outOfSample.expectancyR ?? 0);
  const decayPct =
    isExp > 0.05 ? Math.round(((oosExp - isExp) / Math.abs(isExp)) * 100) : null;

  if (closed.length < 15) {
    return {
      verdict: 'LOW_SAMPLE',
      labelAr: 'عيّنة صغيرة',
      labelEn: 'Low Sample',
      noteAr: `يوجد ${closed.length} صفقة مغلقة فقط — نحتاج 15+ صفقة (يفضّل 50+) للحكم الإحصائي.`,
      noteEn: `Only ${closed.length} closed trades — need 15+ (ideally 50+) for a reliable stress verdict.`,
      scenarios,
      isExpectancyR: isExp,
      oosExpectancyR: oosExp,
      decayPct,
    };
  }

  const s2 = scenarios[1];
  const s3 = scenarios[2];
  if (s2.expectancyR > 0.05 && oosExp > 0 && s3.expectancyR >= -0.05) {
    return {
      verdict: 'ROBUST',
      labelAr: 'متين نسبياً',
      labelEn: 'Robust',
      noteAr: 'الأداء يحافظ على توقع إيجابي حتى عند مضاعفة السبريد وخارج العيّنة (OOS).',
      noteEn: 'Expectancy stays positive under 2x spread and out-of-sample (OOS).',
      scenarios,
      isExpectancyR: isExp,
      oosExpectancyR: oosExp,
      decayPct,
    };
  }
  if (scenarios[0].expectancyR > 0 && (s2.expectancyR <= 0.05 || oosExp <= 0)) {
    return {
      verdict: 'SENSITIVE',
      labelAr: 'حسّاس للسبريد',
      labelEn: 'Spread Sensitive',
      noteAr: 'التوقع الإيجابي يتراجع بشدة مع اتساع السبريد أو خارج العيّنة — احذر التداول وقت الأخبار.',
      noteEn: 'Edge thins sharply when spread widens or out-of-sample — avoid wide-spread sessions.',
      scenarios,
      isExpectancyR: isExp,
      oosExpectancyR: oosExp,
      decayPct,
    };
  }

  return {
    verdict: 'FRAGILE',
    labelAr: 'هشّ حالياً',
    labelEn: 'Fragile',
    noteAr: 'المتوسط المتوقع سلبي أو ضعيف على هذا الإعداد/الفريم — راجع الفلاتر والوقف قبل التداول.',
    noteEn: 'Expectancy is weak or negative on this setup/timeframe — refine risk rules before live use.',
    scenarios,
    isExpectancyR: isExp,
    oosExpectancyR: oosExp,
    decayPct,
  };
}
