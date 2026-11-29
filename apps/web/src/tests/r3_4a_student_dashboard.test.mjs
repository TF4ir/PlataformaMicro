/**
 * Automated Unit & Contract Tests for TASK R3.4A:
 * Student Dashboard, Adaptive Plan (8 states), Cold-Start, Cooldown,
 * Empathetic Pedagogical Language, /start Idempotency, and /recover-adaptation.
 */

import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  FORBIDDEN_STUDENT_PHRASES,
  containsForbiddenPedagogicalLanguage,
  mapReasonCode,
  mapRecommendationStatus,
  mapRetentionBand,
  mapSelectionMethodLabel,
} from "../lib/pedagogical-empathy.ts";
import {
  buildLearnNavigationUrl,
  extractDashboardSummary,
  formatDurationMinutes,
  formatStartConflictMessage,
  mapAdaptationStatusBadge,
  parseLastActivity,
  resolvePlanStateView,
  sortLearningPlan,
} from "../lib/student-plan.ts";
import { ApiClientError, apiFetch } from "../lib/api/client.ts";

function source(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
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
    id: "rec-1",
    knowledge_component_id: "kc-1",
    knowledge_component_name: "Leyes de Newton",
    course_name: "Física",
    microcontent: {
      id: "mc-1",
      title: "Segunda Ley de Newton",
      content_type: "text_summary",
      estimated_duration_seconds: 300,
    },
    selection_method: "predictive_model",
    decision_reason: "INTERNAL_RAW_TECH_REASON: P=0.41 <= tau=0.65",
    status: "pending",
    priority_rank: 1,
    reason_code: "BELOW_CONSOLIDATION_THRESHOLD",
    retention_band: "suggested_reinforcement",
    requires_quiz: true,
    linked_activity_id: "act-1",
    policy_version: "1.0.0",
    model_version: "das3h-v1.2",
    created_at: "2026-11-21T20:56:18.000Z",
    started_at: null,
    scheduled_for: "2026-11-21T20:56:18.000Z",
    cooldown_until: "2026-11-22T20:56:18.000Z",
    expires_at: "2026-11-28T20:56:18.000Z",
    completed_at: null,
    is_pending: true,
    ...overrides,
  };
}

