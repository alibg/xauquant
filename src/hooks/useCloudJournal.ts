import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { recordNonFatal } from '../lib/safeError';
import { readJsonStorage, STORAGE_KEYS, writeJsonStorage } from '../lib/storage';
import {
  buildAutoJournalCandidates,
  isAutoJournalId,
  planAutoJournalSync,
} from '../quant/autoJournal';
import type {
  BacktestTrade,
  EngineSettings,
  JournalEntry,
  Language,
  MarketDataset,
  AnalysisSnapshot,
  QuantSignal,
} from '../quant/types';
import {
  createCloudJournalEntry,
  deleteCloudJournalEntry,
  importCloudJournalEntries,
  subscribeJournalEntries,
  updateCloudJournalEntry,
} from '../services/journalStore';
import { isPriceCompatible } from '../services/marketClient';

interface UseCloudJournalParams {
  user: User | null;
  authReady: boolean;
  profileReady: boolean;
  lang: Language;
}

export function useCloudJournal({ user, authReady, profileReady, lang }: UseCloudJournalParams) {
  const isCloudJournalActive = Boolean(authReady && user && user.emailVerified && profileReady);
  const cloudUid = isCloudJournalActive && user ? user.uid : null;

  const [localJournal, setLocalJournal] = useState<JournalEntry[]>(() =>
    readJsonStorage<JournalEntry[]>(STORAGE_KEYS.journal, []),
  );
  const [cloudJournal, setCloudJournal] = useState<JournalEntry[]>([]);
  const [cloudLoading, setCloudLoading] = useState<boolean>(false);
  const [cloudSyncedUid, setCloudSyncedUid] = useState<string | null>(null);
  const [journalSyncError, setJournalSyncError] = useState<string | null>(null);
  const [migratingLocal, setMigratingLocal] = useState<boolean>(false);
  const [autoJournalEnabled, setAutoJournalEnabled] = useState<boolean>(
    () => readJsonStorage<boolean>(STORAGE_KEYS.autoJournal, true) !== false,
  );
  const [autoSyncBusy, setAutoSyncBusy] = useState<boolean>(false);
  const [dismissedAutoIds, setDismissedAutoIds] = useState<string[]>(() =>
    readJsonStorage<string[]>(STORAGE_KEYS.dismissedAutoIds, []),
  );

  const journal = cloudUid ? cloudJournal : localJournal;
  const journalRef = useRef<JournalEntry[]>(journal);
  journalRef.current = journal;

  const attemptedAutoIdsRef = useRef<Set<string>>(new Set());
  const autoSyncInFlightRef = useRef<boolean>(false);

  useEffect(() => {
    writeJsonStorage(STORAGE_KEYS.journal, localJournal);
  }, [localJournal]);

  useEffect(() => {
    writeJsonStorage(STORAGE_KEYS.autoJournal, autoJournalEnabled);
  }, [autoJournalEnabled]);

  useEffect(() => {
    writeJsonStorage(STORAGE_KEYS.dismissedAutoIds, dismissedAutoIds.slice(-300));
  }, [dismissedAutoIds]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!e.newValue || e.key !== STORAGE_KEYS.journal) return;
      try {
        setLocalJournal(JSON.parse(e.newValue) as JournalEntry[]);
      } catch (err) {
        recordNonFatal('app:crossTabJournalSync', err);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    attemptedAutoIdsRef.current.clear();
    if (!cloudUid) {
      setCloudJournal([]);
      setCloudLoading(false);
      setCloudSyncedUid(null);
      setJournalSyncError(null);
      return;
    }
    setCloudLoading(true);
    setCloudSyncedUid(null);
    setJournalSyncError(null);
    const unsubscribe = subscribeJournalEntries(
      cloudUid,
      (items) => {
        setCloudJournal(items);
        setCloudLoading(false);
        setCloudSyncedUid(cloudUid);
      },
      (err) => {
        setCloudLoading(false);
        setJournalSyncError(err.message);
      },
    );
    return unsubscribe;
  }, [cloudUid]);

  // Only closed WIN/LOSS/realizedR entries affect Bayesian/IFCA learning seeds; ignore PLANNED/OPEN mutations
  const closedJournalSigRef = useRef<string>('');
  const closedJournalSeedsRef = useRef<JournalEntry[]>([]);
  const seedJournalEntries = useMemo(() => {
    const filtered = journal.filter(
      (j) => j.status === 'WIN' || j.status === 'LOSS' || typeof j.realizedR === 'number',
    );
    const sig = filtered.map((j) => `${j.id}:${j.status}:${j.realizedR ?? ''}:${j.createdAt}`).join('|');
    if (sig !== closedJournalSigRef.current) {
      closedJournalSigRef.current = sig;
      closedJournalSeedsRef.current = filtered;
    }
    return closedJournalSeedsRef.current;
  }, [journal]);

  const handleJournalAdd = useCallback(
    async (entry: JournalEntry) => {
      if (cloudUid) {
        setJournalSyncError(null);
        try {
          await createCloudJournalEntry(cloudUid, entry);
        } catch (err) {
          setJournalSyncError(err instanceof Error ? err.message : 'Failed to save trade.');
        }
        return;
      }
      setLocalJournal((prev) => [entry, ...prev]);
    },
    [cloudUid],
  );

  const handleJournalUpdate = useCallback(
    async (id: string, patch: Partial<JournalEntry>) => {
      if (cloudUid) {
        const existing = cloudJournal.find((e) => e.id === id);
        if (!existing) return;
        setJournalSyncError(null);
        try {
          await updateCloudJournalEntry(cloudUid, id, existing, patch);
        } catch (err) {
          setJournalSyncError(err instanceof Error ? err.message : 'Failed to update trade.');
        }
        return;
      }
      setLocalJournal((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));
    },
    [cloudUid, cloudJournal],
  );

  const handleJournalDelete = useCallback(
    async (id: string) => {
      if (isAutoJournalId(id)) {
        setDismissedAutoIds((prev) => (prev.includes(id) ? prev : [...prev.slice(-299), id]));
      }
      if (cloudUid) {
        setJournalSyncError(null);
        try {
          await deleteCloudJournalEntry(cloudUid, id);
        } catch (err) {
          setJournalSyncError(err instanceof Error ? err.message : 'Failed to delete trade.');
        }
        return;
      }
      setLocalJournal((prev) => prev.filter((e) => e.id !== id));
    },
    [cloudUid],
  );

  const handleJournalImport = useCallback(
    async (imported: JournalEntry[]) => {
      if (cloudUid) {
        setJournalSyncError(null);
        try {
          await importCloudJournalEntries(
            cloudUid,
            imported,
            new Set(cloudJournal.map((e) => e.id)),
          );
        } catch (err) {
          setJournalSyncError(err instanceof Error ? err.message : 'Failed to import trades.');
        }
        return;
      }
      setLocalJournal(imported);
    },
    [cloudUid, cloudJournal],
  );

  const handleMigrateLocalToCloud = useCallback(async () => {
    if (!cloudUid || localJournal.length === 0) return;
    setMigratingLocal(true);
    setJournalSyncError(null);
    try {
      await importCloudJournalEntries(
        cloudUid,
        localJournal,
        new Set(cloudJournal.map((e) => e.id)),
      );
      setLocalJournal([]);
    } catch (err) {
      setJournalSyncError(err instanceof Error ? err.message : 'Failed to sync local trades.');
    } finally {
      setMigratingLocal(false);
    }
  }, [cloudUid, localJournal, cloudJournal]);

  const handleSaveSignalToJournal = useCallback(
    (sig: QuantSignal, positionUnits: number, riskUsd: number) => {
      const dirSign = sig.direction === 'TOP_SHORT' ? -1 : 1;
      const clampVal = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
      const ifcaFingerprint: [number, number, number, number, number, number] | undefined = sig.ifca
        ? [
            dirSign,
            (sig.rangePositionPct - 50) / 50,
            clampVal((sig.ifca.tensionCompression - 1.0) / 1.0, -1.2, 1.5),
            clampVal((sig.ifca.effortEfficiency - 0.5) / 0.5, -1.2, 1.5),
            sig.ifca.obligationNet,
            clampVal((sig.closeStrength - 0.5) * 2, -1, 1),
          ]
        : undefined;

      const entry: JournalEntry = {
        id: `jrn-${sig.id}-${Date.now()}`,
        createdAt: new Date().toISOString(),
        symbol: sig.symbol,
        interval: sig.interval,
        direction: sig.direction,
        patternLabel: lang === 'ar' ? sig.patternLabelAr : sig.patternLabelEn,
        status: 'PLANNED',
        entry: sig.entry,
        stopLoss: sig.stopLoss,
        takeProfit: sig.tp2,
        positionSize: Number(positionUnits.toFixed(4)),
        riskUsd: Number(riskUsd.toFixed(2)),
        posterior: sig.posterior,
        ifcaFingerprint,
        notes: lang === 'ar' ? sig.summaryAr : sig.summaryEn,
      };
      void handleJournalAdd(entry);
    },
    [lang, handleJournalAdd],
  );

  const localDraftCount = useMemo(
    () => (cloudUid ? localJournal.filter((e) => !cloudJournal.some((c) => c.id === e.id)).length : 0),
    [cloudUid, localJournal, cloudJournal],
  );

  return {
    isCloudJournalActive,
    cloudUid,
    localJournal,
    cloudJournal,
    cloudLoading,
    cloudSyncedUid,
    journalSyncError,
    setJournalSyncError,
    migratingLocal,
    autoJournalEnabled,
    setAutoJournalEnabled,
    autoSyncBusy,
    setAutoSyncBusy,
    dismissedAutoIds,
    journal,
    journalRef,
    seedJournalEntries,
    localDraftCount,
    attemptedAutoIdsRef,
    autoSyncInFlightRef,
    setLocalJournal,
    handleJournalAdd,
    handleJournalUpdate,
    handleJournalDelete,
    handleJournalImport,
    handleMigrateLocalToCloud,
    handleSaveSignalToJournal,
  };
}

