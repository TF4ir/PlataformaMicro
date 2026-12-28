/**
 * Pure R3.4B Student Flow helpers: origin/traceability resolution, payload builders,
 * recommendation closure branching, 409 conflict guidance, results adaptation state,
 * and /progress observed-vs-predictive normalization.
 *
 * Intentionally free of React/Next runtime imports so it can be unit-tested
 * directly with Node's native TypeScript type stripping (`node --test`).
 */

import type {
  AdaptationProcessSummary,
  LearningOriginEnum,
  MicrocontentDetailResponse,
  RecommendationItemResponse,
  RecommendationTransitionSummary,
  RecordExposureRequest,
  RecoverAdaptationResponse,
  StartAttemptRequest,
  StudentKCMasteryProgress,
  SubmitAttemptResponse,
} from "./api/contracts";
import type { MicrocontentSectionItem } from "./api/microcontents";
import type { StudentDashboardContract } from "./student-plan";

export interface SearchParamsLike {
  get(name: string): string | null;
}

const VALID_INTERACTION_ORIGINS = new Set<LearningOriginEnum>([
  "recommendation",
  "catalog",
  "diagnostic",
  "direct",
]);

/**
 * Reads `recommendationId` from query params, supporting `recommendation_id`
 * as a backward-compatible alias.
 */
export function resolveQueryRecommendationId(
  searchParams: SearchParamsLike | null | undefined
): string | null {
  if (!searchParams) return null;
  const primary = searchParams.get("recommendationId");
  if (typeof primary === "string" && primary.trim()) {
    return primary.trim();
  }
  const legacyAlias = searchParams.get("recommendation_id");
  if (typeof legacyAlias === "string" && legacyAlias.trim()) {
    return legacyAlias.trim();
  }
  return null;
}

/**
 * Reads `attemptId` from query params, supporting `attempt_id`
 * as a backward-compatible alias.
 */
export function resolveQueryAttemptId(
  searchParams: SearchParamsLike | null | undefined
): string | null {
  if (!searchParams) return null;
  const primary = searchParams.get("attemptId");
  if (typeof primary === "string" && primary.trim()) {
    return primary.trim();
  }
  const legacyAlias = searchParams.get("attempt_id");
  if (typeof legacyAlias === "string" && legacyAlias.trim()) {
    return legacyAlias.trim();
  }
  return null;
}

/**
 * Resolves a valid `LearningOriginEnum` while enforcing R3.0 traceability invariants:
 * - Any non-empty `recommendationId` forces `origin = "recommendation"`.
 * - Without `recommendationId`, `"recommendation"` is never emitted (falls back to `defaultOrigin`).
 */
export function parseLearningOrigin(
  rawOrigin: string | null | undefined,
  recommendationId?: string | null,
  defaultOrigin: "catalog" | "direct" = "direct"
): LearningOriginEnum {
  if (typeof recommendationId === "string" && recommendationId.trim()) {
    return "recommendation";
  }

  if (typeof rawOrigin === "string") {
    const normalized = rawOrigin.trim().toLowerCase() as LearningOriginEnum;
    if (
      normalized !== "recommendation" &&
      VALID_INTERACTION_ORIGINS.has(normalized)
    ) {
      return normalized;
    }
  }

  return defaultOrigin;
}

export interface LearnFlowContext {
  origin: LearningOriginEnum;
  recommendationId: string | null;
  exposureType: "review_study" | "initial_study";
}

/**
 * Resolves origin, recommendationId, and exposure_type for `/learn/[id]`.
 */
export function resolveLearnFlowContext(params: {
  searchParams?: SearchParamsLike | null;
  referrerPathname?: string | null;
}): LearnFlowContext {
  const recommendationId = resolveQueryRecommendationId(params.searchParams);
  const fromCatalog = Boolean(
    params.referrerPathname && params.referrerPathname.startsWith("/courses")
  );
  const origin = parseLearningOrigin(
    params.searchParams?.get("origin"),
    recommendationId,
    fromCatalog ? "catalog" : "direct"
  );

  return {
    origin,
    recommendationId: origin === "recommendation" ? recommendationId : null,
    exposureType: origin === "recommendation" ? "review_study" : "initial_study",
  };
}

export interface QuizFlowContext {
  origin: LearningOriginEnum;
  recommendationId: string | null;
}

/**
 * Resolves origin and recommendationId for `/quiz/[id]`.
 */