describe("R3.4A · 1. Mapeo de Lenguaje Pedagógico Empático", () => {
  test("1.1. Mapea todos los reason_code de Sección 6.1 exactamente", () => {
    const cases = [
      {
        code: "COLD_START_INITIAL",
        label: "En exploración",
        description:
          "Buen punto de partida para conocer este tema y personalizar tus repasos.",
      },
      {
        code: "SCHEDULED_CANONICAL",
        label: "Repaso programado",
        description:
          "Este tema forma parte de tu calendario inicial de repaso.",
      },
      {
        code: "BELOW_CONSOLIDATION_THRESHOLD",
        label: "Refuerzo sugerido",
        description:
          "Concepto por consolidar. Te sugerimos una breve lectura para fijar ideas clave.",
      },
      {
        code: "PROJECTED_DECAY_WINDOW",
        label: "Momento ideal",
        description:
          "Oportunidad recomendada para refrescar este concepto antes de que pierda fuerza.",
      },
      {
        code: "TEACHER_ASSIGNED",
        label: "Sugerido por tu docente",
        description:
          "Tu docente ha incluido este tema en tu plan de práctica.",
      },
    ];

    for (const c of cases) {
      const mapped = mapReasonCode(c.code);
      assert.equal(mapped.code, c.code);
      assert.equal(mapped.label, c.label);
      assert.equal(mapped.description, c.description);
      assert.equal(containsForbiddenPedagogicalLanguage(mapped.label), false);
      assert.equal(
        containsForbiddenPedagogicalLanguage(mapped.description),
        false
      );
    }
  });

  test("1.2. Fallback seguro ante reason_code desconocido o nulo sin exponer texto técnico", () => {
    for (const raw of [null, undefined, "", "INTERNAL_SQL_CODE_99"]) {
      const mapped = mapReasonCode(raw);
      assert.equal(mapped.code, "UNKNOWN");
      assert.ok(mapped.label.length > 0);
      assert.ok(mapped.description.length > 0);
      assert.doesNotMatch(mapped.label, /INTERNAL_SQL_CODE/i);
      assert.doesNotMatch(mapped.description, /INTERNAL_SQL_CODE/i);
      assert.equal(
        containsForbiddenPedagogicalLanguage(mapped.description),
        false
      );
    }
  });

  test("1.3. Mapea todos los retention_band de Sección 6.2 con variante y copy empático", () => {
    const cases = [
      {
        band: "consolidated",
        badgeLabel: "Consolidado",
        variant: "success",
      },
      {
        band: "ideal_review",
        badgeLabel: "Momento ideal para repasar",
        variant: "info",
      },
      {
        band: "suggested_reinforcement",
        badgeLabel: "Refuerzo sugerido",
        variant: "warning",
      },
      {
        band: "exploring",
        badgeLabel: "En exploración",
        variant: "secondary",
      },
    ];

    for (const c of cases) {
      const mapped = mapRetentionBand(c.band);
      assert.equal(mapped.band, c.band);
      assert.equal(mapped.badgeLabel, c.badgeLabel);
      assert.equal(mapped.variant, c.variant);
      assert.ok(mapped.copy.length > 10);
      assert.equal(
        containsForbiddenPedagogicalLanguage(mapped.badgeLabel),
        false
      );
      assert.equal(containsForbiddenPedagogicalLanguage(mapped.copy), false);
    }

    const unknownBand = mapRetentionBand("unexpected_band");
    assert.equal(unknownBand.band, "UNKNOWN");
    assert.equal(unknownBand.variant, "secondary");
  });

  test("1.4. Verificación léxica: ningún archivo UI estudiantil actualizado contiene frases prohibidas ni muestra decision_reason", () => {
    const studentFiles = [
      "../lib/pedagogical-empathy.ts",
      "../lib/student-plan.ts",
      "../components/student/recommendation-card.tsx",
      "../components/student/learning-plan-section.tsx",
      "../components/student/adaptation-recovery-banner.tsx",
      "../app/(student)/dashboard/page.tsx",
      "../app/(student)/recommendations/page.tsx",
      "../app/(student)/recommendations/[id]/page.tsx",
    ];

    for (const path of studentFiles) {
      const text = source(path);
      const lower = text.toLowerCase();
      // Ignore the explicit constant definition inside pedagogical-empathy.ts
      const cleaned =
        path === "../lib/pedagogical-empathy.ts"
          ? lower.replace(/export const forbidden_student_phrases[\s\S]*?\] as const;/, "")
          : lower;

      for (const phrase of FORBIDDEN_STUDENT_PHRASES) {
        assert.equal(
          cleaned.includes(phrase),
          false,
          `Frase prohibida "${phrase}" detectada en ${path}`
        );
      }

      if (path.endsWith(".tsx")) {
        assert.doesNotMatch(
          text,
          /decision_reason/,
          `La vista ${path} no debe referenciar ni renderizar decision_reason crudo`
        );
      }
    }
  });
});

