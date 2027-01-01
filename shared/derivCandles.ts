export type DerivIntervalKey = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d' | '1w';

export interface DerivRawCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const DERIV_GRANULARITY_SEC: Record<DerivIntervalKey, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
  '1w': 86400, // Fetch daily and aggregate Monday-UTC weekly candles
};

const DERIV_SYMBOL = 'frxXAUUSD';
const DERIV_WS_BASE = 'wss://ws.derivws.com/websockets/v3';
const MAX_DERIV_CANDLES = 10_000;

export function normalizeDerivAppId(raw: unknown): string {
  const s = String(raw ?? '').trim();
  return /^\d{1,12}$/.test(s) ? s : '1089';
}

export function sanitizeDerivCandles(rows: unknown[]): DerivRawCandle[] {
  const byTime = new Map<number, DerivRawCandle>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as Record<string, unknown>;
    const time = Math.floor(Number(rec.epoch));
    const open = Number(rec.open);
    const rawHigh = Number(rec.high);
    const rawLow = Number(rec.low);
    const close = Number(rec.close);
    if (
      !Number.isFinite(time) ||
      time <= 0 ||
      !Number.isFinite(open) ||
      open <= 0 ||
      !Number.isFinite(rawHigh) ||
      rawHigh <= 0 ||
      !Number.isFinite(rawLow) ||
      rawLow <= 0 ||
      !Number.isFinite(close) ||
      close <= 0
    ) {
      continue;
    }
    const high = Math.max(rawHigh, open, close);
    const low = Math.min(rawLow, open, close);
    // Honest zero volume: Deriv spot XAUUSD candles carry no central exchange volume.
    byTime.set(time, { time, open, high, low, close, volume: 0 });
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

export function parseDerivCandlesPayload(payload: unknown): DerivRawCandle[] {
  if (!payload || typeof payload !== 'object') return [];
  const rec = payload as Record<string, unknown>;
  if (rec.error) return [];
  if (!Array.isArray(rec.candles)) return [];
  return sanitizeDerivCandles(rec.candles);
}

export function aggregateWeeklyBars(daily: DerivRawCandle[]): DerivRawCandle[] {
  if (daily.length === 0) return [];
  const byWeek = new Map<number, DerivRawCandle>();
  for (const bar of daily) {
    const d = new Date(bar.time * 1000);
    const day = d.getUTCDay(); // 0=Sun..6=Sat
    const diffToMon = (day + 6) % 7;
    const monMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMon);
    const bucket = Math.floor(monMs / 1000);
    const prev = byWeek.get(bucket);
    if (!prev) {
      byWeek.set(bucket, { ...bar, time: bucket });
    } else {
      prev.high = Math.max(prev.high, bar.high);
      prev.low = Math.min(prev.low, bar.low);
      prev.close = bar.close;
      prev.volume += bar.volume;
    }
  }
  return Array.from(byWeek.values()).sort((a, b) => a.time - b.time);
}

