import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { DataQualityReport } from '../quant/dataQuality';
import { runAnalysisAndBacktest } from '../quant/engine';
import { playSniperTone } from '../quant/format';
import { annotateSnapshotWithIfca } from '../quant/ifcaEngine';
import { buildMTFContext, getHigherTimeframes, summarizeHigherTimeframe } from '../quant/mtf';
import { computeQuantitativeScore } from '../quant/scoringEngine';
import { appendAuditEvents, loadAuditLog, saveAuditLog, type ImmutableSignalLogEntry } from '../quant/signalAudit';
import type {
  ActiveTab,
  Candle,
  EngineMode,
  EngineSettings,
  JournalEntry,
  MarketDataset,
  AnalysisSnapshot,
  MarketSymbol,
  QuantSignal,
  RadarOpportunity,
  Timeframe,
} from '../quant/types';
import { fetchBrowserLiveDataset, isPriceCompatible, RADAR_PAIRS, TIMEFRAMES } from '../services/marketClient';

interface UseRadarScannerParams {
  symbol: MarketSymbol;
  interval: Timeframe;
  lookbackBars: number;
  tab: ActiveTab;
  settingsBySymbol: Record<MarketSymbol, EngineSettings>;
  soundAlerts: boolean;
  engineMode: EngineMode;
  newsLocked: boolean;
  clientHtfCacheRef: MutableRefObject<Map<string, { candles: Candle[]; cachedAt: number }>>;
  journalRef: MutableRefObject<JournalEntry[]>;
  fetchMarketData: (sym: MarketSymbol, iv: Timeframe, limit: number, showSpinner?: boolean) => Promise<void>;
}

