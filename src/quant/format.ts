import { recordNonFatal } from '../lib/safeError';
import type { BacktestTrade, EngineSettings, MarketSymbol } from './types';

export function getDefaultSettings(_symbol: MarketSymbol = 'XAUUSD'): EngineSettings {
  return {
    pivotLeft: 4,
    pivotRight: 3,
    minPosterior: 50,
    atrStopBuffer: 1.0,
    spreadCost: 0.22,
    commissionPct: 0.008,
    riskPerTradePct: 1.0,
    accountBalance: 10000,
    targetTp: 'TP2',
    useBreakeven: true,
    usePartialTp: true,
    highPrecisionOnly: true,
    brokerPriceOffset: 0,
    newsShieldEnabled: true,
  };
}

export function formatPrice(price: number | null | undefined, _symbol: MarketSymbol = 'XAUUSD'): string {
  if (price === null || price === undefined || !Number.isFinite(price)) return '—';
  const decimals = 2;
  return price.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatUsd(val: number): string {
  const sign = val < 0 ? '-' : '';
  return `${sign}$${Math.abs(val).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatTimestamp(unixSeconds: number, interval: string, lang: 'ar' | 'en'): string {
  const d = new Date(unixSeconds * 1000);
  const locale = lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB';
  if (interval === '1d' || interval === '1w') {
    return d.toLocaleDateString(locale, { month: 'short', day: '2-digit', year: '2-digit' });
  }
  return d.toLocaleString(locale, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function exportTradesCsv(trades: BacktestTrade[], symbol: MarketSymbol, interval: string): void {
  const headers = [
    'ID',
    'Segment',
    'Direction',
    'Pattern',
    'EntryTimeUTC',
    'ExitTimeUTC',
    'Entry',
    'StopLoss',
    'Target',
    'ExitPrice',
    'ExitReason',
    'GrossR',
    'NetR',
    'PnL_USD',
    'EquityAfter',
    'PosteriorPct',
    'BarsHeld',
  ];

  const rows = trades.map((t) => [
    t.id,
    t.sampleSegment,
    t.direction,
    t.pattern,
    new Date(t.entryTime * 1000).toISOString(),
    new Date(t.exitTime * 1000).toISOString(),
    t.entryPrice,
    t.stopLoss,
    t.targetPrice,
    t.exitPrice,
    t.exitReason,
    t.grossR,
    t.netR,
    t.pnlUsd,
    t.equityAfter,
    t.posterior,
    t.barsHeld,
  ]);

  const escapeCsv = (val: string | number) => {
    let s = String(val);
    if (typeof val === 'string' && /^[=+\-@\t\r]/.test(s)) {
      s = `'${s}`;
    }
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const csv = [headers.join(','), ...rows.map((r) => r.map(escapeCsv).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ali-gold-quant-${symbol}-${interval}-backtest.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function playSniperTone(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(990, now + 0.11);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.3);
  } catch (err) {
    recordNonFatal('audio:playSniperTone', err);
  }
}
