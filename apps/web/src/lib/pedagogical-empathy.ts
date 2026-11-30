/**
 * Pure empathetic pedagogical language mapper (R3_CONTRACTS.md Section 6).
 *
 * Intentionally free of React/Next runtime imports so it can be unit-tested
 * directly by Node's native TypeScript type stripping (`node --test`).
 *
 * Strict lexical rules:
 * - Never expose raw `decision_reason` strings or technical decimals to students.
 * - Never render anxiety-inducing or punitive phrases in student-facing UI.
 */

import type { components } from "../../../../packages/contracts/typescript/src/schema";

export type ReasonCode =
  | "COLD_START_INITIAL"
  | "SCHEDULED_CANONICAL"
  | "BELOW_CONSOLIDATION_THRESHOLD"
  | "PROJECTED_DECAY_WINDOW"
  | "TEACHER_ASSIGNED";

export type RetentionBand =
  | "consolidated"
  | "ideal_review"
  | "suggested_reinforcement"
  | "exploring";

export type RetentionBadgeVariant =
  | "success"
  | "info"
  | "warning"
  | "secondary";

export type RecommendationStatus =
  components["schemas"]["RecommendationStatusEnum"];

export type RecommendationMethod =
  components["schemas"]["RecommendationMethodEnum"];

export interface ReasonCodeMapping {
  code: ReasonCode | "UNKNOWN";
  label: string;
  description: string;
  shortDescription: string;
}

export interface RetentionBandMapping {
  band: RetentionBand | "UNKNOWN";
  badgeLabel: string;
  variant: RetentionBadgeVariant;
  copy: string;
}

export interface RecommendationStatusMapping {
  status: RecommendationStatus | "unknown";
  label: string;
  variant: "success" | "info" | "warning" | "secondary" | "default";
  isActive: boolean;
  isInProgress: boolean;
  isTerminal: boolean;
}

const REASON_CODE_CATALOG: Record<ReasonCode, Omit<ReasonCodeMapping, "code">> = {
  COLD_START_INITIAL: {
    label: "En exploración",
    description:
      "Buen punto de partida para conocer este tema y personalizar tus repasos.",
    shortDescription: "Buen punto de partida para personalizar tus repasos.",
  },
  SCHEDULED_CANONICAL: {
    label: "Repaso programado",
    description: "Este tema forma parte de tu calendario inicial de repaso.",
    shortDescription: "Parte de tu calendario inicial de repaso.",
  },
  BELOW_CONSOLIDATION_THRESHOLD: {
    label: "Refuerzo sugerido",
    description:
      "Concepto por consolidar. Te sugerimos una breve lectura para fijar ideas clave.",
    shortDescription: "Breve lectura para reforzar y fijar ideas clave.",
  },
  PROJECTED_DECAY_WINDOW: {
    label: "Momento ideal",
    description:
      "Oportunidad recomendada para refrescar este concepto antes de que pierda fuerza.",
    shortDescription: "Momento ideal para refrescar este concepto hoy.",
  },
  TEACHER_ASSIGNED: {
    label: "Sugerido por tu docente",
    description: "Tu docente ha incluido este tema en tu plan de práctica.",
    shortDescription: "Tu docente incluyó este tema en tu plan.",
  },
};

const REASON_CODE_FALLBACK: ReasonCodeMapping = {
  code: "UNKNOWN",
  label: "Repaso sugerido",
  description:
    "Actividad recomendada dentro de tu plan para seguir fortaleciendo este tema.",
  shortDescription: "Repaso breve sugerido para consolidar este tema.",
};

const RETENTION_BAND_CATALOG: Record<
  RetentionBand,
  Omit<RetentionBandMapping, "band">
> = {
  consolidated: {
    badgeLabel: "Consolidado",
    variant: "success",
    copy: "Concepto bien afianzado. Mantén tu buen ritmo.",
  },
  ideal_review: {
    badgeLabel: "Momento ideal para repasar",
    variant: "info",
    copy: "Oportunidad recomendada para refrescar este concepto antes de que decaiga.",
  },
  suggested_reinforcement: {
    badgeLabel: "Refuerzo sugerido",
    variant: "warning",
    copy: "Concepto por consolidar. Te sugerimos una breve lectura para fijar ideas clave.",
  },
  exploring: {
    badgeLabel: "En exploración",
    variant: "secondary",
    copy: "Concepto en proceso de diagnóstico inicial. Resuelve cuestionarios para personalizar tus repasos.",
  },
};