export function useRadarScanner({
  symbol,
  interval,
  lookbackBars,
  tab,
  settingsBySymbol,
  soundAlerts,
  engineMode,
  newsLocked,
  clientHtfCacheRef,
  journalRef,
  fetchMarketData,
}: UseRadarScannerParams) {
  const [radarItems, setRadarItems] = useState<RadarOpportunity[]>([]);
  const [radarScanning, setRadarScanning] = useState<boolean>(false);
  const knownLocksRef = useRef<Set<string>>(new Set());

  const runRadarScan = useCallback(async () => {
    setRadarScanning(true);
    try {
      const htfBySymbol: Record<MarketSymbol, Partial<Record<Timeframe, Candle[]>>> = {
        XAUUSD: {},
      };
      const nowRadar = Date.now();
      const targetPairs = RADAR_PAIRS.filter((p) => p.symbol === symbol);
      const scanFrames = TIMEFRAMES.filter((iv) => iv !== '1m');
      let rateLimited = false;
      const staleFrames = scanFrames.filter((iv) => {
        const cached = clientHtfCacheRef.current.get(`${symbol}:${iv}`);
        if (cached && nowRadar - cached.cachedAt < 180_000 && cached.candles.length >= 120) {
          htfBySymbol[symbol][iv] = cached.candles;
          return false;
        }
        return true;
      });

      // Fetch stale frames in gentle sequential pairs to avoid triggering preview proxy rate limits
      for (let i = 0; i < staleFrames.length; i += 2) {
        const chunk = staleFrames.slice(i, i + 2);
        await Promise.allSettled(
          chunk.map(async (iv) => {
            let data: MarketDataset | null = null;
            if (!rateLimited) {
              const res = await fetch(`/api/market/candles?symbol=${symbol}&interval=${iv}&limit=320`);
              const ct = res.headers.get('content-type') ?? '';
              if (res.status === 429 || !ct.includes('application/json')) {
                rateLimited = true;
              } else if (res.ok) {
                data = (await res.json()) as MarketDataset;
              }
            }
            if ((!data || data.isFallback || !data.candles?.length) && rateLimited) {
              const ac = new AbortController();
              const tId = window.setTimeout(() => ac.abort(), 5_000);
              try {
                data = await fetchBrowserLiveDataset(symbol, iv, 320, ac.signal);
              } finally {
                window.clearTimeout(tId);
              }
            }
            if (data?.candles?.length) {
              htfBySymbol[symbol][iv] = data.candles;
              if (!data.isFallback) {
                clientHtfCacheRef.current.set(`${symbol}:${iv}`, { candles: data.candles, cachedAt: Date.now() });
              }
            }
          }),
        );
        if (i + 2 < staleFrames.length) {
          await new Promise((r) => window.setTimeout(r, 150));
        }
      }

      const results = await Promise.allSettled(
        targetPairs.map(async ({ symbol: sym, interval: iv }) => {
          const symHtf = htfBySymbol[sym];
          let candles = symHtf[iv];
          let spotPrice: number | null = null;
          let source = 'Cached HTF';
          let isLive = true;

          if (!candles || candles.length < 120) {
            const cachedLocal = clientHtfCacheRef.current.get(`${sym}:${iv}`);
            if (cachedLocal && nowRadar - cachedLocal.cachedAt < 180_000 && cachedLocal.candles.length >= 120) {
              candles = cachedLocal.candles;
            } else {
              let data: MarketDataset | null = null;
              if (!rateLimited) {
                const res = await fetch(`/api/market/candles?symbol=${sym}&interval=${iv}&limit=480`);
                const ct = res.headers.get('content-type') ?? '';
                if (res.status === 429 || !ct.includes('application/json')) {
                  rateLimited = true;
                } else if (res.ok) {
                  data = (await res.json()) as MarketDataset;
                }
              }
              if (!data || data.isFallback || !data.candles?.length) {
                const ac = new AbortController();
                const tId = window.setTimeout(() => ac.abort(), 5_000);
                try {
                  data = await fetchBrowserLiveDataset(sym, iv, 480, ac.signal);
                } finally {
                  window.clearTimeout(tId);
                }
              }
              if (!data || !data.candles?.length) {
                throw new Error('Data unavailable');
              }
              candles = data.candles;
              spotPrice = data.spotPrice;
              source = data.source;
              isLive = data.isLive;
            }
          }

          const s = settingsBySymbol[sym];
          const mtfSummaries = getHigherTimeframes(iv)
            .map((htf) => {
              const hc = symHtf[htf];
              return hc && hc.length >= 40 ? summarizeHigherTimeframe(htf, hc) : null;
            })
            .filter((x): x is NonNullable<typeof x> => x !== null);
          const pairMtf = mtfSummaries.length > 0 ? buildMTFContext(mtfSummaries) : null;

          const { snapshot: rawSnap, backtest: bt } = runAnalysisAndBacktest(
            sym,
            iv,
            candles,
            s,
            pairMtf,
            symHtf,
            journalRef.current,
          );
          const { snapshot: snap } = annotateSnapshotWithIfca(
            rawSnap,
            bt,
            journalRef.current,
          );
          const lastBar = snap.candles[snap.candles.length - 1];
          const lastAtr = snap.atr[snap.atr.length - 1] ?? Math.max(0.01, lastBar.high - lastBar.low);
          const ifcaApproved = snap.signals.filter((sg) => (sg.ifca?.sizeMultiplier ?? 0) > 0);
          const latestSig =
            engineMode === 'IFCA' && ifcaApproved.length > 0
              ? ifcaApproved[ifcaApproved.length - 1]
              : snap.signals[snap.signals.length - 1];
          if (!latestSig || !lastBar) return null;

          const barsAgo = snap.candles.length - 1 - latestSig.barIndex;
          const distanceAtr = lastAtr > 0 ? Math.abs(lastBar.close - latestSig.entry) / lastAtr : 0;
          const status: RadarOpportunity['status'] =
            barsAgo <= 4 && !latestSig.isForming
              ? 'ACTIVE_LOCK'
              : distanceAtr <= 1.25 || snap.dealingRange.positionPct >= 72 || snap.dealingRange.positionPct <= 28
                ? 'APPROACHING_ZONE'
                : 'WATCH';

          const opp: RadarOpportunity = {
            id: `rad-${sym}-${iv}-${latestSig.time}`,
            symbol: sym,
            interval: iv,
            spotPrice: spotPrice ?? lastBar.close,
            direction: latestSig.direction,
            patternLabelAr: latestSig.patternLabelAr,
            patternLabelEn: latestSig.patternLabelEn,
            posterior: latestSig.posterior,
            rangePositionPct: snap.dealingRange.positionPct,
            distanceAtr: Number(distanceAtr.toFixed(2)),
            entry: latestSig.entry,
            stopLoss: latestSig.stopLoss,
            tp2: latestSig.tp2,
            rr2: latestSig.rr2,
            status,
            signalTime: latestSig.time,
            regime: snap.markov.currentRegime,
            source,
            isLive,
            ifcaVerdict: latestSig.ifca?.verdict,
            ifcaMargin: latestSig.ifca?.margin,
            ifcaSizeMultiplier: latestSig.ifca?.sizeMultiplier,
          };
          return opp;
        }),
      );

      const opps: RadarOpportunity[] = [];
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value) opps.push(r.value);
      }

      const priority = (st: RadarOpportunity['status']) =>
        st === 'ACTIVE_LOCK' ? 0 : st === 'APPROACHING_ZONE' ? 1 : 2;
      opps.sort((a, b) => priority(a.status) - priority(b.status) || b.posterior - a.posterior);

      const newLocks = opps.filter((o) => o.status === 'ACTIVE_LOCK' && !knownLocksRef.current.has(o.id));
      if (newLocks.length > 0 && soundAlerts && !newsLocked) playSniperTone();
      for (const o of opps) {
        if (o.status === 'ACTIVE_LOCK') knownLocksRef.current.add(o.id);
      }
      setRadarItems(opps);
    } finally {
      setRadarScanning(false);
    }
  }, [symbol, settingsBySymbol, soundAlerts, engineMode, newsLocked, clientHtfCacheRef, journalRef]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runRadarScan();
    }, 9_000);
    return () => window.clearTimeout(timer);
  }, [runRadarScan]);

  // Gentle auto-sync (WS handles live ticks & bar rollover continuously without hitting the proxy)
  useEffect(() => {
    if (tab !== 'terminal') return;
    let tickCount = 0;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      tickCount += 1;
      void fetchMarketData(symbol, interval, lookbackBars, false);
      if (tickCount % 2 === 0) {
        void runRadarScan();
      }
    }, 90_000);
    return () => window.clearInterval(timer);
  }, [tab, symbol, interval, lookbackBars, fetchMarketData, runRadarScan]);

  return {
    radarItems,
    radarScanning,
    runRadarScan,
  };
}

