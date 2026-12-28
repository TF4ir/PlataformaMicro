/**
 * Pure Teacher Workflow Helpers (Phase A & Phase B UX Clarity).
 *
 * Intentionally free of React/Next runtime imports so it can be unit-tested
 * directly with Node's native TypeScript execution (`node --test`).
 */

export const TEACHER_SELECTED_COURSE_STORAGE_KEY =
  "nexo:teacher:selected_course_id";

export type TeacherFlowStepId =
  | "courses"
  | "microcontents"
  | "questions"
  | "activities";

export interface TeacherWorkflowStep {
  id: TeacherFlowStepId;
  stepNumber: number;
  label: string;
  shortLabel: string;
  href: string;
}

export const TEACHER_WORKFLOW_STEPS: readonly TeacherWorkflowStep[] = [
  {
    id: "courses",
    stepNumber: 1,
    label: "Cursos",
    shortLabel: "Cursos",
    href: "/teacher/courses",
  },
  {
    id: "microcontents",
    stepNumber: 2,
    label: "Microcontenidos",
    shortLabel: "Microcontenidos",
    href: "/teacher/microcontents",
  },
  {
    id: "questions",
    stepNumber: 3,
    label: "Preguntas",
    shortLabel: "Preguntas",
    href: "/teacher/questions",
  },
  {
    id: "activities",
    stepNumber: 4,
    label: "Cuestionarios",
    shortLabel: "Cuestionarios",
    href: "/teacher/activities",
  },
] as const;

export interface TeacherBreadcrumb {
  group: string;
  title: string;
  stepNumber?: number;
}

export function resolveTeacherBreadcrumb(pathname: string): TeacherBreadcrumb {
  const clean = (pathname || "").split("?")[0].replace(/\/+$/, "") || "/";

  if (clean === "/teacher/dashboard") {
    return { group: "Resumen", title: "Inicio" };
  }
  if (clean === "/teacher/courses" || clean.startsWith("/teacher/courses/")) {
    return { group: "Diseño de clase", title: "Cursos", stepNumber: 1 };
  }
  if (
    clean === "/teacher/microcontents" ||
    clean.startsWith("/teacher/microcontents/")
  ) {
    return {
      group: "Diseño de clase",
      title: "Microcontenidos",
      stepNumber: 2,
    };
  }
  if (
    clean === "/teacher/questions" ||
    clean.startsWith("/teacher/questions/")
  ) {
    return { group: "Diseño de clase", title: "Preguntas", stepNumber: 3 };
  }
  if (
    clean === "/teacher/activities" ||
    clean.startsWith("/teacher/activities/")
  ) {
    return { group: "Diseño de clase", title: "Cuestionarios", stepNumber: 4 };
  }
  if (clean === "/teacher/students") {
    return { group: "Seguimiento", title: "Estudiantes" };
  }
  if (clean.startsWith("/teacher/students/")) {
    return { group: "Seguimiento", title: "Detalle de estudiante" };
  }
  if (clean === "/teacher/reports" || clean.startsWith("/teacher/reports/")) {
    return { group: "Seguimiento", title: "Reportes" };
  }
  if (clean === "/system-status") {
    return { group: "Sistema", title: "Estados del sistema" };
  }
  return { group: "Panel docente", title: "Inicio" };
}

