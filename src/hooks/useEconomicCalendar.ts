import { useEffect, useMemo, useState } from 'react';
import {
  evaluateNewsLockout,
  type EconomicCalendarPayload,
  type EconomicEvent,
  type NewsLockoutStatus,
} from '../../shared/newsCalendar';

const POLL_INTERVAL_MS = 10 * 60_000;
const TICK_INTERVAL_MS = 30_000;

export interface UseEconomicCalendarResult {
  events: EconomicEvent[];
  available: boolean;
  source: string;
  lockout: NewsLockoutStatus;
}

export function useEconomicCalendar(enabled: boolean): UseEconomicCalendarResult {
  const [events, setEvents] = useState<EconomicEvent[]>([]);
  const [available, setAvailable] = useState<boolean>(false);
  const [source, setSource] = useState<string>('');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let activeController: AbortController | null = null;

    const load = async () => {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      try {
        const res = await fetch('/api/calendar', { signal: controller.signal });
        if (!res.ok) return;
        const data = (await res.json()) as EconomicCalendarPayload;
        if (cancelled || !Array.isArray(data.events)) return;
        setEvents(data.events);
        setAvailable(Boolean(data.available));
        setSource(typeof data.source === 'string' ? data.source : '');
        setNowMs(Date.now());
      } catch {
        // Ignore aborts/network hiccups; keep last valid calendar state
      }
    };

    void load();
    const pollId = window.setInterval(() => {
      void load();
    }, POLL_INTERVAL_MS);
    const tickId = window.setInterval(() => {
      setNowMs(Date.now());
    }, TICK_INTERVAL_MS);

    return () => {
      cancelled = true;
      activeController?.abort();
      window.clearInterval(pollId);
      window.clearInterval(tickId);
    };
  }, [enabled]);

  const lockout = useMemo<NewsLockoutStatus>(() => {
    if (!enabled) {
      return {
        isLocked: false,
        activeEvent: null,
        nextHighEvent: null,
        minutesUntilNext: null,
        minutesSinceActive: null,
        reasonAr: null,
        reasonEn: null,
      };
    }
    return evaluateNewsLockout(events, nowMs, 20, 10);
  }, [enabled, events, nowMs]);

  return { events, available, source, lockout };
}
