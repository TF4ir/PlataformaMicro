/**
 * R4.6A UX/UI Decluttering & Process Clarity Tests (Student Experience):
 * - StudentFlowStepper pure step calculation (requires_quiz=true vs false)
 * - Review banner suppression on /dashboard, /recommendations, /learn/[id], /quiz/[id]
 *   and single-line display solely on /courses and /progress
 * - Concise empathetic microcopy (<= 12 words) & zero forbidden phrases
 * - Observed vs predictive separation & progressive disclosure in /progress and /dashboard
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { buildStudentFlowSteps } from "../lib/student-flow.ts";
import { shouldShowReviewAnnouncementBanner } from "../lib/review-announcements.ts";
import {
  containsForbiddenPedagogicalLanguage,
  FORBIDDEN_STUDENT_PHRASES,
  mapReasonCode,
  mapRetentionBand,
} from "../lib/pedagogical-empathy.ts";

function source(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

describe("R4.6A: StudentFlowStepper & claridad de flujo", () => {
  test("1. Con requires_quiz=true genera 3 pasos (Repaso -> Cuestionario -> Resultado) con estados exactos", () => {
    const step1 = buildStudentFlowSteps({ currentStep: "learn", requiresQuiz: true });
    assert.deepEqual(
      step1.map((s) => [s.number, s.label, s.state]),
      [
        [1, "Repaso", "current"],
        [2, "Cuestionario", "upcoming"],
        [3, "Resultado", "upcoming"],
      ]
    );

    const step2 = buildStudentFlowSteps({ currentStep: "quiz", requiresQuiz: true });
    assert.deepEqual(
      step2.map((s) => [s.number, s.label, s.state]),
      [
        [1, "Repaso", "completed"],
        [2, "Cuestionario", "current"],
        [3, "Resultado", "upcoming"],
      ]
    );

    const step3 = buildStudentFlowSteps({ currentStep: "results", requiresQuiz: true });
    assert.deepEqual(
      step3.map((s) => [s.number, s.label, s.state]),
      [
        [1, "Repaso", "completed"],
        [2, "Cuestionario", "completed"],
        [3, "Resultado", "current"],
      ]
    );
  });

  test("2. Con requires_quiz=false genera 2 pasos (Repaso -> Completado)", () => {
    const readingStep = buildStudentFlowSteps({
      currentStep: "learn",
      requiresQuiz: false,
    });
    assert.deepEqual(
      readingStep.map((s) => [s.number, s.label, s.state]),
      [
        [1, "Repaso", "current"],
        [2, "Completado", "upcoming"],
      ]
    );

    const doneStep = buildStudentFlowSteps({
      currentStep: "results",
      requiresQuiz: false,
    });
    assert.deepEqual(
      doneStep.map((s) => [s.number, s.label, s.state]),
      [
        [1, "Repaso", "completed"],
        [2, "Completado", "current"],
      ]
    );
  });

  test("3. StudentFlowStepper está integrado en /learn/[id], /quiz/[id], /quiz/[id]/results y /recommendations/[id]", () => {
    for (const relPath of [
      "../app/(student)/learn/[id]/page.tsx",
      "../app/(student)/quiz/[id]/page.tsx",
      "../app/(student)/quiz/[id]/results/page.tsx",
      "../app/(student)/recommendations/[id]/page.tsx",
    ]) {
      assert.match(
        source(relPath),
        /StudentFlowStepper/,
        `Falta StudentFlowStepper en ${relPath}`
      );
    }
    const stepperSrc = source("../components/student/flow-stepper.tsx");
    assert.match(stepperSrc, /buildStudentFlowSteps/);
  });
});

describe("R4.6A: Banner global acotado y micro-copy empático", () => {
  test("4. shouldShowReviewAnnouncementBanner suprime el banner en /dashboard, /recommendations, /learn/[id] y /quiz/[id], y lo muestra solo en /courses y /progress", () => {
    for (const allowed of ["/courses", "/courses/123", "/progress", "/progress/detail"]) {
      assert.equal(
        shouldShowReviewAnnouncementBanner({
          pathname: allowed,
          role: "student",
          activeCount: 2,
          hasInProgress: false,
          dismissedInSession: false,
        }),
        true,
        `El banner debe mostrarse en ${allowed}`
      );
    }

    for (const suppressed of [
      "/dashboard",
      "/recommendations",
      "/recommendations/rec-1",
      "/learn/mc-1",
      "/quiz/act-1",
      "/quiz/act-1/results",
      "/login",
      "/teacher/dashboard",
    ]) {
      assert.equal(
        shouldShowReviewAnnouncementBanner({
          pathname: suppressed,
          role: "student",
          activeCount: 3,
          hasInProgress: true,
          dismissedInSession: false,
        }),
        false,
        `El banner debe suprimirse en ${suppressed}`
      );
    }
  });

  test("5. Todos los reason_code y retention_band pasan lenguaje empático y shortDescription <= 12 palabras", () => {
    const codes = [
      "COLD_START_INITIAL",
      "SCHEDULED_CANONICAL",
      "BELOW_CONSOLIDATION_THRESHOLD",
      "PROJECTED_DECAY_WINDOW",
      "TEACHER_ASSIGNED",
      null,
    ];
    for (const code of codes) {
      const mapped = mapReasonCode(code);
      const words = mapped.shortDescription.trim().split(/\s+/);
      assert.ok(words.length > 0 && words.length <= 12, `shortDescription excede 12 palabras: ${mapped.shortDescription}`);
      assert.equal(containsForbiddenPedagogicalLanguage(mapped.shortDescription), false);
      assert.equal(containsForbiddenPedagogicalLanguage(mapped.label), false);
    }

    for (const band of [
      "consolidated",
      "ideal_review",
      "suggested_reinforcement",
      "exploring",
      null,
    ]) {
      const mapped = mapRetentionBand(band);
      assert.equal(containsForbiddenPedagogicalLanguage(mapped.badgeLabel), false);
      assert.equal(containsForbiddenPedagogicalLanguage(mapped.copy), false);
    }
  });

  test("6. Todas las vistas estudiantiles simplificadas carecen de frases prohibidas y preservan separación observado vs predictivo", () => {
    const filesToCheck = [
      "../components/student/flow-stepper.tsx",
      "../components/student/learning-plan-section.tsx",
      "../components/student/recommendation-card.tsx",
      "../components/student/adaptation-recovery-banner.tsx",
      "../components/student/review-announcements-provider.tsx",
      "../app/(student)/dashboard/page.tsx",
      "../app/(student)/learn/[id]/page.tsx",
      "../app/(student)/quiz/[id]/page.tsx",
      "../app/(student)/quiz/[id]/results/page.tsx",
      "../app/(student)/progress/page.tsx",
      "../app/(student)/recommendations/page.tsx",
      "../app/(student)/recommendations/[id]/page.tsx",
      "../app/(student)/courses/page.tsx",
    ];

    for (const path of filesToCheck) {
      const lower = source(path).toLowerCase();
      for (const phrase of FORBIDDEN_STUDENT_PHRASES) {
        assert.equal(lower.includes(phrase), false, `Frase prohibida "${phrase}" en ${path}`);
      }
    }

    const dashSrc = source("../app/(student)/dashboard/page.tsx");
    assert.match(dashSrc, /Explorar mis cursos/);
    assert.match(dashSrc, /Repasos pendientes/);
    assert.match(dashSrc, /Cuestionarios completados/);
    assert.match(dashSrc, /Contenidos disponibles/);
    assert.doesNotMatch(dashSrc, /Cuestionarios asignados/);

    const planSrc = source("../components/student/learning-plan-section.tsx");
    assert.match(planSrc, /Tu siguiente paso/);
    assert.match(planSrc, /slice\(0,\s*2\)/);
    assert.match(planSrc, /Ver todo mi plan/);

    const progressSrc = source("../app/(student)/progress/page.tsx");
    assert.match(progressSrc, /¿Qué significa la estimación\?/);
    assert.match(progressSrc, /Tu rendimiento observado/);
    assert.match(progressSrc, /Estimación de consolidación \(modelo predictivo\)/);
    // Disclaimer is shown once in header disclosure, never repeated per KC card
    assert.doesNotMatch(progressSrc, /kc\.predictive\.disclaimerText/);
  });
});
