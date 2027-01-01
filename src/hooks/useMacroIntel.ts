import { useEffect, useState } from 'react';
import type { MacroPayload } from '../../shared/macroData';

const POLL_INTERVAL_MS = 5 * 60_000;

export function useMacroIntel(enabled = true): MacroPayload | null {
  const [macro, setMacro] = useState<MacroPayload | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let controller: AbortController | null = null;

    const load = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      controller?.abort();
      const next = new AbortController();
      controller = next;
      try {
        const res = await fetch('/api/macro', { signal: next.signal });
        if (!res.ok) return;
        const json = (await res.json()) as MacroPayload;
        if (!cancelled && json && typeof json === 'object') {
          setMacro(json);
        }
      } catch {
        // Keep last valid macro snapshot silently on network hiccup
      }
    };

    void load();
    const id = window.setInterval(() => {
      void load();
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      controller?.abort();
      window.clearInterval(id);
    };
  }, [enabled]);

  return macro;
}
