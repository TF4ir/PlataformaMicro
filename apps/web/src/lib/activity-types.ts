/**
 * Pure metadata helpers for experimental and pedagogical activity types (R4.4).
 *
 * Aligns directly with PostgreSQL `activity_type_enum`:
 * - diagnostic: Baseline diagnostic before adaptive intervention (never hijacked by V02 review quiz linking)
 * - practice: Practice / spaced-repetition quiz eligible for V02 recommendation linking
 * - immediate_assessment: Immediate post-test (day 0) isolated from adaptive review loop
 * - delayed_assessment: Delayed retention post-test (>= 7 days) isolated from adaptive review loop
 * Also provides graceful display labels for legacy M4 activity types.
 */

import type { ActivityType } from "./api/contracts";

export type ExperimentalActivityType =
  | "diagnostic"
  | "practice"
  | "immediate_assessment"
  | "delayed_assessment"
  | "relearning";

export interface ActivityTypeMeta {
  value: ActivityType | string;
  label: string;
  shortLabel: string;
  description: string;
  badgeClassName: string;
  isExperimentalInstrument: boolean;
  isReviewEligible: boolean;
}

export const EXPERIMENTAL_ACTIVITY_TYPE_OPTIONS: readonly ActivityTypeMeta[] = [
  {
    value: "practice",
    label: "Práctica de repaso adaptativo",
    shortLabel: "Práctica",
    description:
      "Cuestionario formativo vinculado automáticamente como comprobación de los repasos del modelo predictivo.",
    badgeClassName: "bg-teal-50 text-teal-800 border-teal-200",
    isExperimentalInstrument: false,
    isReviewEligible: true,
  },
  {
    value: "diagnostic",
    label: "Diagnóstico inicial (Pre-test)",
    shortLabel: "Diagnóstico",
    description:
      "Evaluación diagnóstica base al inicio del curso o unidad. Aislada de los cuestionarios de repaso adaptativo.",
    badgeClassName: "bg-indigo-50 text-indigo-800 border-indigo-200",
    isExperimentalInstrument: true,
    isReviewEligible: false,
  },
  {
    value: "immediate_assessment",
    label: "Evaluación inmediata (Post-test 0 días)",
    shortLabel: "Post-test inmediato",
    description:
      "Instrumento de medición inmediata al cierre del bloque. Nunca es modificado por la política adaptativa.",
    badgeClassName: "bg-sky-50 text-sky-800 border-sky-200",
    isExperimentalInstrument: true,
    isReviewEligible: false,
  },
  {
    value: "delayed_assessment",
    label: "Evaluación diferida (Post-test ≥ 7 días)",
    shortLabel: "Post-test diferido",
    description:
      "Instrumento cuasiexperimental de retención diferida (>= 7 días). Estrictamente excluido del ciclo de repasos.",
    badgeClassName: "bg-violet-50 text-violet-800 border-violet-200",
    isExperimentalInstrument: true,
    isReviewEligible: false,
  },
  {
    value: "relearning",
    label: "Reaprendizaje hasta dominio (≥ 80 %, HE3)",
    shortLabel: "Reaprendizaje",
    description:
      "Actividad de reaprendizaje posterior a la evaluación diferida hasta alcanzar el criterio de dominio configurado (por defecto 80 %).",
    badgeClassName: "bg-emerald-50 text-emerald-800 border-emerald-200",
    isExperimentalInstrument: true,
    isReviewEligible: false,
  },
] as const;

const LEGACY_ACTIVITY_TYPE_MAP: Record<string, ActivityTypeMeta> = {
  formative: {
    value: "formative",
    label: "Formativa general",
    shortLabel: "Formativa",
    description: "Actividad formativa estándar creada por el docente.",
    badgeClassName: "bg-slate-100 text-slate-700 border-slate-200",
    isExperimentalInstrument: false,
    isReviewEligible: false,
  },
  summative: {
    value: "summative",
    label: "Sumativa",
    shortLabel: "Sumativa",
    description: "Evaluación sumativa de cierre.",
    badgeClassName: "bg-amber-50 text-amber-800 border-amber-200",
    isExperimentalInstrument: true,
    isReviewEligible: false,
  },
  remediation: {
    value: "remediation",
    label: "Remediación",
    shortLabel: "Remediación",
    description: "Actividad de refuerzo remedial elegible para repasos.",
    badgeClassName: "bg-teal-50 text-teal-800 border-teal-200",
    isExperimentalInstrument: false,
    isReviewEligible: true,
  },
  retention_check: {
    value: "retention_check",
    label: "Chequeo de retención",
    shortLabel: "Retención",
    description: "Comprobación rápida elegible para repasos adaptativos.",
    badgeClassName: "bg-teal-50 text-teal-800 border-teal-200",
    isExperimentalInstrument: false,
    isReviewEligible: true,
  },
};

export function mapActivityTypeMeta(
  activityType: string | null | undefined,
): ActivityTypeMeta {
  const key = (activityType || "").trim().toLowerCase();
  const matchedExp = EXPERIMENTAL_ACTIVITY_TYPE_OPTIONS.find(
    (item) => item.value === key,
  );
  if (matchedExp) return matchedExp;
  if (key && LEGACY_ACTIVITY_TYPE_MAP[key]) {
    return LEGACY_ACTIVITY_TYPE_MAP[key];
  }
  return {
    value: key || "practice",
    label: activityType || "Práctica",
    shortLabel: activityType || "Práctica",
    description: "Actividad evaluativa registrada en el curso.",
    badgeClassName: "bg-slate-100 text-slate-700 border-slate-200",
    isExperimentalInstrument: false,
    isReviewEligible: false,
  };
}
