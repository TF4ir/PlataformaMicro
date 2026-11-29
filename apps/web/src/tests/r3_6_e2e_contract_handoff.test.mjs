/**
 * Automated End-to-End Frontend Contract & State-Handoff Verification (TASK R3.6).
 *
 * Complements R3.4A, R3.4B, and R3.5B unit tests by simulating a single end-to-end
 * payload handoff across the frontend pure modules:
 *   StudentDashboard -> Recommendation /start URL -> Microcontent Exposure ->
 *   Attempt/Answer/Submit -> Results Adaptation Banner & Recovery -> Progress Split ->
 *   Teacher Dashboard / Students / Student Detail / Reports Rigor & Minor PII Guards.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";

import {
  mapReasonCode,
  mapRetentionBand,
  containsForbiddenPedagogicalLanguage,
} from "../lib/pedagogical-empathy.ts";
import {
  buildLearnNavigationUrl,
  formatStartConflictMessage,
  resolvePlanStateView,
  sortLearningPlan,
} from "../lib/student-plan.ts";
import {
  buildExposurePayload,
  buildQuizNavigationUrl,
  buildQuizResultsUrl,
  buildStartAttemptPayload,
  normalizeProgressKCItem,
  resolveLearnCompletionAction,
  resolveResultsAdaptationState,
} from "../lib/student-flow.ts";
import {
  buildPseudonymousHeatmapCsv,
  containsForbiddenTeacherPII,
  extractTopErrorQuestions,
  formatObservedMetric,
  formatSampleMetadataSummary,
  mapTeacherPredictiveDisclaimer,
  summarizeAdaptiveCycle,
} from "../lib/teacher-analytics.ts";

describe("TASK R3.6: Cross-Flow Frontend E2E Contract Handoff", () => {
  test("1. Recorrido completo Estudiante -> Adaptación -> Docente con trazabilidad y empatía", () => {
    const recId = "rec-e2e-001";
    const microcontentId = "mc-e2e-001";
    const activityId = "act-e2e-001";
    const attemptId = "att-e2e-001";

    // Step 1: Student dashboard plan state & empathetic copy
    const dashboardMock = {
      plan_state: "active_recommendations",
      learning_plan: [
        {
          id: recId,
          knowledge_component_id: "kc-1",
          knowledge_component_name: "Dinámica Molecular",
          microcontent: {
            id: microcontentId,
            title: "Microlección Dinámica",
            content_type: "text_summary",
            estimated_duration_seconds: 180,
          },
          selection_method: "predictive_model",
          reason_code: "PROJECTED_DECAY_WINDOW",
          retention_band: "ideal_review",
          status: "delivered",
          priority_rank: 1,
          requires_quiz: true,
          linked_activity_id: activityId,
          created_at: "2026-11-28T10:00:00Z",
        },
      ],
      pending_adaptation_attempt_id: null,
      next_review_available_at: null,
      cold_start_context: null,
    };

    const planView = resolvePlanStateView(dashboardMock);
    assert.equal(planView.state, "active_recommendations");
    assert.equal(containsForbiddenPedagogicalLanguage(planView.title), false);
    assert.equal(containsForbiddenPedagogicalLanguage(planView.subtitle ?? ""), false);

    const sortedPlan = sortLearningPlan(dashboardMock.learning_plan);
    assert.equal(sortedPlan[0].id, recId);
    const reasonMeta = mapReasonCode(sortedPlan[0].reason_code);
    const bandMeta = mapRetentionBand(sortedPlan[0].retention_band);
    assert.equal(containsForbiddenPedagogicalLanguage(reasonMeta.label), false);
    assert.equal(containsForbiddenPedagogicalLanguage(bandMeta.copy), false);

    // Step 2: /start navigation -> /learn/[id]
    const learnUrl = buildLearnNavigationUrl({
      microcontent_id: microcontentId,
      recommendation_id: recId,
    });
    assert.equal(
      learnUrl,
      `/learn/${microcontentId}?recommendationId=${recId}&origin=recommendation`
    );

    // Step 3: /exposures payload preserves origin='recommendation' & recommendation_id
    const exposurePayload = buildExposurePayload({
      startedAt: new Date("2026-11-28T10:00:00Z"),
      completedAt: new Date("2026-11-28T10:02:25Z"),
      activeReadingSeconds: 130,
      origin: "recommendation",
      recommendationId: recId,
      sessionId: "sess-e2e-1",
      idempotencyKey: "exp-idem-1",
    });
    assert.equal(exposurePayload.origin, "recommendation");
    assert.equal(exposurePayload.recommendation_id, recId);

    // Step 4: Branching on requires_quiz === true routes to quiz with traceability
    const learnAction = resolveLearnCompletionAction({
      origin: "recommendation",
      recommendationId: recId,
      microcontentId,
      recommendation: {
        ...dashboardMock.learning_plan[0],
        status: "in_progress",
      },
    });
    assert.equal(learnAction.kind, "quiz_required");
    const quizUrl = buildQuizNavigationUrl(activityId, {
      origin: "recommendation",
      recommendationId: recId,
    });
    assert.equal(
      quizUrl,
      `/quiz/${activityId}?recommendationId=${recId}&origin=recommendation`
    );

    // Step 5: Attempt payload carries exact origin & recommendation_id
    const attemptPayload = buildStartAttemptPayload({
      origin: "recommendation",
      recommendationId: recId,
      idempotencyKey: "att-idem-1",
    });
    assert.equal(attemptPayload.origin, "recommendation");
    assert.equal(attemptPayload.recommendation_id, recId);

    // Step 6: Voluntary catalog exploration keeps recommendation_id null
    const catalogPayload = buildStartAttemptPayload({
      origin: "catalog",
      recommendationId: recId, // stripped automatically for non-recommendation origin
      idempotencyKey: "cat-idem-1",
    });
    assert.equal(catalogPayload.origin, "catalog");
    assert.equal(catalogPayload.recommendation_id, null);

    // Step 7: Submit partial failure -> adaptation recovery state on /results
    const resultsUrl = buildQuizResultsUrl(activityId, attemptId);
    assert.equal(resultsUrl, `/quiz/${activityId}/results?attemptId=${attemptId}`);

    const failedAdaptState = resolveResultsAdaptationState({
      attemptId,
      submitContext: {
        attempt_id: attemptId,
        status: "completed",
        evaluation: {
          score: 50,
          correct_answers: 1,
          total_questions: 2,
          completed_at: "2026-11-28T10:05:00Z",
        },
        recommendation_transition: {
          recommendation_id: recId,
          previous_status: "in_progress",
          current_status: "completed",
        },
        adaptation: {
          status: "failed",
          recoverable: true,
          error_code: "INFERENCE_TIMEOUT",
          new_recommendations_count: 0,
        },
      },
    });
    assert.equal(failedAdaptState.adaptation?.recoverable, true);
    assert.equal(failedAdaptState.adaptation?.status, "failed");
    assert.equal(
      failedAdaptState.recommendationTransition?.current_status,
      "completed"
    );

    // Step 8: /progress normalizes 0..1 vs 0..100 scale cleanly
    const kcNormalized = normalizeProgressKCItem({
      kc_id: "kc-1",
      knowledge_component_id: "kc-1",
      kc_name: "Dinámica Molecular",
      knowledge_component_name: "Dinámica Molecular",
      observed_metrics: {
        attempts_count: 1,
        total_answers: 2,
        correct_answers: 1,
        observed_accuracy: 0.5,
      },
      predictive_estimate: {
        p_mastery: 0.62,
        estimated_retention: 0.71,
        retention_band: "ideal_review",
        disclaimer_code: "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE",
      },
    });
    assert.equal(kcNormalized.observed.accuracyPercentage, 50);
    assert.equal(
      kcNormalized.predictive.disclaimerCode,
      "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE"
    );

    // Step 9: Teacher telemetry rigor, zero PII & pseudonymous CSV export
    const teacherSample = formatSampleMetadataSummary({
      sample_size_students: 1,
      sample_size_events: 3,
      period_start: "2026-11-28T10:00:00Z",
      period_end: "2026-11-28T10:06:00Z",
      low_sample_warning: true,
    });
    assert.equal(teacherSample.lowSampleWarning, true);
    assert.equal(formatObservedMetric(null), "Sin evidencia aún");
    assert.match(
      mapTeacherPredictiveDisclaimer("ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE"),
      /solo lectura/i
    );

    const cycle = summarizeAdaptiveCycle({
      recommendations_by_status: {
        pending: 0,
        delivered: 0,
        in_progress: 0,
        completed: 1,
        expired: 0,
        dismissed: 0,
        total: 1,
      },
      top_recommended_kcs: [],
      no_content_available_kcs: [],
    });
    assert.equal(cycle.completed, 1);

    const errQuestions = extractTopErrorQuestions([
      {
        question_id: "q-2",
        question_text: "Pregunta Q2",
        knowledge_component_id: "kc-1",
        knowledge_component_name: "Dinámica Molecular",
        total_answers: 2,
        incorrect_answers: 1,
        correct_answers: 1,
        error_rate: 50,
        accuracy_rate: 50,
        sample_size_students: 1,
        sample_size_events: 2,
        low_sample_warning: true,
      },
    ]);
    assert.equal(errQuestions[0].lowSampleWarning, true);
    assert.equal(errQuestions[0].errorRateDisplay, "50.0%");

    const safeTeacherPayload = {
      student_id: "uuid-1",
      student_code: "EST-R36-01",
      student_id_pseudo: "STU-1234",
      full_name: "Participante Pseudo 01",
    };
    assert.equal(
      containsForbiddenTeacherPII(safeTeacherPayload, ["stu@example.invalid"]),
      false
    );

    const csv = buildPseudonymousHeatmapCsv({
      kcs: [{ id: "kc-1", name: "Dinámica Molecular" }],
      rows: [
        {
          student_code: "EST-R36-01",
          section_name: "5to A",
          kcs: { "kc-1": { accuracy: 50, status: "Refuerzo sugerido" } },
        },
      ],
    });
    assert.match(csv, /"EST-R36-01"/);
    assert.doesNotMatch(csv, /Participante Pseudo 01/);
  });

  test("2. Conflicto 409 en /start o /complete produce guía clara y no destructiva", () => {
    const expired = formatStartConflictMessage("RECOMMENDATION_EXPIRED");
    assert.match(expired, /plazo/i);

    const unavailable = formatStartConflictMessage("CONTENT_UNAVAILABLE");
    assert.match(unavailable, /disponible/i);
  });
});
