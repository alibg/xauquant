import { getDefaultSettings } from '../quant/format';
import { recordNonFatal } from './safeError';
import type { EngineSettings, MarketSymbol } from '../quant/types';

export const STORAGE_KEYS = {
  journal: 'agq_journal_v1',
  reports: 'agq_reports_v1',
  settings: 'agq_settings_v4',
  lang: 'agq_lang_v1',
  theme: 'agq_theme_v1',
  engineMode: 'agq_engine_mode_v1',
  autoJournal: 'agq_auto_journal_v1',
  dismissedAutoIds: 'agq_auto_dismissed_v1',
  autoDeepTrain: 'agq_auto_deep_train_v1',
} as const;

export function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch (err) {
    recordNonFatal(`storage:read:${key}`, err);
    return fallback;
  }
}

export function writeJsonStorage<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    recordNonFatal(`storage:write:${key}`, err);
  }
}

export function hydrateSettingsMap(
  raw: Partial<Record<MarketSymbol, Partial<EngineSettings>>> | null | undefined,
): Record<MarketSymbol, EngineSettings> {
  const merged = { ...getDefaultSettings('XAUUSD'), ...(raw?.XAUUSD ?? {}) };
  const rawOffset = merged.brokerPriceOffset;
  merged.brokerPriceOffset =
    typeof rawOffset === 'number' && Number.isFinite(rawOffset)
      ? Math.max(-25, Math.min(25, Number(rawOffset.toFixed(2))))
      : 0;
  merged.newsShieldEnabled = merged.newsShieldEnabled !== false;
  return { XAUUSD: merged };
}
