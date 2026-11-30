/**
 * Pure student learning-plan state resolution, formatting, and contract helpers.
 *
 * Intentionally free of React/Next runtime imports so all 8 `plan_state` flows,
 * cold-start vs cooldown differentiation, and payload parsing can be tested directly
 * with `node --test`.
 */

import type { components } from "../../../../packages/contracts/typescript/src/schema";

export type PlanState = components["schemas"]["PlanStateEnum"];
export type RecommendationItem = components["schemas"]["RecommendationItemResponse"];
export type RecommendationStartResponse =
  components["schemas"]["RecommendationStartResponse"];
export type ColdStartContext = components["schemas"]["ColdStartContext"];
export type StudentDashboardContract =
  components["schemas"]["StudentDashboardResponse"];

export interface DashboardSummaryCards {
  availableMicrocontents: number | null;
  pendingActivities: number | null;
  completedQuizzes: number | null;
  pendingReviews: number | null;
  inProgressReviews: number | null;
}

export interface ParsedLastMicrocontent {
  id: string;
  title: string;
  knowledgeComponentName: string;
  studiedAt: string | null;
}

export interface ParsedLastQuizAttempt {
  attemptId: string;
  activityId: string;
  activityTitle: string;
  score: number | null;
  completedAt: string | null;
  adaptationStatus: string | null;
}

export interface ParsedLastActivity {
  lastMicrocontent: ParsedLastMicrocontent | null;
  lastQuizAttempt: ParsedLastQuizAttempt | null;
}

export type PlanViewModel =
  | {
      state: "active_in_progress";
      title: string;
      subtitle: string;
      primaryRecommendation: RecommendationItem | null;
      queuedRecommendations: RecommendationItem[];
      isVoluntaryExploration: false;
    }
  | {
      state: "active_recommendations";
      title: string;
      subtitle: string;
      recommendations: RecommendationItem[];
      isVoluntaryExploration: false;
    }
  | {
      state: "cooldown_all_active";
      badgeLabel: string;
      title: string;
      description: string;
      nextReviewAvailableAt: string | null;
      formattedNextReviewAt: string | null;
      ctaLabel: string;
      ctaHref: "/courses";
      voluntaryNotice: string;
      isVoluntaryExploration: true;
    }
  | {
      state: "all_up_to_date";
      badgeLabel: string;
      title: string;
      description: string;
      ctaLabel: string;
      ctaHref: "/courses";
      voluntaryNotice: string;
      isVoluntaryExploration: true;
    }
  | {
      state: "cold_start_diagnostic";
      badgeLabel: string;
      title: string;
      diagnosticTitle: string;
      diagnosticActivityId: string | null;
      description: string;
      ctaLabel: string;
      ctaHref: string;
      origin: "diagnostic";
      isVoluntaryExploration: false;
    }
  | {
      state: "cold_start_teacher_path";
      badgeLabel: string;
      title: string;
      initialMicrocontentTitle: string;
      initialMicrocontentId: string | null;
      description: string;
      ctaLabel: string;
      ctaHref: string;
      origin: "direct";
      isVoluntaryExploration: false;
    }
  | {
      state: "cold_start_catalog";
      badgeLabel: string;
      title: string;
      description: string;
      initialMicrocontentTitle: string | null;
      initialMicrocontentId: string | null;
      ctaLabel: string;
      ctaHref: "/courses";
      quickLearnHref: string | null;
      origin: "catalog";
      isVoluntaryExploration: true;
    }
  | {
      state: "no_content_available";
      badgeLabel: string;
      title: string;
      description: string;
      ctaHref: null;
      ctaLabel: null;
      isVoluntaryExploration: false;
    };

/**
 * Sorts learning plan items with `in_progress` first, then ascending `priority_rank`.
 */
export function sortLearningPlan(
  items: readonly RecommendationItem[] | null | undefined
): RecommendationItem[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  return [...items].sort((a, b) => {
    const aInProgress = a.status === "in_progress" ? 0 : 1;
    const bInProgress = b.status === "in_progress" ? 0 : 1;
    if (aInProgress !== bInProgress) return aInProgress - bInProgress;

    const aRank =
      typeof a.priority_rank === "number"
        ? a.priority_rank
        : Number.MAX_SAFE_INTEGER;
    const bRank =
      typeof b.priority_rank === "number"
        ? b.priority_rank
        : Number.MAX_SAFE_INTEGER;
    if (aRank !== bRank) return aRank - bRank;

    return a.created_at.localeCompare(b.created_at);
  });
}

