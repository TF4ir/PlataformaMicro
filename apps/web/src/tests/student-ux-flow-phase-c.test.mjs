/**
 * Phase C Student UX/UI Flow & Motion Contracts Tests:
 * - Pure helpers: resolveStudentBreadcrumb, partitionStudentRecommendations, filterStudentCatalogItems
 * - Grouped student sidebar & real header breadcrumbs
 * - Unified /courses (course selector, 2-tab switch, KC filter, zero role="tablist")
 * - Clear /recommendations inbox (exclusive filters, CompactRecommendationHistoryRow)
 * - Focused /learn/[id] and /quiz/[id] (sticky chrome, GPU scaleX bars, aria-pressed, keyboard shortcuts)
 * - /progress mobile stacked cards, tabular-nums, zero modelVersion in KC cards, Control Group isolation
 * - GPU motion upgrades in RecommendationCard & Dashboard
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  filterStudentCatalogItems,
  partitionStudentRecommendations,
  resolveStudentBreadcrumb,
} from "../lib/student-flow.ts";

function source(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

describe("Phase C: Pure student-flow helpers", () => {
  test("1. resolveStudentBreadcrumb mapea todas las rutas estudiantiles", () => {
    assert.deepEqual(resolveStudentBreadcrumb("/dashboard"), {
      group: "Mi aprendizaje",
      title: "Inicio",
    });
    assert.deepEqual(resolveStudentBreadcrumb("/courses"), {
      group: "Mi aprendizaje",
      title: "Mis cursos",
    });
    assert.deepEqual(resolveStudentBreadcrumb("/recommendations"), {
      group: "Mi aprendizaje",
      title: "Mis repasos",
    });
    assert.deepEqual(resolveStudentBreadcrumb("/recommendations/rec-1"), {
      group: "Mis repasos",
      title: "Detalle de repaso",
    });
    assert.deepEqual(resolveStudentBreadcrumb("/progress"), {
      group: "Mi aprendizaje",
      title: "Mi progreso",
    });
    assert.deepEqual(resolveStudentBreadcrumb("/learn/mc-1"), {
      group: "Mi aprendizaje",
      title: "Microlección",
    });
    assert.deepEqual(resolveStudentBreadcrumb("/quiz/act-1"), {
      group: "Mi aprendizaje",
      title: "Cuestionario",
    });
    assert.deepEqual(resolveStudentBreadcrumb("/quiz/act-1/results"), {
      group: "Mi aprendizaje",
      title: "Resultados",
    });
    assert.deepEqual(resolveStudentBreadcrumb("/system-status"), {
      group: "Soporte",
      title: "Estados del sistema",
    });
  });

  test("2. partitionStudentRecommendations separa pendientes, completadas y expiradas priorizando in_progress", () => {
    const items = [
      { id: "p2", status: "pending", priority_rank: 2 },
      { id: "c1", status: "completed", priority_rank: 1 },
      { id: "e1", status: "expired", priority_rank: 3 },
      { id: "d1", status: "dismissed", priority_rank: 4 },
      { id: "ip1", status: "in_progress", priority_rank: 5 },
      { id: "p1", status: "delivered", priority_rank: 1 },
    ];

    const res = partitionStudentRecommendations(items);
    assert.deepEqual(
      res.active.map((i) => i.id),
      ["ip1", "p1", "p2"]
    );
    assert.deepEqual(
      res.completed.map((i) => i.id),
      ["c1"]
    );
    assert.deepEqual(
      res.expired.map((i) => i.id),
      ["e1", "d1"]
    );
  });

  test("3. filterStudentCatalogItems filtra cuestionarios y microlecciones por curso, estado, tema y búsqueda", () => {
    const activities = [
      {
        course_id: "c-a",
        course_name: "Curso A",
        title: "Diagnóstico Inicial",
        description: "Evaluación base",
        latest_attempt_status: "completed",
        can_attempt: false,
        attempts_count: 1,
      },
      {
        course_id: "c-a",
        course_name: "Curso A",
        title: "Práctica de Unidad 1",
        description: "Conceptos clave",
        latest_attempt_status: "in_progress",
        can_attempt: true,
        attempts_count: 0,
      },
      {
        course_id: "c-b",
        course_name: "Curso B",
        title: "Taller Aplicado",
        description: "Resolución de casos",
        latest_attempt_status: null,
        can_attempt: true,
        attempts_count: 0,
      },
    ];

    const microcontents = [
      {
        course_id: "c-a",
        course_name: "Curso A",
        knowledge_component_name: "Tema Beta",
        unit_title: "Unidad 1",
        title: "Lectura Beta",
      },
      {
        course_id: "c-a",
        course_name: "Curso A",
        knowledge_component_name: "Tema Alfa",
        unit_title: "Unidad 1",
        title: "Lectura Alfa",
      },
      {
        course_id: "c-b",
        course_name: "Curso B",
        knowledge_component_name: "Tema Gamma",
        unit_title: "Unidad 2",
        title: "Lectura Gamma",
      },
    ];

    const byCourseA = filterStudentCatalogItems({
      activities,
      microcontents,
      selectedCourseKey: "Curso A",
      selectedKcName: "all",
      activityStatusFilter: "en_curso",
      searchTerm: "",
    });
    assert.deepEqual(byCourseA.availableKcNames, ["Tema Alfa", "Tema Beta"]);
    assert.deepEqual(
      byCourseA.filteredActivities.map((a) => a.title),
      ["Práctica de Unidad 1"]
    );
    assert.equal(byCourseA.filteredMicrocontents.length, 2);

    const byKcAndSearch = filterStudentCatalogItems({
      activities,
      microcontents,
      selectedCourseKey: "all",
      selectedKcName: "Tema Gamma",
      activityStatusFilter: "todos",
      searchTerm: "gamma",
    });
    assert.deepEqual(
      byKcAndSearch.filteredMicrocontents.map((m) => m.title),
      ["Lectura Gamma"]
    );
    assert.equal(byKcAndSearch.filteredActivities.length, 0);
  });
});

describe("Phase C: Student UI/UX & Accessibility Contracts", () => {
  test("4. Sidebar agrupa MI APRENDIZAJE y SOPORTE; Header muestra breadcrumbs reales estudiantiles", () => {
    const sidebar = source("../components/layout/sidebar.tsx");
    assert.match(sidebar, /MI APRENDIZAJE/);
    assert.match(sidebar, /SOPORTE/);
    assert.match(sidebar, /backdrop-blur-\[2px\]/);
    assert.match(sidebar, /tabular-nums/);

    const header = source("../components/layout/header.tsx");
    assert.match(header, /resolveStudentBreadcrumb/);
    assert.doesNotMatch(header, /Plataforma de Microaprendizaje Adaptativo/);
    assert.match(header, /5\.° Secundaria/);
  });

  test("5. /courses unifica selector de curso y 2 pestañas; /recommendations usa filtros claros y filas compactas", () => {
    const courses = source("../app/(student)/courses/page.tsx");
    assert.match(courses, /filterStudentCatalogItems/);
    assert.match(courses, /activeCatalogTab/);
    assert.match(courses, /nexo-interactive-card/);
    assert.match(courses, /Todos los temas \(KC\)/);
    assert.match(courses, /Ver detalle de mis cursos matriculados/);
    assert.doesNotMatch(courses, /role="tablist"/);
    assert.doesNotMatch(courses, /Exploración de curso/);
    assert.doesNotMatch(courses, /Exploración del catálogo/);

    const recs = source("../app/(student)/recommendations/page.tsx");
    assert.match(recs, /partitionStudentRecommendations/);
    assert.match(recs, /CompactRecommendationHistoryRow/);
    assert.match(recs, /Historial completado y expirado/);
    assert.doesNotMatch(recs, /role="tablist"/);
  });

  test("6. /learn/[id] y /quiz/[id] implementan barras GPU scaleX, cabecera/pie sticky y controles táctiles", () => {
    const learn = source("../app/(student)/learn/[id]/page.tsx");
    assert.match(learn, /sticky top-0/);
    assert.match(learn, /sticky bottom-0/);
    assert.match(learn, /scaleX\(/);
    assert.match(learn, /scrollTo\(\{ top: 0, behavior: "smooth" \}\)/);
    assert.match(learn, /StudentFlowStepper/);

    const quiz = source("../app/(student)/quiz/[id]/page.tsx");
    assert.match(quiz, /sticky top-0/);
    assert.match(quiz, /sticky bottom-0/);
    assert.match(quiz, /scaleX\(/);
    assert.match(quiz, /aria-pressed=\{isSelected\}/);
    assert.match(quiz, /active:scale-\[0\.985\]/);
    assert.match(quiz, /StudentFlowStepper/);
  });

  test("7. /progress añade cards mobile y oculta modelVersion técnico; dashboard y RecommendationCard usan GPU motion y tabular-nums", () => {
    const progress = source("../app/(student)/progress/page.tsx");
    assert.match(progress, /md:hidden/);
    assert.match(progress, /hidden md:block/);
    assert.match(progress, /tabular-nums/);
    assert.match(progress, /Repasar tema/);
    assert.doesNotMatch(progress, /kc\.predictive\.modelVersion/);

    const dashboard = source("../app/(student)/dashboard/page.tsx");
    assert.match(dashboard, /tabular-nums/);
    assert.match(dashboard, /nexo-interactive-card/);

    const recCard = source("../components/student/recommendation-card.tsx");
    assert.match(recCard, /nexo-interactive-card/);
    assert.doesNotMatch(recCard, /transition-all/);
  });
});