export function resolveQuizFlowContext(params: {
  searchParams?: SearchParamsLike | null;
  referrerPathname?: string | null;
}): QuizFlowContext {
  const recommendationId = resolveQueryRecommendationId(params.searchParams);
  const fromCatalog = Boolean(
    params.referrerPathname && params.referrerPathname.startsWith("/courses")
  );
  const origin = parseLearningOrigin(
    params.searchParams?.get("origin"),
    recommendationId,
    fromCatalog ? "catalog" : "direct"
  );

  return {
    origin,
    recommendationId: origin === "recommendation" ? recommendationId : null,
  };
}

export function buildQuizNavigationUrl(
  activityId: string,
  options: { origin: LearningOriginEnum; recommendationId?: string | null }
): string {
  const cleanActivityId = encodeURIComponent(activityId);
  if (
    options.origin === "recommendation" &&
    options.recommendationId &&
    options.recommendationId.trim()
  ) {
    return `/quiz/${cleanActivityId}?recommendationId=${encodeURIComponent(
      options.recommendationId.trim()
    )}&origin=recommendation`;
  }
  const safeOrigin =
    options.origin === "recommendation" || options.origin === "legacy_unknown"
      ? "direct"
      : options.origin;
  return `/quiz/${cleanActivityId}?origin=${encodeURIComponent(safeOrigin)}`;
}

export function buildQuizResultsUrl(
  activityId: string,
  attemptId: string
): string {
  return `/quiz/${encodeURIComponent(
    activityId
  )}/results?attemptId=${encodeURIComponent(attemptId)}`;
}

export function buildCatalogLearnUrl(microcontentId: string): string {
  return `/learn/${encodeURIComponent(microcontentId)}?origin=catalog`;
}

export function buildCatalogQuizUrl(activityId: string): string {
  return `/quiz/${encodeURIComponent(activityId)}?origin=catalog`;
}

/**
 * Clamps quiz question response time strictly inside FastAPI Pydantic's
 * `(0, 3600]` constraint so long-open tabs never fail with HTTP 422.
 */
export function computeBoundedResponseTimeSeconds(
  startedAtMs: number,
  nowMs: number = Date.now()
): number {
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(nowMs)) {
    return 1;
  }
  const rawSeconds = Math.round((nowMs - startedAtMs) / 1000);
  if (!Number.isFinite(rawSeconds) || rawSeconds < 1) {
    return 1;
  }
  return Math.min(3600, rawSeconds);
}

function readOptionalString(
  record: Record<string, unknown>,
  keys: readonly string[]
): string | undefined {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return undefined;
}

function normalizeAnalogy(
  raw: unknown
): { title: string; text?: string; body?: string } | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  const title = readOptionalString(obj, ["title"]) ?? "";
  const text = readOptionalString(obj, ["text"]);
  const body = readOptionalString(obj, ["body"]);
  if (!title && !text && !body) return undefined;
  return {
    title,
    ...(text ? { text } : {}),
    ...(body ? { body } : {}),
  };
}

function normalizeKeyTakeaways(
  raw: unknown
): Array<{ label?: string; number?: string; text: string }> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const items: Array<{ label?: string; number?: string; text: string }> = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const text = readOptionalString(obj, ["text", "body", "description"]);
    if (!text) continue;
    const label = readOptionalString(obj, ["label"]);
    const number = readOptionalString(obj, ["number"]);
    items.push({
      ...(label ? { label } : {}),
      ...(number ? { number } : {}),
      text,
    });
  }
  return items.length > 0 ? items : undefined;
}

/**
 * Normalizes `MicrocontentDetailResponse.content_body` into sequential `1..N`
 * sections, supporting camelCase/snake_case keys, non-contiguous section IDs,
 * and top-level body/formula/analogy/takeaways when `sections` is empty.
 */
