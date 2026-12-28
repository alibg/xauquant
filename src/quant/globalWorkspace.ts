/**
 * Dual-Process Global Workspace Coordinator (System 1 <-> System 2)
 *
 * Implements a Global Workspace bottleneck over specialized quantitative
 * modules using Softmax competitive attention:
 *   W_i = exp(s_i / tau) / sum_j exp(s_j / tau)
 *
 * - System 1 (FAST): Low Free Energy, stable BOCPD regime, aligned modules.
 * - System 2 (IGNITION): Elevated surprise, structural break, IFCA veto/scar,
 *   or opposing L2 liquidity triggers deliberate override & damping.
 */

import type { ActiveInferencePolicySummary, ActivePolicyAction } from './activeInferencePolicy';
import type { BocpdSummary } from './bayesianChangepoint';
import type { CausalGateSummary } from './causalGate';
import type { PredictiveCodingSummary } from './predictiveCoding';
import type { CrossScaleTelemetry, QuantSignal } from './types';

export type WorkspaceModuleKey =
  | 'PREDICTIVE'
  | 'CHANGEPOINT'
  | 'ACTIVE_INF'
  | 'CAUSAL'
  | 'IFCA'
  | 'CROSS_SCALE'
  | 'DEPTH'
  | 'TAPE';

export interface WorkspaceAttentionItem {
  key: WorkspaceModuleKey;
  labelAr: string;
  labelEn: string;
  salience: number; // raw competition score
  weight: number; // Softmax attention weight (0..1)
  stance: 'SUPPORT' | 'CAUTION' | 'ALERT';
}

export interface GlobalWorkspaceState {
  mode: 'SYSTEM_1_FAST' | 'SYSTEM_2_IGNITION';
  winningModule: WorkspaceModuleKey;
  winningLabelAr: string;
  winningLabelEn: string;
  dominantAction: ActivePolicyAction;
  /** Normalized Shannon entropy of workspace attention (0..1). */
  attentionEntropy: number;
  /** Combined cognitive size multiplier before final portfolio heat cap. */
  cognitiveSizeScale: number;
  attention: WorkspaceAttentionItem[];
  ignitionReasonAr: string;
  ignitionReasonEn: string;
  predictive: PredictiveCodingSummary;
  bocpd: BocpdSummary;
  policy: ActiveInferencePolicySummary;
  causal: CausalGateSummary;
}

const LABELS: Record<WorkspaceModuleKey, { ar: string; en: string }> = {
  PREDICTIVE: { ar: 'الترميز التنبئي', en: 'Predictive Coding' },
  CHANGEPOINT: { ar: 'كاشف التحوّل', en: 'BOCPD Shift' },
  ACTIVE_INF: { ar: 'الاستدلال النشط', en: 'Active Inference' },
  CAUSAL: { ar: 'البوابة السببية', en: 'Causal Gate' },
  IFCA: { ar: 'المحكمة التنافسية', en: 'IFCA Court' },
  CROSS_SCALE: { ar: 'الرنين متعدد الأطر', en: 'Cross-Scale Physics' },
  DEPTH: { ar: 'عمق السيولة', en: 'L2 Liquidity' },
  TAPE: { ar: 'سجل التنفيذ الحي', en: 'Live Tape Flow' },
};

