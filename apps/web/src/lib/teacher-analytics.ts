/**
 * Pure Teacher Analytics, Sample-Size Rigor & Read-Only Predictive Helpers (TASK R3.5B).
 *
 * Intentionally free of React/Next runtime imports so it can be unit-tested
 * directly with Node's native TypeScript type stripping (`node --test`).
 */

import type {
  AdaptiveCycleSummary,
  NoContentAvailableKCItem,
  TeacherQuestionErrorMetric,
  TopRecommendedKCItem,
} from "./api/contracts";
import type { RetentionBandMapping } from "./pedagogical-empathy";

export const LOW_SAMPLE_MIN_STUDENTS = 5;
export const LOW_SAMPLE_MIN_EVENTS = 15;

export const FORBIDDEN_TEACHER_PII_KEYS = [
  "email",
  "email_address",
  "phone",
  "phone_number",
  "telephone",
  "address",
  "street_address",
  "avatar_url",
  "password",
] as const;

export interface SampleMetadataInput {
  sample_size_students?: number | null;
  sample_size_events?: number | null;
  period_start?: string | null;
  period_end?: string | null;
  low_sample_warning?: boolean | null;
}

export interface FormattedSampleSummary {
  studentsCount: number;
  eventsCount: number;
  periodLabel: string;
  lowSampleWarning: boolean;
  warningTitle: string;
  warningDetail: string;
}

export interface AdaptiveCycleOverview {
  pending: number;
  delivered: number;
  inProgress: number;
  completed: number;
  expired: number;
  dismissed: number;
  total: number;
  topRecommendedKcs: TopRecommendedKCItem[];
  noContentAvailableKcs: NoContentAvailableKCItem[];
}

export interface NormalizedQuestionErrorItem {
  questionId: string;
  questionText: string;
  knowledgeComponentId: string;
  knowledgeComponentName: string;
  activityTitle: string | null;
  totalAnswers: number;
  incorrectAnswers: number;
  correctAnswers: number;
  errorRate: number | null;
  errorRateDisplay: string;
  accuracyRate: number | null;
  sampleSizeStudents: number;
  sampleSizeEvents: number;
  lowSampleWarning: boolean;
}

/**
 * Formats an observed numeric metric safely without fabricating "0%" for null/missing data.
 */
export function formatObservedMetric(
  value: number | null | undefined,
  options?: {
    unit?: string;
    decimals?: number;
    emptyText?: string;
  }
): string {
  const emptyText = options?.emptyText ?? "Sin evidencia aún";
  if (value === null || value === undefined || typeof value !== "number" || !Number.isFinite(value)) {
    return emptyText;
  }
  const decimals = options?.decimals ?? 1;
  const unit = options?.unit ?? "%";
  return `${value.toFixed(decimals)}${unit}`;
}

/**
 * Formats a read-only predictive probability (0..1 or 0..100 safely) for teacher oversight.
 */
export function formatPredictiveProbability(
  value: number | null | undefined
): string {
  if (value === null || value === undefined || typeof value !== "number" || !Number.isFinite(value)) {
    return "Sin estimación aún";
  }
  const pct = value <= 1 && value >= 0 ? value * 100 : value;
  return `${Math.round(pct)}%`;
}

/**
 * Formats temporal range covered by an aggregate calculation.
 */