interface UseActiveSignalAuditParams {
  chartDisplaySnapshot: AnalysisSnapshot | null;
  freshSignals: QuantSignal[];
  symbol: MarketSymbol;
  interval: Timeframe;
  dataset: MarketDataset | null;
  calibratedDataset: MarketDataset | null;
  calibratedSlowLiveOverride: number | null;
  dataQuality: DataQualityReport | null;
}

export function useActiveSignalAudit({
  chartDisplaySnapshot,
  freshSignals,
  symbol,
  interval,
  dataset,
  calibratedDataset,
  calibratedSlowLiveOverride,
  dataQuality,
}: UseActiveSignalAuditParams): RadarOpportunity[] {
  const auditLogRef = useRef<ImmutableSignalLogEntry[] | null>(null);

  // Scope the floating radar HUD strictly to freshly discovered active signals on the current symbol & timeframe
  const activeTimeframeRadarItems = useMemo<RadarOpportunity[]>(() => {
    if (!chartDisplaySnapshot || freshSignals.length === 0) return [];
    const candles = chartDisplaySnapshot.candles;
    const lastBar = candles[candles.length - 1];
    if (!lastBar) return [];
    const lastAtr =
      chartDisplaySnapshot.atr[chartDisplaySnapshot.atr.length - 1] ?? Math.max(0.01, lastBar.high - lastBar.low);
    const liveSpot =
      calibratedSlowLiveOverride !== null &&
      !calibratedDataset?.isFallback &&
      isPriceCompatible(calibratedSlowLiveOverride, lastBar.close)
        ? calibratedSlowLiveOverride
        : calibratedDataset?.spotPrice ?? lastBar.close;

    const latestFresh = [...freshSignals].sort((a, b) => b.time - a.time);

    return latestFresh.map((sig) => {
      const barsAgo = Math.max(0, candles.length - 1 - sig.barIndex);
      const distanceAtr = lastAtr > 0 ? Math.abs(lastBar.close - sig.entry) / lastAtr : 0;
      const status: RadarOpportunity['status'] =
        barsAgo <= 4
          ? 'ACTIVE_LOCK'
          : distanceAtr <= 1.25
            ? 'APPROACHING_ZONE'
            : 'WATCH';
      const scored = computeQuantitativeScore(sig, {
        volumeAvailable: dataQuality?.volumeAvailable,
        isInvalidated: false,
      });
      const radarStatus: RadarOpportunity['radarStatus'] =
        status === 'ACTIVE_LOCK'
          ? 'ACTIVE'
          : scored.reversalStage === 'CONFIRMED'
            ? 'CONFIRMED'
            : scored.reversalStage === 'DEVELOPING'
              ? 'DEVELOPING'
              : 'WATCHING';
      const activeEvidence = sig.factors.filter((f) => f.active);

      return {
        id: `tf-${symbol}-${interval}-${sig.id}`,
        symbol,
        interval,
        spotPrice: liveSpot,
        direction: sig.direction,
        patternLabelAr: sig.patternLabelAr,
        patternLabelEn: sig.patternLabelEn,
        posterior: sig.posterior,
        rangePositionPct: chartDisplaySnapshot.dealingRange.positionPct,
        distanceAtr: Number(distanceAtr.toFixed(2)),
        entry: sig.entry,
        stopLoss: sig.stopLoss,
        tp1: sig.tp1,
        tp2: sig.tp2,
        tp3: sig.tp3,
        rr1: sig.rr1,
        rr2: sig.rr2,
        rr3: sig.rr3,
        status,
        signalTime: sig.time,
        regime: chartDisplaySnapshot.markov.currentRegime,
        source: dataset?.source ?? 'Live',
        isLive: Boolean(dataset?.isLive),
        ifcaVerdict: sig.ifca?.verdict,
        ifcaMargin: sig.ifca?.margin,
        ifcaSizeMultiplier: sig.ifca?.sizeMultiplier,
        score: scored.totalScore,
        scoreTier: scored.tier,
        scoreTierAr: scored.tierLabelAr,
        scoreTierEn: scored.tierLabelEn,
        reversalStage: scored.reversalStage,
        reversalLabelAr: scored.reversalLabelAr,
        reversalLabelEn: scored.reversalLabelEn,
        invalidation: sig.stopLoss,
        radarStatus,
        evidenceAr: activeEvidence.map((f) => f.detailAr),
        evidenceEn: activeEvidence.map((f) => f.detailEn),
      };
    });
  }, [chartDisplaySnapshot, freshSignals, symbol, interval, dataset, calibratedDataset, calibratedSlowLiveOverride, dataQuality]);

  // Append-only immutable signal audit log (separating PROVISIONAL vs CONFIRMED events)
  useEffect(() => {
    if (activeTimeframeRadarItems.length === 0) return;
    if (auditLogRef.current === null) {
      auditLogRef.current = loadAuditLog();
    }
    const events = activeTimeframeRadarItems.map((item) => ({
      signalId: item.id,
      signalTime: item.signalTime,
      symbol: item.symbol,
      interval: item.interval,
      direction: item.direction,
      certainty: (item.reversalStage === 'CONFIRMED' ? 'CONFIRMED' : 'PROVISIONAL') as 'CONFIRMED' | 'PROVISIONAL',
      status: item.radarStatus ?? 'WATCHING',
      entry: item.entry,
      stopLoss: item.stopLoss,
      tp1: item.tp1 ?? item.tp2,
      tp2: item.tp2,
      tp3: item.tp3 ?? item.tp2,
      score: item.score ?? Math.round(item.posterior),
      note: item.reversalLabelEn ?? item.patternLabelEn,
    }));
    const nextLog = appendAuditEvents(auditLogRef.current, events);
    if (nextLog.length !== auditLogRef.current.length) {
      auditLogRef.current = nextLog;
      saveAuditLog(nextLog);
    }
  }, [activeTimeframeRadarItems]);

  return activeTimeframeRadarItems;
}