describe("R3.4A · 2. Estados de plan_state, Cold-Start, Cooldown, Summary y Last Activity", () => {
  test("2.1. Renderizado determinista de los 8 estados de plan_state", () => {
    const inProgressRec = makeRecommendation({
      id: "rec-prog",
      status: "in_progress",
      priority_rank: 2,
      started_at: "2026-11-28T10:00:00Z",
    });
    const pendingRec1 = makeRecommendation({
      id: "rec-p1",
      status: "pending",
      priority_rank: 1,
    });
    const pendingRec2 = makeRecommendation({
      id: "rec-p2",
      status: "delivered",
      priority_rank: 2,
      requires_quiz: false,
      linked_activity_id: null,
    });

    // 1. active_in_progress
    const s1 = resolvePlanStateView({
      plan_state: "active_in_progress",
      learning_plan: [pendingRec1, inProgressRec],
      cold_start_context: {},
      next_review_available_at: null,
    });
    assert.equal(s1.state, "active_in_progress");
    assert.equal(s1.primaryRecommendation?.id, "rec-prog");
    assert.equal(s1.queuedRecommendations.length, 1);
    assert.equal(s1.queuedRecommendations[0].id, "rec-p1");

    // 2. active_recommendations (sorted by priority_rank)
    const s2 = resolvePlanStateView({
      plan_state: "active_recommendations",
      learning_plan: [pendingRec2, pendingRec1],
      cold_start_context: {},
      next_review_available_at: null,
    });
    assert.equal(s2.state, "active_recommendations");
    assert.deepEqual(
      s2.recommendations.map((r) => r.id),
      ["rec-p1", "rec-p2"]
    );

    // 3. cooldown_all_active (must NOT be confused with cold-start or up-to-date)
    const s3 = resolvePlanStateView({
      plan_state: "cooldown_all_active",
      learning_plan: [],
      cold_start_context: {},
      next_review_available_at: "2026-11-29T18:30:00Z",
    });
    assert.equal(s3.state, "cooldown_all_active");
    assert.ok(s3.formattedNextReviewAt);
    assert.equal(s3.ctaHref, "/courses");
    assert.equal(s3.isVoluntaryExploration, true);
    assert.match(s3.voluntaryNotice, /exploración voluntaria/i);

    // 4. all_up_to_date
    const s4 = resolvePlanStateView({
      plan_state: "all_up_to_date",
      learning_plan: [],
      cold_start_context: {},
      next_review_available_at: null,
    });
    assert.equal(s4.state, "all_up_to_date");
    assert.equal(s4.title, "Estás al día con tus repasos");
    assert.equal(s4.ctaHref, "/courses");
    assert.equal(s4.isVoluntaryExploration, true);

    // 5. cold_start_diagnostic
    const s5 = resolvePlanStateView({
      plan_state: "cold_start_diagnostic",
      learning_plan: [],
      cold_start_context: {
        diagnostic_activity_id: "diag-101",
        diagnostic_title: "Evaluación Diagnóstica de Ciencias",
      },
      next_review_available_at: null,
    });
    assert.equal(s5.state, "cold_start_diagnostic");
    assert.equal(s5.diagnosticTitle, "Evaluación Diagnóstica de Ciencias");
    assert.equal(s5.ctaLabel, "Iniciar diagnóstico inicial");
    assert.equal(s5.ctaHref, "/quiz/diag-101?origin=diagnostic");

    // 6. cold_start_teacher_path
    const s6 = resolvePlanStateView({
      plan_state: "cold_start_teacher_path",
      learning_plan: [],
      cold_start_context: {
        initial_microcontent_id: "mc-init-1",
        initial_microcontent_title: "Introducción a la Cinemática",
      },
      next_review_available_at: null,
    });
    assert.equal(s6.state, "cold_start_teacher_path");
    assert.equal(s6.initialMicrocontentTitle, "Introducción a la Cinemática");
    assert.equal(s6.ctaLabel, "Empezar primer tema");
    assert.equal(s6.ctaHref, "/learn/mc-init-1?origin=direct");

    // Defensive check when initial_microcontent_id is null
    const s6NoId = resolvePlanStateView({
      plan_state: "cold_start_teacher_path",
      learning_plan: [],
      cold_start_context: {},
      next_review_available_at: null,
    });
    assert.equal(s6NoId.ctaHref, "/courses");

    // 7. cold_start_catalog
    const s7 = resolvePlanStateView({
      plan_state: "cold_start_catalog",
      learning_plan: [],
      cold_start_context: {
        initial_microcontent_id: "mc-cat-1",
        initial_microcontent_title: "Estructura atómica",
      },
      next_review_available_at: null,
    });
    assert.equal(s7.state, "cold_start_catalog");
    assert.equal(s7.badgeLabel, "Exploración inicial");
    assert.equal(s7.ctaHref, "/courses");
    assert.equal(s7.quickLearnHref, "/learn/mc-cat-1?origin=catalog");

    // 8. no_content_available (no false CTA)
    const s8 = resolvePlanStateView({
      plan_state: "no_content_available",
      learning_plan: [],
      cold_start_context: {},
      next_review_available_at: null,
    });
    assert.equal(s8.state, "no_content_available");
    assert.equal(s8.ctaHref, null);
    assert.equal(s8.ctaLabel, null);
  });

  test("2.2. Summary preserva 0 observado vs nulo ausente, y last_activity se parsea de forma segura", () => {
    const summary = extractDashboardSummary({
      summary: {
        available_microcontents: 18,
        pending_activities: 0,
        completed_quizzes: 5,
        pending_reviews: 1,
        in_progress_reviews: 0,
      },
    });
    assert.deepEqual(summary, {
      availableMicrocontents: 18,
      pendingActivities: 0,
      completedQuizzes: 5,
      pendingReviews: 1,
      inProgressReviews: 0,
    });

    const missingSummary = extractDashboardSummary({ summary: null });
    assert.equal(missingSummary.availableMicrocontents, null);
    assert.equal(missingSummary.pendingReviews, null);

    const parsed = parseLastActivity({
      last_microcontent: {
        id: "mc-99",
        title: "Primera Ley de Newton",
        knowledge_component_name: "Leyes de Newton",
        studied_at: "2026-11-20T18:10:00.000Z",
      },
      last_quiz_attempt: {
        attempt_id: "att-1",
        activity_id: "act-1",
        activity_title: "Práctica: Dinámica",
        score: 0,
        completed_at: "2026-11-20T18:22:00.000Z",
        adaptation_status: "completed",
      },
    });
    assert.equal(parsed.lastMicrocontent?.id, "mc-99");
    assert.equal(parsed.lastQuizAttempt?.score, 0);
    assert.equal(mapAdaptationStatusBadge("completed").label, "Plan actualizado");
    assert.equal(
      mapAdaptationStatusBadge("failed").label,
      "Plan pendiente de actualizar"
    );

    const emptyParsed = parseLastActivity(null);
    assert.equal(emptyParsed.lastMicrocontent, null);
    assert.equal(emptyParsed.lastQuizAttempt, null);
  });

  test("2.3. Estados de recomendación, duración y ordenamiento priorizan in_progress", () => {
    const sorted = sortLearningPlan([
      makeRecommendation({ id: "b", status: "pending", priority_rank: 2 }),
      makeRecommendation({ id: "c", status: "pending", priority_rank: 1 }),
      makeRecommendation({ id: "a", status: "in_progress", priority_rank: 5 }),
    ]);
    assert.deepEqual(
      sorted.map((item) => item.id),
      ["a", "c", "b"]
    );

    assert.equal(mapRecommendationStatus("in_progress").isInProgress, true);
    assert.equal(mapRecommendationStatus("completed").isTerminal, true);
    assert.equal(mapRecommendationStatus("expired").isTerminal, true);
    assert.equal(formatDurationMinutes(300), "5 min");
    assert.equal(formatDurationMinutes(0), "Lectura breve");
    assert.equal(
      mapSelectionMethodLabel("predictive_model"),
      "Plan adaptativo personalizado"
    );
  });
});