export function coordinateGlobalWorkspace(params: {
  signal: QuantSignal | null;
  predictive: PredictiveCodingSummary;
  bocpd: BocpdSummary;
  policy: ActiveInferencePolicySummary;
  causal: CausalGateSummary;
  depthBias: 'ALIGNED' | 'OPPOSING' | 'NEUTRAL';
  tapeBias?: 'ALIGNED' | 'OPPOSING' | 'ABSORPTION_SUPPORT' | 'NEUTRAL';
  crossScale?: CrossScaleTelemetry | null;
}): GlobalWorkspaceState {
  const {
    signal,
    predictive,
    bocpd,
    policy,
    causal,
    depthBias,
    tapeBias = 'NEUTRAL',
    crossScale = signal?.crossScale ?? null,
  } = params;

  const ifcaVerdict = signal?.ifca?.verdict ?? null;
  const ifcaAlert = ifcaVerdict === 'SCAR_VETO' || ifcaVerdict === 'DEFENDER_SURVIVES';
  const ifcaSupport = ifcaVerdict === 'COLLAPSE_CONVICTION';

  const csStrongSupport = Boolean(
    crossScale && (crossScale.macroExtremeMatch || crossScale.ltfMicroConfirm || crossScale.crossScaleScore >= 24),
  );
  const csAlert = Boolean(
    crossScale &&
      (crossScale.crossScaleScore <= -15 ||
        (crossScale.hurst > 0.6 && !crossScale.ltfMicroConfirm && !crossScale.macroExtremeMatch)),
  );

  // Compute competitive salience s_i driven by surprise, precision, and conflict
  const proposals: Array<{ key: WorkspaceModuleKey; salience: number; stance: WorkspaceAttentionItem['stance'] }> = [
    {
      key: 'PREDICTIVE',
      salience: Math.min(2.6, 0.55 + predictive.freeEnergy * 0.72 + predictive.complexityKl * 0.35),
      stance:
        predictive.status === 'SURPRISE'
          ? 'ALERT'
          : predictive.status === 'TENSION'
            ? 'CAUTION'
            : 'SUPPORT',
    },
    {
      key: 'CHANGEPOINT',
      salience: Math.min(2.8, 0.45 + bocpd.latest.changepointProb * 3.0 + bocpd.latest.surpriseNats * 0.14),
      stance:
        bocpd.status === 'SHIFT_DETECTED'
          ? 'ALERT'
          : bocpd.status === 'TRANSITION'
            ? 'CAUTION'
            : 'SUPPORT',
    },
    {
      key: 'ACTIVE_INF',
      salience: Math.min(2.4, 0.65 + policy.confidence * 0.95),
      stance:
        policy.bestAction === 'ABSTAIN'
          ? 'ALERT'
          : policy.bestAction === 'WAIT' || policy.bestAction === 'REDUCE'
            ? 'CAUTION'
            : 'SUPPORT',
    },
    {
      key: 'CAUSAL',
      salience: Math.min(2.3, 0.5 + causal.spuriousWarningCount * 0.48 + (causal.invariantScore >= 70 ? 0.45 : 0.2)),
      stance:
        causal.spuriousWarningCount >= 2
          ? 'ALERT'
          : causal.invariantScore < 55
            ? 'CAUTION'
            : 'SUPPORT',
    },
    {
      key: 'IFCA',
      salience: Math.min(2.9, ifcaAlert ? 2.35 : ifcaSupport ? 1.45 : 0.65),
      stance: ifcaAlert ? 'ALERT' : ifcaSupport ? 'SUPPORT' : 'CAUTION',
    },
    {
      key: 'CROSS_SCALE',
      salience: csAlert
        ? 1.9
        : csStrongSupport && crossScale
          ? Math.min(2.25, 1.2 + Math.max(0, crossScale.crossScaleScore) * 0.015)
          : 0.62,
      stance: csAlert ? 'ALERT' : csStrongSupport ? 'SUPPORT' : 'CAUTION',
    },
    {
      key: 'DEPTH',
      salience: depthBias === 'OPPOSING' ? 1.65 : depthBias === 'ALIGNED' ? 1.15 : 0.45,
      stance: depthBias === 'OPPOSING' ? 'ALERT' : depthBias === 'ALIGNED' ? 'SUPPORT' : 'CAUTION',
    },
    {
      key: 'TAPE',
      salience:
        tapeBias === 'OPPOSING'
          ? 1.8
          : tapeBias === 'ABSORPTION_SUPPORT'
            ? 1.55
            : tapeBias === 'ALIGNED'
              ? 1.2
              : 0.42,
      stance:
        tapeBias === 'OPPOSING'
          ? 'ALERT'
          : tapeBias === 'ALIGNED' || tapeBias === 'ABSORPTION_SUPPORT'
            ? 'SUPPORT'
            : 'CAUTION',
    },
  ];

  // Softmax competition across the Global Workspace bottleneck
  const temp = 0.65;
  const maxS = Math.max(...proposals.map((p) => p.salience));
  const exps = proposals.map((p) => Math.exp((p.salience - maxS) / temp));
  const expSum = exps.reduce((a, b) => a + b, 0);

  const attention: WorkspaceAttentionItem[] = proposals
    .map((p, idx) => ({
      key: p.key,
      labelAr: LABELS[p.key].ar,
      labelEn: LABELS[p.key].en,
      salience: Number(p.salience.toFixed(2)),
      weight: Number((exps[idx] / Math.max(1e-9, expSum)).toFixed(3)),
      stance: p.stance,
    }))
    .sort((a, b) => b.weight - a.weight);

  // Normalized Shannon entropy of attention weights (0 = focused, 1 = diffuse)
  const rawEntropy = -attention.reduce(
    (acc, a) => (a.weight > 1e-9 ? acc + a.weight * Math.log(a.weight) : acc),
    0,
  );
  const attentionEntropy = Number((rawEntropy / Math.log(attention.length)).toFixed(2));

  const winner = attention[0];

  // System 2 Ignition triggers on high surprise, structural break, IFCA veto, or conflict
  const igniteReasonsAr: string[] = [];
  const igniteReasonsEn: string[] = [];

  if (predictive.status === 'SURPRISE') {
    igniteReasonsAr.push('مفاجأة هرمية عالية');
    igniteReasonsEn.push('high hierarchical surprise');
  }
  if (bocpd.status === 'SHIFT_DETECTED') {
    igniteReasonsAr.push('تحوّل نظام BOCPD');
    igniteReasonsEn.push('BOCPD regime shift');
  }
  if (ifcaAlert) {
    igniteReasonsAr.push(ifcaVerdict === 'SCAR_VETO' ? 'رفض ذاكرة الندوب' : 'صمود المدافع في IFCA');
    igniteReasonsEn.push(ifcaVerdict === 'SCAR_VETO' ? 'IFCA scar veto' : 'IFCA defender held');
  }
  if (causal.spuriousWarningCount >= 2) {
    igniteReasonsAr.push('عدم ثبات سببي');
    igniteReasonsEn.push('causal instability');
  }
  if (depthBias === 'OPPOSING') {
    igniteReasonsAr.push('ضغط عمق سيولة معاكس');
    igniteReasonsEn.push('opposing L2 depth');
  }
  if (tapeBias === 'OPPOSING') {
    igniteReasonsAr.push('تدفق تنفيذ حي معاكس');
    igniteReasonsEn.push('opposing live tape flow');
  }
  if (csAlert) {
    igniteReasonsAr.push('انحراف زخم متعدد الأطر (Hurst)');
    igniteReasonsEn.push('cross-scale Hurst drift');
  }

  const mode: GlobalWorkspaceState['mode'] =
    igniteReasonsAr.length > 0 || policy.bestAction === 'ABSTAIN' || policy.bestAction === 'WAIT'
      ? 'SYSTEM_2_IGNITION'
      : 'SYSTEM_1_FAST';

  const dominantAction: ActivePolicyAction =
    ifcaVerdict === 'SCAR_VETO'
      ? 'ABSTAIN'
      : bocpd.status === 'SHIFT_DETECTED' && policy.bestAction === 'ENTER'
        ? 'REDUCE'
        : policy.bestAction;

  // Bounded cognitive multiplier combining policy, causal invariance, and System 2 damping
  let cogScale = 1.0;
  if (dominantAction === 'ABSTAIN') {
    cogScale = ifcaVerdict === 'SCAR_VETO' ? 0 : 0.45;
  } else if (dominantAction === 'WAIT') {
    cogScale = 0.65;
  } else if (dominantAction === 'REDUCE') {
    cogScale = 0.78;
  } else {
    cogScale = 1.04;
  }
  cogScale *= causal.causalMultiplier;
  if (bocpd.status === 'SHIFT_DETECTED') cogScale *= 0.82;
  if (predictive.status === 'SURPRISE') cogScale *= 0.82;
  if (csAlert) cogScale *= 0.9;
  else if (csStrongSupport && crossScale && crossScale.crossScaleScore >= 32) cogScale *= 1.05;

  const cognitiveSizeScale =
    ifcaVerdict === 'SCAR_VETO'
      ? 0
      : Number(Math.max(0.42, Math.min(1.22, cogScale)).toFixed(2));

  const ignitionReasonAr =
    mode === 'SYSTEM_2_IGNITION'
      ? igniteReasonsAr.length > 0
        ? `تفعيل النظام 2 (${igniteReasonsAr.join(' + ')}).`
        : 'تفعيل النظام 2 — السياسة المثلى تنتظر تأكيداً إضافياً.'
      : 'النظام 1 نشط — الطاقة الحرة منخفضة والتوافق الهرمي سليم.';

  const ignitionReasonEn =
    mode === 'SYSTEM_2_IGNITION'
      ? igniteReasonsEn.length > 0
        ? `System 2 ignition (${igniteReasonsEn.join(' + ')}).`
        : 'System 2 ignition — optimal policy prefers confirmation.'
      : 'System 1 fast path — low free energy and coherent hierarchy.';

  return {
    mode,
    winningModule: winner.key,
    winningLabelAr: winner.labelAr,
    winningLabelEn: winner.labelEn,
    dominantAction,
    attentionEntropy,
    cognitiveSizeScale,
    attention,
    ignitionReasonAr,
    ignitionReasonEn,
    predictive,
    bocpd,
    policy,
    causal,
  };
}
