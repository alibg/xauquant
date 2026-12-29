/**
 * Standalone policy-mirror verification suite for the Dirty Dozen payloads
 * defined in security_spec.md against the Firestore blueprint constraints.
 */
import assert from 'node:assert/strict';

const VALID_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_SYMBOLS = new Set(['XAUUSD']);
const VALID_INTERVALS = new Set(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w']);
const VALID_DIRS = new Set(['TOP_SHORT', 'BOTTOM_LONG']);
const VALID_STATUSES = new Set(['PLANNED', 'OPEN', 'WIN', 'LOSS', 'BREAKEVEN']);
const TERMINAL = new Set(['WIN', 'LOSS', 'BREAKEVEN']);
const REQUIRED_KEYS = [
  'ownerId', 'clientCreatedAt', 'createdAt', 'updatedAt', 'symbol', 'interval',
  'direction', 'patternLabel', 'status', 'entry', 'stopLoss', 'takeProfit',
  'positionSize', 'riskUsd', 'notes',
];
const ALLOWED_KEYS = new Set([
  ...REQUIRED_KEYS, 'posterior', 'realizedR', 'realizedPnl', 'ifcaFingerprint',
]);
const NOW_TOKEN = '__SERVER_TIME__';

interface AuthCtx { uid: string; emailVerified: boolean }

function checkJournalCreate(
  auth: AuthCtx | null,
  pathUserId: string,
  entryId: string,
  parentExists: boolean,
  data: Record<string, unknown>,
): boolean {
  if (!auth || !auth.emailVerified) return false;
  if (!VALID_ID.test(pathUserId) || !VALID_ID.test(entryId)) return false;
  if (auth.uid !== pathUserId || !parentExists) return false;
  const keys = Object.keys(data);
  if (!REQUIRED_KEYS.every((k) => k in data)) return false;
  if (!keys.every((k) => ALLOWED_KEYS.has(k))) return false;
  if (data.ownerId !== auth.uid || data.ownerId !== pathUserId) return false;
  if (data.createdAt !== NOW_TOKEN || data.updatedAt !== NOW_TOKEN) return false;
  if (typeof data.clientCreatedAt !== 'string' || data.clientCreatedAt.length < 10 || data.clientCreatedAt.length > 40) return false;
  if (!VALID_SYMBOLS.has(String(data.symbol))) return false;
  if (!VALID_INTERVALS.has(String(data.interval))) return false;
  if (!VALID_DIRS.has(String(data.direction))) return false;
  if (!VALID_STATUSES.has(String(data.status))) return false;
  if (typeof data.patternLabel !== 'string' || data.patternLabel.length < 1 || data.patternLabel.length > 80) return false;
  if (typeof data.notes !== 'string' || data.notes.length > 500) return false;
  for (const numField of ['entry', 'stopLoss', 'takeProfit', 'positionSize']) {
    const v = data[numField];
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 1_000_000) return false;
  }
  if (typeof data.riskUsd !== 'number' || !Number.isFinite(data.riskUsd) || data.riskUsd <= 0 || data.riskUsd > 10_000_000) return false;
  if ('ifcaFingerprint' in data) {
    const fp = data.ifcaFingerprint;
    if (!Array.isArray(fp) || fp.length !== 6 || !fp.every((v) => typeof v === 'number' && v >= -5 && v <= 5)) return false;
  }
  return true;
}

function checkJournalUpdate(
  auth: AuthCtx | null,
  pathUserId: string,
  entryId: string,
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
): boolean {
  if (!auth || !auth.emailVerified || auth.uid !== pathUserId || existing.ownerId !== auth.uid) return false;
  if (!checkJournalCreate(auth, pathUserId, entryId, true, { ...incoming, createdAt: NOW_TOKEN })) return false;
  if (incoming.createdAt !== existing.createdAt || incoming.clientCreatedAt !== existing.clientCreatedAt || incoming.ownerId !== existing.ownerId) return false;
  if (incoming.updatedAt !== NOW_TOKEN) return false;
  const affected = Object.keys(incoming).filter((k) => JSON.stringify(incoming[k]) !== JSON.stringify(existing[k]));
  const allowed = TERMINAL.has(String(existing.status))
    ? new Set(['notes', 'updatedAt'])
    : new Set(['status', 'realizedR', 'realizedPnl', 'notes', 'updatedAt']);
  return affected.every((k) => allowed.has(k));
}

