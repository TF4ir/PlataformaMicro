/**
 * Phase A & Phase B Teacher UX Flow + Motion System Tests:
 * - Pure unit tests for src/lib/teacher-flow.ts
 * - Motion system & accessibility invariants (globals.css, button.tsx, modal.tsx)
 * - Phase A (/teacher/questions, MetricsCards, QuestionEditorModal)
 * - Phase B (TeacherFlowStepper, courses hub, microcontents, activities)
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  MAX_EFFECTIVE_INSTRUCTIONS_CHARS,
  composeTeacherGenerationInstructions,
} from "../lib/document-upload.ts";
import {
  TEACHER_WORKFLOW_STEPS,
  buildTeacherFlowHref,
  formatCitationMeta,
  getDifficultyMeta,
  partitionDraftsForReview,
  readStoredTeacherCourseId,
  resolveTeacherBreadcrumb,
  writeStoredTeacherCourseId,
} from "../lib/teacher-flow.ts";

function source(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe("Phase A & B: Pure teacher-flow helpers", () => {
  test("1. TEACHER_WORKFLOW_STEPS sigue el orden 1→4", () => {
    assert.deepEqual(
      TEACHER_WORKFLOW_STEPS.map((s) => [s.stepNumber, s.id, s.href]),
      [
        [1, "courses", "/teacher/courses"],
        [2, "microcontents", "/teacher/microcontents"],
        [3, "questions", "/teacher/questions"],
        [4, "activities", "/teacher/activities"],
      ]
    );
  });

  test("2. resolveTeacherBreadcrumb mapea todas las rutas docentes", () => {
    assert.deepEqual(resolveTeacherBreadcrumb("/teacher/dashboard"), {
      group: "Resumen",
      title: "Inicio",
    });
    assert.deepEqual(resolveTeacherBreadcrumb("/teacher/courses"), {
      group: "Diseño de clase",
      title: "Cursos",
      stepNumber: 1,
    });
    assert.deepEqual(resolveTeacherBreadcrumb("/teacher/microcontents"), {
      group: "Diseño de clase",
      title: "Microcontenidos",
      stepNumber: 2,
    });
    assert.deepEqual(resolveTeacherBreadcrumb("/teacher/questions"), {
      group: "Diseño de clase",
      title: "Preguntas",
      stepNumber: 3,
    });
    assert.deepEqual(resolveTeacherBreadcrumb("/teacher/activities"), {
      group: "Diseño de clase",
      title: "Cuestionarios",
      stepNumber: 4,
    });
    assert.deepEqual(resolveTeacherBreadcrumb("/teacher/students/abc-123"), {
      group: "Seguimiento",
      title: "Detalle de estudiante",
    });
  });

  test("3. buildTeacherFlowHref omite valores vacíos o 'all'", () => {
    assert.equal(
      buildTeacherFlowHref("/teacher/microcontents", {
        courseId: "c-1",
        kcId: "kc-2",
        action: "new",
      }),
      "/teacher/microcontents?courseId=c-1&kcId=kc-2&action=new"
    );
    assert.equal(
      buildTeacherFlowHref("/teacher/questions", {
        courseId: "all",
        kcId: null,
      }),
      "/teacher/questions"
    );
  });

  test("4. readStoredTeacherCourseId y writeStoredTeacherCourseId persisten y limpian", () => {
    const store = makeMemoryStorage();
    assert.equal(readStoredTeacherCourseId(store), null);
    writeStoredTeacherCourseId("course-42", store);
    assert.equal(readStoredTeacherCourseId(store), "course-42");
    writeStoredTeacherCourseId("all", store);
    assert.equal(readStoredTeacherCourseId(store), null);
  });

  test("5. getDifficultyMeta clasifica Básica, Intermedia y Avanzada", () => {
    assert.equal(getDifficultyMeta(0.3).label, "Básica");
    assert.equal(getDifficultyMeta(0.55).label, "Intermedia");
    assert.equal(getDifficultyMeta(0.8).label, "Avanzada");
  });

  test("6. partitionDraftsForReview separa pendientes y descartadas con filtros", () => {
    const items = [
      {
        status: "draft",
        question_text: "Fase luminosa en tilacoides",
        suggested_kc_name: "Fotosíntesis",
        knowledge_component_id: "kc-foto",
      },
      {
        status: "edited",
        question_text: "Producción de ATP",
        suggested_kc_name: "Fotosíntesis",
        knowledge_component_id: "kc-foto",
      },
      {
        status: "rejected",
        question_text: "Pregunta ambigua",
        suggested_kc_name: "Fotosíntesis",
        knowledge_component_id: "kc-foto",
      },
      {
        status: "approved",
        question_text: "Mitosis fases",
        suggested_kc_name: "Mitosis",
        knowledge_component_id: "kc-mito",
      },
    ];

    const all = partitionDraftsForReview(items);
    assert.equal(all.pending.length, 2);
    assert.equal(all.draftOnly.length, 1);
    assert.equal(all.editedOnly.length, 1);
    assert.equal(all.rejected.length, 1);
    assert.equal(all.approved.length, 1);

    const byKc = partitionDraftsForReview(items, {
      kcId: "kc-mito",
      kcName: "Mitosis",
    });
    assert.equal(byKc.pending.length, 0);
    assert.equal(byKc.approved.length, 1);
  });

  test("7. formatCitationMeta formatea archivo, ubicación y recorte", () => {
    assert.equal(formatCitationMeta([], "Guia.pdf"), null);
    const shortCite = formatCitationMeta(
      [{ type: "page", index: 4, snippet: "La fotosíntesis ocurre en cloroplastos." }],
      "Guia_Semana4.pdf"
    );
    assert.equal(shortCite?.filename, "Guia_Semana4.pdf");
    assert.equal(shortCite?.locationLabel, "Pág. 4");
    assert.equal(shortCite?.isLong, false);

    const longSlide = formatCitationMeta(
      [{ type: "slide", index: 7, snippet: "A".repeat(180) }],
      null
    );
    assert.equal(longSlide?.filename, "Material del curso");
    assert.equal(longSlide?.locationLabel, "Diap. 7");
    assert.equal(longSlide?.isLong, true);
  });
});

describe("Phase A & B: Motion system & UI contracts", () => {
  test("8. globals.css define tokens de movimiento, hover gating y prefers-reduced-motion", () => {
    const css = source("../app/globals.css");
    assert.match(css, /--ease-out:/);
    assert.match(css, /--ease-drawer:/);
    assert.match(css, /\.nexo-interactive-card/);
    assert.match(css, /\.nexo-modal-enter/);
    assert.match(css, /\.nexo-toast-enter/);
    assert.match(css, /@media\s*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)/);
    assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });

  test("9. button.tsx y modal.tsx aplican feedback táctil GPU y overscroll-contain", () => {
    const btn = source("../components/ui/button.tsx");
    assert.match(btn, /active:scale-\[0\.97\]/);
    assert.match(btn, /touch-manipulation/);

    const modal = source("../components/ui/modal.tsx");
    assert.match(modal, /overscroll-contain/);
    assert.match(modal, /nexo-modal-enter/);
  });

  test("10. Preguntas: KPIs interactivos, filtro pending por defecto, descartadas compactas y cita editorial sin ámbar", () => {
    const metrics = source("../app/teacher/questions/components/MetricsCards.tsx");
    assert.match(metrics, /<button/);
    assert.match(metrics, /aria-pressed/);
    assert.match(metrics, /onSelectMetric/);

    const page = source("../app/teacher/questions/page.tsx");
    assert.match(page, /TeacherFlowStepper/);
    assert.match(page, /useState<DraftFilterId>\("pending"\)/);
    assert.match(page, /CompactDiscardedRow/);
    assert.match(page, /EditorialCitationCard/);
    assert.match(page, /border-l-nexo-primary/);
    assert.doesNotMatch(page, /Carpetas por Asignatura/);
    assert.doesNotMatch(page, /bg-amber-50\/70 border border-amber-200\/60/);

    const editor = source("../app/teacher/questions/components/QuestionEditorModal.tsx");
    assert.match(editor, /Evidencia documental/);
    assert.match(editor, /handleMoveOption/);
    assert.match(editor, /Aprobar y siguiente/);
    assert.doesNotMatch(editor, /GripVertical/);
    assert.doesNotMatch(editor, /docZoom/);
  });

  test("11. Cursos elimina pestaña duplicada; Microcontenidos y Cuestionarios incluyen stepper, cards mobile y flujo guiado", () => {
    const courses = source("../app/teacher/courses/page.tsx");
    assert.match(courses, /TeacherFlowStepper/);
    assert.doesNotMatch(courses, /Microcontenidos de repaso/);
    assert.doesNotMatch(courses, /Tabla 1 VI/);
    assert.match(courses, /Configuración avanzada del curso y piloto/);

    const micro = source("../app/teacher/microcontents/page.tsx");
    assert.match(micro, /TeacherFlowStepper/);
    assert.match(micro, /md:hidden/);
    assert.match(micro, /Siguiente paso: Crear preguntas para este tema/);

    const activities = source("../app/teacher/activities/page.tsx");
    assert.match(activities, /TeacherFlowStepper/);
    assert.match(activities, /md:hidden/);
    assert.match(activities, /Seleccionar todas del tema/);
    assert.match(activities, /Crear y publicar/);
    assert.doesNotMatch(activities, /aprobadas en M3/);
    assert.doesNotMatch(activities, /HE3 de Nelson/);
    assert.doesNotMatch(activities, /O₀ \/ O₁ \/ O₂/);
  });

  test("12. Sidebar agrupa Diseño de clase y Header muestra breadcrumbs reales", () => {
    const sidebar = source("../components/layout/sidebar.tsx");
    assert.match(sidebar, /DISEÑO DE CLASE/);
    assert.match(sidebar, /SEGUIMIENTO/);
    assert.match(sidebar, /ease-nexo-drawer/);

    const header = source("../components/layout/header.tsx");
    assert.match(header, /resolveTeacherBreadcrumb/);
    assert.match(header, /nexo-popover-enter/);
  });

  test("13. globals.css define botón IA, drag-and-drop y shimmer de progreso GPU respetando reduced-motion", () => {
    const css = source("../app/globals.css");
    assert.match(css, /\.nexo-ai-btn/);
    assert.match(css, /\.nexo-dropzone-dragging/);
    assert.match(css, /\.nexo-dropzone-icon-float/);
    assert.match(css, /\.nexo-file-chip-enter/);
    assert.match(css, /\.nexo-progress-shimmer/);

    const reducedIdx = css.indexOf("@media (prefers-reduced-motion: reduce)");
    assert.ok(reducedIdx > -1, "Falta bloque prefers-reduced-motion");
    const reducedBlock = css.slice(reducedIdx);
    assert.match(reducedBlock, /\.nexo-dropzone-icon-float/);
    assert.match(reducedBlock, /\.nexo-progress-shimmer/);
    assert.match(reducedBlock, /\.nexo-ai-btn::after/);
    assert.match(reducedBlock, /\.nexo-file-chip-enter/);
  });

  test("14. Botón IA, fallback de cursos/KCs y modal Generar con IA con drag-and-drop y progreso por etapas", () => {
    const cgApi = source("../lib/api/content-generation.ts");
    assert.match(cgApi, /import\s*\{\s*API_BASE_URL\s*\}\s*from\s*"\.\/client"/);

    const docUpload = source("../lib/document-upload.ts");
    assert.match(docUpload, /failed to fetch\|networkerror\|load failed\|econnrefused/);

    const page = source("../app/teacher/questions/page.tsx");
    assert.match(page, /nexo-ai-btn/);
    assert.match(page, /getTeacherCourses/);

    const modal = source("../app/teacher/questions/components/GenerateQuestionsModal.tsx");
    assert.match(modal, /max-h-\[92vh\]/);
    assert.match(modal, /isDragging/);
    assert.match(modal, /onDragEnter/);
    assert.match(modal, /onDragLeave/);
    assert.match(modal, /onDrop/);
    assert.match(modal, /scaleX\(/);
    assert.match(modal, /nexo-progress-shimmer/);
    assert.match(modal, /Reintentar carga/);
    assert.doesNotMatch(modal, /role="tablist"/);
  });

  test("15. AccessibleModal usa Portal sin franja blanca y todos los modales docentes contienen overflow", () => {
    const modal = source("../components/ui/modal.tsx");
    assert.match(modal, /createPortal/);
    assert.match(modal, /document\.body/);
    assert.match(modal, /!mt-0/);
    assert.match(modal, /backdrop-blur-\[2px\]/);

    const activities = source("../app/teacher/activities/page.tsx");
    assert.match(activities, /max-h-\[90vh\] flex flex-col overflow-hidden/);

    const courses = source("../app/teacher/courses/page.tsx");
    assert.match(courses, /max-w-lg w-full max-h-\[92vh\] overflow-y-auto overscroll-contain/);
    assert.match(courses, /max-w-xl w-full max-h-\[92vh\] overflow-y-auto overscroll-contain/);

    const reject = source("../app/teacher/questions/components/RejectReasonDialog.tsx");
    assert.match(reject, /max-h-\[92vh\] overflow-y-auto overscroll-contain/);
  });

  test("16. composeTeacherGenerationInstructions y controles pedagógicos adaptables en GenerateQuestionsModal", () => {
    const empty = composeTeacherGenerationInstructions({
      bloomLevel: "mixed",
      questionFormat: "single_choice",
      optionCount: 4,
      focusAreas: [],
      scopeHint: "   ",
      customInstructions: "",
    });
    assert.equal(empty, undefined);

    const combined = composeTeacherGenerationInstructions({
      bloomLevel: "apply",
      questionFormat: "mixed",
      optionCount: 5,
      focusAreas: ["practical_cases", "common_misconceptions"],
      scopeHint: "Págs. 4–8",
      customInstructions: "Usar contexto cotidiano de 5.° de secundaria.",
    });
    assert.ok(combined);
    assert.match(combined, /Nivel Bloom: aplicar/);
    assert.match(combined, /combinar opción múltiple y verdadero\/falso/);
    assert.match(combined, /5 alternativas en opción múltiple/);
    assert.match(combined, /casos prácticos cotidianos/);
    assert.match(combined, /errores conceptuales frecuentes/);
    assert.match(combined, /Págs\. 4–8/);
    assert.match(combined, /contexto cotidiano/);

    const clipped = composeTeacherGenerationInstructions({
      bloomLevel: "analyze",
      questionFormat: "true_false",
      optionCount: 3,
      focusAreas: ["data_interpretation", "detailed_feedback"],
      scopeHint: "Bloque final",
      customInstructions: "x".repeat(700),
    });
    assert.ok(clipped);
    assert.ok(clipped.length <= MAX_EFFECTIVE_INSTRUCTIONS_CHARS);

    const modal = source("../app/teacher/questions/components/GenerateQuestionsModal.tsx");
    assert.match(modal, /composeTeacherGenerationInstructions/);
    assert.match(modal, /Disminuir cantidad de preguntas/);
    assert.match(modal, /Aumentar cantidad de preguntas/);
    assert.match(modal, /Taxonomía de Bloom/);
    assert.match(modal, /Personalización pedagógica/);
    assert.match(modal, /Alternativas por pregunta/);
    assert.match(modal, /Enfoque pedagógico/);
  });
});
