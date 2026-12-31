import type { JournalEntry } from './types';

const TERMINAL_STATUSES = new Set<JournalEntry['status']>(['WIN', 'LOSS', 'BREAKEVEN']);

/** Pure status check kept separate from Firestore so initial bundles stay lightweight. */
export function isTerminalJournalStatus(status: JournalEntry['status']): boolean {
  return TERMINAL_STATUSES.has(status);
}