const baseDoc: Record<string, unknown> = {
  ownerId: 'u1',
  clientCreatedAt: '2026-12-28T12:00:00.000Z',
  createdAt: NOW_TOKEN,
  updatedAt: NOW_TOKEN,
  symbol: 'XAUUSD',
  interval: '1h',
  direction: 'BOTTOM_LONG',
  patternLabel: 'Wyckoff Spring',
  status: 'PLANNED',
  entry: 3590,
  stopLoss: 3570,
  takeProfit: 3640,
  positionSize: 5,
  riskUsd: 100,
  notes: 'Sweep confirmed',
};

const u1: AuthCtx = { uid: 'u1', emailVerified: true };
const u2: AuthCtx = { uid: 'u2', emailVerified: true };

// Valid baseline & all supported timeframes
assert.equal(checkJournalCreate(u1, 'u1', 'jrn-1', true, baseDoc), true);
assert.equal(checkJournalCreate(u1, 'u1', 'jrn-30m', true, { ...baseDoc, interval: '30m' }), true);
assert.equal(checkJournalCreate(u1, 'u1', 'jrn-1w', true, { ...baseDoc, interval: '1w' }), true);
// Dirty Dozen denials
assert.equal(checkJournalCreate(null, 'u1', 'jrn-1', true, baseDoc), false, '1. unauthenticated');
assert.equal(checkJournalCreate({ uid: 'u1', emailVerified: false }, 'u1', 'jrn-1', true, baseDoc), false, '2. unverified email');
assert.equal(checkJournalCreate(u2, 'u1', 'jrn-1', true, baseDoc), false, '3. cross-user write');
assert.equal(checkJournalCreate(u1, 'u1', 'jrn-1', true, { ...baseDoc, ownerId: 'u2' }), false, '4. ownerId spoof');
assert.equal(checkJournalCreate(u1, 'u1', 'jrn-1', false, baseDoc), false, '5. orphan without parent');
assert.equal(checkJournalCreate(u1, 'u1', 'jrn-1', true, { ...baseDoc, isAdmin: true }), false, '6. shadow field');
assert.equal(checkJournalCreate(u1, 'u1', 'bad id/with spaces', true, baseDoc), false, '7. path ID poisoning');
assert.equal(checkJournalCreate(u1, 'u1', 'jrn-1', true, { ...baseDoc, createdAt: '2020-01-01T00:00:00Z' }), false, '8. forged createdAt');
assert.equal(checkJournalUpdate(u1, 'u1', 'jrn-1', baseDoc, { ...baseDoc, clientCreatedAt: '2025-01-01T00:00:00Z' }), false, '9. immutable field');
assert.equal(checkJournalUpdate(u1, 'u1', 'jrn-1', { ...baseDoc, status: 'LOSS', realizedR: -1 }, { ...baseDoc, status: 'WIN', realizedR: 2 }), false, '10. terminal overwrite');
assert.equal(checkJournalUpdate(u1, 'u1', 'jrn-1', baseDoc, { ...baseDoc, notes: 'x'.repeat(600) }), false, '11. notes overflow');
assert.equal(checkJournalCreate(u1, 'u1', 'jrn-1', true, { ...baseDoc, ifcaFingerprint: new Array(50).fill(0) }), false, '12. unbounded array');

// Valid terminal post-trade note update
assert.equal(checkJournalUpdate(u1, 'u1', 'jrn-1', { ...baseDoc, status: 'WIN', realizedR: 2 }, { ...baseDoc, status: 'WIN', realizedR: 2, notes: 'Clean execution' }), true);
console.log('ALL 12 SECURITY INVARIANTS VERIFIED');
