import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

function loadRunnerModule(name) {
  const prefix = process.env.DUKASCOPY_PREFIX;
  if (prefix) {
    const req = createRequire(path.join(prefix, 'package.json'));
    return req(name);
  }
  const req = createRequire(import.meta.url);
  return req(name);
}

const { getHistoricalRates } = loadRunnerModule('dukascopy-node');

let lzmaModule = null;
try {
  lzmaModule = loadRunnerModule('lzma');
} catch {
  lzmaModule = null;
}

let playwrightExecutable = null;
try {
  const pw = loadRunnerModule('playwright-core');
  const candidate = pw?.chromium?.executablePath?.();
  if (candidate && fs.existsSync(candidate)) {
    playwrightExecutable = candidate;
  }
} catch {
  playwrightExecutable = null;
}

function resolveFallbackChromePath() {
  if (playwrightExecutable) return undefined;
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/opt/google/chrome/chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

const DAYS_BACK = Math.max(1, Math.min(30, Number.parseInt(process.env.DUKASCOPY_DAYS ?? '7', 10) || 7));
const MAX_OUTPUT_TICKS = Math.max(
  10_000,
  Math.min(250_000, Number.parseInt(process.env.DUKASCOPY_MAX_TICKS ?? '120000', 10) || 120_000),
);
const OUT_FILE = path.resolve(process.cwd(), 'public', 'data', 'xauusd-dukascopy-ticks.json');

function downsampleSpreadPreserving(ticks, maxCount) {
  if (ticks.length <= maxCount) return ticks;

  const selected = [];
  const step = ticks.length / maxCount;
  let nextSlot = 0;

  for (let i = 0; i < ticks.length; i++) {
    const tk = ticks[i];
    const prev = i > 0 ? ticks[i - 1] : null;
    const isSlot = i >= nextSlot;
    const spreadSpike = prev ? Math.abs((tk.a - tk.b) - (prev.a - prev.b)) >= 0.12 : false;
    const priceJump = prev ? Math.abs(tk.b - prev.b) >= 0.35 : false;

    if (isSlot || spreadSpike || priceJump) {
      selected.push(tk);
      if (isSlot) nextSlot += step;
    }
  }

  if (selected.length <= maxCount) return selected;
  const finalOut = [];
  const stride = selected.length / maxCount;
  for (let i = 0; i < maxCount; i++) {
    const idx = Math.min(selected.length - 1, Math.floor(i * stride));
    finalOut.push(selected[idx]);
  }
  return finalOut;
}

function isWeekendClosedHour(utcDate) {
  const day = utcDate.getUTCDay();
  const hour = utcDate.getUTCHours();
  if (day === 6) return true;
  if (day === 5 && hour >= 22) return true;
  if (day === 0 && hour < 21) return true;
  return false;
}

function buildActiveDayWindows(now, daysBack) {
  const alignedEndMs = Math.floor(now.getTime() / 3_600_000) * 3_600_000;
  const windows = [];

  for (let offset = 0; offset < daysBack; offset++) {
    const toMs = alignedEndMs - offset * 86_400_000;
    const fromMs = toMs - 86_400_000;
    const midDate = new Date(fromMs + 43_200_000);
    const hasOpenHours = Array.from({ length: 24 }, (_, h) => new Date(fromMs + h * 3_600_000))
      .some((d) => !isWeekendClosedHour(d));
    if (!hasOpenHours) continue;

    // Prioritize full mid-week trading days first so WAF session acquisition hits a non-empty hour
    const isFullWeekday = midDate.getUTCDay() >= 1 && midDate.getUTCDay() <= 4;
    windows.push({
      from: new Date(fromMs),
      to: new Date(toMs),
      priority: isFullWeekday ? 0 : 1,
    });
  }

  windows.sort((a, b) => a.priority - b.priority || b.to.getTime() - a.to.getTime());
  return windows;
}

function normalizeRawTicks(rows, collector) {
  for (const row of rows) {
    const tsMs = Number(row?.timestamp ?? row?.tMs);
    const ask = Number(row?.askPrice ?? row?.a);
    const bid = Number(row?.bidPrice ?? row?.b);
    const askVol = Number(row?.askVolume ?? row?.av ?? 0);
    const bidVol = Number(row?.bidVolume ?? row?.bv ?? 0);

    if (
      !Number.isFinite(tsMs) ||
      tsMs <= 0 ||
      !Number.isFinite(ask) ||
      !Number.isFinite(bid) ||
      ask <= 0 ||
      bid <= 0 ||
      ask < bid * 0.99 ||
      ask - bid > 50
    ) {
      continue;
    }

    collector.push({
      t: Math.floor(tsMs / 1000),
      a: Number(Math.max(ask, bid).toFixed(2)),
      b: Number(Math.min(ask, bid).toFixed(2)),
      av: Number.isFinite(askVol) && askVol > 0 ? Number(askVol.toFixed(2)) : 0,
      bv: Number.isFinite(bidVol) && bidVol > 0 ? Number(bidVol.toFixed(2)) : 0,
    });
  }
}

async function fetchViaDukascopyNode(now, daysBack) {
  const windows = buildActiveDayWindows(now, daysBack);
  const chromePath = resolveFallbackChromePath();
  console.log(
    `[dukascopy-sync] Primary (dukascopy-node): ${windows.length} active day windows` +
      (playwrightExecutable
        ? ' (Playwright Chromium)'
        : chromePath
          ? ` (Chrome: ${chromePath})`
          : ' (default channel)'),
  );

  const collected = [];
  let fatalWafFailures = 0;

  for (const win of windows) {
    try {
      const raw = await getHistoricalRates({
        instrument: 'xauusd',
        dates: { from: win.from, to: win.to },
        timeframe: 'tick',
        volumes: true,
        format: 'json',
        batchSize: 3,
        pauseBetweenBatchesMs: 900,
        requestIntervalMs: 110,
        retryCount: 2,
        rateLimitRetryCount: 4,
        retryOnEmpty: false,
        failAfterRetryCount: false,
        useCache: false,
        wafMode: 'auto',
        wafTimeoutMs: 60_000,
        ...(chromePath ? { chromePath } : {}),
      });
      if (Array.isArray(raw) && raw.length > 0) {
        const before = collected.length;
        normalizeRawTicks(raw, collected);
        console.log(
          `[dukascopy-sync] Window ${win.from.toISOString().slice(0, 13)}..${win.to.toISOString().slice(0, 13)}: +${collected.length - before} ticks`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(
        `[dukascopy-sync] Window ${win.from.toISOString().slice(0, 13)} error: ${msg}`,
      );
      if (/AccessDenied|Waf|captcha|browser/i.test(msg)) {
        fatalWafFailures++;
        if (fatalWafFailures >= 2 && collected.length === 0) {
          console.warn('[dukascopy-sync] WAF/browser blocked primary API; switching to .bi5 feed fallback.');
          break;
        }
      }
    }
  }

  return collected;
}

function decodeBi5TickBuffer(rawBuffer, hourStartMs) {
  if (!rawBuffer || rawBuffer.length === 0 || !lzmaModule) return [];
  const decompressed = Buffer.from(lzmaModule.decompress(rawBuffer));
  if (decompressed.length < 20) return [];

  const rows = [];
  const count = Math.floor(decompressed.length / 20);
  // Detect integer scale divisor once from first valid record (XAUUSD uses 1000 = 3 decimals)
  let divisor = 1000;
  const probeAsk = decompressed.readUInt32BE(4);
  if (probeAsk > 0) {
    if (probeAsk / 100 >= 400 && probeAsk / 100 <= 20000) divisor = 100;
    else if (probeAsk / 1000 >= 400 && probeAsk / 1000 <= 20000) divisor = 1000;
    else if (probeAsk / 10000 >= 400 && probeAsk / 10000 <= 20000) divisor = 10000;
  }

  for (let i = 0; i < count; i++) {
    const off = i * 20;
    const dtMs = decompressed.readUInt32BE(off);
    const ask = decompressed.readUInt32BE(off + 4) / divisor;
    const bid = decompressed.readUInt32BE(off + 8) / divisor;
    const av = decompressed.readFloatBE(off + 12);
    const bv = decompressed.readFloatBE(off + 16);

    if (
      ask >= 400 &&
      ask <= 20000 &&
      bid >= 400 &&
      bid <= 20000 &&
      ask >= bid * 0.99 &&
      ask - bid <= 50
    ) {
      rows.push({
        tMs: hourStartMs + dtMs,
        a: ask,
        b: bid,
        av: Number.isFinite(av) && av > 0 ? av : 0,
        bv: Number.isFinite(bv) && bv > 0 ? bv : 0,
      });
    }
  }
  return rows;
}

async function fetchViaBi5Feed(now, daysBack) {
  if (!lzmaModule) {
    console.warn('[dukascopy-sync] lzma module not available for .bi5 fallback.');
    return [];
  }

  const endHourMs = Math.floor(now.getTime() / 3_600_000) * 3_600_000 - 3_600_000;
  const totalHours = daysBack * 24;
  const hourTargets = [];

  for (let h = 0; h < totalHours; h++) {
    const hourMs = endHourMs - h * 3_600_000;
    const d = new Date(hourMs);
    if (isWeekendClosedHour(d)) continue;
    hourTargets.push(d);
  }

  console.log(`[dukascopy-sync] Fallback (.bi5 LZMA): querying ${hourTargets.length} open hours...`);
  const collected = [];
  const CONCURRENCY = 4;

  for (let i = 0; i < hourTargets.length; i += CONCURRENCY) {
    const batch = hourTargets.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (d) => {
        const yyyy = d.getUTCFullYear();
        const mm = String(d.getUTCMonth()).padStart(2, '0');
        const dd = String(d.getUTCDate()).padStart(2, '0');
        const hh = String(d.getUTCHours()).padStart(2, '0');
        const url = `https://datafeed.dukascopy.com/datafeed/XAUUSD/${yyyy}/${mm}/${dd}/${hh}h_ticks.bi5`;
        try {
          const res = await fetch(url, {
            headers: {
              'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
              referer: 'https://www.dukascopy.com/',
            },
            signal: AbortSignal.timeout(10_000),
          });
          if (!res.ok) return;
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length < 20) return;
          const decoded = decodeBi5TickBuffer(buf, d.getTime());
          normalizeRawTicks(decoded, collected);
        } catch {
          // ignore individual hour timeout
        }
      }),
    );
    if (i + CONCURRENCY < hourTargets.length) {
      await new Promise((r) => setTimeout(r, 90));
    }
  }

  return collected;
}

