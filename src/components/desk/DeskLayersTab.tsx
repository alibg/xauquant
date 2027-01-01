import {
  Activity,
  BarChart3,
  Clock,
  Crosshair,
  Layers,
  Radar,
  Shapes,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type { Language } from '../../quant/types';
import type { ChartOverlays } from '../TradingChart';
import { SwitchKnob } from './DeskPrimitives';

interface DeskLayersTabProps {
  overlays: ChartOverlays;
  onToggleOverlay: (key: keyof ChartOverlays) => void;
  onApplyOverlayPreset?: (next: ChartOverlays) => void;
  lang: Language;
}

type OverlayItem = {
  key: keyof ChartOverlays;
  ar: string;
  en: string;
  descAr: string;
  descEn: string;
  icon: typeof Layers;
  accent: 'gold' | 'bull' | 'info';
  group: 'structure' | 'flow';
};

export function DeskLayersTab({
  overlays,
  onToggleOverlay,
  onApplyOverlayPreset,
  lang,
}: DeskLayersTabProps) {
  const isAr = lang === 'ar';

  const overlayRows: OverlayItem[] = [
    {
      key: 'zones',
      ar: 'مناطق OB و FVG وهيكل السوق',
      en: 'OB / FVG & CHoCH/BOS',
      descAr: 'الأوردر بلوك والفجوات وكسور الهيكل',
      descEn: 'Core order blocks, gaps & breaks',
      icon: Shapes,
      accent: 'bull',
      group: 'structure',
    },
    {
      key: 'smcFull',
      ar: 'منظومة SMC/ICT الكاملة',
      en: 'Full SMC/ICT Suite',
      descAr: 'بريكر بلوك وسيولة BSL/SSL/EQH/EQL',
      descEn: 'Breakers, liquidity pools & labels',
      icon: Sparkles,
      accent: 'gold',
      group: 'structure',
    },
    {
      key: 'ote',
      ar: 'نطاق التسعير و OTE',
      en: 'Dealing Range & OTE',
      descAr: 'العرض والطلب والتوازن 50% و0.705',
      descEn: 'Premium/discount, EQ 50% & 0.705',
      icon: Crosshair,
      accent: 'gold',
      group: 'structure',
    },
    {
      key: 'signals',
      ar: 'إشارات القمم والقيعان والأهداف',
      en: 'Signals & Entry/SL/TP',
      descAr: 'أيقونات الصفقات ومستويات التنفيذ',
      descEn: 'Signal badges & execution levels',
      icon: Radar,
      accent: 'bull',
      group: 'structure',
    },
    {
      key: 'ema',
      ar: 'المتوسطات المتحركة (EMA)',
      en: 'Moving Averages (EMA)',
      descAr: 'خطوط 21 / 50 / 200 لتأكيد الاتجاه',
      descEn: 'EMA 21 / 50 / 200 trend ribbon',
      icon: TrendingUp,
      accent: 'info',
      group: 'flow',
    },
    {
      key: 'sessions',
      ar: 'جلسات التداول (Killzones)',
      en: 'Session Killzones',
      descAr: 'آسيا ولندن ونيويورك وقمة وقاع آسيا',
      descEn: 'Asia, London, NY & ASH/ASL',
      icon: Clock,
      accent: 'info',
      group: 'flow',
    },
    {
      key: 'cvd',
      ar: 'أعمدة الدلتا (CVD)',
      en: 'Delta Volume Histogram',
      descAr: 'ضغط الشراء والبيع الصافي أسفل السعر',
      descEn: 'Net buy/sell delta histogram',
      icon: BarChart3,
      accent: 'bull',
      group: 'flow',
    },
    {
      key: 'volumeProfile',
      ar: 'البروفايل الحجمي الجانبي',
      en: 'Horizontal Volume Profile',
      descAr: 'توزيع السيولة حسب مستويات السعر',
      descEn: 'Volume distribution by price',
      icon: Activity,
      accent: 'info',
      group: 'flow',
    },
    {
      key: 'radarArcs',
      ar: 'أقواس الرادار المرجعية',
      en: 'Concentric Radar Arcs',
      descAr: 'دوائر تركيز خفيفة خلف الإشارة',
      descEn: 'Subtle arcs around active setup',
      icon: Layers,
      accent: 'gold',
      group: 'flow',
    },
    {
      key: 'sniper',
      ar: 'أيقونة القنص المتحركة (60/30)',
      en: 'Live Sniper Reticle (60/30)',
      descAr: 'مؤشر قنص يمسح آخر 60 شمعة صغيرة أو 30 كبيرة',
      descEn: 'Animated reticle scanning last 60/30 bars',
      icon: Crosshair,
      accent: 'gold',
      group: 'flow',
    },
  ];

  const structureOverlays = overlayRows.filter((r) => r.group === 'structure');
  const flowOverlays = overlayRows.filter((r) => r.group === 'flow');
  const activeOverlayCount = overlayRows.reduce((acc, r) => acc + (overlays[r.key] ? 1 : 0), 0);

  const presets: Array<{ id: string; label: string; preset: ChartOverlays }> = [
    {
      id: 'core',
      label: isAr ? 'نظيف' : 'Clean',
      preset: {
        zones: true,
        smcFull: false,
        ote: false,
        signals: true,
        ema: true,
        sessions: false,
        cvd: false,
        volumeProfile: false,
        radarArcs: false,
        sniper: true,
      },
    },
    {
      id: 'smc',
      label: 'SMC',
      preset: {
        zones: true,
        smcFull: true,
        ote: true,
        signals: true,
        ema: false,
        sessions: true,
        cvd: false,
        volumeProfile: true,
        radarArcs: false,
        sniper: true,
      },
    },
    {
      id: 'full',
      label: isAr ? 'الكل (10)' : 'Full (10)',
      preset: {
        zones: true,
        smcFull: true,
        ote: true,
        signals: true,
        ema: true,
        sessions: true,
        cvd: true,
        volumeProfile: true,
        radarArcs: true,
        sniper: true,
      },
    },
  ];

  const renderGroupCard = (title: string, items: OverlayItem[], rightLabel?: string) => (
    <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--agq-border)] px-4 py-3">
        <h3 className="text-[12.5px] font-extrabold text-[var(--agq-ink)]">{title}</h3>
        {rightLabel && (
          <span className="font-mono text-[11px] font-extrabold tabular-nums text-[var(--agq-gold)]">
            {rightLabel}
          </span>
        )}
      </div>
      <div className="divide-y divide-[var(--agq-border)]">
        {items.map((row) => {
          const Icon = row.icon;
          const on = overlays[row.key];
          const iconTone = !on
            ? 'text-[var(--agq-subtle)]'
            : row.accent === 'bull'
              ? 'text-[var(--agq-bull)]'
              : row.accent === 'info'
                ? 'text-[var(--agq-info)]'
                : 'text-[var(--agq-gold)]';
          return (
            <button
              key={row.key}
              type="button"
              onClick={() => onToggleOverlay(row.key)}
              className={`flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer ${
                on ? '' : 'opacity-70 hover:opacity-100'
              }`}
            >
              <div className="flex min-w-0 items-center gap-3">
                <Icon className={`h-4 w-4 shrink-0 ${iconTone}`} />
                <div className="flex min-w-0 flex-col">
                  <span className="truncate text-[12px] font-bold text-[var(--agq-ink)]">
                    {isAr ? row.ar : row.en}
                  </span>
                  <span className="mt-0.5 truncate text-[10.5px] text-[var(--agq-muted)]">
                    {isAr ? row.descAr : row.descEn}
                  </span>
                </div>
              </div>
              <SwitchKnob on={on} />
            </button>
          );
        })}
      </div>
    </section>
  );

  return (
    <div className="flex flex-col gap-4">
      {onApplyOverlayPreset && (
        <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-surface)] p-1">
          {presets.map((p) => {
            const isMatch = (Object.keys(p.preset) as Array<keyof ChartOverlays>).every(
              (k) => overlays[k] === p.preset[k],
            );
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onApplyOverlayPreset(p.preset)}
                className={`h-9 rounded-lg px-2 text-[11.5px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                  isMatch
                    ? 'bg-[var(--agq-ink)] text-[var(--agq-card)] shadow-sm'
                    : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      )}

      {renderGroupCard(
        isAr ? 'الهيكل والإشارات' : 'Structure & Signals',
        structureOverlays,
        `${activeOverlayCount}/${overlayRows.length}`,
      )}
      {renderGroupCard(isAr ? 'المؤشرات والتدفق' : 'Indicators & Flow', flowOverlays)}
    </div>
  );
}
