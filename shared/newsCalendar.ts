export type EconomicImpact = 'HIGH' | 'MEDIUM' | 'LOW';

export interface EconomicEvent {
  id: string;
  title: string;
  currency: 'USD' | 'XAU';
  impact: EconomicImpact;
  timestampMs: number;
  dateIso: string;
  forecast?: string;
  previous?: string;
}

export interface EconomicCalendarPayload {
  events: EconomicEvent[];
  fetchedAt: string;
  source: string;
  available: boolean;
  cached?: boolean;
}

export interface NewsLockoutStatus {
  isLocked: boolean;
  activeEvent: EconomicEvent | null;
  nextHighEvent: EconomicEvent | null;
  minutesUntilNext: number | null;
  minutesSinceActive: number | null;
  reasonAr: string | null;
  reasonEn: string | null;
}

const FF_CALENDAR_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
const CACHE_TTL_MS = 15 * 60_000;
const ERROR_CACHE_TTL_MS = 2 * 60_000;
const FETCH_TIMEOUT_MS = 5_000;

let cachedPayload: { data: EconomicCalendarPayload; expiresAt: number } | null = null;

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function normalizeImpact(raw: unknown): EconomicImpact | null {
  const s = cleanText(raw, 16).toLowerCase();
  if (s === 'high') return 'HIGH';
  if (s === 'medium') return 'MEDIUM';
  if (s === 'low') return 'LOW';
  return null;
}

/** Strict sanitizer for upstream ForexFactory weekly JSON feed (USD/XAU High & Medium events only). */
export function parseEconomicCalendarFeed(raw: unknown): EconomicEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: EconomicEvent[] = [];
  const seen = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const currencyRaw = cleanText(rec.country, 8).toUpperCase();
    if (currencyRaw !== 'USD' && currencyRaw !== 'XAU') continue;

    const impact = normalizeImpact(rec.impact);
    if (impact !== 'HIGH' && impact !== 'MEDIUM') continue;

    const title = cleanText(rec.title, 120);
    const dateStr = cleanText(rec.date, 48);
    if (!title || !dateStr) continue;

    const parsedMs = Date.parse(dateStr);
    if (!Number.isFinite(parsedMs)) continue;

    const id = `${currencyRaw}:${parsedMs}:${title.toLowerCase().slice(0, 32)}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const forecast = cleanText(rec.forecast, 24);
    const previous = cleanText(rec.previous, 24);

    out.push({
      id,
      title,
      currency: currencyRaw,
      impact,
      timestampMs: parsedMs,
      dateIso: new Date(parsedMs).toISOString(),
      ...(forecast ? { forecast } : {}),
      ...(previous ? { previous } : {}),
    });
  }

  out.sort((a, b) => a.timestampMs - b.timestampMs);
  return out.slice(0, 120);
}

/** Pure evaluator checking whether current time sits inside a pre/post high-impact news lockout window. */
export function evaluateNewsLockout(
  events: EconomicEvent[],
  nowMs: number,
  preMinutes = 20,
  postMinutes = 10,
): NewsLockoutStatus {
  const preMs = Math.max(0, preMinutes) * 60_000;
  const postMs = Math.max(0, postMinutes) * 60_000;

  let activeEvent: EconomicEvent | null = null;
  let nextHighEvent: EconomicEvent | null = null;
  let bestActiveDist = Infinity;

  for (const ev of events) {
    if (ev.impact !== 'HIGH') continue;
    const diffMs = ev.timestampMs - nowMs;

    if (diffMs >= -postMs && diffMs <= preMs) {
      const absDist = Math.abs(diffMs);
      if (absDist < bestActiveDist) {
        bestActiveDist = absDist;
        activeEvent = ev;
      }
    }

    if (diffMs > 0 && (!nextHighEvent || ev.timestampMs < nextHighEvent.timestampMs)) {
      nextHighEvent = ev;
    }
  }

  const minutesUntilNext = nextHighEvent
    ? Math.max(0, Math.ceil((nextHighEvent.timestampMs - nowMs) / 60_000))
    : null;
  const minutesSinceActive = activeEvent
    ? Math.round((nowMs - activeEvent.timestampMs) / 60_000)
    : null;

  if (activeEvent) {
    const minsBefore = Math.ceil((activeEvent.timestampMs - nowMs) / 60_000);
    const timingAr =
      minsBefore > 0
        ? `بعد ${minsBefore} د`
        : minsBefore === 0
          ? 'الآن'
          : `منذ ${Math.abs(minsBefore)} د`;
    const timingEn =
      minsBefore > 0
        ? `in ${minsBefore}m`
        : minsBefore === 0
          ? 'NOW'
          : `${Math.abs(minsBefore)}m ago`;
    return {
      isLocked: true,
      activeEvent,
      nextHighEvent,
      minutesUntilNext,
      minutesSinceActive,
      reasonAr: `حظر دخول إخباري: ${activeEvent.title} (${timingAr})`,
      reasonEn: `News lockout: ${activeEvent.title} (${timingEn})`,
    };
  }

  return {
    isLocked: false,
    activeEvent: null,
    nextHighEvent,
    minutesUntilNext,
    minutesSinceActive: null,
    reasonAr: null,
    reasonEn: null,
  };
}

/** Resets cached calendar payload (used in automated tests). */
export function resetEconomicCalendarCache(): void {
  cachedPayload = null;
}

export async function handleCalendarRequest(): Promise<{
  status: number;
  cacheSeconds: number;
  body: EconomicCalendarPayload;
}> {
  const now = Date.now();
  if (cachedPayload && now < cachedPayload.expiresAt) {
    return {
      status: 200,
      cacheSeconds: 180,
      body: { ...cachedPayload.data, cached: true },
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(FF_CALENDAR_URL, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'AliGoldQuant/1.0 (personal-terminal)',
      },
    });

    if (!res.ok) {
      throw new Error(`Calendar upstream HTTP ${res.status}`);
    }

    const rawJson: unknown = await res.json();
    const events = parseEconomicCalendarFeed(rawJson);
    const data: EconomicCalendarPayload = {
      events,
      fetchedAt: new Date(now).toISOString(),
      source: 'ForexFactory Weekly Feed',
      available: true,
    };
    cachedPayload = { data, expiresAt: now + CACHE_TTL_MS };
    return { status: 200, cacheSeconds: 180, body: data };
  } catch {
    if (cachedPayload?.data.available) {
      return {
        status: 200,
        cacheSeconds: 60,
        body: { ...cachedPayload.data, cached: true },
      };
    }
    const fallback: EconomicCalendarPayload = {
      events: [],
      fetchedAt: new Date(now).toISOString(),
      source: 'Calendar Unavailable',
      available: false,
    };
    cachedPayload = { data: fallback, expiresAt: now + ERROR_CACHE_TTL_MS };
    return { status: 200, cacheSeconds: 60, body: fallback };
  } finally {
    clearTimeout(timeout);
  }
}
