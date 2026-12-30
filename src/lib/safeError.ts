const seenScopes = new Set<string>();

/**
 * Records non-fatal runtime errors without flooding console or crashing hot loops.
 * Emits at most once per scope in dev/non-production diagnostics.
 */
export function recordNonFatal(scope: string, error: unknown): void {
  if (seenScopes.has(scope)) return;
  seenScopes.add(scope);
  const env = (import.meta as ImportMeta & { env?: { DEV?: boolean } }).env;
  if (env?.DEV) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[${scope}]`, message);
  }
}
