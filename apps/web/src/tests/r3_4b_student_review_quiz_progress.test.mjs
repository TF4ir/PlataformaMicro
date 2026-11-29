/**
 * Automated Unit, Contract & Simulated Integration Tests for TASK R3.4B:
 * Adaptive Review Experience (/learn/[id]), Quiz Flow (/quiz/[id]),
 * Results & Recovery (/quiz/[id]/results), Learning Progress (/progress),
 * and Catalog Origin Propagation (/courses).
 */

import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  buildCatalogLearnUrl,
  buildCatalogQuizUrl,
  buildExposurePayload,
  buildQuizNavigationUrl,
  buildQuizResultsUrl,
  buildStartAttemptPayload,
  computeBoundedResponseTimeSeconds,
  formatCompleteConflictGuidance,
  formatDurationSeconds,
  mapPredictiveDisclaimer,
  normalizeMicrocontentSections,
  normalizeProgressKCItem,
  parseLearningOrigin,
  resolveLearnCompletionAction,
  resolveLearnFlowContext,
  resolveQueryAttemptId,
  resolveQueryRecommendationId,
  resolveQuizFlowContext,
  resolveResultsAdaptationState,
} from "../lib/student-flow.ts";
import {
  FORBIDDEN_STUDENT_PHRASES,
  containsForbiddenPedagogicalLanguage,
  mapRetentionBand,
} from "../lib/pedagogical-empathy.ts";
import { ApiClientError, apiFetch } from "../lib/api/client.ts";

function source(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

function makeSearchParams(entries) {
  return new URLSearchParams(entries);
}

function mockJsonResponse(status, body) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: new Headers({ "Content-Type": "application/json" }),
  });
}

function makeRecommendation(overrides = {}) {
  return {
    id: "rec-100",
    knowledge_component_id: "kc-1",
    knowledge_component_name: "Leyes de Newton",
    course_name: "Física",
    microcontent: {
      id: "mc-1",
      title: "Segunda Ley de Newton",
      content_type: "text_summary",
      estimated_duration_seconds: 240,
    },
    selection_method: "predictive_model",
    decision_reason: "INTERNAL_RAW_REASON: P=0.52 <= 0.65",
    status: "in_progress",
    priority_rank: 1,
    reason_code: "BELOW_CONSOLIDATION_THRESHOLD",
    retention_band: "suggested_reinforcement",
    requires_quiz: true,
    linked_activity_id: "act-900",
    policy_version: "1.0.0",
    model_version: "das3h-v1.2",
    created_at: "2026-11-28T10:00:00Z",
    started_at: "2026-11-28T10:05:00Z",
    scheduled_for: "2026-11-28T10:00:00Z",
    cooldown_until: "2026-11-29T10:00:00Z",
    expires_at: "2026-12-05T10:00:00Z",
    completed_at: null,
    is_pending: false,
    ...overrides,
  };
}

