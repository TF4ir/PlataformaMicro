/**
 * R4.6B UX/UI Decluttering & Workflow Clarity Tests (Teacher Portal):
 * - Tab metadata & formatCompactSamplePill pure helpers
 * - Compact SampleRigorBanner & progressive disclosure without hiding low_sample_warning / period
 * - Strictly read-only collapsible predictive disclaimers (<details>)
 * - Honest null handling ("Sin evidencia aún") & strict zero-PII enforcement
 * - Intuitive teacher sidebar workflow ordering & preserved authoring/analytics features
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  TEACHER_DASHBOARD_TABS,
  TEACHER_REPORTS_TABS,
  TEACHER_STUDENT_DETAIL_TABS,
  TEACHER_QUESTIONS_TABS,
  containsForbiddenTeacherPII,
  formatCompactSamplePill,
  formatObservedMetric,
} from "../lib/teacher-analytics.ts";

function source(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

describe("R4.6B: Pure tab helpers & compact sample pill formatting", () => {
  test("1. Define pestañas ordenadas para Dashboard, Reportes, Detalle de Estudiante y Preguntas", () => {
    assert.deepEqual(
      TEACHER_DASHBOARD_TABS.map((t) => [t.id, t.label]),
      [
        ["summary", "Resumen"],
        ["adaptive", "Ciclo adaptativo"],
        ["predictive", "Estimación de repaso"],
      ]
    );

    assert.deepEqual(
      TEACHER_REPORTS_TABS.map((t) => [t.id, t.label]),
      [
        ["performance", "Rendimiento por tema"],
        ["questions", "Preguntas y evolución"],
        ["adaptive", "Ciclo adaptativo"],
      ]
    );

    assert.deepEqual(
      TEACHER_STUDENT_DETAIL_TABS.map((t) => [t.id, t.label]),
      [
        ["topics", "Progreso por tema"],
        ["history", "Historial y repasos"],
      ]
    );

    assert.deepEqual(
      TEACHER_QUESTIONS_TABS.map((t) => [t.id, t.label]),
      [
        ["drafts", "Borradores por revisar"],
        ["bank", "Banco aprobado"],
        ["jobs", "Historial de trabajos"],
      ]
    );
  });

  test("2. formatCompactSamplePill preserva conteos, periodo y advertencia de muestra baja/vacía", () => {
    const emptySample = formatCompactSamplePill({
      sample_size_students: 0,
      sample_size_events: 0,
    });
    assert.equal(emptySample.lowSampleWarning, true);
    assert.equal(emptySample.statusBadgeLabel, "Sin muestra");
    assert.match(emptySample.compactLabel, /n = 0 est\. · 0 resp\./);

    const lowSample = formatCompactSamplePill({
      sample_size_students: 3,
      sample_size_events: 10,
      period_start: "2026-10-01T00:00:00Z",
      period_end: "2026-10-15T00:00:00Z",
    });
    assert.equal(lowSample.lowSampleWarning, true);
    assert.equal(lowSample.statusBadgeLabel, "Muestra pequeña");
    assert.match(lowSample.compactLabel, /n = 3 est\. · 10 resp\./);
    assert.ok(lowSample.periodLabel.length > 0);
    assert.ok(lowSample.warningDetail.includes("3 estudiante(s)"));

    const enoughSample = formatCompactSamplePill({
      sample_size_students: 12,
      sample_size_events: 48,
      low_sample_warning: false,
      period_start: "2026-10-01T00:00:00Z",
      period_end: "2026-10-20T00:00:00Z",
    });
    assert.equal(enoughSample.lowSampleWarning, false);
    assert.equal(enoughSample.statusBadgeLabel, "Muestra suficiente");
  });

  test("3. formatObservedMetric nunca fabrica 0% ante null o undefined", () => {
    assert.equal(formatObservedMetric(null), "Sin evidencia aún");
    assert.equal(formatObservedMetric(undefined), "Sin evidencia aún");
    assert.equal(formatObservedMetric(84.25), "84.3%");
  });
});

describe("R4.6B: Divulgación progresiva, solo lectura predictivo y cero PII", () => {
  test("4. SampleRigorBanner usa pill compacto con <details> preservando rigor muestral", () => {
    const bannerSrc = source("../components/teacher/sample-rigor-banner.tsx");
    assert.match(bannerSrc, /formatCompactSamplePill/);
    assert.match(bannerSrc, /<details/);
    assert.match(bannerSrc, /summary\.lowSampleWarning/);
    assert.match(bannerSrc, /summary\.periodLabel/);
    assert.match(bannerSrc, /SampleRigorCompactBadge/);
  });

  test("5. PredictiveSummaryPanel mantiene modo solo lectura estricto y disclaimer colapsable", () => {
    const predSrc = source("../components/teacher/predictive-disclaimer-card.tsx");
    assert.match(predSrc, /Solo lectura/);
    assert.match(predSrc, /<details/);
    assert.match(predSrc, /disclaimerText/);
    assert.doesNotMatch(predSrc, /<input|<select|method:\s*["'](POST|PATCH|PUT)["']/);
  });

  test("6. Ninguna vista docente simplificada expone email ni raw decision_reason", () => {
    for (const relPath of [
      "../app/teacher/dashboard/page.tsx",
      "../app/teacher/students/page.tsx",
      "../app/teacher/students/[id]/page.tsx",
      "../app/teacher/reports/page.tsx",
    ]) {
      const code = source(relPath);
      assert.doesNotMatch(
        code,
        /\.email\b|student_email|\.decision_reason\b|<th[^>]*>\s*(Correo|Email)/i,
        `PII o campo técnico prohibido en ${relPath}`
      );
    }

    assert.equal(
      containsForbiddenTeacherPII({ student_code: "EST-01", observed_accuracy: 80 }),
      false
    );
    assert.equal(
      containsForbiddenTeacherPII({ email: "alumno@colegio.pe" }),
      true
    );
  });
});

describe("R4.6B: Navegación intuitiva y vistas tabuladas sin pérdida funcional", () => {
  test("7. Sidebar docente sigue el orden natural: Inicio -> Cursos -> Microcontenidos -> Preguntas -> Cuestionarios -> Estudiantes -> Reportes", () => {
    const sidebarSrc = source("../components/layout/sidebar.tsx");
    const order = [
      "/teacher/dashboard",
      "/teacher/courses",
      "/teacher/microcontents",
      "/teacher/questions",
      "/teacher/activities",
      "/teacher/students",
      "/teacher/reports",
    ];
    let prevIdx = -1;
    for (const href of order) {
      const idx = sidebarSrc.indexOf(href);
      assert.ok(idx > prevIdx, `Orden incorrecto en sidebar para ${href}`);
      prevIdx = idx;
    }
  });

  test("8. Dashboard, Reportes, Detalle de Estudiante y Preguntas usan role='tablist' limpio y conservan flujos clave", () => {
    const dashSrc = source("../app/teacher/dashboard/page.tsx");
    assert.match(dashSrc, /role="tablist"/);
    assert.match(dashSrc, /TEACHER_DASHBOARD_TABS/);
    assert.match(dashSrc, /AdaptiveCyclePanel/);
    assert.match(dashSrc, /PredictiveSummaryPanel/);
    assert.match(dashSrc, /\/teacher\/microcontents\?kcId=/);

    const reportsSrc = source("../app/teacher/reports/page.tsx");
    assert.match(reportsSrc, /role="tablist"/);
    assert.match(reportsSrc, /TEACHER_REPORTS_TABS/);
    assert.match(reportsSrc, /Comparativa por tipo de evaluación/);
    assert.match(reportsSrc, /activityTypeBreakdown/);
    assert.match(reportsSrc, /buildPseudonymousHeatmapCsv/);

    const detailSrc = source("../app/teacher/students/[id]/page.tsx");
    assert.match(detailSrc, /role="tablist"/);
    assert.match(detailSrc, /TEACHER_STUDENT_DETAIL_TABS/);
    assert.match(detailSrc, /<details/);
    assert.match(detailSrc, /mapTeacherPredictiveDisclaimer/);

    const questionsSrc = source("../app/teacher/questions/page.tsx");
    assert.match(questionsSrc, /role="tablist"/);
    assert.match(questionsSrc, /Crear pregunta manual/);
    assert.match(questionsSrc, /\/teacher\/activities/);
    assert.match(questionsSrc, /ManualQuestionModal/);
    assert.match(questionsSrc, /Generar con IA/);
  });

  test("9. Microcontenidos, Cuestionarios y Cursos conservan un único CTA sólido primario en cabecera", () => {
    for (const relPath of [
      "../app/teacher/microcontents/page.tsx",
      "../app/teacher/activities/page.tsx",
      "../app/teacher/courses/page.tsx",
    ]) {
      const code = source(relPath);
      assert.match(code, /bg-nexo-primary/, `Falta CTA principal en ${relPath}`);
    }
    const adaptiveSrc = source("../components/teacher/adaptive-cycle-panel.tsx");
    assert.match(adaptiveSrc, /\/teacher\/microcontents\?kcId=/);
  });
});