describe("R3.4A · 3. Flujo /start, 409 Conflict, /recover-adaptation y Lectura Pura", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test("3.1. /start 200 OK construye URL canónica /learn/{microcontent_id}?recommendationId={recommendation_id}&origin=recommendation", async () => {
    const requests = [];
    globalThis.fetch = async (url, init) => {
      requests.push({ url, method: init?.method || "GET", body: init?.body });
      return mockJsonResponse(200, {
        recommendation_id: "rec-123",
        status: "in_progress",
        started_at: "2026-11-28T12:00:00Z",
        microcontent_id: "mc-456",
        requires_quiz: true,
        linked_activity_id: "act-789",
        already_started: false,
      });
    };

    const res = await apiFetch(
      "/api/v1/students/me/recommendations/rec-123/start",
      {
        method: "POST",
        body: JSON.stringify({ idempotency_key: "key-1" }),
      }
    );

    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, "POST");
    assert.match(
      requests[0].url,
      /\/api\/v1\/students\/me\/recommendations\/rec-123\/start$/
    );
    assert.equal(
      buildLearnNavigationUrl(res),
      "/learn/mc-456?recommendationId=rec-123&origin=recommendation"
    );
  });

  test("3.2. /start 409 Conflict (expirada / CONTENT_UNAVAILABLE) lanza ApiClientError(409) y produce aviso empático", async () => {
    globalThis.fetch = async () =>
      mockJsonResponse(409, {
        detail: {
          title: "Conflicto al iniciar recomendación",
          status: 409,
          detail: "El contenido o cuestionario requerido ya no se encuentra publicado o disponible.",
          code: "CONTENT_UNAVAILABLE",
        },
      });

    await assert.rejects(
      async () => {
        await apiFetch("/api/v1/students/me/recommendations/rec-123/start", {
          method: "POST",
          body: JSON.stringify({}),
        });
      },
      (err) => {
        assert.ok(err instanceof ApiClientError);
        assert.equal(err.status, 409);
        assert.equal(err.code, "CONTENT_UNAVAILABLE");
        const notice = formatStartConflictMessage(err.code, err.message);
        assert.match(notice, /ya no se encuentra disponible/i);
        assert.equal(containsForbiddenPedagogicalLanguage(notice), false);
        return true;
      }
    );

    const expiredNotice = formatStartConflictMessage("RECOMMENDATION_EXPIRED");
    assert.match(expiredNotice, /cumplió su plazo/i);
  });

  test("3.3. /recover-adaptation ejecuta POST al endpoint canónico y devuelve estado de adaptación", async () => {
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url, method: init?.method || "GET" });
      return mockJsonResponse(200, {
        attempt_id: "att-pending-1",
        status: "completed",
        adaptation: {
          status: "completed",
          recoverable: false,
          error_code: null,
          new_recommendations_count: 1,
          updated_at: "2026-11-28T12:05:00Z",
        },
        already_completed: false,
      });
    };

    const res = await apiFetch(
      "/api/v1/students/me/attempts/att-pending-1/recover-adaptation",
      { method: "POST" }
    );

    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "POST");
    assert.match(
      calls[0].url,
      /\/api\/v1\/students\/me\/attempts\/att-pending-1\/recover-adaptation$/
    );
    assert.equal(res.adaptation.status, "completed");
    assert.equal(res.adaptation.new_recommendations_count, 1);
  });
});

