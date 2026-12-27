import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Crosshair,
  Scale,
  ShieldAlert,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { formatPrice, formatTimestamp } from '../quant/format';
import type { ResolvedTradeOutcome } from '../quant/tradeMap';
import type { BacktestTrade, Language, QuantSignal, Timeframe, TrapPattern } from '../quant/types';

interface SignalInsightCardProps {
  signal: QuantSignal;
  trade: BacktestTrade | null;
  outcome?: ResolvedTradeOutcome | null;
  interval: Timeframe;
  lang: Language;
  riskUsd: number;
  engineMode: 'IFCA' | 'BASELINE';
  onClose: () => void;
  onOpenDesk?: () => void;
}

function getPatternIcon(pattern: TrapPattern) {
  if (pattern.startsWith('JUDAS_SWING')) return Zap;
  if (pattern.startsWith('TURTLE_SOUP') || pattern.startsWith('STOP_HUNT')) return Crosshair;
  if (pattern.startsWith('RSI_DIVERGENCE')) return Activity;
  return ArrowUpRight;
}

function getTradeStatusMeta(
  trade: BacktestTrade | null,
  outcome: ResolvedTradeOutcome | null | undefined,
  lang: Language,
) {
  const exitReason = outcome ? outcome.exitReason : trade?.exitReason ?? 'OPEN';
  const netR = outcome ? outcome.netR : trade?.netR ?? 0;

  if (exitReason === 'OPEN') {
    const rText = `${netR >= 0 ? '+' : ''}${netR.toFixed(2)}R`;
    return {
      label: lang === 'ar' ? `مفتوحة · LIVE ${rText}` : `OPEN · LIVE ${rText}`,
      cls:
        netR > 0
          ? 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
          : netR < 0
            ? 'border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]'
            : 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]',
    };
  }
  switch (exitReason) {
    case 'TP':
    case 'TP1+TP':
      return {
        label: lang === 'ar' ? `هدف TP · +${netR.toFixed(2)}R` : `TP HIT · +${netR.toFixed(2)}R`,
        cls: 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]',
      };
    case 'TP1+TO':
    case 'TP1+BE':
      return {
        label:
          netR >= 0
            ? `${exitReason} · +${netR.toFixed(2)}R`
            : `${exitReason} · ${netR.toFixed(2)}R`,
        cls:
          netR >= 0
            ? 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
            : 'border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] text-[var(--agq-muted)]',
      };
    case 'SL':
      return {
        label: lang === 'ar' ? `وقف SL · ${netR.toFixed(2)}R` : `STOPPED · ${netR.toFixed(2)}R`,
        cls: 'border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]',
      };
    case 'BE':
      return {
        label: lang === 'ar' ? `تعادل BE · ${netR.toFixed(2)}R` : `BREAKEVEN · ${netR.toFixed(2)}R`,
        cls: 'border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] text-[var(--agq-muted)]',
      };
    default:
      return {
        label: lang === 'ar' ? `انتهاء وقت · ${netR.toFixed(2)}R` : `TIMEOUT · ${netR.toFixed(2)}R`,
        cls: 'border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] text-[var(--agq-muted)]',
      };
  }
}