export async function fetchDerivCandles(params: {
  interval: DerivIntervalKey;
  limit: number;
  appId?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ candles: DerivRawCandle[]; source: string }> {
  const { interval, limit, signal } = params;
  if (typeof globalThis.WebSocket !== 'function') {
    throw new Error('Outbound WebSocket constructor unavailable in runtime');
  }
  if (signal?.aborted) {
    throw new Error('Aborted');
  }

  const appId = normalizeDerivAppId(params.appId);
  const timeoutMs = Math.max(2000, Math.min(15000, params.timeoutMs ?? 6000));
  const isWeekly = interval === '1w';
  const granularity = DERIV_GRANULARITY_SEC[interval];
  const rawTarget = isWeekly
    ? Math.min(MAX_DERIV_CANDLES, Math.max(200, Math.ceil(limit * 7)))
    : Math.min(MAX_DERIV_CANDLES, Math.max(120, limit));
  const maxPages = Math.min(10, Math.max(1, Math.ceil(rawTarget / 1000)));
  const wsUrl = `${DERIV_WS_BASE}?app_id=${appId}`;

  return await new Promise((resolve, reject) => {
    let settled = false;
    let ws: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const collected: DerivRawCandle[] = [];
    let pages = 0;
    let reqId = 1;

    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      if (ws) {
        try {
          ws.onopen = null;
          ws.onmessage = null;
          ws.onerror = null;
          ws.onclose = null;
          if (ws.readyState === 0 || ws.readyState === 1) {
            ws.close();
          }
        } catch {
          // ignore close errors
        }
        ws = null;
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (collected.length >= 20) {
        const clean = dedupeAndFinalize(collected, isWeekly, limit);
        if (clean.length >= 20) {
          resolve({ candles: clean, source: `Deriv Spot (${DERIV_SYMBOL})` });
          return;
        }
      }
      reject(err);
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const clean = dedupeAndFinalize(collected, isWeekly, limit);
      if (clean.length < 20) {
        reject(new Error('Deriv returned insufficient candles'));
        return;
      }
      resolve({ candles: clean, source: `Deriv Spot (${DERIV_SYMBOL})` });
    };

    const onAbort = () => fail(new Error('Deriv candles request aborted'));

    const sendNextBatch = (endEpoch: number | 'latest') => {
      if (!ws || ws.readyState !== 1 || settled) return;
      const batchCount = Math.min(1000, Math.max(120, rawTarget - collected.length));
      const payload = {
        ticks_history: DERIV_SYMBOL,
        style: 'candles',
        granularity,
        count: batchCount,
        end: endEpoch,
        adjust_start_time: 1,
        req_id: reqId++,
      };
      try {
        ws.send(JSON.stringify(payload));
      } catch (err) {
        fail(err instanceof Error ? err : new Error('Failed to send Deriv request'));
      }
    };

    timer = setTimeout(() => {
      fail(new Error(`Deriv candles timeout after ${timeoutMs}ms`));
    }, timeoutMs);

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      ws = new globalThis.WebSocket(wsUrl);
    } catch (err) {
      fail(err instanceof Error ? err : new Error('Deriv WebSocket init failed'));
      return;
    }

    ws.onopen = () => {
      sendNextBatch('latest');
    };

    ws.onmessage = (event) => {
      if (settled) return;
      let parsed: Record<string, unknown>;
      try {
        const raw = typeof event.data === 'string' ? event.data : String(event.data ?? '');
        parsed = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        fail(new Error('Malformed Deriv response JSON'));
        return;
      }
      if (parsed.error && typeof parsed.error === 'object') {
        const msg = String((parsed.error as Record<string, unknown>).message ?? 'Deriv API error');
        fail(new Error(msg));
        return;
      }
      const batch = parseDerivCandlesPayload(parsed);
      if (batch.length === 0) {
        finish();
        return;
      }
      collected.push(...batch);
      pages += 1;
      const oldestEpoch = batch[0].time;
      if (
        pages >= maxPages ||
        collected.length >= rawTarget ||
        batch.length < 100 ||
        !Number.isFinite(oldestEpoch) ||
        oldestEpoch <= granularity
      ) {
        finish();
        return;
      }
      sendNextBatch(oldestEpoch - 1);
    };

    ws.onerror = () => {
      fail(new Error('Deriv WebSocket connection error'));
    };

    ws.onclose = () => {
      if (!settled) finish();
    };
  });
}

function dedupeAndFinalize(
  raw: DerivRawCandle[],
  isWeekly: boolean,
  limit: number,
): DerivRawCandle[] {
  const byTime = new Map<number, DerivRawCandle>();
  for (const bar of raw) {
    byTime.set(bar.time, bar);
  }
  const sorted = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  const series = isWeekly ? aggregateWeeklyBars(sorted) : sorted;
  return series.slice(-Math.min(MAX_DERIV_CANDLES, Math.max(120, limit)));
}