describe("R3.4A · 4. Contratos Estáticos de Vistas, Lectura Pura y Navegación", () => {
  test("4.1. Dashboard y bandeja de recomendaciones son lecturas puras al cargar (sin /start, /complete ni /evaluate)", () => {
    const dashboardSrc = source("../app/(student)/dashboard/page.tsx");
    const recsSrc = source("../app/(student)/recommendations/page.tsx");
    const recDetailSrc = source("../app/(student)/recommendations/[id]/page.tsx");

    // Dashboard calls getDashboard() on load
    assert.match(dashboardSrc, /studentLearningApi\.getDashboard\(\)/);
    assert.doesNotMatch(dashboardSrc, /evaluateRecommendations|completeRecommendation/);

    // Recommendations page only calls getStudentRecommendations on load, never evaluate/complete
    assert.match(recsSrc, /getStudentRecommendations\(/);
    assert.doesNotMatch(recsSrc, /evaluateRecommendations|completeRecommendation|getStudentRetention/);

    // Detail page only calls getStudentRecommendations on load and guards terminal states
    assert.match(recDetailSrc, /getStudentRecommendations\(/);
    assert.match(recDetailSrc, /statusInfo\.isActive/);
    assert.match(recDetailSrc, /handleStartRecommendation/);
  });

  test("4.2. Componentes de plan y recuperación cubren los 8 plan_state, CTA /recover-adaptation y 409 refresh", () => {
    const planSrc = source("../components/student/learning-plan-section.tsx");
    const bannerSrc = source("../components/student/adaptation-recovery-banner.tsx");
    const hookSrc = source("../hooks/use-start-recommendation.ts");

    for (const state of [
      "active_in_progress",
      "active_recommendations",
      "cooldown_all_active",
      "all_up_to_date",
      "cold_start_diagnostic",
      "cold_start_teacher_path",
      "cold_start_catalog",
      "no_content_available",
    ]) {
      assert.ok(
        planSrc.includes(`"${state}"`),
        `El componente LearningPlanSection debe cubrir explícitamente ${state}`
      );
    }

    assert.match(bannerSrc, /Actualizar mi plan ahora/);
    assert.match(bannerSrc, /recoverAttemptAdaptation/);
    assert.match(hookSrc, /startRecommendation/);
    assert.match(hookSrc, /err\.status === 409/);
    assert.match(hookSrc, /inFlightRef/);
  });

  test("4.3. Navegación del estudiante alineada a rutas reales sin ruta muerta /profile", () => {
    const sidebarSrc = source("../components/layout/sidebar.tsx");
    const headerSrc = source("../components/layout/header.tsx");

    for (const route of ["/dashboard", "/courses", "/recommendations", "/progress"]) {
      assert.ok(sidebarSrc.includes(route), `Falta ruta ${route} en sidebar.tsx`);
    }

    assert.doesNotMatch(sidebarSrc, /\/profile/);
    assert.doesNotMatch(headerSrc, /\/profile/);
    assert.match(headerSrc, /Cerrar sesión/);
  });
});
