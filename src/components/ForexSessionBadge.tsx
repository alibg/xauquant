import { Building2, Clock, Flame, Landmark, Moon, Sunrise, Waves } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Language } from '../quant/types';

type PrimarySessionKey = 'OVERLAP' | 'LONDON' | 'NEW_YORK' | 'TOKYO' | 'SYDNEY' | 'CLOSED';

interface ForexSessionWindow {
  id: 'SYDNEY' | 'TOKYO' | 'LONDON' | 'NEW_YORK';
  labelAr: string;
  labelEn: string;
  startHour: number;
  endHour: number; // may exceed 24 for wrap-around display
  segments: Array<[number, number]>; // [startHour, endHour] within 0..24 UTC
}

const SESSION_WINDOWS: ForexSessionWindow[] = [
  {
    id: 'SYDNEY',
    labelAr: 'سيدني',
    labelEn: 'Sydney',
    startHour: 22,
    endHour: 7,
    segments: [
      [0, 7],
      [22, 24],
    ],
  },
  {
    id: 'TOKYO',
    labelAr: 'طوكيو',
    labelEn: 'Tokyo',
    startHour: 0,
    endHour: 9,
    segments: [[0, 9]],
  },
  {
    id: 'LONDON',
    labelAr: 'لندن',
    labelEn: 'London',
    startHour: 8,
    endHour: 17,
    segments: [[8, 17]],
  },
  {
    id: 'NEW_YORK',
    labelAr: 'نيويورك',
    labelEn: 'New York',
    startHour: 13,
    endHour: 22,
    segments: [[13, 22]],
  },
];

interface ForexClockState {
  primary: PrimarySessionKey;
  isMarketOpen: boolean;
  utcHours: number;
  utcMinutes: number;
  utcFraction: number; // 0..24
  activeIds: Set<ForexSessionWindow['id']>;
  nextLabelAr: string;
  nextLabelEn: string;
  countdownAr: string;
  countdownEn: string;
}

function formatDuration(totalMinutes: number): { ar: string; en: string } {
  const mins = Math.max(1, Math.round(totalMinutes));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d > 0) {
    return { ar: `${d}ي ${h}س ${m}د`, en: `${d}d ${h}h ${m}m` };
  }
  if (h > 0) {
    return { ar: `${h}س ${m}د`, en: `${h}h ${m}m` };
  }
  return { ar: `${m}د`, en: `${m}m` };
}

function computeForexClockState(now: Date): ForexClockState {
  const day = now.getUTCDay(); // 0=Sun .. 5=Fri, 6=Sat
  const h = now.getUTCHours();
  const m = now.getUTCMinutes();
  const utcMins = h * 60 + m;
  const utcFraction = h + m / 60;

  const isWeekendClosed =
    day === 6 ||
    (day === 5 && utcMins >= 22 * 60) ||
    (day === 0 && utcMins < 22 * 60);

  if (isWeekendClosed) {
    // Minutes until Sunday 22:00 UTC
    let minsUntilOpen = 0;
    if (day === 5) minsUntilOpen = 24 * 60 - utcMins + 24 * 60 + 22 * 60;
    else if (day === 6) minsUntilOpen = 24 * 60 - utcMins + 22 * 60;
    else minsUntilOpen = 22 * 60 - utcMins;
    const dur = formatDuration(minsUntilOpen);
    return {
      primary: 'CLOSED',
      isMarketOpen: false,
      utcHours: h,
      utcMinutes: m,
      utcFraction,
      activeIds: new Set(),
      nextLabelAr: 'يفتح السوق (سيدني)',
      nextLabelEn: 'Market opens (Sydney)',
      countdownAr: dur.ar,
      countdownEn: dur.en,
    };
  }

  const activeIds = new Set<ForexSessionWindow['id']>();
  for (const w of SESSION_WINDOWS) {
    const isOn = w.segments.some(([s, e]) => utcFraction >= s && utcFraction < e);
    if (isOn) activeIds.add(w.id);
  }

  let primary: PrimarySessionKey = 'SYDNEY';
  if (activeIds.has('LONDON') && activeIds.has('NEW_YORK')) primary = 'OVERLAP';
  else if (activeIds.has('NEW_YORK')) primary = 'NEW_YORK';
  else if (activeIds.has('LONDON')) primary = 'LONDON';
  else if (activeIds.has('TOKYO')) primary = 'TOKYO';

  // Next major session boundary (UTC minutes of day)
  const transitions: Array<{ min: number; ar: string; en: string }> = [
    { min: 8 * 60, ar: 'افتتاح لندن', en: 'London open' },
    { min: 13 * 60, ar: 'ذروة لندن × نيويورك', en: 'London × NY overlap' },
    { min: 17 * 60, ar: 'إغلاق لندن', en: 'London close' },
    { min: 22 * 60, ar: day === 5 ? 'إغلاق الأسبوع' : 'جلسة سيدني', en: day === 5 ? 'Weekend close' : 'Sydney session' },
    { min: 24 * 60, ar: 'افتتاح طوكيو', en: 'Tokyo open' },
  ];
  const next = transitions.find((tr) => tr.min > utcMins) ?? transitions[0];
  const diff = next.min > utcMins ? next.min - utcMins : 24 * 60 - utcMins + next.min;
  const dur = formatDuration(diff);

  return {
    primary,
    isMarketOpen: true,
    utcHours: h,
    utcMinutes: m,
    utcFraction,
    activeIds,
    nextLabelAr: next.ar,
    nextLabelEn: next.en,
    countdownAr: dur.ar,
    countdownEn: dur.en,
  };
}

