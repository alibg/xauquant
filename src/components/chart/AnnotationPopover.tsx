import { X } from 'lucide-react';
import { formatPrice } from '../../quant/format';
import type { Language, MarketSymbol } from '../../quant/types';
import type { AnnotationInfo } from './chartTypes';

interface AnnotationPopoverProps {
  annotation: AnnotationInfo;
  symbol: MarketSymbol;
  lang: Language;
  onClose: () => void;
}

export function AnnotationPopover({
  annotation,
  symbol,
  lang,
  onClose,
}: AnnotationPopoverProps) {
  return (
    <div
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      role="dialog"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="agq-panel-in agq-popover-shadow pointer-events-auto absolute inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-50 sm:inset-x-auto sm:bottom-auto sm:top-3 sm:end-3 sm:w-[324px] rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)]/96 p-3.5 text-[var(--agq-ink)] backdrop-blur-md"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span
              className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                annotation.tone === 'bull'
                  ? 'bg-[var(--agq-bull-soft)] text-[var(--agq-bull)]'
                  : annotation.tone === 'bear'
                    ? 'bg-[var(--agq-bear-soft)] text-[var(--agq-bear)]'
                    : 'bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]'
              }`}
            >
              {annotation.code}
            </span>
            {annotation.price !== undefined && (
              <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--agq-muted)]" dir="ltr">
                {formatPrice(annotation.price, symbol)}
              </span>
            )}
          </div>
          <div className="mt-1.5 text-[12.5px] font-bold leading-snug">
            {lang === 'ar' ? annotation.titleAr : annotation.titleEn}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={lang === 'ar' ? 'إغلاق' : 'Close'}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--agq-muted)] transition-colors hover:bg-[var(--agq-surface)] hover:text-[var(--agq-ink)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <p className="mt-2 border-t border-[var(--agq-border)] pt-2.5 text-[11.5px] leading-relaxed text-[var(--agq-muted)]">
        {lang === 'ar' ? annotation.summaryAr : annotation.summaryEn}
      </p>
    </div>
  );
}
