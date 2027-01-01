import { lazy, type ComponentType } from 'react';

const CHUNK_RELOAD_KEY = 'agq_chunk_reload_at';

export function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('ChunkLoadError')
  );
}

export function trySingleChunkRecovery(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const prev = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
    const now = Date.now();
    // Guard against reload loops: only auto-reload at most once per 15 seconds
    if (now - prev < 15_000) return false;
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
    if ('caches' in window) {
      void caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))));
    }
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

export function lazyWithRetry<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
) {
  return lazy(async () => {
    try {
      return await loader();
    } catch (err) {
      if (isChunkLoadError(err) && trySingleChunkRecovery()) {
        // Keep promise pending briefly while browser reloads to avoid flashing ErrorBoundary
        return new Promise<{ default: T }>(() => {});
      }
      throw err;
    }
  });
}
