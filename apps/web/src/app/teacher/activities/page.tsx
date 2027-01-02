"use client";

import React, { Suspense, useState, useEffect, useCallback, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import {
  ClipboardCheck,
  Plus,
  Search,
  CheckCircle2,
  ChevronDown,
  AlertCircle,
  RotateCw,
  BarChart3,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AccessibleModal } from "@/components/ui/modal";
import {
  learningApi,
  ActivityListItem,
  ActivityDetailResponse,
  ActivityResultsResponse,
  ActivityCreatePayload,
  ActivityStatus,
  ActivityType,
  CourseSectionItem,
  FeedbackPolicy,
} from "@/lib/api/learning";
import {
  contentGenerationApi,
  CourseItem,
  CanonicalQuestionItem,
} from "@/lib/api/content-generation";
import {
  SampleRigorBanner,
  SampleRigorCompactBadge,
} from "@/components/teacher/sample-rigor-banner";
import {
  EXPERIMENTAL_ACTIVITY_TYPE_OPTIONS,
  mapActivityTypeMeta,
} from "@/lib/activity-types";
import {
  isoToLocalDateTimeInput,
  localDateTimeToIso,
  mapFeedbackPolicyLabel,
  teacherActivityConfigSchema,
} from "@/lib/study-condition";
import {
  getDifficultyMeta,
  readStoredTeacherCourseId,
  writeStoredTeacherCourseId,
} from "@/lib/teacher-flow";
import { TeacherFlowStepper } from "@/components/teacher/teacher-flow-stepper";
import { formatObservedMetric } from "@/lib/teacher-analytics";

function TeacherActivitiesWorkspace() {
  const searchParams = useSearchParams();
  const paramCourseId = searchParams.get("courseId");
  const paramAction = searchParams.get("action");

  const [activities, setActivities] = useState<ActivityListItem[]>([]);
  const [courses, setCourses] = useState<CourseItem[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [notification, setNotification] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [handledActionParam, setHandledActionParam] = useState(false);

  // Modals state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState<boolean>(false);
  const [editingActivity, setEditingActivity] = useState<ActivityDetailResponse | null>(null);
  const [selectedResultsActivity, setSelectedResultsActivity] = useState<ActivityResultsResponse | null>(null);
  const [isLoadingResults, setIsLoadingResults] = useState<boolean>(false);

  // Show transient toast notification
  const showToast = (type: "success" | "error", message: string) => {
    setNotification({ type, message });
    setTimeout(() => setNotification(null), 4000);
  };

  // 1. Initial Load: Courses (honoring ?courseId= then sessionStorage)
  useEffect(() => {
    async function loadCourses() {
      try {
        const courseList = await contentGenerationApi.getCourses();
        setCourses(courseList);
        if (courseList.length > 0) {
          const stored = readStoredTeacherCourseId();
          const preferred =
            (paramCourseId && courseList.some((c) => c.id === paramCourseId)
              ? paramCourseId
              : null) ||
            (stored && courseList.some((c) => c.id === stored) ? stored : null) ||
            courseList[0].id;
          setSelectedCourseId(preferred);
          writeStoredTeacherCourseId(preferred);
        }
      } catch (err) {
        console.error("Error loading courses:", err);
      }
    }
    void loadCourses();
  }, [paramCourseId]);

  useEffect(() => {
    if (!handledActionParam && paramAction === "new" && courses.length > 0) {
      setHandledActionParam(true);
      setEditingActivity(null);
      setIsCreateModalOpen(true);
    }
  }, [courses.length, handledActionParam, paramAction]);

  // 2. Load Activities
  const loadActivities = useCallback(async () => {
    setIsLoading(true);
    try {
      const filterStatus = statusFilter !== "all" ? (statusFilter as ActivityStatus) : undefined;
      const data = await learningApi.listTeacherActivities(
        selectedCourseId || undefined,
        filterStatus
      );
      setActivities(data);
    } catch (err: any) {
      console.error("Error loading activities:", err);
      showToast("error", err.message || "Error al cargar cuestionarios.");
    } finally {
      setIsLoading(false);
    }
  }, [selectedCourseId, statusFilter]);

  useEffect(() => {
    loadActivities();
  }, [loadActivities]);

  // Publish handler
  const handlePublish = async (activityId: string) => {
    try {
      await learningApi.publishActivity(activityId);
      showToast("success", "¡Cuestionario publicado exitosamente!");
      await loadActivities();
    } catch (err: any) {
      showToast("error", err.message || "No se pudo publicar la actividad.");
    }
  };

  // View results handler
  const handleViewResults = async (activityId: string) => {
    setIsLoadingResults(true);
    try {
      const results = await learningApi.getActivityResults(activityId);
      setSelectedResultsActivity(results);
    } catch (err: any) {
      showToast("error", err.message || "Error al cargar analítica de resultados.");
    } finally {
      setIsLoadingResults(false);
    }
  };

  const handleEditDraftActivity = async (activityId: string) => {
    try {
      const detail = await learningApi.getActivity(activityId);
      setEditingActivity(detail);
      setIsCreateModalOpen(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "No se pudo cargar el borrador de la actividad.";
      showToast("error", msg);
    }
  };

  // Filtered activities list
  const filteredActivities = activities.filter((act) => {
    const matchesSearch =
      act.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      act.course_name.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesType =
      typeFilter === "all" || act.activity_type === typeFilter;
    return matchesSearch && matchesType;
  });

  const publishedCount = activities.filter((a) => a.status === "published").length;

  return (
    <div className="space-y-6 pb-12">
      {/* Toast Notification */}
      {notification && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-6 right-6 z-50 flex items-center gap-2.5 px-4 py-3 rounded-2xl shadow-lg border text-xs font-semibold nexo-toast-enter ${
            notification.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          {notification.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600" aria-hidden="true" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-600" aria-hidden="true" />
          )}
          {notification.message}
        </div>
      )}

      {/* 4-Step Authoring Flow Stepper */}
      <TeacherFlowStepper
        activeStep="activities"
        courseId={selectedCourseId || courses[0]?.id}
        stepBadges={{
          activities: `${publishedCount} publicados`,
        }}
      />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Cuestionarios
          </h1>
          <p className="text-slate-500 text-xs sm:text-sm mt-0.5">
            Crea evaluaciones con preguntas aprobadas y consulta sus resultados por sección.
          </p>
        </div>

        <div>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setEditingActivity(null);
              setIsCreateModalOpen(true);
            }}
            className="bg-nexo-primary hover:bg-nexo-primary-hover text-white font-semibold rounded-xl gap-2 shadow-xs min-h-[42px] px-4 text-xs"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Nuevo cuestionario
          </Button>
        </div>
      </div>

      {/* Filter Row: Course, Status Tabs & Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        {/* Left: Course selector & Status pills */}
        <div className="flex flex-wrap items-center gap-3">
          {courses.length > 0 && (
            <select
              aria-label="Filtrar por curso"
              value={selectedCourseId}
              onChange={(e) => {
                const next = e.target.value;
                setSelectedCourseId(next);
                writeStoredTeacherCourseId(next || null);
              }}
              className="bg-white border border-slate-200 text-slate-800 text-xs font-semibold rounded-xl px-3.5 py-2 shadow-xs focus:outline-none focus:ring-2 focus:ring-teal-600/30 min-h-[40px]"
            >
              <option value="">Todos los cursos</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}

          <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200/80">
            {["all", "draft", "published", "closed"].map((st) => (
              <button
                type="button"
                key={st}
                onClick={() => setStatusFilter(st)}
                aria-pressed={statusFilter === st}
                className={`px-3.5 py-1 text-xs font-semibold rounded-lg transition-colors capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                  statusFilter === st
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {st === "all" ? "Todos" : st === "draft" ? "Borradores" : st === "published" ? "Publicados" : "Cerrados"}
              </button>
            ))}
          </div>

          <select
            aria-label="Filtrar por propósito evaluativo"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="bg-white border border-slate-200 text-slate-800 text-xs font-semibold rounded-xl px-3 py-2 shadow-xs focus:outline-none focus:ring-2 focus:ring-teal-600/30"
          >
            <option value="all">Todos los propósitos</option>
            {EXPERIMENTAL_ACTIVITY_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.shortLabel}
              </option>
            ))}
          </select>
        </div>

        {/* Right: Search */}
        <div className="relative w-full lg:w-72">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-600" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Buscar por título..."
            className="w-full h-9 pl-10 pr-4 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600/30 text-slate-800 placeholder:text-slate-500"
          />
        </div>
      </div>

      {/* Activities Table Card */}
      <Card className="rounded-3xl border-slate-200/80 shadow-xs bg-white overflow-hidden">
        {isLoading ? (
          <div className="p-12 text-center text-slate-600 text-xs flex items-center justify-center gap-2">
            <RotateCw className="w-4 h-4 animate-spin text-teal-600" />
            Cargando cuestionarios...
          </div>
        ) : filteredActivities.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <div className="h-12 w-12 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center mx-auto">
              <ClipboardCheck className="w-6 h-6" />
            </div>
            <h3 className="text-sm font-bold text-slate-800">No se encontraron cuestionarios</h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              Aún no has creado cuestionarios para este filtro. Crea uno utilizando preguntas del banco canónico.
            </p>
            <Button
              size="sm"
              onClick={() => setIsCreateModalOpen(true)}
              className="bg-nexo-primary text-white rounded-xl text-xs gap-1.5 mt-2"
            >
              <Plus className="w-3.5 h-3.5" />
              Crear primer cuestionario
            </Button>
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredActivities.map((act) => {
                const typeMeta = mapActivityTypeMeta(act.activity_type);
                return (
                  <div key={act.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-bold text-sm text-slate-900 leading-snug">
                          {act.title}
                        </p>
                        {act.description && (
                          <p className="text-[11px] text-slate-500 line-clamp-2">
                            {act.description}
                          </p>
                        )}
                      </div>
                      {act.status === "published" ? (
                        <Badge
                          variant="active"
                          className="text-[10px] bg-emerald-100 text-emerald-800 border-emerald-200 shrink-0"
                        >
                          Publicado
                        </Badge>
                      ) : act.status === "draft" ? (
                        <Badge
                          variant="outline"
                          className="text-[10px] bg-amber-50 text-amber-800 border-amber-200 shrink-0"
                        >
                          Borrador
                        </Badge>
                      ) : (
                        <Badge
                          variant="outline"
                          className="text-[10px] bg-slate-100 text-slate-600 border-slate-200 shrink-0"
                        >
                          Cerrado
                        </Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <Badge
                        variant="outline"
                        className={`text-[10px] font-semibold ${typeMeta.badgeClassName}`}
                      >
                        {typeMeta.shortLabel}
                      </Badge>
                      <span className="text-slate-600">
                        {act.course_name} ·{" "}
                        {act.sections.map((s) => s.section_name).join(", ") ||
                          `${act.sections_count} secciones`}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 tabular-nums">
                      <span>{act.questions_count} preguntas</span>
                      <span>
                        <strong className="text-slate-900">{act.attempts_count}</strong> intentos
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {mapFeedbackPolicyLabel(act.feedback_policy)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      {act.status === "draft" && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => handleEditDraftActivity(act.id)}
                            className="flex-1 min-h-[44px] rounded-xl text-xs font-semibold"
                          >
                            Editar
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => handlePublish(act.id)}
                            className="flex-1 min-h-[44px] bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs font-semibold shadow-xs"
                          >
                            Publicar
                          </Button>
                        </>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleViewResults(act.id)}
                        disabled={isLoadingResults}
                        className={`${act.status === "draft" ? "" : "flex-1"} min-h-[44px] rounded-xl text-xs font-semibold gap-1.5`}
                      >
                        <BarChart3 className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                        Analítica
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-slate-600 uppercase font-bold tracking-wider text-[10px] bg-slate-50/50">
                  <th className="py-4 pl-6 pr-4 font-semibold">CUESTIONARIO</th>
                  <th className="py-4 px-4 font-semibold">PROPÓSITO</th>
                  <th className="py-4 px-4 font-semibold">ESTADO</th>
                  <th className="py-4 px-4 font-semibold">CURSO / SECCIONES</th>
                  <th className="py-4 px-4 font-semibold">PREGUNTAS</th>
                  <th className="py-4 px-4 font-semibold">RETROALIMENTACIÓN</th>
                  <th className="py-4 px-4 font-semibold">INTENTOS</th>
                  <th className="py-4 pr-6 pl-4 text-right font-semibold">ACCIONES</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredActivities.map((act) => {
                  const typeMeta = mapActivityTypeMeta(act.activity_type);
                  return (
                  <tr key={act.id} className="hover:bg-slate-50/60 transition-colors">
                    {/* Title & Description */}
                    <td className="py-4 pl-6 pr-4 max-w-xs">
                      <p className="font-bold text-slate-900 line-clamp-1">{act.title}</p>
                      {act.description && (
                        <p className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">{act.description}</p>
                      )}
                    </td>

                    {/* Experimental / Pedagogical Purpose Badge */}
                    <td className="py-4 px-4">
                      <Badge
                        variant="outline"
                        className={`text-[10px] font-semibold ${typeMeta.badgeClassName}`}
                        title={typeMeta.description}
                      >
                        {typeMeta.shortLabel}
                      </Badge>
                    </td>

                    {/* Status Badge */}
                    <td className="py-4 px-4">
                      {act.status === "published" ? (
                        <Badge variant="active" className="text-[10px] bg-emerald-100 text-emerald-800 border-emerald-200">
                          PUBLICADO
                        </Badge>
                      ) : act.status === "draft" ? (
                        <Badge variant="outline" className="text-[10px] bg-amber-50 text-amber-800 border-amber-200">
                          BORRADOR
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px] bg-slate-100 text-slate-600 border-slate-200">
                          CERRADO
                        </Badge>
                      )}
                    </td>

                    {/* Course & Sections */}
                    <td className="py-4 px-4">
                      <p className="font-semibold text-slate-800">{act.course_name}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {act.sections.map((s) => s.section_name).join(", ") || `${act.sections_count} secciones`}
                      </p>
                    </td>

                    {/* Question Count */}
                    <td className="py-4 px-4 font-semibold text-slate-700">
                      {act.questions_count} reactivos
                    </td>

                    {/* Feedback Policy */}
                    <td className="py-4 px-4 text-[11px] text-slate-600">
                      {mapFeedbackPolicyLabel(act.feedback_policy)}
                    </td>

                    {/* Attempts count */}
                    <td className="py-4 px-4">
                      <span className="font-bold text-slate-900">{act.attempts_count}</span>
                      <span className="text-[11px] text-slate-600 ml-1">intentos</span>
                    </td>

                    {/* Actions */}
                    <td className="py-4 pr-6 pl-4 text-right space-x-2">
                      {act.status === "draft" && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleEditDraftActivity(act.id)}
                            className="rounded-xl text-xs font-semibold px-3 py-1"
                          >
                            Editar
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => handlePublish(act.id)}
                            className="bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-semibold px-3 py-1 shadow-xs"
                          >
                            Publicar
                          </Button>
                        </>
                      )}

                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleViewResults(act.id)}
                        disabled={isLoadingResults}
                        className="rounded-xl text-xs font-semibold gap-1.5"
                      >
                        <BarChart3 className="w-3.5 h-3.5 text-teal-700" />
                        Analítica
                      </Button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </Card>

      {/* Modal 1: Create / Edit Questionnaire */}
      {isCreateModalOpen && (
        <CreateActivityModal
          courses={courses}
          defaultCourseId={selectedCourseId || undefined}
          initialActivity={editingActivity}
          onClose={() => {
            setIsCreateModalOpen(false);
            setEditingActivity(null);
          }}
          onSuccess={(published, publishWarning) => {
            const wasEditing = Boolean(editingActivity);
            setIsCreateModalOpen(false);
            setEditingActivity(null);
            if (publishWarning) {
              showToast("error", publishWarning);
            } else if (published) {
              showToast(
                "success",
                wasEditing
                  ? "Cuestionario actualizado y publicado."
                  : "¡Cuestionario creado y publicado!"
              );
            } else {
              showToast(
                "success",
                wasEditing
                  ? "Cuestionario actualizado en borrador."
                  : "¡Cuestionario guardado en borrador!"
              );
            }
            void loadActivities();
          }}
        />
      )}

      {/* Modal 2: Activity Analytical Results */}
      {selectedResultsActivity && (
        <ActivityResultsModal
          data={selectedResultsActivity}
          onClose={() => setSelectedResultsActivity(null)}
        />
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------
// Create Activity Modal Component
// ----------------------------------------------------------------------------

function CreateActivityModal({
  courses,
  defaultCourseId,
  initialActivity,
  onClose,
  onSuccess,
}: {
  courses: CourseItem[];
  defaultCourseId?: string;
  initialActivity?: ActivityDetailResponse | null;
  onClose: () => void;
  onSuccess: (published: boolean, publishWarning?: string) => void;
}) {
  const isEditMode = Boolean(initialActivity);
  const [title, setTitle] = useState(initialActivity?.title || "");
  const [description, setDescription] = useState(initialActivity?.description || "");
  const [courseId, setCourseId] = useState(
    initialActivity?.course_id || defaultCourseId || courses[0]?.id || "",
  );
  const [activityType, setActivityType] = useState<ActivityType>(
    initialActivity?.activity_type || "practice",
  );
  const [feedbackPolicy, setFeedbackPolicy] = useState<FeedbackPolicy>(
    initialActivity?.feedback_policy || "immediate_with_explanation",
  );
  const [maxAttempts, setMaxAttempts] = useState(initialActivity?.max_attempts || 1);
  const [timeLimitMinutes, setTimeLimitMinutes] = useState<string>(
    initialActivity?.time_limit_minutes ? String(initialActivity.time_limit_minutes) : "",
  );
  const [availableFrom, setAvailableFrom] = useState<string>(
    isoToLocalDateTimeInput(initialActivity?.available_from),
  );
  const [availableUntil, setAvailableUntil] = useState<string>(
    isoToLocalDateTimeInput(initialActivity?.available_until),
  );
  const [masteryCriterionPercent, setMasteryCriterionPercent] = useState<string>(
    initialActivity?.mastery_criterion_percent
      ? String(initialActivity.mastery_criterion_percent)
      : "80",
  );

  // Available sections & Canonical questions
  const [availableQuestions, setAvailableQuestions] = useState<CanonicalQuestionItem[]>([]);
  const [selectedQuestionIds, setSelectedQuestionIds] = useState<string[]>(
    initialActivity?.questions?.map((q) => q.question_id) || [],
  );
  const [questionSearch, setQuestionSearch] = useState("");
  const [questionKcFilter, setQuestionKcFilter] = useState("all");
  const [questionDifficultyFilter, setQuestionDifficultyFilter] = useState("all");
  const [availableSections, setAvailableSections] = useState<CourseSectionItem[]>([]);
  const [sectionIds, setSectionIds] = useState<string[]>(
    initialActivity?.sections?.map((s) => s.section_id) || [],
  );
  const [isLoadingBank, setIsLoadingBank] = useState(false);
  const [isLoadingSections, setIsLoadingSections] = useState(false);
  const [submitMode, setSubmitMode] = useState<"draft" | "publish" | null>(null);
  const isSubmitting = submitMode !== null;
  const [formError, setFormError] = useState<string | null>(null);

  const bankKcs = useMemo(() => {
    const map = new Map<string, string>();
    for (const q of availableQuestions) {
      if (q.knowledge_component_id && q.knowledge_component_name) {
        map.set(q.knowledge_component_id, q.knowledge_component_name);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [availableQuestions]);

  const filteredBankQuestions = useMemo(() => {
    const q = questionSearch.trim().toLowerCase();
    return availableQuestions.filter((item) => {
      const matchesSearch =
        !q ||
        item.question_text.toLowerCase().includes(q) ||
        item.knowledge_component_name.toLowerCase().includes(q);
      const matchesKc =
        questionKcFilter === "all" || item.knowledge_component_id === questionKcFilter;
      const diffLevel = getDifficultyMeta(item.difficulty).level;
      const matchesDiff =
        questionDifficultyFilter === "all" || diffLevel === questionDifficultyFilter;
      return matchesSearch && matchesKc && matchesDiff;
    });
  }, [availableQuestions, questionSearch, questionKcFilter, questionDifficultyFilter]);

  const selectedTopicsCount = useMemo(() => {
    const set = new Set<string>();
    for (const id of selectedQuestionIds) {
      const q = availableQuestions.find((item) => item.id === id);
      if (q?.knowledge_component_id) set.add(q.knowledge_component_id);
    }
    return set.size;
  }, [selectedQuestionIds, availableQuestions]);

  const handleSelectAllFiltered = () => {
    setSelectedQuestionIds((prev) => {
      const next = new Set(prev);
      for (const q of filteredBankQuestions) next.add(q.id);
      return Array.from(next);
    });
  };

  // Load canonical questions and course sections
  useEffect(() => {
    if (!courseId) return;
    async function loadBankAndSections() {
      setIsLoadingBank(true);
      setIsLoadingSections(true);
      try {
        const [questions, sections] = await Promise.all([
          contentGenerationApi.getCanonicalQuestions(courseId),
          learningApi.getCourseSections(courseId).catch(() => []),
        ]);
        setAvailableQuestions(questions);
        setAvailableSections(sections);
        if (!isEditMode) {
          if (sections.length > 0) {
            setSectionIds(sections.map((s) => s.id));
          } else {
            setSectionIds([]);
          }
        }
      } catch (err) {
        console.error("Error loading canonical questions bank and sections:", err);
      } finally {
        setIsLoadingBank(false);
        setIsLoadingSections(false);
      }
    }
    loadBankAndSections();
  }, [courseId, isEditMode]);


  const toggleQuestionSelection = (qId: string) => {
    setSelectedQuestionIds((prev) =>
      prev.includes(qId) ? prev.filter((id) => id !== qId) : [...prev, qId]
    );
  };

  const submitActivity = async (publishNow: boolean) => {
    setFormError(null);

    if (!title.trim()) {
      setFormError("Debes especificar un título para el cuestionario.");
      return;
    }
    if (selectedQuestionIds.length === 0) {
      setFormError("Debes seleccionar al menos una pregunta del banco del curso.");
      return;
    }
    if (sectionIds.length === 0) {
      setFormError("Debes asignar al menos una sección destinataria.");
      return;
    }

    const parsedTimeLimit = timeLimitMinutes.trim()
      ? Number.parseInt(timeLimitMinutes, 10)
      : null;
    const parsedFromIso = localDateTimeToIso(availableFrom);
    const parsedUntilIso = localDateTimeToIso(availableUntil);
    const parsedCriterion =
      activityType === "relearning"
        ? Number.parseFloat(masteryCriterionPercent || "80")
        : null;

    const validation = teacherActivityConfigSchema.safeParse({
      title: title.trim(),
      activity_type: activityType,
      feedback_policy: feedbackPolicy,
      max_attempts: maxAttempts,
      time_limit_minutes:
        parsedTimeLimit !== null && Number.isFinite(parsedTimeLimit)
          ? parsedTimeLimit
          : parsedTimeLimit,
      available_from: parsedFromIso,
      available_until: parsedUntilIso,
      mastery_criterion_percent:
        parsedCriterion !== null && Number.isFinite(parsedCriterion)
          ? parsedCriterion
          : parsedCriterion,
    });

    if (!validation.success) {
      setFormError(
        validation.error.issues[0]?.message ||
          "Revisa los parámetros de configuración de la actividad.",
      );
      return;
    }

    setSubmitMode(publishNow ? "publish" : "draft");
    try {
      const payload: ActivityCreatePayload = {
        title: validation.data.title,
        description: description.trim() || null,
        course_id: courseId,
        section_ids: sectionIds,
        question_ids: selectedQuestionIds,
        activity_type: validation.data.activity_type,
        feedback_policy: validation.data.feedback_policy,
        max_attempts: validation.data.max_attempts,
        time_limit_minutes: validation.data.time_limit_minutes ?? null,
        available_from: validation.data.available_from ?? null,
        available_until: validation.data.available_until ?? null,
        mastery_criterion_percent:
          activityType === "relearning"
            ? validation.data.mastery_criterion_percent ?? 80
            : null,
      };

      const saved = initialActivity
        ? await learningApi.updateActivity(initialActivity.id, payload)
        : await learningApi.createActivity(payload);

      if (publishNow && saved.status === "draft") {
        try {
          await learningApi.publishActivity(saved.id);
          onSuccess(true);
        } catch (pubErr: unknown) {
          const msg =
            pubErr instanceof Error
              ? pubErr.message
              : "No se pudo publicar automáticamente.";
          onSuccess(
            false,
            `El cuestionario se guardó en borrador, pero no se pudo publicar: ${msg}`
          );
        }
      } else {
        onSuccess(false);
      }
    } catch (err: unknown) {
      setFormError(
        err instanceof Error
          ? err.message
          : "Error al crear la actividad educativa."
      );
    } finally {
      setSubmitMode(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitActivity(false);
  };

  return (
    <AccessibleModal
      isOpen
      onClose={onClose}
      labelledBy="create-activity-dialog-title"
      closeDisabled={isSubmitting}
      backdropClassName="bg-slate-950/50"
      panelClassName="rounded-3xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden"
    >
        {/* Modal Header */}
        <div className="px-6 py-5 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h2 id="create-activity-dialog-title" className="text-lg font-bold text-slate-900">
              {isEditMode ? "Editar borrador de cuestionario" : "Crear nuevo cuestionario"}
            </h2>
            <p className="text-xs text-slate-500">
              Selecciona el propósito evaluativo, las preguntas aprobadas del banco y las secciones destinatarias.
            </p>
          </div>
          <button
            type="button"
            aria-label="Cerrar modal de cuestionario"
            onClick={onClose}
            className="h-8 w-8 rounded-full hover:bg-slate-100 text-slate-600 hover:text-slate-900 flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto overscroll-contain p-6 space-y-6">
          {formError && (
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {/* Title & Course */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700" htmlFor="activity-title">Título de la actividad *</label>
              <input id="activity-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ej. Concepto central de la actividad"
                className="w-full text-xs h-10 px-3.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-600/30 text-slate-900"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700" htmlFor="activity-course">Curso *</label>
              <select id="activity-course"
                value={courseId}
                disabled={isEditMode}
                onChange={(e) => setCourseId(e.target.value)}
                className="w-full text-xs h-10 px-3.5 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/30 text-slate-900 font-medium disabled:bg-slate-100"
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Experimental / Pedagogical Purpose Selector */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700" htmlFor="activity-purpose">
              Propósito y tipo de evaluación *
            </label>
            <select id="activity-purpose"
              value={activityType}
              onChange={(e) => {
                const nextType = e.target.value as ActivityType;
                setActivityType(nextType);
                if (nextType === "relearning" && maxAttempts < 5) {
                  setMaxAttempts(10);
                }
              }}
              className="w-full text-xs h-10 px-3.5 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/30 text-slate-900 font-medium"
            >
              {EXPERIMENTAL_ACTIVITY_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
              {!EXPERIMENTAL_ACTIVITY_TYPE_OPTIONS.some(
                (o) => o.value === activityType,
              ) && (
                <option value={activityType}>
                  {mapActivityTypeMeta(activityType).label}
                </option>
              )}
            </select>
            <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
              {mapActivityTypeMeta(activityType).description}
            </p>
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700" htmlFor="activity-description">Instrucciones para el estudiante (opcional)</label>
            <textarea id="activity-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Lee atentamente cada reactivo antes de marcar tu respuesta..."
              rows={2}
              className="w-full text-xs p-3.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-600/30 text-slate-900"
            />
          </div>

          {/* Collapsible Advanced Options (dates, timer, attempts, feedback policy) */}
          <details
            open={
              isEditMode ||
              activityType === "relearning" ||
              feedbackPolicy === "after_deadline"
            }
            className="group rounded-2xl border border-slate-200 bg-slate-50/70 p-4"
          >
            <summary className="cursor-pointer list-none flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary rounded-lg">
              <span>Opciones avanzadas (fechas, tiempo límite y retroalimentación)</span>
              <ChevronDown
                className="w-4 h-4 text-slate-600 nexo-chevron group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>

            <div className="mt-4 pt-4 border-t border-slate-200/80 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700" htmlFor="activity-feedback">Política de retroalimentación</label>
                  <select id="activity-feedback"
                    value={feedbackPolicy}
                    onChange={(e) => setFeedbackPolicy(e.target.value as FeedbackPolicy)}
                    className="w-full text-xs h-10 px-3.5 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/30 text-slate-900 font-medium"
                  >
                    <option value="immediate_with_explanation">Inmediata (pregunta a pregunta)</option>
                    <option value="upon_completion">Al completar el intento</option>
                    <option value="after_deadline">Después de la fecha límite (evaluaciones programadas)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700" htmlFor="activity-attempts">Límite de intentos</label>
                  <select id="activity-attempts"
                    value={maxAttempts}
                    onChange={(e) => setMaxAttempts(Number(e.target.value))}
                    className="w-full text-xs h-10 px-3.5 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/30 text-slate-900 font-medium"
                  >
                    {[1, 2, 3, 5, 10, 15, 20].map((val) => (
                      <option key={val} value={val}>
                        {val} {val === 1 ? "intento" : "intentos"}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700" htmlFor="activity-time-limit">Tiempo límite (minutos)</label>
                  <input
                    id="activity-time-limit"
                    type="number"
                    min={1}
                    max={180}
                    value={timeLimitMinutes}
                    onChange={(e) => setTimeLimitMinutes(e.target.value)}
                    placeholder="Sin límite"
                    className="w-full text-xs h-10 px-3.5 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/30 text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700" htmlFor="activity-available-from">
                    Disponible desde (opcional)
                  </label>
                  <input
                    id="activity-available-from"
                    type="datetime-local"
                    value={availableFrom}
                    onChange={(e) => setAvailableFrom(e.target.value)}
                    className="w-full text-xs h-10 px-3.5 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/30 text-slate-900"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700" htmlFor="activity-available-until">
                    Disponible hasta {feedbackPolicy === "after_deadline" ? "*" : "(opcional)"}
                  </label>
                  <input
                    id="activity-available-until"
                    type="datetime-local"
                    value={availableUntil}
                    onChange={(e) => setAvailableUntil(e.target.value)}
                    required={feedbackPolicy === "after_deadline"}
                    className="w-full text-xs h-10 px-3.5 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/30 text-slate-900"
                  />
                </div>
              </div>

              {activityType === "relearning" && (
                <div className="space-y-1.5 max-w-xs">
                  <label className="text-xs font-semibold text-slate-700" htmlFor="activity-mastery-criterion">
                    Criterio de dominio para reaprendizaje (%)
                  </label>
                  <input
                    id="activity-mastery-criterion"
                    type="number"
                    min={50}
                    max={100}
                    step={1}
                    value={masteryCriterionPercent}
                    onChange={(e) => setMasteryCriterionPercent(e.target.value)}
                    className="w-full text-xs h-10 px-3.5 rounded-xl border border-emerald-300 bg-emerald-50/40 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 text-slate-900 font-semibold"
                  />
                  <p className="text-[11px] text-slate-500">
                    Por defecto 80 % de aciertos para consolidar el reaprendizaje.
                  </p>
                </div>
              )}
            </div>
          </details>

          {/* Target Sections */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-700">Secciones destinatarias *</p>
            {isLoadingSections ? (
              <div className="p-3 text-center text-xs text-slate-600">
                <RotateCw className="w-3.5 h-3.5 animate-spin mx-auto text-teal-600 mb-1" />
                Cargando secciones...
              </div>
            ) : availableSections.length === 0 ? (
              <p className="text-xs text-slate-600 border border-dashed rounded-xl p-3 text-center">
                No hay secciones registradas para este curso.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {availableSections.map((sec) => {
                  const isChecked = sectionIds.includes(sec.id);
                  return (
                    <label
                      key={sec.id}
                      className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-medium cursor-pointer transition-all ${
                        isChecked
                          ? "bg-teal-50 border-teal-600 text-teal-900 ring-1 ring-teal-600/30"
                          : "bg-white border-slate-200 text-slate-600 hover:border-slate-300"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => {
                          setSectionIds((prev) =>
                            prev.includes(sec.id)
                              ? prev.filter((id) => id !== sec.id)
                              : [...prev, sec.id]
                          );
                        }}
                        className="rounded text-teal-600 focus:ring-teal-500 border-slate-300"
                      />
                      <span>{sec.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* Questions selection from Approved Bank with KC & Difficulty filters */}
          <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-slate-900">
                  Banco de preguntas aprobadas
                </p>
                <p className="text-[11px] text-slate-500">
                  Solo se muestran preguntas aprobadas del banco del curso.
                </p>
              </div>
              <span className="inline-flex items-center rounded-full bg-teal-50 border border-teal-200 px-3 py-1 text-[11px] font-bold text-nexo-primary tabular-nums">
                {selectedQuestionIds.length} preguntas seleccionadas · {selectedTopicsCount} tema(s)
              </span>
            </div>

            {availableQuestions.length > 0 && (
              <div className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="relative">
                    <Search
                      className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      aria-label="Buscar pregunta en el banco"
                      value={questionSearch}
                      onChange={(e) => setQuestionSearch(e.target.value)}
                      placeholder="Buscar pregunta…"
                      className="w-full h-9 pl-8 pr-3 text-xs bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
                    />
                  </div>

                  <select
                    aria-label="Filtrar preguntas por tema"
                    value={questionKcFilter}
                    onChange={(e) => setQuestionKcFilter(e.target.value)}
                    className="h-9 px-3 text-xs font-medium bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
                  >
                    <option value="all">Todos los temas (KC)</option>
                    {bankKcs.map((kc) => (
                      <option key={kc.id} value={kc.id}>
                        {kc.name}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="Filtrar preguntas por dificultad"
                    value={questionDifficultyFilter}
                    onChange={(e) => setQuestionDifficultyFilter(e.target.value)}
                    className="h-9 px-3 text-xs font-medium bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
                  >
                    <option value="all">Todas las dificultades</option>
                    <option value="basic">Básica</option>
                    <option value="intermediate">Intermedia</option>
                    <option value="advanced">Avanzada</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-600 tabular-nums">
                    Mostrando {filteredBankQuestions.length} de {availableQuestions.length}
                  </span>
                  <div className="flex items-center gap-3">
                    {filteredBankQuestions.length > 0 && (
                      <button
                        type="button"
                        onClick={handleSelectAllFiltered}
                        className="font-semibold text-nexo-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary rounded"
                      >
                        Seleccionar todas del tema
                      </button>
                    )}
                    {selectedQuestionIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedQuestionIds([])}
                        className="font-semibold text-slate-600 hover:text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary rounded"
                      >
                        Limpiar selección
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {isLoadingBank ? (
              <div className="p-6 text-center text-xs text-slate-600">
                <RotateCw className="w-4 h-4 animate-spin mx-auto text-teal-600 mb-1" aria-hidden="true" />
                Cargando banco aprobado…
              </div>
            ) : availableQuestions.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-600 border border-dashed rounded-2xl bg-white">
                No hay preguntas aprobadas en este curso. Visita Preguntas para aprobar borradores.
              </div>
            ) : filteredBankQuestions.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-600 border border-dashed rounded-2xl bg-white">
                Ninguna pregunta coincide con los filtros actuales.
              </div>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1 overscroll-contain">
                {filteredBankQuestions.map((q) => {
                  const isChecked = selectedQuestionIds.includes(q.id);
                  const diffMeta = getDifficultyMeta(q.difficulty);
                  return (
                    <label
                      key={q.id}
                      className={`p-3 rounded-2xl border text-xs cursor-pointer transition-[border-color,background-color] duration-150 flex items-start gap-3 ${
                        isChecked
                          ? "border-nexo-primary bg-teal-50/50 ring-1 ring-nexo-primary/30"
                          : "border-slate-200 hover:border-slate-300 bg-white"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleQuestionSelection(q.id)}
                        className="mt-1 h-4 w-4 rounded accent-nexo-primary focus:ring-teal-500 border-slate-300 shrink-0"
                      />
                      <div className="flex-1 space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="lavender" className="text-[10px] normal-case tracking-normal font-semibold">
                            {q.knowledge_component_name}
                          </Badge>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${diffMeta.badgeClassName}`}
                          >
                            {diffMeta.label} · {q.difficulty.toFixed(2)}
                          </span>
                        </div>
                        <p className="font-semibold text-slate-900 leading-snug">
                          {q.question_text}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </form>

        {/* Modal Footer */}
        <div className="px-6 py-4 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2.5">
          <Button
            type="button"
            variant="outline"
            disabled={isSubmitting}
            onClick={onClose}
            className="rounded-xl text-xs min-h-[40px]"
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => void submitActivity(false)}
            disabled={isSubmitting}
            className="rounded-xl text-xs font-semibold border-slate-300 text-slate-800 hover:bg-slate-100 min-h-[40px]"
          >
            {submitMode === "draft" ? "Guardando…" : "Guardar borrador"}
          </Button>
          <Button
            type="button"
            onClick={() => void submitActivity(true)}
            disabled={isSubmitting}
            className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs font-semibold px-5 min-h-[40px] shadow-xs"
          >
            {submitMode === "publish"
              ? "Publicando…"
              : isEditMode
                ? "Guardar y publicar"
                : "Crear y publicar"}
          </Button>
        </div>
    </AccessibleModal>
  );
}

// ----------------------------------------------------------------------------
// Activity Analytical Results Modal Component (M4.4 Teacher View)
// ----------------------------------------------------------------------------

function ActivityResultsModal({
  data,
  onClose,
}: {
  data: ActivityResultsResponse;
  onClose: () => void;
}) {
  const [activeTab, setActiveTab] = useState<"kc" | "questions" | "sections" | "students">("kc");

  return (
    <AccessibleModal
      isOpen
      onClose={onClose}
      labelledBy="activity-results-dialog-title"
      backdropClassName="bg-slate-950/50"
      panelClassName="rounded-3xl max-w-4xl w-full max-h-[92vh] flex flex-col"
    >
        {/* Modal Header */}
        <div className="px-6 py-5 border-b border-slate-100 flex items-center justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="text-[10px] bg-teal-50 text-teal-800 border-teal-200">
                {data.course_name}
              </Badge>
              <Badge
                variant="outline"
                className={`text-[10px] font-semibold ${mapActivityTypeMeta(data.activity_type).badgeClassName}`}
              >
                {mapActivityTypeMeta(data.activity_type).label}
              </Badge>
              <h2 id="activity-results-dialog-title" className="text-lg font-bold text-slate-900">
                {data.activity_title}
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Resultados observados en el historial de interacciones inmutables.
            </p>
          </div>
          <button
            type="button"
            aria-label="Cerrar resultados de actividad"
            onClick={onClose}
            className="h-8 w-8 rounded-full hover:bg-slate-100 text-slate-600 hover:text-slate-900 flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <SampleRigorBanner
            sample={data}
            contextLabel="Alcance muestral de esta actividad"
            compact
          />

          {/* Top KPI Metrics Row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <Card className="rounded-2xl border-slate-200/80 p-4 shadow-xs bg-slate-50/50 space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-600">PARTICIPACIÓN</p>
              <p className="text-2xl font-extrabold text-slate-900">{data.participation_rate}%</p>
              <p className="text-[11px] text-slate-500">
                {data.completed_attempts} de {data.total_enrolled} alumnos
              </p>
            </Card>

            <Card className="rounded-2xl border-slate-200/80 p-4 shadow-xs bg-slate-50/50 space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-600">PUNTAJE PROMEDIO</p>
              <p className="text-2xl font-extrabold text-teal-800">
                {data.completed_attempts > 0
                  ? `${data.average_score.toFixed(1)}/100`
                  : "Sin evidencia aún"}
              </p>
              <p className="text-[11px] text-emerald-700 font-semibold">Calificación observada</p>
            </Card>

            <Card className="rounded-2xl border-slate-200/80 p-4 shadow-xs bg-slate-50/50 space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-600">TOTAL INTENTOS</p>
              <p className="text-2xl font-extrabold text-slate-900">{data.total_attempts}</p>
              <p className="text-[11px] text-slate-500">{data.completed_attempts} finalizados</p>
            </Card>

            <Card className="rounded-2xl border-slate-200/80 p-4 shadow-xs bg-slate-50/50 space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-600">KNOWLEDGE COMPONENTS</p>
              <p className="text-2xl font-extrabold text-purple-800">{data.kc_breakdown.length}</p>
              <p className="text-[11px] text-slate-500">Conceptos modelados</p>
            </Card>
          </div>

          {/* Navigation Sub-Tabs */}
          <div className="flex overflow-x-auto border-b border-slate-200 gap-6 text-xs font-semibold">
            <button
              type="button"
              aria-pressed={activeTab === "kc"}
              onClick={() => setActiveTab("kc")}
              className={`pb-2.5 whitespace-nowrap transition-colors border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                activeTab === "kc"
                  ? "border-teal-700 text-teal-800"
                  : "border-transparent text-slate-600 hover:text-slate-900"
              }`}
            >
              Dominio por Knowledge Component
            </button>
            <button
              type="button"
              aria-pressed={activeTab === "questions"}
              onClick={() => setActiveTab("questions")}
              className={`pb-2.5 whitespace-nowrap transition-colors border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                activeTab === "questions"
                  ? "border-teal-700 text-teal-800"
                  : "border-transparent text-slate-600 hover:text-slate-900"
              }`}
            >
              Rendimiento por Reactivo
            </button>
            <button
              type="button"
              aria-pressed={activeTab === "sections"}
              onClick={() => setActiveTab("sections")}
              className={`pb-2.5 whitespace-nowrap transition-colors border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                activeTab === "sections"
                  ? "border-teal-700 text-teal-800"
                  : "border-transparent text-slate-600 hover:text-slate-900"
              }`}
            >
              Desglose por Sección
            </button>
            <button
              type="button"
              aria-pressed={activeTab === "students"}
              onClick={() => setActiveTab("students")}
              className={`pb-2.5 whitespace-nowrap transition-colors border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                activeTab === "students"
                  ? "border-teal-700 text-teal-800"
                  : "border-transparent text-slate-600 hover:text-slate-900"
              }`}
            >
              Intentos de Estudiantes ({data.student_attempts.length})
            </button>
          </div>

          {/* Tab 1: Knowledge Components Breakdown */}
          {activeTab === "kc" && (
            <div className="space-y-3">
              {data.kc_breakdown.map((kc) => (
                <div key={kc.knowledge_component_id} className="p-4 rounded-2xl border border-slate-200 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-900">{kc.knowledge_component_name}</span>
                    <span className="font-extrabold text-teal-800">
                      {kc.total_answers > 0 ? `${kc.mastery_rate}% acierto` : "Sin respuestas aún"}
                    </span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                    <div
                      className="bg-teal-700 h-2 rounded-full transition-all duration-500"
                      style={{ width: `${kc.total_answers > 0 ? kc.mastery_rate : 0}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>
                      {kc.correct_answers} respuestas correctas de {kc.total_answers} respuestas registradas
                    </span>
                    <SampleRigorCompactBadge sample={kc} />
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Tab 2: Question Accuracy Breakdown */}
          {activeTab === "questions" && (
            <div className="space-y-2.5">
              {data.questions_breakdown.map((q) => {
                const derivedErrorRate =
                  typeof q.error_rate === "number"
                    ? q.error_rate
                    : q.total_answers > 0
                      ? Number(
                          (((q.total_answers - q.correct_answers) / q.total_answers) * 100).toFixed(1)
                        )
                      : null;

                return (
                  <div key={q.question_id} className="p-4 rounded-2xl border border-slate-200 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-500">Pregunta {q.order_index}</span>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="text-[10px] bg-slate-50 text-slate-700">
                          {q.knowledge_component_name}
                        </Badge>
                        {derivedErrorRate !== null && (
                          <Badge variant="warning" className="text-[10px]">
                            {formatObservedMetric(derivedErrorRate)} error
                          </Badge>
                        )}
                      </div>
                    </div>
                    <p className="font-semibold text-slate-900">{q.question_text}</p>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1">
                      <span>
                        {q.correct_answers} correctas de {q.total_answers} respuestas (
                        {q.total_answers > 0 ? `${q.accuracy_rate}% de precisión` : "Sin respuestas"})
                      </span>
                      <SampleRigorCompactBadge sample={q} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Tab 3: Sections Breakdown */}
          {activeTab === "sections" && (
            <div className="space-y-3">
              {data.sections_breakdown.map((sec) => (
                <div key={sec.section_id} className="p-4 rounded-2xl border border-slate-200 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-900">{sec.section_name}</span>
                    <span className="font-bold text-teal-800">
                      {sec.completed_attempts > 0
                        ? `Promedio: ${sec.average_score.toFixed(1)}/100`
                        : "Sin intentos cerrados"}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>
                      {sec.participating_students} estudiantes evaluados de {sec.enrolled_count} matriculados ({sec.completed_attempts} intentos completados)
                    </span>
                    <SampleRigorCompactBadge sample={sec} />
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Tab 4: Student Attempts Table */}
          {activeTab === "students" && (
            <div className="border border-slate-200 rounded-2xl overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[540px]">
                <thead>
                  <tr className="bg-slate-50/70 border-b border-slate-200 text-slate-600 uppercase text-[10px] font-bold">
                    <th className="py-3 px-4">CÓDIGO</th>
                    <th className="py-3 px-4">ESTUDIANTE</th>
                    <th className="py-3 px-4">SECCIÓN</th>
                    <th className="py-3 px-4">PUNTAJE</th>
                    <th className="py-3 px-4">ESTADO</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.student_attempts.map((att) => (
                    <tr key={att.attempt_id}>
                      <td className="py-3 px-4 font-mono font-medium text-slate-500">{att.student_code || "—"}</td>
                      <td className="py-3 px-4 font-semibold text-slate-900">{att.student_name}</td>
                      <td className="py-3 px-4 text-slate-600">{att.section_name}</td>
                      <td className="py-3 px-4 font-bold text-slate-900">
                        {att.score !== null ? `${att.score.toFixed(1)}/100` : "—"}
                      </td>
                      <td className="py-3 px-4">
                        <Badge variant="outline" className="text-[10px] capitalize">
                          {att.status === "completed" ? "Completado" : "En curso"}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-end">
          <Button type="button" onClick={onClose} className="rounded-xl text-xs bg-nexo-primary hover:bg-nexo-primary-hover text-white font-semibold">
            Cerrar analítica
          </Button>
        </div>
    </AccessibleModal>
  );
}

export default function TeacherActivitiesPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-6 pb-12 animate-pulse">
          <div className="h-14 bg-slate-100 rounded-2xl" />
          <div className="h-10 w-56 bg-slate-100 rounded-xl" />
          <div className="h-64 bg-slate-100 rounded-3xl" />
        </div>
      }
    >
      <TeacherActivitiesWorkspace />
    </Suspense>
  );
}