export function normalizeMicrocontentSections(
  contentBody: MicrocontentDetailResponse["content_body"] | null | undefined,
  title?: string | null,
  estimatedDurationSeconds?: number | null
): MicrocontentSectionItem[] {
  const bodyObj =
    contentBody && typeof contentBody === "object"
      ? (contentBody as Record<string, unknown>)
      : {};
  const rawSections = Array.isArray(bodyObj.sections) ? bodyObj.sections : [];

  if (rawSections.length > 0) {
    const normalized: MicrocontentSectionItem[] = [];
    rawSections.forEach((raw, idx) => {
      if (!raw || typeof raw !== "object") return;
      const item = raw as Record<string, unknown>;
      const stepNumber = normalized.length + 1;
      const durationRaw =
        typeof item.durationMinutes === "number"
          ? item.durationMinutes
          : typeof item.duration_minutes === "number"
          ? item.duration_minutes
          : 0;
      const analogy = normalizeAnalogy(item.analogy);
      const keyTakeaways = normalizeKeyTakeaways(
        item.keyTakeaways ?? item.key_takeaways
      );
      const bodyText = readOptionalString(item, ["body", "content", "raw"]);
      const formulaText = readOptionalString(item, ["formula"]);

      normalized.push({
        id: stepNumber,
        navTitle:
          readOptionalString(item, ["navTitle", "nav_title", "heading", "title"]) ||
          `Paso ${stepNumber}`,
        heading:
          readOptionalString(item, ["heading", "title"]) ||
          title?.trim() ||
          `Sección ${idx + 1}`,
        tag: readOptionalString(item, ["tag"]) || "MICROLECCIÓN",
        lead: readOptionalString(item, ["lead", "summary"]) || "",
        durationMinutes:
          Number.isFinite(durationRaw) && durationRaw > 0
            ? Math.round(durationRaw)
            : 0,
        ...(bodyText ? { body: bodyText } : {}),
        ...(formulaText ? { formula: formulaText } : {}),
        ...(analogy ? { analogy } : {}),
        ...(keyTakeaways ? { keyTakeaways } : {}),
      });
    });

    if (normalized.length > 0) {
      return normalized;
    }
  }

  const topSummary = readOptionalString(bodyObj, ["summary", "lead"]);
  const topBody = readOptionalString(bodyObj, ["body", "content", "raw"]);
  const topFormula = readOptionalString(bodyObj, ["formula"]);
  const topAnalogy = normalizeAnalogy(bodyObj.analogy);
  const topTakeaways = normalizeKeyTakeaways(
    bodyObj.keyTakeaways ?? bodyObj.key_takeaways
  );

  const fallbackDuration =
    typeof estimatedDurationSeconds === "number" &&
    Number.isFinite(estimatedDurationSeconds) &&
    estimatedDurationSeconds > 0
      ? Math.max(1, Math.ceil(estimatedDurationSeconds / 60))
      : 0;

  return [
    {
      id: 1,
      navTitle: "Conceptos clave",
      heading: title?.trim() || "Microlección",
      tag: "MICROLECCIÓN",
      lead:
        topSummary ||
        "Revisa las ideas esenciales de este componente de conocimiento.",
      durationMinutes: fallbackDuration,
      ...(topBody ? { body: topBody } : {}),
      ...(topFormula ? { formula: topFormula } : {}),
      ...(topAnalogy ? { analogy: topAnalogy } : {}),
      ...(topTakeaways ? { keyTakeaways: topTakeaways } : {}),
    },
  ];
}

/**
 * Builds an R3-compliant exposure payload guaranteeing bidirectional consistency
 * between `origin` and `recommendation_id`.
 */
export function buildExposurePayload(params: {
  startedAt: Date;
  completedAt?: Date;
  activeReadingSeconds: number;
  origin: LearningOriginEnum;
  recommendationId: string | null;
  sessionId: string;
  idempotencyKey: string;
}): RecordExposureRequest {
  const completed =
    params.completedAt && !Number.isNaN(params.completedAt.getTime())
      ? params.completedAt
      : new Date();
  const safeStarted = !Number.isNaN(params.startedAt.getTime())
    ? params.startedAt
    : completed;
  const elapsedRaw = Math.round(
    (completed.getTime() - safeStarted.getTime()) / 1000
  );
  const safeActiveSeconds = Number.isFinite(params.activeReadingSeconds)
    ? Math.max(1, Math.round(params.activeReadingSeconds))
    : 1;
  const durationSeconds = Number.isFinite(elapsedRaw)
    ? Math.max(1, elapsedRaw)
    : safeActiveSeconds;

  const hasRec =
    params.origin === "recommendation" &&
    typeof params.recommendationId === "string" &&
    params.recommendationId.trim().length > 0;

  const effectiveOrigin: LearningOriginEnum = hasRec
    ? "recommendation"
    : params.origin === "recommendation" || params.origin === "legacy_unknown"
    ? "direct"
    : params.origin;

  return {
    started_at: safeStarted.toISOString(),
    completed_at: completed.toISOString(),
    duration_seconds: durationSeconds,
    active_reading_seconds: safeActiveSeconds,
    completion_status: "completed",
    exposure_type: hasRec ? "review_study" : "initial_study",
    origin: effectiveOrigin,
    session_id: params.sessionId,
    idempotency_key: params.idempotencyKey,
    recommendation_id: hasRec ? params.recommendationId!.trim() : null,
  };
}

/**
 * Builds an R3-compliant start-attempt payload guaranteeing `recommendation_id: null`
 * whenever `origin !== "recommendation"`.
 */
