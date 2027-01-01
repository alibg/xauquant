export type CotCrowding =
  | 'CROWDED_LONG'
  | 'CROWDED_SHORT'
  | 'BULLISH_BUILD'
  | 'BEARISH_BUILD'
  | 'NEUTRAL';

export type MacroBias = 'STRONG_TAILWIND' | 'TAILWIND' | 'NEUTRAL' | 'HEADWIND' | 'STRONG_HEADWIND';

export interface CotGoldSnapshot {
  reportDate: string;
  openInterest: number;
  managedMoneyLong: number;
  managedMoneyShort: number;
  managedMoneyNet: number;
  weekChangeNet: number;
  swapDealerNet: number;
  cotIndexPct: number; // 0..100 percentile over up to 52 recent reports
  crowding: CotCrowding;
  summaryAr: string;
  summaryEn: string;
}

export interface MacroDriverQuote {
  symbol: 'DXY' | 'US10Y';
  label: string;
  value: number;
  change1dPct: number;
  change5dPct: number;
  trend: 'UP' | 'DOWN' | 'FLAT';
}

export interface MacroPayload {
  cot: CotGoldSnapshot | null;
  dxy: MacroDriverQuote | null;
  us10y: MacroDriverQuote | null;
  macroScore: number; // -100..+100 positive = bullish tailwind for XAUUSD
  bias: MacroBias;
  summaryAr: string;
  summaryEn: string;
  fetchedAt: string;
  available: boolean;
  cached?: boolean;
}

const CFTC_COT_URL =
  'https://publicreporting.cftc.gov/resource/72hh-3qpy.json?$where=market_and_exchange_names%20like%20%27%25GOLD%20-%20COMMODITY%20EXCHANGE%25%27&$order=report_date_as_yyyy_mm_dd%20DESC&$limit=52';
const YAHOO_DXY_URL =
  'https://query1.finance.yahoo.com/v8/finance/chart/DX-Y.NYB?interval=1d&range=1mo&includePrePost=false';
const YAHOO_US10Y_URL =
  'https://query1.finance.yahoo.com/v8/finance/chart/%5ETNX?interval=1d&range=1mo&includePrePost=false';

const FETCH_TIMEOUT_MS = 5_000;
const MACRO_CACHE_TTL_MS = 2 * 60_000;
const COT_CACHE_TTL_MS = 6 * 60 * 60_000;
const ERROR_RETRY_TTL_MS = 60_000;

let cotCache: { data: CotGoldSnapshot | null; expiresAt: number } | null = null;
let macroCache: { data: MacroPayload; expiresAt: number } | null = null;

function toNum(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim().length > 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function cleanDate(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

/** Pure parser for CFTC Disaggregated Futures Only JSON (COMEX Gold). */
export function parseCftcCotGold(raw: unknown): CotGoldSnapshot | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;

  const rows: Array<{
    date: string;
    oi: number;
    mmLong: number;
    mmShort: number;
    mmNet: number;
    swapNet: number;
  }> = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const marketName = typeof rec.market_and_exchange_names === 'string'
      ? rec.market_and_exchange_names.toUpperCase()
      : '';
    if (!marketName.includes('GOLD') || !marketName.includes('COMMODITY EXCHANGE')) continue;
    // Skip micro/mini contracts if present; focus on benchmark COMEX Gold
    if (marketName.includes('MICRO')) continue;

    const date = cleanDate(rec.report_date_as_yyyy_mm_dd);
    const oi = toNum(rec.open_interest_all);
    const mmLong = toNum(rec.m_money_positions_long_all);
    const mmShort = toNum(rec.m_money_positions_short_all);
    const swapLong = toNum(rec.swap_positions_long_all) ?? 0;
    const swapShort = toNum(rec.swap__positions_short_all ?? rec.swap_positions_short_all) ?? 0;

    if (!date || oi === null || oi <= 0 || mmLong === null || mmShort === null) continue;
    rows.push({
      date,
      oi: Math.round(oi),
      mmLong: Math.round(mmLong),
      mmShort: Math.round(mmShort),
      mmNet: Math.round(mmLong - mmShort),
      swapNet: Math.round(swapLong - swapShort),
    });
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => b.date.localeCompare(a.date));

  const latest = rows[0];
  const prev = rows[1] ?? latest;
  const weekChangeNet = latest.mmNet - prev.mmNet;

  let minNet = latest.mmNet;
  let maxNet = latest.mmNet;
  for (const r of rows) {
    if (r.mmNet < minNet) minNet = r.mmNet;
    if (r.mmNet > maxNet) maxNet = r.mmNet;
  }
  const span = maxNet - minNet;
  const cotIndexPct =
    span > 0 ? Math.round(((latest.mmNet - minNet) / span) * 100) : 50;

  let crowding: CotCrowding = 'NEUTRAL';
  let summaryAr = 'تمركز الصناديق متوازن ضمن النطاق السنوي المعتاد.';
  let summaryEn = 'Managed money positioning is balanced inside its 52-week range.';

  if (cotIndexPct >= 85) {
    crowding = 'CROWDED_LONG';
    summaryAr = 'ازدحام شرائي مرتفع للصناديق — خطر تصحيح أو مصيدة قمم أعلى.';
    summaryEn = 'Crowded managed-money longs — elevated pullback / bull-trap risk.';
  } else if (cotIndexPct <= 15) {
    crowding = 'CROWDED_SHORT';
    summaryAr = 'ازدحام بيعي/تشاؤمي مرتفع للصناديق — بيئة مهيأة لارتداد صعودي.';
    summaryEn = 'Washed-out managed-money positioning — favorable rebound conditions.';
  } else if (weekChangeNet >= 8_000) {
    crowding = 'BULLISH_BUILD';
    summaryAr = 'تراكم شرائي أسبوعي واضح من صناديق التحوط في عقود COMEX.';
    summaryEn = 'Fresh weekly managed-money long build in COMEX gold futures.';
  } else if (weekChangeNet <= -8_000) {
    crowding = 'BEARISH_BUILD';
    summaryAr = 'تخفيف مراكز شراء / ضغط بيعي أسبوعي من صناديق التحوط.';
    summaryEn = 'Weekly managed-money liquidation / short build in COMEX gold.';
  }

  return {
    reportDate: latest.date,
    openInterest: latest.oi,
    managedMoneyLong: latest.mmLong,
    managedMoneyShort: latest.mmShort,
    managedMoneyNet: latest.mmNet,
    weekChangeNet,
    swapDealerNet: latest.swapNet,
    cotIndexPct,
    crowding,
    summaryAr,
    summaryEn,
  };
}

