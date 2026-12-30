import type { DataQualityReport } from '../../quant/dataQuality';
import type { MarketPathProjection } from '../../quant/marketPath';
import type {
  AnalysisSnapshot,
  BacktestTrade,
  Candle,
  EngineMode,
  EngineSettings,
  Language,
  QuantSignal,
} from '../../quant/types';

export interface ChartOverlays {
  zones: boolean;
  smcFull: boolean;
  ote: boolean;
  signals: boolean;
  ema: boolean;
  sessions: boolean;
  cvd: boolean;
  volumeProfile: boolean;
  radarArcs: boolean;
  sniper: boolean;
}

export interface TradingChartProps {
  snapshot: AnalysisSnapshot | null;
  liveTick: Candle | null;
  subscribeLiveTick?: (listener: (tick: Candle) => void) => () => void;
  selectedSignal: QuantSignal | null;
  trades?: BacktestTrade[];
  isExplicitSelection?: boolean;
  onSelectSignal: (sig: QuantSignal) => void;
  onOpenDesk?: () => void;
  overlays: ChartOverlays;
  lang: Language;
  theme: 'light' | 'dark';
  focusSignalTime: number | null;
  autoFitKey: number;
  jumpLatestKey: number;
  riskUsd?: number;
  settings?: Partial<EngineSettings>;
  livePrice?: number | null;
  isLiveFeed?: boolean;
  engineMode?: EngineMode;
  onToggleEngineMode?: () => void;
  ifcaCounts?: { approved: number; total: number } | null;
  onToggleOverlay?: (key: keyof ChartOverlays) => void;
  onToggleLang?: () => void;
  onToggleTheme?: () => void;
  onChartReadyToggle?: () => void;
  dataQuality?: DataQualityReport | null;
  marketPath?: MarketPathProjection | null;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SignalHitbox {
  x: number;
  y: number;
  w: number;
  h: number;
  signal: QuantSignal;
}

export interface AnnotationInfo {
  code: string;
  price?: number;
  titleAr: string;
  titleEn: string;
  summaryAr: string;
  summaryEn: string;
  tone: 'bull' | 'bear' | 'gold' | 'neutral';
}

export interface AnnotationHitbox {
  x: number;
  y: number;
  w: number;
  h: number;
  info: AnnotationInfo;
}
