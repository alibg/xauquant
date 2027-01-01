import type { MacroPayload } from '../../../shared/macroData';
import type { Language } from '../../quant/types';

interface MacroIntelCardProps {
  macro: MacroPayload | null;
  lang: Language;
}

export function MacroIntelCard({ macro, lang }: MacroIntelCardProps) {
  const isAr = lang === 'ar';

  if (!macro || !macro.available) {
    return (
      <section className="rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] px-4 py-5 text-center shadow-sm">
        <div className="text-[12.5px] font-bold text-[var(--agq-ink)]">
          {isAr ? 'الماكرو وتمركز المؤسسات' : 'Macro & COMEX COT'}
        </div>
        <p className="mt-1 text-[11px] text-[var(--agq-muted)]">
          {isAr ? 'جاري جلب بيانات CFTC COT و DXY و US10Y…' : 'Loading CFTC COT, DXY & US10Y…'}
        </p>
      </section>
    );
  }

  const isBull = macro.macroScore >= 16;
  const isBear = macro.macroScore <= -16;

  const headerCls = isBull
    ? 'bg-[var(--agq-bull-soft)] text-[var(--agq-bull)] border-[var(--agq-bull-border)]'
    : isBear
      ? 'bg-[var(--agq-bear-soft)] text-[var(--agq-bear)] border-[var(--agq-bear-border)]'
      : 'bg-[var(--agq-surface)] text-[var(--agq-ink)] border-[var(--agq-border)]';

  const scoreLabel =
    macro.bias === 'STRONG_TAILWIND'
      ? isAr ? 'دعم قوي للذهب' : 'Strong Tailwind'
      : macro.bias === 'TAILWIND'
        ? isAr ? 'دعم للذهب' : 'Tailwind'
        : macro.bias === 'STRONG_HEADWIND'
          ? isAr ? 'ضغط قوي على الذهب' : 'Strong Headwind'
          : macro.bias === 'HEADWIND'
            ? isAr ? 'ضغط على الذهب' : 'Headwind'
            : isAr ? 'محايد' : 'Neutral';

  const formatSigned = (n: number, suffix = '') => `${n >= 0 ? '+' : ''}${n}${suffix}`;

  return (
    <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
      {/* Bold Macro Bias Header */}
      <div className={`flex items-center justify-between gap-2 border-b px-4 py-3 ${headerCls}`}>
        <div>
          <div className="text-[10px] font-semibold opacity-80">
            {isAr ? 'الماكرو وتمركز المؤسسات' : 'Macro & COMEX COT'}
          </div>
          <div className="text-[13px] font-extrabold">{scoreLabel}</div>
        </div>
        <span className="font-mono text-[20px] font-extrabold leading-none tabular-nums" dir="ltr">
          {formatSigned(macro.macroScore)}
        </span>
      </div>

      {/* Large DXY & US10Y KPI Split */}
      <div className="grid grid-cols-2 divide-x divide-[var(--agq-border)] border-b border-[var(--agq-border)]" dir="ltr">
        <div className="px-4 py-3.5">
          <div className="flex items-center justify-between text-[10.5px] font-bold text-[var(--agq-muted)]">
            <span>DXY</span>
            <span className={macro.dxy && macro.dxy.change1dPct > 0 ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-bull)]'}>
              {macro.dxy ? formatSigned(macro.dxy.change1dPct, '%') : '—'}
            </span>
          </div>
          <div className="mt-1 font-mono text-[19px] font-extrabold leading-none tabular-nums text-[var(--agq-ink)]">
            {macro.dxy ? macro.dxy.value.toFixed(2) : '—'}
          </div>
        </div>

        <div className="px-4 py-3.5">
          <div className="flex items-center justify-between text-[10.5px] font-bold text-[var(--agq-muted)]">
            <span>US10Y</span>
            <span className={macro.us10y && macro.us10y.change1dPct > 0 ? 'text-[var(--agq-bear)]' : 'text-[var(--agq-bull)]'}>
              {macro.us10y ? formatSigned(macro.us10y.change1dPct, '%') : '—'}
            </span>
          </div>
          <div className="mt-1 font-mono text-[19px] font-extrabold leading-none tabular-nums text-[var(--agq-ink)]">
            {macro.us10y ? `${macro.us10y.value.toFixed(3)}%` : '—'}
          </div>
        </div>
      </div>

      {/* COT Positioning Bar */}
      {macro.cot && (
        <div className="border-b border-[var(--agq-border)] px-4 py-3.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-bold text-[var(--agq-ink)]">
              {isAr ? 'صناديق التحوط (COT)' : 'CFTC Managed Money'}
            </span>
            <span className="font-mono font-extrabold tabular-nums text-[var(--agq-ink)]" dir="ltr">
              {formatSigned(macro.cot.managedMoneyNet)} ({formatSigned(macro.cot.weekChangeNet)}w)
            </span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--agq-surface)]" dir="ltr">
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
          <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-[var(--agq-muted)] tabular-nums" dir="ltr">
            <span>Index {macro.cot.cotIndexPct}%</span>
            <span>{macro.cot.reportDate}</span>
          </div>
        </div>
      )}

      <p className="px-4 py-3 text-[11px] font-medium leading-relaxed text-[var(--agq-muted)]">
        {isAr ? macro.summaryAr : macro.summaryEn}
      </p>
    </section>
  );
}