/** Pure parser for Yahoo Finance v8 daily chart response (DXY / US10Y). */
export function parseYahooMacroSeries(
  raw: unknown,
  symbol: 'DXY' | 'US10Y',
): MacroDriverQuote | null {
  if (!raw || typeof raw !== 'object') return null;
  const chart = (raw as { chart?: { result?: Array<Record<string, unknown>> } }).chart;
  const result = chart?.result?.[0];
  if (!result) return null;

  const meta = (result.meta as Record<string, unknown> | undefined) ?? {};
  const indicators = result.indicators as { quote?: Array<{ close?: Array<number | null> }> } | undefined;
  const rawCloses = indicators?.quote?.[0]?.close ?? [];
  const closes = rawCloses.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);

  const metaPrice = toNum(meta.regularMarketPrice);
  const latest = metaPrice ?? closes[closes.length - 1] ?? null;
  if (latest === null || latest <= 0) return null;

  const prevClose =
    toNum(meta.chartPreviousClose) ??
    (closes.length >= 2 ? closes[closes.length - 2] : null);
  const prev5 = closes.length >= 6 ? closes[closes.length - 6] : closes[0] ?? latest;

  // For regularMarketPrice vs last bar: use closes[len-2] if closes[len-1] is today's live bar
  const ref1d =
    closes.length >= 2 ? closes[closes.length - 2] : (prevClose ?? latest);
  const change1dPct = ref1d > 0 ? Number((((latest - ref1d) / ref1d) * 100).toFixed(2)) : 0;
  const change5dPct = prev5 > 0 ? Number((((latest - prev5) / prev5) * 100).toFixed(2)) : 0;

  const threshold = symbol === 'DXY' ? 0.15 : 0.6;
  const trend: MacroDriverQuote['trend'] =
    change1dPct >= threshold ? 'UP' : change1dPct <= -threshold ? 'DOWN' : 'FLAT';

  return {
    symbol,
    label: symbol === 'DXY' ? 'US Dollar (DXY)' : 'US 10Y Yield',
    value: Number(latest.toFixed(symbol === 'DXY' ? 2 : 3)),
    change1dPct,
    change5dPct,
    trend,
  };
}

