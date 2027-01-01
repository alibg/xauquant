import { RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { MacroPayload } from '../../../shared/macroData';
import type { DataQualityReport } from '../../quant/dataQuality';
import type { Language } from '../../quant/types';
import type { LiveFeedVenue } from '../../hooks/useLiveMarketFeed';
import { SectionLabel } from './DeskPrimitives';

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

  const statusTone = isStreamLive
    ? 'text-[var(--agq-bull)]'
    : info.isFallback
      ? 'text-[var(--agq-gold)]'
      : 'text-[var(--agq-bear)]';
  const dotBg = isStreamLive
    ? 'bg-[var(--agq-bull)]'
    : info.isFallback
      ? 'bg-[var(--agq-gold)]'
      : 'bg-[var(--agq-bear)]';

  const statusLabel = isStreamLive
    ? isAr
      ? 'متصل حي'
      : 'Live'
    : info.isFallback
      ? isAr
        ? 'احتياطي'
        : 'Fallback'
      : isAr
        ? 'منقطع'
        : 'Offline';

  const formatAge = (sec: number | null) => {
    if (sec === null) return '—';
    if (sec < 60) return isAr ? `منذ ${sec}ث` : `${sec}s ago`;
    const mins = Math.floor(sec / 60);
    return isAr ? `منذ ${mins}د` : `${mins}m ago`;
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
      : isAr ? 'غير متاح' : 'Unavailable';

  const macroLabel = info.macro?.available
    ? info.macro.cot
      ? `COT ${info.macro.cot.reportDate}`
      : isAr ? 'DXY / US10Y نشط' : 'DXY / US10Y Live'
    : isAr ? 'غير متاح' : 'Unavailable';

  return (
    <section className="flex flex-col gap-2 border-t border-[var(--agq-border)] pt-3.5">
      <div className="flex items-center justify-between gap-2">
        <SectionLabel>{isAr ? 'بيانات الاتصال' : 'Connection Status'}</SectionLabel>
        <div className="flex items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 text-[10.5px] font-bold ${statusTone}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${dotBg}`} />
            {isStreamLive ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
            <span>{statusLabel}</span>
          </span>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title={isAr ? 'تحديث وإعادة الاتصال' : 'Refresh & reconnect'}
            aria-label={isAr ? 'تحديث الاتصال' : 'Refresh connection'}
            className="flex h-6 w-6 items-center justify-center rounded-md border border-[var(--agq-border)] text-[var(--agq-muted)] transition-colors hover:border-[var(--agq-gold)] hover:text-[var(--agq-ink)] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/25 divide-y divide-[var(--agq-border)] text-[10.5px]">
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <span className="text-[var(--agq-muted)]">{isAr ? 'البث المباشر' : 'Live Stream'}</span>
          <span className="truncate font-mono font-semibold text-[var(--agq-ink)]" dir="ltr">
            {activeVenueLabel}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <span className="text-[var(--agq-muted)]">{isAr ? 'مصدر الشموع' : 'Candles Feed'}</span>
          <span className="truncate font-mono text-[var(--agq-ink)]" dir="ltr">
            {info.datasetSource ?? '—'}
          </span>
        </div>

        <div className="grid grid-cols-3 divide-x divide-[var(--agq-border)]" dir="ltr">
          <div className="px-2.5 py-2 text-center">
            <div className="text-[9px] text-[var(--agq-muted)]">{isAr ? 'آخر تيك' : 'Last Tick'}</div>
            <div className="mt-0.5 font-mono text-[10.5px] font-bold tabular-nums text-[var(--agq-ink)]">
              {formatAge(ageSec)}
            </div>
          </div>
          <div className="px-2.5 py-2 text-center">
            <div className="text-[9px] text-[var(--agq-muted)]">{isAr ? 'الجودة' : 'Quality'}</div>
            <div className="mt-0.5 font-mono text-[10.5px] font-bold tabular-nums text-[var(--agq-ink)]">
              {info.dataQuality ? `${info.dataQuality.qualityScore}/100` : '—'}
            </div>
          </div>
          <div className="px-2.5 py-2 text-center">
            <div className="text-[9px] text-[var(--agq-muted)]">{isAr ? 'إزاحة الوسيط' : 'Offset'}</div>
            <div className="mt-0.5 font-mono text-[10.5px] font-bold tabular-nums text-[var(--agq-ink)]">
              {offsetText}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <span className="text-[var(--agq-muted)]">{isAr ? 'الشموع / القنوات' : 'Bars / Sockets'}</span>
          <span className="font-mono tabular-nums text-[var(--agq-ink)]" dir="ltr">
            {info.candleCount} · {info.connectedVenues.length} WS
            {info.basisCalibrated ? (isAr ? ' · معاير' : ' · cal') : ''}
          </span>
        </div>

        <div className="grid grid-cols-2 divide-x divide-[var(--agq-border)]">
          <div className="flex items-center justify-between gap-1.5 px-3 py-2">
            <span className="text-[var(--agq-muted)]">{isAr ? 'الأخبار' : 'News'}</span>
            <span className={`font-mono text-[10px] font-semibold ${info.newsShieldEnabled && info.calendarAvailable ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-muted)]'}`}>
              {newsLabel}
            </span>
          </div>
          <div className="flex items-center justify-between gap-1.5 px-3 py-2">
            <span className="text-[var(--agq-muted)]">{isAr ? 'الماكرو' : 'Macro'}</span>
            <span className={`truncate font-mono text-[10px] font-semibold ${info.macro?.available ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-muted)]'}`} dir="ltr">
              {macroLabel}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
