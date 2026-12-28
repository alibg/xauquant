import { Cloud, CloudOff, Download, LogIn, LogOut, Plus, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import type { Translations } from '../i18n/translations';
import { formatPrice, formatUsd } from '../quant/format';
import type { JournalEntry, Language, MarketSymbol, SignalDirection, Timeframe } from '../quant/types';
import { isTerminalJournalStatus } from '../services/journalStore';

interface CloudUserSummary {
  displayName: string;
  email: string | null;
  emailVerified: boolean;
}

interface JournalViewProps {
  entries: JournalEntry[];
  onAdd: (entry: JournalEntry) => void;
  onUpdate: (id: string, patch: Partial<JournalEntry>) => void;
  onDelete: (id: string) => void;
  onImport: (entries: JournalEntry[]) => void;
  cloudUser?: CloudUserSummary | null;
  authBusy?: boolean;
  cloudActive?: boolean;
  cloudLoading?: boolean;
  syncError?: string | null;
  localDraftCount?: number;
  migratingLocal?: boolean;
  onSignIn?: () => void;
  onSignOut?: () => void;
  onMigrateLocal?: () => void;
  defaultEntryPrice?: number;
  t: Translations;
  lang: Language;
}

type FilterStatus = 'ALL' | JournalEntry['status'];

export function JournalView({
  entries,
  onAdd,
  onUpdate,
  onDelete,
  onImport,
  cloudUser = null,
  authBusy = false,
  cloudActive = false,
  cloudLoading = false,
  syncError = null,
  localDraftCount = 0,
  migratingLocal = false,
  onSignIn,
  onSignOut,
  onMigrateLocal,
  defaultEntryPrice,
  t,
  lang,
}: JournalViewProps) {
  const [filter, setFilter] = useState<FilterStatus>('ALL');
  const [query, setQuery] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [form, setForm] = useState({
    symbol: 'XAUUSD' as MarketSymbol,
    interval: '1h' as Timeframe,
    direction: 'BOTTOM_LONG' as SignalDirection,
    patternLabel: 'Wyckoff Spring',
    entry: 2900,
    stopLoss: 2885,
    takeProfit: 2937.5,
    riskUsd: 100,
    notes: '',
  });

  const [editDraft, setEditDraft] = useState<{
    status: JournalEntry['status'];
    realizedR: string;
    realizedPnl: string;
    notes: string;
  }>({ status: 'PLANNED', realizedR: '', realizedPnl: '', notes: '' });

  // KPI metrics from closed entries
  const closed = entries.filter((e) => e.status === 'WIN' || e.status === 'LOSS' || e.status === 'BREAKEVEN');
  const wins = closed.filter((e) => e.status === 'WIN');
  const grossWinR = closed.reduce((acc, e) => acc + ((e.realizedR ?? 0) > 0 ? e.realizedR ?? 0 : 0), 0);
  const grossLossR = closed.reduce((acc, e) => acc + ((e.realizedR ?? 0) < 0 ? Math.abs(e.realizedR ?? 0) : 0), 0);
  const totalR = closed.reduce((acc, e) => acc + (e.realizedR ?? 0), 0);
  const winRate = closed.length > 0 ? (wins.length / closed.length) * 100 : 0;
  const pf = grossLossR > 0 ? grossWinR / grossLossR : grossWinR > 0 ? 9.99 : 0;

  const filtered = entries.filter((e) => {
    if (filter !== 'ALL' && e.status !== filter) return false;
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      return (
        e.symbol.toLowerCase().includes(q) ||
        e.patternLabel.toLowerCase().includes(q) ||
        e.notes.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const handleCreate = () => {
    if (
      !Number.isFinite(form.entry) ||
      !Number.isFinite(form.stopLoss) ||
      !Number.isFinite(form.takeProfit) ||
      !Number.isFinite(form.riskUsd) ||
      form.entry <= 0 ||
      form.stopLoss <= 0 ||
      form.takeProfit <= 0 ||
      form.riskUsd <= 0
    ) {
      setFormError(lang === 'ar' ? 'يرجى إدخال أسعار ومبلغ مخاطرة موجبة وصالحة.' : 'Invalid positive price or risk amount.');
      return;
    }
    const dist = Math.abs(form.entry - form.stopLoss);
    if (dist < 0.0001) {
      setFormError(lang === 'ar' ? 'لا يمكن أن يتساوى سعر الدخول مع وقف الخسارة.' : 'Entry and Stop Loss cannot be equal.');
      return;
    }
    setFormError(null);
    const entry: JournalEntry = {
      id: `jrn-${Date.now()}`,
      createdAt: new Date().toISOString(),
      symbol: form.symbol,
      interval: form.interval,
      direction: form.direction,
      patternLabel: (form.patternLabel.trim() || 'Manual Reversal').slice(0, 80),
      status: 'PLANNED',
      entry: form.entry,
      stopLoss: form.stopLoss,
      takeProfit: form.takeProfit,
      positionSize: Number((form.riskUsd / dist).toFixed(4)),
      riskUsd: form.riskUsd,
      notes: form.notes.trim().slice(0, 500),
    };
    onAdd(entry);
    setShowAdd(false);
    setForm((prev) => ({ ...prev, notes: '' }));
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(entries, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ali-gold-quant-journal-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || file.size > 2 * 1024 * 1024) {
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed: unknown = JSON.parse(String(reader.result));
        if (!Array.isArray(parsed)) return;
        const validSymbols = new Set(['XAUUSD']);
        const validIntervals = new Set(['1m', '5m', '15m', '1h', '4h', '1d']);
        const validDirs = new Set(['TOP_SHORT', 'BOTTOM_LONG']);
        const validStatuses = new Set(['PLANNED', 'OPEN', 'WIN', 'LOSS', 'BREAKEVEN']);
        const cleaned: JournalEntry[] = [];
        for (const item of parsed.slice(0, 500)) {
          if (!item || typeof item !== 'object') continue;
          const obj = item as Record<string, unknown>;
          const entryVal = Number(obj.entry);
          const stopVal = Number(obj.stopLoss);
          const tpVal = Number(obj.takeProfit);
          const sizeVal = Number(obj.positionSize);
          const riskVal = Number(obj.riskUsd);
          if (
            typeof obj.id !== 'string' ||
            obj.id.length === 0 ||
            obj.id.length > 80 ||
            typeof obj.createdAt !== 'string' ||
            !Number.isFinite(Date.parse(obj.createdAt)) ||
            !validSymbols.has(String(obj.symbol)) ||
            !validIntervals.has(String(obj.interval)) ||
            !validDirs.has(String(obj.direction)) ||
            !validStatuses.has(String(obj.status)) ||
            !Number.isFinite(entryVal) || entryVal <= 0 ||
            !Number.isFinite(stopVal) || stopVal <= 0 ||
            !Number.isFinite(tpVal) || tpVal <= 0 ||
            !Number.isFinite(sizeVal) || sizeVal <= 0 ||
            !Number.isFinite(riskVal) || riskVal <= 0
          ) {
            continue;
          }
          cleaned.push({
            id: obj.id,
            createdAt: obj.createdAt,
            symbol: obj.symbol as MarketSymbol,
            interval: obj.interval as Timeframe,
            direction: obj.direction as SignalDirection,
            patternLabel: (typeof obj.patternLabel === 'string' ? obj.patternLabel : 'Imported').slice(0, 80),
            status: obj.status as JournalEntry['status'],
            entry: entryVal,
            stopLoss: stopVal,
            takeProfit: tpVal,
            positionSize: sizeVal,
            riskUsd: riskVal,
            posterior:
              obj.posterior !== undefined && obj.posterior !== null && obj.posterior !== '' && Number.isFinite(Number(obj.posterior))
                ? Number(obj.posterior)
                : undefined,
            realizedR:
              obj.realizedR !== undefined && obj.realizedR !== null && obj.realizedR !== '' && Number.isFinite(Number(obj.realizedR))
                ? Number(obj.realizedR)
                : undefined,
            realizedPnl:
              obj.realizedPnl !== undefined && obj.realizedPnl !== null && obj.realizedPnl !== '' && Number.isFinite(Number(obj.realizedPnl))
                ? Number(obj.realizedPnl)
                : undefined,
            ifcaFingerprint:
              Array.isArray(obj.ifcaFingerprint) &&
              obj.ifcaFingerprint.length === 6 &&
              obj.ifcaFingerprint.every((v) => typeof v === 'number' && Number.isFinite(v))
                ? (obj.ifcaFingerprint.map(Number) as [number, number, number, number, number, number])
                : undefined,
            notes: typeof obj.notes === 'string' ? obj.notes.slice(0, 500) : '',
          });
        }
        if (cleaned.length > 0) {
          onImport(cleaned);
        }
      } catch {
        // Ignore invalid JSON file
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const statusTone = (s: JournalEntry['status']) => {
    if (s === 'WIN') return 'text-[var(--agq-bull)]';
    if (s === 'LOSS') return 'text-[var(--agq-bear)]';
    if (s === 'OPEN') return 'text-[var(--agq-info)]';
    if (s === 'BREAKEVEN') return 'text-[var(--agq-gold)]';
    return 'text-[var(--agq-muted)]';
  };

  const statusLabel = (s: JournalEntry['status']) => {
    if (lang !== 'ar') return s;
    if (s === 'WIN') return 'رابحة';
    if (s === 'LOSS') return 'خاسرة';
    if (s === 'OPEN') return 'مفتوحة';
    if (s === 'BREAKEVEN') return 'تعادل';
    return 'مخططة';
  };

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 p-4 md:p-6">
      <div className="flex flex-col gap-3 border-b border-[var(--agq-border)] pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--agq-ink)]">{t.journalTitle}</h1>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--agq-muted)]">{t.journalSubtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (!showAdd && defaultEntryPrice && defaultEntryPrice > 0) {
                const rounded = Number(defaultEntryPrice.toFixed(2));
                const stopDist = Math.max(5, Number((rounded * 0.005).toFixed(2)));
                setForm((prev) => ({
                  ...prev,
                  entry: rounded,
                  stopLoss: prev.direction === 'TOP_SHORT' ? Number((rounded + stopDist).toFixed(2)) : Number((rounded - stopDist).toFixed(2)),
                  takeProfit: prev.direction === 'TOP_SHORT' ? Number((rounded - stopDist * 2.5).toFixed(2)) : Number((rounded + stopDist * 2.5).toFixed(2)),
                }));
              }
              setShowAdd((v) => !v);
            }}
            className="flex items-center gap-1.5 rounded-lg bg-[var(--agq-gold)] px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 whitespace-nowrap cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t.addManualTrade}</span>
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-card)] px-3.5 py-2 text-xs font-medium text-[var(--agq-ink)] transition-colors hover:border-[var(--agq-gold)] whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{t.exportJson}</span>
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-card)] px-3.5 py-2 text-xs font-medium text-[var(--agq-ink)] transition-colors hover:border-[var(--agq-gold)] whitespace-nowrap cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>{t.importJson}</span>
          </button>
          <input ref={fileRef} type="file" accept="application/json" onChange={handleImportJson} className="hidden" />
        </div>
      </div>

      {/* Cloud Database Account Bar */}
      {(onSignIn || onSignOut) && (
        <div className="flex flex-col gap-2.5 rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5 text-xs">
            {cloudActive ? (
              <Cloud className="h-4 w-4 shrink-0 text-[var(--agq-bull)]" />
            ) : (
              <CloudOff className="h-4 w-4 shrink-0 text-[var(--agq-muted)]" />
            )}
            <div className="flex flex-col">
              <span className="font-semibold text-[var(--agq-ink)]">
                {cloudActive
                  ? lang === 'ar'
                    ? `السحابة متصلة · ${cloudUser?.displayName ?? ''}`
                    : `Cloud synced · ${cloudUser?.displayName ?? ''}`
                  : lang === 'ar'
                    ? 'وضع محلي — سجّل الدخول لحفظ الصفقات في قاعدة البيانات السحابية'
                    : 'Local mode — sign in to save trades to cloud database'}
              </span>
              {cloudLoading && (
                <span className="text-[11px] text-[var(--agq-muted)]">
                  {lang === 'ar' ? 'جارٍ مزامنة سجل الصفقات...' : 'Syncing trade journal...'}
                </span>
              )}
              {cloudUser && !cloudUser.emailVerified && (
                <span className="text-[11px] text-[var(--agq-bear)]">
                  {lang === 'ar' ? 'يرجى تأكيد بريدك الإلكتروني لتفعيل الحفظ السحابي.' : 'Please verify your email to enable cloud sync.'}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {cloudActive && localDraftCount > 0 && onMigrateLocal && (
              <button
                type="button"
                disabled={migratingLocal}
                onClick={onMigrateLocal}
                className="flex items-center gap-1.5 rounded-lg border border-[var(--agq-gold-border)] bg-[var(--agq-gold-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--agq-gold)] transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>
                  {migratingLocal
                    ? lang === 'ar'
                      ? 'جارٍ الرفع...'
                      : 'Uploading...'
                    : lang === 'ar'
                      ? `نقل ${localDraftCount} صفقة محلية للسحابة`
                      : `Upload ${localDraftCount} local trades`}
                </span>
              </button>
            )}
            {cloudUser ? (
              <button
                type="button"
                disabled={authBusy}
                onClick={onSignOut}
                className="flex items-center gap-1.5 rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-3 py-1.5 text-xs font-medium text-[var(--agq-ink)] transition-colors hover:border-[var(--agq-bear)] hover:text-[var(--agq-bear)] disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>{lang === 'ar' ? 'تسجيل الخروج' : 'Sign Out'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={authBusy}
                onClick={onSignIn}
                className="flex items-center gap-1.5 rounded-lg border border-[var(--agq-gold)] bg-[var(--agq-gold-soft)] px-3.5 py-1.5 text-xs font-semibold text-[var(--agq-gold)] transition-colors hover:bg-[var(--agq-gold)] hover:text-white disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>{authBusy ? (lang === 'ar' ? 'جارٍ الدخول...' : 'Signing in...') : lang === 'ar' ? 'دخول بحساب Google' : 'Sign in with Google'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {syncError && (
        <div className="rounded-xl border border-[var(--agq-bear-border)] bg-[var(--agq-bear-soft)] px-4 py-2.5 text-xs text-[var(--agq-bear)]">
          {syncError.includes('Quota exceeded')
            ? lang === 'ar'
              ? 'تم تجاوز الحصة اليومية المجانية لقاعدة البيانات. تُعاد تلقائياً في اليوم التالي.'
              : 'Database free daily quota exceeded. It resets automatically tomorrow.'
            : syncError.includes('auth/unauthorized-domain')
              ? lang === 'ar'
                ? `هذا النطاق (${typeof window !== 'undefined' ? window.location.hostname : ''}) غير مُصرّح به لتسجيل الدخول في Firebase. أضفه في Firebase Console ← Authentication ← Settings ← Authorized domains.`
                : `This domain (${typeof window !== 'undefined' ? window.location.hostname : ''}) is not authorized in Firebase Auth. Add it under Firebase Console → Authentication → Settings → Authorized domains.`
              : syncError.includes('auth/popup-blocked')
                ? lang === 'ar'
                  ? 'حظر المتصفح نافذة تسجيل دخول Google. يرجى السماح بالنوافذ المنبثقة لهذا الموقع والمحاولة مجدداً.'
                  : 'Your browser blocked the Google sign-in popup. Allow popups for this site and try again.'
                : syncError.includes('auth/operation-not-allowed')
                  ? lang === 'ar'
                    ? 'تسجيل الدخول بحساب Google غير مفعّل في إعدادات Firebase Authentication.'
                    : 'Google Sign-In is not enabled in Firebase Authentication settings.'
                  : syncError.includes('auth/network-request-failed')
                    ? lang === 'ar'
                      ? 'تعذّر الاتصال بخدمات Firebase. تحقق من اتصال الإنترنت وحاول مجدداً.'
                      : 'Unable to reach Firebase services. Check your internet connection and retry.'
                    : lang === 'ar'
                      ? 'تعذّر إتمام المزامنة السحابية. يرجى المحاولة مجدداً.'
                      : 'Cloud sync failed. Please try again.'}
        </div>
      )}

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-border)] sm:grid-cols-4">
        <div className="bg-[var(--agq-card)] px-4 py-3">
          <div className="text-[11px] text-[var(--agq-muted)]">{t.loggedCount}</div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--agq-ink)]">{entries.length}</div>
        </div>
        <div className="bg-[var(--agq-card)] px-4 py-3">
          <div className="text-[11px] text-[var(--agq-muted)]">{t.journalWinRate}</div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--agq-ink)]">{winRate.toFixed(1)}%</div>
        </div>
        <div className="bg-[var(--agq-card)] px-4 py-3">
          <div className="text-[11px] text-[var(--agq-muted)]">{t.totalRealizedR}</div>
          <div className={`mt-1 font-mono text-lg font-semibold tabular-nums ${totalR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
            {totalR >= 0 ? '+' : ''}{totalR.toFixed(2)}R
          </div>
        </div>
        <div className="bg-[var(--agq-card)] px-4 py-3">
          <div className="text-[11px] text-[var(--agq-muted)]">{t.journalProfitFactor}</div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--agq-ink)]">{pf.toFixed(2)}</div>
        </div>
      </div>

      {/* Manual Entry Form */}
      {showAdd && (
        <div className="grid grid-cols-2 gap-3 rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)] p-4 sm:grid-cols-4">
          <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
            <span>{lang === 'ar' ? 'الأصل' : 'Asset'}</span>
            <select
              value={form.symbol}
              onChange={(e) => setForm({ ...form, symbol: e.target.value as MarketSymbol })}
              className="rounded-md border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs text-[var(--agq-ink)]"
            >
              <option value="XAUUSD">XAUUSD</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
            <span>{t.colDirection}</span>
            <select
              value={form.direction}
              onChange={(e) => setForm({ ...form, direction: e.target.value as SignalDirection })}
              className="rounded-md border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 text-xs text-[var(--agq-ink)]"
            >
              <option value="BOTTOM_LONG">{t.bottomLong}</option>
              <option value="TOP_SHORT">{t.topShort}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
            <span>{t.colPattern}</span>
            <input
              value={form.patternLabel}
              onChange={(e) => setForm({ ...form, patternLabel: e.target.value })}
              className="rounded-md border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 text-xs text-[var(--agq-ink)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
            <span>{t.riskUsd}</span>
            <input
              type="number"
              value={form.riskUsd}
              onChange={(e) => setForm({ ...form, riskUsd: Number(e.target.value) || 100 })}
              className="rounded-md border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[var(--agq-ink)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
            <span>{t.entry}</span>
            <input
              type="number"
              value={form.entry}
              onChange={(e) => setForm({ ...form, entry: Number(e.target.value) || 0 })}
              className="rounded-md border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[var(--agq-ink)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
            <span>{t.stopLoss}</span>
            <input
              type="number"
              value={form.stopLoss}
              onChange={(e) => setForm({ ...form, stopLoss: Number(e.target.value) || 0 })}
              className="rounded-md border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[var(--agq-ink)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
            <span>{t.tp2}</span>
            <input
              type="number"
              value={form.takeProfit}
              onChange={(e) => setForm({ ...form, takeProfit: Number(e.target.value) || 0 })}
              className="rounded-md border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[var(--agq-ink)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-[var(--agq-muted)]">
            <span>{t.journalNotes}</span>
            <input
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="rounded-md border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2.5 py-1.5 text-xs text-[var(--agq-ink)]"
            />
          </label>
          <div className="col-span-full flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] font-medium text-[var(--agq-bear)]">{formError ?? ''}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setFormError(null);
                  setShowAdd(false);
                }}
                className="rounded-md border border-[var(--agq-border-strong)] px-3 py-1.5 text-xs text-[var(--agq-muted)] cursor-pointer"
              >
                {t.cancel}
              </button>
              <button
                type="button"
                onClick={handleCreate}
                className="rounded-md bg-[var(--agq-gold)] px-4 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                {t.saveEntry}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--agq-border)] bg-[var(--agq-surface)] p-1">
          {([
            ['ALL', t.filterAll],
            ['PLANNED', t.filterPlanned],
            ['OPEN', t.filterOpen],
            ['WIN', t.filterWin],
            ['LOSS', t.filterLoss],
          ] as Array<[FilterStatus, string]>).map(([val, lbl]) => (
            <button
              key={val}
              type="button"
              onClick={() => setFilter(val)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                filter === val ? 'bg-[var(--agq-card)] text-[var(--agq-gold)] shadow-xs' : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.searchPlaceholder}
          className="w-full rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] px-3.5 py-2 text-xs text-[var(--agq-ink)] placeholder:text-[var(--agq-subtle)] sm:w-72 focus:border-[var(--agq-gold)] focus:outline-none"
        />
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-[var(--agq-border)] bg-[var(--agq-card)]">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-12 text-center">
            <div className="text-xs font-medium text-[var(--agq-muted)]">
              {entries.length === 0
                ? t.journalEmpty
                : lang === 'ar'
                  ? 'لا توجد صفقات مطابقة للبحث أو الفلتر المحدد.'
                  : 'No trades match the current filter or search query.'}
            </div>
            {entries.length === 0 ? (
              <button
                type="button"
                onClick={() => setShowAdd(true)}
                className="flex items-center gap-1.5 rounded-lg bg-[var(--agq-gold)] px-4 py-2 text-xs font-semibold text-white hover:opacity-90 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t.addManualTrade}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setFilter('ALL');
                  setQuery('');
                }}
                className="rounded-lg border border-[var(--agq-border-strong)] px-3.5 py-1.5 text-xs font-semibold text-[var(--agq-ink)] hover:border-[var(--agq-gold)] cursor-pointer"
              >
                {lang === 'ar' ? 'إعادة ضبط الفلتر' : 'Reset Filters'}
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--agq-border)] bg-[var(--agq-card-soft)]/50 text-[11px] text-[var(--agq-subtle)]">
                  <th className="px-4 py-2.5 text-start font-medium">{lang === 'ar' ? 'الأصل' : 'Asset'}</th>
                  <th className="px-3 py-2.5 text-start font-medium">{t.colDirection}</th>
                  <th className="px-3 py-2.5 text-start font-medium">{t.colPattern}</th>
                  <th className="px-3 py-2.5 text-start font-medium">{t.statusLabel}</th>
                  <th className="px-3 py-2.5 text-end font-medium">{t.entry}</th>
                  <th className="px-3 py-2.5 text-end font-medium">{t.stopLoss}</th>
                  <th className="px-3 py-2.5 text-end font-medium">{t.realizedR}</th>
                  <th className="px-3 py-2.5 text-end font-medium">{t.realizedPnl}</th>
                  <th className="px-4 py-2.5 text-end font-medium" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((entry) => {
                  const isEditing = editingId === entry.id;
                  return (
                    <tr key={entry.id} className="border-b border-[var(--agq-border)] last:border-b-0 align-top transition-colors hover:bg-[var(--agq-card-soft)]/60">
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <div className="font-mono font-semibold text-[var(--agq-ink)]">
                          {entry.symbol} · {entry.interval.toUpperCase()}
                        </div>
                        <div className="text-[11px] font-mono text-[var(--agq-subtle)]">
                          {entry.createdAt.slice(0, 10)}
                        </div>
                      </td>
                      <td className={`px-3 py-2.5 font-medium whitespace-nowrap ${entry.direction === 'BOTTOM_LONG' ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}`}>
                        {entry.direction === 'BOTTOM_LONG' ? t.bottomLong : t.topShort}
                      </td>
                      <td className="px-3 py-2.5 text-[var(--agq-ink)]">
                        <div>{entry.patternLabel}</div>
                        {isEditing ? (
                          <input
                            type="text"
                            value={editDraft.notes}
                            onChange={(e) => setEditDraft({ ...editDraft, notes: e.target.value })}
                            placeholder={t.journalNotes}
                            className="mt-1 w-full min-w-[160px] rounded border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2 py-1 text-[11px] text-[var(--agq-ink)]"
                          />
                        ) : (
                          entry.notes && (
                            <div className="mt-0.5 max-w-[240px] truncate text-[11px] text-[var(--agq-subtle)]">
                              {entry.notes}
                            </div>
                          )
                        )}
                      </td>
                      <td className={`px-3 py-2.5 font-semibold whitespace-nowrap ${statusTone(entry.status)}`}>
                        {isEditing && !isTerminalJournalStatus(entry.status) ? (
                          <select
                            value={editDraft.status}
                            onChange={(e) => setEditDraft({ ...editDraft, status: e.target.value as JournalEntry['status'] })}
                            className="rounded border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2 py-1 text-[11px] text-[var(--agq-ink)]"
                          >
                            <option value="PLANNED">{statusLabel('PLANNED')}</option>
                            <option value="OPEN">{statusLabel('OPEN')}</option>
                            <option value="WIN">{statusLabel('WIN')}</option>
                            <option value="LOSS">{statusLabel('LOSS')}</option>
                            <option value="BREAKEVEN">{statusLabel('BREAKEVEN')}</option>
                          </select>
                        ) : (
                          statusLabel(entry.status)
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-end font-mono tabular-nums text-[var(--agq-gold)]">
                        {formatPrice(entry.entry, entry.symbol)}
                      </td>
                      <td className="px-3 py-2.5 text-end font-mono tabular-nums text-[var(--agq-bear)]">
                        {formatPrice(entry.stopLoss, entry.symbol)}
                      </td>
                      <td className="px-3 py-2.5 text-end font-mono tabular-nums">
                        {isEditing && !isTerminalJournalStatus(entry.status) ? (
                          <input
                            type="number"
                            step={0.1}
                            value={editDraft.realizedR}
                            onChange={(e) => setEditDraft({ ...editDraft, realizedR: e.target.value })}
                            className="w-20 rounded border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2 py-1 text-end text-[11px] text-[var(--agq-ink)]"
                            placeholder="e.g. 2.5"
                          />
                        ) : entry.realizedR !== undefined ? (
                          <span className={entry.realizedR >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}>
                            {entry.realizedR >= 0 ? '+' : ''}{entry.realizedR.toFixed(2)}R
                          </span>
                        ) : (
                          <span className="text-[var(--agq-subtle)]">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-end font-mono tabular-nums">
                        {isEditing && !isTerminalJournalStatus(entry.status) ? (
                          <input
                            type="number"
                            value={editDraft.realizedPnl}
                            onChange={(e) => setEditDraft({ ...editDraft, realizedPnl: e.target.value })}
                            className="w-24 rounded border border-[var(--agq-border-strong)] bg-[var(--agq-card-soft)] px-2 py-1 text-end text-[11px] text-[var(--agq-ink)]"
                            placeholder="USD"
                          />
                        ) : entry.realizedPnl !== undefined ? (
                          <span className={entry.realizedPnl >= 0 ? 'text-[var(--agq-bull)]' : 'text-[var(--agq-bear)]'}>
                            {formatUsd(entry.realizedPnl)}
                          </span>
                        ) : (
                          <span className="text-[var(--agq-subtle)]">—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-end whitespace-nowrap">
                        {isEditing ? (
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                if (isTerminalJournalStatus(entry.status)) {
                                  onUpdate(entry.id, { notes: editDraft.notes });
                                  setEditingId(null);
                                  return;
                                }
                                const parsedR = editDraft.realizedR === '' ? undefined : Number(editDraft.realizedR);
                                const r = parsedR !== undefined && Number.isFinite(parsedR) ? parsedR : undefined;
                                const parsedPnl = editDraft.realizedPnl === '' ? undefined : Number(editDraft.realizedPnl);
                                const pnl =
                                  parsedPnl !== undefined && Number.isFinite(parsedPnl)
                                    ? parsedPnl
                                    : r !== undefined
                                      ? Number((r * entry.riskUsd).toFixed(2))
                                      : undefined;
                                onUpdate(entry.id, {
                                  status: editDraft.status,
                                  realizedR: r,
                                  realizedPnl: pnl,
                                  notes: editDraft.notes,
                                });
                                setEditingId(null);
                              }}
                              className="rounded bg-[var(--agq-gold)] px-2 py-1 text-[11px] font-semibold text-white cursor-pointer"
                            >
                              {t.saveEntry}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="rounded border border-[var(--agq-border-strong)] px-2 py-1 text-[11px] text-[var(--agq-muted)] cursor-pointer"
                            >
                              {t.cancel}
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(entry.id);
                                setEditDraft({
                                  status: entry.status,
                                  realizedR: entry.realizedR !== undefined ? String(entry.realizedR) : '',
                                  realizedPnl: entry.realizedPnl !== undefined ? String(entry.realizedPnl) : '',
                                  notes: entry.notes,
                                });
                              }}
                              className="rounded border border-[var(--agq-border-strong)] px-2 py-1 text-[11px] text-[var(--agq-ink)] hover:border-[var(--agq-gold)] hover:text-[var(--agq-gold)] cursor-pointer"
                            >
                              {isTerminalJournalStatus(entry.status) ? (lang === 'ar' ? 'ملاحظة' : 'Note') : t.closeTrade}
                            </button>
                            <button
                              type="button"
                              onClick={() => onDelete(entry.id)}
                              className="rounded p-1 text-[var(--agq-subtle)] hover:text-[var(--agq-bear)] cursor-pointer"
                              aria-label={t.deleteBtn}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
