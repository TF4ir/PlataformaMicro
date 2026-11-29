/**
 * Automated Unit, Contract & Static Verification Tests for TASK R3.5B:
 * Teacher Dashboard, Student Tracking, Sample-Size Rigor, Minor PII Minimization,
 * Read-Only Predictive Separation & Activity Results Analytics UI.
 */

import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  LOW_SAMPLE_MIN_STUDENTS,
  LOW_SAMPLE_MIN_EVENTS,
  formatObservedMetric,
  formatPredictiveProbability,
  formatSamplePeriod,
  formatSampleMetadataSummary,
  mapTeacherPredictiveDisclaimer,
  mapTeacherRetentionBand,
  mapTeacherStudentStatusBadge,
  summarizeAdaptiveCycle,
  extractTopErrorQuestions,
  formatTeacherErrorGuidance,
  containsForbiddenTeacherPII,
  buildPseudonymousHeatmapCsv,
} from "../lib/teacher-analytics.ts";
import { mapRetentionBand } from "../lib/pedagogical-empathy.ts";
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

describe("TASK R3.5B: Teacher Analytics, Sample-Size Rigor & Minor PII Protection", () => {
  // ===========================================================================
  // 1. Observed vs Predictive Formatting & Zero-Record / Null Guards
  // ===========================================================================
  describe("1. Rigor ante 0 estudiantes / 0 eventos y formateo honesto", () => {
    test("1.1. formatObservedMetric nunca fabrica '0%' ante null, undefined o NaN", () => {
      assert.equal(formatObservedMetric(null), "Sin evidencia aún");
      assert.equal(formatObservedMetric(undefined), "Sin evidencia aún");
      assert.equal(formatObservedMetric(Number.NaN), "Sin evidencia aún");
      assert.equal(formatObservedMetric(Infinity), "Sin evidencia aún");
      assert.equal(formatObservedMetric(84.26), "84.3%");
      assert.equal(formatObservedMetric(0), "0.0%");
    });

    test("1.2. formatPredictiveProbability distingue null vs probabilidades válidas", () => {
      assert.equal(formatPredictiveProbability(null), "Sin estimación aún");
      assert.equal(formatPredictiveProbability(undefined), "Sin estimación aún");
      assert.equal(formatPredictiveProbability(0.734), "73%");
      assert.equal(formatPredictiveProbability(68), "68%");
    });

    test("1.3. formatSampleMetadataSummary aplica umbrales y mensajes explícitos", () => {
      const zeroSample = formatSampleMetadataSummary({
        sample_size_students: 0,
        sample_size_events: 0,
        period_start: null,
        period_end: null,
      });
      assert.equal(zeroSample.studentsCount, 0);
      assert.equal(zeroSample.eventsCount, 0);
      assert.equal(zeroSample.lowSampleWarning, true);
      assert.equal(zeroSample.periodLabel, "Sin eventos registrados");
      assert.match(zeroSample.warningTitle, /Sin evidencia suficiente/);

      const lowByStudents = formatSampleMetadataSummary({
        sample_size_students: LOW_SAMPLE_MIN_STUDENTS - 1,
        sample_size_events: LOW_SAMPLE_MIN_EVENTS + 10,
      });
      assert.equal(lowByStudents.lowSampleWarning, true);
      assert.match(lowByStudents.warningTitle, /Muestra pequeña/);

      const lowByEvents = formatSampleMetadataSummary({
        sample_size_students: LOW_SAMPLE_MIN_STUDENTS + 2,
        sample_size_events: LOW_SAMPLE_MIN_EVENTS - 1,
      });
      assert.equal(lowByEvents.lowSampleWarning, true);

      const sufficientSample = formatSampleMetadataSummary({
        sample_size_students: LOW_SAMPLE_MIN_STUDENTS,
        sample_size_events: LOW_SAMPLE_MIN_EVENTS,
        period_start: "2026-10-01T12:00:00Z",
        period_end: "2026-10-15T12:00:00Z",
      });
      assert.equal(sufficientSample.lowSampleWarning, false);
      assert.notEqual(sufficientSample.periodLabel, "Sin eventos registrados");

      const formattedPeriod = formatSamplePeriod(
        "2026-10-01T12:00:00Z",
        "2026-10-01T12:00:00Z"
      );
      assert.ok(formattedPeriod.length > 0);
    });
  });

  // ===========================================================================
  // 2. Read-Only Predictive Disclaimers & Adaptive Cycle Summaries
  // ===========================================================================
  describe("2. Separación Predictiva, Empatía y Ciclo Adaptativo", () => {
    test("2.1. mapTeacherRetentionBand coincide exactamente con mapRetentionBand", () => {
      const bands = [
        "consolidated",
        "ideal_review",
        "suggested_reinforcement",
        "exploring",
        "unexpected",
        null,
      ];
      for (const band of bands) {
        assert.deepEqual(mapTeacherRetentionBand(band), mapRetentionBand(band));
      }
    });

    test("2.2. mapTeacherPredictiveDisclaimer traduce disclaimer_code en aviso de solo lectura", () => {
      const text = mapTeacherPredictiveDisclaimer(
        "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE"
      );
      assert.match(text, /solo lectura/i);
      assert.match(text, /no constituye una medición directa/i);
    });

    test("2.3. mapTeacherStudentStatusBadge mapea estados incluyendo insuficiencia de evidencia", () => {
      assert.equal(mapTeacherStudentStatusBadge("Consolidado").variant, "success");
      assert.equal(mapTeacherStudentStatusBadge("En proceso").variant, "info");
      assert.equal(
        mapTeacherStudentStatusBadge("Refuerzo sugerido").variant,
        "warning"
      );
      assert.equal(
        mapTeacherStudentStatusBadge("Sin evidencia suficiente").variant,
        "secondary"
      );
    });

    test("2.4. summarizeAdaptiveCycle normaliza contadores, top_recommended_kcs y no_content_available_kcs", () => {
      const summary = summarizeAdaptiveCycle({
        recommendations_by_status: {
          pending: 4,
          delivered: 2,
          in_progress: 3,
          completed: 9,
          expired: 1,
          dismissed: 0,
          total: 17,
        },
        top_recommended_kcs: [
          {
            knowledge_component_id: "kc-1",
            knowledge_component_name: "Enlace Químico",
            recommendations_count: 6,
            pending_count: 2,
            completed_count: 4,
          },
        ],
        no_content_available_kcs: [
          {
            knowledge_component_id: "kc-2",
            knowledge_component_name: "Estequiometría",
            course_id: "c-1",
            course_name: "Ciencias",
            unit_title: "Unidad 2",
            affected_students_count: 8,
            published_microcontents_count: 0,
          },
        ],
      });

      assert.equal(summary.pending, 4);
      assert.equal(summary.delivered, 2);
      assert.equal(summary.inProgress, 3);
      assert.equal(summary.completed, 9);
      assert.equal(summary.expired, 1);
      assert.equal(summary.total, 17);
      assert.equal(summary.topRecommendedKcs.length, 1);
      assert.equal(summary.noContentAvailableKcs.length, 1);
      assert.equal(
        summary.noContentAvailableKcs[0].knowledge_component_name,
        "Estequiometría"
      );
    });

    test("2.5. extractTopErrorQuestions ordena por tasa de error y expone muestra pequeña", () => {
      const items = extractTopErrorQuestions([
        {
          question_id: "q-low",
          question_text: "Pregunta fácil",
          knowledge_component_id: "kc-1",
          knowledge_component_name: "Célula",
          total_answers: 20,
          incorrect_answers: 4,
          correct_answers: 16,
          error_rate: 20,
          accuracy_rate: 80,
          sample_size_students: 10,
          sample_size_events: 20,
          low_sample_warning: false,
        },
        {
          question_id: "q-high",
          question_text: "Pregunta retadora",
          knowledge_component_id: "kc-2",
          knowledge_component_name: "Genética",
          total_answers: 8,
          incorrect_answers: 6,
          correct_answers: 2,
          error_rate: 75,
          accuracy_rate: 25,
          sample_size_students: 4,
          sample_size_events: 8,
          low_sample_warning: true,
        },
      ]);

      assert.equal(items[0].questionId, "q-high");
      assert.equal(items[0].errorRateDisplay, "75.0%");
      assert.equal(items[0].lowSampleWarning, true);
      assert.equal(items[1].questionId, "q-low");
      assert.equal(items[1].lowSampleWarning, false);
    });
  });

  // ===========================================================================
  // 3. Minor PII Minimization & CSV Pseudonymous Export
  // ===========================================================================
  describe("3. Protección de menores (cero email/PII excesiva) y CSV seudonimizado", () => {
    test("3.1. containsForbiddenTeacherPII rechaza claves prohibidas o correos filtrados", () => {
      assert.equal(
        containsForbiddenTeacherPII({
          student_id: "uuid-1",
          full_name: "Estudiante Prueba",
          student_code: "EST-001",
          student_id_pseudo: "STU-A1B2C3D4",
        }),
        false
      );

      assert.equal(
        containsForbiddenTeacherPII({
          student_id: "uuid-1",
          email: "menor@colegio.edu.pe",
        }),
        true
      );

      assert.equal(
        containsForbiddenTeacherPII(
          { note: "Contacto: alumno@colegio.edu.pe" },
          ["alumno@colegio.edu.pe"]
        ),
        true
      );
    });

    test("3.2. buildPseudonymousHeatmapCsv exporta códigos seudónimos y omite nombres/correos", () => {
      const csv = buildPseudonymousHeatmapCsv({
        kcs: [{ id: "kc-1", name: "Termodinámica" }],
        rows: [
          {
            student_code: "EST-2026-09",
            section_name: "5to A",
            kcs: {
              "kc-1": { accuracy: 82.5, status: "Consolidado" },
            },
          },
        ],
      });

      assert.match(csv, /^student_code_pseudo,section,kc_name,observed_accuracy,status/);
      assert.match(csv, /"EST-2026-09","5to A","Termodinámica",82\.5,"Consolidado"/);
      assert.doesNotMatch(csv, /student_name/i);
      assert.doesNotMatch(csv, /email/i);
    });

    test("3.3. formatTeacherErrorGuidance maneja 403/404 sin filtrar datos de otra sección", () => {
      const err403 = new ApiClientError("No autorizado para esta sección", 403);
      const g403 = formatTeacherErrorGuidance(err403, "el seguimiento");
      assert.equal(g403.status, 403);
      assert.equal(g403.isAccessDenied, true);
      assert.equal(g403.title, "Acceso restringido");

      const err404 = new ApiClientError("Estudiante no pertenece a tus secciones", 404);
      const g404 = formatTeacherErrorGuidance(err404, "al estudiante");
      assert.equal(g404.status, 404);
      assert.equal(g404.isAccessDenied, true);
      assert.equal(g404.title, "Recurso no encontrado en tus secciones");
    });
  });

  // ===========================================================================
  // 4. Static Contract & Architectural Invariants Across /teacher/*
  // ===========================================================================
  describe("4. Invariantes contractuales en frontend docente", () => {
    const contractsSrc = source("../lib/api/contracts.ts");
    const teacherApiSrc = source("../lib/api/teacher.ts");
    const learningApiSrc = source("../lib/api/learning.ts");
    const dashboardSrc = source("../app/teacher/dashboard/page.tsx");
    const studentsSrc = source("../app/teacher/students/page.tsx");
    const studentDetailSrc = source("../app/teacher/students/[id]/page.tsx");
    const reportsSrc = source("../app/teacher/reports/page.tsx");
    const activitiesSrc = source("../app/teacher/activities/page.tsx");
    const predictivePanelSrc = source("../components/teacher/predictive-disclaimer-card.tsx");

    test("4.1. contracts.ts reexporta los contratos R3.5A y teacher.ts/learning.ts no los duplican", () => {
      for (const symbol of [
        "TeacherDashboardResponse",
        "TeacherReportsResponse",
        "TeacherStudentRecord",
        "TeacherStudentDetailResponse",
        "AdaptiveCycleSummary",
        "TeacherQuestionErrorMetric",
        "ScoreDistributionBucket",
        "ActivityResultsResponse",
      ]) {
        assert.match(contractsSrc, new RegExp(`\\b${symbol}\\b`));
      }

      assert.doesNotMatch(
        teacherApiSrc,
        /export interface Teacher(DashboardResponse|ReportsResponse|StudentRecord)/
      );
      assert.doesNotMatch(
        learningApiSrc,
        /export interface ActivityResultsResponse/
      );
      assert.match(teacherApiSrc, /getTeacherStudentDetail/);
    });

    test("4.2. Ninguna pantalla docente renderiza decision_reason ni columnas de email", () => {
      for (const fileSrc of [
        dashboardSrc,
        studentsSrc,
        studentDetailSrc,
        reportsSrc,
        activitiesSrc,
      ]) {
        assert.doesNotMatch(fileSrc, /\.decision_reason\b/);
        assert.doesNotMatch(fileSrc, /\.email\b/);
        assert.doesNotMatch(fileSrc, /student_email/i);
        assert.doesNotMatch(fileSrc, /<th[^>]*>[^<]*(Correo|Email)/i);
      }
    });

    test("4.3. Todas las vistas analíticas muestran rigor de muestra y la estimación predictiva es solo lectura", () => {
      assert.match(dashboardSrc, /SampleRigorBanner/);
      assert.match(dashboardSrc, /PredictiveSummaryPanel/);
      assert.match(dashboardSrc, /AdaptiveCyclePanel/);

      assert.match(studentsSrc, /SampleRigorCompactBadge/);
      assert.match(
        studentsSrc,
        /\/teacher\/students\/\$\{encodeURIComponent\(\s*student\.student_id/
      );

      assert.match(studentDetailSrc, /SampleRigorBanner/);
      assert.match(studentDetailSrc, /getTeacherStudentDetail/);
      assert.match(studentDetailSrc, /mapTeacherPredictiveDisclaimer/);

      assert.match(reportsSrc, /SampleRigorBanner/);
      assert.match(reportsSrc, /extractTopErrorQuestions/);
      assert.match(reportsSrc, /buildPseudonymousHeatmapCsv/);
      assert.match(reportsSrc, /PredictiveSummaryPanel/);

      assert.match(activitiesSrc, /SampleRigorBanner/);
      assert.match(activitiesSrc, /SampleRigorCompactBadge/);

      // PredictiveSummaryPanel is strictly read-only (no input/slider/PATCH/POST)
      assert.doesNotMatch(predictivePanelSrc, /<input\b|<select\b|method:\s*["'](POST|PATCH|PUT)["']/);
    });
  });

  // ===========================================================================
  // 5. Runtime Contract Call for /api/v1/teacher/students/{id} Authorization
  // ===========================================================================
  describe("5. Llamada autoritativa getTeacherStudentDetail con 403/404", () => {
    const originalFetch = globalThis.fetch;

    beforeEach(() => {
      process.env.NEXT_PUBLIC_API_URL = "https://mock-ml-api.internal";
    });

    afterEach(() => {
      globalThis.fetch = originalFetch;
    });

    test("5.1. HTTP 403 en detalle de estudiante propaga ApiClientError(403)", async () => {
      globalThis.fetch = async () =>
        mockJsonResponse(403, {
          detail: "No tienes acceso a las secciones de este estudiante",
        });

      await assert.rejects(
        () =>
          apiFetch(
            "/api/v1/teacher/students/student-999?section_id=sec-foreign",
            { method: "GET" },
            "teacher"
          ),
        (err) => err instanceof ApiClientError && err.status === 403
      );
    });
  });
});
