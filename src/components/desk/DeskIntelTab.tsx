import { ChevronDown, Radar, Scale, ShieldAlert, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Translations } from '../../i18n/translations';
import { formatPrice, formatTimestamp } from '../../quant/format';
import {
  detectInstitutionalManipulation,
  type ManipulationStatus,
} from '../../quant/manipulation';
import type {
  AnalysisSnapshot,
  Language,
  MarketRegime,
  MarketSymbol,
  QuantSignal,
} from '../../quant/types';
import type { UnifiedBrainSummary } from '../../quant/unifiedBrain';
import { REGIME_KEYS } from './DeskPrimitives';

interface DeskIntelTabProps {
  symbol: MarketSymbol;
  snapshot: AnalysisSnapshot | null;
  signal: QuantSignal | null;
  onSelectSignal: (sig: QuantSignal) => void;
  ifcaPersonalStats?: { scars: number; wins: number } | null;
  unifiedBrain?: UnifiedBrainSummary | null;
  t: Translations;
  lang: Language;
}

export function DeskIntelTab({
  symbol,
  snapshot,
  signal,
  onSelectSignal,
  ifcaPersonalStats = null,
  unifiedBrain = null,
  t,
  lang,
}: DeskIntelTabProps) {
  const isAr = lang === 'ar';
  const [openSection, setOpenSection] = useState<{
    manipulation: boolean;
    physics: boolean;
    cognitive: boolean;
    factors: boolean;
    regime: boolean;
    log: boolean;
  }>({
    manipulation: true,
    physics: false,
    cognitive: false,
    factors: false,
    regime: false,
    log: false,
  });

  const manipulationReport = useMemo(
    () => detectInstitutionalManipulation(snapshot, 10),
    [snapshot?.candles, snapshot?.swings, snapshot?.breaks, snapshot?.atr, snapshot?.rsi],
  );

  const manipStatusLabel = (status: ManipulationStatus): string => {
    switch (status) {
      case 'POTENTIAL_MANIPULATION':
        return isAr ? 'خداع محتمل' : 'Potential Manipulation';
      case 'DEVELOPING_TRAP':
        return isAr ? 'مصيدة قيد التشكل' : 'Developing Trap';
      case 'LIQUIDITY_SWEEP_DETECTED':
        return isAr ? 'سحب سيولة مرصود' : 'Liquidity Sweep Detected';
      case 'CONFIRMED_TRAP_PATTERN':
        return isAr ? 'نمط مصيدة مؤكد' : 'Confirmed Trap Pattern';
      case 'CONFIRMED_REVERSAL':
        return isAr ? 'انعكاس مؤكد' : 'Confirmed Reversal';
      case 'INVALIDATED_TRAP':
        return isAr ? 'مصيدة مُبطلة' : 'Invalidated Trap';
    }
  };

  const regimeLabel = (r: MarketRegime) =>
    r === 'BULLISH' ? t.regimeBullish : r === 'BEARISH' ? t.regimeBearish : t.regimeRanging;

  const isLong = signal ? signal.direction === 'BOTTOM_LONG' : true;
  const cs = signal?.crossScale ?? snapshot?.crossScaleLatest ?? null;
  const ws = unifiedBrain?.workspace ?? null;

  const actionLabelAr: Record<'ENTER' | 'REDUCE' | 'WAIT' | 'ABSTAIN', string> = {
    ENTER: 'دخول كامل',
    REDUCE: 'تخفيف حجم',
    WAIT: 'انتظار تأكيد',
    ABSTAIN: 'امتناع',
  };

  return (
    <div className="flex flex-col gap-4">
      {/* 1) ACTIVE SIGNAL DEAL TICKET */}
      {!signal ? (
        <section className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] px-5 py-10 text-center shadow-sm">
          <Sparkles className="h-6 w-6 text-[var(--agq-gold)]" />
          <p className="text-[12.5px] font-semibold text-[var(--agq-muted)]">{t.noSignalYet}</p>
        </section>
      ) : (
        <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
          {/* Colored Deal Banner */}
          <div
            className={`flex items-start justify-between gap-3 border-b px-4 py-3.5 ${
              isLong
                ? 'border-[var(--agq-bull-border)] bg-[var(--agq-bull-soft)]'
                : 'border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)]'
            }`}
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`text-[14px] font-extrabold leading-tight ${
                    isLong ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                  }`}
                >
                  {isLong ? t.bottomLong : t.topShort}
                </span>
                <span className="font-mono text-[11px] font-bold text-[var(--agq-gold)]" dir="ltr">
                  · {signal.grade}
                </span>
                {signal.isForming && (
                  <span
                    className="text-[11px] font-bold text-[var(--agq-gold)]"
                    title={
                      isAr
                        ? 'الشمعة لم تُغلق بعد — قد يتغير السعر أو تختفي الإشارة قبل الإغلاق'
                        : 'Candle has not closed yet — entry or signal may change before close'
                    }
                  >
                    · {isAr ? 'قيد التشكّل' : 'Forming'}
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] font-medium text-[var(--agq-ink)]/80">
                {isAr ? signal.patternLabelAr : signal.patternLabelEn}
              </p>
              <div
                className="mt-1 flex flex-wrap items-center gap-x-2 font-mono text-[10.5px] font-semibold text-[var(--agq-muted)] tabular-nums"
                dir="ltr"
              >
                <span>
                  Z {signal.zScore >= 0 ? '+' : ''}
                  {signal.zScore.toFixed(2)}
                </span>
                <span>·</span>
                <span>ADX {signal.adxAtSignal.toFixed(0)}</span>
                <span>·</span>
                <span>
                  {t.closeStrengthLabel} {(signal.closeStrength * 100).toFixed(0)}%
                </span>
              </div>
            </div>

            <div className="flex shrink-0 flex-col items-end font-mono tabular-nums" dir="ltr">
              <span className="text-[20px] font-extrabold leading-none text-[var(--agq-ink)]">
                {signal.posterior.toFixed(1)}%
              </span>
              <span className="mt-1 text-[10.5px] font-bold text-[var(--agq-gold)]">
                {signal.confluenceCount}/{signal.maxConfluences}
              </span>
            </div>
          </div>

          {/* 2x2 Execution Price Matrix */}
          <div
            dir="ltr"
            className="grid grid-cols-2 divide-x divide-y divide-[var(--agq-border)] font-mono tabular-nums"
          >
            <div className="px-4 py-3">
              <div className="font-sans text-[10px] font-semibold text-[var(--agq-muted)]">{t.entry}</div>
              <div className="mt-1 text-[15px] font-extrabold text-[var(--agq-gold)]">
                {formatPrice(signal.entry, symbol)}
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="font-sans text-[10px] font-semibold text-[var(--agq-muted)]">{t.stopLoss}</div>
              <div className="mt-1 text-[15px] font-extrabold text-[var(--agq-bear)]">
                {formatPrice(signal.stopLoss, symbol)}
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="font-sans text-[10px] font-semibold text-[var(--agq-muted)]">
                {t.tp1} · {signal.rr1.toFixed(1)}R
              </div>
              <div className="mt-1 text-[15px] font-extrabold text-[var(--agq-bull)]">
                {formatPrice(signal.tp1, symbol)}
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="font-sans text-[10px] font-semibold text-[var(--agq-muted)]">
                {t.tp2} · {signal.rr2.toFixed(1)}R
              </div>
              <div className="mt-1 text-[15px] font-extrabold text-[var(--agq-bull)]">
                {formatPrice(signal.tp2, symbol)}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* 2) UNIFIED DECISION, IFCA COURT & RISK GUARD */}
      {(signal?.ifca || unifiedBrain) && (
        <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
          {/* IFCA Verdict Banner */}
          {signal?.ifca && (
            <div className="border-b border-[var(--agq-border)] px-4 py-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[12.5px] font-extrabold text-[var(--agq-ink)]">
                  <Scale className="h-4 w-4 text-[var(--agq-gold)]" />
                  {isAr ? 'حكم محكمة IFCA' : 'IFCA Court'}
                </span>
                <span
                  className={`font-mono text-[12px] font-extrabold ${
                    signal.ifca.verdict === 'COLLAPSE_CONVICTION'
                      ? 'text-[var(--agq-bull)]'
                      : signal.ifca.verdict === 'CONDITIONAL_STRIKE'
                        ? 'text-[var(--agq-gold)]'
                        : signal.ifca.verdict === 'SCAR_VETO'
                          ? 'text-[var(--agq-bear)]'
                          : 'text-[var(--agq-muted)]'
                  }`}
                >
                  {signal.ifca.verdict === 'COLLAPSE_CONVICTION'
                    ? isAr
                      ? `حسم ${signal.ifca.sizeMultiplier.toFixed(2)}×`
                      : `Conviction ${signal.ifca.sizeMultiplier.toFixed(2)}×`
                    : signal.ifca.verdict === 'CONDITIONAL_STRIKE'
                      ? isAr
                        ? `مشروط ${signal.ifca.sizeMultiplier.toFixed(2)}×`
                        : `Conditional ${signal.ifca.sizeMultiplier.toFixed(2)}×`
                      : signal.ifca.verdict === 'SCAR_VETO'
                        ? isAr
                          ? 'إسقاط بندبة'
                          : 'Scar Veto'
                        : isAr
                          ? 'صمد المدافع'
                          : 'Hold'}
                </span>
              </div>

              {/* Prosecutor vs Defender Bar */}
              <div className="mt-3 flex items-center gap-2.5 font-mono text-[11px] tabular-nums">
                <span className="font-bold text-[var(--agq-bull)]">
                  {isAr ? 'المدّعي' : 'Pros'} {signal.ifca.prosecutorScore.toFixed(0)}
                </span>
                <div className="flex h-2 flex-1 overflow-hidden rounded-full bg-[var(--agq-surface)]">
                  <div
                    className="h-full bg-[var(--agq-bull)]"
                    style={{
                      width: `${Math.round(
                        (signal.ifca.prosecutorScore /
                          Math.max(1, signal.ifca.prosecutorScore + signal.ifca.defenderScore)) *
                          100,
                      )}%`,
                    }}
                  />
                  <div
                    className="h-full bg-[var(--agq-bear)]"
                    style={{
                      width: `${Math.round(
                        (signal.ifca.defenderScore /
                          Math.max(1, signal.ifca.prosecutorScore + signal.ifca.defenderScore)) *
                          100,
                      )}%`,
                    }}
                  />
                </div>
                <span className="font-bold text-[var(--agq-bear)]">
                  {isAr ? 'المدافع' : 'Def'} {signal.ifca.defenderScore.toFixed(0)}
                </span>
              </div>

              <div className="mt-2.5 flex items-center justify-between font-mono text-[10.5px] font-semibold tabular-nums text-[var(--agq-muted)]">
                <span>
                  {isAr ? 'الإلزام' : 'Oblig'}{' '}
                  <strong
                    className={
                      signal.ifca.obligationNet >= 0
                        ? 'text-[var(--agq-bull)]'
                        : 'text-[var(--agq-bear)]'
                    }
                  >
                    {signal.ifca.obligationNet >= 0 ? '+' : ''}
                    {signal.ifca.obligationNet.toFixed(2)}
                  </strong>
                </span>
                <span>
                  {isAr ? 'الهامش' : 'Margin'}{' '}
                  <strong className="text-[var(--agq-gold)]">
                    {signal.ifca.margin >= 0 ? '+' : ''}
                    {signal.ifca.margin.toFixed(0)}
                  </strong>
                </span>
                <span>
                  T{signal.ifca.tensionUnit} · E{signal.ifca.stageEpoch}
                </span>
              </div>

              <p className="mt-2.5 text-[11.5px] leading-relaxed text-[var(--agq-ink)]">
                {isAr ? signal.ifca.briefAr : signal.ifca.briefEn}
              </p>

              {ifcaPersonalStats &&
                (ifcaPersonalStats.scars > 0 || ifcaPersonalStats.wins > 0) && (
                  <div className="mt-2 flex items-center justify-between text-[10.5px] text-[var(--agq-muted)]">
                    <span>{isAr ? 'ذاكرة دفترك في Vault C' : 'Personal Vault C Seeds'}</span>
                    <span className="font-mono font-bold tabular-nums text-[var(--agq-gold)]">
                      {isAr
                        ? `${ifcaPersonalStats.wins} فوز · ${ifcaPersonalStats.scars} ندبة`
                        : `${ifcaPersonalStats.wins}W · ${ifcaPersonalStats.scars}S`}
                    </span>
                  </div>
                )}
            </div>
          )}

          {/* Unified Risk & Portfolio Heat 3-KPI Row */}
          {unifiedBrain && (
            <>
              <div
                className="grid grid-cols-3 divide-x divide-[var(--agq-border)] border-b border-[var(--agq-border)]"
                dir="ltr"
              >
                <div className="px-2 py-3 text-center">
                  <div className="font-sans text-[10px] font-semibold text-[var(--agq-muted)]">
                    {isAr ? 'معامل الحجم' : 'Size Mult'}
                  </div>
                  <div className="mt-1 font-mono text-[15px] font-extrabold tabular-nums text-[var(--agq-gold)]">
                    {unifiedBrain.unifiedSizeMultiplier.toFixed(2)}×
                  </div>
                </div>
                <div className="px-2 py-3 text-center">
                  <div className="font-sans text-[10px] font-semibold text-[var(--agq-muted)]">
                    {isAr ? 'المخاطرة المعدّلة' : 'Adj Risk'}
                  </div>
                  <div className="mt-1 font-mono text-[15px] font-extrabold tabular-nums text-[var(--agq-ink)]">
                    {unifiedBrain.riskAdjustedPct.toFixed(2)}%
                  </div>
                </div>
                <div className="px-2 py-3 text-center">
                  <div className="font-sans text-[10px] font-semibold text-[var(--agq-muted)]">
                    {isAr ? 'حرارة المحفظة' : 'Open Heat'}
                  </div>
                  <div
                    className={`mt-1 font-mono text-[15px] font-extrabold tabular-nums ${
                      unifiedBrain.openPortfolioHeatPct >= 2.5
                        ? 'text-[var(--agq-bear)]'
                        : 'text-[var(--agq-ink)]'
                    }`}
                  >
                    {unifiedBrain.openPortfolioHeatPct.toFixed(2)}%
                  </div>
                </div>
              </div>

              {unifiedBrain.exitGuard && (
                <div
                  className={`border-b border-[var(--agq-border)] px-4 py-3 text-[11.5px] leading-snug ${
                    unifiedBrain.exitGuard.status === 'PROTECT_PROFIT'
                      ? 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
                      : unifiedBrain.exitGuard.status === 'THESIS_THREATENED' ||
                          unifiedBrain.exitGuard.status === 'STOPPED_OUT'
                        ? 'bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]'
                        : unifiedBrain.exitGuard.status === 'TARGET_REACHED'
                          ? 'bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                          : 'bg-[var(--agq-surface)]/45 text-[var(--agq-ink)]'
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between font-mono text-[10.5px] font-bold">
                    <span>{unifiedBrain.exitGuard.status.replace('_', ' ')}</span>
                    <span dir="ltr">
                      {unifiedBrain.exitGuard.openR >= 0 ? '+' : ''}
                      {unifiedBrain.exitGuard.openR.toFixed(2)}R
                    </span>
                  </div>
                  <p className="font-medium text-[var(--agq-ink)]">
                    {isAr
                      ? unifiedBrain.exitGuard.messageAr
                      : unifiedBrain.exitGuard.messageEn}
                  </p>
                </div>
              )}

              {/* Structured Context Ledger Rows */}
              <div className="divide-y divide-[var(--agq-border)] text-[11px]">
                {[
                  {
                    k: isAr ? 'الارتباط الكلي' : 'Macro',
                    v: isAr ? unifiedBrain.crossAssetNoteAr : unifiedBrain.crossAssetNoteEn,
                    tone: 'text-[var(--agq-ink)]',
                  },
                  {
                    k: isAr ? 'الجلسة' : 'Session',
                    v: isAr ? unifiedBrain.sessionNoteAr : unifiedBrain.sessionNoteEn,
                    tone: 'text-[var(--agq-ink)]',
                  },
                  {
                    k: isAr ? 'العمق L2' : 'Depth',
                    v: isAr ? unifiedBrain.depthNoteAr : unifiedBrain.depthNoteEn,
                    tone:
                      unifiedBrain.depthBias === 'ALIGNED'
                        ? 'font-semibold text-[var(--agq-bull)]'
                        : unifiedBrain.depthBias === 'OPPOSING'
                          ? 'font-semibold text-[var(--agq-bear)]'
                          : 'text-[var(--agq-muted)]',
                  },
                  {
                    k: isAr ? 'التدفق' : 'Tape',
                    v: isAr ? unifiedBrain.tapeNoteAr : unifiedBrain.tapeNoteEn,
                    tone:
                      unifiedBrain.tapeBias === 'ALIGNED' ||
                      unifiedBrain.tapeBias === 'ABSORPTION_SUPPORT'
                        ? 'font-semibold text-[var(--agq-bull)]'
                        : unifiedBrain.tapeBias === 'OPPOSING'
                          ? 'font-semibold text-[var(--agq-bear)]'
                          : 'text-[var(--agq-muted)]',
                  },
                  {
                    k: isAr ? 'التكيّف' : 'Adapt',
                    v: isAr ? unifiedBrain.strategyAdaptNoteAr : unifiedBrain.strategyAdaptNoteEn,
                    tone: 'font-semibold text-[var(--agq-gold)]',
                  },
                  {
                    k: isAr ? 'الأطر' : 'Scale',
                    v: isAr ? unifiedBrain.crossScaleNoteAr : unifiedBrain.crossScaleNoteEn,
                    tone:
                      unifiedBrain.crossScaleScale > 1.02
                        ? 'font-semibold text-[var(--agq-bull)]'
                        : unifiedBrain.crossScaleScale < 0.95
                          ? 'font-semibold text-[var(--agq-bear)]'
                          : 'text-[var(--agq-muted)]',
                  },
                ].map((row) => (
                  <div
                    key={row.k}
                    className="grid grid-cols-[78px_1fr] items-baseline gap-2.5 px-4 py-2.5"
                  >
                    <span className="text-[10.5px] font-bold text-[var(--agq-muted)]">{row.k}</span>
                    <span className={`leading-snug ${row.tone}`}>{row.v}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      )}

      {/* 3) INSTITUTIONAL DIAGNOSTICS ACCORDION CARD */}
      <section className="divide-y divide-[var(--agq-border)] overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
        {/* A) Institutional Manipulation / Liquidity Traps */}
        <div>
          <button
            type="button"
            onClick={() => setOpenSection((p) => ({ ...p, manipulation: !p.manipulation }))}
            aria-expanded={openSection.manipulation}
            className="flex min-h-[48px] w-full items-center justify-between gap-2 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
          >
            <span className="inline-flex items-center gap-2 text-[12px] font-extrabold text-[var(--agq-ink)]">
              <Radar className="h-4 w-4 text-[var(--agq-gold)]" />
              <span>{isAr ? 'كشف الخداع المؤسسي' : 'Institutional Manipulation'}</span>
            </span>
            <span className="flex items-center gap-2 font-mono text-[11px] font-bold tabular-nums">
              <span
                className={
                  manipulationReport.latestActive
                    ? manipulationReport.latestActive.direction === 'BULLISH'
                      ? 'text-[var(--agq-bull)]'
                      : 'text-[var(--agq-bear)]'
                    : 'text-[var(--agq-subtle)]'
                }
              >
                {manipulationReport.latestActive
                  ? `${manipulationReport.latestActive.evidenceScore}/100`
                  : '—'}
              </span>
              <ChevronDown
                className={`h-4 w-4 text-[var(--agq-muted)] transition-transform duration-200 ${
                  openSection.manipulation ? 'rotate-180' : ''
                }`}
              />
            </span>
          </button>

          {openSection.manipulation && (
            <div className="border-t border-[var(--agq-border)] px-4 py-3.5 text-[11px]">
              {manipulationReport.latestActive ? (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`text-[12px] font-extrabold ${
                        manipulationReport.latestActive.direction === 'BULLISH'
                          ? 'text-[var(--agq-bull)]'
                          : 'text-[var(--agq-bear)]'
                      }`}
                    >
                      {isAr
                        ? manipulationReport.latestActive.labelAr
                        : manipulationReport.latestActive.labelEn}
                    </span>
                    <span className="font-mono text-[10.5px] font-bold text-[var(--agq-gold)]">
                      {manipStatusLabel(manipulationReport.latestActive.status)}
                    </span>
                  </div>

                  <div
                    dir="ltr"
                    className="grid grid-cols-3 divide-x divide-[var(--agq-border)] border-y border-[var(--agq-border)] py-2.5 text-center font-mono tabular-nums"
                  >
                    <div className="px-1">
                      <div className="text-[9.5px] font-semibold text-[var(--agq-muted)]">
                        {isAr ? 'المنطقة' : 'ZONE'}
                      </div>
                      <div className="mt-0.5 text-[12px] font-extrabold text-[var(--agq-ink)]">
                        {formatPrice(manipulationReport.latestActive.priceZone.level, symbol)}
                      </div>
                    </div>
                    <div className="px-1">
                      <div className="text-[9.5px] font-semibold text-[var(--agq-muted)]">
                        {isAr ? 'التأكيد' : 'CONF'}
                      </div>
                      <div className="mt-0.5 text-[12px] font-extrabold text-[var(--agq-bull)]">
                        {formatPrice(manipulationReport.latestActive.confirmationLevel, symbol)}
                      </div>
                    </div>
                    <div className="px-1">
                      <div className="text-[9.5px] font-semibold text-[var(--agq-muted)]">
                        {isAr ? 'الإبطال' : 'INVAL'}
                      </div>
                      <div className="mt-0.5 text-[12px] font-extrabold text-[var(--agq-bear)]">
                        {formatPrice(manipulationReport.latestActive.invalidationLevel, symbol)}
                      </div>
                    </div>
                  </div>

                  <p className="leading-relaxed text-[var(--agq-ink)]/85">
                    {isAr
                      ? manipulationReport.latestActive.evidenceAr[0]
                      : manipulationReport.latestActive.evidenceEn[0]}
                  </p>
                </div>
              ) : (
                <p className="leading-relaxed text-[var(--agq-muted)]">
                  {isAr ? manipulationReport.summaryAr : manipulationReport.summaryEn}
                </p>
              )}

              <p className="mt-2.5 flex items-start gap-1.5 text-[10px] leading-relaxed text-[var(--agq-subtle)]">
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{isAr ? manipulationReport.disclaimerAr : manipulationReport.disclaimerEn}</span>
              </p>
            </div>
          )}
        </div>

        {/* B) Cross-Scale Physics */}
        {cs && (
          <div>
            <button
              type="button"
              onClick={() => setOpenSection((p) => ({ ...p, physics: !p.physics }))}
              aria-expanded={openSection.physics}
              className="flex min-h-[48px] w-full items-center justify-between gap-2 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
            >
              <span className="text-[12px] font-extrabold text-[var(--agq-ink)]">
                {isAr ? 'فيزياء الرنين متعدد الأطر' : 'Cross-Scale Physics'}
              </span>
              <span className="flex items-center gap-2 font-mono text-[11px] font-bold tabular-nums">
                <span className={cs.mode === 'BALANCED' ? 'text-[var(--agq-muted)]' : 'text-[var(--agq-bull)]'}>
                  {cs.mode === 'MACRO_TO_MICRO'
                    ? isAr
                      ? 'كلي ← قناص'
                      : 'Macro → Micro'
                    : cs.mode === 'MICRO_TO_MACRO'
                      ? isAr
                        ? 'مايكرو ← كلي'
                        : 'Micro → Macro'
                      : isAr
                        ? 'متوازن'
                        : 'Balanced'}{' '}
                  · {cs.crossScaleScore >= 0 ? '+' : ''}
                  {cs.crossScaleScore}
                </span>
                <ChevronDown
                  className={`h-4 w-4 text-[var(--agq-muted)] transition-transform duration-200 ${
                    openSection.physics ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </button>

            {openSection.physics && (
              <div className="border-t border-[var(--agq-border)] px-4 py-3.5 text-[11px]">
                <div
                  dir="ltr"
                  className="grid grid-cols-4 divide-x divide-[var(--agq-border)] border-b border-[var(--agq-border)] pb-3 text-center font-mono tabular-nums"
                >
                  <div className="px-1">
                    <div className="text-[9.5px] font-semibold text-[var(--agq-muted)]">Hurst H</div>
                    <div
                      className={`mt-1 text-[13px] font-extrabold ${
                        cs.hurst < 0.48
                          ? 'text-[var(--agq-bull)]'
                          : cs.hurst > 0.58
                            ? 'text-[var(--agq-bear)]'
                            : 'text-[var(--agq-ink)]'
                      }`}
                    >
                      {cs.hurst.toFixed(2)}
                    </div>
                  </div>
                  <div className="px-1">
                    <div className="text-[9.5px] font-semibold text-[var(--agq-muted)]">OU Z / τ</div>
                    <div className="mt-1 text-[13px] font-extrabold text-[var(--agq-gold)]">
                      {cs.ouZScore >= 0 ? '+' : ''}
                      {cs.ouZScore.toFixed(1)}
                      <span className="text-[10px] font-semibold text-[var(--agq-muted)]">
                        /{cs.ouHalfLife.toFixed(0)}
                      </span>
                    </div>
                  </div>
                  <div className="px-1">
                    <div className="text-[9.5px] font-semibold text-[var(--agq-muted)]">Hawkes</div>
                    <div
                      className={`mt-1 text-[13px] font-extrabold ${
                        cs.hawkesExhaustion >= 0.45
                          ? 'text-[var(--agq-bull)]'
                          : 'text-[var(--agq-ink)]'
                      }`}
                    >
                      {Math.round(cs.hawkesExhaustion * 100)}%
                    </div>
                  </div>
                  <div className="px-1">
                    <div className="text-[9.5px] font-semibold text-[var(--agq-muted)]">VPIN</div>
                    <div className="mt-1 text-[13px] font-extrabold text-[var(--agq-ink)]">
                      {Math.round(cs.vpin * 100)}%
                    </div>
                  </div>
                </div>
                <p className="mt-3 leading-relaxed text-[var(--agq-muted)]">
                  {isAr ? cs.summaryAr : cs.summaryEn}
                </p>
              </div>
            )}
          </div>
        )}

        {/* C) Cognitive Core (FEP / BOCPD / Causal / GWT) */}
        {ws && (() => {
          const isSys2 = ws.mode === 'SYSTEM_2_IGNITION';
          const actionTone =
            ws.dominantAction === 'ENTER'
              ? 'text-[var(--agq-bull)]'
              : ws.dominantAction === 'ABSTAIN'
                ? 'text-[var(--agq-bear)]'
                : 'text-[var(--agq-gold)]';
          return (
            <div>
              <button
                type="button"
                onClick={() => setOpenSection((p) => ({ ...p, cognitive: !p.cognitive }))}
                aria-expanded={openSection.cognitive}
                className="flex min-h-[48px] w-full items-center justify-between gap-2 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
              >
                <span className="text-[12px] font-extrabold text-[var(--agq-ink)]">
                  {isAr ? 'الإدراك الرياضي · FEP / GWT' : 'Cognitive Core · FEP / GWT'}
                </span>
                <span className="flex items-center gap-2 font-mono text-[10.5px] font-bold">
                  <span className={isSys2 ? 'text-[var(--agq-gold)]' : 'text-[var(--agq-bull)]'}>
                    {isSys2 ? 'SYS 2' : 'SYS 1'} ·{' '}
                    {isAr ? actionLabelAr[ws.dominantAction] : ws.dominantAction}
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 text-[var(--agq-muted)] transition-transform duration-200 ${
                      openSection.cognitive ? 'rotate-180' : ''
                    }`}
                  />
                </span>
              </button>

              {openSection.cognitive && (
                <div className="border-t border-[var(--agq-border)] px-4 py-3.5 text-[11px]">
                  <div className="grid grid-cols-4 divide-x divide-[var(--agq-border)] border-b border-[var(--agq-border)] pb-3 text-center font-mono tabular-nums">
                    <div className="px-1">
                      <div className="text-[9.5px] font-semibold text-[var(--agq-muted)]">F (FEP)</div>
                      <div
                        className={`mt-1 text-[13px] font-extrabold ${
                          ws.predictive.status === 'SURPRISE'
                            ? 'text-[var(--agq-bear)]'
                            : ws.predictive.status === 'COHERENT'
                              ? 'text-[var(--agq-bull)]'
                              : 'text-[var(--agq-gold)]'
                        }`}
                      >
                        {ws.predictive.freeEnergy.toFixed(2)}
                      </div>
                    </div>
                    <div className="px-1">
                      <div className="text-[9.5px] font-semibold text-[var(--agq-muted)]">BOCPD</div>
                      <div
                        className={`mt-1 text-[13px] font-extrabold ${
                          ws.bocpd.status === 'SHIFT_DETECTED'
                            ? 'text-[var(--agq-bear)]'
                            : 'text-[var(--agq-ink)]'
                        }`}
                      >
                        {Math.round(ws.bocpd.latest.changepointProb * 100)}%
                      </div>
                    </div>
                    <div className="px-1">
                      <div className="text-[9.5px] font-semibold text-[var(--agq-muted)]">
                        {isAr ? 'سببي' : 'Causal'}
                      </div>
                      <div className="mt-1 text-[13px] font-extrabold text-[var(--agq-ink)]">
                        {ws.causal.invariantScore}%
                      </div>
                    </div>
                    <div className="px-1">
                      <div className="text-[9.5px] font-semibold text-[var(--agq-muted)]">G(π)</div>
                      <div className={`mt-1 truncate text-[12px] font-extrabold ${actionTone}`}>
                        {isAr ? actionLabelAr[ws.dominantAction] : ws.dominantAction}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-col gap-1.5 text-[11px] leading-snug text-[var(--agq-muted)]">
                    <div className="font-semibold text-[var(--agq-ink)]">
                      {isAr ? ws.ignitionReasonAr : ws.ignitionReasonEn}
                    </div>
                    <div>{isAr ? ws.predictive.noteAr : ws.predictive.noteEn}</div>
                    <div>{isAr ? ws.bocpd.noteAr : ws.bocpd.noteEn}</div>
                    <div>{isAr ? ws.causal.noteAr : ws.causal.noteEn}</div>
                    {ws.causal.journalCounterfactualNoteAr && (
                      <div className="font-semibold text-[var(--agq-gold)]">
                        {isAr
                          ? ws.causal.journalCounterfactualNoteAr
                          : ws.causal.journalCounterfactualNoteEn}
                      </div>
                    )}
                  </div>

                  {/* GWT Attention Bars */}
                  <div className="mt-3.5 border-t border-[var(--agq-border)] pt-3">
                    <div className="mb-2 text-[10.5px] font-bold text-[var(--agq-ink)]">
                      {isAr
                        ? `أوزان الانتباه GWT · القائد: ${ws.winningLabelAr}`
                        : `GWT Attention · Winner: ${ws.winningLabelEn}`}
                    </div>
                    <div className="flex flex-col gap-2">
                      {ws.attention.map((a) => {
                        const pct = Math.round(a.weight * 100);
                        const barColor =
                          a.stance === 'ALERT'
                            ? 'bg-[var(--agq-bear)]'
                            : a.stance === 'SUPPORT'
                              ? 'bg-[var(--agq-bull)]'
                              : 'bg-[var(--agq-gold)]';
                        return (
                          <div key={a.key} className="flex flex-col gap-1 text-[10.5px]">
                            <div className="flex items-center justify-between">
                              <span className="font-medium text-[var(--agq-ink)]">
                                {isAr ? a.labelAr : a.labelEn}
                              </span>
                              <span className="font-mono font-bold tabular-nums text-[var(--agq-muted)]">
                                {pct}%
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--agq-surface)]">
                              <div className={`h-full ${barColor}`} style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* G(pi) Policy Matrix */}
                  <div className="mt-3.5 border-t border-[var(--agq-border)] pt-3">
                    <div className="mb-2 text-[10px] font-bold text-[var(--agq-muted)]">
                      {isAr
                        ? 'سياسات الطاقة الحرة المتوقعة G(π) — الأقل أفضل'
                        : 'Expected Free Energy G(π) — lower is better'}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 font-mono text-[10.5px] tabular-nums">
                      {ws.policy.policies.map((pol) => (
                        <div
                          key={pol.action}
                          className={`flex items-center justify-between rounded-lg border px-2.5 py-2 ${
                            pol.action === ws.policy.bestAction
                              ? 'border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] font-extrabold text-[var(--agq-gold)]'
                              : 'border-[var(--agq-border)] bg-[var(--agq-surface)]/45 text-[var(--agq-muted)]'
                          }`}
                        >
                          <span>{isAr ? actionLabelAr[pol.action] : pol.action}</span>
                          <span>G={pol.expectedFreeEnergy.toFixed(2)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* D) Factor Breakdown */}
        {signal && (
          <div>
            <button
              type="button"
              onClick={() => setOpenSection((p) => ({ ...p, factors: !p.factors }))}
              aria-expanded={openSection.factors}
              className="flex min-h-[48px] w-full items-center justify-between gap-2 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
            >
              <span className="text-[12px] font-extrabold text-[var(--agq-ink)]">
                {t.factorBreakdown}
              </span>
              <span className="flex items-center gap-2 font-mono text-[11px] font-bold tabular-nums text-[var(--agq-gold)]">
                <span>
                  {signal.factors.filter((f) => f.active).length}/{signal.factors.length}
                </span>
                <ChevronDown
                  className={`h-4 w-4 text-[var(--agq-muted)] transition-transform duration-200 ${
                    openSection.factors ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </button>
            {openSection.factors && (
              <div className="flex flex-col gap-2.5 border-t border-[var(--agq-border)] px-4 py-3.5">
                {signal.factors.map((f) => {
                  const pos = f.logOddsDelta >= 0;
                  const pct = Math.min(100, Math.round((Math.abs(f.logOddsDelta) / 0.55) * 100));
                  return (
                    <div key={f.key} className="flex flex-col gap-1 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={
                            f.active ? 'font-medium text-[var(--agq-ink)]' : 'text-[var(--agq-subtle)]'
                          }
                        >
                          {isAr ? f.detailAr : f.detailEn}
                        </span>
                        <span
                          dir="ltr"
                          className={`font-mono font-bold tabular-nums ${
                            pos ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                          }`}
                        >
                          {pos ? '+' : ''}
                          {f.logOddsDelta.toFixed(2)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--agq-surface)]">
                        <div
                          className={`h-full rounded-full ${
                            pos ? 'bg-[var(--agq-bull)]' : 'bg-[var(--agq-bear)]'
                          }`}
                          style={{ width: `${Math.max(5, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* E) Historical Analogs & Markov Transition Matrix */}
        {signal && (signal.analog || snapshot?.markov) && (
          <div>
            <button
              type="button"
              onClick={() => setOpenSection((p) => ({ ...p, regime: !p.regime }))}
              aria-expanded={openSection.regime}
              className="flex min-h-[48px] w-full items-center justify-between gap-2 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
            >
              <span className="text-[12px] font-extrabold text-[var(--agq-ink)]">
                {isAr ? 'الذاكرة التاريخية ومصفوفة ماركوف' : 'Analogs (k-NN) & Markov'}
              </span>
              <span className="flex items-center gap-2 font-mono text-[11px] font-bold tabular-nums text-[var(--agq-gold)]">
                {signal.analog ? `WR ${signal.analog.winRatePct.toFixed(0)}%` : ''}
                {signal.analog && snapshot?.markov ? ' · ' : ''}
                {snapshot?.markov ? `${(snapshot.markov.reversalProbability * 100).toFixed(0)}%` : ''}
                <ChevronDown
                  className={`h-4 w-4 text-[var(--agq-muted)] transition-transform duration-200 ${
                    openSection.regime ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </button>
            {openSection.regime && (
              <div className="flex flex-col gap-3.5 border-t border-[var(--agq-border)] px-4 py-3.5 text-[11px]">
                {signal.analog && (
                  <div>
                    <div className="flex items-baseline justify-between">
                      <span className="font-bold text-[var(--agq-ink)]">{t.analogTitle}</span>
                      <span className="font-mono text-[10.5px] font-semibold text-[var(--agq-muted)]">
                        n={signal.analog.count} · {signal.analog.avgSimilarityPct}%
                      </span>
                    </div>
                    <div className="mt-2 grid grid-cols-3 divide-x divide-[var(--agq-border)] border-y border-[var(--agq-border)] py-2 text-center font-mono tabular-nums">
                      <div>
                        <span className="text-[9.5px] text-[var(--agq-muted)]">WR</span>
                        <div className="text-[13px] font-extrabold text-[var(--agq-ink)]">
                          {signal.analog.winRatePct.toFixed(0)}%
                        </div>
                      </div>
                      <div>
                        <span className="text-[9.5px] text-[var(--agq-muted)]">Avg R</span>
                        <div
                          className={`text-[13px] font-extrabold ${
                            signal.analog.avgR >= 0
                              ? 'text-[var(--agq-bull)]'
                              : 'text-[var(--agq-bear)]'
                          }`}
                        >
                          {signal.analog.avgR >= 0 ? '+' : ''}
                          {signal.analog.avgR.toFixed(2)}R
                        </div>
                      </div>
                      <div>
                        <span className="text-[9.5px] text-[var(--agq-muted)]">Range</span>
                        <div className="text-[12px] font-bold text-[var(--agq-muted)]">
                          {signal.analog.worstR.toFixed(1)}/+{signal.analog.bestR.toFixed(1)}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {snapshot?.markov && (
                  <div>
                    <div className="mb-2 flex items-baseline justify-between">
                      <span className="font-bold text-[var(--agq-ink)]">{t.markovTitle}</span>
                      <span className="font-mono text-[11.5px] font-extrabold text-[var(--agq-gold)]">
                        {(snapshot.markov.reversalProbability * 100).toFixed(0)}%
                      </span>
                    </div>
                    <table className="w-full font-mono text-[11px] tabular-nums">
                      <thead>
                        <tr className="border-b border-[var(--agq-border)] text-[var(--agq-muted)]">
                          <th className="py-1.5 text-start font-semibold">{t.fromTo}</th>
                          {REGIME_KEYS.map((col) => (
                            <th key={col} className="py-1.5 text-end font-semibold">
                              {regimeLabel(col)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {REGIME_KEYS.map((row) => (
                          <tr
                            key={row}
                            className={
                              snapshot.markov.currentRegime === row ? 'bg-[var(--agq-gold-soft)]' : ''
                            }
                          >
                            <td className="py-1.5 font-sans font-semibold text-[var(--agq-ink)]">
                              {regimeLabel(row)}
                            </td>
                            {REGIME_KEYS.map((col) => (
                              <td key={col} className="py-1.5 text-end text-[var(--agq-muted)]">
                                {Math.round(snapshot.markov.matrix[row][col] * 100)}%
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* F) Recent Signals Log */}
        {snapshot && snapshot.signals.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => setOpenSection((p) => ({ ...p, log: !p.log }))}
              aria-expanded={openSection.log}
              className="flex min-h-[48px] w-full items-center justify-between gap-2 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
            >
              <span className="text-[12px] font-extrabold text-[var(--agq-ink)]">
                {t.signalLogTitle}
              </span>
              <span className="flex items-center gap-2 font-mono text-[11px] font-bold tabular-nums text-[var(--agq-muted)]">
                <span>{Math.min(20, snapshot.signals.length)}</span>
                <ChevronDown
                  className={`h-4 w-4 transition-transform duration-200 ${
                    openSection.log ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </button>
            {openSection.log && (
              <div className="flex flex-col divide-y divide-[var(--agq-border)] border-t border-[var(--agq-border)]">
                {[...snapshot.signals]
                  .reverse()
                  .slice(0, 20)
                  .map((sg) => (
                    <button
                      key={sg.id}
                      type="button"
                      onClick={() => onSelectSignal(sg)}
                      className={`flex min-h-[44px] items-center justify-between gap-2 px-4 py-2.5 text-start text-[11.5px] transition-colors hover:bg-[var(--agq-surface)]/55 cursor-pointer ${
                        signal?.id === sg.id ? 'bg-[var(--agq-gold-soft)]/55' : ''
                      }`}
                    >
                      <span
                        className={`font-bold ${
                          sg.direction === 'BOTTOM_LONG'
                            ? 'text-[var(--agq-bull)]'
                            : 'text-[var(--agq-bear)]'
                        }`}
                      >
                        {sg.direction === 'BOTTOM_LONG' ? '▲ B' : '▼ S'} · {sg.grade}
                      </span>
                      <span className="truncate text-[var(--agq-muted)]">
                        {formatTimestamp(sg.time, sg.interval, lang)}
                      </span>
                      {sg.ifca && (
                        <span
                          className={`font-mono text-[10px] font-bold ${
                            sg.ifca.verdict === 'COLLAPSE_CONVICTION'
                              ? 'text-[var(--agq-bull)]'
                              : sg.ifca.verdict === 'CONDITIONAL_STRIKE'
                                ? 'text-[var(--agq-gold)]'
                                : sg.ifca.verdict === 'SCAR_VETO'
                                  ? 'text-[var(--agq-bear)]'
                                  : 'text-[var(--agq-subtle)]'
                          }`}
                        >
                          {sg.ifca.sizeMultiplier > 0
                            ? `${sg.ifca.sizeMultiplier.toFixed(1)}×`
                            : sg.ifca.verdict === 'SCAR_VETO'
                              ? '✕'
                              : '—'}
                        </span>
                      )}
                      <span className="font-mono font-extrabold tabular-nums text-[var(--agq-ink)]">
                        {sg.posterior.toFixed(0)}%
                      </span>
                    </button>
                  ))}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