describe("R3.4B · 1. Resolución de origin, recommendationId y payloads hacia /exposures y /attempts", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test("1.1. Lee recommendationId y su alias retrocompatible recommendation_id forzando origin='recommendation'", () => {
    // Primary param
    const ctx1 = resolveLearnFlowContext({
      searchParams: makeSearchParams({
        recommendationId: "rec-abc",
        origin: "catalog",
      }),
    });
    assert.equal(ctx1.origin, "recommendation");
    assert.equal(ctx1.recommendationId, "rec-abc");
    assert.equal(ctx1.exposureType, "review_study");

    // Legacy alias `recommendation_id` without explicit origin
    const ctx2 = resolveLearnFlowContext({
      searchParams: makeSearchParams({
        recommendation_id: "rec-legacy-1",
      }),
    });
    assert.equal(ctx2.origin, "recommendation");
    assert.equal(ctx2.recommendationId, "rec-legacy-1");
    assert.equal(ctx2.exposureType, "review_study");

    // Quiz context supports both recommendationId and recommendation_id
    const quizCtx = resolveQuizFlowContext({
      searchParams: makeSearchParams({
        recommendation_id: "rec-quiz-9",
      }),
    });
    assert.equal(quizCtx.origin, "recommendation");
    assert.equal(quizCtx.recommendationId, "rec-quiz-9");

    // Empty/whitespace recommendationId does not force recommendation
    assert.equal(
      resolveQueryRecommendationId(makeSearchParams({ recommendationId: "   " })),
      null
    );
  });

  test("1.2. Sin recommendationId garantiza recommendation_id=null y usa catalog/diagnostic/direct válidos", () => {
    const catalogCtx = resolveLearnFlowContext({
      searchParams: makeSearchParams({ origin: "catalog" }),
    });
    assert.equal(catalogCtx.origin, "catalog");
    assert.equal(catalogCtx.recommendationId, null);
    assert.equal(catalogCtx.exposureType, "initial_study");

    // Referrer fallback from /courses defaults to catalog
    const refCatalogCtx = resolveLearnFlowContext({
      searchParams: makeSearchParams({}),
      referrerPathname: "/courses",
    });
    assert.equal(refCatalogCtx.origin, "catalog");
    assert.equal(refCatalogCtx.recommendationId, null);

    // Diagnostic origin in quiz
    const diagCtx = resolveQuizFlowContext({
      searchParams: makeSearchParams({ origin: "diagnostic" }),
    });
    assert.equal(diagCtx.origin, "diagnostic");
    assert.equal(diagCtx.recommendationId, null);

    // Invalid or missing recommendationId when origin='recommendation' falls back safely (never violates CHECK)
    assert.equal(parseLearningOrigin("recommendation", null, "direct"), "direct");
    assert.equal(parseLearningOrigin("legacy_unknown", null, "catalog"), "catalog");
  });

  test("1.3. buildExposurePayload y POST /students/me/microcontents/{id}/exposures envían origin y recommendation_id coherentes", async () => {
    const startedAt = new Date("2026-11-28T11:00:00.000Z");
    const completedAt = new Date("2026-11-28T11:03:15.000Z");

    const recPayload = buildExposurePayload({
      startedAt,
      completedAt,
      activeReadingSeconds: 180,
      origin: "recommendation",
      recommendationId: "rec-100",
      sessionId: "sess-1",
      idempotencyKey: "idemp-1",
    });
    assert.equal(recPayload.origin, "recommendation");
    assert.equal(recPayload.recommendation_id, "rec-100");
    assert.equal(recPayload.exposure_type, "review_study");
    assert.equal(recPayload.duration_seconds, 195);

    const catalogPayload = buildExposurePayload({
      startedAt,
      completedAt,
      activeReadingSeconds: 120,
      origin: "catalog",
      recommendationId: "ignored-when-catalog",
      sessionId: "sess-2",
      idempotencyKey: "idemp-2",
    });
    assert.equal(catalogPayload.origin, "catalog");
    assert.equal(catalogPayload.recommendation_id, null);
    assert.equal(catalogPayload.exposure_type, "initial_study");

    const requests = [];
    globalThis.fetch = async (url, init) => {
      requests.push({
        url: String(url),
        method: init?.method,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return mockJsonResponse(201, {
        event_id: "evt-1",
        microcontent_id: "mc-1",
        knowledge_component_id: "kc-1",
        exposure_type: "review_study",
        origin: "recommendation",
        recommendation_id: "rec-100",
        recorded_at: "2026-11-28T11:03:15.000Z",
        recommendation_completed: false,
      });
    };

    await apiFetch("/api/v1/students/me/microcontents/mc-1/exposures", {
      method: "POST",
      body: JSON.stringify(recPayload),
    });

    assert.equal(requests.length, 1);
    assert.match(
      requests[0].url,
      /\/api\/v1\/students\/me\/microcontents\/mc-1\/exposures$/
    );
    assert.equal(requests[0].body.origin, "recommendation");
    assert.equal(requests[0].body.recommendation_id, "rec-100");
  });

  test("1.4. buildStartAttemptPayload y POST /students/me/activities/{id}/attempts propagan idempotency_key, origin y recommendation_id", async () => {
    const diagPayload = buildStartAttemptPayload({
      idempotencyKey: "key-diag-1",
      origin: "diagnostic",
      recommendationId: "should-be-nulled",
    });
    assert.deepEqual(diagPayload, {
      idempotency_key: "key-diag-1",
      origin: "diagnostic",
      recommendation_id: null,
    });

    const recPayload = buildStartAttemptPayload({
      idempotencyKey: "key-rec-1",
      origin: "recommendation",
      recommendationId: "rec-555",
    });
    assert.deepEqual(recPayload, {
      idempotency_key: "key-rec-1",
      origin: "recommendation",
      recommendation_id: "rec-555",
    });

    const captured = [];
    globalThis.fetch = async (url, init) => {
      captured.push({
        url: String(url),
        headers: init?.headers,
        body: JSON.parse(String(init?.body)),
      });
      return mockJsonResponse(201, {
        attempt_id: "att-1",
        activity_id: "act-900",
        attempt_number: 1,
        status: "in_progress",
        started_at: "2026-11-28T12:00:00Z",
        questions: [],
        origin: "recommendation",
        recommendation_id: "rec-555",
      });
    };

    const res = await apiFetch("/api/v1/students/me/activities/act-900/attempts", {
      method: "POST",
      headers: { "X-Idempotency-Key": "key-rec-1" },
      body: JSON.stringify(recPayload),
    });

    assert.equal(captured[0].headers["X-Idempotency-Key"], "key-rec-1");
    assert.equal(captured[0].body.origin, "recommendation");
    assert.equal(captured[0].body.recommendation_id, "rec-555");
    assert.equal(res.recommendation_id, "rec-555");
  });
});

describe("R3.4B · 2. Bifurcación R3.0 en /learn/[id] (requires_quiz, /complete y 409 Conflict)", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test("2.1. requires_quiz=true navega hacia /quiz/{linked_activity_id}?recommendationId=...&origin=recommendation sin llamar /complete", () => {
    const recWithQuiz = makeRecommendation({
      id: "rec-quiz-1",
      status: "in_progress",
      requires_quiz: true,
      linked_activity_id: "act-42",
    });

    const action = resolveLearnCompletionAction({
      origin: "recommendation",
      recommendationId: "rec-quiz-1",
      recommendation: recWithQuiz,
    });

    assert.equal(action.kind, "quiz_required");
    assert.equal(action.ctaLabel, "Continuar al cuestionario de repaso");
    assert.equal(
      action.quizHref,
      "/quiz/act-42?recommendationId=rec-quiz-1&origin=recommendation"
    );
  });

  test("2.2. requires_quiz=false expone CTA explícito 'Finalizar repaso' y permite /complete", () => {
    const recNoQuiz = makeRecommendation({
      id: "rec-noquiz-1",
      status: "in_progress",
      requires_quiz: false,
      linked_activity_id: null,
    });

    const action = resolveLearnCompletionAction({
      origin: "recommendation",
      recommendationId: "rec-noquiz-1",
      recommendation: recNoQuiz,
    });

    assert.equal(action.kind, "complete_review");
    assert.equal(action.ctaLabel, "Finalizar repaso");
    assert.equal(action.recommendationId, "rec-noquiz-1");
  });

  test("2.3. Estados terminales y lectura libre resuelven acciones sin /complete ni recommendationId", () => {
    const terminalAction = resolveLearnCompletionAction({
      origin: "recommendation",
      recommendationId: "rec-done",
      recommendation: makeRecommendation({ id: "rec-done", status: "completed" }),
    });
    assert.equal(terminalAction.kind, "already_terminal");
    assert.equal(terminalAction.ctaLabel, null);

    const catalogAction = resolveLearnCompletionAction({
      origin: "catalog",
      recommendationId: null,
      recommendation: null,
    });
    assert.equal(catalogAction.kind, "free_study");
    assert.equal(catalogAction.backHref, "/courses");
  });

  test("2.4. Manejo de 409 Conflict en /complete (QUIZ_REQUIRED_TO_COMPLETE y RECOMMENDATION_NOT_STARTED)", async () => {
    globalThis.fetch = async () =>
      mockJsonResponse(409, {
        detail: {
          title: "Cuestionario requerido",
          status: 409,
          detail: "Esta recomendación requiere completar el cuestionario asociado para finalizarse.",
          code: "QUIZ_REQUIRED_TO_COMPLETE",
          linked_activity_id: "act-linked-77",
        },
      });

    await assert.rejects(
      async () => {
        await apiFetch("/api/v1/students/me/recommendations/rec-100/complete", {
          method: "POST",
        });
      },
      (err) => {
        assert.ok(err instanceof ApiClientError);
        assert.equal(err.status, 409);
        assert.equal(err.code, "QUIZ_REQUIRED_TO_COMPLETE");
        const guidance = formatCompleteConflictGuidance(err, "rec-100");
        assert.equal(
          guidance.quizHref,
          "/quiz/act-linked-77?recommendationId=rec-100&origin=recommendation"
        );
        assert.equal(
          containsForbiddenPedagogicalLanguage(guidance.message),
          false
        );
        return true;
      }
    );

    const notStartedGuidance = formatCompleteConflictGuidance(
      { code: "RECOMMENDATION_NOT_STARTED" },
      "rec-200"
    );
    assert.equal(notStartedGuidance.canStartNow, true);
    assert.equal(
      containsForbiddenPedagogicalLanguage(notStartedGuidance.message),
      false
    );
  });

  test("2.5. Abandono en /learn/[id] nunca dispara /complete al salir o desmontar", () => {
    const learnSource = source("../app/(student)/learn/[id]/page.tsx");
    const flowSource = source("../lib/student-flow.ts");
    // Only invoked inside handleCompleteReview, never inside useEffect cleanup or exit Link
    const matches = learnSource.match(/completeRecommendation\(/g) || [];
    assert.equal(matches.length, 1);
    assert.match(learnSource, /resolveLearnCompletionAction/);
    assert.match(flowSource, /Continuar al cuestionario de repaso/);
    assert.match(flowSource, /Finalizar repaso/);
  });
});

describe("R3.4B · 3. Cuestionario, /submit en dos fases, Resultados y Recuperación (/recover-adaptation)", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test("3.1. /submit exitoso con adaptation.status='completed' y recommendation_transition='completed' actualiza estado en /results", () => {
    const submitResponse = {
      attempt_id: "att-ok-1",
      activity_id: "act-1",
      status: "completed",
      evaluation: {
        score: 40,
        correct_answers: 2,
        total_questions: 5,
        duration_seconds: 142,
        completed_at: "2026-11-28T13:10:00Z",
      },
      recommendation_transition: {
        recommendation_id: "rec-100",
        previous_status: "in_progress",
        current_status: "completed",
      },
      adaptation: {
        status: "completed",
        recoverable: false,
        error_code: null,
        new_recommendations_count: 1,
        updated_at: "2026-11-28T13:10:01Z",
      },
    };

    const resolved = resolveResultsAdaptationState({
      attemptId: "att-ok-1",
      submitContext: submitResponse,
    });

    assert.equal(resolved.isCompleted, true);
    assert.equal(resolved.needsRecovery, false);
    assert.equal(resolved.durationSeconds, 142);
    assert.equal(resolved.recommendationTransition?.current_status, "completed");
    assert.equal(formatDurationSeconds(resolved.durationSeconds), "2 min 22 s");
  });

  test("3.2. Fallo parcial en /submit (adaptation.status='failed', recoverable=true) preserva calificación y habilita recuperación idempotente", async () => {
    const partialSubmitResponse = {
      attempt_id: "att-partial-1",
      activity_id: "act-1",
      status: "completed",
      evaluation: {
        score: 80,
        correct_answers: 4,
        total_questions: 5,
        duration_seconds: 95,
        completed_at: "2026-11-28T13:20:00Z",
      },
      recommendation_transition: {
        recommendation_id: "rec-100",
        previous_status: "in_progress",
        current_status: "completed",
      },
      adaptation: {
        status: "failed",
        recoverable: true,
        error_code: "INFERENCE_TIMEOUT",
        new_recommendations_count: 0,
        updated_at: "2026-11-28T13:20:05Z",
      },
    };

    const pendingState = resolveResultsAdaptationState({
      attemptId: "att-partial-1",
      submitContext: partialSubmitResponse,
    });
    assert.equal(pendingState.needsRecovery, true);
    assert.equal(pendingState.isCompleted, false);
    assert.equal(pendingState.recommendationTransition?.current_status, "completed");

    // Fallback detection via dashboard when /results is opened on a fresh tab without sessionStorage
    const fromDashboard = resolveResultsAdaptationState({
      attemptId: "att-partial-1",
      submitContext: null,
      dashboard: {
        pending_adaptation_attempt_id: "att-partial-1",
        last_activity: null,
      },
      startedAt: "2026-11-28T13:18:25Z",
      completedAt: "2026-11-28T13:20:00Z",
    });
    assert.equal(fromDashboard.needsRecovery, true);
    assert.equal(fromDashboard.durationSeconds, 95);

    // Execute recovery via POST /recover-adaptation
    globalThis.fetch = async (url, init) => {
      assert.equal(init?.method, "POST");
      assert.match(
        String(url),
        /\/api\/v1\/students\/me\/attempts\/att-partial-1\/recover-adaptation$/
      );
      return mockJsonResponse(200, {
        attempt_id: "att-partial-1",
        status: "completed",
        adaptation: {
          status: "completed",
          recoverable: false,
          error_code: null,
          new_recommendations_count: 2,
          updated_at: "2026-11-28T13:21:00Z",
        },
        already_completed: false,
      });
    };

    const recovered = await apiFetch(
      "/api/v1/students/me/attempts/att-partial-1/recover-adaptation",
      { method: "POST" }
    );
    const afterRecovery = resolveResultsAdaptationState({
      attemptId: "att-partial-1",
      submitContext: recovered,
    });
    assert.equal(afterRecovery.needsRecovery, false);
    assert.equal(afterRecovery.isCompleted, true);
    assert.equal(afterRecovery.adaptation?.new_recommendations_count, 2);
  });

  test("3.3. Seguridad del cuestionario y compatibilidad attemptId / attempt_id", () => {
    assert.equal(
      resolveQueryAttemptId(makeSearchParams({ attemptId: "att-123" })),
      "att-123"
    );
    assert.equal(
      resolveQueryAttemptId(makeSearchParams({ attempt_id: "att-legacy-123" })),
      "att-legacy-123"
    );
    assert.equal(
      buildQuizResultsUrl("act-1", "att-123"),
      "/quiz/act-1/results?attemptId=att-123"
    );
    assert.equal(
      buildQuizNavigationUrl("act-1", {
        origin: "recommendation",
        recommendationId: "rec-1",
      }),
      "/quiz/act-1?recommendationId=rec-1&origin=recommendation"
    );

    const quizSrc = source("../app/(student)/quiz/[id]/page.tsx");
    const resultsSrc = source("../app/(student)/quiz/[id]/results/page.tsx");

    // Quiz active view must never fetch results or teacher details or render explanations before submit
    assert.doesNotMatch(quizSrc, /getAttemptResults/);
    assert.doesNotMatch(quizSrc, /getActivity\(/);
    assert.doesNotMatch(quizSrc, /is_correct/);
    assert.doesNotMatch(quizSrc, /correct_option/);
    assert.doesNotMatch(quizSrc, /feedback\??\.explanation/);

    // Results view renders 3 sections and reuses AdaptationRecoveryBanner
    assert.match(resultsSrc, /AdaptationRecoveryBanner/);
    assert.match(resultsSrc, /Ver mi plan actualizado/);
  });
});

describe("R3.4B · 4. Separación Semántica en /progress y Lenguaje Pedagógico Empático", () => {
  test("4.1. normalizeProgressKCItem separa estrictamente observed_metrics de predictive_estimate y escala correctamente 0..1 a %", () => {
    const kc = normalizeProgressKCItem({
      kc_id: "kc-newton",
      kc_name: "Leyes de Newton",
      knowledge_component_id: "kc-newton",
      knowledge_component_name: "Leyes de Newton",
      course_name: "Física",
      unit_title: "Dinámica",
      observed_accuracy: 80.0,
      total_answers: 15,
      status: "Consolidado",
      estimated_retention: 76.5,
      is_cold_start: false,
      retention_band: "ideal_review",
      model_version: "das3h-v1.2",
      disclaimer_code: "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE",
      observed_metrics: {
        attempts_count: 3,
        total_answers: 15,
        correct_answers: 12,
        observed_accuracy: 0.8,
        completed_reviews: 2,
        last_activity_at: "2026-11-28T10:00:00Z",
      },
      predictive_estimate: {
        p_mastery: 0.782,
        estimated_retention: 0.765,
        confidence: 0.71,
        retention_band: "ideal_review",
        model_version: "das3h-v1.2",
        estimated_at: "2026-11-28T10:00:02Z",
        disclaimer_code: "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE",
      },
    });

    assert.equal(kc.observed.attemptsCount, 3);
    assert.equal(kc.observed.correctAnswers, 12);
    assert.equal(kc.observed.totalAnswers, 15);
    assert.equal(kc.observed.accuracyPercentage, 80);
    assert.equal(kc.observed.completedReviews, 2);

    const bandInfo = mapRetentionBand(kc.predictive.retentionBand);
    assert.equal(bandInfo.band, "ideal_review");
    assert.equal(bandInfo.badgeLabel, "Momento ideal para repasar");
    assert.equal(bandInfo.variant, "info");
    assert.equal(kc.predictive.modelVersion, "das3h-v1.2");
    assert.match(kc.predictive.disclaimerText, /estimación/i);
    assert.equal(
      containsForbiddenPedagogicalLanguage(kc.predictive.disclaimerText),
      false
    );
  });

  test("4.2. KC sin respuestas observadas mantiene accuracyPercentage=null (no 0%) y fallback exploring empático", () => {
    const emptyKc = normalizeProgressKCItem({
      kc_id: "kc-empty",
      kc_name: "Termodinámica",
      unit_title: "Energía",
      observed_accuracy: 0,
      total_answers: 0,
      status: "Sin evaluar",
      is_cold_start: true,
      observed_metrics: {
        attempts_count: 0,
        total_answers: 0,
        correct_answers: 0,
        observed_accuracy: 0,
        completed_reviews: 0,
        last_activity_at: null,
      },
      predictive_estimate: {
        p_mastery: null,
        estimated_retention: null,
        confidence: null,
        retention_band: "exploring",
        model_version: null,
        estimated_at: null,
        disclaimer_code: "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE",
      },
    });

    assert.equal(emptyKc.observed.accuracyPercentage, null);
    assert.equal(
      mapRetentionBand(emptyKc.predictive.retentionBand).badgeLabel,
      "En exploración"
    );
    assert.equal(emptyKc.predictive.modelVersion, null);
    assert.equal(
      containsForbiddenPedagogicalLanguage(
        mapPredictiveDisclaimer("ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE")
      ),
      false
    );
  });

  test("4.3. Ninguna vista R3.4B contiene frases pedagógicas prohibidas ni expone decision_reason", () => {
    const r34bFiles = [
      "../lib/student-flow.ts",
      "../app/(student)/learn/[id]/page.tsx",
      "../app/(student)/quiz/[id]/page.tsx",
      "../app/(student)/quiz/[id]/results/page.tsx",
      "../app/(student)/progress/page.tsx",
      "../app/(student)/courses/page.tsx",
    ];

    for (const filePath of r34bFiles) {
      const content = source(filePath);
      const lower = content.toLowerCase();
      for (const phrase of FORBIDDEN_STUDENT_PHRASES) {
        assert.equal(
          lower.includes(phrase),
          false,
          `Frase prohibida "${phrase}" detectada en ${filePath}`
        );
      }
      if (filePath.endsWith(".tsx")) {
        assert.doesNotMatch(
          content,
          /decision_reason/,
          `La vista ${filePath} no debe exponer decision_reason crudo`
        );
      }
    }

    const progressSrc = source("../app/(student)/progress/page.tsx");
    assert.match(progressSrc, /Tu rendimiento observado/);
    assert.match(progressSrc, /Estimación de consolidación \(modelo predictivo\)/);
    assert.match(progressSrc, /Reintentar/);
    assert.match(progressSrc, /buildQuizResultsUrl/);
  });
});

describe("R3.4B · 5. Propagación de origin=catalog en /courses", () => {
  test("5.1. Builders y enlaces de /courses propagan ?origin=catalog sin recommendationId", () => {
    const learnUrl = buildCatalogLearnUrl("mc-777");
    const quizUrl = buildCatalogQuizUrl("act-888");

    assert.equal(learnUrl, "/learn/mc-777?origin=catalog");
    assert.equal(quizUrl, "/quiz/act-888?origin=catalog");
    assert.doesNotMatch(learnUrl, /recommendationId|recommendation_id/);
    assert.doesNotMatch(quizUrl, /recommendationId|recommendation_id/);

    const coursesSrc = source("../app/(student)/courses/page.tsx");
    assert.match(coursesSrc, /buildCatalogLearnUrl/);
    assert.match(coursesSrc, /buildCatalogQuizUrl/);
    assert.match(coursesSrc, /Exploración voluntaria del catálogo/i);
    assert.doesNotMatch(
      coursesSrc,
      /\/quiz\/\$\{[^}]+\}\?(?!.*origin=catalog)/
    );
    assert.doesNotMatch(
      coursesSrc,
      /\/learn\/\$\{[^}]+\}[^"]*recommendationId/
    );
  });
});