export function buildStartAttemptPayload(params: {
  idempotencyKey: string;
  origin: LearningOriginEnum;
  recommendationId: string | null;
}): StartAttemptRequest {
  const hasRec =
    params.origin === "recommendation" &&
    typeof params.recommendationId === "string" &&
    params.recommendationId.trim().length > 0;

  const effectiveOrigin: LearningOriginEnum = hasRec
    ? "recommendation"
    : params.origin === "recommendation" || params.origin === "legacy_unknown"
    ? "direct"
    : params.origin;

  return {
    idempotency_key: params.idempotencyKey,
    origin: effectiveOrigin,
    recommendation_id: hasRec ? params.recommendationId!.trim() : null,
  };
}

export type LearnCompletionAction =
  | {
      kind: "quiz_required";
      recommendationId: string;
      linkedActivityId: string;
      quizHref: string;
      ctaLabel: "Continuar al cuestionario de repaso";
    }
  | {
      kind: "quiz_missing_activity";
      recommendationId: string;
      ctaLabel: null;
    }
  | {
      kind: "complete_review";
      recommendationId: string;
      recommendationStatus: RecommendationItemResponse["status"];
      ctaLabel: "Finalizar repaso";
    }
  | {
      kind: "already_terminal";
      recommendationId: string;
      recommendationStatus: RecommendationItemResponse["status"];
      ctaLabel: null;
    }
  | {
      kind: "recommendation_mismatch";
      recommendationId: string;
      expectedMicrocontentId: string;
      learnHref: string;
      ctaLabel: null;
    }
  | {
      kind: "recommendation_unavailable";
      recommendationId: string;
      ctaLabel: null;
    }
  | {
      kind: "free_study";
      origin: LearningOriginEnum;
      backHref: "/courses" | "/dashboard";
      backLabel: string;
      ctaLabel: string;
    };

/**
 * Resolves the R3.0 closing action on `/learn/[id]` from `origin` and recommendation metadata.
 */
export function resolveLearnCompletionAction(params: {
  origin: LearningOriginEnum;
  recommendationId: string | null;
  recommendation?: RecommendationItemResponse | null;
  microcontentId?: string | null;
}): LearnCompletionAction {
  if (params.origin === "recommendation" && params.recommendationId) {
    const rec = params.recommendation;
    if (!rec) {
      return {
        kind: "recommendation_unavailable",
        recommendationId: params.recommendationId,
        ctaLabel: null,
      };
    }

    if (
      params.microcontentId &&
      rec.microcontent?.id &&
      rec.microcontent.id !== params.microcontentId
    ) {
      return {
        kind: "recommendation_mismatch",
        recommendationId: params.recommendationId,
        expectedMicrocontentId: rec.microcontent.id,
        learnHref: `/learn/${encodeURIComponent(
          rec.microcontent.id
        )}?recommendationId=${encodeURIComponent(
          params.recommendationId
        )}&origin=recommendation`,
        ctaLabel: null,
      };
    }

    if (
      rec.status === "completed" ||
      rec.status === "expired" ||
      rec.status === "dismissed"
    ) {
      return {
        kind: "already_terminal",
        recommendationId: params.recommendationId,
        recommendationStatus: rec.status,
        ctaLabel: null,
      };
    }

    if (rec.requires_quiz) {
      if (rec.linked_activity_id) {
        return {
          kind: "quiz_required",
          recommendationId: params.recommendationId,
          linkedActivityId: rec.linked_activity_id,
          quizHref: buildQuizNavigationUrl(rec.linked_activity_id, {
            origin: "recommendation",
            recommendationId: params.recommendationId,
          }),
          ctaLabel: "Continuar al cuestionario de repaso",
        };
      }
      return {
        kind: "quiz_missing_activity",
        recommendationId: params.recommendationId,
        ctaLabel: null,
      };
    }

    return {
      kind: "complete_review",
      recommendationId: params.recommendationId,
      recommendationStatus: rec.status,
      ctaLabel: "Finalizar repaso",
    };
  }

  return {
    kind: "free_study",
    origin: params.origin === "recommendation" ? "direct" : params.origin,
    backHref: params.origin === "catalog" ? "/courses" : "/dashboard",
    backLabel:
      params.origin === "catalog" ? "Volver al catálogo" : "Volver a Mi plan",
    ctaLabel:
      params.origin === "catalog"
        ? "Finalizar lectura del catálogo"
        : "Finalizar lectura",
  };
}

export interface CompleteConflictGuidance {
  code: string;
  message: string;
  quizHref: string | null;
  canStartNow: boolean;
  goToPlan: boolean;
}

