import type { FieldValue } from 'firebase/firestore';
import { getFirestoreDb, handleFirestoreError, OperationType } from '../lib/firebase';
import { isTerminalJournalStatus } from '../quant/journalStatus';
import type { JournalEntry, MarketSymbol, SignalDirection, Timeframe } from '../quant/types';

export { isTerminalJournalStatus };

let firestoreDepsPromise: Promise<{
  fs: typeof import('firebase/firestore');
  db: Awaited<ReturnType<typeof getFirestoreDb>>;
}> | null = null;

function loadFirestoreDeps() {
  if (!firestoreDepsPromise) {
    firestoreDepsPromise = Promise.all([import('firebase/firestore'), getFirestoreDb()]).then(
      ([fs, db]) => ({ fs, db }),
    );
  }
  return firestoreDepsPromise;
}

// Validation constants synchronized verbatim with firebase-blueprint.json & firestore.rules
const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_PATTERN_LABEL = 80;
const MAX_NOTES = 500;
const MAX_CLIENT_CREATED_AT = 40;
const VALID_SYMBOLS = new Set<MarketSymbol>(['XAUUSD']);
const VALID_INTERVALS = new Set<Timeframe>(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w']);
const VALID_DIRS = new Set<SignalDirection>(['TOP_SHORT', 'BOTTOM_LONG']);
const VALID_STATUSES = new Set<JournalEntry['status']>(['PLANNED', 'OPEN', 'WIN', 'LOSS', 'BREAKEVEN']);

function clampFinite(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function sanitizeJournalId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').slice(0, 120);
  if (ID_PATTERN.test(cleaned)) return cleaned;
  return `jrn-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

interface FirestoreJournalCreatePayload {
  ownerId: string;
  clientCreatedAt: string;
  createdAt: FieldValue;
  updatedAt: FieldValue;
  symbol: MarketSymbol;
  interval: Timeframe;
  direction: SignalDirection;
  patternLabel: string;
  status: JournalEntry['status'];
  entry: number;
  stopLoss: number;
  takeProfit: number;
  positionSize: number;
  riskUsd: number;
  notes: string;
  posterior?: number;
  realizedR?: number;
  realizedPnl?: number;
  ifcaFingerprint?: number[];
}

function buildCreatePayload(
  uid: string,
  entry: JournalEntry,
  serverTimeValue: FieldValue,
): FirestoreJournalCreatePayload | null {
  if (!ID_PATTERN.test(uid)) return null;
  if (!VALID_SYMBOLS.has(entry.symbol)) return null;
  if (!VALID_INTERVALS.has(entry.interval)) return null;
  if (!VALID_DIRS.has(entry.direction)) return null;
  if (!VALID_STATUSES.has(entry.status)) return null;
  if (
    !Number.isFinite(entry.entry) || entry.entry <= 0 || entry.entry > 1_000_000 ||
    !Number.isFinite(entry.stopLoss) || entry.stopLoss <= 0 || entry.stopLoss > 1_000_000 ||
    !Number.isFinite(entry.takeProfit) || entry.takeProfit <= 0 || entry.takeProfit > 1_000_000 ||
    !Number.isFinite(entry.positionSize) || entry.positionSize <= 0 || entry.positionSize > 1_000_000 ||
    !Number.isFinite(entry.riskUsd) || entry.riskUsd <= 0 || entry.riskUsd > 10_000_000
  ) {
    return null;
  }

  const parsedMs = Date.parse(entry.createdAt);
  const iso = Number.isFinite(parsedMs) ? new Date(parsedMs).toISOString() : new Date().toISOString();
  const label = (entry.patternLabel.trim() || 'Manual Reversal').slice(0, MAX_PATTERN_LABEL);
  const notes = (entry.notes ?? '').slice(0, MAX_NOTES);

  const payload: FirestoreJournalCreatePayload = {
    ownerId: uid,
    clientCreatedAt: iso.slice(0, MAX_CLIENT_CREATED_AT),
    createdAt: serverTimeValue,
    updatedAt: serverTimeValue,
    symbol: entry.symbol,
    interval: entry.interval,
    direction: entry.direction,
    patternLabel: label,
    status: entry.status,
    entry: entry.entry,
    stopLoss: entry.stopLoss,
    takeProfit: entry.takeProfit,
    positionSize: entry.positionSize,
    riskUsd: entry.riskUsd,
    notes,
  };

  if (entry.posterior !== undefined && Number.isFinite(entry.posterior)) {
    payload.posterior = clampFinite(entry.posterior, 0, 100);
  }
  if (entry.realizedR !== undefined && Number.isFinite(entry.realizedR)) {
    payload.realizedR = clampFinite(entry.realizedR, -100, 100);
  }
  if (entry.realizedPnl !== undefined && Number.isFinite(entry.realizedPnl)) {
    payload.realizedPnl = clampFinite(entry.realizedPnl, -10_000_000, 10_000_000);
  }
  if (
    Array.isArray(entry.ifcaFingerprint) &&
    entry.ifcaFingerprint.length === 6 &&
    entry.ifcaFingerprint.every((v) => typeof v === 'number' && Number.isFinite(v))
  ) {
    payload.ifcaFingerprint = entry.ifcaFingerprint.map((v) => clampFinite(v, -5, 5));
  }
  return payload;
}

function docToJournalEntry(id: string, data: Record<string, unknown>): JournalEntry | null {
  const symbol = String(data.symbol);
  const interval = String(data.interval);
  const direction = String(data.direction);
  const status = String(data.status);
  if (
    !VALID_SYMBOLS.has(symbol as MarketSymbol) ||
    !VALID_INTERVALS.has(interval as Timeframe) ||
    !VALID_DIRS.has(direction as SignalDirection) ||
    !VALID_STATUSES.has(status as JournalEntry['status'])
  ) {
    return null;
  }
  const entry = Number(data.entry);
  const stopLoss = Number(data.stopLoss);
  const takeProfit = Number(data.takeProfit);
  const positionSize = Number(data.positionSize);
  const riskUsd = Number(data.riskUsd);
  if (
    !Number.isFinite(entry) || !Number.isFinite(stopLoss) || !Number.isFinite(takeProfit) ||
    !Number.isFinite(positionSize) || !Number.isFinite(riskUsd)
  ) {
    return null;
  }

  const out: JournalEntry = {
    id,
    createdAt: typeof data.clientCreatedAt === 'string' ? data.clientCreatedAt : new Date().toISOString(),
    symbol: symbol as MarketSymbol,
    interval: interval as Timeframe,
    direction: direction as SignalDirection,
    patternLabel: typeof data.patternLabel === 'string' ? data.patternLabel : 'Trade',
    status: status as JournalEntry['status'],
    entry,
    stopLoss,
    takeProfit,
    positionSize,
    riskUsd,
    notes: typeof data.notes === 'string' ? data.notes : '',
  };

  if (typeof data.posterior === 'number' && Number.isFinite(data.posterior)) {
    out.posterior = data.posterior;
  }
  if (typeof data.realizedR === 'number' && Number.isFinite(data.realizedR)) {
    out.realizedR = data.realizedR;
  }
  if (typeof data.realizedPnl === 'number' && Number.isFinite(data.realizedPnl)) {
    out.realizedPnl = data.realizedPnl;
  }
  if (
    Array.isArray(data.ifcaFingerprint) &&
    data.ifcaFingerprint.length === 6 &&
    data.ifcaFingerprint.every((v) => typeof v === 'number' && Number.isFinite(v))
  ) {
    out.ifcaFingerprint = data.ifcaFingerprint as [number, number, number, number, number, number];
  }

  return out;
}

export function subscribeJournalEntries(
  uid: string,
  onEntries: (entries: JournalEntry[]) => void,
  onError: (err: Error) => void,
): () => void {
  const path = `users/${uid}/journal`;
  let disposed = false;
  let unsubscribeSnapshot: (() => void) | null = null;

  void loadFirestoreDeps()
    .then(({ fs, db }) => {
      if (disposed) return;
      const q = fs.query(
        fs.collection(db, path),
        fs.where('ownerId', '==', uid),
        fs.limit(400),
      );
      unsubscribeSnapshot = fs.onSnapshot(
        q,
        (snapshot) => {
          const items: JournalEntry[] = [];
          for (const d of snapshot.docs) {
            const parsed = docToJournalEntry(d.id, d.data() as Record<string, unknown>);
            if (parsed) items.push(parsed);
          }
          items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
          onEntries(items);
        },
        (error) => {
          try {
            handleFirestoreError(error, OperationType.LIST, path);
          } catch (wrapped) {
            onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
        },
      );
    })
    .catch((err) => {
      if (!disposed) {
        onError(err instanceof Error ? err : new Error(String(err)));
      }
    });

  return () => {
    disposed = true;
    unsubscribeSnapshot?.();
  };
}

export async function createCloudJournalEntry(uid: string, entry: JournalEntry): Promise<void> {
  const safeId = sanitizeJournalId(entry.id);
  const path = `users/${uid}/journal/${safeId}`;
  const { fs, db } = await loadFirestoreDeps();
  const payload = buildCreatePayload(uid, { ...entry, id: safeId }, fs.serverTimestamp());
  if (!payload) {
    throw new Error('Invalid journal entry payload.');
  }
  try {
    await fs.setDoc(fs.doc(db, 'users', uid, 'journal', safeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCloudJournalEntry(
  uid: string,
  entryId: string,
  existing: JournalEntry,
  patch: Partial<JournalEntry>,
): Promise<void> {
  const safeId = sanitizeJournalId(entryId);
  const path = `users/${uid}/journal/${safeId}`;
  const { fs, db } = await loadFirestoreDeps();
  const updateBody: Record<string, unknown> = {
    updatedAt: fs.serverTimestamp(),
  };

  if (patch.notes !== undefined) {
    updateBody.notes = patch.notes.slice(0, MAX_NOTES);
  }

  if (!isTerminalJournalStatus(existing.status)) {
    if (patch.status !== undefined && VALID_STATUSES.has(patch.status)) {
      updateBody.status = patch.status;
    }
    if (patch.realizedR !== undefined && Number.isFinite(patch.realizedR)) {
      updateBody.realizedR = clampFinite(patch.realizedR, -100, 100);
    }
    if (patch.realizedPnl !== undefined && Number.isFinite(patch.realizedPnl)) {
      updateBody.realizedPnl = clampFinite(patch.realizedPnl, -10_000_000, 10_000_000);
    }
  }

  try {
    await fs.updateDoc(fs.doc(db, 'users', uid, 'journal', safeId), updateBody);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCloudJournalEntry(uid: string, entryId: string): Promise<void> {
  const safeId = sanitizeJournalId(entryId);
  const path = `users/${uid}/journal/${safeId}`;
  const { fs, db } = await loadFirestoreDeps();
  try {
    await fs.deleteDoc(fs.doc(db, 'users', uid, 'journal', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function importCloudJournalEntries(
  uid: string,
  entries: JournalEntry[],
  existingIds: Set<string>,
): Promise<number> {
  const path = `users/${uid}/journal`;
  const { fs, db } = await loadFirestoreDeps();
  const ts = fs.serverTimestamp();
  const validItems: Array<{ id: string; payload: FirestoreJournalCreatePayload }> = [];

  for (const entry of entries.slice(0, 200)) {
    const safeId = sanitizeJournalId(entry.id);
    if (existingIds.has(safeId)) continue;
    const payload = buildCreatePayload(uid, { ...entry, id: safeId }, ts);
    if (payload) validItems.push({ id: safeId, payload });
  }

  if (validItems.length === 0) return 0;

  // Firestore rules allow max 20 get()/exists() calls per writeBatch; 6 * 2 <= 12 stays safely under limit.
  const BATCH_CHUNK_SIZE = 6;
  let written = 0;
  try {
    for (let i = 0; i < validItems.length; i += BATCH_CHUNK_SIZE) {
      const chunk = validItems.slice(i, i + BATCH_CHUNK_SIZE);
      const batch = fs.writeBatch(db);
      for (const item of chunk) {
        batch.set(fs.doc(db, 'users', uid, 'journal', item.id), item.payload);
      }
      await batch.commit();
      written += chunk.length;
    }
    return written;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
