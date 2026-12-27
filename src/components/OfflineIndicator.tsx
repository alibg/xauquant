import { WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Language } from '../quant/types';

export function OfflineIndicator({ lang }: { lang: Language }) {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  if (online) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 start-1/2 z-[60] flex -translate-x-1/2 rtl:translate-x-1/2 items-center gap-2 rounded-full border border-[var(--agq-bear-border)] bg-[var(--agq-card)]/95 px-3.5 py-1.5 text-[11px] font-bold text-[var(--agq-bear)] shadow-lg backdrop-blur-md"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>
        {lang === 'ar' ? 'غير متصل — عرض البيانات المحفوظة' : 'Offline — showing cached view'}
      </span>
    </div>
  );
}
