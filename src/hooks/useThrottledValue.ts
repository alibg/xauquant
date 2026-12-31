import { useEffect, useRef, useState } from 'react';

/** Throttles rapidly updating values (such as live ticks) to reduce chart/UI churn. */
export function useThrottledValue<T>(value: T, intervalMs: number): T {
  const [throttled, setThrottled] = useState<T>(value);
  const latestRef = useRef<T>(value);
  const timerRef = useRef<number | null>(null);
  const lastCommittedAtRef = useRef<number>(0);

  latestRef.current = value;

  useEffect(() => {
    if (value === null || value === undefined) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      lastCommittedAtRef.current = Date.now();
      setThrottled(value);
      return;
    }

    const now = Date.now();
    const elapsed = now - lastCommittedAtRef.current;
    if (elapsed >= intervalMs) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      lastCommittedAtRef.current = now;
      setThrottled(value);
      return;
    }

    if (timerRef.current === null) {
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        lastCommittedAtRef.current = Date.now();
        setThrottled(latestRef.current);
      }, intervalMs - elapsed);
    }
  }, [value, intervalMs]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  return throttled;
}