function buildNarrative(signal: QuantSignal, lang: Language): string {
  const isShort = signal.direction === 'TOP_SHORT';
  const rng = Math.round(signal.rangePositionPct);
  const zoneAr =
    rng >= 66 ? 'أعلى النطاق (منطقة بيع ممتازة)' : rng <= 34 ? 'أسفل النطاق (منطقة شراء ممتازة)' : 'وسط النطاق (منطقة رمادية خطرة)';
  const zoneEn =
    rng >= 66 ? 'upper range (premium zone)' : rng <= 34 ? 'lower range (discount zone)' : 'mid-range (ambiguous zone)';

  const mtfAr =
    signal.mtfScore >= 15
      ? 'مع توافق قوي من الإطارات الأكبر'
      : signal.mtfScore < 0
        ? 'مع معارضة من اتجاه الإطار الأكبر'
        : 'مع حياد في الإطارات الأكبر';
  const mtfEn =
    signal.mtfScore >= 15
      ? 'aligned with higher timeframes'
      : signal.mtfScore < 0
        ? 'against higher-timeframe flow'
        : 'neutral on higher timeframes';

  if (lang === 'ar') {
    const action = isShort ? 'بيع انعكاسي من قمة' : 'شراء انعكاسي من قاع';
    const ifcaLine = signal.ifca
      ? signal.ifca.verdict === 'COLLAPSE_CONVICTION'
        ? ` وأجازتها محكمة IFCA بقناعة كاملة (${signal.ifca.sizeMultiplier.toFixed(2)}×).`
        : signal.ifca.verdict === 'CONDITIONAL_STRIKE'
          ? ` وأجازتها محكمة IFCA بحجم مخفّف (${signal.ifca.sizeMultiplier.toFixed(2)}×) للحذر.`
          : ` لكن محكمة IFCA رفضت تنفيذها لحماية الحساب.`
      : '.';
    return `التقط المحرك إشارة ${action} (${signal.patternLabelAr}) عند ${rng}% من النطاق — ${zoneAr} — ${mtfAr}، بزخم Z-Score مقداره ${signal.zScore >= 0 ? '+' : ''}${signal.zScore.toFixed(2)} وRSI عند ${signal.rsiAtSignal.toFixed(1)}${ifcaLine}`;
  }

  const action = isShort ? 'short reversal' : 'long reversal';
  const ifcaLine = signal.ifca
    ? signal.ifca.verdict === 'COLLAPSE_CONVICTION'
      ? ` Approved with full IFCA conviction (${signal.ifca.sizeMultiplier.toFixed(2)}×).`
      : signal.ifca.verdict === 'CONDITIONAL_STRIKE'
        ? ` Approved conditionally at scaled size (${signal.ifca.sizeMultiplier.toFixed(2)}×).`
        : ` Rejected by the IFCA Proof Court to protect capital.`
    : '.';
  return `Detected a ${action} (${signal.patternLabelEn}) at ${rng}% of the dealing range — ${zoneEn} — ${mtfEn}, Z-Score ${signal.zScore >= 0 ? '+' : ''}${signal.zScore.toFixed(2)}, RSI ${signal.rsiAtSignal.toFixed(1)}.${ifcaLine}`;
}