export function buildTeacherFlowHref(
  path: string,
  params?: {
    courseId?: string | null;
    kcId?: string | null;
    action?: string | null;
  }
): string {
  const search = new URLSearchParams();
  if (params?.courseId && params.courseId !== "all") {
    search.set("courseId", params.courseId);
  }
  if (params?.kcId && params.kcId !== "all") {
    search.set("kcId", params.kcId);
  }
  if (params?.action) {
    search.set("action", params.action);
  }
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export function readStoredTeacherCourseId(
  storage?: StorageLike | null
): string | null {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
          ? window.sessionStorage
          : null;
    if (!store) return null;
    const val = store.getItem(TEACHER_SELECTED_COURSE_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function writeStoredTeacherCourseId(
  courseId: string | null | undefined,
  storage?: StorageLike | null
): void {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
          ? window.sessionStorage
          : null;
    if (!store) return;
    if (courseId && courseId.trim() && courseId !== "all") {
      store.setItem(TEACHER_SELECTED_COURSE_STORAGE_KEY, courseId.trim());
    } else if (store.removeItem) {
      store.removeItem(TEACHER_SELECTED_COURSE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors (private browsing / SSR).
  }
}

export interface DifficultyMeta {
  level: "basic" | "intermediate" | "advanced";
  label: string;
  badgeClassName: string;
}

export function getDifficultyMeta(value?: number | null): DifficultyMeta {
  const num =
    typeof value === "number" && Number.isFinite(value) ? value : 0.5;
  if (num <= 0.4) {
    return {
      level: "basic",
      label: "Básica",
      badgeClassName: "bg-emerald-50 text-emerald-800 border-emerald-200",
    };
  }
  if (num <= 0.65) {
    return {
      level: "intermediate",
      label: "Intermedia",
      badgeClassName: "bg-slate-100 text-slate-700 border-slate-200",
    };
  }
  return {
    level: "advanced",
    label: "Avanzada",
    badgeClassName: "bg-indigo-50 text-indigo-800 border-indigo-200",
  };
}

export interface PartitionableDraft {
  status: string;
  question_text: string;
  suggested_kc_name: string;
  explanation?: string | null;
  knowledge_component_id?: string | null;
}

export interface DraftPartitionResult<T extends PartitionableDraft> {
  pending: T[];
  draftOnly: T[];
  editedOnly: T[];
  rejected: T[];
  approved: T[];
}

export function partitionDraftsForReview<T extends PartitionableDraft>(
  drafts: T[],
  filters?: {
    searchTerm?: string;
    kcId?: string;
    kcName?: string;
  }
): DraftPartitionResult<T> {
  const query = (filters?.searchTerm || "").trim().toLowerCase();
  const kcId = filters?.kcId && filters.kcId !== "all" ? filters.kcId : null;
  const kcName = (filters?.kcName || "").trim().toLowerCase();

  const matching = drafts.filter((d) => {
    const matchesSearch =
      !query ||
      d.question_text.toLowerCase().includes(query) ||
      (d.suggested_kc_name || "").toLowerCase().includes(query) ||
      (d.explanation ? d.explanation.toLowerCase().includes(query) : false);

    const matchesKc =
      !kcId ||
      d.knowledge_component_id === kcId ||
      (kcName.length > 0 &&
        (d.suggested_kc_name || "").trim().toLowerCase() === kcName);

    return matchesSearch && matchesKc;
  });

  const draftOnly: T[] = [];
  const editedOnly: T[] = [];
  const rejected: T[] = [];
  const approved: T[] = [];

  for (const item of matching) {
    if (item.status === "draft") draftOnly.push(item);
    else if (item.status === "edited") editedOnly.push(item);
    else if (item.status === "rejected") rejected.push(item);
    else if (item.status === "approved") approved.push(item);
  }

  return {
    pending: [...draftOnly, ...editedOnly],
    draftOnly,
    editedOnly,
    rejected,
    approved,
  };
}

export interface CitationSourceRef {
  type: "page" | "slide" | string;
  index: number;
  snippet: string;
}

export interface FormattedCitationMeta {
  filename: string;
  locationLabel: string;
  snippet: string;
  totalRefs: number;
  isLong: boolean;
}

export function formatCitationMeta(
  sourceReferences?: CitationSourceRef[] | null,
  jobFilename?: string | null
): FormattedCitationMeta | null {
  if (!Array.isArray(sourceReferences) || sourceReferences.length === 0) {
    return null;
  }
  const primary = sourceReferences[0];
  const snippet = (primary?.snippet || "").trim();
  if (!snippet) return null;

  const isSlide = primary.type === "slide";
  const indexNum =
    typeof primary.index === "number" && Number.isFinite(primary.index)
      ? primary.index
      : 1;
  const locationLabel = isSlide ? `Diap. ${indexNum}` : `Pág. ${indexNum}`;
  const cleanFilename = (jobFilename || "").trim() || "Material del curso";

  return {
    filename: cleanFilename,
    locationLabel,
    snippet,
    totalRefs: sourceReferences.length,
    isLong: snippet.length > 160,
  };
}