interface UseAutoJournalSyncParams {
  autoJournalEnabled: boolean;
  authReady: boolean;
  cloudUid: string | null;
  cloudLoading: boolean;
  cloudSyncedUid: string | null;
  cloudJournal: JournalEntry[];
  journal: JournalEntry[];
  dismissedAutoIds: string[];
  dataset: MarketDataset | null;
  snapshot: AnalysisSnapshot | null;
  displaySnapshot: AnalysisSnapshot | null;
  backtestTrades: BacktestTrade[];
  currentSettings: EngineSettings;
  slowLiveOverride: number | null;
  lang: Language;
  attemptedAutoIdsRef: React.MutableRefObject<Set<string>>;
  autoSyncInFlightRef: React.MutableRefObject<boolean>;
  setAutoSyncBusy: (busy: boolean) => void;
  setJournalSyncError: (err: string | null) => void;
  setLocalJournal: React.Dispatch<React.SetStateAction<JournalEntry[]>>;
}

export function useAutoJournalSync({
  autoJournalEnabled,
  authReady,
  cloudUid,
  cloudLoading,
  cloudSyncedUid,
  cloudJournal,
  journal,
  dismissedAutoIds,
  dataset,
  snapshot,
  displaySnapshot,
  backtestTrades,
  currentSettings,
  slowLiveOverride,
  lang,
  attemptedAutoIdsRef,
  autoSyncInFlightRef,
  setAutoSyncBusy,
  setJournalSyncError,
  setLocalJournal,
}: UseAutoJournalSyncParams) {
  // Automatic Extraction & Firebase Persistence Loop (feeds Vault C, Bayesian, Causal Gate & Adaptive Sizing)
  useEffect(() => {
    if (!autoJournalEnabled) return;
    if (!authReady || (cloudUid && (cloudLoading || cloudSyncedUid !== cloudUid))) return;
    if (!dataset || dataset.isFallback || !snapshot || !displaySnapshot) return;
    if (autoSyncInFlightRef.current) return;

    const liveSpot =
      slowLiveOverride !== null &&
      dataset.candles.length > 0 &&
      isPriceCompatible(slowLiveOverride, dataset.candles[dataset.candles.length - 1].close)
        ? slowLiveOverride
        : dataset.spotPrice;

    const candidates = buildAutoJournalCandidates({
      snapshot: displaySnapshot,
      approvedSignals: displaySnapshot.signals,
      backtestTrades,
      settings: currentSettings,
      livePrice: liveSpot,
      lang,
    });

    const dismissedSet = new Set(dismissedAutoIds);
    const plan = planAutoJournalSync({
      candidates,
      allSignals: snapshot.signals,
      snapshot,
      backtestTrades,
      settings: currentSettings,
      livePrice: liveSpot,
      lang,
      existingJournal: journal,
      dismissedIds: dismissedSet,
      attemptedCreateIds: attemptedAutoIdsRef.current,
    });

    if (plan.toCreate.length === 0 && plan.toUpdate.length === 0) return;

    if (cloudUid) {
      autoSyncInFlightRef.current = true;
      setAutoSyncBusy(true);
      for (const item of plan.toCreate) attemptedAutoIdsRef.current.add(item.id);
      const existingIds = new Set(cloudJournal.map((e) => e.id));

      void (async () => {
        try {
          if (plan.toCreate.length > 0) {
            await importCloudJournalEntries(cloudUid, plan.toCreate, existingIds);
          }
          for (const upd of plan.toUpdate) {
            await updateCloudJournalEntry(cloudUid, upd.existing.id, upd.existing, upd.patch);
          }
        } catch (err) {
          setJournalSyncError(err instanceof Error ? err.message : 'Auto-journal sync error');
        } finally {
          autoSyncInFlightRef.current = false;
          setAutoSyncBusy(false);
        }
      })();
      return;
    }

    // Local fallback before Google sign-in so intelligence & Vault C immediately learn
    if (plan.toCreate.length > 0) {
      for (const item of plan.toCreate) attemptedAutoIdsRef.current.add(item.id);
    }
    setLocalJournal((prev) => {
      const existingSet = new Set(prev.map((e) => e.id));
      const fresh = plan.toCreate.filter((c) => !existingSet.has(c.id));
      const patchById = new Map(plan.toUpdate.map((u) => [u.existing.id, u.patch]));
      if (fresh.length === 0 && patchById.size === 0) return prev;
      const updated = prev.map((e) => {
        const patch = patchById.get(e.id);
        return patch ? { ...e, ...patch } : e;
      });
      return [...fresh.reverse(), ...updated];
    });
  }, [
    autoJournalEnabled,
    authReady,
    cloudUid,
    cloudLoading,
    cloudSyncedUid,
    cloudJournal,
    dataset,
    snapshot,
    displaySnapshot,
    backtestTrades,
    currentSettings,
    slowLiveOverride,
    lang,
    journal,
    dismissedAutoIds,
    attemptedAutoIdsRef,
    autoSyncInFlightRef,
    setAutoSyncBusy,
    setJournalSyncError,
    setLocalJournal,
  ]);
}