/**
 * Maps HTTP 409 Conflict responses from `POST /recommendations/{id}/complete`
 * into empathetic student copy and a guided next action.
 */
export function formatCompleteConflictGuidance(
  err: { code?: string; message?: string; detail?: unknown },
  recommendationId: string | null
): CompleteConflictGuidance {
  const code = err.code || "CONFLICT";
  const detailObj =
    err.detail && typeof err.detail === "object"
      ? (err.detail as Record<string, unknown>)
      : null;
  const linkedActivityId =
    typeof detailObj?.linked_activity_id === "string" &&
    detailObj.linked_activity_id.trim()
      ? detailObj.linked_activity_id.trim()
      : null;

  if (code === "QUIZ_REQUIRED_TO_COMPLETE") {
    return {
      code,
      message:
        "Este repaso incluye un cuestionario breve para quedar completado. Continúa al cuestionario para cerrar tu sesión.",
      quizHref:
        linkedActivityId && recommendationId
          ? buildQuizNavigationUrl(linkedActivityId, {
              origin: "recommendation",
              recommendationId,
            })
          : null,
      canStartNow: false,
      goToPlan: !linkedActivityId,
    };
  }

  if (code === "RECOMMENDATION_NOT_STARTED") {
    return {
      code,
      message:
        "Este repaso aún no figuraba como iniciado en tu plan. Actívalo ahora para registrar tu lectura y poder finalizarlo.",
      quizHref: null,
      canStartNow: Boolean(recommendationId),
      goToPlan: false,
    };
  }

  if (code === "RECOMMENDATION_TERMINAL_STATE") {
    return {
      code,
      message:
        "Este repaso ya fue cerrado o venció previamente. Revisa tu plan actualizado para ver tus siguientes actividades.",
      quizHref: null,
      canStartNow: false,
      goToPlan: true,
    };
  }

  return {
    code,
    message:
      err.message ||
      "No pudimos cerrar este repaso porque su estado cambió. Revisa tu plan para continuar.",
    quizHref: null,
    canStartNow: false,
    goToPlan: true,
  };
}

export interface ResolvedResultsAdaptationState {
  adaptation: AdaptationProcessSummary | null;
  needsRecovery: boolean;
  isCompleted: boolean;
  recommendationTransition: RecommendationTransitionSummary | null;
  durationSeconds: number | null;
}

/**
 * Resolves Block 3 (plan update status & recovery) for `/quiz/[id]/results`
 * strictly from backend `/submit`, `/recover-adaptation`, or `/dashboard` payloads.
 */
export function resolveResultsAdaptationState(params: {
  attemptId: string;
  submitContext?: SubmitAttemptResponse | RecoverAdaptationResponse | null;
  dashboard?: Pick<
    StudentDashboardContract,
    "pending_adaptation_attempt_id" | "last_activity"
  > | null;
  startedAt?: string | null;
  completedAt?: string | null;
}): ResolvedResultsAdaptationState {
  const { attemptId, submitContext, dashboard, startedAt, completedAt } = params;

  let durationSeconds: number | null =
    submitContext?.evaluation?.duration_seconds ?? null;
  if (durationSeconds === null && startedAt && completedAt) {
    const s = new Date(startedAt).getTime();
    const c = new Date(completedAt).getTime();
    if (!Number.isNaN(s) && !Number.isNaN(c) && c >= s) {
      durationSeconds = Math.round((c - s) / 1000);
    }
  }

  const recommendationTransition =
    submitContext?.recommendation_transition ?? null;

  let adaptation: AdaptationProcessSummary | null =
    submitContext?.adaptation ?? null;

  if (dashboard) {
    const rawLastQuiz =
      dashboard.last_activity && typeof dashboard.last_activity === "object"
        ? (dashboard.last_activity as Record<string, unknown>).last_quiz_attempt
        : null;
    const lastAttempt =
      rawLastQuiz && typeof rawLastQuiz === "object"
        ? (rawLastQuiz as Record<string, unknown>)
        : null;
    const lastAttemptId =
      typeof lastAttempt?.attempt_id === "string" ? lastAttempt.attempt_id : null;
    const lastAdaptationStatus =
      typeof lastAttempt?.adaptation_status === "string"
        ? lastAttempt.adaptation_status
        : null;

    if (
      adaptation &&
      (adaptation.status === "pending" || adaptation.status === "failed") &&
      (dashboard.pending_adaptation_attempt_id === null ||
        (lastAttemptId === attemptId && lastAdaptationStatus === "completed"))
    ) {
      adaptation = {
        ...adaptation,
        status: "completed",
        recoverable: false,
        error_code: null,
      };
    } else if (!adaptation) {
      if (dashboard.pending_adaptation_attempt_id === attemptId) {
        adaptation = {
          status: "failed",
          recoverable: true,
          error_code: null,
          new_recommendations_count: 0,
          updated_at: null,
        };
      } else if (lastAttemptId === attemptId) {
        if (
          lastAdaptationStatus === "pending" ||
          lastAdaptationStatus === "failed"
        ) {
          adaptation = {
            status: lastAdaptationStatus,
            recoverable: true,
            error_code: null,
            new_recommendations_count: 0,
            updated_at: null,
          };
        } else if (lastAdaptationStatus === "completed") {
          adaptation = {
            status: "completed",
            recoverable: false,
            error_code: null,
            new_recommendations_count: 0,
            updated_at: null,
          };
        }
      }
    }
  }

  const status = adaptation?.status ?? null;
  const needsRecovery = Boolean(
    adaptation &&
      (status === "failed" || status === "pending") &&
      adaptation.recoverable !== false
  );
  const isCompleted = status === "completed";

  return {
    adaptation,
    needsRecovery,
    isCompleted,
    recommendationTransition,
    durationSeconds,
  };
}

