/**
 * Pure helpers for quasi-experimental study arm detection, countdown timers,
 * empathetic relearning feedback (HE3), and Zod validation for teacher activity setup.
 *
 * Kept dependency-free of React/Next.js internals so Node unit tests can import directly.
 */

import { z } from "zod";

export type StudyCondition =
  | "experimental"
  | "control_no_platform"
  | "control_static";

export type KCRelationshipType =
  | "prerequisite"
  | "related"
  | "corequisite"
  | "part_of";

export const STUDY_CONDITION_CHANGED_EVENT = "nexo:study-condition-changed";

export function isControlStudyCondition(
  condition: string | null | undefined,
): boolean {
  const key = (condition || "").trim().toLowerCase();
  return key === "control_no_platform" || key === "control_static";
}

export function mapStudyConditionLabel(
  condition: string | null | undefined,
): string {
  switch ((condition || "").trim().toLowerCase()) {
    case "control_no_platform":
      return "Grupo Control (sin plataforma adaptativa)";
    case "control_static":
      return "Grupo Control (material estático)";
    default:
      return "Grupo Experimental (adaptativo)";
  }
}

export function mapStudyConditionShortLabel(
  condition: string | null | undefined,
): string {
  return isControlStudyCondition(condition)
    ? "Grupo Control"
    : "Grupo Experimental";
}

export function mapFeedbackPolicyLabel(
  policy: string | null | undefined,
): string {
  switch ((policy || "").trim().toLowerCase()) {
    case "immediate_with_explanation":
      return "Inmediata";
    case "after_deadline":
      return "Después de fecha límite";
    case "upon_completion":
    default:
      return "Al completar intento";
  }
}

/**
 * Compute remaining whole seconds anchored to the server `started_at` timestamp.
 */
export function computeRemainingSeconds(
  startedAtIso: string | null | undefined,
  timeLimitMinutes: number | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  if (!startedAtIso || !timeLimitMinutes || timeLimitMinutes <= 0) {
    return null;
  }
  const startMs = Date.parse(startedAtIso);
  if (!Number.isFinite(startMs)) {
    return null;
  }
  const deadlineMs = startMs + timeLimitMinutes * 60_000;
  return Math.max(0, Math.floor((deadlineMs - nowMs) / 1000));
}

export function formatCountdownTimer(remainingSeconds: number): string {
  const safe = Math.max(0, Math.floor(remainingSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export interface RelearningFeedbackCopyInput {
  score: number;
  criterion: number;
  criterionMet: boolean;
  attemptsUsed: number;
  maxAttempts: number;
  cumulativeSeconds: number;
}

export interface RelearningFeedbackCopy {
  badgeLabel: string;
  headline: string;
  description: string;
  canRetry: boolean;
  ctaLabel: string | null;
}

/**
 * Build empathetic, growth-mindset copy for HE3 relearning-to-criterion activities.
 * Never uses negative/punitive framing.
 */
export function buildRelearningFeedbackCopy(
  input: RelearningFeedbackCopyInput,
): RelearningFeedbackCopy {
  const scoreRounded = Math.round(input.score * 10) / 10;
  const critRounded = Math.round(input.criterion * 10) / 10;
  const canRetry = !input.criterionMet && input.attemptsUsed < input.maxAttempts;

  if (input.criterionMet) {
    return {
      badgeLabel: `Meta consolidada (≥ ${critRounded}%)`,
      headline: "¡Excelente consolidación de aprendizaje!",
      description: `Alcanzaste ${scoreRounded}% en ${input.attemptsUsed} ${
        input.attemptsUsed === 1 ? "intento" : "intentos"
      } y cumpliste la meta de reaprendizaje.`,
      canRetry: false,
      ctaLabel: null,
    };
  }

  if (canRetry) {
    const remaining = Math.max(0, input.maxAttempts - input.attemptsUsed);
    return {
      badgeLabel: "En consolidación",
      headline: `¡Buen avance! Llevas ${scoreRounded}% de una meta de ${critRounded}%`,
      description: `Puedes realizar un nuevo intento para afianzar estos conceptos (te quedan ${remaining} ${
        remaining === 1 ? "intento" : "intentos"
      }).`,
      canRetry: true,
      ctaLabel: "Realizar nuevo intento de reaprendizaje",
    };
  }

  return {
    badgeLabel: "Ciclo finalizado",
    headline: `Completaste los ${input.attemptsUsed} intentos de reaprendizaje`,
    description: `Tu último puntaje fue ${scoreRounded}% (meta de referencia: ${critRounded}%). Revisa tus respuestas para reforzar cada idea clave.`,
    canRetry: false,
    ctaLabel: null,
  };
}

/**
 * Convert a local datetime-local input value into an ISO UTC string, or null when blank.
 */
export function localDateTimeToIso(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const dt = new Date(trimmed);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString();
}

/**
 * Convert an ISO timestamp into a `datetime-local` input value (YYYY-MM-DDTHH:mm).
 */
export function isoToLocalDateTimeInput(value: string | null | undefined): string {
  if (!value) return "";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(
    dt.getHours(),
  )}:${pad(dt.getMinutes())}`;
}

export const teacherActivityConfigSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, "El título debe tener al menos 3 caracteres.")
      .max(200, "El título no puede superar los 200 caracteres."),
    activity_type: z.enum([
      "diagnostic",
      "practice",
      "immediate_assessment",
      "delayed_assessment",
      "formative",
      "summative",
      "remediation",
      "retention_check",
      "relearning",
    ]),
    feedback_policy: z.enum([
      "immediate_with_explanation",
      "upon_completion",
      "after_deadline",
    ]),
    max_attempts: z
      .number()
      .int("El límite de intentos debe ser un número entero.")
      .min(1, "Debe permitir al menos 1 intento.")
      .max(20, "Máximo 20 intentos permitidos."),
    time_limit_minutes: z
      .number()
      .int("El tiempo límite debe ser un número entero en minutos.")
      .min(1, "El tiempo límite mínimo es 1 minuto.")
      .max(180, "El tiempo límite máximo es 180 minutos.")
      .nullable()
      .optional(),
    available_from: z.string().nullable().optional(),
    available_until: z.string().nullable().optional(),
    mastery_criterion_percent: z
      .number()
      .min(50, "El criterio de dominio debe ser al menos 50%.")
      .max(100, "El criterio de dominio no puede superar 100%.")
      .nullable()
      .optional(),
  })
  .superRefine((data, ctx) => {
    const fromMs = data.available_from ? Date.parse(data.available_from) : NaN;
    const untilMs = data.available_until ? Date.parse(data.available_until) : NaN;

    if (data.available_from && Number.isNaN(fromMs)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["available_from"],
        message: "La fecha de inicio no es válida.",
      });
    }
    if (data.available_until && Number.isNaN(untilMs)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["available_until"],
        message: "La fecha de cierre no es válida.",
      });
    }
    if (
      data.available_from &&
      data.available_until &&
      !Number.isNaN(fromMs) &&
      !Number.isNaN(untilMs) &&
      untilMs <= fromMs
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["available_until"],
        message: "La fecha de cierre debe ser posterior a la fecha de inicio.",
      });
    }
    if (data.feedback_policy === "after_deadline" && !data.available_until) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["available_until"],
        message:
          "Define una fecha de cierre para usar la política 'Después de la fecha límite'.",
      });
    }
  });
