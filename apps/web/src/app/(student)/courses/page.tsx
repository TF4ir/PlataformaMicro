"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Clock,
  Info,
  Loader2,
  RefreshCw,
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
import { formatDurationMinutes } from "@/lib/student-plan";
import {
  buildCatalogLearnUrl,
  buildCatalogQuizUrl,
  buildQuizResultsUrl,
} from "@/lib/student-flow";

export default function CoursesPage() {
  const [filter, setFilter] = useState<"todos" | "en_curso" | "completados">(
    "todos"
  );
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

  const filteredActivities = activities.filter((act) => {
    if (filter === "todos") return true;
    if (filter === "en_curso") {
      return (
        act.latest_attempt_status === "in_progress" ||
        (act.can_attempt && act.attempts_count === 0)
      );
    }
    if (filter === "completados") {
      return act.latest_attempt_status === "completed" || act.attempts_count > 0;
    }
    return true;
  });

  return (
    <div className="space-y-6 pb-12 max-w-6xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Mis cursos y contenidos
          </h1>
          <p className="text-slate-500 text-sm">
            Explora lecturas y cuestionarios disponibles sin alterar tu plan adaptativo.
          </p>
        </div>

        <Button asChild
          variant="outline"
          size="sm"
          className="rounded-xl text-xs gap-1 min-h-[40px]"
        >
          <Link href="/dashboard">
            Mi plan adaptativo
            <ChevronRight className="w-3.5 h-3.5" />
          </Link>
        </Button>
      </div>

      <details className="text-xs text-slate-600 rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
        <summary className="cursor-pointer list-none inline-flex items-center gap-1.5 font-semibold text-teal-800 hover:text-teal-950 select-none">
          <Info className="w-3.5 h-3.5" />
          ¿En qué se diferencia de Mis repasos?
        </summary>
        <p className="mt-2 text-slate-600 leading-relaxed">
          Exploración voluntaria del catálogo escolar sin alterar tu plan. Tus repasos personalizados y en curso siguen en{" "}
          <Link href="/recommendations" className="font-semibold text-teal-700 underline">
            Mis repasos sugeridos
          </Link>
          .
        </p>
      </details>

      {loadError && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0" />
            <span>{loadError}</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void loadData()}
            className="rounded-lg text-xs gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reintentar
          </Button>
        </div>
      )}

      {/* Filter Tabs & Counter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200/80">
          <button
            type="button"
            onClick={() => setFilter("todos")}
            className={cn(
              "px-4 py-1.5 text-xs font-semibold rounded-lg transition-all min-h-[36px]",
              filter === "todos"
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            )}
          >
            Todos
          </button>
          <button
            type="button"
            onClick={() => setFilter("en_curso")}
            className={cn(
              "px-4 py-1.5 text-xs font-semibold rounded-lg transition-all min-h-[36px]",
              filter === "en_curso"
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            )}
          >
            En curso / Pendientes
          </button>
          <button
            type="button"
            onClick={() => setFilter("completados")}
            className={cn(
              "px-4 py-1.5 text-xs font-semibold rounded-lg transition-all min-h-[36px]",
              filter === "completados"
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            )}
          >
            Completados
          </button>
        </div>

        <p className="text-xs font-medium text-slate-500">
          {filteredActivities.length}{" "}
          {filteredActivities.length === 1
            ? "actividad encontrada"
            : "actividades encontradas"}
        </p>
      </div>

      {/* Assigned Activities Section */}
      <div className="space-y-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Cuestionarios disponibles en tus cursos
          </h2>
          <p className="text-xs text-slate-500">
            Acceso directo desde catálogo (exploración del curso)
          </p>
        </div>

        {loadingActivities ? (
          <div className="p-8 rounded-2xl border border-slate-200/80 bg-white flex items-center justify-center gap-3 text-slate-500 text-xs">
            <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
            Cargando cuestionarios de tu sección...
          </div>
        ) : filteredActivities.length === 0 ? (
          <Card className="p-8 rounded-3xl border-slate-200/80 text-center space-y-2 bg-slate-50/50">
            <BookOpen className="w-8 h-8 text-slate-600 mx-auto" />
            <h3 className="text-sm font-bold text-slate-800">
              No hay cuestionarios en este filtro
            </h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              Tus docentes publicarán cuestionarios formativos a medida que avancen en el plan de estudios.
            </p>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {filteredActivities.map((act) => {
              const isCompleted = act.latest_attempt_status === "completed";
              const isInProgress = act.latest_attempt_status === "in_progress";

              return (
                <Card
                  key={act.activity_id}
                  className="rounded-3xl border-slate-200/80 p-6 shadow-xs hover:border-teal-300 hover:shadow-sm transition-all flex flex-col justify-between space-y-5 bg-white"
                >
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant="outline"
                          className="text-[10px] text-teal-800 bg-teal-50 border-teal-200"
                        >
                          {act.course_name}
                        </Badge>
                        <Badge
                          variant="secondary"
                          className="text-[10px] text-slate-600"
                        >
                          Exploración de curso
                        </Badge>
                      </div>

                      {isCompleted ? (
                        <Badge variant="success" className="text-[10px]">
                          Completado
                        </Badge>
                      ) : isInProgress ? (
                        <Badge
                          variant="info"
                          className="text-[10px]"
                        >
                          En curso
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px] text-slate-600">
                          Disponible
                        </Badge>
                      )}
                    </div>

                    <div>
                      <h3 className="text-lg font-bold text-slate-900 leading-snug">
                        {act.title}
                      </h3>
                      {act.description && (
                        <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                          {act.description}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 pt-1">
                      <div className="flex items-center gap-1">
                        <BookOpen className="w-3.5 h-3.5 text-slate-600" />
                        <span>
                          Intentos: {act.attempts_count}/{act.max_attempts}
                        </span>
                      </div>
                      {act.time_limit_minutes && (
                        <div className="flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 text-slate-600" />
                          <span>{act.time_limit_minutes} min</span>
                        </div>
                      )}
                      {act.latest_score !== null &&
                        act.latest_score !== undefined && (
                          <div className="flex items-center gap-1 text-emerald-700 font-bold">
                            <Award className="w-3.5 h-3.5" />
                            <span>Nota: {Math.round(act.latest_score)}%</span>
                          </div>
                        )}
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-600 font-medium">
                      {act.section_name}
                    </span>

                    {isCompleted && act.latest_attempt_id && !act.can_attempt ? (
                      <Button asChild
                        variant="outline"
                        size="sm"
                        className="rounded-xl font-semibold text-xs border-teal-200 text-teal-800 hover:bg-teal-50 gap-1.5 min-h-[40px]"
                      >
                        <Link
                          href={buildQuizResultsUrl(
                          act.activity_id,
                          act.latest_attempt_id
                          )}
                        >
                          Ver resultados
                          <ChevronRight className="w-3.5 h-3.5" />
                        </Link>
                      </Button>
                    ) : act.can_attempt || isInProgress ? (
                      <div className="flex items-center gap-2">
                        {isCompleted && act.latest_attempt_id && (
                          <Button asChild
                            variant="ghost"
                            size="sm"
                            className="rounded-xl text-xs text-teal-800 min-h-[40px]"
                          >
                            <Link
                              href={buildQuizResultsUrl(
                              act.activity_id,
                              act.latest_attempt_id
                              )}
                            >
                              Ver último
                            </Link>
                          </Button>
                        )}
                        <Button asChild
                          size="sm"
                          variant="outline"
                          className="border-teal-300 text-teal-900 hover:bg-teal-50 bg-white font-semibold rounded-xl text-xs gap-1.5 min-h-[40px]"
                        >
                          <Link href={buildCatalogQuizUrl(act.activity_id)}>
                            {isInProgress
                              ? "Continuar intento"
                              : act.attempts_count > 0
                              ? "Practicar de nuevo"
                              : "Iniciar cuestionario"}
                            <ArrowRight className="w-3.5 h-3.5" />
                          </Link>
                        </Button>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-600 font-medium">
                        Intentos agotados
                      </span>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Microcontents Catalog Section */}
      <div className="space-y-4 pt-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Microlecciones del catálogo
          </h2>
          <p className="text-xs text-slate-500">
            Materiales de lectura organizados por curso y tema para explorar a tu ritmo
          </p>
        </div>

        {loadingCatalogMicros ? (
          <div className="p-8 rounded-2xl border border-slate-200/80 bg-white flex items-center justify-center gap-3 text-slate-500 text-xs">
            <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
            Cargando contenidos publicados...
          </div>
        ) : catalogMicrocontents.length === 0 ? (
          <Card className="p-8 rounded-3xl border-slate-200/80 text-center space-y-2 bg-slate-50/50">
            <BookOpen className="w-8 h-8 text-slate-600 mx-auto" />
            <h3 className="text-sm font-bold text-slate-800">
              No hay microlecciones publicadas en catálogo aún
            </h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              Cuando tus docentes publiquen contenidos de lectura aparecerán aquí para exploración libre.
            </p>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {catalogMicrocontents.map((mc) => (
              <Card
                key={mc.id}
                className="rounded-3xl border-slate-200/80 p-5 shadow-xs hover:border-teal-300 hover:shadow-sm transition-all flex flex-col justify-between space-y-4 bg-white"
              >
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Badge
                      variant="outline"
                      className="text-[10px] text-teal-800 bg-teal-50 border-teal-200"
                    >
                      {mc.course_name}
                    </Badge>
                    <Badge variant="secondary" className="text-[10px]">
                      Exploración del catálogo
                    </Badge>
                  </div>

                  <div>
                    <p className="text-[11px] font-semibold text-teal-700">
                      {mc.knowledge_component_name}
                    </p>
                    <h3 className="text-base font-bold text-slate-900 leading-snug mt-0.5">
                      {mc.title}
                    </h3>
                    {mc.unit_title && (
                      <p className="text-[11px] text-slate-500 mt-1">
                        {mc.unit_title}
                      </p>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-500 inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-slate-600" />
                    {formatDurationMinutes(mc.estimated_duration_seconds)}
                  </span>

                  <Button asChild
                    size="sm"
                    variant="outline"
                    className="rounded-xl text-xs font-semibold border-teal-200 text-teal-900 hover:bg-teal-50 gap-1.5 min-h-[40px]"
                  >
                    <Link href={buildCatalogLearnUrl(mc.id)}>
                      Explorar lectura
                      <ChevronRight className="w-3.5 h-3.5" />
                    </Link>
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Enrolled Courses Section */}
      <div className="space-y-4 pt-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Mis cursos matriculados
          </h2>
          <p className="text-xs text-slate-500">
            Asignaturas y secciones escolares en las que te encuentras formalmente inscrito
          </p>
        </div>

        {loadingCourses ? (
          <div className="p-8 rounded-2xl border border-slate-200/80 bg-white flex items-center justify-center gap-3 text-slate-500 text-xs">
            <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
            Cargando tus cursos matriculados...
          </div>
        ) : courses.length === 0 ? (
          <Card className="p-8 rounded-3xl border-slate-200/80 text-center space-y-2 bg-slate-50/50">
            <BookOpen className="w-8 h-8 text-slate-600 mx-auto" />
            <h3 className="text-sm font-bold text-slate-800">
              No tienes cursos matriculados
            </h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              Comunícate con tu docente o administración escolar para verificar tu matrícula en las secciones correspondientes.
            </p>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {courses.map((course) => (
              <Card
                key={`${course.course_id}-${course.section_id}`}
                className="rounded-3xl border-slate-200/80 p-6 shadow-xs flex flex-col justify-between space-y-4 bg-white"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <Badge
                      variant="outline"
                      className="text-[10px] text-teal-800 bg-teal-50 border-teal-200 font-mono"
                    >
                      {course.course_code || "CURSO"}
                    </Badge>
                    <Badge
                      variant="success"
                      className="text-[10px]"
                    >
                      {course.section_name}
                    </Badge>
                  </div>

                  <div>
                    <h3 className="text-lg font-bold text-slate-900 leading-snug">
                      {course.course_name}
                    </h3>
                    {course.description && (
                      <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                        {course.description}
                      </p>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                  <span className="text-[11px] font-medium text-slate-600">
                    Sección: {course.section_name}
                  </span>
                  <div className="flex items-center gap-1 font-semibold text-teal-800">
                    <span>Inscrito</span>
                    <CheckCircle2 className="w-3.5 h-3.5 text-teal-600" />
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