/**
 * Translates backend `disclaimer_code` into calm, non-punitive student explanation.
 */
export function mapPredictiveDisclaimer(
  disclaimerCode: string | null | undefined
): string {
  switch (disclaimerCode) {
    case "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE":
    default:
      return "Estimación probabilística de apoyo para planificar tus repasos. No mide directamente el olvido ni constituye una calificación académica.";
  }
}

export interface NormalizedProgressKC {
  kcId: string;
  kcName: string;
  courseName: string | null;
  unitTitle: string;
  observed: {
    attemptsCount: number | null;
    totalAnswers: number;
    correctAnswers: number | null;
    accuracyPercentage: number | null;
    completedReviews: number | null;
    lastActivityAt: string | null;
  };
  predictive: {
    retentionBand: string;
    estimatedAt: string | null;
    modelVersion: string | null;
    disclaimerCode: string;
    disclaimerText: string;
  };
}

/**
 * Normalizes a `StudentKCMasteryProgress` item from `/api/v1/students/me/progress`,
 * keeping observed metrics and predictive estimates strictly separated.
 * Handles the scale difference (`observed_metrics.observed_accuracy` is 0..1 ratio,
 * while legacy top-level `observed_accuracy` is 0..100 percentage).
 */
export function normalizeProgressKCItem(
  kc: StudentKCMasteryProgress
): NormalizedProgressKC {
  const obs = kc.observed_metrics ?? null;
  const pred = kc.predictive_estimate ?? null;

  const totalAnswers = obs ? obs.total_answers ?? 0 : kc.total_answers ?? 0;

  let accuracyPercentage: number | null = null;
  if (totalAnswers > 0) {
    if (obs && typeof obs.observed_accuracy === "number" && Number.isFinite(obs.observed_accuracy)) {
      accuracyPercentage = Number((obs.observed_accuracy * 100).toFixed(1));
    } else if (typeof kc.observed_accuracy === "number" && Number.isFinite(kc.observed_accuracy)) {
      accuracyPercentage = Number(kc.observed_accuracy.toFixed(1));
    }
  }

  const rawBand =
    pred?.retention_band ??
    kc.retention_band ??
    (kc.is_cold_start ? "exploring" : "exploring");
  const disclaimerCode =
    pred?.disclaimer_code ??
    kc.disclaimer_code ??
    "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE";

  return {
    kcId: kc.knowledge_component_id || kc.kc_id,
    kcName: kc.knowledge_component_name || kc.kc_name,
    courseName: kc.course_name?.trim() ? kc.course_name.trim() : null,
    unitTitle: kc.unit_title || "Sin unidad asignada",
    observed: {
      attemptsCount: obs ? obs.attempts_count ?? 0 : null,
      totalAnswers,
      correctAnswers: obs ? obs.correct_answers ?? 0 : null,
      accuracyPercentage,
      completedReviews: obs ? obs.completed_reviews ?? 0 : null,
      lastActivityAt: obs?.last_activity_at ?? null,
    },
    predictive: {
      retentionBand: rawBand,
      estimatedAt: pred?.estimated_at ?? null,
      modelVersion: pred?.model_version ?? kc.model_version ?? null,
      disclaimerCode,
      disclaimerText: mapPredictiveDisclaimer(disclaimerCode),
    },
  };
}

