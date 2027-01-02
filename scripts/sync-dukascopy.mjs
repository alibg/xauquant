import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

function loadDukascopy() {
  const prefix = process.env.DUKASCOPY_PREFIX;
  if (prefix) {
    const req = createRequire(path.join(prefix, 'package.json'));
    return req('dukascopy-node');
  }
  const req = createRequire(import.meta.url);
  return req('dukascopy-node');
}

const { getHistoricalRates } = loadDukascopy();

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

async function main() {
  const to = new Date();
  const from = new Date(to.getTime() - DAYS_BACK * 86_400_000);

  console.log(`[dukascopy-sync] Fetching XAUUSD Bid/Ask ticks from ${from.toISOString()} to ${to.toISOString()}...`);

  const raw = await getHistoricalRates({
    instrument: 'xauusd',
    dates: { from, to },
    timeframe: 'tick',
    volumes: true,
    format: 'json',
    batchSize: 4,
    pauseBetweenBatchesMs: 1500,
    requestIntervalMs: 120,
    retryCount: 4,
    rateLimitRetryCount: 6,
    retryOnEmpty: true,
    useCache: false,
  });

  if (!Array.isArray(raw) || raw.length === 0) {
    console.warn('[dukascopy-sync] Upstream returned 0 ticks (market may be closed or throttled). Keeping existing file if present.');
    return;
  }

  const clean = [];
  for (const row of raw) {
    const tsMs = Number(row?.timestamp);
    const ask = Number(row?.askPrice);
    const bid = Number(row?.bidPrice);
    const askVol = Number(row?.askVolume ?? 0);
    const bidVol = Number(row?.bidVolume ?? 0);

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

    clean.push({
      t: Math.floor(tsMs / 1000),
      a: Number(Math.max(ask, bid).toFixed(2)),
      b: Number(Math.min(ask, bid).toFixed(2)),
      av: Number.isFinite(askVol) && askVol > 0 ? Number(askVol.toFixed(2)) : 0,
      bv: Number.isFinite(bidVol) && bidVol > 0 ? Number(bidVol.toFixed(2)) : 0,
    });
  }

  clean.sort((x, y) => x.t - y.t);
  if (clean.length < 10) {
    console.warn('[dukascopy-sync] Fewer than 10 valid ticks collected; skipping write.');
    return;
  }

  const compacted = downsampleSpreadPreserving(clean, MAX_OUTPUT_TICKS);
  const payload = {
    schema: 'agq-dukascopy-ticks-v1',
    symbol: 'XAUUSD',
    source: 'Dukascopy Auto (GitHub Actions)',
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