async function main() {
  const now = new Date();
  console.log(`[dukascopy-sync] Starting XAUUSD Bid/Ask sync (${DAYS_BACK}d window, max ${MAX_OUTPUT_TICKS} ticks)...`);

  let clean = await fetchViaDukascopyNode(now, DAYS_BACK);
  let sourceLabel = 'Dukascopy Auto (GitHub Actions)';

  if (clean.length < 50) {
    console.warn(`[dukascopy-sync] Primary yielded ${clean.length} ticks; attempting .bi5 LZMA feed...`);
    const bi5Ticks = await fetchViaBi5Feed(now, DAYS_BACK);
    if (bi5Ticks.length > clean.length) {
      clean = bi5Ticks;
      sourceLabel = 'Dukascopy .bi5 Auto (GitHub Actions)';
    }
  }

  clean.sort((x, y) => x.t - y.t);
  if (clean.length < 10) {
    throw new Error(`Only ${clean.length} valid XAUUSD ticks collected from Dukascopy.`);
  }

  const compacted = downsampleSpreadPreserving(clean, MAX_OUTPUT_TICKS);
  const payload = {
    schema: 'agq-dukascopy-ticks-v1',
    symbol: 'XAUUSD',
    source: sourceLabel,
    generatedAt: new Date().toISOString(),
    fromIso: new Date(compacted[0].t * 1000).toISOString(),
    toIso: new Date(compacted[compacted.length - 1].t * 1000).toISOString(),
    rawTickCount: clean.length,
    tickCount: compacted.length,
    ticks: compacted,
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(payload), 'utf8');

  const sizeMb = (fs.statSync(OUT_FILE).size / (1024 * 1024)).toFixed(2);
  console.log(
    `[dukascopy-sync] Wrote ${compacted.length} / ${clean.length} XAUUSD ticks (${sizeMb} MB) to ${path.relative(process.cwd(), OUT_FILE)}`,
  );
}

main().catch((err) => {
  console.error('[dukascopy-sync] Sync error:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