export function formatDurationSeconds(
  seconds: number | null | undefined
): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
    return null;
  }
  const whole = Math.round(seconds);
  if (whole < 60) {
    return `${whole} s`;
  }
  const mins = Math.floor(whole / 60);
  const rem = whole % 60;
  return rem > 0 ? `${mins} min ${rem} s` : `${mins} min`;
}

const QUIZ_SUBMIT_STORAGE_PREFIX = "plataforma_micro:quiz_submit:";

export function saveQuizSubmitContext(
  payload: SubmitAttemptResponse | RecoverAdaptationResponse
): void {
  if (typeof window === "undefined" || !payload?.attempt_id) return;
  try {
    window.sessionStorage.setItem(
      `${QUIZ_SUBMIT_STORAGE_PREFIX}${payload.attempt_id}`,
      JSON.stringify(payload)
    );
  } catch {
    // Ignore storage quota or private mode restrictions
  }
}

export function readQuizSubmitContext(
  attemptId: string
): SubmitAttemptResponse | RecoverAdaptationResponse | null {
  if (typeof window === "undefined" || !attemptId) return null;
  try {
    const raw = window.sessionStorage.getItem(
      `${QUIZ_SUBMIT_STORAGE_PREFIX}${attemptId}`
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw) as
      | SubmitAttemptResponse
      | RecoverAdaptationResponse;
    if (parsed && parsed.attempt_id === attemptId) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export type StudentFlowStepId = "learn" | "quiz" | "results";

export interface StudentFlowStepItem {
  id: StudentFlowStepId;
  number: number;
  label: string;
  state: "completed" | "current" | "upcoming";
}

/**
 * Pure step builder for the visible student learning flow:
 * - requiresQuiz = true:  1. Repaso -> 2. Cuestionario -> 3. Resultado
 * - requiresQuiz = false: 1. Repaso -> 2. Completado
 */
export function buildStudentFlowSteps({
  currentStep,
  requiresQuiz,
}: {
  currentStep: StudentFlowStepId;
  requiresQuiz: boolean;
}): StudentFlowStepItem[] {
  const definitions: Array<{ id: StudentFlowStepId; label: string }> = requiresQuiz
    ? [
        { id: "learn", label: "Repaso" },
        { id: "quiz", label: "Cuestionario" },
        { id: "results", label: "Resultado" },
      ]
    : [
        { id: "learn", label: "Repaso" },
        { id: "results", label: "Completado" },
      ];

  const resolvedStepId: StudentFlowStepId =
    !requiresQuiz && currentStep === "quiz" ? "learn" : currentStep;
  const activeIdx = Math.max(
    0,
    definitions.findIndex((step) => step.id === resolvedStepId)
  );

  return definitions.map((step, index) => ({
    id: step.id,
    number: index + 1,
    label: step.label,
    state:
      index < activeIdx
        ? "completed"
        : index === activeIdx
        ? "current"
        : "upcoming",
  }));
}

export interface StudentBreadcrumb {
  group: string;
  title: string;
}

/**
 * Pure breadcrumb resolver for student-facing routes, aligned with
 * the grouped navigation ("Mi aprendizaje" / "Soporte").
 */
export function resolveStudentBreadcrumb(pathname: string): StudentBreadcrumb {
  const clean = pathname.split("?")[0].replace(/\/+$/, "") || "/";

  if (clean === "/dashboard") {
    return { group: "Mi aprendizaje", title: "Inicio" };
  }
  if (clean === "/courses" || clean.startsWith("/courses/")) {
    return { group: "Mi aprendizaje", title: "Mis cursos" };
  }
  if (clean === "/recommendations") {
    return { group: "Mi aprendizaje", title: "Mis repasos" };
  }
  if (clean.startsWith("/recommendations/")) {
    return { group: "Mis repasos", title: "Detalle de repaso" };
  }
  if (clean === "/progress" || clean.startsWith("/progress/")) {
    return { group: "Mi aprendizaje", title: "Mi progreso" };
  }
  if (clean.startsWith("/learn/")) {
    return { group: "Mi aprendizaje", title: "Microlección" };
  }
  if (/^\/quiz\/[^/]+\/results$/.test(clean)) {
    return { group: "Mi aprendizaje", title: "Resultados" };
  }
  if (clean.startsWith("/quiz/")) {
    return { group: "Mi aprendizaje", title: "Cuestionario" };
  }
  if (clean === "/system-status") {
    return { group: "Soporte", title: "Estados del sistema" };
  }
  return { group: "Mi aprendizaje", title: "Nexo" };
}

/**
 * Partitions student recommendations into active (in_progress first, then priority_rank),
 * completed, and expired/dismissed buckets for crisp tabbed/compact inbox views.
 */
export function partitionStudentRecommendations<
  T extends { status?: string | null; priority_rank?: number | null }
>(items: T[]): { active: T[]; completed: T[]; expired: T[] } {
  const active: T[] = [];
  const completed: T[] = [];
  const expired: T[] = [];

  for (const item of items) {
    const status = (item.status || "").toLowerCase();
    if (
      status === "pending" ||
      status === "delivered" ||
      status === "in_progress"
    ) {
      active.push(item);
    } else if (status === "completed") {
      completed.push(item);
    } else if (status === "expired" || status === "dismissed") {
      expired.push(item);
    }
  }

  active.sort((a, b) => {
    const aProg = a.status === "in_progress" ? 0 : 1;
    const bProg = b.status === "in_progress" ? 0 : 1;
    if (aProg !== bProg) return aProg - bProg;
    const aRank =
      typeof a.priority_rank === "number" ? a.priority_rank : Number.MAX_SAFE_INTEGER;
    const bRank =
      typeof b.priority_rank === "number" ? b.priority_rank : Number.MAX_SAFE_INTEGER;
    return aRank - bRank;
  });

  return { active, completed, expired };
}

export interface CatalogActivityLike {
  course_id?: string | null;
  course_name: string;
  title: string;
  description?: string | null;
  latest_attempt_status?: string | null;
  can_attempt?: boolean;
  attempts_count?: number;
}

export interface CatalogMicrocontentLike {
  course_id?: string | null;
  course_name: string;
  knowledge_component_name: string;
  unit_title?: string | null;
  title: string;
}

export type CatalogActivityStatusFilter = "todos" | "en_curso" | "completados";

function normalizeKey(value: string | null | undefined): string {
  return (value || "").trim().toLowerCase();
}

function matchesSelectedCourse(
  item: { course_id?: string | null; course_name: string },
  selectedCourseKey: string
): boolean {
  if (!selectedCourseKey || selectedCourseKey === "all") return true;
  const target = normalizeKey(selectedCourseKey);
  if (item.course_id && normalizeKey(item.course_id) === target) return true;
  return normalizeKey(item.course_name) === target;
}

/**
 * Unified pure filter for `/courses` covering both quizzes and microcontents
 * by course (ID or normalized name), search text, status, and knowledge component.
 */
export function filterStudentCatalogItems<
  A extends CatalogActivityLike,
  M extends CatalogMicrocontentLike
>(params: {
  activities: A[];
  microcontents: M[];
  selectedCourseKey: string;
  selectedKcName: string;
  activityStatusFilter: CatalogActivityStatusFilter;
  searchTerm: string;
}): {
  filteredActivities: A[];
  filteredMicrocontents: M[];
  availableKcNames: string[];
} {
  const query = normalizeKey(params.searchTerm);
  const kcFilter = normalizeKey(params.selectedKcName);

  const courseMicros = params.microcontents.filter((mc) =>
    matchesSelectedCourse(mc, params.selectedCourseKey)
  );

  const kcSet = new Set<string>();
  for (const mc of courseMicros) {
    if (mc.knowledge_component_name?.trim()) {
      kcSet.add(mc.knowledge_component_name.trim());
    }
  }
  const availableKcNames = Array.from(kcSet).sort((a, b) =>
    a.localeCompare(b, "es")
  );

  const filteredActivities = params.activities.filter((act) => {
    if (!matchesSelectedCourse(act, params.selectedCourseKey)) return false;

    if (params.activityStatusFilter === "en_curso") {
      const isPendingOrActive =
        act.latest_attempt_status === "in_progress" ||
        (Boolean(act.can_attempt) && (act.attempts_count ?? 0) === 0);
      if (!isPendingOrActive) return false;
    } else if (params.activityStatusFilter === "completados") {
      const isDone =
        act.latest_attempt_status === "completed" ||
        (act.attempts_count ?? 0) > 0;
      if (!isDone) return false;
    }

    if (!query) return true;
    const haystack = `${act.title} ${act.description || ""} ${act.course_name}`.toLowerCase();
    return haystack.includes(query);
  });

  const filteredMicrocontents = courseMicros.filter((mc) => {
    if (
      params.selectedKcName &&
      params.selectedKcName !== "all" &&
      normalizeKey(mc.knowledge_component_name) !== kcFilter
    ) {
      return false;
    }
    if (!query) return true;
    const haystack = `${mc.title} ${mc.knowledge_component_name} ${mc.unit_title || ""} ${mc.course_name}`.toLowerCase();
    return haystack.includes(query);
  });

  return {
    filteredActivities,
    filteredMicrocontents,
    availableKcNames,
  };
}