export function SignalInsightCard({
  signal,
  trade,
  outcome = null,
  interval,
  lang,
  riskUsd,
  engineMode,
  onClose,
  onOpenDesk,
}: SignalInsightCardProps) {
  const isAr = lang === 'ar';
  const isShort = signal.direction === 'TOP_SHORT';
  const PatternIcon =
    signal.pattern.startsWith('WYCKOFF')
      ? isShort
        ? ArrowDownRight
        : ArrowUpRight
      : getPatternIcon(signal.pattern);
  const status = getTradeStatusMeta(trade, outcome, lang);
  const ifca = signal.ifca ?? null;
  const ifcaMult = engineMode === 'IFCA' && ifca && ifca.sizeMultiplier > 0 ? ifca.sizeMultiplier : 1;
  const actualRisk = Math.max(1, riskUsd * ifcaMult);
  const activeFactors = signal.factors.filter((f) => f.active);

  const prosPct = ifca ? Math.max(5, Math.min(95, ifca.prosecutorScore)) : signal.posterior;
  const defPct = ifca ? Math.max(5, Math.min(95, ifca.defenderScore)) : 100 - signal.posterior;
  const courtTotal = Math.max(1, prosPct + defPct);

  const verdictLabel = !ifca
    ? ''
    : ifca.verdict === 'COLLAPSE_CONVICTION'
      ? isAr ? 'قناعة كاملة' : 'Full Conviction'
      : ifca.verdict === 'CONDITIONAL_STRIKE'
        ? isAr ? 'دخول مشروط' : 'Conditional'
        : ifca.verdict === 'SCAR_VETO'
          ? isAr ? 'رفض (ندبة فخ)' : 'Trap Scar Veto'
          : isAr ? 'مرفوضة (صمد المدافع)' : 'Rejected (Held)';

  const VerdictIcon = !ifca
    ? Scale
    : ifca.verdict === 'COLLAPSE_CONVICTION'
      ? ShieldCheck
      : ifca.verdict === 'CONDITIONAL_STRIKE'
        ? CheckCircle2
        : ifca.verdict === 'SCAR_VETO'
          ? XCircle
          : ShieldAlert;

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      role="dialog"
      aria-label={isAr ? 'شرح الإشارة' : 'Signal Explanation'}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="pointer-events-auto absolute inset-x-2 bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-50 sm:inset-x-auto sm:bottom-auto sm:top-12 sm:end-3 sm:w-[372px] max-h-[70dvh] sm:max-h-[72vh] overflow-y-auto overscroll-contain rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)]/96 p-3.5 text-[var(--agq-ink)] shadow-2xl backdrop-blur-md"
    >
      {/* Top Header */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border shadow-sm ${
              isShort
                ? 'border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]'
                : 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
            }`}
          >
            <PatternIcon className="h-5 w-5" strokeWidth={2.25} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-extrabold tracking-tight">
                {isShort ? (
                  <TrendingDown className="h-3.5 w-3.5 text-[var(--agq-bear)]" />
                ) : (
                  <TrendingUp className="h-3.5 w-3.5 text-[var(--agq-bull)]" />
                )}
                <span>{isShort ? (isAr ? 'بيع · قمة' : 'SHORT · TOP') : isAr ? 'شراء · قاع' : 'LONG · BOTTOM'}</span>
              </span>
              <span className="rounded-md border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--agq-gold)]">
                {signal.grade}
              </span>
              <span className={`rounded-md border px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${status.cls}`}>
                {status.label}
              </span>
            </div>
            <div className="mt-0.5 truncate text-[12px] font-bold text-[var(--agq-ink)]">
              {isAr ? signal.patternLabelAr : signal.patternLabelEn}
            </div>
            <div className="font-mono text-[10px] text-[var(--agq-muted)] tabular-nums" dir="ltr">
              {signal.symbol} · {interval.toUpperCase()} · {formatTimestamp(signal.time, interval, lang)}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label={isAr ? 'إغلاق' : 'Close'}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--agq-border)] bg-[var(--agq-surface)] text-[var(--agq-muted)] transition-colors hover:border-[var(--agq-gold)] hover:text-[var(--agq-ink)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Executive Plain-Language Narrative */}
      <p className="mt-2.5 rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/75 px-3 py-2 text-[11.5px] leading-relaxed text-[var(--agq-ink)]">
        {buildNarrative(signal, lang)}
      </p>

      {/* Execution Levels Grid */}
      <div className="mt-2.5 grid grid-cols-4 gap-1.5 font-mono tabular-nums" dir="ltr">
        <div className="rounded-lg border border-[var(--agq-border)] bg-[var(--agq-surface)] px-2 py-1.5 text-center">
          <div className="text-[9px] text-[var(--agq-muted)]">{isAr ? 'الدخول' : 'ENTRY'}</div>
          <div className="text-[10.5px] font-bold text-[var(--agq-ink)]">
            {formatPrice(signal.entry, signal.symbol)}
          </div>
        </div>
        <div className="rounded-lg border border-[var(--agq-bear-border)]/70 bg-[var(--agq-bear-soft)]/60 px-2 py-1.5 text-center">
          <div className="text-[9px] text-[var(--agq-bear)]">SL −${Math.round(actualRisk)}</div>
          <div className="text-[10.5px] font-bold text-[var(--agq-bear)]">
            {formatPrice(signal.stopLoss, signal.symbol)}
          </div>
        </div>
        <div className="rounded-lg border border-[var(--agq-bull-border)]/70 bg-[var(--agq-bull-soft)]/60 px-2 py-1.5 text-center">
          <div className="text-[9px] text-[var(--agq-bull)]">TP1 1:{signal.rr1.toFixed(1)}</div>
          <div className="text-[10.5px] font-bold text-[var(--agq-bull)]">
            {formatPrice(signal.tp1, signal.symbol)}
          </div>
        </div>
        <div className="rounded-lg border border-[var(--agq-bull-border)]/70 bg-[var(--agq-bull-soft)]/60 px-2 py-1.5 text-center">
          <div className="text-[9px] text-[var(--agq-bull)]">TP2 1:{signal.rr2.toFixed(1)}</div>
          <div className="text-[10.5px] font-bold text-[var(--agq-bull)]">
            {formatPrice(signal.tp2, signal.symbol)}
          </div>
        </div>
      </div>

      {/* IFCA Adversarial Proof Court Summary */}
      {ifca && (
        <div className="mt-2.5 rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)]/70 p-2.5">
          <div className="flex items-center justify-between gap-2 text-[10.5px] font-bold">
            <span className="inline-flex items-center gap-1.5">
              <VerdictIcon
                className={`h-3.5 w-3.5 ${
                  ifca.sizeMultiplier > 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                }`}
              />
              <span>IFCA · {verdictLabel}</span>
            </span>
            <span className="font-mono text-[10px] tabular-nums text-[var(--agq-gold)]">
              {ifca.sizeMultiplier > 0 ? `${ifca.sizeMultiplier.toFixed(2)}×` : '0×'} ·{' '}
              {ifca.margin >= 0 ? `+${ifca.margin.toFixed(0)}` : ifca.margin.toFixed(0)}
            </span>
          </div>

          <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--agq-border)]" dir="ltr">
            <div
              className="h-full bg-[var(--agq-bull)]"
              style={{ width: `${(prosPct / courtTotal) * 100}%` }}
            />
            <div
              className="h-full bg-[var(--agq-bear)]"
              style={{ width: `${(defPct / courtTotal) * 100}%` }}
            />
          </div>

          <div className="mt-1.5 grid grid-cols-2 gap-2 text-[10px] leading-snug">
            <div>
              <span className="font-bold text-[var(--agq-bull)]">
                {isAr ? `المدّعي (${ifca.prosecutorScore.toFixed(0)}):` : `Proof (${ifca.prosecutorScore.toFixed(0)}):`}
              </span>{' '}
              <span className="text-[var(--agq-muted)]">{isAr ? ifca.leadingProofAr : ifca.leadingProofEn}</span>
            </div>
            <div>
              <span className="font-bold text-[var(--agq-bear)]">
                {isAr ? `المدافع (${ifca.defenderScore.toFixed(0)}):` : `Defense (${ifca.defenderScore.toFixed(0)}):`}
              </span>{' '}
              <span className="text-[var(--agq-muted)]">{isAr ? ifca.leadingDefenseAr : ifca.leadingDefenseEn}</span>
            </div>
          </div>
        </div>
      )}

      {/* Key Metrics Strip */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 font-mono text-[9.5px] tabular-nums">
        <span className="rounded-md border border-[var(--agq-border)] bg-[var(--agq-surface)] px-2 py-0.5 text-[var(--agq-muted)]">
          {isAr ? 'الاحتمال' : 'Prob'}: <strong className="text-[var(--agq-ink)]">{signal.posterior.toFixed(0)}%</strong>
        </span>
        <span className="rounded-md border border-[var(--agq-border)] bg-[var(--agq-surface)] px-2 py-0.5 text-[var(--agq-muted)]">
          {isAr ? 'النطاق' : 'Range'}: <strong className="text-[var(--agq-ink)]">{signal.rangePositionPct.toFixed(0)}%</strong>
        </span>
        <span className="rounded-md border border-[var(--agq-border)] bg-[var(--agq-surface)] px-2 py-0.5 text-[var(--agq-muted)]">
          Z: <strong className="text-[var(--agq-ink)]">{signal.zScore >= 0 ? '+' : ''}{signal.zScore.toFixed(2)}</strong>
        </span>
        <span className="rounded-md border border-[var(--agq-border)] bg-[var(--agq-surface)] px-2 py-0.5 text-[var(--agq-muted)]">
          MTF: <strong className="text-[var(--agq-ink)]">{signal.mtfScore >= 0 ? '+' : ''}{signal.mtfScore}</strong>
        </span>
        <span className="rounded-md border border-[var(--agq-border)] bg-[var(--agq-surface)] px-2 py-0.5 text-[var(--agq-muted)]">
          {isAr ? 'الحجم' : 'Vol'}: <strong className="text-[var(--agq-ink)]">{signal.volRatioAtSignal.toFixed(2)}×</strong>
        </span>
      </div>

      {/* Active Evidence Factors */}
      {activeFactors.length > 0 && (
        <div className="mt-2.5">
          <div className="mb-1 text-[10px] font-bold text-[var(--agq-muted)]">
            {isAr ? `الأدلة النشطة (${activeFactors.length}/${signal.maxConfluences})` : `Active Evidence (${activeFactors.length}/${signal.maxConfluences})`}
          </div>
          <div className="flex flex-col gap-1">
            {activeFactors.map((f) => (
              <div
                key={f.key}
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--agq-border)] bg-[var(--agq-surface)]/55 px-2.5 py-1 text-[10.5px]"
              >
                <span className="truncate text-[var(--agq-ink)]">{isAr ? f.detailAr : f.detailEn}</span>
                <span
                  dir="ltr"
                  className={`shrink-0 font-mono text-[9.5px] font-bold tabular-nums ${
                    f.logOddsDelta >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                  }`}
                >
                  {f.logOddsDelta >= 0 ? '+' : ''}
                  {f.logOddsDelta.toFixed(2)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Footer Actions */}
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--agq-border)] pt-2.5">
        {outcome?.isClosed || (trade && trade.exitReason !== 'OPEN') ? (
          <span className="font-mono text-[10px] text-[var(--agq-muted)] tabular-nums">
            {isAr
              ? `أُغلقت بعد ${outcome?.barsHeld ?? trade?.barsHeld ?? 0} شمعة${outcome && !outcome.inBacktest ? ' (مسار الإشارة)' : ''}`
              : `Closed after ${outcome?.barsHeld ?? trade?.barsHeld ?? 0} bars${outcome && !outcome.inBacktest ? ' (signal path)' : ''}`}
          </span>
        ) : (
          <span className="font-mono text-[10px] text-[var(--agq-bull)]">
            {isAr ? 'إشارة نشطة مفتوحة حالياً' : 'Currently live on chart'}
          </span>
        )}
        <div className="flex items-center gap-1.5">
          {onOpenDesk && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenDesk();
              }}
              className="rounded-lg border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] px-2.5 py-1 text-[10.5px] font-bold text-[var(--agq-gold)] transition-colors hover:bg-[var(--agq-gold)] hover:text-white cursor-pointer"
            >
              {isAr ? 'التفاصيل الكاملة' : 'Full Analysis'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
