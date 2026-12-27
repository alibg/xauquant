import { Download, PlusSquare, Share, X } from 'lucide-react';
import { useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { Language } from '../quant/types';

interface PWAInstallButtonProps {
  lang: Language;
  compact?: boolean;
}

export function PWAInstallButton({ lang, compact = false }: PWAInstallButtonProps) {
  const { canInstallNative, canShowIOSInstructions, isInstalled, promptInstall } = usePWAInstall();
  const [showIOSModal, setShowIOSModal] = useState(false);

  if (isInstalled || (!canInstallNative && !canShowIOSInstructions)) {
    return null;
  }

  const handleClick = async () => {
    if (canInstallNative) {
      await promptInstall();
    } else if (canShowIOSInstructions) {
      setShowIOSModal(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className={
          compact
            ? 'flex h-8 items-center gap-1 rounded-xl border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] px-2.5 text-[10.5px] font-bold text-[var(--agq-gold)] transition-colors hover:bg-[var(--agq-gold)] hover:text-white cursor-pointer'
            : 'flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] px-3 py-2 text-[11.5px] font-bold text-[var(--agq-gold)] transition-colors hover:bg-[var(--agq-gold)] hover:text-white cursor-pointer'
        }
        aria-label={lang === 'ar' ? 'تثبيت التطبيق على الجهاز' : 'Install App'}
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>{lang === 'ar' ? 'تثبيت المنصة كتطبيق' : 'Install App'}</span>
      </button>

      {showIOSModal && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => setShowIOSModal(false)}
          role="dialog"
          aria-modal="true"
          aria-label={lang === 'ar' ? 'تثبيت ALI QUANT على iOS' : 'Install ALI QUANT on iOS'}
        >
          <div
            className="w-full max-w-xs rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--agq-border)]">
              <h3 className="text-sm font-extrabold text-[var(--agq-ink)]">
                {lang === 'ar' ? 'تثبيت على الشاشة الرئيسية' : 'Add to Home Screen'}
              </h3>
              <button
                type="button"
                onClick={() => setShowIOSModal(false)}
                className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--agq-border)] text-[var(--agq-muted)] hover:text-[var(--agq-ink)] cursor-pointer"
                aria-label={lang === 'ar' ? 'إغلاق' : 'Close'}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-3 flex flex-col gap-3 text-xs text-[var(--agq-ink)]">
              <div className="flex items-start gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]">
                  <Share className="h-3.5 w-3.5" />
                </span>
                <p className="leading-relaxed">
                  {lang === 'ar'
                    ? 'اضغط على أيقونة المشاركة (Share) في شريط متصفح Safari.'
                    : 'Tap the Share icon in the Safari browser bar.'}
                </p>
              </div>
              <div className="flex items-start gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--agq-gold-soft)] text-[var(--agq-gold)]">
                  <PlusSquare className="h-3.5 w-3.5" />
                </span>
                <p className="leading-relaxed">
                  {lang === 'ar'
                    ? 'اختر «إضافة إلى الشاشة الرئيسية» (Add to Home Screen) ثم تأكيد.'
                    : 'Select "Add to Home Screen" and confirm.'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowIOSModal(false)}
              className="mt-4 w-full rounded-xl bg-[var(--agq-gold)] py-2 text-xs font-bold text-white cursor-pointer hover:opacity-90"
            >
              {lang === 'ar' ? 'حسناً، فهمت' : 'Got it'}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