const SESSION_META: Record<
  PrimarySessionKey,
  {
    titleAr: string;
    titleEn: string;
    shortTag: string;
    icon: typeof Flame;
    badgeClass: string;
    barColor: string;
    pulse?: boolean;
  }
> = {
  OVERLAP: {
    titleAr: 'ذروة لندن × نيويورك',
    titleEn: 'London × NY Overlap',
    shortTag: 'L·NY',
    icon: Flame,
    badgeClass: 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]',
    barColor: 'bg-[var(--agq-gold)]',
    pulse: true,
  },
  LONDON: {
    titleAr: 'جلسة لندن',
    titleEn: 'London Session',
    shortTag: 'LON',
    icon: Landmark,
    badgeClass: 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]',
    barColor: 'bg-[var(--agq-gold)]',
  },
  NEW_YORK: {
    titleAr: 'جلسة نيويورك',
    titleEn: 'New York Session',
    shortTag: 'NY',
    icon: Building2,
    badgeClass: 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]',
    barColor: 'bg-[var(--agq-bull)]',
  },
  TOKYO: {
    titleAr: 'جلسة آسيا · طوكيو',
    titleEn: 'Asia · Tokyo Session',
    shortTag: 'ASIA',
    icon: Sunrise,
    badgeClass: 'border-[var(--agq-info)]/35 bg-[var(--agq-info)]/12 text-[var(--agq-info)]',
    barColor: 'bg-[var(--agq-info)]',
  },
  SYDNEY: {
    titleAr: 'جلسة سيدني',
    titleEn: 'Sydney Session',
    shortTag: 'SYD',
    icon: Waves,
    badgeClass: 'border-[var(--agq-info)]/35 bg-[var(--agq-info)]/12 text-[var(--agq-info)]',
    barColor: 'bg-[var(--agq-info)]',
  },
  CLOSED: {
    titleAr: 'سوق الفوركس مغلق',
    titleEn: 'Forex Market Closed',
    shortTag: 'OFF',
    icon: Moon,
    badgeClass: 'border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] text-[var(--agq-muted)]',
    barColor: 'bg-[var(--agq-muted)]',
  },
};

interface ForexSessionBadgeProps {
  lang: Language;
}