/**
 * Formats an ISO timestamp for student display in Spanish (Peru locale).
 */
export function formatStudentDateTime(
  isoString: string | null | undefined
): string | null {
  if (!isoString || typeof isoString !== "string") return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat("es-PE", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  } catch {
    return isoString;
  }
}

/**
 * Formats an ISO date concisely for schedule/expiration badges.
 */
export function formatStudentDate(
  isoString: string | null | undefined
): string | null {
  if (!isoString || typeof isoString !== "string") return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat("es-PE", {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(date);
  } catch {
    return isoString;
  }
}

/**
 * Formats an ISO date concisely as DD/MM for compact card badges.
 */
export function formatStudentDayMonth(
  isoString: string | null | undefined
): string | null {
  if (!isoString || typeof isoString !== "string") return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  try {
    const day = String(date.getDate()).padStart(2, "0");
    const month = String(date.getMonth() + 1).padStart(2, "0");
    return `${day}/${month}`;
  } catch {
    return null;
  }
}

/**
 * Formats estimated reading/study duration in minutes from seconds.
 */
export function formatDurationMinutes(
  durationSeconds: number | null | undefined
): string {
  if (
    typeof durationSeconds !== "number" ||
    !Number.isFinite(durationSeconds) ||
    durationSeconds <= 0
  ) {
    return "Lectura breve";
  }
  const minutes = Math.max(1, Math.ceil(durationSeconds / 60));
  return `${minutes} min`;
}

/**
 * Deterministically builds the view model for "Mi plan de aprendizaje"
 * strictly from `dashboard.plan_state` (never inferred from empty arrays).
 */
export function resolvePlanStateView(
  dashboard: Pick<
    StudentDashboardContract,
    "plan_state" | "learning_plan" | "cold_start_context" | "next_review_available_at"
  >
): PlanViewModel {
  const planState: PlanState = dashboard.plan_state ?? "no_content_available";
  const sortedPlan = sortLearningPlan(dashboard.learning_plan);
  const coldStart: ColdStartContext = dashboard.cold_start_context ?? {};

  switch (planState) {
    case "active_in_progress": {
      const inProgressItem =
        sortedPlan.find((item) => item.status === "in_progress") ??
        sortedPlan[0] ??
        null;
      const queued = inProgressItem
        ? sortedPlan.filter((item) => item.id !== inProgressItem.id)
        : [];
      return {
        state: "active_in_progress",
        title: "Tienes un repaso en progreso",
        subtitle:
          "Retoma donde lo dejaste para consolidar este concepto y completar tu sesión.",
        primaryRecommendation: inProgressItem,
        queuedRecommendations: queued,
        isVoluntaryExploration: false,
      };
    }

    case "active_recommendations":
      return {
        state: "active_recommendations",
        title: "Tus repasos sugeridos",
        subtitle:
          "Ordenados según prioridad pedagógica para fortalecer tus conceptos en el momento adecuado.",
        recommendations: sortedPlan,
        isVoluntaryExploration: false,
      };

    case "cooldown_all_active": {
      const nextAt = dashboard.next_review_available_at ?? null;
      const formatted = formatStudentDateTime(nextAt);
      return {
        state: "cooldown_all_active",
        badgeLabel: "Periodo de consolidación",
        title: "Tus repasos recientes están en periodo de consolidación",
        description: formatted
          ? `Has completado tus sesiones recientes. Dejaremos descansar estos temas hasta tu próxima ventana de repaso (${formatted}) para favorecer una mejor retención.`
          : "Has completado tus sesiones recientes. Tu plan abrirá el próximo repaso cuando finalice este periodo de consolidación.",
        nextReviewAvailableAt: nextAt,
        formattedNextReviewAt: formatted,
        ctaLabel: "Explorar contenidos",
        ctaHref: "/courses",
        voluntaryNotice:
          "Exploración voluntaria: recorrer el catálogo de cursos es opcional y no reemplaza una recomendación adaptativa.",
        isVoluntaryExploration: true,
      };
    }

    case "all_up_to_date":
      return {
        state: "all_up_to_date",
        badgeLabel: "Plan al día",
        title: "Estás al día con tus repasos",
        description:
          "Buen trabajo. Por ahora no tienes repasos pendientes en tu plan adaptativo. Si deseas seguir practicando por iniciativa propia, puedes revisar tus cursos.",
        ctaLabel: "Explorar contenidos",
        ctaHref: "/courses",
        voluntaryNotice:
          "Exploración voluntaria: acceder al catálogo es opcional y no corresponde a una recomendación adaptativa pendiente.",
        isVoluntaryExploration: true,
      };

    case "cold_start_diagnostic": {
      const diagnosticId = coldStart.diagnostic_activity_id ?? null;
      const diagnosticTitle =
        cold_start_contextTitle(coldStart.diagnostic_title) ??
        "Cuestionario diagnóstico inicial";
      return {
        state: "cold_start_diagnostic",
        badgeLabel: "Primer paso recomendado",
        title: "Conoce tu punto de partida",
        diagnosticTitle,
        diagnosticActivityId: diagnosticId,
        description:
          "Completa este diagnóstico breve para calibrar tu plan personal de repasos según los temas que ya dominas.",
        ctaLabel: "Iniciar diagnóstico inicial",
        ctaHref: diagnosticId
          ? `/quiz/${diagnosticId}?origin=diagnostic`
          : "/courses",
        origin: "diagnostic",
        isVoluntaryExploration: false,
      };
    }

    case "cold_start_teacher_path": {
      const microId = coldStart.initial_microcontent_id ?? null;
      const microTitle =
        cold_start_contextTitle(coldStart.initial_microcontent_title) ??
        "Primer tema sugerido por tu docente";
      return {
        state: "cold_start_teacher_path",
        badgeLabel: "Ruta inicial docente",
        title: "Comienza con tu primer tema",
        initialMicrocontentTitle: microTitle,
        initialMicrocontentId: microId,
        description:
          "Tu docente ha preparado esta actividad inicial para arrancar tu recorrido de aprendizaje paso a paso.",
        ctaLabel: "Empezar primer tema",
        ctaHref: microId ? `/learn/${microId}?origin=direct` : "/courses",
        origin: "direct",
        isVoluntaryExploration: false,
      };
    }

    case "cold_start_catalog": {
      const microId = coldStart.initial_microcontent_id ?? null;
      const microTitle = cold_start_contextTitle(
        coldStart.initial_microcontent_title
      );
      return {
        state: "cold_start_catalog",
        badgeLabel: "Exploración inicial",
        title: "Explora tus cursos y comienza a tu ritmo",
        description:
          "Aún estamos reuniendo tu historial inicial. Recorre los cursos y microcontenidos publicados para personalizar tus próximos repasos.",
        initialMicrocontentTitle: microTitle,
        initialMicrocontentId: microId,
        ctaLabel: "Explorar cursos y contenidos",
        ctaHref: "/courses",
        quickLearnHref: microId ? `/learn/${microId}?origin=catalog` : null,
        origin: "catalog",
        isVoluntaryExploration: true,
      };
    }

    case "no_content_available":
    default:
      return {
        state: "no_content_available",
        badgeLabel: "Sin contenidos disponibles",
        title: "Aún no hay actividades publicadas",
        description:
          "Tu docente aún no ha publicado actividades ni contenidos disponibles para tus cursos. Vuelve a revisar más adelante.",
        ctaHref: null,
        ctaLabel: null,
        isVoluntaryExploration: false,
      };
  }
}

function cold_start_contextTitle(val: string | null | undefined): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readOptionalCount(
  record: Record<string, number> | null | undefined,
  key: string
): number | null {
  if (!record || typeof record !== "object") return null;
  const value = record[key];
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.trunc(value);
}

/**
 * Extracts persisted summary counters without turning missing values into 0.
 */
export function extractDashboardSummary(
  dashboard: Pick<StudentDashboardContract, "summary">
): DashboardSummaryCards {
  const s = dashboard.summary;
  return {
    availableMicrocontents: readOptionalCount(s, "available_microcontents"),
    pendingActivities: readOptionalCount(s, "pending_activities"),
    completedQuizzes: readOptionalCount(s, "completed_quizzes"),
    pendingReviews: readOptionalCount(s, "pending_reviews"),
    inProgressReviews: readOptionalCount(s, "in_progress_reviews"),
  };
}

/**
 * Safely parses `last_activity` record from `StudentDashboardResponse`.
 */
export function parseLastActivity(
  lastActivity: StudentDashboardContract["last_activity"]
): ParsedLastActivity {
  if (!lastActivity || typeof lastActivity !== "object") {
    return { lastMicrocontent: null, lastQuizAttempt: null };
  }

  const rawMicro = (lastActivity as Record<string, unknown>).last_microcontent;
  let lastMicrocontent: ParsedLastMicrocontent | null = null;
  if (rawMicro && typeof rawMicro === "object") {
    const m = rawMicro as Record<string, unknown>;
    if (typeof m.id === "string" && typeof m.title === "string") {
      lastMicrocontent = {
        id: m.id,
        title: m.title,
        knowledgeComponentName:
          typeof m.knowledge_component_name === "string" &&
          m.knowledge_component_name.trim()
            ? m.knowledge_component_name.trim()
            : "Tema de estudio",
        studiedAt: typeof m.studied_at === "string" ? m.studied_at : null,
      };
    }
  }

  const rawQuiz = (lastActivity as Record<string, unknown>).last_quiz_attempt;
  let lastQuizAttempt: ParsedLastQuizAttempt | null = null;
  if (rawQuiz && typeof rawQuiz === "object") {
    const q = rawQuiz as Record<string, unknown>;
    if (
      typeof q.attempt_id === "string" &&
      typeof q.activity_id === "string" &&
      typeof q.activity_title === "string"
    ) {
      lastQuizAttempt = {
        attemptId: q.attempt_id,
        activityId: q.activity_id,
        activityTitle: q.activity_title,
        score:
          typeof q.score === "number" && Number.isFinite(q.score)
            ? q.score
            : null,
        completedAt: typeof q.completed_at === "string" ? q.completed_at : null,
        adaptationStatus:
          typeof q.adaptation_status === "string" ? q.adaptation_status : null,
      };
    }
  }

  return { lastMicrocontent, lastQuizAttempt };
}

/**
 * Canonical navigation path after `POST /recommendations/{id}/start` succeeds.
 */
export function buildLearnNavigationUrl(
  startResponse: Pick<
    RecommendationStartResponse,
    "microcontent_id" | "recommendation_id"
  >
): string {
  return `/learn/${encodeURIComponent(startResponse.microcontent_id)}?recommendationId=${encodeURIComponent(startResponse.recommendation_id)}&origin=recommendation`;
}

/**
 * Translates HTTP 409 Conflict codes from `/start` into calm student notices.
 */
export function formatStartConflictMessage(
  code?: string,
  detail?: string
): string {
  switch (code) {
    case "RECOMMENDATION_EXPIRED":
      return "Este repaso cumplió su plazo y ya no está disponible. Actualizamos tu plan para mostrarte tus repasos vigentes.";
    case "CONTENT_UNAVAILABLE":
      return "El material o cuestionario de este repaso ya no se encuentra disponible. Actualizamos tu plan.";
    case "RECOMMENDATION_TERMINAL_STATE":
      return "Este repaso ya fue completado o cerrado previamente. Actualizamos tu plan.";
    default:
      return (
        detail ||
        "No fue posible abrir este repaso porque su estado cambió. Actualizamos tu plan."
      );
  }
}

/**
 * Maps `last_quiz_attempt.adaptation_status` into empathetic student copy.
 */
export function mapAdaptationStatusBadge(
  status: string | null | undefined
): { label: string; variant: "success" | "warning" | "secondary" } {
  switch (status) {
    case "completed":
      return { label: "Plan actualizado", variant: "success" };
    case "pending":
    case "failed":
      return { label: "Plan pendiente de actualizar", variant: "warning" };
    default:
      return { label: "Evaluación guardada", variant: "secondary" };
  }
}