const RETENTION_BAND_FALLBACK: RetentionBandMapping = {
  band: "UNKNOWN",
  badgeLabel: "En seguimiento",
  variant: "secondary",
  copy: "Tema incluido en tu ruta de aprendizaje para consolidar ideas clave.",
};

export const FORBIDDEN_STUDENT_PHRASES = [
  "alto riesgo de olvido",
  "riesgo de olvido",
  "has olvidado",
  "puntaje crítico",
  "a punto de reprobar",
  "estás a punto de fallar",
] as const;

export function containsForbiddenPedagogicalLanguage(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return false;
  return FORBIDDEN_STUDENT_PHRASES.some((phrase) =>
    normalized.includes(phrase)
  );
}

/**
 * Translates backend `reason_code` into empathetic, student-safe copy.
 * Unknown or null codes fall back safely without exposing `decision_reason`.
 */
export function mapReasonCode(
  reasonCode: string | null | undefined
): ReasonCodeMapping {
  if (!reasonCode || typeof reasonCode !== "string") {
    return REASON_CODE_FALLBACK;
  }
  const normalized = reasonCode.trim().toUpperCase() as ReasonCode;
  const entry = REASON_CODE_CATALOG[normalized];
  if (!entry) {
    return REASON_CODE_FALLBACK;
  }
  return {
    code: normalized,
    ...entry,
  };
}

/**
 * Translates backend `retention_band` into empathetic badge variant and copy.
 */
export function mapRetentionBand(
  retentionBand: string | null | undefined
): RetentionBandMapping {
  if (!retentionBand || typeof retentionBand !== "string") {
    return RETENTION_BAND_FALLBACK;
  }
  const normalized = retentionBand.trim().toLowerCase() as RetentionBand;
  const entry = RETENTION_BAND_CATALOG[normalized];
  if (!entry) {
    return RETENTION_BAND_FALLBACK;
  }
  return {
    band: normalized,
    ...entry,
  };
}

/**
 * Maps recommendation lifecycle status into student-facing badge metadata.
 */
export function mapRecommendationStatus(
  status: RecommendationStatus | string | null | undefined
): RecommendationStatusMapping {
  switch (status) {
    case "in_progress":
      return {
        status: "in_progress",
        label: "En progreso",
        variant: "info",
        isActive: true,
        isInProgress: true,
        isTerminal: false,
      };
    case "pending":
      return {
        status: "pending",
        label: "Pendiente",
        variant: "warning",
        isActive: true,
        isInProgress: false,
        isTerminal: false,
      };
    case "delivered":
      return {
        status: "delivered",
        label: "Disponible",
        variant: "default",
        isActive: true,
        isInProgress: false,
        isTerminal: false,
      };
    case "completed":
      return {
        status: "completed",
        label: "Completado",
        variant: "success",
        isActive: false,
        isInProgress: false,
        isTerminal: true,
      };
    case "expired":
      return {
        status: "expired",
        label: "Expirado",
        variant: "secondary",
        isActive: false,
        isInProgress: false,
        isTerminal: true,
      };
    case "dismissed":
      return {
        status: "dismissed",
        label: "Archivado",
        variant: "secondary",
        isActive: false,
        isInProgress: false,
        isTerminal: true,
      };
    default:
      return {
        status: "unknown",
        label: "En seguimiento",
        variant: "secondary",
        isActive: false,
        isInProgress: false,
        isTerminal: true,
      };
  }
}

/**
 * Translates `selection_method` into student-friendly Spanish without jargon.
 */
export function mapSelectionMethodLabel(
  method: RecommendationMethod | string | null | undefined
): string {
  switch (method) {
    case "predictive_model":
      return "Plan adaptativo personalizado";
    case "rule_based_fallback":
      return "Calendario inicial de repaso";
    case "teacher_assigned":
      return "Asignado por tu docente";
    default:
      return "Plan de práctica";
  }
}