export function ForexSessionBadge({ lang }: ForexSessionBadgeProps) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState<Date>(() => new Date());
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const state = computeForexClockState(now);
  const meta = SESSION_META[state.primary];
  const Icon = meta.icon;
  const hh = String(state.utcHours).padStart(2, '0');
  const mm = String(state.utcMinutes).padStart(2, '0');
  const nowPct = (state.utcFraction / 24) * 100;

  return (
    <div ref={containerRef} className="relative inline-flex items-center shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={lang === 'ar' ? meta.titleAr : meta.titleEn}
        title={`${lang === 'ar' ? meta.titleAr : meta.titleEn} · ${hh}:${mm} UTC`}
        className={`relative inline-flex h-6 items-center gap-1 rounded-md px-1.5 font-mono text-[10px] font-bold tracking-[0.03em] transition-colors before:absolute before:-inset-2 before:content-[''] sm:before:hidden cursor-pointer ${
          open
            ? meta.badgeClass
            : state.primary === 'OVERLAP' || state.primary === 'LONDON'
              ? 'text-[var(--agq-gold)] hover:bg-[var(--agq-gold-soft)]'
              : state.primary === 'NEW_YORK'
                ? 'text-[var(--agq-bull)] hover:bg-[var(--agq-bull-soft)]'
                : state.primary === 'CLOSED'
                  ? 'text-[var(--agq-muted)] hover:bg-[var(--agq-surface)]'
                  : 'text-[var(--agq-info)] hover:bg-[var(--agq-info-soft)]'
        }`}
      >
        <Icon className="h-3 w-3 stroke-[2.1] shrink-0" />
        <span className="hidden sm:inline whitespace-nowrap">{meta.shortTag}</span>
      </button>

      {open && (
        <div
          dir={lang === 'ar' ? 'rtl' : 'ltr'}
          className="fixed top-[calc(env(safe-area-inset-top)+3.35rem)] left-1/2 -translate-x-1/2 z-50 w-[268px] rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)]/98 p-3 shadow-2xl backdrop-blur-md md:top-[calc(env(safe-area-inset-top)+3.75rem)]"
        >
          {/* Current Session Header */}
          <div className="flex items-center justify-between gap-2 border-b border-[var(--agq-border)] pb-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${meta.badgeClass}`}>
                <Icon className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0 leading-tight">
                <div className="truncate text-[11.5px] font-bold text-[var(--agq-ink)]">
                  {lang === 'ar' ? meta.titleAr : meta.titleEn}
                </div>
                <div className="mt-0.5 flex items-center gap-1 font-mono text-[10px] text-[var(--agq-muted)] tabular-nums" dir="ltr">
                  <Clock className="h-2.5 w-2.5 shrink-0" />
                  <span>{hh}:{mm} UTC</span>
                </div>
              </div>
            </div>
            <span className={`shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${meta.badgeClass}`} dir="ltr">
              {meta.shortTag}
            </span>
          </div>

          {/* 24h UTC Global Forex Session Map */}
          <div className="mt-2.5 flex flex-col gap-1.5" dir="ltr">
            {SESSION_WINDOWS.map((w) => {
              const isActive = state.isMarketOpen && state.activeIds.has(w.id);
              const isPeak = isActive && (w.id === 'LONDON' || w.id === 'NEW_YORK') && state.primary === 'OVERLAP';
              return (
                <div key={w.id} className="flex items-center gap-2">
                  <span
                    className={`w-[50px] shrink-0 text-[10px] font-semibold ${
                      isActive ? 'text-[var(--agq-ink)]' : 'text-[var(--agq-muted)]'
                    }`}
                  >
                    {lang === 'ar' ? w.labelAr : w.labelEn}
                  </span>
                  <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-[var(--agq-surface)]">
                    {w.segments.map(([s, e]) => (
                      <span
                        key={`${w.id}-${s}`}
                        className={`absolute inset-y-0 rounded-full transition-colors ${
                          isPeak
                            ? 'bg-[var(--agq-gold)]'
                            : isActive
                              ? w.id === 'NEW_YORK'
                                ? 'bg-[var(--agq-bull)]'
                                : w.id === 'LONDON'
                                  ? 'bg-[var(--agq-gold)]'
                                  : 'bg-[var(--agq-info)]'
                              : 'bg-[var(--agq-border-strong)]/60'
                        }`}
                        style={{
                          left: `${(s / 24) * 100}%`,
                          width: `${((e - s) / 24) * 100}%`,
                        }}
                      />
                    ))}
                    <span
                      className="absolute inset-y-[-1px] w-[1.5px] bg-[var(--agq-ink)] shadow-xs"
                      style={{ left: `${nowPct}%` }}
                    />
                  </div>
                  <span className="w-[34px] shrink-0 text-end font-mono text-[9px] text-[var(--agq-muted)] tabular-nums">
                    {String(w.startHour).padStart(2, '0')}–{String(w.endHour).padStart(2, '0')}
                  </span>
                </div>
              );
            })}
            <div className="mt-0.5 flex items-center justify-between ps-[58px] pe-[42px] font-mono text-[8.5px] text-[var(--agq-subtle)] tabular-nums">
              <span>00</span>
              <span>06</span>
              <span>12</span>
              <span>18</span>
              <span>24</span>
            </div>
          </div>

          {/* Next Transition Countdown */}
          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/75 px-2.5 py-1.5 text-[10.5px]">
            <span className="truncate text-[var(--agq-muted)]">
              {lang === 'ar' ? state.nextLabelAr : state.nextLabelEn}
            </span>
            <span className="shrink-0 font-mono font-bold text-[var(--agq-gold)] tabular-nums">
              {lang === 'ar' ? state.countdownAr : state.countdownEn}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