export function formatSamplePeriod(
  periodStart?: string | null,
  periodEnd?: string | null
): string {
  if (!periodStart && !periodEnd) {
    return "Sin eventos registrados";
  }
  const fmt = (iso: string | null | undefined): string | null => {
    if (!iso) return null;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    return new Intl.DateTimeFormat("es-PE", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(d);
  };
  const startStr = fmt(periodStart);
  const endStr = fmt(periodEnd);
  if (startStr && endStr) {
    return startStr === endStr ? startStr : `${startStr} – ${endStr}`;
  }
  return startStr || endStr || "Sin eventos registrados";
}

/**
 * Builds deterministic sample-size metadata summary and statistical caution message.
 */
export function formatSampleMetadataSummary(
  sample?: SampleMetadataInput | null
): FormattedSampleSummary {
  const studentsCount =
    typeof sample?.sample_size_students === "number" &&
    Number.isFinite(sample.sample_size_students)
      ? Math.max(0, Math.trunc(sample.sample_size_students))
      : 0;
  const eventsCount =
    typeof sample?.sample_size_events === "number" &&
    Number.isFinite(sample.sample_size_events)
      ? Math.max(0, Math.trunc(sample.sample_size_events))
      : 0;

  const computedLowSample =
    studentsCount < LOW_SAMPLE_MIN_STUDENTS || eventsCount < LOW_SAMPLE_MIN_EVENTS;
  const lowSampleWarning =
    typeof sample?.low_sample_warning === "boolean"
      ? sample.low_sample_warning
      : computedLowSample;

  const periodLabel = formatSamplePeriod(sample?.period_start, sample?.period_end);

  const warningTitle =
    eventsCount === 0 || studentsCount === 0
      ? "Sin evidencia suficiente aún"
      : "Muestra pequeña — interpretar con cautela";

  const warningDetail =
    eventsCount === 0 || studentsCount === 0
      ? "Aún no existen respuestas ni intentos registrados para calcular conclusiones."
      : `Muestra actual de ${studentsCount} estudiante(s) y ${eventsCount} evento(s) (umbral sugerido: ≥ ${LOW_SAMPLE_MIN_STUDENTS} estudiantes y ≥ ${LOW_SAMPLE_MIN_EVENTS} eventos). No permite conclusiones fuertes todavía.`;

  return {
    studentsCount,
    eventsCount,
    periodLabel,
    lowSampleWarning,
    warningTitle,
    warningDetail,
  };
}

/**
 * Translates predictive disclaimer codes into clear non-directive teacher copy.
 */
export function mapTeacherPredictiveDisclaimer(
  disclaimerCode?: string | null
): string {
  switch ((disclaimerCode || "").trim().toUpperCase()) {
    case "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE":
    default:
      return "Estimación probabilística de consolidación generada por el motor adaptativo (solo lectura). No constituye una medición directa del olvido ni reemplaza la evaluación observada.";
  }
}

const TEACHER_RETENTION_BANDS: Record<
  "consolidated" | "ideal_review" | "suggested_reinforcement" | "exploring",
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

/**
 * Translates backend `retention_band` into empathetic badge variant and copy without runtime relative imports.
 */
export function mapTeacherRetentionBand(
  retentionBand?: string | null
): RetentionBandMapping {
  if (!retentionBand || typeof retentionBand !== "string") {
    return {
      band: "UNKNOWN",
      badgeLabel: "En seguimiento",
      variant: "secondary",
      copy: "Tema incluido en tu ruta de aprendizaje para consolidar ideas clave.",
    };
  }
  const normalized = retentionBand.trim().toLowerCase();
  if (
    normalized === "consolidated" ||
    normalized === "ideal_review" ||
    normalized === "suggested_reinforcement" ||
    normalized === "exploring"
  ) {
    return {
      band: normalized,
      ...TEACHER_RETENTION_BANDS[normalized],
    };
  }
  return {
    band: "UNKNOWN",
    badgeLabel: "En seguimiento",
    variant: "secondary",
    copy: "Tema incluido en tu ruta de aprendizaje para consolidar ideas clave.",
  };
}

/**
 * Maps student status strings to consistent UI badge variants.
 */
export function mapTeacherStudentStatusBadge(status?: string | null): {
  label: string;
  variant: "success" | "info" | "warning" | "secondary";
} {
  switch ((status || "").trim()) {
    case "Consolidado":
      return { label: "Consolidado", variant: "success" };
    case "En proceso":
      return { label: "En proceso", variant: "info" };
    case "Refuerzo sugerido":
      return { label: "Refuerzo sugerido", variant: "warning" };
    case "Sin evidencia suficiente":
    default:
      return { label: "Sin evidencia suficiente", variant: "secondary" };
  }
}

/**
 * Normalizes `adaptive_cycle` payload into safe non-null counters and KC lists.
 */
export function summarizeAdaptiveCycle(
  cycle?: AdaptiveCycleSummary | null
): AdaptiveCycleOverview {
  const byStatus = cycle?.recommendations_by_status;
  const pending = Math.max(0, Number(byStatus?.pending ?? 0));
  const delivered = Math.max(0, Number(byStatus?.delivered ?? 0));
  const inProgress = Math.max(0, Number(byStatus?.in_progress ?? 0));
  const completed = Math.max(0, Number(byStatus?.completed ?? 0));
  const expired = Math.max(0, Number(byStatus?.expired ?? 0));
  const dismissed = Math.max(0, Number(byStatus?.dismissed ?? 0));
  const total = Math.max(
    0,
    Number(byStatus?.total ?? pending + inProgress + completed + expired + dismissed)
  );

  return {
    pending,
    delivered,
    inProgress,
    completed,
    expired,
    dismissed,
    total,
    topRecommendedKcs: Array.isArray(cycle?.top_recommended_kcs)
      ? cycle.top_recommended_kcs
      : [],
    noContentAvailableKcs: Array.isArray(cycle?.no_content_available_kcs)
      ? cycle.no_content_available_kcs
      : [],
  };
}

/**
 * Normalizes and sorts `top_error_questions` deterministically by error rate and sample size.
 */
export function extractTopErrorQuestions(
  questions?: TeacherQuestionErrorMetric[] | null
): NormalizedQuestionErrorItem[] {
  if (!Array.isArray(questions) || questions.length === 0) {
    return [];
  }

  return questions
    .map((q) => {
      const total = Number(q.total_answers ?? q.sample_size_events ?? 0);
      const incorrect = Number(q.incorrect_answers ?? 0);
      const correct = Number(q.correct_answers ?? 0);
      const stu = Number(q.sample_size_students ?? 0);
      const evts = Number(q.sample_size_events ?? total);
      const errorRate =
        typeof q.error_rate === "number" && Number.isFinite(q.error_rate)
          ? q.error_rate
          : total > 0
            ? Number(((incorrect / total) * 100).toFixed(1))
            : null;
      const accuracyRate =
        typeof q.accuracy_rate === "number" && Number.isFinite(q.accuracy_rate)
          ? q.accuracy_rate
          : total > 0
            ? Number(((correct / total) * 100).toFixed(1))
            : null;

      return {
        questionId: q.question_id,
        questionText: q.question_text,
        knowledgeComponentId: q.knowledge_component_id,
        knowledgeComponentName: q.knowledge_component_name,
        activityTitle: q.activity_title ?? null,
        totalAnswers: total,
        incorrectAnswers: incorrect,
        correctAnswers: correct,
        errorRate,
        errorRateDisplay: formatObservedMetric(errorRate, {
          unit: "%",
          decimals: 1,
          emptyText: "Sin respuestas",
        }),
        accuracyRate,
        sampleSizeStudents: stu,
        sampleSizeEvents: evts,
        lowSampleWarning:
          typeof q.low_sample_warning === "boolean"
            ? q.low_sample_warning
            : stu < LOW_SAMPLE_MIN_STUDENTS || evts < LOW_SAMPLE_MIN_EVENTS,
      };
    })
    .sort((a, b) => {
      const errDiff = (b.errorRate ?? -1) - (a.errorRate ?? -1);
      if (errDiff !== 0) return errDiff;
      return b.sampleSizeEvents - a.sampleSizeEvents;
    });
}

/**
 * Formats teacher API authorization / not-found errors cleanly without leaking cross-section data.
 */
export function formatTeacherErrorGuidance(
  err: unknown,
  resourceLabel = "este recurso"
): {
  status: number | null;
  isAccessDenied: boolean;
  title: string;
  message: string;
} {
  const errObj =
    err && typeof err === "object" ? (err as Record<string, unknown>) : null;
  const status =
    errObj && typeof errObj.status === "number" ? errObj.status : null;
  const detailText =
    errObj && typeof errObj.detail === "string"
      ? errObj.detail
      : err instanceof Error
        ? err.message
        : "";

  if (status === 403) {
    return {
      status: 403,
      isAccessDenied: true,
      title: "Acceso restringido",
      message:
        detailText ||
        `No cuentas con permisos docentes para consultar ${resourceLabel}.`,
    };
  }
  if (status === 404) {
    return {
      status: 404,
      isAccessDenied: true,
      title: "Recurso no encontrado en tus secciones",
      message:
        detailText ||
        `No se encontró ${resourceLabel} dentro de las secciones que tienes asignadas.`,
    };
  }
  return {
    status,
    isAccessDenied: false,
    title: "No se pudieron cargar los datos",
    message:
      detailText ||
      `Ocurrió un error al consultar ${resourceLabel}. Puedes intentar nuevamente.`,
  };
}

/**
 * Inspects serialized teacher data to ensure no forbidden minor PII fields or emails exist.
 */
export function containsForbiddenTeacherPII(
  payload: unknown,
  forbiddenEmails: string[] = []
): boolean {
  if (payload === null || payload === undefined) return false;
  if (Array.isArray(payload)) {
    return payload.some((item) =>
      containsForbiddenTeacherPII(item, forbiddenEmails)
    );
  }
  if (typeof payload === "object") {
    for (const [key, val] of Object.entries(payload)) {
      if (
        (FORBIDDEN_TEACHER_PII_KEYS as readonly string[]).includes(
          key.toLowerCase()
        )
      ) {
        return true;
      }
      if (containsForbiddenTeacherPII(val, forbiddenEmails)) {
        return true;
      }
    }
    return false;
  }
  if (typeof payload === "string") {
    const low = payload.toLowerCase();
    return forbiddenEmails.some(
      (email) => email.trim().length > 0 && low.includes(email.trim().toLowerCase())
    );
  }
  return false;
}

/**
 * Formats teacher-safe CSV rows using student_code / pseudonym without names or emails.
 */
export function buildPseudonymousHeatmapCsv(params: {
  kcs: Array<{ id: string; name: string }>;
  rows: Array<{
    student_code?: string | null;
    section_name: string;
    kcs: Record<string, { accuracy?: number; status?: string }>;
  }>;
}): string {
  const csvLines = [
    ["student_code_pseudo", "section", "kc_name", "observed_accuracy", "status"].join(
      ","
    ),
  ];
  const kcById = new Map(params.kcs.map((k) => [k.id, k.name]));

  for (const row of params.rows) {
    const safeCode = (row.student_code || "sin_codigo").replace(/"/g, '""');
    const safeSection = (row.section_name || "").replace(/"/g, '""');
    for (const [kcId, metric] of Object.entries(row.kcs || {})) {
      const kcName = (kcById.get(kcId) || kcId).replace(/"/g, '""');
      const acc =
        typeof metric?.accuracy === "number" && Number.isFinite(metric.accuracy)
          ? metric.accuracy
          : "";
      const st = String(metric?.status || "").replace(/"/g, '""');
      csvLines.push(
        [`"${safeCode}"`, `"${safeSection}"`, `"${kcName}"`, acc, `"${st}"`].join(
          ","
        )
      );
    }
  }
  return csvLines.join("\n");
}

export interface TeacherWorkflowTabItem<T extends string = string> {
  id: T;
  label: string;
}

export const TEACHER_DASHBOARD_TABS: readonly TeacherWorkflowTabItem<
  "summary" | "adaptive" | "predictive"
>[] = [
  { id: "summary", label: "Resumen" },
  { id: "adaptive", label: "Ciclo adaptativo" },
  { id: "predictive", label: "Estado predictivo" },
] as const;

export const TEACHER_REPORTS_TABS: readonly TeacherWorkflowTabItem<
  "performance" | "questions" | "adaptive"
>[] = [
  { id: "performance", label: "Rendimiento por tema" },
  { id: "questions", label: "Preguntas y evolución" },
  { id: "adaptive", label: "Ciclo adaptativo" },
] as const;

export const TEACHER_STUDENT_DETAIL_TABS: readonly TeacherWorkflowTabItem<
  "topics" | "history"
>[] = [
  { id: "topics", label: "Progreso por tema" },
  { id: "history", label: "Historial y repasos" },
] as const;

export const TEACHER_QUESTIONS_TABS: readonly TeacherWorkflowTabItem<
  "drafts" | "bank" | "jobs"
>[] = [
  { id: "drafts", label: "Borradores por revisar" },
  { id: "bank", label: "Banco aprobado" },
  { id: "jobs", label: "Historial de trabajos" },
] as const;

export interface CompactSamplePillSummary extends FormattedSampleSummary {
  compactLabel: string;
  statusBadgeLabel: string;
}

/**
 * Formats compact header sample pill copy while preserving sample rigor warning & temporal metadata.
 */
export function formatCompactSamplePill(
  sample?: SampleMetadataInput | null
): CompactSamplePillSummary {
  const summary = formatSampleMetadataSummary(sample);
  const statusBadgeLabel = summary.lowSampleWarning
    ? summary.eventsCount === 0 || summary.studentsCount === 0
      ? "Sin muestra"
      : "Muestra pequeña"
    : "Muestra suficiente";
  const compactLabel = `n = ${summary.studentsCount} est. · ${summary.eventsCount} resp. · ${summary.periodLabel}`;

  return {
    ...summary,
    compactLabel,
    statusBadgeLabel,
  };
}
