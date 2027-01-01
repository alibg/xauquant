import { BookOpen, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Translations } from '../../i18n/translations';
import { isAutoJournalId } from '../../quant/autoJournal';
import { formatPrice } from '../../quant/format';
import { isTerminalJournalStatus } from '../../quant/journalStatus';
import type { JournalEntry, Language, QuantSignal } from '../../quant/types';
import type { UnifiedBrainSummary } from '../../quant/unifiedBrain';
import { SwitchKnob } from './DeskPrimitives';

interface DeskJournalTabProps {
  journal: JournalEntry[];
  journalStats: {
    total: number;
    activeCount: number;
    closedCount: number;
    netR: number;
    winRate: number;
  };
  signal: QuantSignal | null;
  onSave: () => void;
  onUpdateJournal?: (id: string, patch: Partial<JournalEntry>) => void;
  onDeleteJournal?: (id: string) => void;
  autoSyncEnabled: boolean;
  onToggleAutoSync?: () => void;
  autoSyncBusy: boolean;
  unifiedBrain?: UnifiedBrainSummary | null;
  t: Translations;
  lang: Language;
}

export function DeskJournalTab({
  journal,
  journalStats,
  signal,
  onSave,
  onUpdateJournal,
  onDeleteJournal,
  autoSyncEnabled,
  onToggleAutoSync,
  autoSyncBusy,
  unifiedBrain = null,
  t,
  lang,
}: DeskJournalTabProps) {
  const isAr = lang === 'ar';
  const [journalFilter, setJournalFilter] = useState<'ALL' | 'ACTIVE' | 'CLOSED'>('ALL');

  const visibleEntries = journal.filter((e) => {
    if (journalFilter === 'ACTIVE') return e.status === 'PLANNED' || e.status === 'OPEN';
    if (journalFilter === 'CLOSED') return isTerminalJournalStatus(e.status);
    return true;
  });

  const statusText = (s: JournalEntry['status']) => {
    if (!isAr) return s;
    if (s === 'WIN') return 'رابحة';
    if (s === 'LOSS') return 'خاسرة';
    if (s === 'OPEN') return 'مفتوحة';
    if (s === 'BREAKEVEN') return 'تعادل';
    return 'مخططة';
  };

  const statusToneText = (s: JournalEntry['status']) =>
    s === 'WIN'
      ? 'text-[var(--agq-bull)]'
      : s === 'LOSS'
        ? 'text-[var(--agq-bear)]'
        : s === 'OPEN'
          ? 'text-[var(--agq-info)]'
          : s === 'BREAKEVEN'
            ? 'text-[var(--agq-gold)]'
            : 'text-[var(--agq-muted)]';

  return (
    <div className="flex flex-col gap-4">
      {/* 1) ELEVATED 4-KPI LEDGER SUMMARY */}
      <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
        <div className="grid grid-cols-4 divide-x divide-[var(--agq-border)] text-center font-mono tabular-nums">
          <div className="px-1.5 py-3.5">
            <div className="font-sans text-[10px] font-semibold text-[var(--agq-muted)]">
              {isAr ? 'المسجلة' : 'Total'}
            </div>
            <div className="mt-1 text-[16px] font-extrabold leading-none text-[var(--agq-ink)]">
              {journalStats.total}
            </div>
          </div>
          <div className="px-1.5 py-3.5">
            <div className="font-sans text-[10px] font-semibold text-[var(--agq-muted)]">
              {isAr ? 'نشطة' : 'Active'}
            </div>
            <div className="mt-1 text-[16px] font-extrabold leading-none text-[var(--agq-gold)]">
              {journalStats.activeCount}
            </div>
          </div>
          <div className="px-1.5 py-3.5">
            <div className="font-sans text-[10px] font-semibold text-[var(--agq-muted)]">
              {isAr ? 'النجاح' : 'Win'}
            </div>
            <div className="mt-1 text-[16px] font-extrabold leading-none text-[var(--agq-ink)]">
              {journalStats.winRate.toFixed(0)}%
            </div>
          </div>
          <div className="px-1.5 py-3.5">
            <div className="font-sans text-[10px] font-semibold text-[var(--agq-muted)]">
              {isAr ? 'صافي R' : 'Net R'}
            </div>
            <div
              dir="ltr"
              className={`mt-1 text-[16px] font-extrabold leading-none ${
                journalStats.netR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
              }`}
            >
              {journalStats.netR >= 0 ? '+' : ''}
              {journalStats.netR.toFixed(1)}R
            </div>
          </div>
        </div>
      </section>

      {/* 2) FIREBASE AUTO-SYNC & ADAPTATION */}
      {(onToggleAutoSync || unifiedBrain) && (
        <section className="divide-y divide-[var(--agq-border)] overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
          {onToggleAutoSync && (
            <button
              type="button"
              onClick={onToggleAutoSync}
              className="flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
            >
              <div className="flex min-w-0 flex-col">
                <span className="text-[12px] font-extrabold text-[var(--agq-ink)]">
                  {isAr ? 'التسجيل التلقائي في Firebase' : 'Auto-Log to Firebase'}
                </span>
                <span className="mt-0.5 text-[10.5px] text-[var(--agq-muted)]">
                  {autoSyncBusy
                    ? isAr
                      ? 'جارٍ مزامنة الصفقات المستخرجة...'
                      : 'Syncing extracted setups...'
                    : autoSyncEnabled
                      ? isAr
                        ? 'يُسجل الصفقات المستخرجة تلقائياً لمعايرة المحرك'
                        : 'Logs extracted setups automatically to calibrate AI'
                      : isAr
                        ? 'متوقف — التسجيل اليدوي فقط'
                        : 'Paused — manual logging only'}
                </span>
              </div>
              <SwitchKnob on={autoSyncEnabled} />
            </button>
          )}

          {unifiedBrain && (
            <div className="bg-[var(--agq-gold-soft)]/50 px-4 py-2.5 text-[11px] font-semibold text-[var(--agq-ink)]">
              {isAr ? unifiedBrain.strategyAdaptNoteAr : unifiedBrain.strategyAdaptNoteEn}
            </div>
          )}
        </section>
      )}

      {/* 3) HIGH-CONTRAST SEGMENTED FILTER */}
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-surface)] p-1">
        {(
          [
            {
              id: 'ALL',
              label: isAr ? `الكل (${journalStats.total})` : `All (${journalStats.total})`,
            },
            {
              id: 'ACTIVE',
              label: isAr ? `نشطة (${journalStats.activeCount})` : `Active (${journalStats.activeCount})`,
            },
            {
              id: 'CLOSED',
              label: isAr ? `مغلقة (${journalStats.closedCount})` : `Closed (${journalStats.closedCount})`,
            },
          ] as const
        ).map((f) => {
          const active = journalFilter === f.id;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => setJournalFilter(f.id)}
              className={`h-9 rounded-lg px-2 text-[11px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-[var(--agq-ink)] text-[var(--agq-card)] shadow-sm'
                  : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
              }`}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {/* 4) TRADE LEDGER */}
      {visibleEntries.length === 0 ? (
        <section className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] px-5 py-10 text-center shadow-sm">
          <BookOpen className="h-6 w-6 text-[var(--agq-subtle)]" />
          <p className="text-[12px] leading-relaxed text-[var(--agq-muted)]">
            {journal.length === 0
              ? t.journalEmpty
              : isAr
                ? 'لا توجد صفقات ضمن هذا التصنيف.'
                : 'No trades in this filter.'}
          </p>
          {signal && journal.length === 0 && (
            <button
              type="button"
              onClick={onSave}
              className="mt-1 h-10 rounded-xl bg-[var(--agq-ink)] px-4 text-[12px] font-bold text-[var(--agq-card)] transition-opacity hover:opacity-90 cursor-pointer"
            >
              {t.saveToJournal}
            </button>
          )}
        </section>
      ) : (
        <section className="divide-y divide-[var(--agq-border)] overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
          {visibleEntries.slice(0, 25).map((entry) => {
            const entryLong = entry.direction === 'BOTTOM_LONG';
            const closedTrade = isTerminalJournalStatus(entry.status);
            const rrEst =
              Math.abs(entry.entry - entry.stopLoss) > 0
                ? Number(
                    (
                      Math.abs(entry.takeProfit - entry.entry) /
                      Math.abs(entry.entry - entry.stopLoss)
                    ).toFixed(1),
                  )
                : 2.0;

            return (
              <div key={entry.id} className="flex flex-col gap-2.5 px-4 py-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span
                        className={`font-extrabold ${
                          entryLong ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'
                        }`}
                      >
                        {entryLong ? (isAr ? 'شراء ▲' : 'LONG ▲') : isAr ? 'بيع ▼' : 'SHORT ▼'}
                      </span>
                      <span className="font-mono text-[10.5px] font-semibold text-[var(--agq-muted)]" dir="ltr">
                        · {entry.interval.toUpperCase()} · {entry.createdAt.slice(0, 10)}
                      </span>
                      {isAutoJournalId(entry.id) && (
                        <span className="text-[10px] font-bold text-[var(--agq-gold)]">
                          · {isAr ? 'تلقائي' : 'AUTO'}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 truncate text-[12px] font-bold text-[var(--agq-ink)]">
                      {entry.patternLabel}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className={`font-mono text-[11px] font-extrabold ${statusToneText(entry.status)}`}>
                      {statusText(entry.status)}
                      {entry.realizedR !== undefined &&
                        ` ${entry.realizedR >= 0 ? '+' : ''}${entry.realizedR.toFixed(1)}R`}
                    </span>
                    {onDeleteJournal && (
                      <button
                        type="button"
                        onClick={() => onDeleteJournal(entry.id)}
                        aria-label={t.deleteBtn}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--agq-subtle)] transition-colors hover:bg-[var(--agq-bear-soft)] hover:text-[var(--agq-bear)] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Hairline Price Strip */}
                <div
                  dir="ltr"
                  className="grid grid-cols-3 divide-x divide-[var(--agq-border)] border-y border-[var(--agq-border)] py-2 text-center font-mono text-[11px] tabular-nums"
                >
                  <div className="px-1">
                    <span className="text-[9.5px] text-[var(--agq-muted)]">IN </span>
                    <strong className="text-[var(--agq-gold)]">
                      {formatPrice(entry.entry, entry.symbol)}
                    </strong>
                  </div>
                  <div className="px-1">
                    <span className="text-[9.5px] text-[var(--agq-muted)]">SL </span>
                    <strong className="text-[var(--agq-bear)]">
                      {formatPrice(entry.stopLoss, entry.symbol)}
                    </strong>
                  </div>
                  <div className="px-1">
                    <span className="text-[9.5px] text-[var(--agq-muted)]">TP </span>
                    <strong className="text-[var(--agq-bull)]">
                      {formatPrice(entry.takeProfit, entry.symbol)}
                    </strong>
                  </div>
                </div>

                {/* 1-Tap Lifecycle Settlement */}
                {!closedTrade && onUpdateJournal && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {entry.status === 'PLANNED' && (
                      <button
                        type="button"
                        onClick={() => onUpdateJournal(entry.id, { status: 'OPEN' })}
                        className="h-9 rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-surface)] px-3 text-[11px] font-bold text-[var(--agq-info)] transition-colors hover:border-[var(--agq-info)] cursor-pointer"
                      >
                        {isAr ? 'تفعيل الصفقة' : 'Activate'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateJournal(entry.id, {
                          status: 'WIN',
                          realizedR: rrEst,
                          realizedPnl: Number((rrEst * entry.riskUsd).toFixed(2)),
                        })
                      }
                      className="h-9 rounded-lg bg-[var(--agq-bull-soft)] px-3 font-mono text-[11px] font-bold text-[var(--agq-bull)] transition-opacity hover:opacity-85 cursor-pointer"
                    >
                      {isAr ? `ربح +${rrEst}R` : `Win +${rrEst}R`}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateJournal(entry.id, {
                          status: 'BREAKEVEN',
                          realizedR: 0,
                          realizedPnl: 0,
                        })
                      }
                      className="h-9 rounded-lg bg-[var(--agq-gold-soft)] px-3 font-mono text-[11px] font-bold text-[var(--agq-gold)] transition-opacity hover:opacity-85 cursor-pointer"
                    >
                      {isAr ? 'تعادل 0R' : 'BE 0R'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateJournal(entry.id, {
                          status: 'LOSS',
                          realizedR: -1,
                          realizedPnl: Number((-entry.riskUsd).toFixed(2)),
                        })
                      }
                      className="h-9 rounded-lg bg-[var(--agq-bear-soft)] px-3 font-mono text-[11px] font-bold text-[var(--agq-bear)] transition-opacity hover:opacity-85 cursor-pointer"
                    >
                      {isAr ? 'خسارة -1R' : 'Loss -1R'}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
