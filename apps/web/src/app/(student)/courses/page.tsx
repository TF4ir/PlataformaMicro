"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Clock,
  Info,
  Loader2,
  RefreshCw,
  Search,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  extractErrorMessage,
  learningApi,
  type StudentActivityListItem,
  type StudentCourseItem,
} from "@/lib/api/learning";
import {
  listStudentCatalogMicrocontents,
  type StudentCatalogMicrocontentItem,
} from "@/lib/api/microcontents";
import { useStudentReviewAnnouncements } from "@/components/student/review-announcements-provider";
import { formatDurationMinutes } from "@/lib/student-plan";
import {
  buildCatalogLearnUrl,
  buildCatalogQuizUrl,
  buildQuizResultsUrl,
  filterStudentCatalogItems,
  type CatalogActivityStatusFilter,
} from "@/lib/student-flow";

type CatalogTab = "quizzes" | "microcontents";

export default function CoursesPage() {
  const { isControlGroup } = useStudentReviewAnnouncements();
  const [activeCatalogTab, setActiveCatalogTab] =
    useState<CatalogTab>("quizzes");
  const [selectedCourseKey, setSelectedCourseKey] = useState<string>("all");
  const [selectedKcFilter, setSelectedKcFilter] = useState<string>("all");
  const [activityStatusFilter, setActivityStatusFilter] =
    useState<CatalogActivityStatusFilter>("todos");
  const [searchTerm, setSearchTerm] = useState<string>("");

  const [activities, setActivities] = useState<StudentActivityListItem[]>([]);
  const [loadingActivities, setLoadingActivities] = useState<boolean>(true);
  const [courses, setCourses] = useState<StudentCourseItem[]>([]);
  const [loadingCourses, setLoadingCourses] = useState<boolean>(true);
  const [catalogMicrocontents, setCatalogMicrocontents] = useState<
    StudentCatalogMicrocontentItem[]
  >([]);
  const [loadingCatalogMicros, setLoadingCatalogMicros] =
    useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      setLoadError(null);
      setLoadingActivities(true);
      setLoadingCourses(true);
      setLoadingCatalogMicros(true);

      const [actsResult, crsResult, microsResult] = await Promise.allSettled([
        learningApi.listStudentActivities(),
        learningApi.listStudentCourses(),
        listStudentCatalogMicrocontents(),
      ]);

      if (actsResult.status === "fulfilled") {
        setActivities(actsResult.value);
      } else {
        setLoadError(
          extractErrorMessage(
            actsResult.reason,
            "No pudimos cargar todas las actividades del catálogo."
          )
        );
      }

      if (crsResult.status === "fulfilled") {
        setCourses(crsResult.value);
      } else if (actsResult.status === "fulfilled") {
        setLoadError(
          extractErrorMessage(
            crsResult.reason,
            "No pudimos cargar todos tus cursos matriculados."
          )
        );
      }

      if (microsResult.status === "fulfilled") {
        setCatalogMicrocontents(microsResult.value);
      } else if (
        actsResult.status === "fulfilled" &&
        crsResult.status === "fulfilled"
      ) {
        setLoadError(
          extractErrorMessage(
            microsResult.reason,
            "No pudimos cargar las microlecciones del catálogo."
          )
        );
      }
    } catch (err) {
      setLoadError(
        extractErrorMessage(err, "Error al cargar el catálogo de cursos.")
      );
    } finally {
      setLoadingActivities(false);
      setLoadingCourses(false);
      setLoadingCatalogMicros(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Deduplicate enrolled course pills so multi-section courses don't duplicate
  const courseFilterOptions = useMemo(() => {
    const seen = new Set<string>();
    const options: Array<{ key: string; label: string; section?: string }> = [];

    for (const c of courses) {
      const key = (c.course_name || c.course_id).trim();
      const norm = key.toLowerCase();
      if (!key || seen.has(norm)) continue;
      seen.add(norm);
      options.push({ key, label: c.course_name, section: c.section_name });
    }

    if (options.length === 0) {
      for (const act of activities) {
        const key = (act.course_name || "").trim();
        const norm = key.toLowerCase();
        if (!key || seen.has(norm)) continue;
        seen.add(norm);
        options.push({ key, label: key });
      }
      for (const mc of catalogMicrocontents) {
        const key = (mc.course_name || "").trim();
        const norm = key.toLowerCase();
        if (!key || seen.has(norm)) continue;
        seen.add(norm);
        options.push({ key, label: key });
      }
    }

    return options;
  }, [courses, activities, catalogMicrocontents]);

  const { filteredActivities, filteredMicrocontents, availableKcNames } =
    useMemo(
      () =>
        filterStudentCatalogItems({
          activities,
          microcontents: catalogMicrocontents,
          selectedCourseKey,
          selectedKcName: selectedKcFilter,
          activityStatusFilter,
          searchTerm,
        }),
      [
        activities,
        catalogMicrocontents,
        selectedCourseKey,
        selectedKcFilter,
        activityStatusFilter,
        searchTerm,
      ]
    );

  const handleSelectCourse = (courseKey: string) => {
    setSelectedCourseKey(courseKey);
    setSelectedKcFilter("all");
  };

  return (
    <div className="space-y-6 pb-12 max-w-6xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Mis cursos
          </h1>
          <p className="text-slate-600 text-sm">
            Explora lecturas y cuestionarios de tus cursos a tu ritmo.
          </p>
        </div>

        <Button
          asChild
          variant="outline"
          size="sm"
          className="rounded-xl text-xs gap-1 min-h-[40px]"
        >
          <Link href="/dashboard">
            Mi plan de estudio
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </Button>
      </div>

      <details className="group text-xs text-slate-600 rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
        <summary className="cursor-pointer list-none inline-flex items-center gap-1.5 font-semibold text-teal-800 hover:text-teal-950 select-none">
          <Info className="w-3.5 h-3.5" aria-hidden="true" />
          <span>¿Cómo funciona el catálogo?</span>
          <ChevronDown
            className="w-3.5 h-3.5 text-teal-700 nexo-chevron group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <p className="mt-2 text-slate-600 leading-relaxed">
          Exploración voluntaria del catálogo escolar sin alterar tu plan.
          {!isControlGroup && (
            <>
              {" "}
              Tus repasos personalizados y en curso siguen disponibles en{" "}
              <Link
                href="/recommendations"
                className="font-semibold text-teal-700 underline hover:text-teal-900"
              >
                Mis repasos sugeridos
              </Link>
              .
            </>
          )}
        </p>
      </details>

      {loadError && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <AlertCircle
              className="w-4 h-4 text-amber-600 flex-shrink-0"
              aria-hidden="true"
            />
            <span>{loadError}</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void loadData()}
            className="rounded-lg text-xs gap-1.5 bg-white"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Reintentar
          </Button>
        </div>
      )}

      {/* Unified Course Selector & Search */}
      <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 sm:p-4 shadow-2xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
            <button
              type="button"
              aria-pressed={selectedCourseKey === "all"}
              onClick={() => handleSelectCourse("all")}
              className={cn(
                "whitespace-nowrap rounded-full px-3.5 min-h-[38px] text-xs font-semibold border transition-[background-color,color,border-color,transform] duration-150 active:scale-[0.97] touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary",
                selectedCourseKey === "all"
                  ? "bg-nexo-primary text-white border-nexo-primary"
                  : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-900"
              )}
            >
              Todos mis cursos
            </button>
            {courseFilterOptions.map((c) => {
              const isSelected =
                selectedCourseKey.toLowerCase() === c.key.toLowerCase();
              return (
                <button
                  key={c.key}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleSelectCourse(c.key)}
                  className={cn(
                    "whitespace-nowrap rounded-full px-3.5 min-h-[38px] text-xs font-semibold border transition-[background-color,color,border-color,transform] duration-150 active:scale-[0.97] touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary",
                    isSelected
                      ? "bg-nexo-primary text-white border-nexo-primary"
                      : "bg-white text-slate-700 border-slate-200 hover:border-teal-300 hover:bg-teal-50/40"
                  )}
                >
                  {c.label}
                  {c.section ? (
                    <span
                      className={cn(
                        "ml-1.5 text-[10px] font-medium",
                        isSelected ? "text-white/85" : "text-slate-500"
                      )}
                    >
                      · {c.section}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="relative w-full md:w-72 shrink-0">
            <Search
              className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              aria-label="Buscar por título o tema en mis cursos"
              placeholder="Buscar por título o tema…"
              className="w-full h-10 pl-9 pr-3 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-nexo-ring focus:border-nexo-primary text-slate-800"
            />
          </div>
        </div>

        {/* Segmented Content Switch + Contextual Filter */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="grid grid-cols-2 sm:inline-flex gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200/80">
            <button
              type="button"
              aria-pressed={activeCatalogTab === "quizzes"}
              onClick={() => setActiveCatalogTab("quizzes")}
              className={cn(
                "px-3.5 py-2 text-xs font-semibold rounded-lg min-h-[38px] inline-flex items-center justify-center gap-2 transition-[background-color,color,box-shadow,transform] duration-150 active:scale-[0.98] touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary",
                activeCatalogTab === "quizzes"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              )}
            >
              <ClipboardList className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Cuestionarios</span>
              <span
                className={cn(
                  "text-[10px] font-bold px-1.5 py-0.5 rounded-full tabular-nums",
                  activeCatalogTab === "quizzes"
                    ? "bg-teal-50 text-nexo-primary"
                    : "bg-slate-200/80 text-slate-600"
                )}
              >
                {filteredActivities.length}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={activeCatalogTab === "microcontents"}
              onClick={() => setActiveCatalogTab("microcontents")}
              className={cn(
                "px-3.5 py-2 text-xs font-semibold rounded-lg min-h-[38px] inline-flex items-center justify-center gap-2 transition-[background-color,color,box-shadow,transform] duration-150 active:scale-[0.98] touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary",
                activeCatalogTab === "microcontents"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              )}
            >
              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Microlecciones</span>
              <span
                className={cn(
                  "text-[10px] font-bold px-1.5 py-0.5 rounded-full tabular-nums",
                  activeCatalogTab === "microcontents"
                    ? "bg-teal-50 text-nexo-primary"
                    : "bg-slate-200/80 text-slate-600"
                )}
              >
                {filteredMicrocontents.length}
              </span>
            </button>
          </div>

          {activeCatalogTab === "quizzes" ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "todos", label: "Todos" },
                  { id: "en_curso", label: "Pendientes / En curso" },
                  { id: "completados", label: "Completados" },
                ] as const
              ).map((item) => {
                const isSelected = activityStatusFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setActivityStatusFilter(item.id)}
                    className={cn(
                      "rounded-full px-3 min-h-[34px] text-[11px] font-semibold border transition-[background-color,color,border-color,transform] duration-150 active:scale-[0.97] touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary",
                      isSelected
                        ? "bg-nexo-primary text-white border-nexo-primary"
                        : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <select
              aria-label="Filtrar por tema"
              value={selectedKcFilter}
              onChange={(e) => setSelectedKcFilter(e.target.value)}
              className="h-9 px-3 text-xs font-semibold bg-white border border-slate-200 rounded-xl text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-nexo-ring w-full sm:w-auto min-w-[200px]"
            >
              <option value="all">Todos los temas (KC)</option>
              {availableKcNames.map((kc) => (
                <option key={kc} value={kc}>
                  {kc}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Tab Content: Quizzes */}
      {activeCatalogTab === "quizzes" && (
        <section className="space-y-4" aria-label="Cuestionarios disponibles">
          {loadingActivities ? (
            <div className="p-8 rounded-2xl border border-slate-200/80 bg-white flex items-center justify-center gap-3 text-slate-500 text-xs">
              <Loader2
                className="w-4 h-4 animate-spin text-teal-700"
                aria-hidden="true"
              />
              Cargando cuestionarios de tu sección...
            </div>
          ) : filteredActivities.length === 0 ? (
            <Card className="p-8 rounded-3xl border-slate-200/80 text-center space-y-2 bg-slate-50/50">
              <ClipboardList
                className="w-8 h-8 text-slate-500 mx-auto"
                aria-hidden="true"
              />
              <h2 className="text-sm font-bold text-slate-800">
                No hay cuestionarios para este filtro
              </h2>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Prueba con otro curso o revisa la pestaña de Microlecciones para seguir practicando.
              </p>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredActivities.map((act) => {
                const isCompleted = act.latest_attempt_status === "completed";
                const isInProgress = act.latest_attempt_status === "in_progress";

                return (
                  <Card
                    key={act.activity_id}
                    className="nexo-interactive-card rounded-2xl border-slate-200/80 p-5 shadow-2xs hover:border-teal-300 hover:shadow-xs flex flex-col justify-between gap-4 bg-white"
                  >
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Badge
                          variant="outline"
                          className="text-[10px] text-teal-800 bg-teal-50 border-teal-200 font-semibold"
                        >
                          {act.course_name}
                        </Badge>

                        {isCompleted ? (
                          <Badge variant="success" className="text-[10px]">
                            Completado
                          </Badge>
                        ) : isInProgress ? (
                          <Badge variant="info" className="text-[10px]">
                            En curso
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="text-[10px] text-slate-600"
                          >
                            Disponible
                          </Badge>
                        )}
                      </div>

                      <div>
                        <h2 className="text-base font-bold text-slate-900 leading-snug">
                          {act.title}
                        </h2>
                        {act.description && (
                          <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                            {act.description}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <BookOpen className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                          {act.attempts_count}/{act.max_attempts} intentos
                        </span>
                        {act.time_limit_minutes && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                            {act.time_limit_minutes} min
                          </span>
                        )}
                        {act.latest_score !== null &&
                          act.latest_score !== undefined && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                              <Award className="w-3.5 h-3.5" aria-hidden="true" />
                              {Math.round(act.latest_score)}%
                            </span>
                          )}
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                      {isCompleted && act.latest_attempt_id && !act.can_attempt ? (
                        <Button
                          asChild
                          variant="outline"
                          size="sm"
                          className="w-full rounded-xl font-semibold text-xs border-teal-200 text-teal-800 hover:bg-teal-50 gap-1.5 min-h-[44px] sm:min-h-[40px]"
                        >
                          <Link
                            href={buildQuizResultsUrl(
                              act.activity_id,
                              act.latest_attempt_id
                            )}
                          >
                            Ver resultados
                            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </Link>
                        </Button>
                      ) : act.can_attempt || isInProgress ? (
                        <div className="flex items-center gap-2 w-full">
                          {isCompleted && act.latest_attempt_id && (
                            <Button
                              asChild
                              variant="ghost"
                              size="sm"
                              className="rounded-xl text-xs text-teal-800 min-h-[44px] sm:min-h-[40px]"
                            >
                              <Link
                                href={buildQuizResultsUrl(
                                  act.activity_id,
                                  act.latest_attempt_id
                                )}
                              >
                                Último
                              </Link>
                            </Button>
                          )}
                          <Button
                            asChild
                            size="sm"
                            variant="outline"
                            className="flex-1 border-teal-300 text-teal-900 hover:bg-teal-50 bg-white font-semibold rounded-xl text-xs gap-1.5 min-h-[44px] sm:min-h-[40px]"
                          >
                            <Link href={buildCatalogQuizUrl(act.activity_id)}>
                              {isInProgress
                                ? "Continuar"
                                : act.attempts_count > 0
                                  ? "Practicar"
                                  : "Iniciar"}
                              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                            </Link>
                          </Button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-500 font-medium">
                          Intentos agotados
                        </span>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Tab Content: Microcontents */}
      {activeCatalogTab === "microcontents" && (
        <section className="space-y-4" aria-label="Microlecciones disponibles">
          {loadingCatalogMicros ? (
            <div className="p-8 rounded-2xl border border-slate-200/80 bg-white flex items-center justify-center gap-3 text-slate-500 text-xs">
              <Loader2
                className="w-4 h-4 animate-spin text-teal-700"
                aria-hidden="true"
              />
              Cargando microlecciones publicadas...
            </div>
          ) : filteredMicrocontents.length === 0 ? (
            <Card className="p-8 rounded-3xl border-slate-200/80 text-center space-y-2 bg-slate-50/50">
              <BookOpen
                className="w-8 h-8 text-slate-500 mx-auto"
                aria-hidden="true"
              />
              <h2 className="text-sm font-bold text-slate-800">
                No hay microlecciones para este filtro
              </h2>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Cuando tus docentes publiquen lecturas para este tema aparecerán aquí.
              </p>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredMicrocontents.map((mc) => (
                <Card
                  key={mc.id}
                  className="nexo-interactive-card rounded-2xl border-slate-200/80 p-5 shadow-2xs hover:border-teal-300 hover:shadow-xs flex flex-col justify-between gap-4 bg-white"
                >
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge
                        variant="outline"
                        className="text-[10px] text-teal-800 bg-teal-50 border-teal-200 font-semibold"
                      >
                        {mc.course_name}
                      </Badge>
                      <span className="text-[11px] text-slate-500 inline-flex items-center gap-1 tabular-nums">
                        <Clock className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                        {formatDurationMinutes(mc.estimated_duration_seconds)}
                      </span>
                    </div>

                    <div>
                      <p className="text-[11px] font-semibold text-violet-700">
                        {mc.knowledge_component_name}
                      </p>
                      <h2 className="text-base font-bold text-slate-900 leading-snug mt-0.5">
                        {mc.title}
                      </h2>
                      {mc.unit_title && (
                        <p className="text-[11px] text-slate-500 mt-1">
                          {mc.unit_title}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100">
                    <Button
                      asChild
                      size="sm"
                      variant="outline"
                      className="w-full rounded-xl text-xs font-semibold border-teal-200 text-teal-900 hover:bg-teal-50 gap-1.5 min-h-[44px] sm:min-h-[40px]"
                    >
                      <Link href={buildCatalogLearnUrl(mc.id)}>
                        Abrir lectura
                        <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Collapsible Enrolled Courses Detail */}
      <details className="group rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-2xs">
        <summary className="cursor-pointer list-none flex items-center justify-between gap-3 text-xs font-semibold text-slate-700 py-1 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary rounded">
          <span className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-teal-700" aria-hidden="true" />
            <span>
              Ver detalle de mis cursos matriculados (
              <span className="tabular-nums">{courses.length}</span>)
            </span>
          </span>
          <ChevronDown
            className="w-4 h-4 text-slate-500 nexo-chevron group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>

        <div className="pt-4 mt-3 border-t border-slate-100">
          {loadingCourses ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-teal-700" aria-hidden="true" />
              Cargando cursos matriculados...
            </div>
          ) : courses.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-4">
              No tienes cursos matriculados en este momento.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {courses.map((course) => (
                <div
                  key={`${course.course_id}-${course.section_id}`}
                  className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge
                      variant="outline"
                      className="text-[10px] text-teal-800 bg-white border-teal-200 font-mono"
                    >
                      {course.course_code || "CURSO"}
                    </Badge>
                    <Badge variant="success" className="text-[10px]">
                      {course.section_name}
                    </Badge>
                  </div>
                  <p className="text-sm font-bold text-slate-900 leading-snug">
                    {course.course_name}
                  </p>
                  {course.description && (
                    <p className="text-[11px] text-slate-600 line-clamp-2">
                      {course.description}
                    </p>
                  )}
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-teal-800 pt-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-teal-600" aria-hidden="true" />
                    <span>Inscrito</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </details>
    </div>
  );
}
