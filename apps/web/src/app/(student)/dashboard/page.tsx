"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ApiClientError } from "@/lib/api/client";
import {
  extractErrorMessage,
  studentLearningApi,
  StudentDashboardResponse,
} from "@/lib/api/learning";
import { formatCountMetric } from "@/lib/data-provenance";
import {
  extractDashboardSummary,
  formatStudentDateTime,
  mapAdaptationStatusBadge,
  parseLastActivity,
} from "@/lib/student-plan";
import { useStartRecommendation } from "@/hooks/use-start-recommendation";
import { AdaptationRecoveryBanner } from "@/components/student/adaptation-recovery-banner";
import { LearningPlanSection } from "@/components/student/learning-plan-section";
import { mapActivityTypeMeta } from "@/lib/activity-types";
import {
  isControlStudyCondition,
  STUDY_CONDITION_CHANGED_EVENT,
} from "@/lib/study-condition";
import { StudentThemeQuickBar } from "@/components/theme/theme-customizer";

export default function StudentDashboardPage() {
  const [dashboardData, setDashboardData] =
    useState<StudentDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);

  const loadDashboard = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      setIsAuthError(false);
      const res = await studentLearningApi.getDashboard();
      setDashboardData(res);
      if (typeof window !== "undefined" && res.study_condition) {
        window.dispatchEvent(
          new CustomEvent(STUDY_CONDITION_CHANGED_EVENT, {
            detail: res.study_condition,
          })
        );
      }
    } catch (err: unknown) {
      const authFailure =
        (err instanceof ApiClientError && err.status === 401) ||
        (err instanceof Error &&
          /401|no está autenticada|sesión expirada|unauthorized/i.test(
            err.message
          ));
      setIsAuthError(authFailure);
      setError(
        extractErrorMessage(
          err,
          "No fue posible conectar con el servicio de aprendizaje."
        )
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const {
    startingRecommendationId,
    startError,
    conflictNotice,
    clearNotices,
    handleStartRecommendation,
  } = useStartRecommendation({
    onConflictRefresh: loadDashboard,
  });

  const todayStr = new Intl.DateTimeFormat("es-PE", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date());

  if (loading && !dashboardData) {
    return (
      <div className="space-y-6 pb-10 animate-pulse" aria-busy="true">
        <div className="space-y-2">
          <div className="h-3.5 w-32 bg-slate-200 rounded" />
          <div className="h-8 w-52 bg-slate-200 rounded" />
        </div>
        <div className="h-52 bg-slate-200 rounded-3xl" />
        <div className="h-20 bg-slate-100 rounded-2xl" />
        <div className="h-28 bg-slate-100 rounded-2xl" />
      </div>
    );
  }

  if (error && !dashboardData) {
    return (
      <div className="space-y-6 pb-12 max-w-2xl mx-auto">
        <div>
          <p className="text-xs font-semibold capitalize text-nexo-primary">
            {todayStr}
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 mt-1">
            Mi espacio de aprendizaje
          </h1>
        </div>

        <Card className="rounded-3xl border border-amber-200 bg-amber-50/50 p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="h-10 w-10 rounded-xl bg-white border border-amber-200 text-amber-700 flex items-center justify-center flex-shrink-0">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-slate-900">
                {isAuthError
                  ? "Tu sesión necesita verificarse nuevamente"
                  : "No pudimos cargar tu plan de aprendizaje"}
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                {isAuthError
                  ? "Vuelve a iniciar sesión para ver tus repasos y cursos."
                  : `Error de conexión (${error}). Espera unos segundos y reintenta.`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              onClick={() => void loadDashboard()}
              className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl gap-2 min-h-[44px]"
            >
              <RefreshCw className="w-4 h-4" />
              Reintentar
            </Button>
            {isAuthError && (
              <Button asChild
                variant="outline"
                className="rounded-xl min-h-[44px]"
              >
                <Link href="/login?redirect=/dashboard">
                  Iniciar sesión
                </Link>
              </Button>
            )}
          </div>
        </Card>
      </div>
    );
  }

  const dashboard = dashboardData!;
  const isControlGroup =
    isControlStudyCondition(dashboard.study_condition) ||
    dashboard.plan_state === "control_group_standard";
  const studentName = dashboard.student_name || "Estudiante";
  const summary = extractDashboardSummary(dashboard);
  const lastActivity = parseLastActivity(dashboard.last_activity);
  const courses = dashboard.enrolled_courses || [];
  const recentActivities = dashboard.recent_activities || [];
  const activeReviewsCount =
    typeof summary.pendingReviews === "number" ||
    typeof summary.inProgressReviews === "number"
      ? (summary.pendingReviews ?? 0) + (summary.inProgressReviews ?? 0)
      : null;

  const primaryCourseContext = courses[0]
    ? `${courses[0].course_name} · ${courses[0].section_name}`
    : null;

  const lastMicroDate = formatStudentDateTime(
    lastActivity.lastMicrocontent?.studiedAt
  );
  const lastQuizDate = formatStudentDateTime(
    lastActivity.lastQuizAttempt?.completedAt
  );
  const lastQuizAdaptation = lastActivity.lastQuizAttempt
    ? mapAdaptationStatusBadge(lastActivity.lastQuizAttempt.adaptationStatus)
    : null;

  return (
    <div className="space-y-6 pb-10 max-w-5xl">
      {/* Cabecera mínima */}
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-nexo-primary capitalize">
            {todayStr}
            {primaryCourseContext ? ` · ${primaryCourseContext}` : ""}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 mt-0.5">
            Hola, {studentName.split(" ")[0]}
          </h1>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => void loadDashboard()}
          disabled={loading}
          className="rounded-xl text-xs text-slate-500 hover:text-slate-900 gap-1.5 min-h-[40px]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          <span className="hidden sm:inline">Actualizar</span>
        </Button>
      </div>

      {/* Personalización rápida de estilo (solo en Dashboard estudiante, fuera de estudio enfocado) */}
      <StudentThemeQuickBar />

      {error && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0" />
            <span>No pudimos refrescar los datos más recientes ({error}).</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void loadDashboard()}
            className="text-xs rounded-lg bg-white"
          >
            Reintentar
          </Button>
        </div>
      )}

      {!isControlGroup && dashboard.pending_adaptation_attempt_id && (
        <AdaptationRecoveryBanner
          attemptId={dashboard.pending_adaptation_attempt_id}
          onRecovered={loadDashboard}
        />
      )}

      {/* ZONA 1: Vista limpia Grupo Control (GC) vs Plan Adaptativo (GE) */}
      {isControlGroup ? (
        <section className="space-y-4" aria-labelledby="control-activities-heading">
          <div className="flex items-center justify-between gap-2">
            <h2
              id="control-activities-heading"
              className="text-lg font-bold text-slate-900"
            >
              Tus evaluaciones programadas
            </h2>
            <Link
              href="/courses"
              className="text-xs font-semibold text-teal-700 hover:text-teal-900"
            >
              Ver mis cursos →
            </Link>
          </div>

          {recentActivities.length === 0 ? (
            <Card className="rounded-2xl border border-slate-200/80 bg-white p-6 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-900">
                No tienes evaluaciones pendientes en este momento
              </p>
              <p className="text-xs text-slate-500">
                Cuando tu docente habilite una actividad o evaluación, aparecerá aquí.
              </p>
            </Card>
          ) : (
            <Card className="rounded-2xl border border-slate-200/80 bg-white divide-y divide-slate-100">
              {recentActivities.map((act) => {
                const meta = mapActivityTypeMeta(act.activity_type);
                return (
                  <div
                    key={act.activity_id}
                    className="nexo-interactive-card px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 first:rounded-t-2xl last:rounded-b-2xl"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {act.title}
                        </span>
                        <Badge
                          variant="outline"
                          className={`text-[10px] ${meta.badgeClassName}`}
                        >
                          {meta.shortLabel}
                        </Badge>
                      </div>
                      <p className="text-xs text-slate-500">
                        {act.course_name} · {act.section_name}
                        {act.time_limit_minutes
                          ? ` · ${act.time_limit_minutes} min`
                          : ""}
                      </p>
                    </div>

                    {act.can_attempt ? (
                      <Button asChild size="sm" className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl min-h-[38px]">
                        <Link href={`/quiz/${act.activity_id}?origin=direct`}>
                          {act.latest_attempt_status === "in_progress"
                            ? "Continuar"
                            : "Ingresar"}
                        </Link>
                      </Button>
                    ) : (
                      <Badge variant="secondary" className="text-[11px]">
                        {act.latest_attempt_status === "completed"
                          ? "Completada"
                          : "No disponible aún"}
                      </Badge>
                    )}
                  </div>
                );
              })}
            </Card>
          )}
        </section>
      ) : (
        <LearningPlanSection
          dashboard={dashboard}
          onStartRecommendation={handleStartRecommendation}
          startingRecommendationId={startingRecommendationId}
          startError={startError}
          conflictNotice={conflictNotice}
          onDismissNotice={clearNotices}
        />
      )}

      {/* ZONA 2: Tira compacta de progreso */}
      <section aria-label="Resumen de tu progreso" className="space-y-2.5">
        <div
          className={`rounded-2xl border border-slate-200/80 bg-white px-4 py-3.5 shadow-2xs grid grid-cols-1 ${
            isControlGroup ? "sm:grid-cols-2" : "sm:grid-cols-3"
          } divide-y sm:divide-y-0 sm:divide-x divide-slate-100 gap-3 sm:gap-0`}
        >
          {!isControlGroup && (
            <div className="flex items-center justify-between sm:pr-5">
              <div className="flex items-center gap-2.5 text-xs text-slate-600">
                <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Repasos pendientes</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-base font-bold text-slate-900 tabular-nums">
                  {formatCountMetric(activeReviewsCount).display}
                </span>
                {(summary.inProgressReviews ?? 0) > 0 && (
                  <span className="text-[11px] font-medium text-teal-700 tabular-nums">
                    ({summary.inProgressReviews} en curso)
                  </span>
                )}
              </div>
            </div>
          )}

          <div className={`flex items-center justify-between ${isControlGroup ? "sm:pr-5" : "pt-3 sm:pt-0 sm:px-5"}`}>
            <div className="flex items-center gap-2.5 text-xs text-slate-600">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Cuestionarios completados</span>
            </div>
            <span className="text-base font-bold text-slate-900 tabular-nums">
              {formatCountMetric(summary.completedQuizzes).display}
            </span>
          </div>

          <div className="flex items-center justify-between pt-3 sm:pt-0 sm:pl-5">
            <div className="flex items-center gap-2.5 text-xs text-slate-600">
              <BookOpen className="w-4 h-4 text-teal-700 shrink-0" />
              <span>Contenidos disponibles</span>
            </div>
            <span className="text-base font-bold text-slate-900 tabular-nums">
              {formatCountMetric(summary.availableMicrocontents).display}
            </span>
          </div>
        </div>

        <div className="flex justify-end">
          <Link
            href="/progress"
            className="text-xs font-semibold text-teal-700 hover:text-teal-900 inline-flex items-center gap-1"
          >
            Ver mi progreso detallado →
          </Link>
        </div>
      </section>

      {/* ZONA 3: Actividad reciente (compacta) + acceso directo a /courses */}
      <section className="space-y-3" aria-labelledby="last-activity-heading">
        <div className="flex items-center justify-between gap-2">
          <h2
            id="last-activity-heading"
            className="text-base font-bold text-slate-900"
          >
            Actividad reciente
          </h2>
          <Link
            href="/courses"
            className="text-xs font-semibold text-teal-700 hover:text-teal-900 inline-flex items-center gap-1"
          >
            Explorar mis cursos
            {courses.length > 0 ? ` (${courses.length})` : ""} →
          </Link>
        </div>

        <Card className="rounded-2xl border-slate-200/80 bg-white divide-y divide-slate-100 shadow-2xs">
          {/* Fila 1: Última lectura */}
          <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2 text-[11px] text-slate-500">
                <Badge variant="default" className="text-[10px]">
                  Última lectura
                </Badge>
                {lastMicroDate && <span>{lastMicroDate}</span>}
              </div>
              {lastActivity.lastMicrocontent ? (
                <p className="text-sm font-semibold text-slate-900 truncate">
                  {lastActivity.lastMicrocontent.title}
                  <span className="text-xs font-normal text-slate-500">
                    {" "}
                    · {lastActivity.lastMicrocontent.knowledgeComponentName}
                  </span>
                </p>
              ) : (
                <p className="text-xs text-slate-500">
                  Sin lecturas registradas aún.
                </p>
              )}
            </div>

            {lastActivity.lastMicrocontent && (
              <Button asChild
                variant="outline"
                size="sm"
                className="rounded-xl text-xs min-h-[36px]"
              >
                <Link
                  href={`/learn/${lastActivity.lastMicrocontent.id}?origin=catalog`}
                  className="shrink-0"
                >
                  Releer
                </Link>
              </Button>
            )}
          </div>

          {/* Fila 2: Último cuestionario */}
          <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                <Badge variant="lavender" className="text-[10px]">
                  Último cuestionario
                </Badge>
                {lastQuizAdaptation && (
                  <Badge
                    variant={lastQuizAdaptation.variant}
                    className="text-[10px]"
                  >
                    {lastQuizAdaptation.label}
                  </Badge>
                )}
                {lastQuizDate && <span>{lastQuizDate}</span>}
              </div>
              {lastActivity.lastQuizAttempt ? (
                <p className="text-sm font-semibold text-slate-900 truncate">
                  {lastActivity.lastQuizAttempt.activityTitle}
                  <span className="text-xs font-semibold text-nexo-primary tabular-nums">
                    {" "}
                    ·{" "}
                    {lastActivity.lastQuizAttempt.score !== null
                      ? `${Math.round(lastActivity.lastQuizAttempt.score * 10) / 10}%`
                      : "Registrado"}
                  </span>
                </p>
              ) : (
                <p className="text-xs text-slate-500">
                  Sin cuestionarios completados aún.
                </p>
              )}
            </div>

            {lastActivity.lastQuizAttempt && (
              <Button asChild
                variant="outline"
                size="sm"
                className="rounded-xl text-xs min-h-[36px]"
              >
                <Link
                  href={`/quiz/${lastActivity.lastQuizAttempt.activityId}/results?attempt_id=${lastActivity.lastQuizAttempt.attemptId}`}
                  className="shrink-0"
                >
                  Ver resultados
                </Link>
              </Button>
            )}
          </div>
        </Card>
      </section>
    </div>
  );
}
