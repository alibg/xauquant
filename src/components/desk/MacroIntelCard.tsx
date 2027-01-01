import type { MacroPayload } from '../../../shared/macroData';
import type { Language } from '../../quant/types';
import { SectionLabel } from './DeskPrimitives';

interface MacroIntelCardProps {
  macro: MacroPayload | null;
  lang: Language;
}

export function MacroIntelCard({ macro, lang }: MacroIntelCardProps) {
  const isAr = lang === 'ar';

  if (!macro || !macro.available) {
    return (
      <section className="flex flex-col gap-2 border-t border-[var(--agq-border)] pt-3.5">
        <SectionLabel>{isAr ? 'الماكرو وتمركز المؤسسات (COMEX)' : 'Macro & COMEX Positioning'}</SectionLabel>
        <p className="rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/25 px-3 py-2.5 text-[10.5px] text-[var(--agq-muted)]">
          {isAr ? 'جاري جلب بيانات CFTC COT و DXY و US10Y…' : 'Loading CFTC COT, DXY & US10Y…'}
        </p>
      </section>
    );
  }

  const scoreTone =
    macro.macroScore >= 16
      ? 'text-[var(--agq-bull)]'
      : macro.macroScore <= -16
        ? 'text-[var(--agq-bear)]'
        : 'text-[var(--agq-gold)]';

  const scoreLabel =
    macro.bias === 'STRONG_TAILWIND'
      ? isAr ? 'دعم قوي' : 'Strong Tailwind'
      : macro.bias === 'TAILWIND'
        ? isAr ? 'دعم' : 'Tailwind'
        : macro.bias === 'STRONG_HEADWIND'
          ? isAr ? 'ضغط قوي' : 'Strong Headwind'
          : macro.bias === 'HEADWIND'
            ? isAr ? 'ضغط' : 'Headwind'
            : isAr ? 'محايد' : 'Neutral';

  const formatSigned = (n: number, suffix = '') => `${n >= 0 ? '+' : ''}${n}${suffix}`;

  return (
    <section className="flex flex-col gap-2 border-t border-[var(--agq-border)] pt-3.5">
      <div className="flex items-center justify-between gap-2">
        <SectionLabel>{isAr ? 'الماكرو وتمركز المؤسسات' : 'Macro & COMEX COT'}</SectionLabel>
        <span className={`font-mono text-[10.5px] font-bold tabular-nums ${scoreTone}`} dir="ltr">
          {scoreLabel} ({formatSigned(macro.macroScore)})
        </span>
      </div>

      <div className="overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/25">
        <div className="grid grid-cols-2 divide-x divide-[var(--agq-border)] border-b border-[var(--agq-border)]" dir="ltr">
          <div className="px-3 py-2">
            <div className="flex items-center justify-between text-[9.5px] text-[var(--agq-muted)]">
              <span>DXY</span>
              <span className={macro.dxy && macro.dxy.change1dPct > 0 ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-bull)]'}>
                {macro.dxy ? formatSigned(macro.dxy.change1dPct, '%') : '—'}
              </span>
            </div>
            <div className="mt-0.5 font-mono text-[12px] font-bold tabular-nums text-[var(--agq-ink)]">
              {macro.dxy ? macro.dxy.value.toFixed(2) : '—'}
            </div>
          </div>

          <div className="px-3 py-2">
            <div className="flex items-center justify-between text-[9.5px] text-[var(--agq-muted)]">
              <span>US10Y</span>
              <span className={macro.us10y && macro.us10y.change1dPct > 0 ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-bull)]'}>
                {macro.us10y ? formatSigned(macro.us10y.change1dPct, '%') : '—'}
              </span>
            </div>
            <div className="mt-0.5 font-mono text-[12px] font-bold tabular-nums text-[var(--agq-ink)]">
              {macro.us10y ? `${macro.us10y.value.toFixed(3)}%` : '—'}
            </div>
          </div>
        </div>

        {macro.cot && (
          <div className="flex flex-col gap-1.5 border-b border-[var(--agq-border)] px-3 py-2">
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-[var(--agq-muted)]">
                {isAr ? 'صناديق التحوط (CFTC COT)' : 'CFTC Managed Money'}
              </span>
              <span className="font-mono font-bold tabular-nums text-[var(--agq-ink)]" dir="ltr">
                {formatSigned(macro.cot.managedMoneyNet)} ({formatSigned(macro.cot.weekChangeNet)}w)
              </span>
            </div>
            <div className="flex items-center gap-2" dir="ltr">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--agq-surface)]">
                <div
                  className={`h-full rounded-full ${
                    macro.cot.cotIndexPct >= 85
                      ? 'bg-[var(--agq-bear)]'
                      : macro.cot.cotIndexPct <= 15
                        ? 'bg-[var(--agq-bull)]'
                        : 'bg-[var(--agq-gold)]'
                  }`}
                  style={{ width: `${Math.max(4, Math.min(100, macro.cot.cotIndexPct))}%` }}
                />
              </div>
              <span className="font-mono text-[9.5px] tabular-nums text-[var(--agq-muted)]">
                {macro.cot.cotIndexPct}% · {macro.cot.reportDate}
              </span>
            </div>
          </div>
        )}

        <p className="px-3 py-2 text-[10px] leading-relaxed text-[var(--agq-subtle)]">
          {isAr ? macro.summaryAr : macro.summaryEn}
        </p>
      </div>
    </section>
  );
}
