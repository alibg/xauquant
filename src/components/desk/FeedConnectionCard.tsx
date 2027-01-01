import { RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { MacroPayload } from '../../../shared/macroData';
import type { DataQualityReport } from '../../quant/dataQuality';
import type { Language } from '../../quant/types';
import type { LiveFeedVenue } from '../../hooks/useLiveMarketFeed';

export interface FeedConnectionInfo {
  wsConnected: boolean;
  primaryVenue: LiveFeedVenue | null;
  connectedVenues: LiveFeedVenue[];
  lastTickAt: number | null;
  datasetSource: string | null;
  basisCalibrated: boolean;
  isLive: boolean;
  isFallback: boolean;
  candleCount: number;
  brokerOffset: number;
  newsShieldEnabled: boolean;
  calendarAvailable: boolean;
  macro: MacroPayload | null;
  dataQuality: DataQualityReport | null;
}

interface FeedConnectionCardProps {
  info: FeedConnectionInfo;
  loading: boolean;
  onRefresh: () => void;
  lang: Language;
}

const VENUE_LABELS: Record<LiveFeedVenue, string> = {
  deriv: 'Deriv Spot (frxXAUUSD)',
  binance: 'Binance (PAXG)',
  okx: 'OKX (XAUT)',
  bybit: 'Bybit (PAXG)',
};

export function FeedConnectionCard({ info, loading, onRefresh, lang }: FeedConnectionCardProps) {
  const isAr = lang === 'ar';
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 2_000);
    return () => window.clearInterval(id);
  }, []);

  const ageSec = info.lastTickAt ? Math.max(0, Math.floor((nowMs - info.lastTickAt) / 1000)) : null;
  const isStreamLive = info.wsConnected && (ageSec === null || ageSec < 30);

  const headerCls = isStreamLive
    ? 'bg-[var(--agq-bull-soft)] text-[var(--agq-bull)] border-[var(--agq-bull-border)]'
    : info.isFallback
      ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)] border-[var(--agq-gold-border)]'
      : 'bg-[var(--agq-bear-soft)] text-[var(--agq-bear)] border-[var(--agq-bear-border)]';

  const statusLabel = isStreamLive
    ? isAr ? 'متصل حي' : 'Live Stream'
    : info.isFallback
      ? isAr ? 'وضع احتياطي' : 'Fallback Mode'
      : isAr ? 'منقطع' : 'Offline';

  const formatAge = (sec: number | null) => {
    if (sec === null) return '—';
    if (sec < 60) return isAr ? `${sec}ث` : `${sec}s`;
    return isAr ? `${Math.floor(sec / 60)}د` : `${Math.floor(sec / 60)}m`;
  };

  const activeVenueLabel = info.primaryVenue ? VENUE_LABELS[info.primaryVenue] : '—';
  const offsetText =
    Math.abs(info.brokerOffset) < 1e-6
      ? '$0.00'
      : `${info.brokerOffset > 0 ? '+' : '-'}$${Math.abs(info.brokerOffset).toFixed(2)}`;

  const newsLabel = !info.newsShieldEnabled
    ? isAr ? 'متوقف' : 'Off'
    : info.calendarAvailable
      ? isAr ? 'نشط' : 'Active'
      : isAr ? 'غير متاح' : 'N/A';

  return (
    <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
      {/* Status Banner Header */}
      <div className={`flex items-center justify-between gap-2 border-b px-4 py-3 ${headerCls}`}>
        <div className="flex items-center gap-2">
          {isStreamLive ? <Wifi className="h-4 w-4 shrink-0" /> : <WifiOff className="h-4 w-4 shrink-0" />}
          <span className="text-[13px] font-extrabold">{statusLabel}</span>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--agq-card)] px-2.5 text-[11px] font-bold text-[var(--agq-ink)] shadow-sm transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{isAr ? 'تحديث' : 'Sync'}</span>
        </button>
      </div>

      {/* 3-Column Bold Telemetry KPIs */}
      <div className="grid grid-cols-3 divide-x divide-[var(--agq-border)] border-b border-[var(--agq-border)]" dir="ltr">
        <div className="px-2 py-3 text-center">
          <div className="text-[10px] font-semibold text-[var(--agq-muted)]">{isAr ? 'آخر تيك' : 'Last Tick'}</div>
          <div className="mt-1 font-mono text-[15px] font-extrabold leading-none tabular-nums text-[var(--agq-ink)]">
            {formatAge(ageSec)}
          </div>
        </div>
        <div className="px-2 py-3 text-center">
          <div className="text-[10px] font-semibold text-[var(--agq-muted)]">{isAr ? 'الجودة' : 'Quality'}</div>
          <div className="mt-1 font-mono text-[15px] font-extrabold leading-none tabular-nums text-[var(--agq-ink)]">
            {info.dataQuality ? `${info.dataQuality.qualityScore}` : '—'}
            <span className="text-[10px] font-semibold text-[var(--agq-muted)]">/100</span>
          </div>
        </div>
        <div className="px-2 py-3 text-center">
          <div className="text-[10px] font-semibold text-[var(--agq-muted)]">{isAr ? 'الإزاحة' : 'Offset'}</div>
          <div className="mt-1 font-mono text-[15px] font-extrabold leading-none tabular-nums text-[var(--agq-ink)]">
            {offsetText}
          </div>
        </div>
      </div>

      {/* Clean Source Ledger */}
      <div className="divide-y divide-[var(--agq-border)] text-[11.5px]">
        <div className="flex items-center justify-between gap-2 px-4 py-2.5">
          <span className="font-medium text-[var(--agq-muted)]">{isAr ? 'البث المباشر' : 'Live Stream'}</span>
          <span className="truncate font-mono font-bold text-[var(--agq-ink)]" dir="ltr">
            {activeVenueLabel}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 px-4 py-2.5">
          <span className="font-medium text-[var(--agq-muted)]">{isAr ? 'مصدر الشموع' : 'Candles'}</span>
          <span className="truncate font-mono font-bold text-[var(--agq-ink)]" dir="ltr">
            {info.datasetSource ?? '—'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 px-4 py-2.5">
          <span className="font-medium text-[var(--agq-muted)]">{isAr ? 'درع الأخبار' : 'News Shield'}</span>
          <span
            className={`font-bold ${
              info.newsShieldEnabled && info.calendarAvailable ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-muted)]'
            }`}
          >
            {newsLabel}
          </span>
        </div>
      </div>
    </section>
  );
}