describe("R3.4B · 6. Endurecimiento de casos borde (normalización de contenido, límites y recuperación)", () => {
  test("6.1. normalizeMicrocontentSections normaliza IDs no contiguos, snake_case y body sin sections", () => {
    const snakeSections = normalizeMicrocontentSections(
      {
        sections: [
          {
            id: 0,
            nav_title: "Introducción",
            heading: "Paso A",
            tag: "TAG",
            lead: "Resumen A",
            duration_minutes: 3,
            key_takeaways: [{ label: "Clave", text: "Recordar A" }],
          },
          {
            id: 99,
            nav_title: "Aplicación",
            heading: "Paso B",
            tag: "TAG",
            lead: "Resumen B",
            duration_minutes: 2,
          },
        ],
      },
      "Título"
    );
    assert.equal(snakeSections.length, 2);
    assert.equal(snakeSections[0].id, 1);
    assert.equal(snakeSections[0].navTitle, "Introducción");
    assert.equal(snakeSections[0].durationMinutes, 3);
    assert.equal(snakeSections[0].keyTakeaways?.[0].text, "Recordar A");
    assert.equal(snakeSections[1].id, 2);
    assert.equal(snakeSections[1].navTitle, "Aplicación");

    const flatBody = normalizeMicrocontentSections(
      {
        summary: "Resumen principal",
        body: "Contenido completo en bloque único.",
        formula: "E = mc^2",
        analogy: { title: "Analogía", body: "Ejemplo práctico" },
        keyTakeaways: [{ number: "01", text: "Idea central" }],
      },
      "Relatividad",
      180
    );
    assert.equal(flatBody.length, 1);
    assert.equal(flatBody[0].id, 1);
    assert.equal(flatBody[0].lead, "Resumen principal");
    assert.equal(flatBody[0].body, "Contenido completo en bloque único.");
    assert.equal(flatBody[0].formula, "E = mc^2");
    assert.equal(flatBody[0].analogy?.body, "Ejemplo práctico");
    assert.equal(flatBody[0].keyTakeaways?.[0].text, "Idea central");
  });

  test("6.2. resolveLearnCompletionAction detecta discrepancia microcontentId vs recommendationId", () => {
    const mismatch = resolveLearnCompletionAction({
      origin: "recommendation",
      recommendationId: "rec-100",
      recommendation: makeRecommendation({
        id: "rec-100",
        microcontent: {
          id: "mc-real",
          title: "Real",
          content_type: "text_summary",
          estimated_duration_seconds: 180,
        },
      }),
      microcontentId: "mc-other",
    });

    assert.equal(mismatch.kind, "recommendation_mismatch");
    assert.equal(
      mismatch.learnHref,
      "/learn/mc-real?recommendationId=rec-100&origin=recommendation"
    );
  });

  test("6.3. computeBoundedResponseTimeSeconds acota (0, 3600] y buildExposurePayload evita NaN", () => {
    assert.equal(computeBoundedResponseTimeSeconds(10_000, 10_000), 1);
    assert.equal(computeBoundedResponseTimeSeconds(10_000, 9_000), 1);
    assert.equal(computeBoundedResponseTimeSeconds(10_000, 35_000), 25);
    assert.equal(computeBoundedResponseTimeSeconds(0, 7_200_000), 3600);
    assert.equal(computeBoundedResponseTimeSeconds(Number.NaN, 10_000), 1);

    const invalidDatePayload = buildExposurePayload({
      startedAt: new Date("invalid"),
      completedAt: new Date("2026-11-28T12:00:00Z"),
      activeReadingSeconds: 45,
      origin: "direct",
      recommendationId: null,
      sessionId: "s-1",
      idempotencyKey: "k-1",
    });
    assert.equal(Number.isFinite(invalidDatePayload.duration_seconds), true);
    assert.ok(invalidDatePayload.duration_seconds >= 1);
  });

  test("6.4. resolveResultsAdaptationState concilia sessionStorage obsoleto con dashboard actualizado y conserva conteo recuperado", () => {
    const staleCached = {
      attempt_id: "att-stale-1",
      activity_id: "act-1",
      status: "completed",
      adaptation: {
        status: "failed",
        recoverable: true,
        error_code: "INFERENCE_TIMEOUT",
        new_recommendations_count: 0,
        updated_at: "2026-11-28T12:00:00Z",
      },
    };

    const healed = resolveResultsAdaptationState({
      attemptId: "att-stale-1",
      submitContext: staleCached,
      dashboard: {
        pending_adaptation_attempt_id: null,
        last_activity: {
          last_quiz_attempt: {
            attempt_id: "att-stale-1",
            adaptation_status: "completed",
          },
        },
      },
    });
    assert.equal(healed.needsRecovery, false);
    assert.equal(healed.isCompleted, true);

    const bannerSrc = source("../components/student/adaptation-recovery-banner.tsx");
    const resultsSrc = source("../app/(student)/quiz/[id]/results/page.tsx");
    const learnSrc = source("../app/(student)/learn/[id]/page.tsx");
    const quizSrc = source("../app/(student)/quiz/[id]/page.tsx");

    assert.match(bannerSrc, /onRecovered\(response\)/);
    assert.match(resultsSrc, /recoveredResponse\?\.adaptation/);
    assert.match(learnSrc, /recommendation\.status === "pending"/);
    assert.match(quizSrc, /computeBoundedResponseTimeSeconds/);
  });
});