/** Pure composite XAUUSD macro alignment score (-100..+100; positive = bullish gold tailwind). */
export function computeGoldMacroBias(input: {
  cot: CotGoldSnapshot | null;
  dxy: MacroDriverQuote | null;
  us10y: MacroDriverQuote | null;
}): { macroScore: number; bias: MacroBias; summaryAr: string; summaryEn: string } {
  let score = 0;
  let weightUsed = 0;

  // Inverse DXY impact (strongest intraday driver)
  if (input.dxy) {
    const dxySignal = -(input.dxy.change1dPct * 55 + input.dxy.change5dPct * 18);
    score += Math.max(-55, Math.min(55, dxySignal));
    weightUsed += 55;
  }

  // Inverse US10Y real-rate pressure proxy
  if (input.us10y) {
    const ySignal = -(input.us10y.change1dPct * 14 + input.us10y.change5dPct * 6);
    score += Math.max(-35, Math.min(35, ySignal));
    weightUsed += 35;
  }

  // CFTC COT contrarian extremity + weekly momentum
  if (input.cot) {
    let cotContrib = 0;
    if (input.cot.cotIndexPct >= 88) cotContrib -= 14;
    else if (input.cot.cotIndexPct <= 12) cotContrib += 14;
    else if (input.cot.weekChangeNet >= 8_000) cotContrib += 8;
    else if (input.cot.weekChangeNet <= -8_000) cotContrib -= 8;
    score += cotContrib;
    weightUsed += 20;
  }

  if (weightUsed === 0) {
    return {
      macroScore: 0,
      bias: 'NEUTRAL',
      summaryAr: 'بيانات الماكرو غير متاحة مؤقتاً.',
      summaryEn: 'Macro feeds temporarily unavailable.',
    };
  }

  const normalized = Math.max(-100, Math.min(100, Math.round((score / weightUsed) * 100)));

  let bias: MacroBias = 'NEUTRAL';
  let summaryAr = 'بيئة ماكرو محايدة — القرار الأساسي للبنية السعرية على الشارت.';
  let summaryEn = 'Neutral macro backdrop — rely primarily on chart structure.';

  if (normalized >= 40) {
    bias = 'STRONG_TAILWIND';
    summaryAr = 'دعم ماكرو قوي لصعود الذهب (ضعف الدولار/العوائد أو تمركز داعم).';
    summaryEn = 'Strong bullish macro tailwind for gold (softer USD / yields).';
  } else if (normalized >= 16) {
    bias = 'TAILWIND';
    summaryAr = 'ميل ماكرو إيجابي خفيف يدعم صفقات الشراء على الذهب.';
    summaryEn = 'Mild macro tailwind favoring long gold setups.';
  } else if (normalized <= -40) {
    bias = 'STRONG_HEADWIND';
    summaryAr = 'ضغط ماكرو معاكس قوي (قوة الدولار والعوائد) — حذر من شراء الذهب.';
    summaryEn = 'Strong macro headwind (firm USD & yields) — caution on gold longs.';
  } else if (normalized <= -16) {
    bias = 'HEADWIND';
    summaryAr = 'ضغط ماكرو سلبي خفيف يدعم صفقات البيع على الذهب.';
    summaryEn = 'Mild macro headwind favoring short gold setups.';
  }

  return { macroScore: normalized, bias, summaryAr, summaryEn };
}

async function fetchJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'AliGoldQuant/1.0 (personal-terminal)',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export function resetMacroCache(): void {
  cotCache = null;
  macroCache = null;
}

export async function handleMacroRequest(): Promise<{
  status: number;
  cacheSeconds: number;
  body: MacroPayload;
}> {
  const now = Date.now();
  if (macroCache && now < macroCache.expiresAt) {
    return {
      status: 200,
      cacheSeconds: 120,
      body: { ...macroCache.data, cached: true },
    };
  }

  const needCot = !cotCache || now >= cotCache.expiresAt;

  const [cotRes, dxyRes, us10yRes] = await Promise.allSettled([
    needCot ? fetchJson(CFTC_COT_URL) : Promise.resolve(null),
    fetchJson(YAHOO_DXY_URL),
    fetchJson(YAHOO_US10Y_URL),
  ]);

  let cot = cotCache?.data ?? null;
  if (needCot) {
    if (cotRes.status === 'fulfilled' && cotRes.value !== null) {
      const parsed = parseCftcCotGold(cotRes.value);
      if (parsed) {
        cot = parsed;
        cotCache = { data: parsed, expiresAt: now + COT_CACHE_TTL_MS };
      } else {
        cotCache = { data: cot, expiresAt: now + ERROR_RETRY_TTL_MS };
      }
    } else {
      cotCache = { data: cot, expiresAt: now + ERROR_RETRY_TTL_MS };
    }
  }

  const dxy =
    dxyRes.status === 'fulfilled' ? parseYahooMacroSeries(dxyRes.value, 'DXY') : null;
  const us10y =
    us10yRes.status === 'fulfilled' ? parseYahooMacroSeries(us10yRes.value, 'US10Y') : null;

  const available = Boolean(cot || dxy || us10y);
  const { macroScore, bias, summaryAr, summaryEn } = computeGoldMacroBias({
    cot,
    dxy,
    us10y,
  });

  const payload: MacroPayload = {
    cot,
    dxy,
    us10y,
    macroScore,
    bias,
    summaryAr,
    summaryEn,
    fetchedAt: new Date(now).toISOString(),
    available,
  };

  macroCache = {
    data: payload,
    expiresAt: now + (available ? MACRO_CACHE_TTL_MS : ERROR_RETRY_TTL_MS),
  };

  return {
    status: 200,
    cacheSeconds: available ? 120 : 30,
    body: payload,
  };
}
