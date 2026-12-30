import { recordNonFatal } from '../lib/safeError';
import type { MarketSymbol, SignalDirection, Timeframe } from './types';

export const AUDIT_VERSION = '2.7.0';
const AUDIT_STORAGE_KEY = 'agq_signal_audit_log_v27';
const MAX_AUDIT_ENTRIES = 300;

export type AuditSignalStatus =
  | 'WATCHING'
  | 'DEVELOPING'
  | 'CONFIRMED'
  | 'ACTIVE'
  | 'INVALIDATED'
  | 'COMPLETED';

export type SignalCertainty = 'PROVISIONAL' | 'CONFIRMED';

export interface ImmutableSignalLogEntry {
  eventId: string;
  signalId: string;
  recordedAt: string; // ISO UTC when event was appended
  signalTime: number; // Candle open Unix seconds
  symbol: MarketSymbol;
  interval: Timeframe;
  direction: SignalDirection;
  certainty: SignalCertainty;
  status: AuditSignalStatus;
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  score: number;
  note: string;
}

/**
 * Append-only immutable audit log (Directive §12).
 * Prior events are NEVER modified or overwritten — every state transition is appended as a new event.
 */
export function appendAuditEvents(
  existing: readonly ImmutableSignalLogEntry[],
  incoming: readonly Omit<ImmutableSignalLogEntry, 'eventId' | 'recordedAt'>[],
  nowIso?: string,
): ImmutableSignalLogEntry[] {
  const seenKey = new Set(
    existing.map((e) => `${e.signalId}:${e.status}:${e.certainty}`),
  );
  const ts = nowIso ?? new Date().toISOString();
  const additions: ImmutableSignalLogEntry[] = [];

  for (const item of incoming) {
    const dedupKey = `${item.signalId}:${item.status}:${item.certainty}`;
    if (seenKey.has(dedupKey)) continue;
    seenKey.add(dedupKey);
    additions.push({
      ...item,
      eventId: `${item.signalId}:${item.status}:${Date.now()}:${additions.length}`,
      recordedAt: ts,
    });
  }

  if (additions.length === 0) return [...existing];
  const merged = [...existing, ...additions];
  return merged.length > MAX_AUDIT_ENTRIES ? merged.slice(-MAX_AUDIT_ENTRIES) : merged;
}

const VALID_AUDIT_STATUSES = new Set<AuditSignalStatus>([
  'WATCHING',
  'DEVELOPING',
  'CONFIRMED',
  'ACTIVE',
  'INVALIDATED',
  'COMPLETED',
]);

function isValidAuditEntry(value: unknown): value is ImmutableSignalLogEntry {
  if (typeof value !== 'object' || value === null) return false;
  const e = value as Record<string, unknown>;
  return (
    typeof e.eventId === 'string' &&
    typeof e.signalId === 'string' &&
    typeof e.recordedAt === 'string' &&
    typeof e.signalTime === 'number' &&
    Number.isFinite(e.signalTime) &&
    e.symbol === 'XAUUSD' &&
    typeof e.interval === 'string' &&
    (e.direction === 'LONG' || e.direction === 'SHORT') &&
    (e.certainty === 'PROVISIONAL' || e.certainty === 'CONFIRMED') &&
    typeof e.status === 'string' &&
    VALID_AUDIT_STATUSES.has(e.status as AuditSignalStatus) &&
    typeof e.entry === 'number' &&
    Number.isFinite(e.entry) &&
    typeof e.stopLoss === 'number' &&
    Number.isFinite(e.stopLoss) &&
    typeof e.tp1 === 'number' &&
    Number.isFinite(e.tp1) &&
    typeof e.tp2 === 'number' &&
    Number.isFinite(e.tp2) &&
    typeof e.tp3 === 'number' &&
    Number.isFinite(e.tp3) &&
    typeof e.score === 'number' &&
    Number.isFinite(e.score) &&
    typeof e.note === 'string'
  );
}

export function loadAuditLog(): ImmutableSignalLogEntry[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(AUDIT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isValidAuditEntry).slice(-MAX_AUDIT_ENTRIES) : [];
  } catch (err) {
    recordNonFatal('signalAudit:load', err);
    return [];
  }
}

export function saveAuditLog(entries: readonly ImmutableSignalLogEntry[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(entries.slice(-MAX_AUDIT_ENTRIES)));
  } catch (err) {
    recordNonFatal('signalAudit:save', err);
  }
}
