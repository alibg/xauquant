import { Globe, Moon, RotateCcw, Scale, Sun, Volume2, VolumeX } from 'lucide-react';
import { getDefaultSettings } from '../quant/format';
import type { EngineMode, EngineSettings, Language } from '../quant/types';
import { SwitchKnob } from './desk/DeskPrimitives';

interface MenuSettingsPanelProps {
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  engineMode: EngineMode;
  onToggleEngineMode: () => void;
  soundAlerts: boolean;
  onToggleSound: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  lang: Language;
  onToggleLang: () => void;
  autoSyncEnabled: boolean;
  onToggleAutoSync: () => void;
}

const BALANCE_PRESETS = [1000, 5000, 10000, 25000] as const;
const RISK_PRESETS = [0.5, 1, 1.5, 2] as const;
const TP_OPTIONS: Array<EngineSettings['targetTp']> = ['TP1', 'TP2', 'TP3'];

export function MenuSettingsPanel({
  settings,
  onUpdateSettings,
  engineMode,
  onToggleEngineMode,
  soundAlerts,
  onToggleSound,
  theme,
  onToggleTheme,
  lang,
  onToggleLang,
  autoSyncEnabled,
  onToggleAutoSync,
}: MenuSettingsPanelProps) {
  const isAr = lang === 'ar';
  const riskUsd = Number(
    ((settings.accountBalance * settings.riskPerTradePct) / 100).toFixed(2),
  );

  const handleResetDefaults = () => {
    const def = getDefaultSettings('XAUUSD');
    onUpdateSettings({
      accountBalance: def.accountBalance,
      riskPerTradePct: def.riskPerTradePct,
      targetTp: def.targetTp,
      highPrecisionOnly: def.highPrecisionOnly,
      usePartialTp: def.usePartialTp,
      useBreakeven: def.useBreakeven,
      newsShieldEnabled: true,
      brokerPriceOffset: 0,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {/* 1) CAPITAL & RISK MANAGEMENT */}
      <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--agq-border)] px-4 py-3">
          <h3 className="text-[12.5px] font-extrabold text-[var(--agq-ink)]">
            {isAr ? 'رأس المال والمخاطر' : 'Capital & Risk'}
          </h3>
          <span
            dir="ltr"
            className="font-mono text-[11px] font-extrabold tabular-nums text-[var(--agq-gold)]"
          >
            ${riskUsd.toLocaleString('en-US')} / {isAr ? 'صفقة' : 'trade'}
          </span>
        </div>

        <div className="divide-y divide-[var(--agq-border)]">
          {/* Account Balance */}
          <div className="flex flex-col gap-2.5 px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="agq-menu-balance"
                className="text-[11.5px] font-bold text-[var(--agq-ink)]"
              >
                {isAr ? 'رصيد الحساب ($)' : 'Account Balance ($)'}
              </label>
              <input
                id="agq-menu-balance"
                type="number"
                min={100}
                step={100}
                dir="ltr"
                value={settings.accountBalance}
                onChange={(e) => {
                  const parsed = Number.parseFloat(e.target.value);
                  if (Number.isFinite(parsed) && parsed >= 100) {
                    onUpdateSettings({ accountBalance: Math.round(parsed) });
                  }
                }}
                className="h-9 w-28 rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-bg)] px-2.5 text-center font-mono text-[12px] font-bold tabular-nums text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-4 gap-1 rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-surface)] p-1" dir="ltr">
              {BALANCE_PRESETS.map((val) => {
                const active = settings.accountBalance === val;
                return (
                  <button
                    key={val}
                    type="button"
                    onClick={() => onUpdateSettings({ accountBalance: val })}
                    className={`h-8 rounded-lg font-mono text-[11px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[var(--agq-ink)] text-[var(--agq-card)] shadow-sm'
                        : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                    }`}
                  >
                    ${val >= 1000 ? `${val / 1000}K` : val}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Risk Per Trade % */}
          <div className="flex flex-col gap-2 px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-bold text-[var(--agq-ink)]">
                {isAr ? 'المخاطرة لكل صفقة' : 'Risk per Trade'}
              </span>
              <span dir="ltr" className="font-mono text-[11px] font-extrabold text-[var(--agq-ink)] tabular-nums">
                {settings.riskPerTradePct}%
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1 rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-surface)] p-1" dir="ltr">
              {RISK_PRESETS.map((pct) => {
                const active = Math.abs(settings.riskPerTradePct - pct) < 0.01;
                return (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => onUpdateSettings({ riskPerTradePct: pct })}
                    className={`h-8 rounded-lg font-mono text-[11px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[var(--agq-ink)] text-[var(--agq-card)] shadow-sm'
                        : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                    }`}
                  >
                    {pct}%
                  </button>
                );
              })}
            </div>
          </div>

          {/* Default Target TP */}
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="text-[11.5px] font-bold text-[var(--agq-ink)]">
              {isAr ? 'الهدف الافتراضي' : 'Default Target'}
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-surface)] p-1 shrink-0" dir="ltr">
              {TP_OPTIONS.map((tp) => {
                const active = settings.targetTp === tp;
                return (
                  <button
                    key={tp}
                    type="button"
                    onClick={() => onUpdateSettings({ targetTp: tp })}
                    className={`h-8 min-w-[44px] rounded-lg px-2 font-mono text-[11px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[var(--agq-ink)] text-[var(--agq-card)] shadow-sm'
                        : 'text-[var(--agq-muted)] hover:text-[var(--agq-ink)]'
                    }`}
                  >
                    {tp}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 2) EXECUTION & SIGNAL RULES */}
      <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
        <div className="border-b border-[var(--agq-border)] px-4 py-3">
          <h3 className="text-[12.5px] font-extrabold text-[var(--agq-ink)]">
            {isAr ? 'قواعد المحرك والتنفيذ' : 'Engine & Execution'}
          </h3>
        </div>

        <div className="divide-y divide-[var(--agq-border)]">
          {/* Engine Mode */}
          <button
            type="button"
            onClick={onToggleEngineMode}
            className="flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <Scale className="h-4 w-4 shrink-0 text-[var(--agq-gold)]" />
              <div className="flex min-w-0 flex-col">
                <span className="text-[12px] font-bold text-[var(--agq-ink)]">
                  {isAr ? 'وضع المحرك' : 'Engine Mode'}
                </span>
                <span className="mt-0.5 text-[10.5px] text-[var(--agq-muted)]">
                  {engineMode === 'IFCA'
                    ? isAr
                      ? 'IFCA · تحكيم المحكمة والمخاطر الموحدة'
                      : 'IFCA · Court & Unified Risk Gate'
                    : isAr
                      ? 'الوضع الأساسي · جميع الإشارات الكمية'
                      : 'Baseline · All Quant Signals'}
                </span>
              </div>
            </div>
            <span
              dir="ltr"
              className="shrink-0 font-mono text-[11px] font-extrabold text-[var(--agq-gold)]"
            >
              {engineMode}
            </span>
          </button>

          {/* High Precision */}
          <button
            type="button"
            onClick={() =>
              onUpdateSettings({ highPrecisionOnly: !settings.highPrecisionOnly })
            }
            className="flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
          >
            <div className="flex min-w-0 flex-col">
              <span className="text-[12px] font-bold text-[var(--agq-ink)]">
                {isAr ? 'إشارات الدقة العالية فقط' : 'High-Precision Only'}
              </span>
              <span className="mt-0.5 text-[10.5px] text-[var(--agq-muted)]">
                {isAr ? 'حصر التنبيهات بدرجة A+ / A' : 'Filter to top A+ / A setups'}
              </span>
            </div>
            <SwitchKnob on={settings.highPrecisionOnly} />
          </button>

          {/* Partial TP */}
          <button
            type="button"
            onClick={() => onUpdateSettings({ usePartialTp: !settings.usePartialTp })}
            className="flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
          >
            <div className="flex min-w-0 flex-col">
              <span className="text-[12px] font-bold text-[var(--agq-ink)]">
                {isAr ? 'جني الربح الجزئي' : 'Partial Take-Profit'}
              </span>
              <span className="mt-0.5 text-[10.5px] text-[var(--agq-muted)]">
                {isAr ? 'تأمين نصف العقود عند TP1' : 'Scale out 50% at TP1'}
              </span>
            </div>
            <SwitchKnob on={settings.usePartialTp} />
          </button>

          {/* Breakeven */}
          <button
            type="button"
            onClick={() => onUpdateSettings({ useBreakeven: !settings.useBreakeven })}
            className="flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
          >
            <div className="flex min-w-0 flex-col">
              <span className="text-[12px] font-bold text-[var(--agq-ink)]">
                {isAr ? 'نقل الوقف للتعادل' : 'Auto Breakeven'}
              </span>
              <span className="mt-0.5 text-[10.5px] text-[var(--agq-muted)]">
                {isAr ? 'تأمين الدخول بعد تحقيق TP1' : 'Move stop to entry after TP1'}
              </span>
            </div>
            <SwitchKnob on={settings.useBreakeven} />
          </button>

          {/* Economic News Shield */}
          <button
            type="button"
            onClick={() =>
              onUpdateSettings({
                newsShieldEnabled: settings.newsShieldEnabled === false,
              })
            }
            className="flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
          >
            <div className="flex min-w-0 flex-col">
              <span className="text-[12px] font-bold text-[var(--agq-ink)]">
                {isAr ? 'درع الأخبار الاقتصادية' : 'Economic News Shield'}
              </span>
              <span className="mt-0.5 text-[10.5px] text-[var(--agq-muted)]">
                {isAr
                  ? 'حظر الدخول 20 د قبل / 10 د بعد الأخبار القوية'
                  : 'Lock entries around high-impact news'}
              </span>
            </div>
            <SwitchKnob on={settings.newsShieldEnabled !== false} />
          </button>

          {/* Broker Price Offset */}
          <div className="flex min-h-[56px] items-center justify-between gap-3 px-4 py-3">
            <div className="flex min-w-0 flex-col">
              <span className="text-[12px] font-bold text-[var(--agq-ink)]">
                {isAr ? 'معايرة فرق الوسيط ($)' : 'Broker Offset ($)'}
              </span>
              <span className="mt-0.5 text-[10.5px] text-[var(--agq-muted)]">
                {isAr ? 'مطابقة سعر الشارت مع وسيطك' : 'Align feed price with your broker'}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5" dir="ltr">
              <input
                type="number"
                step="0.10"
                min="-25"
                max="25"
                value={settings.brokerPriceOffset ?? 0}
                onChange={(e) => {
                  const parsed = Number.parseFloat(e.target.value);
                  const clamped = Number.isFinite(parsed)
                    ? Math.max(-25, Math.min(25, Number(parsed.toFixed(2))))
                    : 0;
                  onUpdateSettings({ brokerPriceOffset: clamped });
                }}
                aria-label={isAr ? 'معايرة فرق الوسيط' : 'Broker price offset'}
                className="h-9 w-20 rounded-lg border border-[var(--agq-border-strong)] bg-[var(--agq-bg)] px-2 text-center font-mono text-[12px] font-bold tabular-nums text-[var(--agq-ink)] focus:border-[var(--agq-gold)] focus:outline-none"
              />
              {(settings.brokerPriceOffset ?? 0) !== 0 && (
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ brokerPriceOffset: 0 })}
                  title={isAr ? 'إعادة ضبط إلى 0' : 'Reset to 0'}
                  className="h-9 rounded-lg border border-[var(--agq-border-strong)] px-2.5 font-mono text-[11px] font-bold text-[var(--agq-muted)] hover:text-[var(--agq-ink)] cursor-pointer"
                >
                  0
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 3) PREFERENCES & CLOUD SYNC */}
      <section className="overflow-hidden rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] shadow-sm">
        <div className="border-b border-[var(--agq-border)] px-4 py-3">
          <h3 className="text-[12.5px] font-extrabold text-[var(--agq-ink)]">
            {isAr ? 'التفضيلات والمزامنة' : 'Preferences & Sync'}
          </h3>
        </div>

        <div className="divide-y divide-[var(--agq-border)]">
          <button
            type="button"
            onClick={onToggleAutoSync}
            className="flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
          >
            <div className="flex min-w-0 flex-col">
              <span className="text-[12px] font-bold text-[var(--agq-ink)]">
                {isAr ? 'التسجيل التلقائي في Firebase' : 'Auto-Log to Firebase'}
              </span>
              <span className="mt-0.5 text-[10.5px] text-[var(--agq-muted)]">
                {isAr ? 'مزامنة الصفقات تلقائياً لمعايرة المحرك' : 'Sync setups to cloud journal'}
              </span>
            </div>
            <SwitchKnob on={autoSyncEnabled} />
          </button>

          <button
            type="button"
            onClick={onToggleSound}
            className="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
          >
            <span className="flex items-center gap-2.5 text-[12px] font-bold text-[var(--agq-ink)]">
              {soundAlerts ? (
                <Volume2 className="h-4 w-4 shrink-0 text-[var(--agq-bull)]" />
              ) : (
                <VolumeX className="h-4 w-4 shrink-0 text-[var(--agq-muted)]" />
              )}
              <span>{isAr ? 'التنبيهات الصوتية' : 'Sound Alerts'}</span>
            </span>
            <SwitchKnob on={soundAlerts} />
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            className="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
          >
            <span className="flex items-center gap-2.5 text-[12px] font-bold text-[var(--agq-ink)]">
              {theme === 'light' ? (
                <Moon className="h-4 w-4 shrink-0 text-[var(--agq-gold)]" />
              ) : (
                <Sun className="h-4 w-4 shrink-0 text-[var(--agq-gold)]" />
              )}
              <span>{isAr ? 'المظهر العام' : 'Appearance'}</span>
            </span>
            <span className="text-[11px] font-bold text-[var(--agq-muted)]">
              {theme === 'light'
                ? isAr
                  ? 'نهاري · التبديل لليلي'
                  : 'Light · Switch Dark'
                : isAr
                  ? 'ليلي · التبديل للنهاري'
                  : 'Dark · Switch Light'}
            </span>
          </button>

          <button
            type="button"
            onClick={onToggleLang}
            className="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-[var(--agq-surface)]/45 cursor-pointer"
          >
            <span className="flex items-center gap-2.5 text-[12px] font-bold text-[var(--agq-ink)]">
              <Globe className="h-4 w-4 shrink-0 text-[var(--agq-gold)]" />
              <span>{isAr ? 'لغة المنصة' : 'Language'}</span>
            </span>
            <span className="text-[11px] font-bold text-[var(--agq-gold)]">
              {isAr ? 'العربية · English' : 'English · العربية'}
            </span>
          </button>
        </div>
      </section>

      {/* Reset to Defaults */}
      <button
        type="button"
        onClick={handleResetDefaults}
        className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] text-[11.5px] font-bold text-[var(--agq-muted)] transition-colors hover:border-[var(--agq-gold-border)] hover:text-[var(--agq-ink)] cursor-pointer"
      >
        <RotateCcw className="h-3.5 w-3.5" />
        <span>{isAr ? 'استعادة الإعدادات الافتراضية' : 'Restore Default Settings'}</span>
      </button>
    </div>
  );
}
